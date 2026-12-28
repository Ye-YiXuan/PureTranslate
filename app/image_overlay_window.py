"""Interactive layered translated-image overlay window (QPainter DirectWrite rendering)."""
from __future__ import annotations

import math
from typing import List, Optional, Tuple

from PIL import Image
from PySide6.QtCore import QEvent, QPoint, QPointF, QRect, QRectF, Qt, QTimer, Signal
from PySide6.QtGui import (
    QAction,
    QActionGroup,
    QColor,
    QFont,
    QFontMetricsF,
    QGuiApplication,
    QImage,
    QPainter,
    QPen,
    QPixmap,
)
from PySide6.QtWidgets import (
    QFileDialog,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QMenu,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig, BUILTIN_PRESETS, THEME_PRESETS
from .i18n import tr
from .image_translator import ImageTextBlock, ImageTranslationResult
from .popup_window import _menu_qss, pick_editorial_font


SHADOW_PAD = 14


def pil_to_qimage(img: Image.Image) -> QImage:
    rgb = img.convert("RGB")
    w, h = rgb.size
    data = rgb.tobytes("raw", "RGB")
    return QImage(data, w, h, w * 3, QImage.Format.Format_RGB888).copy()


def qimage_to_pil(qimg: QImage) -> Image.Image:
    conv = qimg.convertToFormat(QImage.Format.Format_RGBA8888)
    w, h = conv.width(), conv.height()
    ptr = conv.constBits()
    raw = bytes(ptr[: conv.sizeInBytes()])
    return Image.frombytes("RGBA", (w, h), raw, "raw", "RGBA").convert("RGB")


def _fit_text_font(
    text: str,
    font_family: str,
    max_px: int,
    min_px: int,
    box_w: float,
    box_h: float,
    align_flag: Qt.AlignmentFlag,
) -> Tuple[QFont, int, int]:
    """Binary-search largest pixel font size fitting `text` inside (box_w, box_h).

    Returns (QFont, chosen_px, text_flags).
    """
    box_w = max(8.0, box_w)
    box_h = max(8.0, box_h)
    lo = max(7, min(min_px, max_px))
    hi = max(lo, max_px)

    def _measure(px: int, wrap_anywhere: bool) -> Tuple[float, float]:
        f = QFont(font_family)
        f.setPixelSize(px)
        fm = QFontMetricsF(f)
        flags = int(align_flag | Qt.TextFlag.TextWordWrap)
        if wrap_anywhere:
            flags |= int(Qt.TextFlag.TextWrapAnywhere)
        br = fm.boundingRect(QRectF(0.0, 0.0, box_w, 10000.0), flags, text)
        return br.width(), br.height()

    best_px = lo
    best_anywhere = False

    # Prefer natural word-boundary wrapping first
    l, r = lo, hi
    found_natural = False
    while l <= r:
        mid = (l + r) // 2
        mw, mh = _measure(mid, False)
        if mw <= box_w + 1.5 and mh <= box_h + 2.0:
            best_px = mid
            found_natural = True
            l = mid + 1
        else:
            r = mid - 1

    # If natural wrap cannot fit even at min_px (e.g. long unbroken token), retry with TextWrapAnywhere
    if not found_natural:
        l, r = lo, hi
        while l <= r:
            mid = (l + r) // 2
            mw, mh = _measure(mid, True)
            if mw <= box_w + 1.5 and mh <= box_h + 2.0:
                best_px = mid
                best_anywhere = True
                l = mid + 1
            else:
                r = mid - 1
        if not best_anywhere:
            best_anywhere = True

    font = QFont(font_family)
    font.setPixelSize(best_px)
    flags = int(align_flag | Qt.AlignmentFlag.AlignVCenter | Qt.TextFlag.TextWordWrap)
    if best_anywhere:
        flags |= int(Qt.TextFlag.TextWrapAnywhere)
    return font, best_px, flags


def render_translated_qimage(
    result: ImageTranslationResult,
    font_family: str = "Microsoft YaHei UI",
    font_scale: float = 1.0,
    show_original: bool = False,
    highlight_block_id: Optional[int] = None,
) -> QImage:
    """Composite Clean Background + Active Text Blocks onto a full-resolution physical-pixel QImage."""
    orig_qimg = pil_to_qimage(result.original_image).convertToFormat(QImage.Format.Format_ARGB32_Premultiplied)
    if show_original:
        return orig_qimg

    canvas = pil_to_qimage(result.clean_bg_image).convertToFormat(QImage.Format.Format_ARGB32_Premultiplied)
    painter = QPainter(canvas)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.TextAntialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)

    eff_scale = max(0.65, min(1.5, float(font_scale)))

    for blk in result.blocks:
        x0, y0, x1, y1 = blk.rect
        bw = max(4.0, x1 - x0)
        bh = max(4.0, y1 - y0)

        # Untranslated, skipped, or user-restored blocks copy exact original pixels seamlessly
        if blk.skipped or blk.restore_original or not blk.translated_text.strip():
            src_r = QRectF(
                max(0.0, x0 - 1.0),
                max(0.0, y0 - 1.0),
                min(canvas.width() - max(0.0, x0 - 1.0), bw + 2.0),
                min(canvas.height() - max(0.0, y0 - 1.0), bh + 2.0),
            )
            painter.drawImage(src_r, orig_qimg, src_r)
            if highlight_block_id is not None and blk.block_id == highlight_block_id and not blk.skipped:
                pen = QPen(QColor(56, 189, 248, 210), 1.5, Qt.PenStyle.DashLine)
                painter.setPen(pen)
                painter.setBrush(QColor(56, 189, 248, 24))
                painter.drawRoundedRect(QRectF(x0, y0, bw, bh), 3.0, 3.0)
            continue

        txt = blk.translated_text.strip()
        # RapidOCR detection boxes pad glyph height by ~20-25%; 0.82x matches original visual font weight
        max_px = max(9, min(52, int(round(blk.orig_line_height * 0.84 * eff_scale))))
        min_px = max(8, min(max_px, int(round(blk.orig_line_height * 0.44 * eff_scale))))
        align_flag = Qt.AlignmentFlag.AlignHCenter if blk.align == "center" else Qt.AlignmentFlag.AlignLeft
        drawn_rect = QRectF(x0, y0, bw, bh)

        if blk.is_vertical:
            cx = 0.5 * (x0 + x1)
            cy = 0.5 * (y0 + y1)
            local_w = max(12.0, bh)
            local_h = max(10.0, bw * 1.25)
            font, _px, flags = _fit_text_font(
                txt, font_family, max_px, min_px, local_w, local_h, Qt.AlignmentFlag.AlignHCenter
            )
            painter.save()
            painter.translate(cx, cy)
            painter.rotate(blk.angle_deg)
            local_rect = QRectF(-local_w * 0.5, -local_h * 0.5, local_w, local_h)
            if blk.is_complex_bg:
                painter.setPen(Qt.PenStyle.NoPen)
                painter.setBrush(QColor(blk.bg_rgb[0], blk.bg_rgb[1], blk.bg_rgb[2], 195))
                painter.drawRoundedRect(local_rect.adjusted(-2, -1, 2, 1), 3.0, 3.0)
            painter.setFont(font)
            painter.setPen(QColor(blk.fg_rgb[0], blk.fg_rgb[1], blk.fg_rgb[2]))
            painter.drawText(local_rect, flags, txt)
            painter.restore()
        else:
            target_rect = QRectF(x0, y0, bw, bh)
            font, chosen_px, flags = _fit_text_font(
                txt, font_family, max_px, min_px, bw, bh, align_flag
            )
            # If text had to shrink noticeably, try safe obstacle-free expansion rect
            ex0, ey0, ex1, ey1 = blk.expand_rect
            ew = max(bw, ex1 - ex0)
            eh = max(bh, ey1 - ey0)
            if chosen_px < max_px * 0.86 and (ew > bw + 3.0 or eh > bh + 2.0):
                font_exp, px_exp, flags_exp = _fit_text_font(
                    txt, font_family, max_px, min_px, ew, eh, align_flag
                )
                if px_exp > chosen_px:
                    font, chosen_px, flags = font_exp, px_exp, flags_exp
                    target_rect = QRectF(ex0, ey0, ew, eh)
            drawn_rect = target_rect

            if blk.is_complex_bg:
                painter.setPen(Qt.PenStyle.NoPen)
                painter.setBrush(QColor(blk.bg_rgb[0], blk.bg_rgb[1], blk.bg_rgb[2], 190))
                painter.drawRoundedRect(target_rect.adjusted(-2.5, -1.5, 2.5, 1.5), 4.0, 4.0)

            painter.save()
            if abs(blk.angle_deg) > 4.0:
                center = target_rect.center()
                painter.translate(center)
                painter.rotate(blk.angle_deg)
                draw_r = QRectF(
                    -target_rect.width() * 0.5,
                    -target_rect.height() * 0.5,
                    target_rect.width(),
                    target_rect.height(),
                )
            else:
                draw_r = target_rect

            painter.setFont(font)
            painter.setPen(QColor(blk.fg_rgb[0], blk.fg_rgb[1], blk.fg_rgb[2]))
            painter.drawText(draw_r, flags, txt)
            painter.restore()

        if highlight_block_id is not None and blk.block_id == highlight_block_id:
            pen = QPen(QColor(56, 189, 248, 220), 1.5, Qt.PenStyle.DashLine)
            painter.setPen(pen)
            painter.setBrush(QColor(56, 189, 248, 26))
            painter.drawRoundedRect(drawn_rect.adjusted(-2, -1, 2, 1), 3.0, 3.0)

    painter.end()
    return canvas


