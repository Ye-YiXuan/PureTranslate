from __future__ import annotations

from functools import lru_cache
import html
import re
from typing import Callable, List, Optional, Tuple

from PIL import Image
from PySide6.QtCore import QByteArray, QEvent, QPoint, QRect, Qt, QTimer, QUrl, Signal
from PySide6.QtGui import (
    QAction,
    QActionGroup,
    QColor,
    QFont,
    QFontDatabase,
    QGuiApplication,
    QImage,
    QPainter,
    QPixmap,
    QTextDocument,
)
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import (
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QTextBrowser,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from .config import (
    AppConfig,
    BUILTIN_PRESETS,
    TARGET_LANGUAGES,
    THEME_PRESETS,
    infer_model_style,
    list_all_styles,
)
from .i18n import resolve_ui_language, tr
from .rich_academic import (
    build_academic_html,
    extract_latex_formulas,
    find_citations,
    latex_to_svg,
    pangu_spacing,
)


SHADOW_MARGIN = 16

_CJK_RANGE = r"\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af"
_CJK_TO_LATIN = re.compile(rf"([{_CJK_RANGE}])([A-Za-z0-9@\$%])")
_LATIN_TO_CJK = re.compile(rf"([A-Za-z0-9%])([{_CJK_RANGE}])")


def pick_editorial_font(preferred: str = "auto") -> str:
    """Resolve user-selected font or smartly pick first installed high-readability CJK font."""
    families = set(QFontDatabase.families())
    pref = (preferred or "auto").strip()
    if pref and pref.lower() != "auto":
        return pref
    for name in (
        "HarmonyOS Sans SC",
        "Noto Sans CJK SC",
        "Noto Sans SC",
        "Source Han Sans SC",
        "PingFang SC",
        "Microsoft YaHei UI",
    ):
        if name in families:
            return name
    return "Microsoft YaHei UI"


def build_font_stack(cjk_font: str = "auto", latin_font: str = "auto") -> str:
    """Build a CSS font-family stack pairing optional Latin/digit font ahead of CJK + universal fallbacks."""
    parts: List[str] = []
    lat = (latin_font or "auto").strip()
    if lat and lat.lower() != "auto":
        parts.append(f"'{lat}'")
    cjk = pick_editorial_font(cjk_font)
    if cjk and f"'{cjk}'" not in parts:
        parts.append(f"'{cjk}'")
    for fb in ("Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Segoe UI"):
        quoted = f"'{fb}'"
        if quoted not in parts:
            parts.append(quoted)
    parts.append("sans-serif")
    return ", ".join(parts)


def pangu_spacing(text: str) -> str:
    """Apply CLREQ quarter-space aesthetic between CJK and Latin/digits."""
    if not text:
        return text
    lines = text.split("\n")
    out = []
    for line in lines:
        # Don't mangle URLs or file paths
        if "http://" in line or "https://" in line or ":\\" in line:
            out.append(line)
            continue
        s = _CJK_TO_LATIN.sub(r"\1 \2", line)
        s = _LATIN_TO_CJK.sub(r"\1 \2", s)
        out.append(s)
    return "\n".join(out)


def clean_model_output(text: str, use_pangu: bool = True) -> str:
    """Trim redundant surrounding quotes/whitespace occasionally emitted by small LLMs."""
    s = text.strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "“" and s[-1] == "”")):
        inner = s[1:-1]
        if '"' not in inner and "“" not in inner:
            s = inner
    s = re.sub(r"\n{3,}", "\n\n", s)
    return pangu_spacing(s) if use_pangu else s


@lru_cache(maxsize=256)
def _render_svg_math_cached(latex: str, color: str, font_size: int, display_mode: bool) -> Tuple[QImage, int, int]:
    """Rasterize a LaTeX formula SVG at 2x HiDPI into a crisp transparent QImage."""
    svg_xml, w, h = latex_to_svg(latex, color=color, font_size=font_size, display_mode=display_mode)
    dpr = 2
    img = QImage(w * dpr, h * dpr, QImage.Format.Format_ARGB32_Premultiplied)
    img.fill(Qt.GlobalColor.transparent)
    renderer = QSvgRenderer(QByteArray(svg_xml.encode("utf-8")))
    painter = QPainter(img)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)
    renderer.render(painter)
    painter.end()
    img.setDevicePixelRatio(float(dpr))
    return img, w, h


def register_svg_math_renderer(
    doc: QTextDocument,
    color: str,
    font_size: int,
) -> Callable[[str, bool], str]:
    """Return a callback that compiles LaTeX to HiDPI QImage resources on `doc`."""
    counter = [0]

    def _render(expr: str, display_mode: bool) -> str:
        try:
            qimg, w, h = _render_svg_math_cached(expr, color, font_size, display_mode)
            counter[0] += 1
            uri = f"ptmath://eq_{counter[0]}"
            doc.addResource(QTextDocument.ResourceType.ImageResource, QUrl(uri), qimg)
            return f'<img src="{uri}" width="{w}" height="{h}" style="vertical-align:middle;"/>'
        except Exception:
            return f"<i>{html.escape(expr)}</i>"

    return _render


def build_editorial_html(
    text: str,
    font_family: str,
    font_size: int,
    color: str,
    muted: bool = False,
    line_height: float = 1.74,
    letter_spacing: float = 0.2,
    paragraph_spacing: int = 11,
    use_pangu: bool = True,
    citation_mode: str = "hide",
    render_markdown: bool = True,
    is_dark: bool = False,
    math_renderer: Optional[Callable[[str, bool], str]] = None,
) -> str:
    """Render readable HTML obeying customizable CJK/Latin typography, Markdown, math & citations."""
    return build_academic_html(
        text=text,
        font_family=font_family,
        font_size=font_size,
        color=color,
        muted=muted,
        line_height=line_height,
        letter_spacing=letter_spacing,
        paragraph_spacing=paragraph_spacing,
        use_pangu=use_pangu,
        citation_mode=citation_mode,
        render_markdown=render_markdown,
        is_dark=is_dark,
        math_renderer=math_renderer,
    )


def pil_to_qpixmap(img: Image.Image, max_w: int = 440, max_h: int = 380) -> QPixmap:
    rgb = img.convert("RGB")
    w, h = rgb.size
    data = rgb.tobytes("raw", "RGB")
    qimg = QImage(data, w, h, w * 3, QImage.Format.Format_RGB888).copy()
    pix = QPixmap.fromImage(qimg)
    if pix.width() > max_w or pix.height() > max_h:
        pix = pix.scaled(
            max_w,
            max_h,
            Qt.AspectRatioMode.KeepAspectRatio,
            Qt.TransformationMode.SmoothTransformation,
        )
    return pix


