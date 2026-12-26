"""Smoke test for LocalScreenTranslator (strictly CPU-only, safe during GPU workloads)."""
from __future__ import annotations

import sys
import time
from PIL import Image, ImageDraw, ImageFont

from app.config import AppConfig
from app.hotkeys import parse_hotkey
from app.ocr_engine import LocalOCREngine
from app.translator import OllamaTranslator, build_prompt, detect_source_language


def test_hotkeys() -> None:
    for hk in ("Alt+Q", "Alt+W", "Alt+E", "Ctrl+Shift+A", "F8"):
        mods, vk = parse_hotkey(hk)
        assert mods > 0 and vk > 0, f"Invalid hotkey parse: {hk}"
    print("[PASS] Hotkey parser verified")


def test_ocr_speed() -> None:
    img = Image.new("RGB", (760, 180), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 24)
    except Exception:
        font = ImageFont.load_default()
    draw.text((20, 24), "Attention Is All You Need is a landmark paper", fill=(0, 0, 0), font=font)
    draw.text((20, 62), "that introduced the Transformer architecture.", fill=(0, 0, 0), font=font)
    draw.text((20, 118), "本地离线识别与智能分段测试。", fill=(0, 0, 0), font=font)

    ocr = LocalOCREngine()
    r1 = ocr.recognize(img)  # cold
    r2 = ocr.recognize(img)  # warm
    assert "Transformer" in r2.text and "本地离线识别" in r2.text, f"Unexpected OCR: {r2.text!r}"
    print(f"[PASS] RapidOCR verified | cold={r1.elapsed_ms:.0f}ms, warm={r2.elapsed_ms:.0f}ms")
    print(f"       Merged text:\n       {r2.text.replace(chr(10), chr(10) + '       ')}")


def test_prompts() -> None:
    assert detect_source_language("Hello world") == "en"
    assert detect_source_language("你好世界") == "zh"
    assert detect_source_language("こんにちは世界") == "ja"
    _, p1 = build_prompt("Hello world", "hy-mt1.5:1.8b", "auto")
    _, p2 = build_prompt("Hello world", "translategemma:4b", "auto")
    assert "中文" in p1 and "Chinese (zh-Hans)" in p2
    # Verify glossary terminology intervention (HY-MT1.5 native & generic LLM)
    _, hymt_gloss = build_prompt(
        "The Transformer uses Self-Attention.",
        "hy-mt1.5:1.8b",
        "zh",
        glossary={"Self-Attention": "自注意力机制"},
    )
    assert "参考下面的翻译" in hymt_gloss and "Self-Attention 翻译成 自注意力机制" in hymt_gloss

    sys_p, _ = build_prompt(
        "The Transformer uses Self-Attention.",
        "qwen3.5:4b",
        "zh",
        glossary={"Self-Attention": "自注意力机制"},
        translation_style="academic",
    )
    assert sys_p and "自注意力机制" in sys_p and "学术论文" in sys_p
    print("[PASS] Language detection, glossary & model-specific prompts verified")