class _ImageCanvasWidget(QWidget):
    """HiDPI-aware interactive image viewport supporting zoom, split compare, hover & block hit-testing."""

    block_hovered = Signal(object)              # Optional[ImageTextBlock]
    block_double_clicked = Signal(object)       # ImageTextBlock
    block_right_clicked = Signal(object, QPoint)  # (Optional[ImageTextBlock], global_pos)
    drag_delta = Signal(QPoint)
    zoom_step = Signal(int)
    opacity_step = Signal(int)
    middle_clicked = Signal()

    def __init__(self, parent: Optional[QWidget] = None) -> None:
        super().__init__(parent)
        self.setMouseTracking(True)
        self._orig_qimg: Optional[QImage] = None
        self._trans_qimg: Optional[QImage] = None
        self._blocks: List[ImageTextBlock] = []
        self._split_mode = False
        self._peeking = False
        self._scale = 1.0
        self._dpr = 1.0
        self._drag_start: Optional[QPoint] = None
        self._drag_moved = False
        self._hover_block_id: Optional[int] = None

    def set_images(
        self,
        orig_qimg: QImage,
        trans_qimg: QImage,
        blocks: List[ImageTextBlock],
        dpr: float,
    ) -> None:
        self._orig_qimg = orig_qimg
        self._trans_qimg = trans_qimg
        self._blocks = blocks
        self._dpr = max(1.0, dpr)
        self.update()

    def set_view_state(self, scale: float, split_mode: bool, peeking: bool) -> None:
        self._scale = scale
        self._split_mode = split_mode
        self._peeking = peeking
        self.update()

    def logical_single_size(self) -> Tuple[int, int]:
        if self._orig_qimg is None:
            return 320, 200
        lw = max(80, int(round(self._orig_qimg.width() / self._dpr * self._scale)))
        lh = max(50, int(round(self._orig_qimg.height() / self._dpr * self._scale)))
        return lw, lh

    def total_logical_size(self) -> Tuple[int, int]:
        lw, lh = self.logical_single_size()
        if self._split_mode:
            return lw * 2 + 8, lh
        return lw, lh

    def _hit_test_block(self, pos: QPointF) -> Optional[ImageTextBlock]:
        if self._orig_qimg is None or self._peeking:
            return None
        lw, lh = self.logical_single_size()
        offset_x = (lw + 8) if self._split_mode else 0.0
        rx = pos.x() - offset_x
        ry = pos.y()
        if rx < 0 or ry < 0 or rx > lw or ry > lh:
            return None
        ix = rx * self._orig_qimg.width() / float(max(1, lw))
        iy = ry * self._orig_qimg.height() / float(max(1, lh))
        for blk in reversed(self._blocks):
            if blk.skipped:
                continue
            x0, y0, x1, y1 = blk.rect
            if x0 - 3 <= ix <= x1 + 3 and y0 - 3 <= iy <= y1 + 3:
                return blk
        return None

    def paintEvent(self, event) -> None:
        if self._orig_qimg is None or self._trans_qimg is None:
            return
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)
        lw, lh = self.logical_single_size()

        if self._split_mode:
            left_r = QRect(0, 0, lw, lh)
            right_r = QRect(lw + 8, 0, lw, lh)
            painter.drawImage(left_r, self._orig_qimg)
            painter.fillRect(QRect(lw, 0, 8, lh), QColor(148, 163, 184, 70))
            painter.drawImage(right_r, self._trans_qimg)
        else:
            img = self._orig_qimg if self._peeking else self._trans_qimg
            painter.drawImage(QRect(0, 0, lw, lh), img)

        painter.end()

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.MiddleButton:
            self.middle_clicked.emit()
            return
        if event.button() in (Qt.MouseButton.LeftButton, Qt.MouseButton.RightButton):
            self._drag_start = event.globalPosition().toPoint()
            self._drag_moved = False

    def mouseMoveEvent(self, event) -> None:
        if self._drag_start is not None and (
            event.buttons() & (Qt.MouseButton.LeftButton | Qt.MouseButton.RightButton)
        ):
            gpos = event.globalPosition().toPoint()
            delta = gpos - self._drag_start
            if delta.manhattanLength() > 4:
                self._drag_moved = True
            if self._drag_moved:
                self._drag_start = gpos
                self.drag_delta.emit(delta)
                return

        hit = self._hit_test_block(event.position())
        hit_id = hit.block_id if hit is not None else None
        if hit_id != self._hover_block_id:
            self._hover_block_id = hit_id
            self.setCursor(
                Qt.CursorShape.PointingHandCursor if hit is not None else Qt.CursorShape.OpenHandCursor
            )
            self.block_hovered.emit(hit)

    def mouseReleaseEvent(self, event) -> None:
        was_right = event.button() == Qt.MouseButton.RightButton
        moved = self._drag_moved
        self._drag_start = None
        self._drag_moved = False
        if was_right and not moved:
            hit = self._hit_test_block(event.position())
            self.block_right_clicked.emit(hit, event.globalPosition().toPoint())

    def mouseDoubleClickEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            hit = self._hit_test_block(event.position())
            if hit is not None:
                self.block_double_clicked.emit(hit)

    def leaveEvent(self, event) -> None:
        if self._hover_block_id is not None:
            self._hover_block_id = None
            self.block_hovered.emit(None)
        super().leaveEvent(event)

    def wheelEvent(self, event) -> None:
        delta = event.angleDelta().y()
        if delta == 0:
            return
        step = 1 if delta > 0 else -1
        if event.modifiers() & Qt.KeyboardModifier.AltModifier:
            self.opacity_step.emit(step)
        else:
            self.zoom_step.emit(step)


