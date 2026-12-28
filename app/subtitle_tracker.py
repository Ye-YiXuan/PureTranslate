from __future__ import annotations

import difflib
import re
import threading
import time
from collections import deque
from typing import Deque, List, Optional

import numpy as np
from PIL import Image
from PySide6.QtCore import QPoint, QRect, Qt, QTimer, Signal, QObject
from PySide6.QtGui import QAction, QActionGroup, QColor, QFont, QGuiApplication, QPainter, QPen
from PySide6.QtWidgets import (
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig, BUILTIN_PRESETS, TARGET_LANGUAGES
from .i18n import resolve_ui_language, tr
from .ocr_engine import LocalOCREngine
from .popup_window import clean_model_output, pangu_spacing, pick_editorial_font, _menu_qss
from .snip_overlay import qpixmap_to_pil
from .translator import OllamaTranslator, StreamMetrics


def normalize_subtitle_text(text: str) -> str:
    """Normalize OCR subtitle text for deduplication."""
    s = re.sub(r"\s+", " ", (text or "").strip())
    # Drop tiny stray punctuation jitter at edges
    s = s.strip("|_~`•·")
    return s


def is_similar_subtitle(a: str, b: str, threshold: float = 0.88) -> bool:
    """Return True if two OCR subtitle strings represent the same spoken line."""
    na = normalize_subtitle_text(a).lower()
    nb = normalize_subtitle_text(b).lower()
    if na == nb:
        return True
    if not na or not nb:
        return False
    # Fast length pre-check
    shorter, longer = (na, nb) if len(na) <= len(nb) else (nb, na)
    if len(shorter) / max(1, len(longer)) < 0.72:
        return False
    return difflib.SequenceMatcher(None, na, nb).ratio() >= threshold


def frame_thumbnail(image: Image.Image, size=(96, 32)) -> np.ndarray:
    """Downsample captured region to tiny grayscale array for <1ms frame-diff gating."""
    small = image.convert("L").resize(size, Image.Resampling.BILINEAR)
    return np.asarray(small, dtype=np.int16)


def frames_significantly_differ(
    prev_thumb: Optional[np.ndarray],
    cur_thumb: np.ndarray,
    mad_threshold: float = 3.2,
    changed_ratio_threshold: float = 0.018,
) -> bool:
    """Cheap pixel-change gate: skips OCR completely when subtitle frame is static."""
    if prev_thumb is None or prev_thumb.shape != cur_thumb.shape:
        return True
    diff = np.abs(cur_thumb - prev_thumb)
    mad = float(diff.mean())
    changed_ratio = float((diff > 18).mean())
    return mad >= mad_threshold or changed_ratio >= changed_ratio_threshold


class RegionFrameOverlay(QWidget):
    """Click-through subtle dashed outline marking the monitored subtitle region.

    Drawn 3px OUTSIDE the actual capture rect so the dashed border is never captured by OCR!
    """

    BORDER_PAD = 4

    def __init__(self, monitor_rect: QRect) -> None:
        super().__init__(None)
        self._monitor_rect = QRect(monitor_rect)
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
            | Qt.WindowType.WindowTransparentForInput
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.set_monitor_rect(monitor_rect)

    def set_monitor_rect(self, rect: QRect) -> None:
        self._monitor_rect = QRect(rect)
        p = self.BORDER_PAD
        self.setGeometry(
            rect.left() - p,
            rect.top() - p,
            rect.width() + p * 2,
            rect.height() + p * 2,
        )
        self.update()

    def paintEvent(self, event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        pen = QPen(QColor(56, 189, 248, 170), 1.5, Qt.PenStyle.DashLine)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawRoundedRect(self.rect().adjusted(1, 1, -2, -2), 5, 5)


class _SubtitleSignals(QObject):
    ocr_detected = Signal(int, str, float)            # seq_id, ocr_text, ocr_ms
    chunk_ready = Signal(int, str)                    # seq_id, chunk
    translation_done = Signal(int, str, object, float) # seq_id, final_text, metrics, ocr_ms
    silent_clear = Signal()                           # region empty for >1.8s
    error = Signal(int, str)


def _subtitle_qss(style_mode: str, font_family: str, font_size: int) -> str:
    src_size = max(11, int(font_size * 0.65))
    if style_mode == "paper":
        return f"""
        QFrame#SubCard {{
            background-color: rgba(250, 250, 248, 244);
            border: 1px solid rgba(15, 23, 42, 24);
            border-radius: 12px;
        }}
        QLabel#SubSource {{
            color: #64748b;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: {src_size}px;
        }}
        QLabel#SubText {{
            color: #1e293b;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: {font_size}px;
            font-weight: 500;
        }}
        QLabel#SubText[dimmed="true"] {{
            color: #94a3b8;
        }}
        QFrame#HoverBar {{
            background-color: rgba(255, 255, 255, 235);
            border: 1px solid rgba(15, 23, 42, 20);
            border-radius: 7px;
        }}
        QPushButton#MiniBtn {{
            background: transparent;
            border: none;
            color: #475569;
            padding: 2px 6px;
            border-radius: 5px;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: 11px;
        }}
        QPushButton#MiniBtn:hover {{
            background-color: rgba(15, 23, 42, 14);
            color: #0f172a;
        }}
        """

    # Default: Cinema dark-smoke pill — crisp legible subtitles over videos & games
    return f"""
    QFrame#SubCard {{
        background-color: rgba(16, 18, 22, 218);
        border: 1px solid rgba(255, 255, 255, 22);
        border-radius: 12px;
    }}
    QLabel#SubSource {{
        color: rgba(203, 213, 225, 205);
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: {src_size}px;
    }}
    QLabel#SubText {{
        color: #f8fafc;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: {font_size}px;
        font-weight: 500;
    }}
    QLabel#SubText[dimmed="true"] {{
        color: rgba(203, 213, 225, 130);
    }}
    QFrame#HoverBar {{
        background-color: rgba(30, 32, 38, 230);
        border: 1px solid rgba(255, 255, 255, 24);
        border-radius: 7px;
    }}
    QPushButton#MiniBtn {{
        background: transparent;
        border: none;
        color: #d4d7de;
        padding: 2px 6px;
        border-radius: 5px;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: 11px;
    }}
    QPushButton#MiniBtn:hover {{
        background-color: rgba(255, 255, 255, 26);
        color: #ffffff;
    }}
    """


class SubtitleOverlayWindow(QWidget):
    """Cinema/PureRef-grade real-time floating subtitle tracker."""

    reselect_requested = Signal()
    switch_to_audio_requested = Signal()
    stopped = Signal()
    settings_changed = Signal()

    SHADOW_PAD = 14

    def __init__(
        self,
        config: AppConfig,
        ocr: LocalOCREngine,
        translator: OllamaTranslator,
        installed_models: List[str],
    ) -> None:
        super().__init__(None)
        self._config = config
        self._ocr = ocr
        self._translator = translator
        self._installed_models = list(installed_models)
        self._font_family = pick_editorial_font()

        self._monitor_rect: Optional[QRect] = None
        self._region_frame: Optional[RegionFrameOverlay] = None
        self._show_frame = True
        self._paused = False
        self._click_through = False

        # Tracking pipeline state
        self._signals = _SubtitleSignals()
        self._prev_thumb: Optional[np.ndarray] = None
        self._last_ocr_text = ""
        self._pending_ocr_text = ""
        self._pending_since: float = 0.0
        self._empty_since: Optional[float] = None
        self._context_history: Deque[str] = deque(maxlen=2)
        self._busy = False
        self._seq_id = 0
        self._seq_lock = threading.Lock()
        self._status_summary = self._bi("等待字幕变化…", "Waiting for subtitles…")
        self._current_stream_text = ""

        # Drag state
        self._drag_start: Optional[QPoint] = None
        self._win_origin: Optional[QPoint] = None
        self._drag_moved = False

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(self.SHADOW_PAD, self.SHADOW_PAD, self.SHADOW_PAD, self.SHADOW_PAD)

        self.card = QFrame()
        self.card.setObjectName("SubCard")
        sh = QGraphicsDropShadowEffect(self.card)
        sh.setBlurRadius(24)
        sh.setOffset(0, 6)
        sh.setColor(QColor(0, 0, 0, 90))
        self.card.setGraphicsEffect(sh)
        outer.addWidget(self.card)

        lay = QVBoxLayout(self.card)
        lay.setContentsMargins(24, 13, 24, 13)
        lay.setSpacing(5)

        self._src_label = QLabel("")
        self._src_label.setObjectName("SubSource")
        self._src_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._src_label.setWordWrap(True)
        self._src_label.setVisible(self._config.subtitle_bilingual)
        lay.addWidget(self._src_label)

        self._sub_label = QLabel(self._bi("正在监听字幕区域…", "Watching subtitle region…"))
        self._sub_label.setObjectName("SubText")
        self._sub_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._sub_label.setWordWrap(True)
        self._set_dimmed(True)
        lay.addWidget(self._sub_label)

        # Hover-only micro pill (zero layout jump)
        self._hover_bar = QFrame(self.card)
        self._hover_bar.setObjectName("HoverBar")
        hb = QHBoxLayout(self._hover_bar)
        hb.setContentsMargins(3, 2, 3, 2)
        hb.setSpacing(1)

        self._btn_pause = QPushButton("暂停")
        self._btn_pause.setObjectName("MiniBtn")
        self._btn_pause.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_pause.clicked.connect(self.toggle_pause)
        hb.addWidget(self._btn_pause)

        self._btn_reselect = QPushButton("重框")
        self._btn_reselect.setObjectName("MiniBtn")
        self._btn_reselect.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_reselect.clicked.connect(self._request_reselect)
        hb.addWidget(self._btn_reselect)

        self._btn_audio = QPushButton("切听译")
        self._btn_audio.setObjectName("MiniBtn")
        self._btn_audio.setToolTip("切换到系统音频实时听译（适合 YouTube 等逐词字幕）")
        self._btn_audio.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_audio.clicked.connect(self._switch_to_audio)
        hb.addWidget(self._btn_audio)

        self._btn_close = QPushButton("×")
        self._btn_close.setObjectName("MiniBtn")
        self._btn_close.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_close.clicked.connect(self.stop_tracking)
        hb.addWidget(self._btn_close)
        self._hover_bar.hide()

        # Polling timer (lightweight frame capture + diff check)
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._on_tick)

        # Auto-hide dashed region frame after 2.2s so movie watching stays clean
        self._frame_hide_timer = QTimer(self)
        self._frame_hide_timer.setSingleShot(True)
        self._frame_hide_timer.timeout.connect(self._auto_hide_region_frame)

        # Connect worker signals
        self._signals.ocr_detected.connect(self._on_ocr_detected)
        self._signals.chunk_ready.connect(self._on_chunk_ready)
        self._signals.translation_done.connect(self._on_translation_done)
        self._signals.silent_clear.connect(self._on_silent_clear)
        self._signals.error.connect(self._on_error)

        self.apply_appearance()

    @property
    def is_click_through(self) -> bool:
        return self._click_through

    def set_installed_models(self, models: List[str]) -> None:
        if models:
            self._installed_models = list(models)

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self._config.ui_language, **kwargs)

    def _bi(self, zh: str, en: str) -> str:
        return zh if resolve_ui_language(self._config.ui_language) == "zh" else en

    def apply_appearance(self) -> None:
        self.card.setStyleSheet(
            _subtitle_qss(self._config.subtitle_theme, self._font_family, self._config.subtitle_font_size)
        )
        self.setWindowOpacity(max(0.30, min(1.0, self._config.subtitle_opacity)))
        self._btn_pause.setText(self._t("sub_resume") if self._paused else self._t("sub_pause"))
        self._btn_reselect.setText(self._t("sub_reselect"))
        self._btn_audio.setText(self._t("sub_to_audio"))
        self._btn_audio.setToolTip(self._bi("切换到系统音频实时听译（适合 YouTube 等逐词字幕）", "Switch to live system audio subtitles (best for YouTube)"))
        self._src_label.setVisible(self._config.subtitle_bilingual and bool(self._src_label.text()))
        self._hover_bar.adjustSize()
        self._fit_size()

    def _set_dimmed(self, dimmed: bool) -> None:
        self._sub_label.setProperty("dimmed", "true" if dimmed else "false")
        self._sub_label.style().unpolish(self._sub_label)
        self._sub_label.style().polish(self._sub_label)

    def start_tracking(self, monitor_rect: QRect) -> None:
        self._monitor_rect = QRect(monitor_rect)
        self._prev_thumb = None
        self._last_ocr_text = ""
        self._empty_since = None
        self._context_history.clear()
        self._paused = False
        self._btn_pause.setText(self._t("sub_pause"))
        self._src_label.setText("")
        self._sub_label.setText(self._t("sub_listening_ocr"))
        self._set_dimmed(True)

        if self._region_frame is None:
            self._region_frame = RegionFrameOverlay(monitor_rect)
        else:
            self._region_frame.set_monitor_rect(monitor_rect)
        self._region_frame.show()
        self._show_frame = True
        self._frame_hide_timer.start(2200)

        self._fit_size()
        self._place_near_monitor_rect(monitor_rect)
        self.show()
        self.raise_()

        self._timer.start(max(250, int(self._config.subtitle_interval_ms)))
        # Trigger immediate first capture
        QTimer.singleShot(60, self._on_tick)

    def stop_tracking(self) -> None:
        self._timer.stop()
        self._frame_hide_timer.stop()
        with self._seq_lock:
            self._seq_id += 1
        if self._region_frame is not None:
            self._region_frame.hide()
            self._region_frame.close()
            self._region_frame = None
        self.hide()
        self.stopped.emit()

    def toggle_pause(self) -> None:
        self._paused = not self._paused
        self._btn_pause.setText(self._t("sub_resume") if self._paused else self._t("sub_pause"))
        if self._paused:
            self._set_dimmed(True)
            self._status_summary = self._bi("已暂停追踪", "Tracking paused")
        else:
            self._prev_thumb = None
            self._set_dimmed(False)
            self._on_tick()

    def set_click_through(self, enabled: bool) -> None:
        self._click_through = enabled
        self.setWindowFlag(Qt.WindowType.WindowTransparentForInput, enabled)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, enabled)
        self.show()
        self.raise_()

    def _auto_hide_region_frame(self) -> None:
        if self._region_frame is not None and self._show_frame:
            self._region_frame.hide()
            self._show_frame = False

    def _toggle_region_frame(self) -> None:
        if self._region_frame is None:
            return
        self._frame_hide_timer.stop()
        self._show_frame = not self._show_frame
        if self._show_frame:
            self._region_frame.show()
        else:
            self._region_frame.hide()

    def _request_reselect(self) -> None:
        self._timer.stop()
        if self._region_frame is not None:
            self._region_frame.hide()
        self.hide()
        self.reselect_requested.emit()

    def _switch_to_audio(self) -> None:
        self.stop_tracking()
        self.switch_to_audio_requested.emit()

    def _place_near_monitor_rect(self, rect: QRect) -> None:
        screen = QGuiApplication.screenAt(rect.center()) or QGuiApplication.primaryScreen()
        avail = screen.availableGeometry()
        # Center horizontally with the subtitle region, sit neatly below (or above if near bottom)
        cx = rect.center().x()
        x = cx - self.width() // 2
        y = rect.bottom() + 8 - self.SHADOW_PAD
        if y + self.height() - self.SHADOW_PAD > avail.bottom() - 8:
            y = rect.top() - self.height() + self.SHADOW_PAD - 8
        x = min(max(x, avail.left() + 4), max(avail.left() + 4, avail.right() - self.width() - 4))
        y = min(max(y, avail.top() + 4), max(avail.top() + 4, avail.bottom() - self.height() - 4))
        self.move(x, y)

    def _fit_size(self) -> None:
        # Comfortable cinema subtitle bar width (follows monitored strip width cleanly)
        base_w = 640
        if self._monitor_rect is not None:
            base_w = max(420, min(920, self._monitor_rect.width() + 40))
        self.card.setMinimumWidth(base_w)
        self.card.setMaximumWidth(min(980, base_w + 160))
        self._sub_label.setMaximumWidth(self.card.maximumWidth() - 48)
        self._src_label.setMaximumWidth(self.card.maximumWidth() - 48)
        self.card.adjustSize()
        target_w = max(base_w, self.card.sizeHint().width())
        target_h = max(56, self.card.sizeHint().height())
        self.resize(
            target_w + self.SHADOW_PAD * 2,
            target_h + self.SHADOW_PAD * 2,
        )
        self._position_hover_bar()

    def _position_hover_bar(self) -> None:
        cw = self.card.width()
        if cw <= 0:
            return
        bw = self._hover_bar.sizeHint().width()
        bh = self._hover_bar.sizeHint().height()
        self._hover_bar.resize(bw, bh)
        self._hover_bar.move(max(6, cw - bw - 8), 5)

    # --- Real-Time Capture & Pipeline ---

    def _capture_monitor_image(self) -> Optional[Image.Image]:
        if self._monitor_rect is None:
            return None
        r = self._monitor_rect
        screen = QGuiApplication.screenAt(r.center()) or QGuiApplication.primaryScreen()
        if screen is None:
            return None
        sg = screen.geometry()
        local_x = r.left() - sg.left()
        local_y = r.top() - sg.top()
        pix = screen.grabWindow(0, local_x, local_y, r.width(), r.height())
        if pix.isNull():
            return None
        return qpixmap_to_pil(pix)

    def _on_tick(self) -> None:
        if self._paused or self._busy or self._monitor_rect is None:
            return
        img = self._capture_monitor_image()
        if img is None:
            return

        thumb = frame_thumbnail(img)
        if not frames_significantly_differ(self._prev_thumb, thumb):
            return
        self._prev_thumb = thumb

        self._busy = True
        with self._seq_lock:
            self._seq_id += 1
            seq = self._seq_id

        threading.Thread(target=self._process_frame, args=(seq, img), daemon=True).start()

    def _is_stale(self, seq: int) -> bool:
        with self._seq_lock:
            return seq != self._seq_id

    def _process_frame(self, seq: int, img: Image.Image) -> None:
        try:
            ocr_res = self._ocr.recognize(img)
            if self._is_stale(seq):
                return

            raw = normalize_subtitle_text(ocr_res.text)
            if not raw:
                now = time.monotonic()
                if self._empty_since is None:
                    self._empty_since = now
                elif now - self._empty_since >= 1.8 and self._last_ocr_text:
                    self._last_ocr_text = ""
                    self._signals.silent_clear.emit()
                return

            self._empty_since = None

            # Anti-flicker: skip LLM if OCR text matches current displayed subtitle
            if is_similar_subtitle(raw, self._last_ocr_text):
                self._pending_ocr_text = ""
                return

            # Progressive-caption stability debounce (e.g. YouTube word-by-word captions):
            # If the subtitle is actively growing word-by-word, wait briefly for it to settle
            # (up to 1.4s max) instead of re-translating on every single word!
            now = time.monotonic()
            prev_ref = self._pending_ocr_text or self._last_ocr_text
            is_growing = (
                bool(prev_ref)
                and len(raw) > len(prev_ref)
                and raw.lower().startswith(prev_ref.lower()[: max(6, int(len(prev_ref) * 0.75))])
            )
            if is_growing:
                if not self._pending_ocr_text:
                    self._pending_since = now
                self._pending_ocr_text = raw
                if now - self._pending_since < 1.35:
                    # Wait for next tick to confirm stability before invoking LLM
                    self._prev_thumb = None
                    return

            self._pending_ocr_text = ""
            self._last_ocr_text = raw
            self._signals.ocr_detected.emit(seq, raw, ocr_res.elapsed_ms)

            ctx = list(self._context_history) if self._config.subtitle_context else None
            acc = []
            final_metrics = StreamMetrics()
            for chunk, metrics in self._translator.translate_stream(
                text=raw,
                model_id=self._config.default_model,
                target_lang=self._config.target_lang,
                cpu_only=self._config.cpu_only,
                keep_alive=self._config.keep_alive,
                should_cancel=lambda: self._is_stale(seq),
                context_lines=ctx,
            ):
                if self._is_stale(seq):
                    return
                if chunk:
                    acc.append(chunk)
                    self._signals.chunk_ready.emit(seq, chunk)
                if metrics is not None:
                    final_metrics = metrics

            final_text = clean_model_output("".join(acc))
            if final_text:
                self._context_history.append(raw)
                self._signals.translation_done.emit(seq, final_text, final_metrics, ocr_res.elapsed_ms)
        except Exception as e:
            if not self._is_stale(seq):
                self._signals.error.emit(seq, str(e))
        finally:
            self._busy = False

    def _on_ocr_detected(self, seq: int, ocr_text: str, ocr_ms: float) -> None:
        if self._is_stale(seq):
            return
        self._current_stream_text = ""
        self._src_label.setText(ocr_text)
        self._src_label.setVisible(self._config.subtitle_bilingual)

    def _on_chunk_ready(self, seq: int, chunk: str) -> None:
        if self._is_stale(seq):
            return
        self._current_stream_text += chunk
        self._set_dimmed(False)
        self._sub_label.setText(pangu_spacing(self._current_stream_text))
        self._fit_size()

    def _on_translation_done(self, seq: int, final_text: str, metrics: StreamMetrics, ocr_ms: float) -> None:
        if self._is_stale(seq):
            return
        self._set_dimmed(False)
        self._sub_label.setText(final_text)
        self._fit_size()
        total_s = (ocr_ms + metrics.total_ms) / 1000.0
        mode = self._t("mode_cpu") if self._config.cpu_only else self._t("mode_gpu")
        self._status_summary = self._bi(
            f"{self._config.default_model} · OCR {ocr_ms:.0f}ms + 译 {metrics.total_ms:.0f}ms (共 {total_s:.2f}s · {mode})",
            f"{self._config.default_model} · OCR {ocr_ms:.0f}ms + Trans {metrics.total_ms:.0f}ms ({total_s:.2f}s · {mode})",
        )

    def _on_silent_clear(self) -> None:
        self._set_dimmed(True)

    def _on_error(self, seq: int, msg: str) -> None:
        if self._is_stale(seq):
            return
        self._set_dimmed(True)
        self._sub_label.setText(self._bi(f"[追踪出错: {msg[:60]}]", f"[Tracker Error: {msg[:60]}]"))
        self._fit_size()

    # --- PureRef-style Gestures & Context Menu ---

    def enterEvent(self, event) -> None:
        self._position_hover_bar()
        self._hover_bar.show()
        self._hover_bar.raise_()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        if not self.rect().contains(self.mapFromGlobal(self.cursor().pos())):
            self._hover_bar.hide()
        super().leaveEvent(event)

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        self._position_hover_bar()

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.MiddleButton:
            self.stop_tracking()
            return
        self._drag_start = event.globalPosition().toPoint()
        self._win_origin = self.frameGeometry().topLeft()
        self._drag_moved = False

    def mouseMoveEvent(self, event) -> None:
        if self._drag_start is not None and self._win_origin is not None:
            delta = event.globalPosition().toPoint() - self._drag_start
            if delta.manhattanLength() > 4:
                self._drag_moved = True
            if self._drag_moved:
                self.move(self._win_origin + delta)

    def mouseReleaseEvent(self, event) -> None:
        was_right = event.button() == Qt.MouseButton.RightButton
        moved = self._drag_moved
        self._drag_start = None
        self._win_origin = None
        self._drag_moved = False
        if was_right and not moved:
            self._open_context_menu(event.globalPosition().toPoint())

    def wheelEvent(self, event) -> None:
        delta = event.angleDelta().y()
        if delta == 0:
            return
        step = 1 if delta > 0 else -1
        if event.modifiers() & Qt.KeyboardModifier.ControlModifier:
            new_sz = max(14, min(36, self._config.subtitle_font_size + step))
            self._config.subtitle_font_size = new_sz
            self._config.save()
            self.apply_appearance()
            self.settings_changed.emit()
        elif event.modifiers() & Qt.KeyboardModifier.AltModifier:
            new_op = round(max(0.30, min(1.0, self._config.subtitle_opacity + step * 0.05)), 2)
            self._config.subtitle_opacity = new_op
            self._config.save()
            self.apply_appearance()
            self.settings_changed.emit()

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.stop_tracking()
        elif event.key() == Qt.Key.Key_Space:
            self.toggle_pause()

    def _open_context_menu(self, gpos: QPoint) -> None:
        menu_theme = "dark" if self._config.subtitle_theme == "cinema" else "light"
        qss = _menu_qss(menu_theme, self._font_family)
        menu = QMenu(self)
        menu.setStyleSheet(qss)

        info = QAction(self._status_summary, menu)
        info.setEnabled(False)
        menu.addAction(info)
        menu.addSeparator()

        act_pause = QAction(
            self._bi("继续追踪 (Space)" if self._paused else "暂停追踪 (Space)", "Resume Tracking (Space)" if self._paused else "Pause Tracking (Space)"),
            menu,
        )
        act_pause.triggered.connect(self.toggle_pause)
        menu.addAction(act_pause)

        act_re = QAction(self._bi("重新框选监控区域", "Reselect Monitored Region"), menu)
        act_re.triggered.connect(self._request_reselect)
        menu.addAction(act_re)

        act_frame = QAction(
            self._bi("隐藏监控虚线框" if self._show_frame else "显示监控虚线框", "Hide Region Frame" if self._show_frame else "Show Region Frame"),
            menu,
        )
        act_frame.triggered.connect(self._toggle_region_frame)
        menu.addAction(act_frame)

        menu.addSeparator()

        act_bi = QAction(self._t("sub_bilingual"), menu)
        act_bi.setCheckable(True)
        act_bi.setChecked(self._config.subtitle_bilingual)
        act_bi.triggered.connect(lambda c: self._set_cfg("subtitle_bilingual", c))
        menu.addAction(act_bi)

        act_ctx = QAction(self._t("sub_context"), menu)
        act_ctx.setCheckable(True)
        act_ctx.setChecked(self._config.subtitle_context)
        act_ctx.triggered.connect(lambda c: self._set_cfg("subtitle_context", c))
        menu.addAction(act_ctx)

        act_pass = QAction(self._t("sub_click_through"), menu)
        act_pass.triggered.connect(lambda: self.set_click_through(True))
        menu.addAction(act_pass)

        # Polling cadence submenu
        rate_menu = menu.addMenu(self._t("sub_rate_menu"))
        rate_menu.setStyleSheet(qss)
        r_grp = QActionGroup(rate_menu)
        r_grp.setExclusive(True)
        rates = (
            ((350, "极速 (0.35s)"), (450, "推荐 (0.45s)"), (700, "均衡 (0.70s)"), (1000, "省电 (1.0s)"))
            if resolve_ui_language(self._config.ui_language) == "zh"
            else ((350, "Fast (0.35s)"), (450, "Recommended (0.45s)"), (700, "Balanced (0.70s)"), (1000, "Eco (1.0s)"))
        )
        for ms, label in rates:
            a = QAction(label, rate_menu)
            a.setCheckable(True)
            a.setChecked(self._config.subtitle_interval_ms == ms)
            a.triggered.connect(lambda _, v=ms: self._set_interval(v))
            r_grp.addAction(a)
            rate_menu.addAction(a)

        # Model switch submenu
        m_menu = menu.addMenu(self._bi("翻译模型", "Translation Model"))
        m_menu.setStyleSheet(qss)
        m_grp = QActionGroup(m_menu)
        m_grp.setExclusive(True)
        installed_set = set(self._installed_models)
        added = set()
        for preset in BUILTIN_PRESETS:
            if installed_set and preset.id not in installed_set:
                continue
            a = QAction(preset.id, m_menu)
            a.setCheckable(True)
            a.setChecked(preset.id == self._config.default_model)
            a.triggered.connect(lambda _, mid=preset.id: self._set_cfg("default_model", mid))
            m_grp.addAction(a)
            m_menu.addAction(a)
            added.add(preset.id)
        for mid in self._installed_models:
            if mid in added or "embed" in mid.lower():
                continue
            a = QAction(mid, m_menu)
            a.setCheckable(True)
            a.setChecked(mid == self._config.default_model)
            a.triggered.connect(lambda _, m=mid: self._set_cfg("default_model", m))
            m_grp.addAction(a)
            m_menu.addAction(a)

        # Language submenu
        l_menu = menu.addMenu(self._t("ctx_langs"))
        l_menu.setStyleSheet(qss)
        l_grp = QActionGroup(l_menu)
        l_grp.setExclusive(True)
        for code, label in TARGET_LANGUAGES:
            a = QAction(label, l_menu)
            a.setCheckable(True)
            a.setChecked(code == self._config.target_lang)
            a.triggered.connect(lambda _, c=code: self._set_cfg("target_lang", c))
            l_grp.addAction(a)
            l_menu.addAction(a)

        act_cpu = QAction(self._t("ctx_cpu"), menu)
        act_cpu.setCheckable(True)
        act_cpu.setChecked(self._config.cpu_only)
        act_cpu.triggered.connect(lambda c: self._set_cfg("cpu_only", c))
        menu.addAction(act_cpu)

        act_style = QAction(
            self._t("sub_style_to_paper") if self._config.subtitle_theme == "cinema" else self._t("sub_style_to_cinema"),
            menu,
        )
        act_style.triggered.connect(
            lambda: self._set_cfg(
                "subtitle_theme", "paper" if self._config.subtitle_theme == "cinema" else "cinema"
            )
        )
        menu.addAction(act_style)

        menu.addSeparator()
        act_stop = QAction(self._t("sub_stop"), menu)
        act_stop.triggered.connect(self.stop_tracking)
        menu.addAction(act_stop)

        menu.exec(gpos)

    def _set_cfg(self, field: str, val) -> None:
        setattr(self._config, field, val)
        self._config.save()
        self.apply_appearance()
        self.settings_changed.emit()

    def _set_interval(self, ms: int) -> None:
        self._config.subtitle_interval_ms = ms
        self._config.save()
        if self._timer.isActive():
            self._timer.start(ms)
