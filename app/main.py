from __future__ import annotations

import os
import sys
import threading
import webbrowser
from typing import Dict, List, Optional

from PIL import Image
from PySide6.QtCore import QObject, QRect, Qt, Signal
from PySide6.QtGui import QAction, QColor, QFont, QGuiApplication, QIcon, QPainter, QPixmap
from PySide6.QtWidgets import QApplication, QMenu, QMessageBox, QSystemTrayIcon

from . import __version__
from .appearance_dialog import AppearanceDialog
from .audio_subtitle import AudioSubtitleWindow
from .benchmark_dialog import BenchmarkDialog
from .config import AppConfig, CONFIG_PATH
from .history_dialog import HistoryDialog
from .history_store import HistoryEntry, HistoryStore
from .hotkeys import WinHotkeyFilter
from .i18n import tr
from .image_overlay_window import TranslatedImageWindow, qimage_to_pil, render_translated_qimage
from .image_translator import ImageTranslationResult, InPlaceImageTranslator, translate_image_blocks
from .local_bridge import LocalOCRBridgeServer
from .ocr_engine import LocalOCREngine
from .popup_window import TranslationPopup, pick_editorial_font
from .rich_academic import strip_citations
from .snip_overlay import MultiScreenSnipper
from .subtitle_tracker import SubtitleOverlayWindow
from .translator import OllamaTranslator, StreamMetrics
from .updater import UpdateCheckResult, check_latest_release


def make_tray_icon() -> QIcon:
    icon_path = CONFIG_PATH.parent / "app" / "assets" / "icon.png"
    if icon_path.exists():
        ico = QIcon(str(icon_path))
        if not ico.isNull():
            return ico
    pix = QPixmap(64, 64)
    pix.fill(Qt.GlobalColor.transparent)
    painter = QPainter(pix)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setBrush(QColor("#0284c7"))
    painter.setPen(Qt.PenStyle.NoPen)
    painter.drawRoundedRect(4, 4, 56, 56, 14, 14)
    painter.setPen(QColor("#ffffff"))
    painter.setFont(QFont("Microsoft YaHei UI", 26, QFont.Weight.Bold))
    painter.drawText(pix.rect(), Qt.AlignmentFlag.AlignCenter, "译")
    painter.end()
    return QIcon(pix)


class WorkerSignals(QObject):
    ocr_done = Signal(int, str, float, bool)        # req_id, text, ocr_ms, ocr_only
    chunk_ready = Signal(int, str)                  # req_id, text_chunk
    translation_done = Signal(int, object, float)   # req_id, StreamMetrics, ocr_ms
    error = Signal(int, str)                        # req_id, err_msg
    models_loaded = Signal(list)
    vram_unloaded = Signal(object, int)             # (popup, count)
    external_popup_requested = Signal(str, str, str)  # (text, model, style)
    external_image_open_requested = Signal(object, str)  # (PIL.Image, model)
    img_layout_ready = Signal(int, object)          # (img_req_id, ImageTranslationResult)
    img_progress = Signal(int, int, int)            # (img_req_id, done, total)
    img_done = Signal(int, object)                  # (img_req_id, ImageTranslationResult)
    img_error = Signal(int, str)                    # (img_req_id, err_msg)
    bridge_render_requested = Signal(object, object, object)  # (result, out_box, evt)
    update_checked = Signal(object, bool)           # (UpdateCheckResult, silent)


