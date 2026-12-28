from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import List, Optional

from PIL import Image, ImageDraw, ImageFont
from PySide6.QtCore import QObject, Qt, Signal
from PySide6.QtGui import QColor, QGuiApplication
from PySide6.QtWidgets import (
    QCheckBox,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig
from .i18n import resolve_ui_language, tr
from .ocr_engine import LocalOCREngine
from .popup_window import clean_model_output, pick_editorial_font
from .translator import OllamaTranslator, StreamMetrics


BENCHMARK_SAMPLE = (
    "Running lightweight translation models locally removes network latency, "
    "API rate limits, and privacy concerns while delivering natural prose."
)


@dataclass
class BenchmarkEntry:
    model: str
    mode: str
    ttft_ms: float
    total_ms: float
    tokens: int
    tps: float
    output: str
    error: str = ""


def run_ocr_benchmark(ocr: LocalOCREngine) -> float:
    img = Image.new("RGB", (760, 120), (255, 255, 255))
    d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 22)
    except Exception:
        f = ImageFont.load_default()
    d.text((20, 26), BENCHMARK_SAMPLE[:68], fill=(0, 0, 0), font=f)
    d.text((20, 64), BENCHMARK_SAMPLE[68:], fill=(0, 0, 0), font=f)
    ocr.load()
    res = ocr.recognize(img)
    return res.elapsed_ms


def run_model_benchmark(
    translator: OllamaTranslator,
    model_id: str,
    cpu_only: bool,
    keep_alive: str = "5m",
) -> BenchmarkEntry:
    mode = "CPU" if cpu_only else ("OpenAI" if translator.backend == "openai" else "GPU")
    try:
        chunks: List[str] = []
        final_metrics = StreamMetrics()
        for chunk, metrics in translator.translate_stream(
            text=BENCHMARK_SAMPLE,
            model_id=model_id,
            target_lang="zh",
            cpu_only=cpu_only,
            keep_alive=keep_alive,
        ):
            if chunk:
                chunks.append(chunk)
            if metrics is not None:
                final_metrics = metrics
        out = clean_model_output("".join(chunks))
        return BenchmarkEntry(
            model=model_id,
            mode=mode,
            ttft_ms=final_metrics.ttft_ms,
            total_ms=final_metrics.total_ms,
            tokens=final_metrics.tokens,
            tps=final_metrics.tokens_per_sec,
            output=out,
        )
    except Exception as e:
        return BenchmarkEntry(
            model=model_id,
            mode=mode,
            ttft_ms=0.0,
            total_ms=0.0,
            tokens=0,
            tps=0.0,
            output="",
            error=str(e),
        )


def format_markdown_report(ocr_ms: Optional[float], entries: List[BenchmarkEntry], lang: str = "zh") -> str:
    is_zh = resolve_ui_language(lang) == "zh"
    lines = ["### PureTranslate 翻译速度测速报告" if is_zh else "### PureTranslate Speed Benchmark Report", ""]
    if ocr_ms is not None:
        lines.append(
            f"- **离线 RapidOCR (CPU)**: `{ocr_ms:.0f} ms`"
            if is_zh
            else f"- **Offline RapidOCR (CPU)**: `{ocr_ms:.0f} ms`"
        )
    lines.append("")
    lines.append(
        "| 模型 | 模式 | 首字延迟 (TTFT) | 总耗时 | 生成速度 |"
        if is_zh
        else "| Model | Mode | TTFT | Total | Speed |"
    )
    lines.append("| :--- | :--- | :---: | :---: | :---: |")
    for e in entries:
        if e.error:
            err_lbl = "错误" if is_zh else "Error"
            lines.append(f"| `{e.model}` | {e.mode} | {err_lbl} | - | {e.error[:40]} |")
        else:
            lines.append(
                f"| `{e.model}` | {e.mode} | {e.ttft_ms:.0f} ms | {e.total_ms / 1000:.2f} s | **{e.tps:.1f} tok/s** |"
            )
    if entries and not entries[0].error:
        lines.append("")
        lines.append(
            f"**示例译文（`{entries[0].model}`）**：{entries[0].output}"
            if is_zh
            else f"**Sample Output (`{entries[0].model}`)**: {entries[0].output}"
        )
    return "\n".join(lines)


