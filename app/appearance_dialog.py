"""Live Appearance & Typography customization studio."""
from __future__ import annotations

from typing import List

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QFontDatabase
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QSlider,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig, THEME_PRESETS
from .i18n import resolve_ui_language
from .popup_window import build_editorial_html, build_font_stack, register_svg_math_renderer


_RECOMMENDED_CJK = [
    "HarmonyOS Sans SC",
    "Noto Sans CJK SC",
    "Noto Sans SC",
    "Source Han Sans SC",
    "思源黑体 CN",
    "PingFang SC",
    "LXGW WenKai",
    "霞鹜文楷",
    "Microsoft YaHei UI",
    "Microsoft YaHei",
    "DengXian",
    "SimSun",
]

_RECOMMENDED_LATIN = [
    "Inter",
    "Segoe UI",
    "SF Pro Text",
    "Roboto",
    "Helvetica Neue",
    "Arial",
    "Georgia",
    "Cambria",
    "Cascadia Mono",
    "Consolas",
]

_SAMPLE_ZH = (
    "本文提出 **PureAttention** 架构，显著降低了长序列计算成本。\n"
    "$$L_{\\mathrm{BCE}} = \\frac{1}{N} \\sum_{i=1}^{N} y_i \\log(p_i) \\tag{1}$$\n"
    "可实时定制字体、行距、字距、段距与公式渲染效果。"
)
_SAMPLE_EN = (
    "We introduce **PureAttention**, reducing long-sequence complexity.\n"
    "$$L_{\\mathrm{BCE}} = \\frac{1}{N} \\sum_{i=1}^{N} y_i \\log(p_i) \\tag{1}$$\n"
    "Customize fonts, spacing, theme, and offline math rendering live."
)


