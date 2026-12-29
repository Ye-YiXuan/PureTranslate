"""Offline self-check & offscreen UI visual regression CLI for SciLocalTranslate.

Usage:
    python scripts/self_check.py --unit
    python scripts/self_check.py --render-ui dist/ui_snapshots
"""
from __future__ import annotations

import argparse
import base64
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _test_repetition_guard() -> None:
    from app.stream_guard import RepetitionGuard

    # 1. Normal technical translation must NOT trip
    g_ok = RepetitionGuard("Attention Is All You Need introduced the Transformer architecture.")
    normal_chunks = [
        "《Attention Is All You Need》",
        "提出了 Transformer 架构，",
        "用于序列建模任务，",
        "并显著提升了并行训练效率。",
    ]
    for ch in normal_chunks:
        res = g_ok.feed(ch)
        assert not res.triggered, f"False positive on normal text: {res}"
    assert not g_ok.triggered

    # 2. Phrase repetition loop MUST trip & trim back to 1 clean copy
    g_loop = RepetitionGuard("We evaluate the model on ImageNet.")
    assert not g_loop.feed("我们在 ImageNet 上评估了该模型。").triggered
    tripped = None
    for _ in range(6):
        r = g_loop.feed("该模型在测试集上表现优异。")
        if r.triggered:
            tripped = r
            break
    assert tripped is not None and tripped.triggered, "Failed to catch phrase repetition loop"
    assert tripped.clean_text.count("该模型在测试集上表现优异。") == 1, f"Unexpected trim: {tripped.clean_text!r}"

    # 3. Source-calibrated protection: repeated lines/labels in source must NOT false-trigger
    src_table = "LayerNorm\nLayerNorm\nLayerNorm\nLayerNorm\n"
    g_src = RepetitionGuard(src_table)
    for _ in range(4):
        assert not g_src.feed("LayerNorm\n").triggered, "False positive on repeated source lines"
    # Exceeding source repeats + margin SHOULD still trip
    tripped_line = False
    for _ in range(4):
        if g_src.feed("LayerNorm\n").triggered:
            tripped_line = True
            break
    assert tripped_line, "Should trip once output greatly exceeds source repeat count"

    # 4. Short-token flood MUST trip, while source-calibrated dividers MUST NOT false-trigger
    g_short = RepetitionGuard("Short test.")
    flood_res = None
    for _ in range(25):
        r = g_short.feed("的")
        if r.triggered:
            flood_res = r
            break
    assert flood_res is not None and flood_res.triggered, "Failed to catch short-token flood"
    assert len(flood_res.clean_text) <= 2

    g_div = RepetitionGuard("Section A\n------------------------\nSection B")
    assert not g_div.feed("第一节\n------------------------\n第二节").triggered, (
        "False positive on source-calibrated dashed divider"
    )

    print("[PASS] RepetitionGuard (normal / phrase-cycle / source-calibrated / short-flood)")


def _test_updater_logic() -> None:
    from app.updater import is_newer_version, parse_version, summarize_release_notes, verify_sha256

    assert is_newer_version("0.8.0", "0.7.0")
    assert is_newer_version("v1.0.0", "0.8.0")
    assert not is_newer_version("0.8.0", "0.8.0")
    assert not is_newer_version("0.7.9", "0.8.0")
    assert parse_version("v0.8.0") > parse_version("v0.8.0-rc1")

    notes = summarize_release_notes("# Release v0.8.0\n\n- **Feature A**: fast\n- Feature B\n")
    assert "Feature A: fast" in notes and "Feature B" in notes

    with tempfile.TemporaryDirectory() as td:
        fp = Path(td) / "sample.bin"
        fp.write_bytes(b"SciLocalTranslate-SHA256-Test")
        import hashlib

        exp = hashlib.sha256(b"SciLocalTranslate-SHA256-Test").hexdigest()
        assert verify_sha256(fp, exp)
        assert not verify_sha256(fp, "0" * 64)

    print("[PASS] Updater SemVer comparison, release-notes summary & SHA-256 verification")


def _test_rich_academic() -> None:
    from app.rich_academic import extract_latex_formulas, find_citations, strip_citations

    sample = "Transformers (Vaswani et al., 2017; Poláček et al., 2023) improved BLEU [1, 2-4] as shown in Fig. 2 (2024)."
    hits = find_citations(sample)
    assert len(hits) == 2, f"Expected 2 citation hits, got {hits}"
    cleaned, _ = strip_citations(sample)
    assert "Vaswani" not in cleaned and "[1, 2-4]" not in cleaned
    assert "Fig. 2 (2024)" in cleaned

    formulas = extract_latex_formulas(r"Loss is $\mathcal{L} = \sum_i x_i$ and $$\hat{y} = Wx + b \tag{7}$$")
    assert len(formulas) == 2

    print("[PASS] Academic citation stripper & LaTeX formula extractor")