def _build_qss(theme: str, font_family: str, font_size: int) -> str:
    preset = THEME_PRESETS.get(theme, THEME_PRESETS["light"])
    is_dark = preset["is_dark"] == "1"
    if is_dark:
        return f"""
        QFrame#Card {{
            background-color: {preset["bg"]};
            border: 1px solid {preset["border"]};
            border-radius: 12px;
        }}
        QTextBrowser#MainView {{
            background: transparent;
            border: none;
            color: {preset["text"]};
            selection-background-color: rgba(255, 255, 255, 48);
        }}
        QFrame#SidePane {{
            background-color: {preset["side_bg"]};
            border-right: 1px solid rgba(255, 255, 255, 18);
            border-top-left-radius: 12px;
            border-bottom-left-radius: 12px;
        }}
        QTextEdit#SrcEdit {{
            background: transparent;
            border: none;
            color: {preset["side_text"]};
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: {max(12, font_size - 1)}px;
            selection-background-color: rgba(255, 255, 255, 45);
        }}
        QLabel#ImgPreview {{
            background: rgba(0, 0, 0, 55);
            border-radius: 7px;
            padding: 4px;
        }}
        QFrame#PeekOverlay {{
            background-color: {preset["bg"]};
            border-radius: 11px;
        }}
        QLabel#PeekTag {{
            background: rgba(255, 255, 255, 22);
            color: {preset["text"]};
            border-radius: 5px;
            padding: 2px 7px;
            font-size: 11px;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        }}
        QFrame#HoverPill {{
            background-color: rgba(44, 46, 51, 232);
            border: 1px solid rgba(255, 255, 255, 26);
            border-radius: 7px;
        }}
        QPushButton#PillBtn {{
            background: transparent;
            border: none;
            color: #d4d7de;
            padding: 2px 7px;
            border-radius: 5px;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: 11px;
        }}
        QPushButton#PillBtn:hover {{
            background-color: rgba(255, 255, 255, 26);
            color: #ffffff;
        }}
        QPushButton#PillBtn:checked {{
            background-color: rgba(255, 255, 255, 36);
            color: #ffffff;
        }}
        QLabel#Toast {{
            background-color: rgba(18, 19, 22, 235);
            color: #f1f3f5;
            border: 1px solid rgba(255, 255, 255, 22);
            border-radius: 6px;
            padding: 3px 9px;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: 11px;
        }}
        QScrollBar:vertical {{
            background: transparent;
            width: 5px;
            margin: 4px 1px;
        }}
        QScrollBar::handle:vertical {{
            background: rgba(255, 255, 255, 48);
            border-radius: 2px;
            min-height: 24px;
        }}
        QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0px; }}
        """

    return f"""
    QFrame#Card {{
        background-color: {preset["bg"]};
        border: 1px solid {preset["border"]};
        border-radius: 12px;
    }}
    QTextBrowser#MainView {{
        background: transparent;
        border: none;
        color: {preset["text"]};
        selection-background-color: rgba(15, 23, 42, 28);
    }}
    QFrame#SidePane {{
        background-color: {preset["side_bg"]};
        border-right: 1px solid {preset["border"]};
        border-top-left-radius: 12px;
        border-bottom-left-radius: 12px;
    }}
    QTextEdit#SrcEdit {{
        background: transparent;
        border: none;
        color: {preset["side_text"]};
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: {max(12, font_size - 1)}px;
        selection-background-color: rgba(15, 23, 42, 28);
    }}
    QLabel#ImgPreview {{
        background: rgba(15, 23, 42, 7);
        border-radius: 7px;
        padding: 4px;
    }}
    QFrame#PeekOverlay {{
        background-color: {preset["bg"]};
        border-radius: 11px;
    }}
    QLabel#PeekTag {{
        background: rgba(15, 23, 42, 16);
        color: {preset["text"]};
        border-radius: 5px;
        padding: 2px 7px;
        font-size: 11px;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
    }}
    QFrame#HoverPill {{
        background-color: rgba(255, 255, 255, 238);
        border: 1px solid rgba(15, 23, 42, 22);
        border-radius: 7px;
    }}
    QPushButton#PillBtn {{
        background: transparent;
        border: none;
        color: #475569;
        padding: 2px 7px;
        border-radius: 5px;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: 11px;
    }}
    QPushButton#PillBtn:hover {{
        background-color: rgba(15, 23, 42, 14);
        color: #0f172a;
    }}
    QPushButton#PillBtn:checked {{
        background-color: rgba(15, 23, 42, 20);
        color: #0f172a;
    }}
    QLabel#Toast {{
        background-color: rgba(30, 41, 59, 226);
        color: #f8fafc;
        border-radius: 6px;
        padding: 3px 9px;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: 11px;
    }}
    QScrollBar:vertical {{
        background: transparent;
        width: 5px;
        margin: 4px 1px;
    }}
    QScrollBar::handle:vertical {{
        background: rgba(15, 23, 42, 36);
        border-radius: 2px;
        min-height: 24px;
    }}
    QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0px; }}
    """


def _menu_qss(theme: str, font_family: str) -> str:
    preset = THEME_PRESETS.get(theme, THEME_PRESETS["light"])
    if preset["is_dark"] == "1":
        return f"""
        QMenu {{
            background-color: #242529;
            border: 1px solid rgba(255, 255, 255, 28);
            border-radius: 9px;
            padding: 4px;
            color: #e8eaed;
            font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
            font-size: 12.5px;
        }}
        QMenu::item {{ padding: 5px 18px 5px 12px; border-radius: 5px; }}
        QMenu::item:selected {{ background-color: rgba(255, 255, 255, 24); }}
        QMenu::item:disabled {{ color: #80868b; font-size: 11px; }}
        QMenu::separator {{ height: 1px; background: rgba(255, 255, 255, 18); margin: 4px 8px; }}
        """
    return f"""
    QMenu {{
        background-color: #ffffff;
        border: 1px solid rgba(15, 23, 42, 24);
        border-radius: 9px;
        padding: 4px;
        color: #1e293b;
        font-family: "{font_family}", "Microsoft YaHei UI", sans-serif;
        font-size: 12.5px;
    }}
    QMenu::item {{ padding: 5px 18px 5px 12px; border-radius: 5px; }}
    QMenu::item:selected {{ background-color: #f1f5f9; color: #0f172a; }}
    QMenu::item:disabled {{ color: #94a3b8; font-size: 11px; }}
    QMenu::separator {{ height: 1px; background: rgba(15, 23, 42, 14); margin: 4px 8px; }}
    """


class FloatingImageSticker(QWidget):
    """Independent borderless floating screenshot overlay (zoom/drag/opacity)."""

    def __init__(self, image: Image.Image, anchor: Optional[QPoint] = None) -> None:
        super().__init__(None)
        self._orig_pixmap = pil_to_qpixmap(image, max_w=1920, max_h=1200)
        self._scale = 1.0
        self._opacity = 0.98
        self._drag_start: Optional[QPoint] = None
        self._win_origin: Optional[QPoint] = None

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, True)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(12, 12, 12, 12)

        self._frame = QFrame()
        self._frame.setStyleSheet(
            "QFrame { background: #ffffff; border: 1px solid rgba(15,23,42,0.18); border-radius: 8px; }"
        )
        sh = QGraphicsDropShadowEffect(self._frame)
        sh.setBlurRadius(22)
        sh.setOffset(0, 6)
        sh.setColor(QColor(15, 23, 42, 70))
        self._frame.setGraphicsEffect(sh)
        outer.addWidget(self._frame)

        lay = QVBoxLayout(self._frame)
        lay.setContentsMargins(4, 4, 4, 4)
        self._label = QLabel()
        self._label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        lay.addWidget(self._label)

        # Initial fit if huge
        if self._orig_pixmap.width() > 640:
            self._scale = 640.0 / self._orig_pixmap.width()
        self._apply_scale()
        if anchor is not None:
            self.move(max(12, anchor.x()), max(12, anchor.y()))

    def _apply_scale(self) -> None:
        w = max(80, int(self._orig_pixmap.width() * self._scale))
        h = max(40, int(self._orig_pixmap.height() * self._scale))
        scaled = self._orig_pixmap.scaled(
            w, h, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation
        )
        self._label.setPixmap(scaled)
        self.resize(scaled.width() + 32, scaled.height() + 32)

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.MiddleButton:
            self.close()
            return
        if event.button() in (Qt.MouseButton.LeftButton, Qt.MouseButton.RightButton):
            self._drag_start = event.globalPosition().toPoint()
            self._win_origin = self.frameGeometry().topLeft()

    def mouseMoveEvent(self, event) -> None:
        if self._drag_start is not None and self._win_origin is not None:
            self.move(self._win_origin + (event.globalPosition().toPoint() - self._drag_start))

    def mouseReleaseEvent(self, event) -> None:
        self._drag_start = None
        self._win_origin = None

    def mouseDoubleClickEvent(self, event) -> None:
        self.close()

    def wheelEvent(self, event) -> None:
        delta = event.angleDelta().y()
        if delta == 0:
            return
        step = 1 if delta > 0 else -1
        if event.modifiers() & Qt.KeyboardModifier.AltModifier:
            self._opacity = max(0.35, min(1.0, self._opacity + step * 0.06))
            self.setWindowOpacity(self._opacity)
        else:
            self._scale = max(0.3, min(3.0, self._scale * (1.1 if step > 0 else 0.91)))
            self._apply_scale()

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.close()


PureRefImageSticker = FloatingImageSticker