class TranslatedImageWindow(QWidget):
    """Borderless floating interactive window for in-place translated images."""

    retranslate_model_requested = Signal(object, str)       # (window, model_id)
    retranslate_block_requested = Signal(object, int)       # (window, block_id)
    toggle_abbreviations_requested = Signal(object, bool)   # (window, preserve_abbr)
    open_vlm_card_requested = Signal(object)                # (PIL.Image)
    open_text_card_requested = Signal(object, str)          # (PIL.Image, source_text)
    closed_by_user = Signal(object)

    def __init__(
        self,
        image: Image.Image,
        config: AppConfig,
        installed_models: Optional[List[str]] = None,
        anchor_rect: Optional[QRect] = None,
    ) -> None:
        super().__init__(None)
        self._config = config
        self._installed_models = list(installed_models or [])
        self._font_family = pick_editorial_font(config.font_family)
        self._font_scale = max(0.75, min(1.35, float(getattr(config, "image_font_scale", 1.0))))
        self._opacity = max(0.45, min(1.0, float(config.opacity)))
        self._scale = 1.0
        self._split_mode = False
        self._peeking = False
        self._lock_original = False
        self._hover_block_id: Optional[int] = None
        self._status_text = ""
        self._closed_emitted = False

        # Initial placeholder result before OCR completes
        self._result = ImageTranslationResult(
            original_image=image.convert("RGB"),
            clean_bg_image=image.convert("RGB"),
            blocks=[],
            model_id=config.default_model,
        )
        self._orig_qimg = pil_to_qimage(self._result.original_image).convertToFormat(
            QImage.Format.Format_ARGB32_Premultiplied
        )
        self._trans_qimg = self._orig_qimg

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.setMouseTracking(True)
        self.setWindowOpacity(self._opacity)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(SHADOW_PAD, SHADOW_PAD, SHADOW_PAD, SHADOW_PAD)

        self._frame = QFrame()
        self._frame.setObjectName("ImgFrame")
        self._frame.setMouseTracking(True)
        outer.addWidget(self._frame)

        shadow = QGraphicsDropShadowEffect(self._frame)
        shadow.setBlurRadius(26)
        shadow.setOffset(0, 6)
        shadow.setColor(QColor(15, 23, 42, 65))
        self._frame.setGraphicsEffect(shadow)

        flay = QVBoxLayout(self._frame)
        flay.setContentsMargins(4, 4, 4, 4)
        flay.setSpacing(0)

        self._canvas = _ImageCanvasWidget(self._frame)
        self._canvas.block_hovered.connect(self._on_block_hovered)
        self._canvas.block_double_clicked.connect(self._edit_block_text)
        self._canvas.block_right_clicked.connect(self._open_context_menu)
        self._canvas.drag_delta.connect(self._on_drag_delta)
        self._canvas.zoom_step.connect(self._on_zoom_step)
        self._canvas.opacity_step.connect(self._on_opacity_step)
        self._canvas.middle_clicked.connect(self._close_self)
        flay.addWidget(self._canvas)

        # Hover-only floating micro toolbar
        self._toolbar = QFrame(self._frame)
        self._toolbar.setObjectName("HoverPill")
        tlay = QHBoxLayout(self._toolbar)
        tlay.setContentsMargins(4, 2, 4, 2)
        tlay.setSpacing(2)

        self._btn_orig = QPushButton(self._t("img_btn_orig"))
        self._btn_orig.setObjectName("PillBtn")
        self._btn_orig.setCheckable(True)
        self._btn_orig.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_orig.setToolTip(self._t("img_tip_orig"))
        self._btn_orig.clicked.connect(self._toggle_lock_original)
        tlay.addWidget(self._btn_orig)

        self._btn_split = QPushButton(self._t("btn_compare"))
        self._btn_split.setObjectName("PillBtn")
        self._btn_split.setCheckable(True)
        self._btn_split.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_split.clicked.connect(self._toggle_split)
        tlay.addWidget(self._btn_split)

        self._btn_font_down = QPushButton("A-")
        self._btn_font_down.setObjectName("PillBtn")
        self._btn_font_down.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_font_down.clicked.connect(lambda: self._adjust_font_scale(-0.08))
        tlay.addWidget(self._btn_font_down)

        self._btn_font_up = QPushButton("A+")
        self._btn_font_up.setObjectName("PillBtn")
        self._btn_font_up.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_font_up.clicked.connect(lambda: self._adjust_font_scale(0.08))
        tlay.addWidget(self._btn_font_up)

        self._btn_model = QPushButton(f"{self._short_model(config.default_model)} ▾")
        self._btn_model.setObjectName("PillBtn")
        self._btn_model.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_model.clicked.connect(self._open_model_picker)
        tlay.addWidget(self._btn_model)

        self._btn_copy = QPushButton(self._t("btn_copy"))
        self._btn_copy.setObjectName("PillBtn")
        self._btn_copy.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_copy.clicked.connect(self.copy_image_to_clipboard)
        tlay.addWidget(self._btn_copy)

        self._btn_save = QPushButton(self._t("img_btn_save"))
        self._btn_save.setObjectName("PillBtn")
        self._btn_save.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_save.clicked.connect(self.save_image_dialog)
        tlay.addWidget(self._btn_save)

        self._btn_close = QPushButton("×")
        self._btn_close.setObjectName("PillBtn")
        self._btn_close.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_close.clicked.connect(self._close_self)
        tlay.addWidget(self._btn_close)

        self._toolbar.adjustSize()
        self._toolbar.hide()

        # Progress / status pill (visible while OCR/translating)
        self._progress_badge = QLabel("", self._frame)
        self._progress_badge.setObjectName("ProgressBadge")
        self._progress_badge.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self._progress_badge.hide()

        # Transient toast
        self._toast = QLabel("", self._frame)
        self._toast.setObjectName("Toast")
        self._toast.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self._toast.hide()
        self._toast_timer = QTimer(self)
        self._toast_timer.setSingleShot(True)
        self._toast_timer.timeout.connect(self._toast.hide)

        self._apply_style()
        self._init_fit_scale(anchor_rect)
        self._refresh_canvas(recomposite=False)

    # --- Properties & public API ---

    @property
    def result(self) -> ImageTranslationResult:
        return self._result

    @property
    def source_image(self) -> Image.Image:
        return self._result.original_image

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self._config.ui_language, **kwargs)

    @staticmethod
    def _short_model(mid: str) -> str:
        return mid if len(mid) <= 16 else (mid[:14] + "…")

    def sync_from_config(self, installed_models: Optional[List[str]] = None) -> None:
        if installed_models is not None:
            self._installed_models = list(installed_models)
        self._font_family = pick_editorial_font(self._config.font_family)
        self._apply_style()
        self._retranslate_ui()
        self._refresh_canvas(recomposite=True)

    def _retranslate_ui(self) -> None:
        self._btn_orig.setText(self._t("img_btn_orig"))
        self._btn_orig.setToolTip(self._t("img_tip_orig"))
        self._btn_split.setText(self._t("btn_compare"))
        self._btn_copy.setText(self._t("btn_copy"))
        self._btn_save.setText(self._t("img_btn_save"))
        self._btn_model.setText(f"{self._short_model(self._result.model_id or self._config.default_model)} ▾")
        self._toolbar.adjustSize()
        self._position_overlays()

    def _apply_style(self) -> None:
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        is_dark = preset["is_dark"] == "1"
        frame_bg = "#1e2024" if is_dark else "#ffffff"
        frame_bd = "rgba(255, 255, 255, 30)" if is_dark else "rgba(15, 23, 42, 32)"
        pill_bg = "rgba(32, 34, 40, 235)" if is_dark else "rgba(255, 255, 255, 238)"
        pill_fg = "#e2e8f0" if is_dark else "#334155"
        pill_hv = "rgba(255, 255, 255, 26)" if is_dark else "rgba(15, 23, 42, 16)"
        self._frame.setStyleSheet(
            f"""
            QFrame#ImgFrame {{
                background-color: {frame_bg};
                border: 1px solid {frame_bd};
                border-radius: 10px;
            }}
            QFrame#HoverPill {{
                background-color: {pill_bg};
                border: 1px solid {frame_bd};
                border-radius: 7px;
            }}
            QPushButton#PillBtn {{
                background: transparent;
                border: none;
                color: {pill_fg};
                padding: 2px 6px;
                border-radius: 5px;
                font-family: "{self._font_family}", "Microsoft YaHei UI", sans-serif;
                font-size: 11px;
            }}
            QPushButton#PillBtn:hover {{ background-color: {pill_hv}; }}
            QPushButton#PillBtn:checked {{ background-color: rgba(56, 189, 248, 52); font-weight: 600; }}
            QLabel#ProgressBadge {{
                background-color: rgba(15, 23, 42, 218);
                color: #f8fafc;
                border-radius: 7px;
                padding: 4px 10px;
                font-family: "{self._font_family}", "Microsoft YaHei UI", sans-serif;
                font-size: 11.5px;
            }}
            QLabel#Toast {{
                background-color: rgba(15, 23, 42, 228);
                color: #f8fafc;
                border-radius: 6px;
                padding: 3px 10px;
                font-family: "{self._font_family}", "Microsoft YaHei UI", sans-serif;
                font-size: 11px;
            }}
            """
        )

    def _screen_dpr(self, anchor_rect: Optional[QRect] = None) -> float:
        screen = None
        if anchor_rect is not None:
            screen = QGuiApplication.screenAt(anchor_rect.center())
        if screen is None:
            screen = QGuiApplication.screenAt(self.frameGeometry().center()) or QGuiApplication.primaryScreen()
        return max(1.0, float(screen.devicePixelRatio())) if screen else 1.0

    def _init_fit_scale(self, anchor_rect: Optional[QRect]) -> None:
        dpr = self._screen_dpr(anchor_rect)
        screen = (
            QGuiApplication.screenAt(anchor_rect.center())
            if anchor_rect is not None
            else QGuiApplication.primaryScreen()
        )
        avail = screen.availableGeometry() if screen else QRect(0, 0, 1440, 900)
        base_w = self._orig_qimg.width() / dpr
        base_h = self._orig_qimg.height() / dpr
        max_w = avail.width() * 0.72
        max_h = avail.height() * 0.72
        scale = 1.0
        if base_w > max_w or base_h > max_h:
            scale = min(max_w / max(1.0, base_w), max_h / max(1.0, base_h))
        self._scale = max(0.3, min(1.5, scale))
        self._canvas.set_images(self._orig_qimg, self._trans_qimg, self._result.blocks, dpr)
        self._canvas.set_view_state(self._scale, self._split_mode, self._peeking or self._lock_original)
        self._sync_window_size()

        if anchor_rect is not None:
            x = anchor_rect.left() - SHADOW_PAD - 4
            y = anchor_rect.top() - SHADOW_PAD - 4
        else:
            x = avail.center().x() - self.width() // 2
            y = avail.center().y() - self.height() // 2
        self.move(
            max(avail.left() + 8, min(x, avail.right() - self.width() - 8)),
            max(avail.top() + 8, min(y, avail.bottom() - self.height() - 8)),
        )

    def _sync_window_size(self) -> None:
        cw, ch = self._canvas.total_logical_size()
        self._canvas.setFixedSize(cw, ch)
        self.resize(cw + SHADOW_PAD * 2 + 10, ch + SHADOW_PAD * 2 + 10)
        self._position_overlays()

    def _position_overlays(self) -> None:
        fw = self._frame.width()
        fh = self._frame.height()
        if fw <= 0:
            return
        tw = self._toolbar.sizeHint().width()
        th = self._toolbar.sizeHint().height()
        self._toolbar.resize(min(tw, max(80, fw - 12)), th)
        self._toolbar.move(max(6, fw - self._toolbar.width() - 6), 6)

        if self._progress_badge.isVisible():
            pw = self._progress_badge.sizeHint().width()
            ph = self._progress_badge.sizeHint().height()
            self._progress_badge.resize(pw, ph)
            self._progress_badge.move(max(8, (fw - pw) // 2), 10)

        if self._toast.isVisible():
            bw = self._toast.sizeHint().width()
            bh = self._toast.sizeHint().height()
            self._toast.resize(bw, bh)
            self._toast.move(max(8, fw - bw - 10), max(8, fh - bh - 10))

    def set_progress(self, text: str) -> None:
        self._status_text = text
        if text:
            self._progress_badge.setText(text)
            self._progress_badge.show()
            self._progress_badge.raise_()
        else:
            self._progress_badge.hide()
        self._position_overlays()

    def show_toast(self, text: str, duration_ms: int = 1600) -> None:
        self._toast.setText(text)
        self._toast.show()
        self._toast.raise_()
        self._position_overlays()
        self._toast_timer.start(duration_ms)

    def apply_layout_result(self, result: ImageTranslationResult) -> None:
        self._result = result
        self._orig_qimg = pil_to_qimage(result.original_image).convertToFormat(
            QImage.Format.Format_ARGB32_Premultiplied
        )
        self._btn_model.setText(f"{self._short_model(result.model_id or self._config.default_model)} ▾")
        self._refresh_canvas(recomposite=True)

    def refresh_rendered_blocks(self) -> None:
        self._btn_model.setText(f"{self._short_model(self._result.model_id or self._config.default_model)} ▾")
        self._refresh_canvas(recomposite=True)

    def _refresh_canvas(self, recomposite: bool = True) -> None:
        if recomposite:
            self._trans_qimg = render_translated_qimage(
                self._result,
                font_family=self._font_family,
                font_scale=self._font_scale,
                show_original=False,
                highlight_block_id=self._hover_block_id,
            )
        dpr = self._screen_dpr()
        self._canvas.set_images(self._orig_qimg, self._trans_qimg, self._result.blocks, dpr)
        self._canvas.set_view_state(self._scale, self._split_mode, self._peeking or self._lock_original)
        self._sync_window_size()

    # --- Interactions ---

    def _on_block_hovered(self, blk: Optional[ImageTextBlock]) -> None:
        new_id = blk.block_id if blk is not None else None
        if new_id == self._hover_block_id:
            return
        self._hover_block_id = new_id
        if blk is not None:
            tip = f"{blk.source_text}"
            if blk.translated_text:
                tip += f"\n→ {blk.translated_text}"
            tip += f"\n({self._t('img_tip_block_edit')})"
            self._canvas.setToolTip(tip)
        else:
            self._canvas.setToolTip("")
        self._refresh_canvas(recomposite=True)

    def _edit_block_text(self, blk: ImageTextBlock) -> None:
        cur = blk.translated_text or blk.source_text
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        is_dark = preset["is_dark"] == "1"

        dlg = QInputDialog(self)
        dlg.setWindowTitle(self._t("img_edit_title"))
        dlg.setLabelText(f"{self._t('img_edit_prompt')}\n{blk.source_text}")
        dlg.setTextValue(cur)
        # Ensure dialog always stays ABOVE this Tool+WindowStaysOnTopHint floating window on Windows!
        dlg.setWindowFlags(
            Qt.WindowType.Dialog
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.WindowCloseButtonHint
        )
        dlg.setWindowModality(Qt.WindowModality.ApplicationModal)
        if is_dark:
            dlg.setStyleSheet(
                f"""
                QDialog {{ background-color: #1f2023; color: #e6e8ec; font-family: "{self._font_family}", "Microsoft YaHei UI", sans-serif; }}
                QLabel {{ color: #e6e8ec; }}
                QLineEdit {{ background-color: #2b2d31; color: #f8fafc; border: 1px solid #4b5563; border-radius: 6px; padding: 5px 8px; min-width: 340px; }}
                QPushButton {{ background-color: #334155; color: #f8fafc; border: 1px solid #475569; border-radius: 6px; padding: 5px 14px; }}
                QPushButton:hover {{ background-color: #475569; }}
                """
            )
        else:
            dlg.setStyleSheet(
                f"""
                QDialog {{ background-color: #ffffff; color: #1e293b; font-family: "{self._font_family}", "Microsoft YaHei UI", sans-serif; }}
                QLabel {{ color: #1e293b; }}
                QLineEdit {{ background-color: #ffffff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 8px; min-width: 340px; }}
                QPushButton {{ background-color: #f1f5f9; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 14px; }}
                QPushButton:hover {{ background-color: #e2e8f0; }}
                """
            )
        dlg.adjustSize()
        center = self.frameGeometry().center()
        dlg.move(max(16, center.x() - dlg.width() // 2), max(16, center.y() - dlg.height() // 2))
        dlg.raise_()
        dlg.activateWindow()

        if dlg.exec() != QInputDialog.DialogCode.Accepted:
            return
        new_txt = dlg.textValue().strip()
        if new_txt:
            blk.translated_text = new_txt
            blk.restore_original = False
            blk.user_edited = True
        else:
            blk.restore_original = True
        self._refresh_canvas(recomposite=True)

    def _toggle_restore_block(self, blk: ImageTextBlock) -> None:
        blk.restore_original = not blk.restore_original
        self._refresh_canvas(recomposite=True)
        self.show_toast(
            self._t("img_toast_restored") if blk.restore_original else self._t("img_toast_reapplied")
        )

    def _toggle_lock_original(self, checked: bool) -> None:
        self._lock_original = checked
        self._refresh_canvas(recomposite=False)

    def _toggle_split(self, checked: bool) -> None:
        self._split_mode = checked
        if self._split_mode:
            # Auto fit if doubled width exceeds screen
            screen = QGuiApplication.screenAt(self.frameGeometry().center()) or QGuiApplication.primaryScreen()
            if screen:
                avail = screen.availableGeometry()
                lw, _ = self._canvas.logical_single_size()
                if lw * 2 + 40 > avail.width() * 0.92:
                    self._scale *= (avail.width() * 0.90) / float(max(1, lw * 2 + 40))
        self._refresh_canvas(recomposite=False)

    def _adjust_font_scale(self, delta: float) -> None:
        self._font_scale = round(max(0.70, min(1.40, self._font_scale + delta)), 2)
        self._config.image_font_scale = self._font_scale
        self._config.save()
        self._refresh_canvas(recomposite=True)
        self.show_toast(f"{int(round(self._font_scale * 100))}%")

    def _on_drag_delta(self, delta: QPoint) -> None:
        self.move(self.pos() + delta)

    def _on_zoom_step(self, step: int) -> None:
        self._scale = max(0.25, min(4.0, self._scale * (1.1 if step > 0 else 0.91)))
        self._refresh_canvas(recomposite=False)
        self.show_toast(f"{int(round(self._scale * 100))}%", 900)

    def _on_opacity_step(self, step: int) -> None:
        self._opacity = round(max(0.35, min(1.0, self._opacity + step * 0.06)), 2)
        self.setWindowOpacity(self._opacity)
        self.show_toast(self._t("toast_opacity", pct=int(self._opacity * 100)), 900)

    def export_clean_qimage(self) -> QImage:
        """Return full physical-resolution translated image without hover dashed outline."""
        return render_translated_qimage(
            self._result,
            font_family=self._font_family,
            font_scale=self._font_scale,
            show_original=False,
            highlight_block_id=None,
        )

    def copy_image_to_clipboard(self) -> None:
        qimg = self.export_clean_qimage()
        QGuiApplication.clipboard().setImage(qimg)
        self.show_toast(self._t("img_toast_copied"))

    def save_image_dialog(self) -> None:
        # Temporarily lower top-most flag so native Windows save dialog is never trapped underneath
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
        self.show()
        try:
            path, _ = QFileDialog.getSaveFileName(
                self,
                self._t("img_save_title"),
                "SciLocalTranslate_image.png",
                "PNG Image (*.png);;JPEG Image (*.jpg *.jpeg)",
            )
        finally:
            self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, True)
            self.show()
            self.raise_()
        if not path:
            return
        qimg = self.export_clean_qimage()
        if qimg.save(path):
            self.show_toast(self._t("img_toast_saved"))

    def _populate_models_menu(self, menu: QMenu) -> None:
        group = QActionGroup(menu)
        group.setExclusive(True)
        cur = self._result.model_id or self._config.default_model
        installed_set = set(self._installed_models)
        added = set()
        for preset in BUILTIN_PRESETS:
            if installed_set and preset.id not in installed_set:
                continue
            act = QAction(preset.id, menu)
            act.setCheckable(True)
            act.setChecked(preset.id == cur)
            act.triggered.connect(lambda _, mid=preset.id: self.retranslate_model_requested.emit(self, mid))
            group.addAction(act)
            menu.addAction(act)
            added.add(preset.id)
        for mid in self._installed_models:
            if mid in added or "embed" in mid.lower():
                continue
            act = QAction(mid, menu)
            act.setCheckable(True)
            act.setChecked(mid == cur)
            act.triggered.connect(lambda _, m=mid: self.retranslate_model_requested.emit(self, m))
            group.addAction(act)
            menu.addAction(act)

    def _open_model_picker(self) -> None:
        menu = QMenu(self)
        menu.setStyleSheet(_menu_qss(self._config.theme, self._font_family))
        self._populate_models_menu(menu)
        menu.exec(self._btn_model.mapToGlobal(QPoint(0, self._btn_model.height() + 4)))

    def _open_context_menu(self, blk: Optional[ImageTextBlock], global_pos: QPoint) -> None:
        qss = _menu_qss(self._config.theme, self._font_family)
        menu = QMenu(self)
        menu.setStyleSheet(qss)

        if self._status_text:
            st = QAction(self._status_text, menu)
            st.setEnabled(False)
            menu.addAction(st)
            menu.addSeparator()

        if blk is not None:
            act_edit = QAction(self._t("img_ctx_edit_block"), menu)
            act_edit.triggered.connect(lambda: self._edit_block_text(blk))
            menu.addAction(act_edit)

            act_rest = QAction(
                self._t("img_ctx_reapply_block") if blk.restore_original else self._t("img_ctx_restore_block"),
                menu,
            )
            act_rest.triggered.connect(lambda: self._toggle_restore_block(blk))
            menu.addAction(act_rest)

            act_cp_blk = QAction(self._t("img_ctx_copy_block"), menu)
            act_cp_blk.triggered.connect(
                lambda: (
                    QGuiApplication.clipboard().setText(blk.translated_text or blk.source_text),
                    self.show_toast(self._t("toast_copied")),
                )
            )
            menu.addAction(act_cp_blk)

            act_ret_blk = QAction(self._t("img_ctx_retrans_block"), menu)
            act_ret_blk.triggered.connect(lambda: self.retranslate_block_requested.emit(self, blk.block_id))
            menu.addAction(act_ret_blk)
            menu.addSeparator()

        act_copy_img = QAction(self._t("img_ctx_copy_img"), menu)
        act_copy_img.triggered.connect(self.copy_image_to_clipboard)
        menu.addAction(act_copy_img)

        act_save = QAction(self._t("img_ctx_save_img"), menu)
        act_save.triggered.connect(self.save_image_dialog)
        menu.addAction(act_save)

        act_split = QAction(self._t("ctx_cmp_close") if self._split_mode else self._t("img_ctx_split"), menu)
        act_split.triggered.connect(lambda: (self._btn_split.setChecked(not self._split_mode), self._toggle_split(not self._split_mode)))
        menu.addAction(act_split)

        act_abbr = QAction(self._t("img_ctx_preserve_abbr"), menu)
        act_abbr.setCheckable(True)
        act_abbr.setChecked(bool(getattr(self._config, "image_preserve_abbreviations", True)))
        act_abbr.triggered.connect(lambda c: self.toggle_abbreviations_requested.emit(self, c))
        menu.addAction(act_abbr)

        m_menu = menu.addMenu(self._t("ctx_models"))
        m_menu.setStyleSheet(qss)
        self._populate_models_menu(m_menu)

        act_to_vlm = QAction(self._t("img_ctx_to_vlm_card"), menu)
        act_to_vlm.triggered.connect(
            lambda: self.open_vlm_card_requested.emit(self._result.original_image)
        )
        menu.addAction(act_to_vlm)

        act_to_text = QAction(self._t("img_ctx_to_text_card"), menu)
        combined = "\n".join(b.source_text for b in self._result.blocks if b.source_text.strip())
        act_to_text.triggered.connect(
            lambda: self.open_text_card_requested.emit(self._result.original_image, combined)
        )
        menu.addAction(act_to_text)

        menu.addSeparator()
        act_close = QAction(self._t("ctx_close"), menu)
        act_close.triggered.connect(self._close_self)
        menu.addAction(act_close)

        menu.exec(global_pos)

    def _close_self(self) -> None:
        if not self._closed_emitted:
            self._closed_emitted = True
            self.closed_by_user.emit(self)
        self.close()

    def closeEvent(self, event) -> None:
        if not self._closed_emitted:
            self._closed_emitted = True
            self.closed_by_user.emit(self)
        super().closeEvent(event)

    def enterEvent(self, event) -> None:
        self._toolbar.show()
        self._toolbar.raise_()
        self._position_overlays()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        self._toolbar.hide()
        super().leaveEvent(event)

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat():
            self._peeking = True
            self._refresh_canvas(recomposite=False)
            return
        if event.key() == Qt.Key.Key_Escape:
            self._close_self()
            return
        if event.modifiers() & Qt.KeyboardModifier.ControlModifier:
            if event.key() == Qt.Key.Key_C:
                self.copy_image_to_clipboard()
                return
            if event.key() == Qt.Key.Key_S:
                self.save_image_dialog()
                return
        super().keyPressEvent(event)

    def keyReleaseEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat():
            self._peeking = False
            self._refresh_canvas(recomposite=False)
            return
        super().keyReleaseEvent(event)