def _test_bridge_loopback() -> None:
    """Test local gateway /health, /v1/chat/completions (with loop breaker), and /image_open."""
    try:
        from PIL import Image
        from app.config import AppConfig
        from app.local_bridge import LocalOCRBridgeServer
        from app.translator import StreamMetrics
    except ImportError as e:
        print(f"[SKIP] Local bridge loopback test (optional dependency missing in minimal env: {e})")
        return

    class _DummyOCR:
        def recognize(self, _img):
            raise RuntimeError("unused")

    class _LoopingMockTranslator:
        def list_models(self, timeout=3.0):
            return ["mock-local:1.8b"]

        def translate_stream(self, text, model_id, **_kw):
            # Simulate a stream aborted by RepetitionGuard
            yield "有效前缀。", None
            yield "", StreamMetrics(
                ttft_ms=12.0,
                total_ms=45.0,
                tokens=20,
                aborted_repetition=True,
                abort_reason="phrase-cycle",
                clean_text="有效前缀。",
            )

    opened = []
    evt = threading.Event()

    def on_img_open(img, model):
        opened.append((img.size, model))
        evt.set()

    srv = LocalOCRBridgeServer(
        _DummyOCR(),
        port=17441,
        config=AppConfig(),
        translator=_LoopingMockTranslator(),
        on_image_open_request=on_img_open,
    )
    assert srv.start(), "Failed to bind loopback test port 17441"
    try:
        with urllib.request.urlopen("http://127.0.0.1:17441/health") as r:
            h = json.loads(r.read())
            assert h["ok"] and h["image_open"] is True

        # Non-streaming /v1/chat/completions should surface repetition clean_text & finish_reason='length'
        req = urllib.request.Request(
            "http://127.0.0.1:17441/v1/chat/completions",
            data=json.dumps({
                "model": "mock-local:1.8b",
                "stream": False,
                "messages": [{"role": "user", "content": "Hello world"}],
            }).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req) as r:
            comp = json.loads(r.read())
            choice = comp["choices"][0]
            assert choice["message"]["content"] == "有效前缀。"
            assert choice["finish_reason"] == "length"

        # /image_open handoff test
        img = Image.new("RGB", (64, 48), (240, 244, 248))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        req2 = urllib.request.Request(
            "http://127.0.0.1:17441/image_open",
            data=json.dumps({"image_base64": b64, "model": "hy-mt1.5:1.8b"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req2) as r:
            out2 = json.loads(r.read())
            assert out2["ok"] is True
        assert evt.wait(timeout=2.0) and opened == [((64, 48), "hy-mt1.5:1.8b")]
        print("[PASS] Local bridge /health, repetition-guarded /v1/chat/completions & /image_open")
    finally:
        srv.stop()


def run_unit_tests() -> int:
    _test_repetition_guard()
    _test_updater_logic()
    _test_rich_academic()
    _test_bridge_loopback()
    print("\nALL OFFLINE SELF-CHECK UNIT TESTS PASSED.")
    return 0


def run_render_ui(out_dir: Path) -> int:
    """Offscreen-render TranslationPopup across all 5 themes + split compare for visual QA."""
    from PySide6.QtCore import QRect
    from PySide6.QtWidgets import QApplication
    from app.config import AppConfig, THEME_PRESETS
    from app.popup_window import TranslationPopup

    out_dir.mkdir(parents=True, exist_ok=True)
    app = QApplication.instance() or QApplication(sys.argv)
    cfg = AppConfig()
    cfg.citation_mode = "dim"
    cfg.render_markdown = True

    sample_src = (
        "Attention Is All You Need (Vaswani et al., 2017) introduced scaled dot-product attention [1, 2]:\n\n"
        "$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V \\tag{1}$$"
    )
    sample_zh = (
        "《Attention Is All You Need》(Vaswani et al., 2017) 提出了缩放点积注意力 [1, 2]：\n\n"
        "$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V \\tag{1}$$\n\n"
        "该机制完全基于自注意力，显著提升了序列建模的并行效率。"
    )

    popup = TranslationPopup(cfg, ["hy-mt1.5:1.8b", "qwen3.5:4b"])
    popup.set_pinned(True)
    popup.set_source_text(sample_src, show_panel=False)
    popup.set_active_model("qwen3.5:4b")
    popup.set_translation_text(sample_zh)
    popup.finalize_translation("qwen3.5:4b")
    popup.set_status("qwen3.5:4b · TTFT 68ms · 0.23s · GPU")

    saved = []
    for theme_key in THEME_PRESETS.keys():
        cfg.theme = theme_key
        popup.apply_appearance()
        popup.show_for_rect(QRect(120, 120, 400, 120))
        app.processEvents()
        snap = out_dir / f"popup-{theme_key}.png"
        popup.grab().save(str(snap))
        saved.append(snap.name)

    cfg.theme = "light"
    popup.apply_appearance()
    popup.set_side_mode("text")
    app.processEvents()
    split_snap = out_dir / "popup-light-split.png"
    popup.grab().save(str(split_snap))
    saved.append(split_snap.name)

    popup.close()
    print(f"[PASS] Rendered {len(saved)} offscreen UI snapshots into {out_dir}: {', '.join(saved)}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="SciLocalTranslate offline self-check & visual QA CLI")
    parser.add_argument("--unit", action="store_true", help="Run fast pure-CPU offline unit tests")
    parser.add_argument("--render-ui", metavar="DIR", help="Render 5-theme offscreen UI snapshots to DIR")
    args = parser.parse_args()

    if not args.unit and not args.render_ui:
        args.unit = True

    rc = 0
    if args.unit:
        rc |= run_unit_tests()
    if args.render_ui:
        rc |= run_render_ui(Path(args.render_ui))
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