class _BenchSignals(QObject):
    log_line = Signal(str)
    finished = Signal(str)


class BenchmarkDialog(QWidget):
    """Minimal PureRef-styled translation speed benchmark dialog."""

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
        self._installed_models = [m for m in installed_models if "embed" not in m.lower()]
        self._font = pick_editorial_font()
        self._running = False
        self._last_markdown = ""
        self._drag_pos = None

        self._signals = _BenchSignals()
        self._signals.log_line.connect(self._append_log)
        self._signals.finished.connect(self._on_finished)

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.resize(620, 420)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(16, 16, 16, 16)

        card = QFrame()
        card.setObjectName("BenchCard")
        card.setStyleSheet(
            f"""
            QFrame#BenchCard {{
                background: #fafaf8;
                border: 1px solid rgba(15, 23, 42, 26);
                border-radius: 12px;
                font-family: "{self._font}", "Microsoft YaHei UI", sans-serif;
                color: #1e293b;
            }}
            QLabel#Title {{ font-size: 14px; font-weight: 600; color: #0f172a; }}
            QLabel#Hint {{ font-size: 12px; color: #64748b; }}
            QTextEdit {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 18);
                border-radius: 8px;
                padding: 10px 12px;
                font-family: "Consolas", "{self._font}", monospace;
                font-size: 12.5px;
                color: #1e293b;
            }}
            QPushButton {{
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 24);
                border-radius: 7px;
                padding: 5px 12px;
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
        self._title_lbl = QLabel(tr("bench_title", config.ui_language))
        self._title_lbl.setObjectName("Title")
        head.addWidget(self._title_lbl)
        head.addStretch(1)
        btn_close = QPushButton("×")
        btn_close.setFixedWidth(28)
        btn_close.clicked.connect(self.hide)
        head.addWidget(btn_close)
        lay.addLayout(head)

        hint = QLabel(f"Backend: {config.backend.upper()} · Model: {config.default_model}")
        hint.setObjectName("Hint")
        self._hint_label = hint
        lay.addWidget(hint)

        opts = QHBoxLayout()
        self._chk_cpu = QCheckBox(tr("bench_cpu_chk", config.ui_language))
        self._chk_cpu.setChecked(config.cpu_only)
        opts.addWidget(self._chk_cpu)
        opts.addStretch(1)

        self._btn_cur = QPushButton(tr("bench_run_cur", config.ui_language))
        self._btn_cur.setObjectName("Primary")
        self._btn_cur.clicked.connect(lambda: self._start(all_models=False))
        opts.addWidget(self._btn_cur)

        self._btn_all = QPushButton(tr("bench_run_all", config.ui_language))
        self._btn_all.clicked.connect(lambda: self._start(all_models=True))
        opts.addWidget(self._btn_all)
        lay.addLayout(opts)

        self._output = QTextEdit()
        self._output.setReadOnly(True)
        lay.addWidget(self._output, 1)

        foot = QHBoxLayout()
        self._status = QLabel(tr("bench_ready", config.ui_language))
        self._status.setObjectName("Hint")
        foot.addWidget(self._status, 1)
        self._btn_copy = QPushButton(tr("bench_copy_md", config.ui_language))
        self._btn_copy.setEnabled(False)
        self._btn_copy.clicked.connect(self._copy_report)
        foot.addWidget(self._btn_copy)
        lay.addLayout(foot)

    def retranslate_ui(self) -> None:
        lang = self._config.ui_language
        self._title_lbl.setText(tr("bench_title", lang))
        self._chk_cpu.setText(tr("bench_cpu_chk", lang))
        self._btn_cur.setText(tr("bench_run_cur", lang))
        self._btn_all.setText(tr("bench_run_all", lang))
        self._btn_copy.setText(tr("bench_copy_md", lang))
        if not self._running:
            self._status.setText(tr("bench_ready", lang))

    def open_centered(self, installed_models: List[str]) -> None:
        self._installed_models = [m for m in installed_models if "embed" not in m.lower()]
        is_zh = resolve_ui_language(self._config.ui_language) == "zh"
        self._hint_label.setText(
            f"后端：{self._config.backend.upper()} · 默认模型：{self._config.default_model}"
            if is_zh
            else f"Backend: {self._config.backend.upper()} · Default Model: {self._config.default_model}"
        )
        self._chk_cpu.setChecked(self._config.cpu_only)
        screen = QGuiApplication.primaryScreen()
        if screen:
            g = screen.availableGeometry()
            self.move(g.center().x() - self.width() // 2, g.center().y() - self.height() // 2)
        self.show()
        self.raise_()
        self.activateWindow()

    def _start(self, all_models: bool) -> None:
        if self._running:
            return
        self._running = True
        self._btn_cur.setEnabled(False)
        self._btn_all.setEnabled(False)
        self._btn_copy.setEnabled(False)
        self._output.clear()
        self._status.setText(tr("bench_running", self._config.ui_language))

        cpu_only = self._chk_cpu.isChecked()
        targets = (
            self._installed_models[:5]
            if all_models and self._installed_models
            else [self._config.default_model]
        )
        threading.Thread(target=self._run_worker, args=(targets, cpu_only), daemon=True).start()

    def _run_worker(self, models: List[str], cpu_only: bool) -> None:
        is_zh = resolve_ui_language(self._config.ui_language) == "zh"
        self._signals.log_line.emit(
            "1) 正在测试离线 RapidOCR (CPU)..." if is_zh else "1) Benchmarking offline RapidOCR (CPU)..."
        )
        try:
            ocr_ms = run_ocr_benchmark(self._ocr)
            self._signals.log_line.emit(
                f"   ✓ RapidOCR 识别耗时: {ocr_ms:.0f} ms\n" if is_zh else f"   ✓ RapidOCR elapsed: {ocr_ms:.0f} ms\n"
            )
        except Exception as e:
            ocr_ms = None
            self._signals.log_line.emit(
                f"   [WARN] OCR 测速跳过: {e}\n" if is_zh else f"   [WARN] OCR skipped: {e}\n"
            )

        entries: List[BenchmarkEntry] = []
        keep_alive = "0s" if cpu_only else self._config.keep_alive
        for m in models:
            mode_s = ("纯CPU" if cpu_only else "GPU/默认") if is_zh else ("CPU-only" if cpu_only else "GPU/Default")
            self._signals.log_line.emit(
                f"2) 正在测试模型 `{m}` ({mode_s})..." if is_zh else f"2) Benchmarking `{m}` ({mode_s})..."
            )
            entry = run_model_benchmark(self._translator, m, cpu_only=cpu_only, keep_alive=keep_alive)
            entries.append(entry)
            if entry.error:
                self._signals.log_line.emit(
                    f"   ✗ 失败: {entry.error}\n" if is_zh else f"   ✗ Failed: {entry.error}\n"
                )
            else:
                self._signals.log_line.emit(
                    (
                        f"   ✓ 首字 {entry.ttft_ms:.0f} ms | 总计 {entry.total_ms / 1000:.2f} s | "
                        f"速度 {entry.tps:.1f} tok/s ({entry.tokens} tokens)\n"
                        f"   译文: {entry.output}\n"
                    )
                    if is_zh
                    else (
                        f"   ✓ TTFT {entry.ttft_ms:.0f} ms | Total {entry.total_ms / 1000:.2f} s | "
                        f"Speed {entry.tps:.1f} tok/s ({entry.tokens} tokens)\n"
                        f"   Output: {entry.output}\n"
                    )
                )

        md = format_markdown_report(ocr_ms, entries, lang=self._config.ui_language)
        self._signals.finished.emit(md)

    def _append_log(self, text: str) -> None:
        self._output.append(text)

    def _on_finished(self, md: str) -> None:
        self._running = False
        self._last_markdown = md
        self._btn_cur.setEnabled(True)
        self._btn_all.setEnabled(True)
        self._btn_copy.setEnabled(True)
        self._status.setText(tr("bench_done", self._config.ui_language))

    def _copy_report(self) -> None:
        if self._last_markdown:
            QGuiApplication.clipboard().setText(self._last_markdown)
            self._status.setText(tr("bench_copied", self._config.ui_language))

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
