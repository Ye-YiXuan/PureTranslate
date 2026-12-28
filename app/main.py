from __future__ import annotations

import os
import sys
import threading
from typing import Dict, List, Optional

from PIL import Image
from PySide6.QtCore import QObject, QRect, Qt, Signal
from PySide6.QtGui import QAction, QColor, QFont, QGuiApplication, QIcon, QPainter, QPixmap
from PySide6.QtWidgets import QApplication, QMenu, QSystemTrayIcon

from .appearance_dialog import AppearanceDialog
from .audio_subtitle import AudioSubtitleWindow
from .benchmark_dialog import BenchmarkDialog
from .config import AppConfig, CONFIG_PATH
from .history_dialog import HistoryDialog
from .history_store import HistoryEntry, HistoryStore
from .hotkeys import WinHotkeyFilter
from .i18n import tr
from .local_bridge import LocalOCRBridgeServer
from .ocr_engine import LocalOCREngine
from .popup_window import TranslationPopup
from .rich_academic import strip_citations
from .snip_overlay import MultiScreenSnipper
from .subtitle_tracker import SubtitleOverlayWindow
from .translator import OllamaTranslator, StreamMetrics


def make_tray_icon() -> QIcon:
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
        self.ocr_bridge = LocalOCRBridgeServer(
            self.ocr,
            config=self.config,
            translator=self.translator,
            history=self.history,
            on_popup_request=lambda text, model, style: self.signals.external_popup_requested.emit(
                text, model, style
            ),
        )
        self.ocr_bridge.start()
        self.snipper = MultiScreenSnipper()
        self.hotkey_filter = WinHotkeyFilter()

        self._installed_models: List[str] = []
        self._popups: List[TranslationPopup] = []
        self._reusable_popup: Optional[TranslationPopup] = None
        self._subtitle_win: Optional[SubtitleOverlayWindow] = None
        self._audio_sub_win: Optional[AudioSubtitleWindow] = None
        self._benchmark_win: Optional[BenchmarkDialog] = None
        self._appearance_win: Optional[AppearanceDialog] = None
        self._history_win: Optional[HistoryDialog] = None

        self._mode = "translate"  # "translate" | "ocr_only" | "subtitle"
        self._req_counter = 0
        self._req_lock = threading.Lock()
        self._req_to_popup: Dict[int, TranslationPopup] = {}
        self._popup_active_req: Dict[int, int] = {}  # id(popup) -> latest req_id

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
        self.snipper.captured.connect(self._on_region_captured)
        self.signals.ocr_done.connect(self._on_ocr_done)
        self.signals.chunk_ready.connect(self._on_chunk_ready)
        self.signals.translation_done.connect(self._on_translation_done)
        self.signals.error.connect(self._on_worker_error)
        self.signals.models_loaded.connect(self._on_models_loaded)
        self.signals.vram_unloaded.connect(self._on_vram_unloaded)
        self.signals.external_popup_requested.connect(self._on_external_popup_requested)

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self.config.ui_language, **kwargs)

    def _setup_tray(self) -> None:
        self.tray = QSystemTrayIcon(make_tray_icon(), self.app)
        self._rebuild_tray_menu()
        self.tray.activated.connect(self._on_tray_activated)
        self.tray.show()

    def _rebuild_tray_menu(self) -> None:
        self.tray.setToolTip(self._t("tray_tooltip"))
        menu = QMenu()
        hk = self.config.hotkeys

        act_snip = QAction(self._t("menu_snip_translate", hk=hk["snip_translate"]), menu)
        act_snip.triggered.connect(self.start_snip_translate)
        menu.addAction(act_snip)

        act_audio = QAction(self._t("menu_audio_sub", hk=hk.get("audio_subtitle", "Alt+A")), menu)
        act_audio.triggered.connect(self.start_audio_subtitle)
        menu.addAction(act_audio)

        act_sub = QAction(self._t("menu_ocr_sub", hk=hk.get("realtime_subtitle", "Alt+R")), menu)
        act_sub.triggered.connect(self.start_realtime_subtitle)
        menu.addAction(act_sub)

        act_ocr = QAction(self._t("menu_snip_ocr", hk=hk["snip_ocr"]), menu)
        act_ocr.triggered.connect(self.start_snip_ocr)
        menu.addAction(act_ocr)

        act_clip = QAction(self._t("menu_clip_translate", hk=hk["clipboard_translate"]), menu)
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

        act_hist = QAction(self._t("menu_history", hk=hk.get("history", "Alt+H")), menu)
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
        self._reusable_popup = None
        self._req_to_popup.clear()
        self._popup_active_req.clear()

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

    def _register_hotkeys(self) -> None:
        self.app.installNativeEventFilter(self.hotkey_filter)
        results = [
            self.hotkey_filter.register(self.config.hotkeys["snip_translate"], self.start_snip_translate),
            self.hotkey_filter.register(self.config.hotkeys["snip_ocr"], self.start_snip_ocr),
            self.hotkey_filter.register(self.config.hotkeys["clipboard_translate"], self.translate_clipboard),
            self.hotkey_filter.register(
                self.config.hotkeys.get("realtime_subtitle", "Alt+R"),
                self.start_realtime_subtitle,
            ),
            self.hotkey_filter.register(
                self.config.hotkeys.get("audio_subtitle", "Alt+A"),
                self.start_audio_subtitle,
            ),
            self.hotkey_filter.register(
                self.config.hotkeys.get("history", "Alt+H"),
                self.open_history,
            ),
        ]
        failed = [msg for ok, msg in results if not ok]
        if failed:
            self.tray.showMessage(self._t("hotkey_warn_title"), "\n".join(failed), QSystemTrayIcon.MessageIcon.Warning, 4000)
        else:
            hk = self.config.hotkeys
            self.tray.showMessage(
                self._t("ready_title"),
                self._t(
                    "ready_body",
                    q=hk["snip_translate"],
                    a=hk.get("audio_subtitle", "Alt+A"),
                    r=hk.get("realtime_subtitle", "Alt+R"),
                ),
                QSystemTrayIcon.MessageIcon.Information,
                3000,
            )

    def _background_init(self) -> None:
        try:
            self.ocr.load()
        except Exception:
            pass
        models = self.translator.list_models()
        self.signals.models_loaded.emit(models)

    def _refresh_models_async(self) -> None:
        def job():
            models = self.translator.list_models()
            self.signals.models_loaded.emit(models)

        threading.Thread(target=job, daemon=True).start()

    def _on_models_loaded(self, models: list) -> None:
        self._installed_models = models
        for p in self._popups:
            p.sync_from_config(models)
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
        self.snipper.start(self._t("hint_snip_translate"))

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

    def _on_region_captured(self, image: Image.Image, snip_rect: QRect) -> None:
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
            effective_text = text
            if getattr(self.config, "citation_mode", "hide") == "hide":
                stripped, _hits = strip_citations(text)
                if stripped:
                    effective_text = stripped
            for chunk, metrics in self.translator.translate_stream(
                text=effective_text,
                model_id=self.config.default_model,
                target_lang=self.config.target_lang,
                cpu_only=self.config.cpu_only,
                keep_alive=self.config.keep_alive,
                should_cancel=lambda: self._is_stale(req_id),
                glossary=self.config.glossary,
                translation_style=self.config.translation_style,
                custom_styles=self.config.custom_styles,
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
            for chunk, metrics in self.translator.translate_image_stream(
                image=image,
                model_id=vlm_model,
                target_lang=self.config.target_lang,
                cpu_only=self.config.cpu_only,
                keep_alive=self.config.keep_alive,
                should_cancel=lambda: self._is_stale(req_id),
                extract_latex_only=extract_latex_only,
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
            return
        model_used = self.config.default_model
        popup.finalize_translation(model_used)
        txt = popup.translation_text.strip()
        if txt:
            self.history.add(
                source=popup.source_text,
                translation=txt,
                model=model_used,
                style=self.config.translation_style,
                kind="vlm" if self.config.vlm_mode else ("snip" if ocr_ms > 0 else "clipboard"),
            )
            if self._history_win is not None and self._history_win.isVisible():
                self._history_win.refresh_list()
        if self.config.auto_copy_translation and txt:
            QGuiApplication.clipboard().setText(txt)
        parts = [self.config.default_model]
        if ocr_ms > 0:
            parts.append(f"OCR {ocr_ms:.0f}ms")
        parts.append(self._t("ttft_fmt", ms=metrics.ttft_ms))
        parts.append(self._t("trans_fmt", s=metrics.total_ms / 1000))
        if metrics.tokens > 0 and metrics.total_ms > 0:
            tps = metrics.tokens / (metrics.total_ms / 1000.0)
            parts.append(f"{tps:.0f} tok/s")
        mode_tag = self._t("mode_cpu") if self.config.cpu_only else self._t("mode_gpu")
        parts.append(mode_tag)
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
    app.setQuitOnLastWindowClosed(False)
    controller = ScreenTranslatorController(app)
    app._controller = controller
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
