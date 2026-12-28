from __future__ import annotations

from typing import List, Optional

from PIL import Image
from PySide6.QtCore import QPoint, QRect, Qt, Signal, QObject
from PySide6.QtGui import QColor, QGuiApplication, QImage, QPainter, QPen, QPixmap, QFont
from PySide6.QtWidgets import QWidget


def qpixmap_to_pil(pixmap: QPixmap) -> Image.Image:
    qimg = pixmap.toImage().convertToFormat(QImage.Format.Format_RGBA8888)
    w, h = qimg.width(), qimg.height()
    ptr = qimg.constBits()
    raw = bytes(ptr[: qimg.sizeInBytes()])
    return Image.frombytes("RGBA", (w, h), raw, "raw", "RGBA").convert("RGB")


class _ScreenOverlay(QWidget):
    region_selected = Signal(object, QRect, str)  # (PIL.Image, global_selection_QRect, snip_mode)
    mode_toggled = Signal(str)
    cancelled = Signal()

    def __init__(
        self,
        screen,
        pixmap: QPixmap,
        hint_text: str,
        allow_mode_toggle: bool = False,
        initial_mode: str = "text",
        mode_labels: tuple[str, str, str] = ("文字卡片", "🖼 图内翻译", "Tab 切换 · 右键/Esc 取消"),
    ) -> None:
        super().__init__(None)
        self._screen = screen
        self._pixmap = pixmap
        self._hint_text = hint_text
        self._allow_mode_toggle = allow_mode_toggle
        self._snip_mode = initial_mode  # "text" | "image_inplace"
        self._mode_labels = mode_labels
        self._tab_text_rect = QRect()
        self._tab_img_rect = QRect()
        self._origin: Optional[QPoint] = None
        self._current: Optional[QPoint] = None

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, True)
        self.setCursor(Qt.CursorShape.CrossCursor)
        self.setMouseTracking(True)
        self.setGeometry(screen.geometry())

    def set_snip_mode(self, mode: str) -> None:
        if mode in ("text", "image_inplace") and mode != self._snip_mode:
            self._snip_mode = mode
            self.update()

    def paintEvent(self, event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        # Draw frozen screen
        painter.drawPixmap(self.rect(), self._pixmap)

        # Dim mask
        painter.fillRect(self.rect(), QColor(0, 0, 0, 105))

        if self._origin is not None and self._current is not None:
            sel = QRect(self._origin, self._current).normalized()
            if sel.width() > 2 and sel.height() > 2:
                dpr = self._pixmap.devicePixelRatio()
                src_rect = QRect(
                    int(sel.x() * dpr),
                    int(sel.y() * dpr),
                    int(sel.width() * dpr),
                    int(sel.height() * dpr),
                )
                painter.drawPixmap(sel, self._pixmap, src_rect)

                border_hex = "#10b981" if self._snip_mode == "image_inplace" else "#38bdf8"
                pen = QPen(QColor(border_hex), 2)
                painter.setPen(pen)
                painter.drawRect(sel)

                # Size badge
                mode_tag = f"  {self._mode_labels[1]}" if (self._allow_mode_toggle and self._snip_mode == "image_inplace") else ""
                badge_text = f"{int(sel.width() * dpr)} × {int(sel.height() * dpr)}{mode_tag}"
                painter.setFont(QFont("Microsoft YaHei UI", 9))
                fm = painter.fontMetrics()
                tw = fm.horizontalAdvance(badge_text) + 14
                th = fm.height() + 6
                bx = sel.left()
                by = sel.top() - th - 6
                if by < 4:
                    by = sel.top() + 6
                painter.fillRect(QRect(bx, by, tw, th), QColor(15, 23, 42, 215))
                painter.setPen(QColor("#e2e8f0"))
                painter.drawText(QRect(bx, by, tw, th), Qt.AlignmentFlag.AlignCenter, badge_text)
        elif self._allow_mode_toggle:
            # Top-center interactive mode capsule: [文字卡片] [🖼 图内翻译] | Tab 切换 · 右键/Esc 取消
            lbl_text, lbl_img, lbl_hint = self._mode_labels
            f_tab = QFont("Microsoft YaHei UI", 10, QFont.Weight.DemiBold)
            f_hint = QFont("Microsoft YaHei UI", 9)
            painter.setFont(f_tab)
            fm_t = painter.fontMetrics()
            w_text = fm_t.horizontalAdvance(lbl_text) + 22
            w_img = fm_t.horizontalAdvance(lbl_img) + 22
            painter.setFont(f_hint)
            fm_h = painter.fontMetrics()
            w_hint = fm_h.horizontalAdvance(lbl_hint) + 18

            pill_h = fm_t.height() + 14
            total_w = w_text + w_img + w_hint + 20
            rx = (self.width() - total_w) // 2
            ry = 24

            painter.setPen(QPen(QColor(255, 255, 255, 42), 1))
            painter.setBrush(QColor(15, 23, 42, 224))
            painter.drawRoundedRect(QRect(rx, ry, total_w, pill_h), 10, 10)

            self._tab_text_rect = QRect(rx + 4, ry + 4, w_text, pill_h - 8)
            self._tab_img_rect = QRect(rx + 8 + w_text, ry + 4, w_img, pill_h - 8)
            hint_rect = QRect(rx + 14 + w_text + w_img, ry + 4, w_hint, pill_h - 8)

            # Active segment highlight
            painter.setPen(Qt.PenStyle.NoPen)
            if self._snip_mode == "text":
                painter.setBrush(QColor(56, 189, 248, 220))
                painter.drawRoundedRect(self._tab_text_rect, 7, 7)
            else:
                painter.setBrush(QColor(16, 185, 129, 225))
                painter.drawRoundedRect(self._tab_img_rect, 7, 7)

            painter.setFont(f_tab)
            painter.setPen(QColor("#0f172a" if self._snip_mode == "text" else "#cbd5e1"))
            painter.drawText(self._tab_text_rect, Qt.AlignmentFlag.AlignCenter, lbl_text)
            painter.setPen(QColor("#052e16" if self._snip_mode == "image_inplace" else "#cbd5e1"))
            painter.drawText(self._tab_img_rect, Qt.AlignmentFlag.AlignCenter, lbl_img)

            painter.setFont(f_hint)
            painter.setPen(QColor("#94a3b8"))
            painter.drawText(hint_rect, Qt.AlignmentFlag.AlignCenter, lbl_hint)
        else:
            # Top-center hint pill
            painter.setFont(QFont("Microsoft YaHei UI", 10))
            fm = painter.fontMetrics()
            tw = fm.horizontalAdvance(self._hint_text) + 28
            th = fm.height() + 14
            rx = (self.width() - tw) // 2
            ry = 28
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(15, 23, 42, 215))
            painter.drawRoundedRect(QRect(rx, ry, tw, th), 8, 8)
            painter.setPen(QColor("#f8fafc"))
            painter.drawText(QRect(rx, ry, tw, th), Qt.AlignmentFlag.AlignCenter, self._hint_text)

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.RightButton:
            self.cancelled.emit()
            return
        if event.button() == Qt.MouseButton.LeftButton:
            pt = event.position().toPoint()
            if self._allow_mode_toggle and self._origin is None:
                if self._tab_text_rect.contains(pt):
                    self.set_snip_mode("text")
                    self.mode_toggled.emit("text")
                    return
                if self._tab_img_rect.contains(pt):
                    self.set_snip_mode("image_inplace")
                    self.mode_toggled.emit("image_inplace")
                    return
            self._origin = pt
            self._current = pt
            self.update()

    def mouseMoveEvent(self, event) -> None:
        if self._origin is not None:
            self._current = event.position().toPoint()
            self.update()
        elif self._allow_mode_toggle:
            pt = event.position().toPoint()
            on_tab = self._tab_text_rect.contains(pt) or self._tab_img_rect.contains(pt)
            self.setCursor(Qt.CursorShape.PointingHandCursor if on_tab else Qt.CursorShape.CrossCursor)

    def mouseReleaseEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.LeftButton and self._origin is not None:
            self._current = event.position().toPoint()
            sel = QRect(self._origin, self._current).normalized()
            if sel.width() < 8 or sel.height() < 8:
                self.cancelled.emit()
                return

            dpr = self._pixmap.devicePixelRatio()
            crop_rect = QRect(
                max(0, int(sel.x() * dpr)),
                max(0, int(sel.y() * dpr)),
                max(1, int(sel.width() * dpr)),
                max(1, int(sel.height() * dpr)),
            )
            cropped_pixmap = self._pixmap.copy(crop_rect)
            pil_img = qpixmap_to_pil(cropped_pixmap)
            top_left = self.mapToGlobal(sel.topLeft())
            global_rect = QRect(top_left, sel.size())
            self.region_selected.emit(pil_img, global_rect, self._snip_mode)

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.cancelled.emit()
        elif event.key() == Qt.Key.Key_Tab and self._allow_mode_toggle:
            nxt = "image_inplace" if self._snip_mode == "text" else "text"
            self.set_snip_mode(nxt)
            self.mode_toggled.emit(nxt)
            event.accept()