class TranslationPopup(QWidget):
    """Minimal borderless editorial floating popup with side-by-side compare & Space peek."""

    retranslate_requested = Signal(object, str)
    retranslate_image_requested = Signal(object)
    extract_latex_requested = Signal(object)
    image_translate_requested = Signal(object)
    settings_changed = Signal()
    unload_vram_requested = Signal(object)
    benchmark_requested = Signal()
    appearance_requested = Signal()
    history_requested = Signal()
    open_config_requested = Signal()
    close_all_requested = Signal()
    pin_changed = Signal(object, bool)
    closed_by_user = Signal(object)

    MIN_CARD_W = 140
    MAX_READ_W = 560  # Optimal CLREQ measure (~34-38 CJK chars/line)
    SIDE_PANE_W = 310
    MAX_VIEW_H = 480
    EDGE_GRIP = 8

    def __init__(self, config: AppConfig, installed_models: Optional[List[str]] = None) -> None:
        super().__init__(None)
        self._config = config
        self._font_family = pick_editorial_font(config.font_family)
        self._font_stack = build_font_stack(config.font_family, config.latin_font_family)
        self._installed_models: List[str] = list(installed_models or [])
        self._pinned = config.auto_pin
        self._user_resized = False
        self._last_snip_rect: Optional[QRect] = None
        self._last_pil_image: Optional[Image.Image] = None
        self._source_text = ""
        self._translation_text = ""
        self._active_model_id = config.default_model
        self._model_outputs: dict[str, str] = {}
        self._status_summary = tr("status_ready", config.ui_language)
        self._is_loading = False
        self._side_mode: Optional[str] = None  # None | "text" | "image"
        self._peeking = False
        self._stickers: List[FloatingImageSticker] = []

        # Drag / resize state
        self._drag_start_global: Optional[QPoint] = None
        self._drag_win_origin: Optional[QPoint] = None
        self._drag_moved = False
        self._resize_edge: Optional[str] = None
        self._resize_start_geom: Optional[QRect] = None

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.setWindowOpacity(max(0.45, min(1.0, self._config.opacity)))

        outer = QVBoxLayout(self)
        outer.setContentsMargins(SHADOW_MARGIN, SHADOW_MARGIN, SHADOW_MARGIN, SHADOW_MARGIN)

        self.card = QFrame()
        self.card.setObjectName("Card")
        self.card.setMouseTracking(True)
        outer.addWidget(self.card)

        shadow = QGraphicsDropShadowEffect(self.card)
        shadow.setBlurRadius(26)
        shadow.setOffset(0, 6)
        shadow.setColor(QColor(15, 23, 42, 46))
        self.card.setGraphicsEffect(shadow)
        self._shadow = shadow

        # Horizontal root inside card: [Optional Left Side Pane] | [Right Editorial Translation]
        self._h_layout = QHBoxLayout(self.card)
        self._h_layout.setContentsMargins(0, 0, 0, 0)
        self._h_layout.setSpacing(0)

        # --- Left Side-by-Side Comparison Drawer (zero vertical squishing!) ---
        self._side_pane = QFrame()
        self._side_pane.setObjectName("SidePane")
        self._side_pane.setFixedWidth(self.SIDE_PANE_W)
        side_lay = QVBoxLayout(self._side_pane)
        side_lay.setContentsMargins(14, 10, 14, 10)
        side_lay.setSpacing(8)

        side_bar = QHBoxLayout()
        side_bar.setContentsMargins(0, 0, 0, 0)
        side_bar.setSpacing(4)

        self._btn_tab_text = QPushButton("原文")
        self._btn_tab_text.setObjectName("PillBtn")
        self._btn_tab_text.setCheckable(True)
        self._btn_tab_text.clicked.connect(lambda: self.set_side_mode("text"))
        side_bar.addWidget(self._btn_tab_text)

        self._btn_tab_img = QPushButton("原图")
        self._btn_tab_img.setObjectName("PillBtn")
        self._btn_tab_img.setCheckable(True)
        self._btn_tab_img.clicked.connect(lambda: self.set_side_mode("image"))
        side_bar.addWidget(self._btn_tab_img)

        side_bar.addStretch(1)

        self._btn_stick_img = QPushButton("独立贴图")
        self._btn_stick_img.setObjectName("PillBtn")
        self._btn_stick_img.setToolTip("把截图原图变成独立浮窗悬浮在屏幕上")
        self._btn_stick_img.clicked.connect(self.spawn_image_sticker)
        side_bar.addWidget(self._btn_stick_img)

        self._btn_side_retrans = QPushButton("重译 ↵")
        self._btn_side_retrans.setObjectName("PillBtn")
        self._btn_side_retrans.clicked.connect(self._trigger_retranslate)
        side_bar.addWidget(self._btn_side_retrans)
        side_lay.addLayout(side_bar)

        self._src_edit = QTextEdit()
        self._src_edit.setObjectName("SrcEdit")
        self._src_edit.setAcceptRichText(False)
        self._src_edit.setPlaceholderText("OCR 原文（可直接修改，Ctrl+Enter 重译）")
        side_lay.addWidget(self._src_edit, 1)

        self._img_label = QLabel()
        self._img_label.setObjectName("ImgPreview")
        self._img_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._img_label.setVisible(False)
        side_lay.addWidget(self._img_label, 1)

        self._side_pane.setVisible(False)
        self._h_layout.addWidget(self._side_pane)

        # --- Right Editorial Translation Reading Pane ---
        self._main_wrap = QWidget()
        self._main_wrap.setMouseTracking(True)
        self._main_layout = QVBoxLayout(self._main_wrap)
        self._main_layout.setContentsMargins(20, 15, 20, 15)
        self._main_layout.setSpacing(0)

        self._main_view = QTextBrowser()
        self._main_view.setObjectName("MainView")
        self._main_view.setOpenExternalLinks(False)
        self._main_view.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self._main_view.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        self._main_view.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self._main_view.document().setDocumentMargin(0)
        self._main_view.viewport().setMouseTracking(True)
        self._main_layout.addWidget(self._main_view, 1)

        self._h_layout.addWidget(self._main_wrap, 1)

        # --- In-Place Spacebar Peek Overlay (Lightroom-style zero-shift before/after) ---
        self._peek_overlay = QFrame(self.card)
        self._peek_overlay.setObjectName("PeekOverlay")
        peek_lay = QVBoxLayout(self._peek_overlay)
        peek_lay.setContentsMargins(16, 12, 16, 12)
        peek_lay.setSpacing(6)
        self._peek_tag = QLabel("原图预览（松开 Space 返回译文）")
        self._peek_tag.setObjectName("PeekTag")
        peek_lay.addWidget(self._peek_tag, 0, Qt.AlignmentFlag.AlignLeft)
        self._peek_body = QLabel()
        self._peek_body.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._peek_body.setWordWrap(True)
        peek_lay.addWidget(self._peek_body, 1)
        self._peek_overlay.hide()

        # --- Floating Hover-Only Micro Pill (zero layout shift) ---
        self._hover_pill = QFrame(self.card)
        self._hover_pill.setObjectName("HoverPill")
        pill_lay = QHBoxLayout(self._hover_pill)
        pill_lay.setContentsMargins(3, 2, 3, 2)
        pill_lay.setSpacing(1)

        self._btn_copy = QPushButton("复制")
        self._btn_copy.setObjectName("PillBtn")
        self._btn_copy.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_copy.clicked.connect(self._copy_translation)
        pill_lay.addWidget(self._btn_copy)

        self._btn_vlm_formula = QPushButton("∑ VLM")
        self._btn_vlm_formula.setObjectName("PillBtn")
        self._btn_vlm_formula.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_vlm_formula.setToolTip("使用本地视觉模型重新识别截图中的公式与文字（LaTeX 排版）")
        self._btn_vlm_formula.clicked.connect(lambda: self.retranslate_image_requested.emit(self))
        self._btn_vlm_formula.setVisible(False)
        pill_lay.addWidget(self._btn_vlm_formula)

        self._btn_img_trans = QPushButton("图内")
        self._btn_img_trans.setObjectName("PillBtn")
        self._btn_img_trans.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_img_trans.setToolTip("保留原图排版在图中原地替换译文（适合架构图、流程图、表格与界面）")
        self._btn_img_trans.clicked.connect(lambda: self.image_translate_requested.emit(self))
        self._btn_img_trans.setVisible(False)
        pill_lay.addWidget(self._btn_img_trans)

        self._btn_compare = QPushButton("对照")
        self._btn_compare.setObjectName("PillBtn")
        self._btn_compare.setCheckable(True)
        self._btn_compare.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_compare.setToolTip("水平展开左右双栏对照原文/原图（按住 Space 也可原地闪看）")
        self._btn_compare.clicked.connect(self.toggle_compare_drawer)
        pill_lay.addWidget(self._btn_compare)

        self._btn_close = QPushButton("×")
        self._btn_close.setObjectName("PillBtn")
        self._btn_close.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_close.clicked.connect(self._close_self)
        pill_lay.addWidget(self._btn_close)

        self._hover_pill.adjustSize()
        self._hover_pill.hide()

        # --- Floating Hover-Only Bottom Pill (Model + Scenario + Citation + Clean Compare Row) ---
        self._bottom_pill = QFrame(self.card)
        self._bottom_pill.setObjectName("HoverPill")
        bp_outer = QVBoxLayout(self._bottom_pill)
        bp_outer.setContentsMargins(4, 2, 4, 2)
        bp_outer.setSpacing(2)

        bp_row1 = QHBoxLayout()
        bp_row1.setContentsMargins(0, 0, 0, 0)
        bp_row1.setSpacing(2)
        bp_outer.addLayout(bp_row1)

        self._btn_model_pill = QPushButton(f"{self._config.default_model} ▾")
        self._btn_model_pill.setObjectName("PillBtn")
        self._btn_model_pill.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_model_pill.clicked.connect(self._open_model_picker)
        bp_row1.addWidget(self._btn_model_pill)

        self._btn_style_pill = QPushButton("▾")
        self._btn_style_pill.setObjectName("PillBtn")
        self._btn_style_pill.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_style_pill.clicked.connect(self._open_style_picker)
        bp_row1.addWidget(self._btn_style_pill)

        self._btn_cite_pill = QPushButton("")
        self._btn_cite_pill.setObjectName("PillBtn")
        self._btn_cite_pill.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_cite_pill.clicked.connect(self._open_citation_picker)
        self._btn_cite_pill.setVisible(False)
        bp_row1.addWidget(self._btn_cite_pill)

        self._compare_row_widget = QWidget()
        self._bottom_pill_lay = QHBoxLayout(self._compare_row_widget)
        self._bottom_pill_lay.setContentsMargins(0, 1, 0, 0)
        self._bottom_pill_lay.setSpacing(2)
        self._compare_row_widget.setVisible(False)
        bp_outer.addWidget(self._compare_row_widget)

        self._compare_tab_btns: List[QPushButton] = []
        self._bottom_pill.adjustSize()
        self._bottom_pill.hide()

        # --- Transient Toast ---
        self._toast = QLabel("", self.card)
        self._toast.setObjectName("Toast")
        self._toast.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self._toast.hide()
        self._toast_timer = QTimer(self)
        self._toast_timer.setSingleShot(True)
        self._toast_timer.timeout.connect(self._toast.hide)

        # Install event filters after all child widgets exist
        self._src_edit.installEventFilter(self)
        self._main_view.viewport().installEventFilter(self)

        self.apply_appearance()

    # --- Public state & appearance ---

    @property
    def is_pinned(self) -> bool:
        return self._pinned

    @property
    def last_image(self) -> Optional[Image.Image]:
        return self._last_pil_image

    @property
    def last_snip_rect(self) -> Optional[QRect]:
        return self._last_snip_rect

    @property
    def translation_text(self) -> str:
        return self._translation_text

    def set_pinned(self, pinned: bool) -> None:
        self._pinned = pinned

    def sync_from_config(self, installed_models: List[str]) -> None:
        if installed_models:
            self._installed_models = list(installed_models)
        self.apply_appearance()

    def _text_color(self, muted: bool) -> str:
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        return preset["muted"] if muted else preset["text"]

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self._config.ui_language, **kwargs)

    @property
    def source_text(self) -> str:
        return self._source_text

    @property
    def active_model_id(self) -> str:
        return self._active_model_id

    def set_active_model(self, model_id: str) -> None:
        self._active_model_id = model_id
        self._refresh_bottom_pill()

    def _style_display_label(self) -> str:
        lang = resolve_ui_language(self._config.ui_language)
        for key, lbl in list_all_styles(self._config.custom_styles, lang):
            if key == self._config.translation_style:
                return lbl
        return self._config.translation_style

    def _refresh_bottom_pill(self) -> None:
        short_model = self._active_model_id if len(self._active_model_id) <= 22 else (self._active_model_id[:20] + "…")
        self._btn_model_pill.setText(f"{short_model} ▾")
        self._btn_model_pill.setToolTip(self._active_model_id)
        self._btn_style_pill.setText(f"{self._style_display_label()} ▾")

        cite_cnt = len(find_citations(self._source_text))
        if cite_cnt > 0:
            cmode = getattr(self._config, "citation_mode", "hide")
            zh = resolve_ui_language(self._config.ui_language) == "zh"
            cm_lbl = {"hide": "隐藏" if zh else "Hide", "dim": "淡化" if zh else "Dim", "keep": "保留" if zh else "Keep"}.get(cmode, cmode)
            self._btn_cite_pill.setText(f"{'引用' if zh else 'Refs'}({cite_cnt}):{cm_lbl} ▾")
            self._btn_cite_pill.setVisible(True)
        else:
            self._btn_cite_pill.setVisible(False)

        # Rebuild instant multi-model compare tabs on dedicated row (never overlaps buttons!)
        for btn in self._compare_tab_btns:
            self._bottom_pill_lay.removeWidget(btn)
            btn.deleteLater()
        self._compare_tab_btns.clear()

        if len(self._model_outputs) >= 2:
            for mid in self._model_outputs.keys():
                lbl = mid if len(mid) <= 18 else (mid[:16] + "…")
                b = QPushButton(lbl)
                b.setToolTip(mid)
                b.setObjectName("PillBtn")
                b.setCheckable(True)
                b.setChecked(mid == self._active_model_id)
                b.setCursor(Qt.CursorShape.PointingHandCursor)
                b.clicked.connect(lambda _, m=mid: self._switch_cached_model_view(m))
                self._bottom_pill_lay.addWidget(b)
                self._compare_tab_btns.append(b)
            self._compare_row_widget.setVisible(True)
        else:
            self._compare_row_widget.setVisible(False)

        self._bottom_pill.adjustSize()
        self._position_overlays()

    def _switch_cached_model_view(self, model_id: str) -> None:
        cached = self._model_outputs.get(model_id)
        if cached is None:
            return
        self._active_model_id = model_id
        self._translation_text = cached
        self._is_loading = False
        self._render_main_text()
        self.adjust_size_to_content()
        self._refresh_bottom_pill()

    def _retranslate_widgets(self) -> None:
        self._btn_tab_text.setText(self._t("btn_source"))
        self._btn_tab_img.setText(self._t("btn_image"))
        self._btn_stick_img.setText(self._t("btn_sticker"))
        self._btn_stick_img.setToolTip(self._t("tip_stick_img"))
        self._btn_side_retrans.setText(self._t("btn_retranslate"))
        self._src_edit.setPlaceholderText(self._t("src_placeholder"))
        self._btn_copy.setText(self._t("btn_copy"))
        self._btn_vlm_formula.setToolTip(self._t("tip_vlm_formula"))
        self._btn_img_trans.setText(self._t("btn_img_trans"))
        self._btn_img_trans.setToolTip(self._t("tip_img_trans"))
        self._btn_compare.setText(self._t("btn_compare"))
        self._btn_compare.setToolTip(self._t("tip_compare"))
        self._peek_tag.setText(self._t("peek_img"))
        self._refresh_bottom_pill()

    def apply_appearance(self) -> None:
        self._font_family = pick_editorial_font(self._config.font_family)
        self._font_stack = build_font_stack(self._config.font_family, self._config.latin_font_family)
        self.card.setStyleSheet(_build_qss(self._config.theme, self._font_family, self._config.font_size))
        self.setWindowOpacity(max(0.45, min(1.0, self._config.opacity)))
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        if preset["is_dark"] == "1":
            self._shadow.setColor(QColor(0, 0, 0, 105))
        else:
            self._shadow.setColor(QColor(15, 23, 42, 42))
        self._retranslate_widgets()
        self._render_main_text()
        self._hover_pill.adjustSize()
        self._position_overlays()
        self.adjust_size_to_content()

    def show_toast(self, text: str, ms: int = 1000) -> None:
        self._toast.setText(text)
        self._toast.adjustSize()
        self._position_overlays()
        self._toast.show()
        self._toast.raise_()
        self._toast_timer.start(ms)

    # --- Content updates ---

    def set_snip_image(self, image: Optional[Image.Image]) -> None:
        self._last_pil_image = image
        self._btn_tab_img.setVisible(image is not None)
        self._btn_stick_img.setVisible(image is not None)
        self._btn_vlm_formula.setVisible(image is not None)
        self._btn_img_trans.setVisible(image is not None)
        self._hover_pill.adjustSize()
        self._position_overlays()
        if image is not None and self._side_mode == "image":
            self._refresh_side_image()

    def set_source_text(self, text: str, show_panel: bool = False) -> None:
        self._source_text = text
        self._src_edit.setPlainText(text)
        self._refresh_bottom_pill()
        if show_panel:
            self.set_side_mode("text")

    def clear_translation(self, placeholder: Optional[str] = None) -> None:
        self._user_resized = False
        self._translation_text = ""
        self._is_loading = True
        self._placeholder_text = placeholder if placeholder is not None else self._t("status_recognizing")
        self._render_main_text()
        self.adjust_size_to_content()

    def append_translation(self, chunk: str) -> None:
        self._is_loading = False
        self._translation_text += chunk
        self._render_main_text()
        self.adjust_size_to_content()

    def set_translation_text(self, text: str, muted: bool = False) -> None:
        self._is_loading = muted
        if muted:
            self._translation_text = ""
            self._placeholder_text = text
        else:
            self._translation_text = clean_model_output(text, use_pangu=self._config.pangu_spacing)
        self._render_main_text()
        self.adjust_size_to_content()

    def reset_compare_cache(self) -> None:
        self._model_outputs.clear()
        self._active_model_id = self._config.default_model
        self._refresh_bottom_pill()

    def finalize_translation(self, model_id: Optional[str] = None) -> None:
        if self._translation_text:
            use_pangu = (not getattr(self._config, "render_markdown", True)) and self._config.pangu_spacing
            self._translation_text = clean_model_output(self._translation_text, use_pangu=use_pangu)
            mid = model_id or self._active_model_id or self._config.default_model
            self._active_model_id = mid
            self._model_outputs[mid] = self._translation_text
            self._render_main_text()
            self.adjust_size_to_content()
            self._refresh_bottom_pill()

    def set_status(self, text: str) -> None:
        self._status_summary = text
        if self._is_loading and not self._translation_text:
            self._placeholder_text = text
            self._render_main_text()
            self.adjust_size_to_content()

    def _render_main_text(self) -> None:
        if self._translation_text:
            display = self._translation_text
            muted = False
        else:
            display = getattr(self, "_placeholder_text", "…")
            muted = True

        # Compact padding for tiny single words, generous editorial padding for prose
        if len(display) <= 22 and "\n" not in display:
            self._main_layout.setContentsMargins(16, 11, 16, 11)
        else:
            self._main_layout.setContentsMargins(22, 17, 22, 17)

        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        is_dark = preset["is_dark"] == "1"
        txt_color = self._text_color(muted)
        math_cb = (
            register_svg_math_renderer(self._main_view.document(), color=txt_color, font_size=self._config.font_size)
            if (not muted and getattr(self._config, "render_markdown", True))
            else None
        )
        html_doc = build_editorial_html(
            display,
            font_family=self._font_stack,
            font_size=self._config.font_size,
            color=txt_color,
            muted=muted,
            line_height=self._config.line_height,
            letter_spacing=self._config.letter_spacing,
            paragraph_spacing=self._config.paragraph_spacing,
            use_pangu=self._config.pangu_spacing,
            citation_mode=getattr(self._config, "citation_mode", "hide"),
            render_markdown=getattr(self._config, "render_markdown", True),
            is_dark=is_dark,
            math_renderer=math_cb,
        )
        self._main_view.setHtml(html_doc)

    # --- Side-by-Side Comparison Drawer & Spacebar Peek & Floating Sticker ---

    def toggle_compare_drawer(self) -> None:
        if self._side_mode is None:
            self.set_side_mode("text" if self._source_text else ("image" if self._last_pil_image else "text"))
        else:
            self.set_side_mode(None)

    def set_side_mode(self, mode: Optional[str]) -> None:
        old_open = self._side_mode is not None
        self._side_mode = mode
        is_open = mode is not None

        self._side_pane.setVisible(is_open)
        self._btn_compare.blockSignals(True)
        self._btn_compare.setChecked(is_open)
        self._btn_compare.blockSignals(False)

        self._btn_tab_text.setChecked(mode == "text")
        self._btn_tab_img.setChecked(mode == "image")
        self._src_edit.setVisible(mode == "text")
        self._btn_side_retrans.setVisible(mode == "text")
        self._img_label.setVisible(mode == "image")

        if mode == "image":
            self._refresh_side_image()

        # Shift left when expanding so the reading pane stays anchored in place!
        if is_open and not old_open:
            self.move(self.x() - self.SIDE_PANE_W, self.y())
        elif not is_open and old_open:
            self.move(self.x() + self.SIDE_PANE_W, self.y())

        self._user_resized = False
        self.adjust_size_to_content()

    def _refresh_side_image(self) -> None:
        if self._last_pil_image is None:
            self._img_label.setText(self._t("no_snip_img"))
            return
        pix = pil_to_qpixmap(self._last_pil_image, max_w=self.SIDE_PANE_W - 34, max_h=self.MAX_VIEW_H - 60)
        self._img_label.setPixmap(pix)

    def spawn_image_sticker(self) -> None:
        if self._last_pil_image is None:
            self.show_toast(self._t("toast_no_img"))
            return
        anchor = QPoint(max(12, self.x() - 40), max(12, self.y() - 30))
        sticker = FloatingImageSticker(self._last_pil_image, anchor=anchor)
        sticker.show()
        sticker.raise_()
        self._stickers.append(sticker)
        self.show_toast(self._t("toast_sticker"), 1500)

    def _start_peek(self) -> None:
        if self._peeking or self._side_mode is not None:
            return
        self._peeking = True
        if self._last_pil_image is not None:
            self._peek_tag.setText(self._t("peek_img"))
            pix = pil_to_qpixmap(
                self._last_pil_image,
                max_w=max(120, self.card.width() - 36),
                max_h=max(60, self.card.height() - 56),
            )
            self._peek_body.setPixmap(pix)
        elif self._source_text:
            self._peek_tag.setText(self._t("peek_txt"))
            self._peek_body.setPixmap(QPixmap())
            self._peek_body.setText(self._source_text)
        else:
            self._peeking = False
            return
        self._peek_overlay.setGeometry(self.card.rect())
        self._peek_overlay.show()
        self._peek_overlay.raise_()

    def _stop_peek(self) -> None:
        if not self._peeking:
            return
        self._peeking = False
        self._peek_overlay.hide()

    # --- Editorial Content-Fit Auto-Sizing ---

    def adjust_size_to_content(self) -> None:
        if self._user_resized:
            return

        display = self._translation_text or getattr(self, "_placeholder_text", "…")
        muted = not bool(self._translation_text)
        m = self._main_layout.contentsMargins()
        h_pad = m.left() + m.right()
        v_pad = m.top() + m.bottom()

        doc = QTextDocument()
        doc.setDocumentMargin(0)
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        txt_color = self._text_color(muted)
        math_cb = (
            register_svg_math_renderer(doc, color=txt_color, font_size=self._config.font_size)
            if (not muted and getattr(self._config, "render_markdown", True))
            else None
        )
        doc.setHtml(
            build_editorial_html(
                display,
                font_family=self._font_stack,
                font_size=self._config.font_size,
                color=txt_color,
                muted=muted,
                line_height=self._config.line_height,
                letter_spacing=self._config.letter_spacing,
                paragraph_spacing=self._config.paragraph_spacing,
                use_pangu=self._config.pangu_spacing,
                citation_mode=getattr(self._config, "citation_mode", "hide"),
                render_markdown=getattr(self._config, "render_markdown", True),
                is_dark=(preset["is_dark"] == "1"),
                math_renderer=math_cb,
            )
        )

        max_read_w = max(360, min(860, int(getattr(self._config, "max_card_width", self.MAX_READ_W))))
        ideal_w = int(doc.idealWidth()) + h_pad + 10
        snip_w = self._last_snip_rect.width() if self._last_snip_rect is not None else 0

        # Optimal measure: tight for words, customizable max width for paragraphs
        if ideal_w <= max_read_w:
            if snip_w > 0 and len(display) > 22:
                read_w = max(ideal_w, min(snip_w + 16, max_read_w))
                read_w = min(read_w, ideal_w + 90)
            else:
                read_w = ideal_w
        else:
            if len(display) < 120:
                read_w = min(460, max_read_w)
            else:
                read_w = max_read_w

        read_w = max(self.MIN_CARD_W, min(read_w, max_read_w))

        doc.setTextWidth(max(80, read_w - h_pad - 6))
        content_h = int(doc.size().height()) + 6
        view_h = max(28, min(content_h, self.MAX_VIEW_H))

        card_h = view_h + v_pad
        if self._side_mode is not None:
            card_h = max(card_h, 210)
            if self._side_mode == "image" and self._img_label.pixmap() is not None:
                card_h = max(card_h, min(self.MAX_VIEW_H, self._img_label.pixmap().height() + 62))

        card_w = read_w + (self.SIDE_PANE_W if self._side_mode is not None else 0)
        self.resize(card_w + SHADOW_MARGIN * 2, card_h + SHADOW_MARGIN * 2)
        self._position_overlays()
        self._clamp_to_screen()

    def _position_overlays(self) -> None:
        cw = self.card.width()
        ch = self.card.height()
        if cw <= 0:
            return
        pw = self._hover_pill.sizeHint().width()
        ph = self._hover_pill.sizeHint().height()
        self._hover_pill.resize(pw, ph)
        self._hover_pill.move(max(6, cw - pw - 8), 6)

        bw = min(max(80, cw - 16), self._bottom_pill.sizeHint().width())
        bh = self._bottom_pill.sizeHint().height()
        self._bottom_pill.resize(bw, bh)
        self._bottom_pill.move(8, max(6, ch - bh - 6))

        tw = self._toast.sizeHint().width()
        th = self._toast.sizeHint().height()
        self._toast.resize(tw, th)
        self._toast.move(max(8, cw - tw - 10), max(8, ch - th - 10))
        if self._peeking:
            self._peek_overlay.setGeometry(self.card.rect())

    def _clamp_to_screen(self) -> None:
        screen = QGuiApplication.screenAt(self.frameGeometry().center()) or QGuiApplication.primaryScreen()
        if not screen:
            return
        avail = screen.availableGeometry()
        min_x = avail.left() - SHADOW_MARGIN + 6
        max_x = avail.right() - self.width() + SHADOW_MARGIN - 6
        min_y = avail.top() - SHADOW_MARGIN + 6
        max_y = avail.bottom() - self.height() + SHADOW_MARGIN - 6
        x = min(max(self.x(), min_x), max(min_x, max_x))
        y = min(max(self.y(), min_y), max(min_y, max_y))
        if x != self.x() or y != self.y():
            self.move(x, y)

    def show_for_rect(self, snip_rect: Optional[QRect] = None) -> None:
        self._last_snip_rect = snip_rect
        self._user_resized = False
        self.adjust_size_to_content()

        if snip_rect is not None:
            screen = QGuiApplication.screenAt(snip_rect.center()) or QGuiApplication.primaryScreen()
            avail = screen.availableGeometry()
            if self._config.overlay_on_snip:
                x = snip_rect.left() - SHADOW_MARGIN
                y = snip_rect.top() - SHADOW_MARGIN
            else:
                x = snip_rect.left() - SHADOW_MARGIN
                y = snip_rect.bottom() + 8 - SHADOW_MARGIN
                if y + self.height() - SHADOW_MARGIN > avail.bottom() - 8:
                    y = snip_rect.top() - self.height() + SHADOW_MARGIN - 8
            self.move(x, y)
            self._clamp_to_screen()

        self.show()
        self.raise_()
        self.activateWindow()

    # --- Floating Gestures & Context Menu ---

    def _hit_resize_edge(self, local_card_pos: QPoint) -> Optional[str]:
        cw, ch = self.card.width(), self.card.height()
        near_r = cw - self.EDGE_GRIP <= local_card_pos.x() <= cw + 4
        near_b = ch - self.EDGE_GRIP <= local_card_pos.y() <= ch + 4
        if near_r and near_b:
            return "rb"
        if near_r:
            return "r"
        if near_b:
            return "b"
        return None

    def _update_cursor_for_pos(self, pos: QPoint) -> None:
        edge = self._hit_resize_edge(self.card.mapFrom(self, pos))
        if edge == "rb":
            self.setCursor(Qt.CursorShape.SizeFDiagCursor)
        elif edge == "r":
            self.setCursor(Qt.CursorShape.SizeHorCursor)
        elif edge == "b":
            self.setCursor(Qt.CursorShape.SizeVerCursor)
        else:
            self.setCursor(Qt.CursorShape.ArrowCursor)

    def enterEvent(self, event) -> None:
        self._position_overlays()
        self._hover_pill.show()
        self._hover_pill.raise_()
        self._bottom_pill.show()
        self._bottom_pill.raise_()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        if not self.rect().contains(self.mapFromGlobal(self.cursor().pos())):
            self._hover_pill.hide()
            self._bottom_pill.hide()
            self.setCursor(Qt.CursorShape.ArrowCursor)
        super().leaveEvent(event)

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        self._position_overlays()

    def eventFilter(self, obj, event) -> bool:
        if obj is getattr(self, "_src_edit", None) and event.type() == QEvent.Type.KeyPress:
            if event.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and (
                event.modifiers() & Qt.KeyboardModifier.ControlModifier
            ):
                self._trigger_retranslate()
                return True
        if obj is self._main_view.viewport():
            et = event.type()
            if et == QEvent.Type.MouseButtonPress:
                self._handle_press(event)
                return True
            if et == QEvent.Type.MouseMove:
                self._handle_move(event)
                return True
            if et == QEvent.Type.MouseButtonRelease:
                self._handle_release(event)
                return True
            if et == QEvent.Type.MouseButtonDblClick:
                if event.button() == Qt.MouseButton.LeftButton:
                    self._copy_translation()
                    return True
            if et == QEvent.Type.Wheel:
                if self._handle_wheel(event):
                    return True
        return super().eventFilter(obj, event)

    def mousePressEvent(self, event) -> None:
        self._handle_press(event)

    def mouseMoveEvent(self, event) -> None:
        self._handle_move(event)

    def mouseReleaseEvent(self, event) -> None:
        self._handle_release(event)

    def mouseDoubleClickEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._copy_translation()

    def wheelEvent(self, event) -> None:
        if not self._handle_wheel(event):
            super().wheelEvent(event)

    def _handle_press(self, event) -> None:
        self.setFocus()
        btn = event.button()
        if btn == Qt.MouseButton.MiddleButton:
            self._close_self()
            return

        gpos = event.globalPosition().toPoint()
        self._drag_start_global = gpos
        self._drag_win_origin = self.frameGeometry().topLeft()
        self._drag_moved = False

        if btn == Qt.MouseButton.LeftButton:
            edge = self._hit_resize_edge(self.card.mapFromGlobal(gpos))
            if edge:
                self._resize_edge = edge
                self._resize_start_geom = self.geometry()
                self._user_resized = True
                return
        self._resize_edge = None

    def _handle_move(self, event) -> None:
        gpos = event.globalPosition().toPoint()
        if self._resize_edge and self._drag_start_global and self._resize_start_geom:
            delta = gpos - self._drag_start_global
            g = QRect(self._resize_start_geom)
            if "r" in self._resize_edge:
                g.setWidth(max(self.MIN_CARD_W + SHADOW_MARGIN * 2, g.width() + delta.x()))
            if "b" in self._resize_edge:
                g.setHeight(max(72 + SHADOW_MARGIN * 2, g.height() + delta.y()))
            self.setGeometry(g)
            self._drag_moved = True
            return

        if self._drag_start_global and (
            event.buttons() & (Qt.MouseButton.LeftButton | Qt.MouseButton.RightButton)
        ):
            delta = gpos - self._drag_start_global
            if delta.manhattanLength() > 4:
                self._drag_moved = True
            if self._drag_moved and self._drag_win_origin is not None:
                self.move(self._drag_win_origin + delta)
                return

        self._update_cursor_for_pos(self.mapFromGlobal(gpos))

    def _handle_release(self, event) -> None:
        was_right = event.button() == Qt.MouseButton.RightButton
        moved = self._drag_moved
        self._drag_start_global = None
        self._drag_win_origin = None
        self._resize_edge = None
        self._resize_start_geom = None
        self._drag_moved = False

        if was_right and not moved:
            self._open_context_menu(event.globalPosition().toPoint())

    def _handle_wheel(self, event) -> bool:
        mods = event.modifiers()
        delta = event.angleDelta().y()
        if delta == 0:
            return False
        step = 1 if delta > 0 else -1

        if mods & Qt.KeyboardModifier.ControlModifier:
            new_size = max(12, min(24, self._config.font_size + step))
            if new_size != self._config.font_size:
                self._config.font_size = new_size
                self._config.save()
                self._user_resized = False
                self.settings_changed.emit()
                self.show_toast(self._t("toast_font_size", px=new_size))
            return True

        if mods & Qt.KeyboardModifier.AltModifier:
            new_op = round(max(0.45, min(1.0, self._config.opacity + step * 0.05)), 2)
            if new_op != self._config.opacity:
                self._config.opacity = new_op
                self._config.save()
                self.settings_changed.emit()
                self.show_toast(self._t("toast_opacity", pct=int(new_op * 100)))
            return True

        return False

    def _open_context_menu(self, global_pos: QPoint) -> None:
        qss = _menu_qss(self._config.theme, self._font_family)
        menu = QMenu(self)
        menu.setStyleSheet(qss)

        info_act = QAction(self._status_summary, menu)
        info_act.setEnabled(False)
        menu.addAction(info_act)
        menu.addSeparator()

        act_copy = QAction(self._t("ctx_copy"), menu)
        act_copy.triggered.connect(self._copy_translation)
        menu.addAction(act_copy)

        if self._source_text:
            act_copy_src = QAction(self._t("ctx_copy_src"), menu)
            act_copy_src.triggered.connect(self._copy_source)
            menu.addAction(act_copy_src)

        if extract_latex_formulas(self._translation_text):
            act_copy_tex = QAction(self._t("ctx_copy_latex"), menu)
            act_copy_tex.triggered.connect(self._copy_latex)
            menu.addAction(act_copy_tex)

        act_cmp = QAction(self._t("ctx_cmp_close") if self._side_mode else self._t("ctx_cmp_open"), menu)
        act_cmp.triggered.connect(self.toggle_compare_drawer)
        menu.addAction(act_cmp)

        if self._last_pil_image is not None:
            act_img_tr = QAction(self._t("ctx_img_trans"), menu)
            act_img_tr.triggered.connect(lambda: self.image_translate_requested.emit(self))
            menu.addAction(act_img_tr)

            act_vlm_f = QAction(self._t("ctx_vlm_formula"), menu)
            act_vlm_f.triggered.connect(lambda: self.retranslate_image_requested.emit(self))
            menu.addAction(act_vlm_f)

            act_vlm_tex = QAction(self._t("ctx_vlm_latex"), menu)
            act_vlm_tex.triggered.connect(lambda: self.extract_latex_requested.emit(self))
            menu.addAction(act_vlm_tex)

            act_stick = QAction(self._t("ctx_sticker"), menu)
            act_stick.triggered.connect(self.spawn_image_sticker)
            menu.addAction(act_stick)

        menu.addSeparator()

        # Academic citation handling submenu
        c_menu = menu.addMenu(self._t("ctx_citations"))
        c_menu.setStyleSheet(qss)
        self._populate_citations_menu(c_menu)

        act_md = QAction(self._t("ctx_render_md"), menu)
        act_md.setCheckable(True)
        act_md.setChecked(bool(getattr(self._config, "render_markdown", True)))
        act_md.triggered.connect(lambda c: self._toggle_cfg("render_markdown", c, "Markdown ON" if c else "Plain Text"))
        menu.addAction(act_md)

        # Switch model (raw model IDs, preserves compare tabs on card!)
        m_menu = menu.addMenu(self._t("ctx_models"))
        m_menu.setStyleSheet(qss)
        self._populate_models_menu(m_menu)

        # Scenario / Style submenu (never auto-switches model!)
        s_menu = menu.addMenu(self._t("ctx_styles"))
        s_menu.setStyleSheet(qss)
        self._populate_styles_menu(s_menu)

        l_menu = menu.addMenu(self._t("ctx_langs"))
        l_menu.setStyleSheet(qss)
        l_group = QActionGroup(l_menu)
        l_group.setExclusive(True)
        for code, label in TARGET_LANGUAGES:
            act = QAction(label, l_menu)
            act.setCheckable(True)
            act.setChecked(code == self._config.target_lang)
            act.triggered.connect(lambda checked, c=code: self._select_lang(c))
            l_group.addAction(act)
            l_menu.addAction(act)

        opt_menu = menu.addMenu(self._t("ctx_mode_theme"))
        opt_menu.setStyleSheet(qss)

        act_cpu = QAction(self._t("ctx_cpu"), opt_menu)
        act_cpu.setCheckable(True)
        act_cpu.setChecked(self._config.cpu_only)
        act_cpu.triggered.connect(lambda c: self._toggle_cfg("cpu_only", c, "CPU" if c else "GPU"))
        opt_menu.addAction(act_cpu)

        act_vlm = QAction(self._t("ctx_vlm"), opt_menu)
        act_vlm.setCheckable(True)
        act_vlm.setChecked(self._config.vlm_mode)
        act_vlm.triggered.connect(lambda c: self._toggle_cfg("vlm_mode", c, "VLM ON" if c else "OCR+LLM"))
        opt_menu.addAction(act_vlm)

        act_overlay = QAction(self._t("ctx_overlay"), opt_menu)
        act_overlay.setCheckable(True)
        act_overlay.setChecked(self._config.overlay_on_snip)
        act_overlay.triggered.connect(lambda c: self._toggle_cfg("overlay_on_snip", c, "Overlay" if c else "Dock"))
        opt_menu.addAction(act_overlay)

        act_pin = QAction(self._t("ctx_pin"), opt_menu)
        act_pin.setCheckable(True)
        act_pin.setChecked(self._pinned)
        act_pin.triggered.connect(self._toggle_pin)
        opt_menu.addAction(act_pin)

        opt_menu.addSeparator()

        lang_col = "zh" if resolve_ui_language(self._config.ui_language) == "zh" else "en"
        for tkey, tmeta in THEME_PRESETS.items():
            act_th = QAction(tmeta[lang_col], opt_menu)
            act_th.setCheckable(True)
            act_th.setChecked(self._config.theme == tkey)
            act_th.triggered.connect(lambda _, k=tkey: self._set_theme(k))
            opt_menu.addAction(act_th)

        opt_menu.addSeparator()
        act_app = QAction(self._t("ctx_appearance"), opt_menu)
        act_app.triggered.connect(self.appearance_requested.emit)
        opt_menu.addAction(act_app)

        menu.addSeparator()

        act_app_top = QAction(self._t("ctx_appearance"), menu)
        act_app_top.triggered.connect(self.appearance_requested.emit)
        menu.addAction(act_app_top)

        act_free = QAction(self._t("menu_free_vram"), menu)
        act_free.triggered.connect(lambda: self.unload_vram_requested.emit(self))
        menu.addAction(act_free)

        act_bench = QAction(self._t("menu_benchmark"), menu)
        act_bench.triggered.connect(self.benchmark_requested.emit)
        menu.addAction(act_bench)

        act_hist = QAction(self._t("ctx_history"), menu)
        act_hist.triggered.connect(self.history_requested.emit)
        menu.addAction(act_hist)

        act_cfg_open = QAction(self._t("ctx_edit_cfg"), menu)
        act_cfg_open.triggered.connect(self.open_config_requested.emit)
        menu.addAction(act_cfg_open)

        act_close = QAction(self._t("ctx_close"), menu)
        act_close.triggered.connect(self._close_self)
        menu.addAction(act_close)

        act_close_all = QAction(self._t("ctx_close_all"), menu)
        act_close_all.triggered.connect(self.close_all_requested.emit)
        menu.addAction(act_close_all)

        menu.exec(global_pos)

    def _populate_models_menu(self, m_menu: QMenu) -> None:
        m_group = QActionGroup(m_menu)
        m_group.setExclusive(True)
        installed_set = set(self._installed_models)
        added = set()
        for preset in BUILTIN_PRESETS:
            if installed_set and preset.id not in installed_set:
                continue
            act = QAction(preset.id, m_menu)
            act.setCheckable(True)
            act.setChecked(preset.id == self._config.default_model)
            act.triggered.connect(lambda checked, mid=preset.id: self._select_model(mid))
            m_group.addAction(act)
            m_menu.addAction(act)
            added.add(preset.id)
        for mid in self._installed_models:
            if mid in added or "embed" in mid.lower():
                continue
            act = QAction(mid, m_menu)
            act.setCheckable(True)
            act.setChecked(mid == self._config.default_model)
            act.triggered.connect(lambda checked, m=mid: self._select_model(m))
            m_group.addAction(act)
            m_menu.addAction(act)

    def _populate_styles_menu(self, s_menu: QMenu) -> None:
        # Never auto-switch models: show gentle info line if current model is dedicated MT
        if infer_model_style(self._config.default_model) in ("hymt", "translategemma"):
            note = QAction(self._t("style_dedicated_hint"), s_menu)
            note.setEnabled(False)
            s_menu.addAction(note)
            s_menu.addSeparator()

        s_group = QActionGroup(s_menu)
        s_group.setExclusive(True)
        lang = resolve_ui_language(self._config.ui_language)
        for key, label in list_all_styles(self._config.custom_styles, lang):
            act = QAction(label, s_menu)
            act.setCheckable(True)
            act.setChecked(key == self._config.translation_style)
            act.triggered.connect(lambda checked, k=key: self._select_style(k))
            s_group.addAction(act)
            s_menu.addAction(act)

    def _populate_citations_menu(self, c_menu: QMenu) -> None:
        c_group = QActionGroup(c_menu)
        c_group.setExclusive(True)
        cur = getattr(self._config, "citation_mode", "hide")
        for key, i18n_key in (("hide", "cite_hide"), ("dim", "cite_dim"), ("keep", "cite_keep")):
            act = QAction(self._t(i18n_key), c_menu)
            act.setCheckable(True)
            act.setChecked(cur == key)
            act.triggered.connect(lambda checked, k=key: self._select_citation_mode(k))
            c_group.addAction(act)
            c_menu.addAction(act)

    def _open_citation_picker(self) -> None:
        menu = QMenu(self)
        menu.setStyleSheet(_menu_qss(self._config.theme, self._font_family))
        self._populate_citations_menu(menu)
        menu.exec(self._btn_cite_pill.mapToGlobal(QPoint(0, self._btn_cite_pill.height() + 4)))

    def _select_citation_mode(self, mode: str) -> None:
        prev_hide = getattr(self._config, "citation_mode", "hide") == "hide"
        next_hide = mode == "hide"
        self._config.citation_mode = mode
        self._config.save()
        self.settings_changed.emit()
        self._refresh_bottom_pill()
        if prev_hide != next_hide and find_citations(self._source_text):
            self._model_outputs.clear()
            self._trigger_retranslate()
        else:
            self._render_main_text()
            self.adjust_size_to_content()

    def _open_model_picker(self) -> None:
        menu = QMenu(self)
        menu.setStyleSheet(_menu_qss(self._config.theme, self._font_family))
        self._populate_models_menu(menu)
        menu.exec(self._btn_model_pill.mapToGlobal(QPoint(0, self._btn_model_pill.height() + 4)))

    def _open_style_picker(self) -> None:
        menu = QMenu(self)
        menu.setStyleSheet(_menu_qss(self._config.theme, self._font_family))
        self._populate_styles_menu(menu)
        menu.exec(self._btn_style_pill.mapToGlobal(QPoint(0, self._btn_style_pill.height() + 4)))

    def _select_style(self, style_key: str) -> None:
        self._config.translation_style = style_key
        self._config.save()
        self.settings_changed.emit()
        self._refresh_bottom_pill()
        self._trigger_retranslate()
    def _select_model(self, model_id: str) -> None:
        self._config.default_model = model_id
        self._config.save()
        self._active_model_id = model_id
        self.settings_changed.emit()
        self._refresh_bottom_pill()
        if model_id in self._model_outputs:
            self._switch_cached_model_view(model_id)
        else:
            self._trigger_retranslate()

    def _select_lang(self, lang_code: str) -> None:
        self._config.target_lang = lang_code
        self._config.save()
        self.settings_changed.emit()
        self._trigger_retranslate()

    def _toggle_cfg(self, field_name: str, val: bool, toast_msg: str) -> None:
        setattr(self._config, field_name, val)
        self._config.save()
        self.settings_changed.emit()
        self.show_toast(toast_msg)

    def _set_theme(self, theme: str) -> None:
        self._config.theme = theme
        self._config.save()
        self.settings_changed.emit()

    def _toggle_pin(self, pinned: bool) -> None:
        self.set_pinned(pinned)
        self.pin_changed.emit(self, pinned)
        self.show_toast(self._t("toast_pinned") if pinned else self._t("toast_unpinned"))

    def _trigger_retranslate(self) -> None:
        txt = self._src_edit.toPlainText().strip() or self._source_text.strip()
        if txt and not txt.startswith(("[看图直译", "[Direct Vision")):
            self.retranslate_requested.emit(self, txt)
        elif self._last_pil_image is not None:
            self.retranslate_image_requested.emit(self)

    def _copy_translation(self) -> None:
        txt = self._translation_text.strip()
        if txt:
            QGuiApplication.clipboard().setText(txt)
            self.show_toast(self._t("toast_copied"))

    def _copy_source(self) -> None:
        txt = (self._src_edit.toPlainText() or self._source_text).strip()
        if txt:
            QGuiApplication.clipboard().setText(txt)
            self.show_toast(self._t("toast_copied_src"))

    def _copy_latex(self) -> None:
        formulas = extract_latex_formulas(self._translation_text)
        if formulas:
            QGuiApplication.clipboard().setText("\n".join(formulas))
            self.show_toast(self._t("toast_copied_latex"))

    def _close_self(self) -> None:
        self._stop_peek()
        self.hide()
        self.closed_by_user.emit(self)

    def changeEvent(self, event) -> None:
        if event.type() == QEvent.Type.ActivationChange:
            if not self.isActiveWindow() and not self._pinned and self.isVisible():
                active = QGuiApplication.focusWindow()
                if active is None or active.transientParent() is not self.windowHandle():
                    self.hide()
        super().changeEvent(event)

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat():
            self._start_peek()
            return
        if event.key() == Qt.Key.Key_Escape:
            self._close_self()
        elif event.key() == Qt.Key.Key_C and (event.modifiers() & Qt.KeyboardModifier.ControlModifier):
            self._copy_translation()

    def keyReleaseEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Space and not event.isAutoRepeat():
            self._stop_peek()
            return
        super().keyReleaseEvent(event)