def test_qt_ui() -> None:
    from PySide6.QtCore import QRect
    from PySide6.QtWidgets import QApplication
    from app.ocr_engine import _merge_boxes_to_text
    from app.popup_window import (
        PureRefImageSticker,
        SHADOW_MARGIN,
        TranslationPopup,
        clean_model_output,
        pangu_spacing,
        pick_editorial_font,
    )

    # Verify two-column OCR reading order
    two_col_boxes = [
        ((10, 40, 220, 60), "Left col line one"),
        ((10, 70, 220, 90), "left col line two."),
        ((10, 100, 220, 120), "Left col line three."),
        ((300, 40, 520, 60), "Right col line one"),
        ((300, 70, 520, 90), "right col line two."),
        ((300, 100, 520, 120), "Right col line three."),
    ]
    merged_2col, _ = _merge_boxes_to_text(two_col_boxes)
    assert merged_2col.index("Left col line three.") < merged_2col.index("Right col line one"), merged_2col
    print("[PASS] Two-column OCR vertical gutter reading order verified")

    # Verify editorial typography helpers
    assert pangu_spacing("使用Transformer架构2026版") == "使用 Transformer 架构 2026 版"
    assert clean_model_output('“你好World”') == "你好 World"

    app = QApplication.instance() or QApplication(sys.argv)
    font_name = pick_editorial_font()
    cfg = AppConfig.load()
    popup = TranslationPopup(cfg, ["hy-mt1.5:1.8b", "translategemma:4b", "qwen3.5:4b"])

    # Verify tight sizing for word vs generous editorial measure for paragraph
    popup.set_pinned(True)
    assert popup.is_pinned
    popup.show_for_rect(QRect(360, 200, 120, 36))
    popup.set_translation_text("变换器")
    word_w = popup.width() - SHADOW_MARGIN * 2
    word_h = popup.height() - SHADOW_MARGIN * 2

    long_text = "这是一段用于测试中英混排Transformer排版呼吸感与段间距的示例文本。\n\n第二段用于检验左右并排对照抽屉的自适应高度表现。" * 3
    popup.set_translation_text(long_text)
    para_w = popup.width() - SHADOW_MARGIN * 2
    para_h = popup.height() - SHADOW_MARGIN * 2

    # Verify horizontal split-pane comparison drawer expands width cleanly without vertical squishing
    popup.set_source_text("Original English source text for split comparison.")
    popup.set_side_mode("text")
    split_w = popup.width() - SHADOW_MARGIN * 2
    split_h = popup.height() - SHADOW_MARGIN * 2
    assert split_w > para_w + 250, f"Expected horizontal split expansion: {para_w} -> {split_w}"
    popup.set_side_mode(None)

    # Verify independent PureRef screenshot sticker
    sample_img = Image.new("RGB", (320, 140), (245, 245, 245))
    sticker = PureRefImageSticker(sample_img)
    assert sticker.width() > 300
    sticker.close()

    # Verify dark/light theme switch
    cfg.theme = "dark"
    popup.apply_appearance()
    cfg.theme = "light"
    popup.apply_appearance()
    popup.close()
    print(
        f"[PASS] Editorial card verified (font={font_name}) | "
        f"word={word_w}x{word_h} -> para={para_w}x{para_h} -> split={split_w}x{split_h}"
    )


def test_cpu_translation(model_id: str) -> None:
    tr = OllamaTranslator()
    sample = "Attention Is All You Need introduced the Transformer architecture for sequence modeling."
    chunks = []
    final_metrics = None
    for chunk, metrics in tr.translate_stream(
        text=sample,
        model_id=model_id,
        target_lang="zh",
        cpu_only=True,
        keep_alive="0s",  # unload immediately after test
    ):
        if chunk:
            chunks.append(chunk)
        if metrics is not None:
            final_metrics = metrics
    out = "".join(chunks).strip()
    assert out, f"Empty translation from {model_id}"
    print(
        f"[PASS] CPU-only Ollama ({model_id}) | ttft={final_metrics.ttft_ms:.0f}ms, "
        f"total={final_metrics.total_ms/1000:.2f}s | out={out!r}"
    )


