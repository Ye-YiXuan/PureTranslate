from __future__ import annotations

from typing import List, Optional

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QColor, QGuiApplication, QPalette
from PySide6.QtWidgets import (
    QComboBox,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig, HISTORY_LIMIT_OPTIONS
from .history_store import HistoryEntry, HistoryStore
from .i18n import resolve_ui_language, tr
from .popup_window import pick_editorial_font


class HistoryDialog(QWidget):
    """Minimal PureRef-styled local translation history viewer."""

    reopen_entry_requested = Signal(object)  # HistoryEntry
    limit_changed = Signal(int)

    def __init__(self, config: AppConfig, store: HistoryStore) -> None:
        super().__init__(None)
        self._config = config
        self._store = store
        self._font = pick_editorial_font()
        self._drag_pos = None
        self._visible_entries: List[HistoryEntry] = []

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.resize(660, 480)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(16, 16, 16, 16)

        card = QFrame()
        card.setObjectName("HistCard")
        card.setStyleSheet(
            f"""
            QFrame#HistCard {{
                background: #fafaf8;
                border: 1px solid rgba(15, 23, 42, 26);
                border-radius: 12px;
                font-family: "{self._font}", "Microsoft YaHei UI", sans-serif;
                color: #1e293b;
            }}
            QLabel#Title {{ font-size: 14px; font-weight: 600; color: #0f172a; }}
            QLabel#Hint {{ font-size: 11.5px; color: #64748b; }}
            QLineEdit {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 20);
                border-radius: 7px;
                padding: 5px 10px;
                font-size: 12.5px;
                color: #0f172a;
            }}
            QComboBox {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 20);
                border-radius: 6px;
                padding: 4px 8px;
                font-size: 12px;
                color: #1e293b;
            }}
            QComboBox QAbstractItemView {{
                background-color: #ffffff;
                color: #1e293b;
                border: 1px solid rgba(15, 23, 42, 24);
                border-radius: 6px;
                padding: 3px;
                selection-background-color: #eef2f6;
                selection-color: #0f172a;
                outline: none;
            }}
            QComboBox QAbstractItemView::item {{
                color: #1e293b;
                padding: 5px 10px;
                min-height: 22px;
            }}
            QComboBox QAbstractItemView::item:selected {{
                background-color: #eef2f6;
                color: #0f172a;
            }}
            QListWidget {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 16);
                border-radius: 8px;
                padding: 4px;
                font-size: 12.5px;
                color: #1e293b;
                outline: none;
            }}
            QListWidget::item {{
                padding: 8px 10px;
                border-bottom: 1px solid rgba(15, 23, 42, 10);
                border-radius: 6px;
            }}
            QListWidget::item:selected {{
                background: #eef2f6;
                color: #0f172a;
            }}
            QPushButton {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 22);
                border-radius: 7px;
                padding: 5px 11px;
                font-size: 12px;
                color: #1e293b;
            }}
            QPushButton:hover {{ background: #f1f5f9; }}
            QPushButton#Primary {{
                background: #1e293b;
                color: #f8fafc;
                border-color: #1e293b;
                font-weight: 600;
            }}
            QPushButton#Primary:hover {{ background: #0f172a; }}
            """
        )
        sh = QGraphicsDropShadowEffect(card)
        sh.setBlurRadius(26)
        sh.setOffset(0, 6)
        sh.setColor(QColor(15, 23, 42, 55))
        card.setGraphicsEffect(sh)
        outer.addWidget(card)

        lay = QVBoxLayout(card)
        lay.setContentsMargins(18, 14, 18, 14)
        lay.setSpacing(10)

        head = QHBoxLayout()
        self._title_lbl = QLabel()
        self._title_lbl.setObjectName("Title")
        head.addWidget(self._title_lbl)
        head.addStretch(1)

        self._limit_lbl = QLabel()
        self._limit_lbl.setObjectName("Hint")
        head.addWidget(self._limit_lbl)

        self._limit_combo = QComboBox()
        for n in HISTORY_LIMIT_OPTIONS:
            self._limit_combo.addItem(str(n), n)
        # Ensure readable dark text on light popup regardless of Windows Dark Mode
        combo_view = self._limit_combo.view()
        if combo_view is not None:
            pal = combo_view.palette()
            pal.setColor(QPalette.ColorRole.Base, QColor("#ffffff"))
            pal.setColor(QPalette.ColorRole.Window, QColor("#ffffff"))
            pal.setColor(QPalette.ColorRole.Text, QColor("#1e293b"))
            pal.setColor(QPalette.ColorRole.WindowText, QColor("#1e293b"))
            pal.setColor(QPalette.ColorRole.Highlight, QColor("#eef2f6"))
            pal.setColor(QPalette.ColorRole.HighlightedText, QColor("#0f172a"))
            combo_view.setPalette(pal)
            combo_view.setStyleSheet(
                f'QAbstractItemView {{ background-color: #ffffff; color: #1e293b; '
                f'font-family: "{self._font}", "Microsoft YaHei UI", sans-serif; font-size: 12px; '
                f'border: 1px solid rgba(15, 23, 42, 24); padding: 3px; outline: none; }} '
                f'QAbstractItemView::item {{ color: #1e293b; padding: 4px 10px; min-height: 22px; }} '
                f'QAbstractItemView::item:selected {{ background-color: #eef2f6; color: #0f172a; }}'
            )
        self._limit_combo.currentIndexChanged.connect(self._on_limit_changed)
        head.addWidget(self._limit_combo)

        btn_close = QPushButton("×")
        btn_close.setFixedWidth(28)
        btn_close.clicked.connect(self.hide)
        head.addWidget(btn_close)
        lay.addLayout(head)

        self._search = QLineEdit()
        self._search.textChanged.connect(self.refresh_list)
        lay.addWidget(self._search)

        self._list = QListWidget()
        self._list.itemDoubleClicked.connect(self._on_reopen)
        lay.addWidget(self._list, 1)

        foot = QHBoxLayout()
        self._status = QLabel()
        self._status.setObjectName("Hint")
        foot.addWidget(self._status, 1)

        self._btn_copy_src = QPushButton()
        self._btn_copy_src.clicked.connect(self._on_copy_src)
        foot.addWidget(self._btn_copy_src)

        self._btn_copy_tgt = QPushButton()
        self._btn_copy_tgt.setObjectName("Primary")
        self._btn_copy_tgt.clicked.connect(self._on_copy_tgt)
        foot.addWidget(self._btn_copy_tgt)

        self._btn_reopen = QPushButton()
        self._btn_reopen.clicked.connect(self._on_reopen)
        foot.addWidget(self._btn_reopen)

        self._btn_clear = QPushButton()
        self._btn_clear.clicked.connect(self._on_clear)
        foot.addWidget(self._btn_clear)
        lay.addLayout(foot)

        self.retranslate_ui()

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self._config.ui_language, **kwargs)

    def retranslate_ui(self) -> None:
        is_zh = resolve_ui_language(self._config.ui_language) == "zh"
        self._title_lbl.setText("📜 本地翻译历史" if is_zh else "📜 Local Translation History")
        self._limit_lbl.setText("保留上限：" if is_zh else "Keep:")
        self._search.setPlaceholderText("搜索原文、译文、模型名或场景…" if is_zh else "Search source, translation, model, or scenario…")
        self._btn_copy_src.setText("复制原文" if is_zh else "Copy Source")
        self._btn_copy_tgt.setText("复制译文" if is_zh else "Copy Translation")
        self._btn_reopen.setText("弹出卡片" if is_zh else "Open Card")
        self._btn_clear.setText("清空" if is_zh else "Clear")
        self._limit_combo.blockSignals(True)
        idx = self._limit_combo.findData(self._config.history_limit)
        if idx >= 0:
            self._limit_combo.setCurrentIndex(idx)
        self._limit_combo.blockSignals(False)

    def open_centered(self) -> None:
        self.retranslate_ui()
        self.refresh_list()
        screen = QGuiApplication.primaryScreen()
        if screen:
            g = screen.availableGeometry()
            self.move(g.center().x() - self.width() // 2, g.center().y() - self.height() // 2)
        self.show()
        self.raise_()
        self.activateWindow()

    def refresh_list(self) -> None:
        q = self._search.text()
        self._visible_entries = self._store.list_entries(q)
        self._list.clear()
        for e in self._visible_entries:
            src_one = e.source.replace("\n", " ")[:64]
            tgt_one = e.translation.replace("\n", " ")[:96]
            meta = f"{e.timestamp}  ·  {e.model}"
            if e.style and e.style != "default":
                meta += f"  ·  {e.style}"
            text = f"{meta}\n{tgt_one}"
            if src_one:
                text += f"\n↳ {src_one}"
            item = QListWidgetItem(text)
            self._list.addItem(item)

        is_zh = resolve_ui_language(self._config.ui_language) == "zh"
        total = self._store.count()
        shown = len(self._visible_entries)
        if is_zh:
            self._status.setText(f"共 {total}/{self._config.history_limit} 条（当前显示 {shown} 条 · 存于 .puretranslate/）")
        else:
            self._status.setText(f"{total}/{self._config.history_limit} saved ({shown} shown · stored in .puretranslate/)")

    def _selected_entry(self) -> Optional[HistoryEntry]:
        row = self._list.currentRow()
        if 0 <= row < len(self._visible_entries):
            return self._visible_entries[row]
        return None

    def _on_limit_changed(self) -> None:
        val = self._limit_combo.currentData()
        if isinstance(val, int) and val != self._config.history_limit:
            self._config.history_limit = val
            self._config.save()
            self._store.set_limit(val)
            self.limit_changed.emit(val)
            self.refresh_list()

    def _on_copy_tgt(self) -> None:
        e = self._selected_entry()
        if e:
            QGuiApplication.clipboard().setText(e.translation)
            self._status.setText(self._t("toast_copied"))

    def _on_copy_src(self) -> None:
        e = self._selected_entry()
        if e and e.source:
            QGuiApplication.clipboard().setText(e.source)
            self._status.setText(self._t("toast_copied_src"))

    def _on_reopen(self) -> None:
        e = self._selected_entry()
        if e:
            self.reopen_entry_requested.emit(e)

    def _on_clear(self) -> None:
        self._store.clear()
        self.refresh_list()

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()

    def mouseMoveEvent(self, event) -> None:
        if self._drag_pos is not None and event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)

    def mouseReleaseEvent(self, event) -> None:
        self._drag_pos = None

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.hide()