class ScreenTranslatorController(QObject):
    def __init__(self, app: QApplication) -> None:
        super().__init__()
        self.app = app
        self.config = AppConfig.load()
        self.history = HistoryStore(limit=self.config.history_limit)
        self.ocr = LocalOCREngine()
        self.translator = OllamaTranslator(
            base_url=self.config.ollama_url,
            backend=self.config.backend,
            openai_base_url=self.config.openai_base_url,
            openai_api_key=self.config.openai_api_key,
        )
        self.signals = WorkerSignals()
        self.image_translator = InPlaceImageTranslator(self.ocr, self.translator)
        self.ocr_bridge = LocalOCRBridgeServer(
            self.ocr,
            config=self.config,
            translator=self.translator,
            history=self.history,
            on_popup_request=lambda text, model, style: self.signals.external_popup_requested.emit(
                text, model, style
            ),
            on_image_open_request=lambda img, model: self.signals.external_image_open_requested.emit(
                img, model
            ),
            image_translator=self.image_translator,
            render_image_fn=self._render_image_on_main_thread,
        )
        self.ocr_bridge.start()
        self.snipper = MultiScreenSnipper()
        self.hotkey_filter = WinHotkeyFilter()

        self._installed_models: List[str] = []
        self._hotkey_failures: List[str] = []
        self._popups: List[TranslationPopup] = []
        self._image_windows: List[TranslatedImageWindow] = []
        self._reusable_popup: Optional[TranslationPopup] = None
        self._subtitle_win: Optional[SubtitleOverlayWindow] = None
        self._audio_sub_win: Optional[AudioSubtitleWindow] = None
        self._benchmark_win: Optional[BenchmarkDialog] = None
        self._appearance_win: Optional[AppearanceDialog] = None
        self._history_win: Optional[HistoryDialog] = None

        self._mode = "translate"  # "translate" | "image_inplace" | "ocr_only" | "subtitle"
        self._req_counter = 0
        self._req_lock = threading.Lock()
        self._req_to_popup: Dict[int, TranslationPopup] = {}
        self._req_to_model: Dict[int, str] = {}
        self._req_is_vlm: Dict[int, bool] = {}
        self._popup_active_req: Dict[int, int] = {}  # id(popup) -> latest req_id
        self._img_req_counter = 0
        self._img_req_to_win: Dict[int, TranslatedImageWindow] = {}
        self._win_active_req: Dict[int, int] = {}    # id(win) -> latest img_req_id

        self._bind_signals()
        self._setup_tray()
        self._register_hotkeys()

        # Preload lightweight CPU OCR + query Ollama tags in background (never touches GPU VRAM)
        threading.Thread(target=self._background_init, daemon=True).start()

    def _create_popup(self) -> TranslationPopup:
        popup = TranslationPopup(self.config, self._installed_models)
        popup.retranslate_requested.connect(self._on_retranslate_text)
        popup.retranslate_image_requested.connect(self._on_retranslate_image)
        popup.extract_latex_requested.connect(self._on_extract_latex_image)
        popup.image_translate_requested.connect(self._on_popup_image_translate)
        popup.unload_vram_requested.connect(self._on_unload_vram)
        popup.benchmark_requested.connect(self.open_benchmark)
        popup.appearance_requested.connect(self.open_appearance)
        popup.history_requested.connect(self.open_history)
        popup.open_config_requested.connect(self.open_config_file)
        popup.close_all_requested.connect(self.close_all_popups)
        popup.settings_changed.connect(self._sync_all_popups_settings)
        popup.pin_changed.connect(self._on_pin_changed)
        popup.closed_by_user.connect(self._on_popup_closed)
        self._popups.append(popup)
        return popup

    def _acquire_popup_for_new_capture(self, auto_pin: bool) -> TranslationPopup:
        # Reuse existing unpinned popup if available; pinned popups stay untouched!
        if self._reusable_popup is not None and not self._reusable_popup.is_pinned:
            popup = self._reusable_popup
        else:
            popup = self._create_popup()
            self._reusable_popup = popup

        popup.sync_from_config(self._installed_models)
        popup.set_pinned(auto_pin)
        if auto_pin and popup is self._reusable_popup:
            self._reusable_popup = None
        return popup

    def _bind_signals(self) -> None:
        self.snipper.captured_with_mode.connect(self._on_region_captured)
        self.signals.ocr_done.connect(self._on_ocr_done)
        self.signals.chunk_ready.connect(self._on_chunk_ready)
        self.signals.translation_done.connect(self._on_translation_done)
        self.signals.error.connect(self._on_worker_error)
        self.signals.models_loaded.connect(self._on_models_loaded)
        self.signals.vram_unloaded.connect(self._on_vram_unloaded)
        self.signals.external_popup_requested.connect(self._on_external_popup_requested)
        self.signals.external_image_open_requested.connect(self._on_external_image_open_requested)
        self.signals.img_layout_ready.connect(self._on_img_layout_ready)
        self.signals.img_progress.connect(self._on_img_progress)
        self.signals.img_done.connect(self._on_img_done)
        self.signals.img_error.connect(self._on_img_error)
        self.signals.bridge_render_requested.connect(self._on_bridge_render_requested)
        self.signals.update_checked.connect(self._on_update_checked)

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self.config.ui_language, **kwargs)

    def _setup_tray(self) -> None:
        self.tray = QSystemTrayIcon(make_tray_icon(), self.app)
        self._rebuild_tray_menu()
        self.tray.activated.connect(self._on_tray_activated)
        self.tray.show()

    def _fmt_menu_hk(self, key: str, hk_name: str) -> str:
        base = self._t(key)
        hk_val = (self.config.hotkeys.get(hk_name) or "").strip()
        return f"{base} ({hk_val})" if hk_val else base

    def _rebuild_tray_menu(self) -> None:
        self.tray.setToolTip(self._t("tray_tooltip"))
        menu = QMenu()

        if self._hotkey_failures:
            act_hk_warn = QAction(self._t("menu_hotkey_conflict", n=len(self._hotkey_failures)), menu)
            act_hk_warn.triggered.connect(self._show_hotkey_conflicts)
            menu.addAction(act_hk_warn)
            menu.addSeparator()

        act_snip = QAction(self._fmt_menu_hk("menu_snip_translate", "snip_translate"), menu)
        act_snip.triggered.connect(self.start_snip_translate)
        menu.addAction(act_snip)

        act_img_snip = QAction(self._fmt_menu_hk("menu_snip_image_trans", "snip_image_translate"), menu)
        act_img_snip.triggered.connect(self.start_snip_image_translate)
        menu.addAction(act_img_snip)

        act_audio = QAction(self._fmt_menu_hk("menu_audio_sub", "audio_subtitle"), menu)
        act_audio.triggered.connect(self.start_audio_subtitle)
        menu.addAction(act_audio)

        act_sub = QAction(self._fmt_menu_hk("menu_ocr_sub", "realtime_subtitle"), menu)
        act_sub.triggered.connect(self.start_realtime_subtitle)
        menu.addAction(act_sub)

        act_ocr = QAction(self._fmt_menu_hk("menu_snip_ocr", "snip_ocr"), menu)
        act_ocr.triggered.connect(self.start_snip_ocr)
        menu.addAction(act_ocr)

        act_clip = QAction(self._fmt_menu_hk("menu_clip_translate", "clipboard_translate"), menu)
        act_clip.triggered.connect(self.translate_clipboard)
        menu.addAction(act_clip)

        menu.addSeparator()

        act_sub_unlock = QAction(self._t("menu_unlock_sub"), menu)
        act_sub_unlock.triggered.connect(self._unlock_subtitle_click_through)
        menu.addAction(act_sub_unlock)

        act_sub_stop = QAction(self._t("menu_stop_sub"), menu)
        act_sub_stop.triggered.connect(self._stop_realtime_subtitle)
        menu.addAction(act_sub_stop)

        act_show = QAction(self._t("menu_show_popup"), menu)
        act_show.triggered.connect(self._show_or_create_popup)
        menu.addAction(act_show)

        act_close_all = QAction(self._t("menu_close_all"), menu)
        act_close_all.triggered.connect(self.close_all_popups)
        menu.addAction(act_close_all)

        menu.addSeparator()

        act_refresh = QAction(self._t("menu_refresh_models"), menu)
        act_refresh.triggered.connect(self._refresh_models_async)
        menu.addAction(act_refresh)

        act_bench = QAction(self._t("menu_benchmark"), menu)
        act_bench.triggered.connect(self.open_benchmark)
        menu.addAction(act_bench)

        act_app = QAction(self._t("menu_appearance"), menu)
        act_app.triggered.connect(self.open_appearance)
        menu.addAction(act_app)

        act_hist = QAction(self._fmt_menu_hk("menu_history", "history"), menu)
        act_hist.triggered.connect(self.open_history)
        menu.addAction(act_hist)

        act_cfg = QAction(self._t("menu_open_config"), menu)
        act_cfg.triggered.connect(self.open_config_file)
        menu.addAction(act_cfg)

        act_reload = QAction(self._t("menu_reload_config"), menu)
        act_reload.triggered.connect(self.reload_config)
        menu.addAction(act_reload)

        act_free = QAction(self._t("menu_free_vram"), menu)
        act_free.triggered.connect(lambda: self._on_unload_vram(None))
        menu.addAction(act_free)

        act_upd = QAction(self._t("menu_check_update"), menu)
        act_upd.triggered.connect(lambda: self.check_updates_async(silent=False))
        menu.addAction(act_upd)

        lang_menu = menu.addMenu(self._t("menu_ui_lang"))
        for code, k in (("auto", "lang_auto"), ("zh", "lang_zh"), ("en", "lang_en")):
            act_l = QAction(self._t(k), lang_menu)
            act_l.setCheckable(True)
            act_l.setChecked(self.config.ui_language == code)
            act_l.triggered.connect(lambda _, c=code: self.set_ui_language(c))
            lang_menu.addAction(act_l)

        menu.addSeparator()

        act_quit = QAction(self._t("menu_quit"), menu)
        act_quit.triggered.connect(self.quit)
        menu.addAction(act_quit)

        self._tray_menu = menu
        self.tray.setContextMenu(menu)

    def set_ui_language(self, code: str) -> None:
        self.config.ui_language = code
        self.config.save()
        self._rebuild_tray_menu()
        self._sync_all_popups_settings()
        if self._subtitle_win is not None:
            self._subtitle_win.apply_appearance()
        if self._audio_sub_win is not None:
            self._audio_sub_win.apply_appearance()
        if self._benchmark_win is not None:
            self._benchmark_win.retranslate_ui()
        if self._appearance_win is not None:
            self._appearance_win.retranslate_ui()
        if self._history_win is not None:
            self._history_win.retranslate_ui()

    def _on_tray_activated(self, reason) -> None:
        if reason == QSystemTrayIcon.ActivationReason.Trigger:
            self._show_or_create_popup()
        elif reason == QSystemTrayIcon.ActivationReason.DoubleClick:
            self.start_snip_translate()

    def _show_or_create_popup(self) -> None:
        if self._reusable_popup is not None:
            self._reusable_popup.show_for_rect(None)
            return
        popup = self._create_popup()
        self._reusable_popup = popup
        popup.set_pinned(False)
        popup.show_for_rect(None)

    def open_benchmark(self) -> None:
        if self._benchmark_win is None:
            self._benchmark_win = BenchmarkDialog(
                self.config, self.ocr, self.translator, self._installed_models
            )
        self._benchmark_win.open_centered(self._installed_models)

    def open_appearance(self) -> None:
        if self._appearance_win is None:
            self._appearance_win = AppearanceDialog(self.config)
            self._appearance_win.settings_changed.connect(self._sync_all_popups_settings)
        self._appearance_win.open_centered()

    def open_history(self) -> None:
        if self._history_win is None:
            self._history_win = HistoryDialog(self.config, self.history)
            self._history_win.reopen_entry_requested.connect(self._on_reopen_history_entry)
        self._history_win.open_centered()

    def _on_reopen_history_entry(self, entry: HistoryEntry) -> None:
        popup = self._acquire_popup_for_new_capture(auto_pin=True)
        popup.reset_compare_cache()
        popup.set_snip_image(None)
        popup.set_source_text(entry.source, show_panel=False)
        popup.set_active_model(entry.model or self.config.default_model)
        popup.set_translation_text(entry.translation)
        popup.finalize_translation(entry.model or self.config.default_model)
        popup.set_status(f"{entry.timestamp} · {entry.model}")
        popup.show_for_rect(None)

    def open_config_file(self) -> None:
        if not CONFIG_PATH.exists():
            self.config.save()
        try:
            os.startfile(str(CONFIG_PATH))
        except Exception as e:
            self.tray.showMessage(self._t("err_open_cfg"), str(e), QSystemTrayIcon.MessageIcon.Warning, 3000)

    def reload_config(self) -> None:
        fresh = AppConfig.load()
        for field_name in fresh.__dataclass_fields__:
            setattr(self.config, field_name, getattr(fresh, field_name))
        self.history.set_limit(self.config.history_limit)
        self.translator.update_endpoints(
            backend=self.config.backend,
            ollama_url=self.config.ollama_url,
            openai_base_url=self.config.openai_base_url,
            openai_api_key=self.config.openai_api_key,
        )
        self._rebuild_tray_menu()
        self._sync_all_popups_settings()
        self._refresh_models_async()
        self.tray.showMessage(
            self._t("cfg_reloaded_title"),
            self._t(
                "cfg_reloaded_body",
                backend=self.config.backend,
                model=self.config.default_model,
                gloss=len(self.config.glossary),
            ),
            QSystemTrayIcon.MessageIcon.Information,
            2500,
        )

    def close_all_popups(self) -> None:
        for p in list(self._popups):
            try:
                p.hide()
                p.deleteLater()
            except Exception:
                pass
        self._popups.clear()
        for w in list(self._image_windows):
            try:
                w.close()
            except Exception:
                pass
        self._image_windows.clear()
        self._reusable_popup = None
        self._req_to_popup.clear()
        self._popup_active_req.clear()
        self._img_req_to_win.clear()
        self._win_active_req.clear()

    def _on_pin_changed(self, popup: TranslationPopup, pinned: bool) -> None:
        if pinned and popup is self._reusable_popup:
            self._reusable_popup = None
        elif not pinned and self._reusable_popup is None:
            self._reusable_popup = popup

    def _on_popup_closed(self, popup: TranslationPopup) -> None:
        # Clean up extra pinned cards when closed to avoid leaking widgets
        if popup is not self._reusable_popup:
            if popup in self._popups:
                self._popups.remove(popup)
            self._popup_active_req.pop(id(popup), None)
            for rid, p in list(self._req_to_popup.items()):
                if p is popup:
                    self._req_to_popup.pop(rid, None)
            popup.deleteLater()

    def _sync_all_popups_settings(self) -> None:
        for p in self._popups:
            p.sync_from_config(self._installed_models)
        for w in self._image_windows:
            w.sync_from_config(self._installed_models)

    def _register_hotkeys(self) -> None:
        self.app.installNativeEventFilter(self.hotkey_filter)
        bindings = [
            ("snip_translate", self.start_snip_translate),
            ("clipboard_translate", self.translate_clipboard),
            ("snip_ocr", self.start_snip_ocr),
            ("realtime_subtitle", self.start_realtime_subtitle),
            ("audio_subtitle", self.start_audio_subtitle),
            ("history", self.open_history),
            ("snip_image_translate", self.start_snip_image_translate),
        ]
        results = []
        active_labels = []
        for hk_key, cb in bindings:
            shortcut = (self.config.hotkeys.get(hk_key) or "").strip()
            if not shortcut:
                continue
            ok, msg = self.hotkey_filter.register(shortcut, cb)
            results.append((ok, msg))
            if ok:
                active_labels.append(shortcut)
        self._hotkey_failures = [msg for ok, msg in results if not ok]
        if self._hotkey_failures:
            self._rebuild_tray_menu()
            self.tray.showMessage(
                self._t("hotkey_warn_title"),
                "\n".join(self._hotkey_failures),
                QSystemTrayIcon.MessageIcon.Warning,
                4000,
            )
        else:
            summary = " · ".join(active_labels) if active_labels else "Tray Menu"
            self.tray.showMessage(
                self._t("ready_title"),
                self._t("ready_body", summary=summary),
                QSystemTrayIcon.MessageIcon.Information,
                3000,
            )

    def _show_hotkey_conflicts(self) -> None:
        if not self._hotkey_failures:
            return
        body = self._t("hotkey_conflict_dialog_body", items="\n".join(f"• {x}" for x in self._hotkey_failures))
        box = QMessageBox()
        box.setWindowTitle(self._t("hotkey_conflict_dialog_title"))
        box.setIcon(QMessageBox.Icon.Warning)
        box.setText(body)
        btn_cfg = box.addButton(self._t("menu_open_config"), QMessageBox.ButtonRole.AcceptRole)
        box.addButton(QMessageBox.StandardButton.Close)
        box.exec()
        if box.clickedButton() is btn_cfg:
            self.open_config_file()

    def check_updates_async(self, silent: bool = False) -> None:
        if not silent:
            self.tray.showMessage(
                "SciLocalTranslate",
                self._t("update_checking"),
                QSystemTrayIcon.MessageIcon.Information,
                1800,
            )

        def job():
            res = check_latest_release(__version__)
            self.signals.update_checked.emit(res, silent)

        threading.Thread(target=job, daemon=True).start()

    def _on_update_checked(self, res: UpdateCheckResult, silent: bool) -> None:
        if not res.ok:
            if not silent:
                QMessageBox.warning(
                    None,
                    self._t("update_err_title"),
                    self._t("update_err_body", err=res.error),
                )
            return
        if not res.has_update:
            if not silent:
                QMessageBox.information(
                    None,
                    self._t("update_latest_title"),
                    self._t("update_latest_body", cur=res.current_version or __version__),
                )
            return
        ans = QMessageBox.question(
            None,
            self._t("update_avail_title", latest=res.latest_version),
            self._t(
                "update_avail_body",
                cur=res.current_version or __version__,
                latest=res.latest_version,
                notes=res.notes,
            ),
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.Yes,
        )
        if ans == QMessageBox.StandardButton.Yes and res.release_url:
            webbrowser.open(res.release_url)

    def _background_init(self) -> None:
        try:
            self.ocr.load()
        except Exception:
            pass
        models = self.translator.list_models()
        self.signals.models_loaded.emit(models)
        if getattr(self.config, "check_updates_on_startup", False):
            self.check_updates_async(silent=True)

    def _refresh_models_async(self) -> None:
        def job():
            models = self.translator.list_models()
            self.signals.models_loaded.emit(models)

        threading.Thread(target=job, daemon=True).start()

    def _on_models_loaded(self, models: list) -> None:
        self._installed_models = models
        for p in self._popups:
            p.sync_from_config(models)
        for w in self._image_windows:
            w.sync_from_config(models)
        if self._subtitle_win is not None:
            self._subtitle_win.set_installed_models(models)
        if self._audio_sub_win is not None:
            self._audio_sub_win.set_installed_models(models)

    def _alloc_request(self, popup: TranslationPopup) -> int:
        with self._req_lock:
            self._req_counter += 1
            rid = self._req_counter
            self._req_to_popup[rid] = popup
            self._popup_active_req[id(popup)] = rid
            return rid

    def _set_req_meta(self, req_id: int, model_id: str, is_vlm: bool = False) -> None:
        with self._req_lock:
            self._req_to_model[req_id] = model_id
            self._req_is_vlm[req_id] = is_vlm

    def _pop_req_meta(self, req_id: int) -> tuple[str, bool]:
        with self._req_lock:
            return self._req_to_model.pop(req_id, ""), self._req_is_vlm.pop(req_id, False)

    def _is_stale(self, req_id: int) -> bool:
        with self._req_lock:
            popup = self._req_to_popup.get(req_id)
            if popup is None:
                return True
            return self._popup_active_req.get(id(popup)) != req_id

    def _popup_for_req(self, req_id: int) -> Optional[TranslationPopup]:
        with self._req_lock:
            popup = self._req_to_popup.get(req_id)
            if popup is None:
                return None
            if self._popup_active_req.get(id(popup)) != req_id:
                return None
            return popup

    def start_snip_translate(self) -> None:
        self._mode = "translate"
        if self._reusable_popup is not None and not self._reusable_popup.is_pinned:
            self._reusable_popup.hide()
        self.snipper.start(
            self._t("hint_snip_translate"),
            allow_mode_toggle=True,
            initial_mode="text",
            mode_labels=(
                self._t("snip_mode_text"),
                self._t("snip_mode_image"),
                self._t("snip_mode_tab_hint"),
            ),
        )

    def start_snip_image_translate(self) -> None:
        self._mode = "image_inplace"
        if self._reusable_popup is not None and not self._reusable_popup.is_pinned:
            self._reusable_popup.hide()
        self.snipper.start(
            self._t("hint_snip_image"),
            allow_mode_toggle=True,
            initial_mode="image_inplace",
            mode_labels=(
                self._t("snip_mode_text"),
                self._t("snip_mode_image"),
                self._t("snip_mode_tab_hint"),
            ),
        )

    def start_snip_ocr(self) -> None:
        self._mode = "ocr_only"
        if self._reusable_popup is not None and not self._reusable_popup.is_pinned:
            self._reusable_popup.hide()
        self.snipper.start(self._t("hint_snip_ocr"))

    def start_audio_subtitle(self) -> None:
        if self._subtitle_win is not None and self._subtitle_win.isVisible():
            self._subtitle_win.stop_tracking()
        if self._audio_sub_win is None:
            self._audio_sub_win = AudioSubtitleWindow(
                self.config, self.translator, self._installed_models
            )
            self._audio_sub_win.switch_to_ocr_requested.connect(self.start_realtime_subtitle)
            self._audio_sub_win.settings_changed.connect(self._sync_all_popups_settings)
        self._audio_sub_win.set_installed_models(self._installed_models)
        if self._audio_sub_win.isVisible():
            self._audio_sub_win.stop_listening()
        else:
            self._audio_sub_win.start_listening()

    def start_realtime_subtitle(self) -> None:
        self._mode = "subtitle"
        if self._audio_sub_win is not None and self._audio_sub_win.isVisible():
            self._audio_sub_win.stop_listening()
        if self._subtitle_win is not None and self._subtitle_win.isVisible():
            self._subtitle_win.stop_tracking()
        self.snipper.start(self._t("hint_snip_subtitle"))

    def _unlock_subtitle_click_through(self) -> None:
        if self._subtitle_win is not None and self._subtitle_win.isVisible():
            self._subtitle_win.set_click_through(False)
        if self._audio_sub_win is not None and self._audio_sub_win.isVisible():
            self._audio_sub_win.set_click_through(False)

    def _stop_realtime_subtitle(self) -> None:
        if self._subtitle_win is not None:
            self._subtitle_win.stop_tracking()
        if self._audio_sub_win is not None:
            self._audio_sub_win.stop_listening()

    def _on_external_popup_requested(self, text: str, model: str, style: str) -> None:
        if model and model != "auto":
            self.config.default_model = model
        if style:
            self.config.translation_style = style
        popup = self._acquire_popup_for_new_capture(auto_pin=True)
        popup.reset_compare_cache()
        popup.set_snip_image(None)
        popup.set_source_text(text, show_panel=False)
        popup.clear_translation()
        popup.show_for_rect(None)
        self._start_text_translation(popup, text, ocr_ms=0.0)

    def translate_clipboard(self) -> None:
        text = (QGuiApplication.clipboard().text() or "").strip()
        popup = self._acquire_popup_for_new_capture(auto_pin=self.config.auto_pin)
        popup.reset_compare_cache()
        popup.set_snip_image(None)
        if not text:
            popup.show_for_rect(None)
            popup.set_status(self._t("status_empty_clip"))
            return
        popup.set_source_text(text, show_panel=False)
        popup.clear_translation()
        popup.show_for_rect(None)
        self._start_text_translation(popup, text, ocr_ms=0.0)

    def _on_region_captured(self, image: Image.Image, snip_rect: QRect, snip_mode: str = "text") -> None:
        if self._mode == "subtitle":
            if self._subtitle_win is None:
                self._subtitle_win = SubtitleOverlayWindow(
                    self.config, self.ocr, self.translator, self._installed_models
                )
                self._subtitle_win.reselect_requested.connect(self.start_realtime_subtitle)
                self._subtitle_win.switch_to_audio_requested.connect(self.start_audio_subtitle)
                self._subtitle_win.settings_changed.connect(self._sync_all_popups_settings)
            self._subtitle_win.set_installed_models(self._installed_models)
            self._subtitle_win.start_tracking(snip_rect)
            return

        if self._mode == "image_inplace" or (self._mode == "translate" and snip_mode == "image_inplace"):
            self._launch_image_translation(image, anchor_rect=snip_rect)
            return

        popup = self._acquire_popup_for_new_capture(auto_pin=self.config.auto_pin)
        popup.reset_compare_cache()
        popup.set_snip_image(image)
        popup.clear_translation()
        popup.set_source_text("", show_panel=(self._mode == "ocr_only"))
        popup.show_for_rect(snip_rect)

        req_id = self._alloc_request(popup)
        if self._mode == "ocr_only":
            popup.set_status(self._t("status_ocr_running"))
            threading.Thread(target=self._run_ocr_only, args=(req_id, image), daemon=True).start()
            return

        if self.config.vlm_mode:
            vlm_model = self._pick_vlm_model()
            mode_tag = self._t("mode_cpu") if self.config.cpu_only else self._t("mode_gpu")
            popup.set_active_model(vlm_model)
            popup.set_source_text(self._t("vlm_src_placeholder"), show_panel=False)
            popup.set_status(self._t("status_vlm_running", model=vlm_model, mode=mode_tag))
            threading.Thread(
                target=self._run_vlm_translate,
                args=(req_id, image, vlm_model),
                daemon=True,
            ).start()
        else:
            popup.set_status(self._t("status_ocr_running"))
            threading.Thread(
                target=self._run_ocr_and_translate,
                args=(req_id, image),
                daemon=True,
            ).start()

    def _pick_vlm_model(self) -> str:
        cur = self.config.default_model
        if any(k in cur.lower() for k in ("qwen3.5", "vl", "gemma4", "llava")):
            return cur
        return self.config.vlm_model

    def _on_retranslate_text(self, popup: TranslationPopup, text: str) -> None:
        popup.clear_translation(self._t("status_translating"))
        self._start_text_translation(popup, text, ocr_ms=0.0)

    def _on_retranslate_image(self, popup: TranslationPopup) -> None:
        if popup.last_image is None:
            return
        popup.clear_translation(self._t("status_vlm_formula"))
        req_id = self._alloc_request(popup)
        vlm_model = self._pick_vlm_model()
        popup.set_active_model(vlm_model)
        threading.Thread(
            target=self._run_vlm_translate,
            args=(req_id, popup.last_image, vlm_model, False),
            daemon=True,
        ).start()

    def _on_extract_latex_image(self, popup: TranslationPopup) -> None:
        if popup.last_image is None:
            return
        popup.clear_translation(self._t("status_extracting_latex"))
        req_id = self._alloc_request(popup)
        vlm_model = self._pick_vlm_model()
        popup.set_active_model(vlm_model)
        threading.Thread(
            target=self._run_vlm_translate,
            args=(req_id, popup.last_image, vlm_model, True),
            daemon=True,
        ).start()

    # --- In-Place Image Translation Pipeline & Interactive Sticker ---

    def _alloc_img_request(self, win: TranslatedImageWindow) -> int:
        with self._req_lock:
            self._img_req_counter += 1
            rid = self._img_req_counter
            self._img_req_to_win[rid] = win
            self._win_active_req[id(win)] = rid
            return rid

    def _is_img_stale(self, req_id: int) -> bool:
        with self._req_lock:
            win = self._img_req_to_win.get(req_id)
            if win is None:
                return True
            return self._win_active_req.get(id(win)) != req_id

    def _win_for_img_req(self, req_id: int) -> Optional[TranslatedImageWindow]:
        with self._req_lock:
            win = self._img_req_to_win.get(req_id)
            if win is None or self._win_active_req.get(id(win)) != req_id:
                return None
            return win

    def _on_popup_image_translate(self, popup: TranslationPopup) -> None:
        img = popup.last_image
        if img is None:
            return
        anchor = popup.last_snip_rect or popup.frameGeometry()
        # Auto-hide the original text card so the translated image sticker stays clean & unobstructed
        popup.hide()
        self._launch_image_translation(img, anchor_rect=anchor)

    def _on_external_image_open_requested(self, image: Image.Image, model: str) -> None:
        if isinstance(image, Image.Image):
            self._launch_image_translation(image, anchor_rect=None, model_override=model)

    def _launch_image_translation(
        self,
        image: Image.Image,
        anchor_rect: Optional[QRect] = None,
        model_override: str = "",
    ) -> None:
        win = TranslatedImageWindow(
            image=image,
            config=self.config,
            installed_models=self._installed_models,
            anchor_rect=anchor_rect,
        )
        win.retranslate_model_requested.connect(self._on_img_retranslate_model)
        win.retranslate_block_requested.connect(self._on_img_retranslate_block)
        win.toggle_abbreviations_requested.connect(self._on_img_toggle_abbreviations)
        win.open_vlm_card_requested.connect(self._on_img_to_vlm_card)
        win.open_text_card_requested.connect(self._on_img_to_text_card)
        win.closed_by_user.connect(self._on_img_window_closed)
        self._image_windows.append(win)
        win.show()
        win.raise_()
        win.activateWindow()
        win.set_progress(self._t("img_status_ocr"))

        req_id = self._alloc_img_request(win)
        target_model = (model_override or "").strip() or self.config.default_model
        threading.Thread(
            target=self._run_full_image_translate,
            args=(req_id, image, target_model),
            daemon=True,
        ).start()

    def _run_full_image_translate(self, req_id: int, image: Image.Image, model_id: str) -> None:
        try:
            res = self.image_translator.translate_image(
                image=image,
                config=self.config,
                model_id=model_id,
                should_cancel=lambda: self._is_img_stale(req_id),
                on_layout_ready=lambda layout_res: (
                    None if self._is_img_stale(req_id) else self.signals.img_layout_ready.emit(req_id, layout_res)
                ),
                on_progress=lambda done, total: (
                    None if self._is_img_stale(req_id) else self.signals.img_progress.emit(req_id, done, total)
                ),
            )
            if not self._is_img_stale(req_id):
                self.signals.img_done.emit(req_id, res)
        except Exception as e:
            if not self._is_img_stale(req_id):
                self.signals.img_error.emit(req_id, self._t("err_pipeline_failed", err=e))

    def _on_img_retranslate_model(self, win: TranslatedImageWindow, model_id: str) -> None:
        self.config.default_model = model_id
        self.config.save()
        self._sync_all_popups_settings()
        res = win.result
        for b in res.blocks:
            if not b.skipped:
                b.translated_text = ""
                b.restore_original = False
                b.user_edited = False
        win.refresh_rendered_blocks()
        active_n = len(res.active_blocks())
        win.set_progress(self._t("img_status_translating", done=0, total=max(1, active_n), model=model_id))

        req_id = self._alloc_img_request(win)

        def job():
            try:
                self.image_translator.translate_prepared(
                    result=res,
                    config=self.config,
                    model_id=model_id,
                    should_cancel=lambda: self._is_img_stale(req_id),
                    on_progress=lambda done, total: (
                        None if self._is_img_stale(req_id) else self.signals.img_progress.emit(req_id, done, total)
                    ),
                )
                if not self._is_img_stale(req_id):
                    self.signals.img_done.emit(req_id, res)
            except Exception as e:
                if not self._is_img_stale(req_id):
                    self.signals.img_error.emit(req_id, self._t("err_ollama_failed", err=e))

        threading.Thread(target=job, daemon=True).start()

    def _on_img_retranslate_block(self, win: TranslatedImageWindow, block_id: int) -> None:
        res = win.result
        target = next((b for b in res.blocks if b.block_id == block_id), None)
        if target is None:
            return
        target.restore_original = False
        target.user_edited = False
        win.set_progress(self._t("img_status_retrans_block"))
        req_id = self._alloc_img_request(win)
        model_id = res.model_id or self.config.default_model

        def job():
            try:
                translate_image_blocks(
                    blocks=[target],
                    translator=self.translator,
                    model_id=model_id,
                    target_lang=self.config.target_lang,
                    cpu_only=self.config.cpu_only,
                    keep_alive=self.config.keep_alive,
                    glossary=self.config.glossary,
                    translation_style=self.config.translation_style,
                    custom_styles=self.config.custom_styles,
                    preserve_abbreviations=self.config.image_preserve_abbreviations,
                    should_cancel=lambda: self._is_img_stale(req_id),
                )
                if not self._is_img_stale(req_id):
                    self.signals.img_done.emit(req_id, res)
            except Exception as e:
                if not self._is_img_stale(req_id):
                    self.signals.img_error.emit(req_id, self._t("err_ollama_failed", err=e))

        threading.Thread(target=job, daemon=True).start()

    def _on_img_toggle_abbreviations(self, win: TranslatedImageWindow, preserve_abbr: bool) -> None:
        self.config.image_preserve_abbreviations = preserve_abbr
        self.config.save()
        win.set_progress(self._t("img_status_ocr"))
        req_id = self._alloc_img_request(win)
        model_id = win.result.model_id or self.config.default_model
        threading.Thread(
            target=self._run_full_image_translate,
            args=(req_id, win.source_image, model_id),
            daemon=True,
        ).start()

    def _on_img_to_vlm_card(self, image: Image.Image) -> None:
        popup = self._acquire_popup_for_new_capture(auto_pin=True)
        popup.reset_compare_cache()
        popup.set_snip_image(image)
        popup.set_source_text(self._t("vlm_src_placeholder"), show_panel=False)
        popup.clear_translation(self._t("status_vlm_formula"))
        popup.show_for_rect(None)
        req_id = self._alloc_request(popup)
        vlm_model = self._pick_vlm_model()
        popup.set_active_model(vlm_model)
        threading.Thread(
            target=self._run_vlm_translate,
            args=(req_id, image, vlm_model, False),
            daemon=True,
        ).start()

    def _on_img_to_text_card(self, image: Image.Image, combined_text: str) -> None:
        popup = self._acquire_popup_for_new_capture(auto_pin=True)
        popup.reset_compare_cache()
        popup.set_snip_image(image)
        popup.set_source_text(combined_text, show_panel=False)
        popup.clear_translation()
        popup.show_for_rect(None)
        if combined_text.strip():
            self._start_text_translation(popup, combined_text, ocr_ms=0.0)
        else:
            popup.set_status(self._t("status_no_text"))

    def _on_img_window_closed(self, win: TranslatedImageWindow) -> None:
        if win in self._image_windows:
            self._image_windows.remove(win)
        with self._req_lock:
            self._win_active_req.pop(id(win), None)
            for rid, w in list(self._img_req_to_win.items()):
                if w is win:
                    self._img_req_to_win.pop(rid, None)

    def _on_img_layout_ready(self, req_id: int, res: ImageTranslationResult) -> None:
        win = self._win_for_img_req(req_id)
        if win is None:
            return
        win.apply_layout_result(res)
        active = res.active_blocks()
        if not active:
            win.set_progress("")
            win.show_toast(self._t("img_status_no_text"), 2600)
        else:
            win.set_progress(
                self._t("img_status_translating", done=0, total=len(active), model=self.config.default_model)
            )

    def _on_img_progress(self, req_id: int, done: int, total: int) -> None:
        win = self._win_for_img_req(req_id)
        if win is None:
            return
        win.refresh_rendered_blocks()
        win.set_progress(
            self._t("img_status_translating", done=done, total=total, model=win.result.model_id or self.config.default_model)
        )

    def _on_img_done(self, req_id: int, res: ImageTranslationResult) -> None:
        win = self._win_for_img_req(req_id)
        if win is None:
            return
        win.refresh_rendered_blocks()
        active = res.active_blocks()
        if active:
            summary = self._t(
                "img_status_done",
                model=res.model_id or self.config.default_model,
                n=len(active),
                ocr=res.ocr_ms,
                tr=res.translate_ms / 1000.0,
            )
            win.set_progress("")
            win.show_toast(summary, 2400)
            src_joined = "\n".join(b.source_text for b in active if b.source_text)
            tr_joined = "\n".join(b.translated_text for b in active if b.translated_text)
            if tr_joined:
                self.history.add(
                    source=src_joined,
                    translation=tr_joined,
                    model=res.model_id or self.config.default_model,
                    style=self.config.translation_style,
                    kind="image_inplace",
                )
                if self._history_win is not None and self._history_win.isVisible():
                    self._history_win.refresh_list()
        else:
            win.set_progress("")

    def _on_img_error(self, req_id: int, err: str) -> None:
        win = self._win_for_img_req(req_id)
        if win is None:
            return
        win.set_progress("")
        win.show_toast(err, 3200)

    def _render_image_on_main_thread(self, res: ImageTranslationResult) -> Image.Image:
        """Thread-safe dispatch to composite QPainter output on Qt GUI thread for local bridge."""
        holder: Dict[str, object] = {}
        evt = threading.Event()
        self.signals.bridge_render_requested.emit(res, holder, evt)
        evt.wait(timeout=10.0)
        img = holder.get("image")
        return img if isinstance(img, Image.Image) else res.clean_bg_image

    def _on_bridge_render_requested(
        self,
        res: ImageTranslationResult,
        holder: dict,
        evt: threading.Event,
    ) -> None:
        try:
            qimg = render_translated_qimage(
                res,
                font_family=pick_editorial_font(self.config.font_family),
                font_scale=self.config.image_font_scale,
                show_original=False,
                highlight_block_id=None,
            )
            holder["image"] = qimage_to_pil(qimg)
        except Exception:
            holder["image"] = res.clean_bg_image
        finally:
            evt.set()

    def _start_text_translation(self, popup: TranslationPopup, text: str, ocr_ms: float) -> None:
        req_id = self._alloc_request(popup)
        mode_tag = self._t("mode_cpu") if self.config.cpu_only else self._t("mode_gpu")
        popup.set_status(self._t("status_translating_model", model=self.config.default_model, mode=mode_tag))
        threading.Thread(
            target=self._run_text_translate,
            args=(req_id, text, ocr_ms),
            daemon=True,
        ).start()

    def _run_ocr_only(self, req_id: int, image: Image.Image) -> None:
        try:
            res = self.ocr.recognize(image)
            if self._is_stale(req_id):
                return
            self.signals.ocr_done.emit(req_id, res.text, res.elapsed_ms, True)
        except Exception as e:
            self.signals.error.emit(req_id, self._t("err_ocr_failed", err=e))

    def _run_ocr_and_translate(self, req_id: int, image: Image.Image) -> None:
        try:
            res = self.ocr.recognize(image)
            if self._is_stale(req_id):
                return
            self.signals.ocr_done.emit(req_id, res.text, res.elapsed_ms, False)
            if not res.text.strip():
                # Seamless auto-fallback to local VLM when OCR finds no text (formulas/art fonts)
                vlm_model = self._pick_vlm_model()
                self.signals.error.emit(req_id, self._t("err_ocr_fallback_vlm", model=vlm_model))
                self._run_vlm_translate(req_id, image, vlm_model)
                return
            self._run_text_translate(req_id, res.text, res.elapsed_ms)
        except Exception as e:
            self.signals.error.emit(req_id, self._t("err_pipeline_failed", err=e))

    def _run_text_translate(self, req_id: int, text: str, ocr_ms: float) -> None:
        try:
            model_id = self.config.default_model
            self._set_req_meta(req_id, model_id, is_vlm=False)
            effective_text = text
            if getattr(self.config, "citation_mode", "hide") == "hide":
                stripped, _hits = strip_citations(text)
                if stripped:
                    effective_text = stripped
            for chunk, metrics in self.translator.translate_stream(
                text=effective_text,
                model_id=model_id,
                target_lang=self.config.target_lang,
                cpu_only=self.config.cpu_only,
                keep_alive=self.config.keep_alive,
                should_cancel=lambda: self._is_stale(req_id),
                glossary=self.config.glossary,
                translation_style=self.config.translation_style,
                custom_styles=self.config.custom_styles,
                enable_repetition_guard=getattr(self.config, "enable_repetition_guard", True),
            ):
                if self._is_stale(req_id):
                    return
                if chunk:
                    self.signals.chunk_ready.emit(req_id, chunk)
                if metrics is not None:
                    self.signals.translation_done.emit(req_id, metrics, ocr_ms)
        except Exception as e:
            self.signals.error.emit(req_id, self._t("err_ollama_failed", err=e))

    def _run_vlm_translate(
        self,
        req_id: int,
        image: Image.Image,
        vlm_model: str,
        extract_latex_only: bool = False,
    ) -> None:
        try:
            self._set_req_meta(req_id, vlm_model, is_vlm=True)
            for chunk, metrics in self.translator.translate_image_stream(
                image=image,
                model_id=vlm_model,
                target_lang=self.config.target_lang,
                cpu_only=self.config.cpu_only,
                keep_alive=self.config.keep_alive,
                should_cancel=lambda: self._is_stale(req_id),
                extract_latex_only=extract_latex_only,
                enable_repetition_guard=getattr(self.config, "enable_repetition_guard", True),
            ):
                if self._is_stale(req_id):
                    return
                if chunk:
                    self.signals.chunk_ready.emit(req_id, chunk)
                if metrics is not None:
                    self.signals.translation_done.emit(req_id, metrics, 0.0)
        except Exception as e:
            self.signals.error.emit(req_id, self._t("err_vlm_failed", err=e))

    def _on_ocr_done(self, req_id: int, text: str, ocr_ms: float, ocr_only: bool) -> None:
        popup = self._popup_for_req(req_id)
        if popup is None:
            return
        popup.set_source_text(text, show_panel=False)
        if ocr_only:
            if text.strip():
                QGuiApplication.clipboard().setText(text)
                popup.set_translation_text(text)
                popup.set_status(self._t("status_ocr_only", ocr=ocr_ms))
                popup.show_toast(self._t("toast_copied_src"))
            else:
                popup.set_translation_text(self._t("status_no_text"), muted=True)
                popup.set_status(self._t("status_ocr_only", ocr=ocr_ms))
        else:
            mode_tag = self._t("mode_cpu") if self.config.cpu_only else self._t("mode_gpu")
            popup.set_status(
                self._t("status_ocr_then_translate", ocr=ocr_ms, model=self.config.default_model, mode=mode_tag)
            )

    def _on_chunk_ready(self, req_id: int, chunk: str) -> None:
        popup = self._popup_for_req(req_id)
        if popup is None:
            return
        popup.append_translation(chunk)

    def _on_translation_done(self, req_id: int, metrics: StreamMetrics, ocr_ms: float) -> None:
        popup = self._popup_for_req(req_id)
        if popup is None:
            self._pop_req_meta(req_id)
            return
        req_model, is_vlm = self._pop_req_meta(req_id)
        model_used = req_model or self.config.default_model
        if is_vlm:
            popup.set_active_model(model_used)
        if metrics.aborted_repetition and metrics.clean_text:
            popup.set_translation_text(metrics.clean_text)
        popup.finalize_translation(model_used)
        txt = popup.translation_text.strip()
        if txt:
            self.history.add(
                source=popup.source_text,
                translation=txt,
                model=model_used,
                style=self.config.translation_style,
                kind="vlm" if (is_vlm or self.config.vlm_mode) else ("snip" if ocr_ms > 0 else "clipboard"),
            )
            if self._history_win is not None and self._history_win.isVisible():
                self._history_win.refresh_list()
        if self.config.auto_copy_translation and txt:
            QGuiApplication.clipboard().setText(txt)
        parts = [model_used]
        if ocr_ms > 0:
            parts.append(f"OCR {ocr_ms:.0f}ms")
        parts.append(self._t("ttft_fmt", ms=metrics.ttft_ms))
        parts.append(self._t("trans_fmt", s=metrics.total_ms / 1000))
        if metrics.tokens > 0 and metrics.total_ms > 0:
            tps = metrics.tokens / (metrics.total_ms / 1000.0)
            parts.append(f"{tps:.0f} tok/s")
        mode_tag = self._t("mode_cpu") if self.config.cpu_only else self._t("mode_gpu")
        parts.append(mode_tag)
        if metrics.aborted_repetition:
            parts.append(self._t("rep_guard_tag"))
            popup.show_toast(self._t("rep_guard_toast"), 2800)
        popup.set_status(" · ".join(parts))

    def _on_worker_error(self, req_id: int, err: str) -> None:
        popup = self._popup_for_req(req_id)
        if popup is None:
            return
        popup.set_status(err)

    def _on_unload_vram(self, popup: Optional[TranslationPopup]) -> None:
        if popup is not None:
            popup.set_status(self._t("status_unloading_vram"))

        def job():
            cnt = self.translator.unload_all_models()
            self.signals.vram_unloaded.emit(popup, cnt)

        threading.Thread(target=job, daemon=True).start()

    def _on_vram_unloaded(self, popup: Optional[TranslationPopup], count: int) -> None:
        msg = self._t("vram_freed_n", n=count) if count > 0 else self._t("vram_none")
        if popup is not None:
            popup.show_toast(msg, 1600)
        else:
            self.tray.showMessage(self._t("vram_freed_title"), msg, QSystemTrayIcon.MessageIcon.Information, 2500)

    def quit(self) -> None:
        self._stop_realtime_subtitle()
        self.ocr_bridge.stop()
        self.hotkey_filter.unregister_all()
        self.close_all_popups()
        self.tray.hide()
        self.app.quit()


def main() -> int:
    QApplication.setHighDpiScaleFactorRoundingPolicy(
        Qt.HighDpiScaleFactorRoundingPolicy.PassThrough
    )
    app = QApplication(sys.argv)
    app.setWindowIcon(make_tray_icon())
    app.setQuitOnLastWindowClosed(False)
    controller = ScreenTranslatorController(app)
    app._controller = controller
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