def test_extension_and_bridge() -> None:
    import base64
    import io
    import json
    import pathlib
    import urllib.request
    from app.local_bridge import LocalOCRBridgeServer

    ext = pathlib.Path("browser-extension")
    manifest = json.loads((ext / "manifest.json").read_text("utf-8"))
    rules = json.loads((ext / "rules/ollama_cors.json").read_text("utf-8"))
    assert manifest["manifest_version"] == 3
    assert len(rules) == 2

    for sz, rel in manifest["icons"].items():
        p = ext / rel
        assert p.exists(), f"Missing {p}"
        assert Image.open(p).size == (int(sz), int(sz))

    for rel in [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        "popup/popup.css",
        "popup/popup.js",
        *manifest["content_scripts"][0]["js"],
        manifest["declarative_net_request"]["rule_resources"][0]["path"],
    ]:
        assert (ext / rel).exists(), f"Missing {rel}"
    print("[PASS] Extension manifest, rules, icons, and assets verified")

    ocr = LocalOCREngine()
    srv = LocalOCRBridgeServer(ocr, port=17439)
    assert srv.start()
    try:
        with urllib.request.urlopen("http://127.0.0.1:17439/health") as r:
            assert json.loads(r.read())["ok"] is True
        img = Image.new("RGB", (440, 90), (255, 255, 255))
        d = ImageDraw.Draw(img)
        d.text((16, 28), "PureRef Local Extension OK", fill=(0, 0, 0), font=ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 22))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode()
        req = urllib.request.Request(
            "http://127.0.0.1:17439/ocr",
            data=json.dumps({"image_base64": b64}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req) as r:
            out = json.loads(r.read())
        assert out["ok"] and "PureRef" in out["text"], f"Unexpected bridge OCR: {out}"
        print(f"[PASS] Local OCR bridge verified | text={out['text']!r} ({out['elapsed_ms']}ms)")
    finally:
        srv.stop()


def test_subtitle_tracker() -> None:
    from PySide6.QtCore import QRect
    from PySide6.QtWidgets import QApplication
    from app.subtitle_tracker import (
        RegionFrameOverlay,
        SubtitleOverlayWindow,
        frame_thumbnail,
        frames_significantly_differ,
        is_similar_subtitle,
    )

    # 1. Contextual HY-MT1.5 prompt check
    _, ctx_prompt = build_prompt(
        "He never came back.",
        "hy-mt1.5:1.8b",
        "zh",
        context_lines=["John left the village three years ago."],
    )
    assert "参考上面的信息" in ctx_prompt and "John left the village" in ctx_prompt

    # 2. Frame-diff gating check (identical frames skip OCR; changed subtitle triggers OCR)
    img1 = Image.new("RGB", (800, 90), (20, 20, 20))
    d1 = ImageDraw.Draw(img1)
    f = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 28)
    d1.text((40, 26), "We need to leave before sunset.", fill=(255, 255, 255), font=f)

    img2 = img1.copy()
    img3 = Image.new("RGB", (800, 90), (20, 20, 20))
    d3 = ImageDraw.Draw(img3)
    d3.text((40, 26), "Don't look back, just run!", fill=(255, 255, 255), font=f)

    t1, t2, t3 = frame_thumbnail(img1), frame_thumbnail(img2), frame_thumbnail(img3)
    assert not frames_significantly_differ(t1, t2), "Identical frames should skip OCR"
    assert frames_significantly_differ(t1, t3), "Changed subtitle should trigger OCR"

    # 3. Anti-flicker text similarity dedup
    assert is_similar_subtitle("We need to leave before sunset.", "We need to leave before sunset")
    assert not is_similar_subtitle("We need to leave before sunset.", "Don't look back, just run!")

    # 4. Measure real OCR speed on typical 800x90 subtitle strip
    ocr = LocalOCREngine()
    _ = ocr.recognize(img1)  # warm
    r_sub = ocr.recognize(img3)
    assert "run" in r_sub.text.lower()

    # 5. UI instantiation (cinema & paper themes + click-through region frame)
    app = QApplication.instance() or QApplication(sys.argv)
    cfg = AppConfig.load()
    tr = OllamaTranslator()
    frame = RegionFrameOverlay(QRect(200, 700, 800, 90))
    sub = SubtitleOverlayWindow(cfg, ocr, tr, ["hy-mt1.5:1.8b", "translategemma:4b"])
    sub._sub_label.setText("别回头，快跑！")
    sub._fit_size()
    assert sub.width() > 400
    cfg.subtitle_theme = "paper"
    sub.apply_appearance()
    cfg.subtitle_theme = "cinema"
    sub.apply_appearance()
    frame.close()
    sub.close()
    print(f"[PASS] Realtime subtitle tracker verified | 800x90 subtitle OCR={r_sub.elapsed_ms:.0f}ms ({r_sub.text!r})")