class AppearanceDialog(QWidget):
    """Live typography & theme customizer synced immediately to all floating windows."""

    settings_changed = Signal()

    def __init__(self, config: AppConfig) -> None:
        super().__init__(None)
        self._config = config
        self._loading = False
        self.setWindowTitle("SciLocalTranslate · 外观与排版自定义")
        self.setWindowFlags(Qt.WindowType.Window | Qt.WindowType.WindowStaysOnTopHint)
        self.resize(560, 620)
        self._build_ui()
        self.load_from_config()

    def _is_zh(self) -> bool:
        return resolve_ui_language(self._config.ui_language) == "zh"

    def _t(self, zh: str, en: str) -> str:
        return zh if self._is_zh() else en

    def _build_ui(self) -> None:
        root = QVBoxLayout(self)
        root.setContentsMargins(18, 16, 18, 16)
        root.setSpacing(12)

        self._title_lbl = QLabel()
        self._title_lbl.setStyleSheet("font-size: 16px; font-weight: 600;")
        root.addWidget(self._title_lbl)

        # Live preview card
        self._preview_frame = QFrame()
        self._preview_frame.setObjectName("PreviewCard")
        pv_lay = QVBoxLayout(self._preview_frame)
        pv_lay.setContentsMargins(18, 14, 18, 14)
        self._preview = QTextBrowser()
        self._preview.setFrameShape(QFrame.Shape.NoFrame)
        self._preview.setMinimumHeight(138)
        self._preview.setMaximumHeight(168)
        pv_lay.addWidget(self._preview)
        root.addWidget(self._preview_frame)

        # Theme pills row
        theme_row = QHBoxLayout()
        theme_row.setSpacing(6)
        self._theme_lbl = QLabel()
        theme_row.addWidget(self._theme_lbl)
        self._theme_btns: dict[str, QPushButton] = {}
        for key in THEME_PRESETS.keys():
            btn = QPushButton()
            btn.setCheckable(True)
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.clicked.connect(lambda _, k=key: self._set_theme(k))
            self._theme_btns[key] = btn
            theme_row.addWidget(btn)
        theme_row.addStretch(1)
        root.addLayout(theme_row)

        # Controls grid
        grid = QGridLayout()
        grid.setHorizontalSpacing(12)
        grid.setVerticalSpacing(10)

        self._lbl_cjk_font = QLabel()
        self._cmb_cjk = QComboBox()
        self._cmb_cjk.setEditable(True)
        self._cmb_cjk.currentIndexChanged.connect(self._on_any_changed)
        self._cmb_cjk.lineEdit().editingFinished.connect(self._on_any_changed)
        grid.addWidget(self._lbl_cjk_font, 0, 0)
        grid.addWidget(self._cmb_cjk, 0, 1, 1, 2)

        self._lbl_latin_font = QLabel()
        self._cmb_latin = QComboBox()
        self._cmb_latin.setEditable(True)
        self._cmb_latin.currentIndexChanged.connect(self._on_any_changed)
        self._cmb_latin.lineEdit().editingFinished.connect(self._on_any_changed)
        grid.addWidget(self._lbl_latin_font, 1, 0)
        grid.addWidget(self._cmb_latin, 1, 1, 1, 2)

        self._lbl_size = QLabel()
        self._sl_size = self._make_slider(11, 24)
        self._val_size = QLabel()
        self._val_size.setMinimumWidth(56)
        grid.addWidget(self._lbl_size, 2, 0)
        grid.addWidget(self._sl_size, 2, 1)
        grid.addWidget(self._val_size, 2, 2)

        self._lbl_lh = QLabel()
        self._sl_lh = self._make_slider(130, 240)
        self._val_lh = QLabel()
        grid.addWidget(self._lbl_lh, 3, 0)
        grid.addWidget(self._sl_lh, 3, 1)
        grid.addWidget(self._val_lh, 3, 2)

        self._lbl_ls = QLabel()
        self._sl_ls = self._make_slider(0, 30)  # 0.0 -> 3.0 px
        self._val_ls = QLabel()
        grid.addWidget(self._lbl_ls, 4, 0)
        grid.addWidget(self._sl_ls, 4, 1)
        grid.addWidget(self._val_ls, 4, 2)

        self._lbl_pgap = QLabel()
        self._sl_pgap = self._make_slider(0, 28)
        self._val_pgap = QLabel()
        grid.addWidget(self._lbl_pgap, 5, 0)
        grid.addWidget(self._sl_pgap, 5, 1)
        grid.addWidget(self._val_pgap, 5, 2)

        self._lbl_maxw = QLabel()
        self._sl_maxw = self._make_slider(360, 860)
        self._val_maxw = QLabel()
        grid.addWidget(self._lbl_maxw, 6, 0)
        grid.addWidget(self._sl_maxw, 6, 1)
        grid.addWidget(self._val_maxw, 6, 2)

        self._lbl_op = QLabel()
        self._sl_op = self._make_slider(45, 100)
        self._val_op = QLabel()
        grid.addWidget(self._lbl_op, 7, 0)
        grid.addWidget(self._sl_op, 7, 1)
        grid.addWidget(self._val_op, 7, 2)

        root.addLayout(grid)

        self._chk_pangu = QCheckBox()
        self._chk_pangu.stateChanged.connect(self._on_any_changed)
        root.addWidget(self._chk_pangu)

        self._chk_md = QCheckBox()
        self._chk_md.stateChanged.connect(self._on_any_changed)
        root.addWidget(self._chk_md)

        # Footer buttons
        btn_row = QHBoxLayout()
        self._btn_reset = QPushButton()
        self._btn_reset.clicked.connect(self._reset_defaults)
        self._btn_close = QPushButton()
        self._btn_close.clicked.connect(self.hide)
        btn_row.addWidget(self._btn_reset)
        btn_row.addStretch(1)
        btn_row.addWidget(self._btn_close)
        root.addLayout(btn_row)

        self._populate_fonts()
        self.retranslate_ui()

    def _make_slider(self, lo: int, hi: int) -> QSlider:
        sl = QSlider(Qt.Orientation.Horizontal)
        sl.setRange(lo, hi)
        sl.valueChanged.connect(self._on_any_changed)
        return sl

    def _populate_fonts(self) -> None:
        all_fams = sorted(QFontDatabase.families())
        fam_set = set(all_fams)

        self._cmb_cjk.blockSignals(True)
        self._cmb_cjk.clear()
        self._cmb_cjk.addItem(self._t("自动智能选择（推荐）", "Auto (Smart Fallback)"), "auto")
        added_cjk = set()
        for f in _RECOMMENDED_CJK:
            if f in fam_set and f not in added_cjk:
                self._cmb_cjk.addItem(f"★ {f}", f)
                added_cjk.add(f)
        for f in all_fams:
            if f not in added_cjk:
                self._cmb_cjk.addItem(f, f)
        self._cmb_cjk.blockSignals(False)

        self._cmb_latin.blockSignals(True)
        self._cmb_latin.clear()
        self._cmb_latin.addItem(self._t("跟随中文字体", "Same as CJK Font"), "auto")
        added_lat = set()
        for f in _RECOMMENDED_LATIN:
            if f in fam_set and f not in added_lat:
                self._cmb_latin.addItem(f"★ {f}", f)
                added_lat.add(f)
        for f in all_fams:
            if f not in added_lat:
                self._cmb_latin.addItem(f, f)
        self._cmb_latin.blockSignals(False)

    def _select_combo_font(self, combo: QComboBox, value: str) -> None:
        val = (value or "auto").strip()
        for i in range(combo.count()):
            if combo.itemData(i) == val:
                combo.setCurrentIndex(i)
                return
        combo.setEditText(val)

    def _read_combo_font(self, combo: QComboBox) -> str:
        idx = combo.currentIndex()
        txt = combo.currentText().strip()
        if idx >= 0 and txt == combo.itemText(idx):
            data = combo.itemData(idx)
            if isinstance(data, str):
                return data
        cleaned = txt.lstrip("★ ").strip()
        return cleaned or "auto"

    def retranslate_ui(self) -> None:
        self.setWindowTitle(self._t("SciLocalTranslate · 外观与排版自定义", "SciLocalTranslate · Appearance & Typography"))
        self._title_lbl.setText(self._t("外观与排版自定义（实时同步到所有浮窗）", "Appearance & Typography (Live Sync)"))
        self._theme_lbl.setText(self._t("主题：", "Theme:"))
        lang_key = "zh" if self._is_zh() else "en"
        for k, btn in self._theme_btns.items():
            btn.setText(THEME_PRESETS[k][lang_key])
        self._lbl_cjk_font.setText(self._t("中文字体", "CJK Font"))
        self._lbl_latin_font.setText(self._t("英文/数字字体", "Latin / Digit Font"))
        self._lbl_size.setText(self._t("字号大小", "Font Size"))
        self._lbl_lh.setText(self._t("行间距", "Line Height"))
        self._lbl_ls.setText(self._t("字间距", "Letter Spacing"))
        self._lbl_pgap.setText(self._t("段落间距", "Paragraph Gap"))
        self._lbl_maxw.setText(self._t("卡片最大宽", "Max Card Width"))
        self._lbl_op.setText(self._t("不透明度", "Opacity"))
        self._chk_pangu.setText(self._t("中英混排自动微间距（盘古之白）", "Auto CJK-Latin Micro-Spacing (Pangu)"))
        self._chk_md.setText(self._t("渲染 Markdown 与离线 LaTeX 数学公式", "Render Markdown & Offline LaTeX Math"))
        self._btn_reset.setText(self._t("恢复默认排版", "Reset Defaults"))
        self._btn_close.setText(self._t("完成", "Done"))
        self._refresh_preview()

    def load_from_config(self) -> None:
        self._loading = True
        try:
            self._select_combo_font(self._cmb_cjk, self._config.font_family)
            self._select_combo_font(self._cmb_latin, self._config.latin_font_family)
            self._sl_size.setValue(max(11, min(24, int(self._config.font_size))))
            self._sl_lh.setValue(max(130, min(240, int(round(self._config.line_height * 100)))))
            self._sl_ls.setValue(max(0, min(30, int(round(self._config.letter_spacing * 10)))))
            self._sl_pgap.setValue(max(0, min(28, int(self._config.paragraph_spacing))))
            self._sl_maxw.setValue(max(360, min(860, int(self._config.max_card_width))))
            self._sl_op.setValue(max(45, min(100, int(round(self._config.opacity * 100)))))
            self._chk_pangu.setChecked(bool(self._config.pangu_spacing))
            self._chk_md.setChecked(bool(getattr(self._config, "render_markdown", True)))
            for k, btn in self._theme_btns.items():
                btn.setChecked(k == self._config.theme)
            self._update_value_labels()
            self._refresh_preview()
        finally:
            self._loading = False

    def _set_theme(self, key: str) -> None:
        self._config.theme = key
        for k, btn in self._theme_btns.items():
            btn.setChecked(k == key)
        self._config.save()
        self._refresh_preview()
        self.settings_changed.emit()

    def _update_value_labels(self) -> None:
        self._val_size.setText(f"{self._sl_size.value()} px")
        self._val_lh.setText(f"{self._sl_lh.value() / 100:.2f}×")
        self._val_ls.setText(f"{self._sl_ls.value() / 10:.1f} px")
        self._val_pgap.setText(f"{self._sl_pgap.value()} px")
        self._val_maxw.setText(f"{self._sl_maxw.value()} px")
        self._val_op.setText(f"{self._sl_op.value()}%")

    def _on_any_changed(self) -> None:
        if self._loading:
            return
        self._config.font_family = self._read_combo_font(self._cmb_cjk)
        self._config.latin_font_family = self._read_combo_font(self._cmb_latin)
        self._config.font_size = self._sl_size.value()
        self._config.line_height = round(self._sl_lh.value() / 100.0, 2)
        self._config.letter_spacing = round(self._sl_ls.value() / 10.0, 1)
        self._config.paragraph_spacing = self._sl_pgap.value()
        self._config.max_card_width = self._sl_maxw.value()
        self._config.opacity = round(self._sl_op.value() / 100.0, 2)
        self._config.pangu_spacing = self._chk_pangu.isChecked()
        self._config.render_markdown = self._chk_md.isChecked()
        self._config.save()
        self._update_value_labels()
        self._refresh_preview()
        self.settings_changed.emit()

    def _reset_defaults(self) -> None:
        self._config.theme = "light"
        self._config.font_family = "auto"
        self._config.latin_font_family = "auto"
        self._config.font_size = 14
        self._config.line_height = 1.74
        self._config.letter_spacing = 0.2
        self._config.paragraph_spacing = 11
        self._config.max_card_width = 560
        self._config.pangu_spacing = True
        self._config.render_markdown = True
        self._config.opacity = 0.96
        self._config.save()
        self.load_from_config()
        self.settings_changed.emit()

    def _refresh_preview(self) -> None:
        preset = THEME_PRESETS.get(self._config.theme, THEME_PRESETS["light"])
        self._preview_frame.setStyleSheet(
            f"QFrame#PreviewCard {{ background-color: {preset['hex_bg']}; "
            f"border: 1px solid {preset['border']}; border-radius: 10px; }}"
        )
        self._preview.setStyleSheet("background: transparent; border: none;")
        stack = build_font_stack(self._config.font_family, self._config.latin_font_family)
        sample = _SAMPLE_ZH if self._is_zh() else _SAMPLE_EN
        math_cb = register_svg_math_renderer(
            self._preview.document(),
            color=preset["text"],
            font_size=self._config.font_size,
        )
        html_doc = build_editorial_html(
            sample,
            font_family=stack,
            font_size=self._config.font_size,
            color=preset["text"],
            muted=False,
            line_height=self._config.line_height,
            letter_spacing=self._config.letter_spacing,
            paragraph_spacing=self._config.paragraph_spacing,
            use_pangu=self._config.pangu_spacing,
            citation_mode=getattr(self._config, "citation_mode", "hide"),
            render_markdown=getattr(self._config, "render_markdown", True),
            is_dark=(preset["is_dark"] == "1"),
            math_renderer=math_cb,
        )
        self._preview.setHtml(html_doc)

    def open_centered(self) -> None:
        self.load_from_config()
        self.retranslate_ui()
        self.show()
        self.raise_()
        self.activateWindow()
