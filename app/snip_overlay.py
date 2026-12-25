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
    region_selected = Signal(object, QRect)  # (PIL.Image, global_selection_QRect)
    cancelled = Signal()

    def __init__(self, screen, pixmap: QPixmap, hint_text: str) -> None:
        super().__init__(None)
        self._screen = screen
        self._pixmap = pixmap
        self._hint_text = hint_text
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

                pen = QPen(QColor("#38bdf8"), 2)
                painter.setPen(pen)
                painter.drawRect(sel)

                # Size badge
                badge_text = f"{int(sel.width() * dpr)} × {int(sel.height() * dpr)}"
                painter.setFont(QFont("Segoe UI", 9))
                fm = painter.fontMetrics()
                tw = fm.horizontalAdvance(badge_text) + 12
                th = fm.height() + 6
                bx = sel.left()
                by = sel.top() - th - 6
                if by < 4:
                    by = sel.top() + 6
                painter.fillRect(QRect(bx, by, tw, th), QColor(15, 23, 42, 210))
                painter.setPen(QColor("#e2e8f0"))
                painter.drawText(QRect(bx, by, tw, th), Qt.AlignmentFlag.AlignCenter, badge_text)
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
            self._origin = event.position().toPoint()
            self._current = self._origin
            self.update()

    def mouseMoveEvent(self, event) -> None:
        if self._origin is not None:
            self._current = event.position().toPoint()
            self.update()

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
            self.region_selected.emit(pil_img, global_rect)

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.cancelled.emit()


class MultiScreenSnipper(QObject):
    """Launches HiDPI-safe snipping overlays across all connected monitors."""

    captured = Signal(object, QRect)  # (PIL.Image, global_selection_QRect)
    cancelled = Signal()

    def __init__(self) -> None:
        super().__init__()
        self._overlays: List[_ScreenOverlay] = []

    @property
    def is_active(self) -> bool:
        return len(self._overlays) > 0

    def start(self, hint_text: str = "拖动框选要翻译的区域  |  右键或 Esc 取消") -> None:
        if self._overlays:
            self.close_all()

        screens = QGuiApplication.screens()
        for screen in screens:
            pixmap = screen.grabWindow(0)
            overlay = _ScreenOverlay(screen, pixmap, hint_text)
            overlay.region_selected.connect(self._on_selected)
            overlay.cancelled.connect(self._on_cancelled)
            self._overlays.append(overlay)

        for overlay in self._overlays:
            overlay.show()
            overlay.raise_()
        if self._overlays:
            self._overlays[0].activateWindow()

    def _on_selected(self, pil_img: Image.Image, global_rect: QRect) -> None:
        self.close_all()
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