def test_audio_subtitle() -> None:
    from PySide6.QtWidgets import QApplication
    from app.audio_subtitle import (
        AudioSubtitleWindow,
        discover_whisper_models,
        is_hallucination,
        resample_to_16k_mono,
    )

    cfg = AppConfig.load()
    catalog = discover_whisper_models(cfg.asr_models_dir)
    assert is_hallucination("Thanks for watching.")
    assert not is_hallucination("And so my fellow Americans")

    # Verify resampling 48kHz stereo -> 16kHz mono
    import numpy as np
    stereo_48k = np.zeros(48000 * 2, dtype=np.float32)
    mono_16k = resample_to_16k_mono(stereo_48k, 48000, 2)
    assert mono_16k.shape == (16000,)

    app = QApplication.instance() or QApplication(sys.argv)
    tr = OllamaTranslator()
    win = AudioSubtitleWindow(cfg, tr, ["hy-mt1.5:1.8b", "translategemma:4b"])
    win._sub_label.setText("因此，我的美国同胞们，不要问国家能为你做什么。")
    win._fit_size()
    assert win.width() >= 700
    win.close()
    # Verify custom_styles + per-card multi-model comparison tabs + hidden history store
    import tempfile
    from pathlib import Path
    from app.history_dialog import HistoryDialog
    from app.history_store import HistoryStore

    sys_custom, _ = build_prompt(
        "Hello world",
        "qwen3.5:4b",
        "zh",
        translation_style="科幻",
        custom_styles={"科幻": "使用硬科幻中文译制腔风格。"},
    )
    assert sys_custom and "硬科幻中文译制腔" in sys_custom

    with tempfile.TemporaryDirectory() as td:
        hpath = Path(td) / ".puretranslate" / "history.json"
        hs = HistoryStore(path=hpath, limit=50)
        for i in range(60):
            hs.add(f"src {i}", f"tgt {i}", "hy-mt1.5:1.8b", "default")
        assert hs.count() == 50, f"Expected cap 50, got {hs.count()}"
        assert len(hs.list_entries("src 59")) == 1
        hs.set_limit(100)
        hs.add("extra", "额外", "qwen3.5:4b", "academic")
        assert hs.count() == 51
        hd = HistoryDialog(cfg, hs)
        hd.refresh_list()
        hd.close()

    # Verify i18n zh/en switching
    from app.i18n import tr as i18n_tr
    assert i18n_tr("btn_copy", "zh") == "复制"
    assert i18n_tr("btn_copy", "en") == "Copy"

    # Verify benchmark dialog & markdown report formatter
    from app.benchmark_dialog import BenchmarkDialog, BenchmarkEntry, format_markdown_report

    md = format_markdown_report(
        520.0,
        [BenchmarkEntry("hy-mt1.5:1.8b", "GPU", 75.0, 380.0, 42, 137.7, "示例译文")],
    )
    assert "137.7 tok/s" in md and "520 ms" in md
    b_win = BenchmarkDialog(cfg, LocalOCREngine(), tr, ["hy-mt1.5:1.8b"])
    b_win.close()
    print(f"[PASS] Audio subtitle & benchmark UI verified | local models found: {list(catalog.keys())}")


if __name__ == "__main__":
    test_hotkeys()
    test_prompts()
    test_ocr_speed()
    test_qt_ui()
    test_extension_and_bridge()
    test_subtitle_tracker()
    test_audio_subtitle()
    if "--with-llm" in sys.argv:
        models = [a for a in sys.argv[1:] if a != "--with-llm"]
        for m in models:
            test_cpu_translation(m)