class MultiScreenSnipper(QObject):
    """Launches HiDPI-safe snipping overlays across all connected monitors."""

    captured = Signal(object, QRect)                 # Backwards-compatible (PIL.Image, global_QRect)
    captured_with_mode = Signal(object, QRect, str)  # (PIL.Image, global_QRect, "text" | "image_inplace")
    cancelled = Signal()

    def __init__(self) -> None:
        super().__init__()
        self._overlays: List[_ScreenOverlay] = []

    @property
    def is_active(self) -> bool:
        return len(self._overlays) > 0

    def start(
        self,
        hint_text: str = "拖动框选要翻译的区域  |  右键或 Esc 取消",
        allow_mode_toggle: bool = False,
        initial_mode: str = "text",
        mode_labels: tuple[str, str, str] = ("文字卡片", "🖼 图内翻译", "Tab 切换 · 右键/Esc 取消"),
    ) -> None:
        if self._overlays:
            self.close_all()

        screens = QGuiApplication.screens()
        for screen in screens:
            pixmap = screen.grabWindow(0)
            overlay = _ScreenOverlay(
                screen,
                pixmap,
                hint_text,
                allow_mode_toggle=allow_mode_toggle,
                initial_mode=initial_mode,
                mode_labels=mode_labels,
            )
            overlay.region_selected.connect(self._on_selected)
            overlay.mode_toggled.connect(self._sync_mode)
            overlay.cancelled.connect(self._on_cancelled)
            self._overlays.append(overlay)

        for overlay in self._overlays:
            overlay.show()
            overlay.raise_()
        if self._overlays:
            self._overlays[0].activateWindow()

    def _sync_mode(self, mode: str) -> None:
        for ov in self._overlays:
            ov.set_snip_mode(mode)

    def _on_selected(self, pil_img: Image.Image, global_rect: QRect, snip_mode: str) -> None:
        self.close_all()
        self.captured_with_mode.emit(pil_img, global_rect, snip_mode)
        self.captured.emit(pil_img, global_rect)

    def _on_cancelled(self) -> None:
        self.close_all()
        self.cancelled.emit()

    def close_all(self) -> None:
        overlays = self._overlays
        self._overlays = []
        for ov in overlays:
            try:
                ov.close()
            except Exception:
                pass
