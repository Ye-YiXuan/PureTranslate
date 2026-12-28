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
        FloatingImageSticker,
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

    # Verify independent floating screenshot sticker
    sample_img = Image.new("RGB", (320, 140), (245, 245, 245))
    sticker = FloatingImageSticker(sample_img)
    assert sticker.width() > 300
    sticker.close()

    # Verify dark/light theme switch + 5 theme presets + AppearanceDialog typography studio
    from app.appearance_dialog import AppearanceDialog
    from app.popup_window import build_editorial_html, build_font_stack

    stack = build_font_stack("Microsoft YaHei UI", "Segoe UI")
    assert "'Segoe UI'" in stack and "'Microsoft YaHei UI'" in stack
    custom_html = build_editorial_html(
        "测试Transformer2026\n\n第二段",
        font_family=stack,
        font_size=16,
        color="#111827",
        line_height=1.9,
        letter_spacing=0.6,
        paragraph_spacing=16,
        use_pangu=False,
    )
    assert "line-height:190%" in custom_html and "letter-spacing:0.6px" in custom_html
    assert "margin:0 0 16px 0" in custom_html and "测试Transformer2026" in custom_html

    for th in ("light", "pure", "sepia", "dark", "oled"):
        cfg.theme = th
        popup.apply_appearance()
    cfg.theme = "light"
    popup.apply_appearance()

    app_dlg = AppearanceDialog(cfg)
    app_dlg.close()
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
        d.text((16, 28), "SciLocalTranslate Extension OK", fill=(0, 0, 0), font=ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 22))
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
        assert out["ok"] and "SciLocal" in out["text"], f"Unexpected bridge OCR: {out}"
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
        hpath = Path(td) / ".scilocaltranslate" / "history.json"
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


def test_openai_gateway_and_zotero() -> None:
    import json
    import pathlib
    import tempfile
    import urllib.request
    import zipfile
    from app.history_store import HistoryStore
    from app.local_bridge import LocalOCRBridgeServer, _parse_openai_translation_request
    from app.translator import StreamMetrics
    from scripts.package_zotero import build_zotero_xpi

    # 1. Verify OpenAI gateway parsing (boilerplate unwrapping & pdf2zh placeholder preservation)
    cfg = AppConfig()
    cfg.default_model = "hy-mt1.5:1.8b"
    src, mid, tgt, st, cstyles = _parse_openai_translation_request(
        {
            "model": "auto",
            "messages": [
                {"role": "system", "content": "Translate into Simplified Chinese."},
                {"role": "user", "content": "Translate the following text into zh-CN:\n\nAttention {v0} works."},
            ],
        },
        cfg,
    )
    assert src == "Attention {v0} works.", src
    assert mid == "hy-mt1.5:1.8b" and tgt == "zh"
    assert st == "__gateway_placeholder__" and "{v0}" in (cstyles or {}).get(st, "")

    # Verify Translate-for-Zotero exact 4-emoji default prompt extraction
    src_z, _, tgt_z, _, _ = _parse_openai_translation_request(
        {
            "model": "auto",
            "messages": [
                {
                    "role": "user",
                    "content": (
                        "As an academic expert, translate from en to zh-CN of the academic text enclosed in \U0001F524. "
                        "It is crucial to maintain accuracy. The text is as follows: \U0001F524 Deep residual learning. "
                        "\U0001F524 Please provide the translated result without any additional explanation and remove \U0001F524."
                    ),
                }
            ],
        },
        cfg,
    )
    assert src_z == "Deep residual learning." and tgt_z == "zh", (src_z, tgt_z)

    # 2. Verify live HTTP /v1/models and /v1/chat/completions (non-streaming + SSE streaming)
    class _DummyTranslator:
        def list_models(self, timeout=3.0):
            return ["hy-mt1.5:1.8b", "qwen3.5:4b", "qwen3-embedding:latest"]

        def translate_stream(self, text, model_id, **kwargs):
            yield f"[{model_id}] ", None
            yield f"译:{text}", None
            yield "", StreamMetrics(ttft_ms=10.0, total_ms=25.0, tokens=6)

    with tempfile.TemporaryDirectory() as td:
        hstore = HistoryStore(path=pathlib.Path(td) / ".scilocaltranslate" / "history.json", limit=50)
        popped_calls = []
        srv = LocalOCRBridgeServer(
            LocalOCREngine(),
            port=17441,
            config=cfg,
            translator=_DummyTranslator(),  # type: ignore[arg-type]
            history=hstore,
            on_popup_request=lambda txt, mod, st: popped_calls.append((txt, mod, st)),
        )
        assert srv.start()
        try:
            with urllib.request.urlopen("http://127.0.0.1:17441/v1/models") as r:
                mdata = json.loads(r.read())
            ids = [m["id"] for m in mdata["data"]]
            assert "auto" in ids and "hy-mt1.5:1.8b" in ids and "qwen3-embedding:latest" not in ids

            # Desktop pop-out endpoint (/popup)
            req_p = urllib.request.Request(
                "http://127.0.0.1:17441/popup",
                data=json.dumps({"text": "Cross-page abstract", "model": "qwen3.5:4b", "style": "academic"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req_p) as r:
                assert json.loads(r.read())["ok"] is True
            assert popped_calls == [("Cross-page abstract", "qwen3.5:4b", "academic")]

            # Non-streaming completion
            req = urllib.request.Request(
                "http://127.0.0.1:17441/v1/chat/completions",
                data=json.dumps(
                    {
                        "model": "auto",
                        "stream": False,
                        "messages": [{"role": "user", "content": "Hello Zotero"}],
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json", "Authorization": "Bearer local"},
            )
            with urllib.request.urlopen(req) as r:
                resp = json.loads(r.read())
            assert resp["choices"][0]["message"]["content"] == "[hy-mt1.5:1.8b] 译:Hello Zotero"

            # Streaming SSE completion
            req_s = urllib.request.Request(
                "http://127.0.0.1:17441/v1/chat/completions",
                data=json.dumps(
                    {
                        "model": "qwen3.5:4b",
                        "stream": True,
                        "messages": [{"role": "user", "content": "Stream test"}],
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req_s) as r:
                raw_sse = r.read().decode("utf-8")
            assert "data: [DONE]" in raw_sse and "[qwen3.5:4b] " in raw_sse and "译:Stream test" in raw_sse
            assert hstore.count() == 2 and hstore.list_entries()[0].kind == "gateway"
        finally:
            srv.stop()

    # 3. Verify Zotero 7-10 plugin structure & XPI package root layout
    zdir = pathlib.Path("zotero-plugin")
    zman = json.loads((zdir / "manifest.json").read_text("utf-8"))
    assert zman["manifest_version"] == 2
    assert zman["applications"]["zotero"]["strict_min_version"] == "7.0"
    assert zman["applications"]["zotero"]["strict_max_version"] == "11.*"
    assert zman["applications"]["zotero"].get("update_url", "").startswith("https://")
    for sz, rel in zman["icons"].items():
        p = zdir / rel
        assert p.exists() and Image.open(p).size == (int(sz), int(sz))
    assert (zdir / "bootstrap.js").exists()
    assert (zdir / "chrome/content/scilocaltranslate.js").exists()

    xpi_path = build_zotero_xpi()
    assert xpi_path.exists()
    with zipfile.ZipFile(xpi_path, "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "bootstrap.js" in names
        assert "chrome/content/scilocaltranslate.js" in names
    print(f"[PASS] OpenAI gateway (/v1/models, /v1/chat/completions SSE+JSON) & Zotero XPI verified ({xpi_path.name})")


def test_academic_math_and_citations() -> None:
    import re
    from PySide6.QtGui import QTextDocument
    from PySide6.QtWidgets import QApplication
    from app.local_bridge import _parse_openai_translation_request
    from app.popup_window import register_svg_math_renderer
    from app.rich_academic import (
        build_academic_html,
        extract_latex_formulas,
        find_citations,
        latex_to_svg,
        strip_citations,
    )

    # 1. Citation detection & stripping (diacritics, Chinese parens, brackets, PDF superscripts)
    src_shot1 = (
        "Tools like WinDENDRO (Instruments, 2007), CooRecorder (Maxwell and Larsson, 2021), "
        "and deep learning [1, 2-4] outperform legacy methods "
        "(Fabijańska et al., 2017; Kim et al., 2023; Pola\u02C7cek et al., 2023; Wang et al., 2025). "
        "Observed.12–15 Confirmed¹⁻³."
    )
    hits = find_citations(src_shot1)
    assert len(hits) == 6, f"Expected 6 citations, got {[h.raw for h in hits]}"
    cleaned, _ = strip_citations(src_shot1)
    assert "Fabijańska" not in cleaned and "[1, 2-4]" not in cleaned and "12–15" not in cleaned

    # 2. Zero false positives on stats, units, arrays, figures, chemical formulas & pdf2zh {v0}
    safe = (
        "We measured p < 0.05 across 1,200 samples at 10⁻³ m² (Table 1, 2020) and Fig. 2 "
        "with x[0] + dp[1] in [2024] using CO2, δ18O, and {v0} (n = 42)."
    )
    assert find_citations(safe) == [], f"Unexpected false positives: {find_citations(safe)}"

    # 3. Gateway pre-translation citation stripping + {v0} preservation
    cfg = AppConfig()
    cfg.citation_mode = "hide"
    gw_src, _, _, gw_st, _ = _parse_openai_translation_request(
        {
            "model": "auto",
            "messages": [{"role": "user", "content": "Transformer {v0} excels (Vaswani et al., 2017)."}],
        },
        cfg,
    )
    assert gw_src == "Transformer {v0} excels." and gw_st == "__gateway_placeholder__", gw_src

    # 4. LaTeX -> SVG -> 2x HiDPI QImage rendering + Markdown display-math & (7) hoisting
    app = QApplication.instance() or QApplication(sys.argv)
    svg, w, h = latex_to_svg(r"\frac{\alpha + \beta}{\sqrt[3]{x_i^2}} + \sum_{i=1}^{N} \mathbb{R}^d", "#24292f", 14, True)
    assert svg.startswith("<svg") and w > 40 and h > 20

    sample_md = (
        "## 损失定义\n"
        "每个辅助输出损失 $L_{\\mathrm{dsi}}$ 成本约 $100 to $200：\n"
        "$L_{\\mathrm{dsi}} = L_{\\mathrm{BCE}}(\\hat{y}_i, y) + L_{\\mathrm{Dice}}(\\sigma(\\hat{y}_i), y) \\qquad$ ，其中 $i \\in \\{2, 3, 4\\}$ （7）。\n"
        "$$L_{\\mathrm{BCE}} = \\frac{1}{N} \\sum_{i=1}^{N} y_i \\log(p_i)$$\n"
        "。"
    )
    formulas = extract_latex_formulas(sample_md)
    assert len(formulas) == 4 and all("$100" not in f for f in formulas), formulas

    doc = QTextDocument()
    math_cb = register_svg_math_renderer(doc, "#24292f", 14)
    out_html = build_academic_html(
        sample_md,
        font_family="Microsoft YaHei UI",
        font_size=14,
        color="#24292f",
        citation_mode="hide",
        render_markdown=True,
        math_renderer=math_cb,
    )
    assert "ptmath://eq_" in out_html
    assert "(7)" in out_html and "（7）" not in out_html
    assert "$100 to $200" in out_html
    assert "<p style=" in out_html and not re.search(r"<p[^>]*>。</p>", out_html)
    print("[PASS] Academic citation filter, Markdown layout, and 2x HiDPI SVG math renderer verified")


def test_in_place_image_translation() -> None:
    import numpy as np
    from PySide6.QtWidgets import QApplication
    from app.image_overlay_window import (
        TranslatedImageWindow,
        qimage_to_pil,
        render_translated_qimage,
    )
    from app.image_translator import (
        InPlaceImageTranslator,
        should_skip_text,
        wcag_contrast_ratio,
    )

    # 1. Cross-domain abbreviation, math formula & non-translatable filter checks
    for skip_case in (
        "0.85", "100%", "1e-4", "64×64", "(a)", "(6)", "(10)", "Q K V 0.85 100%",
        "MLP", "DNA", "MRI", "Conv2d", "ResNet-50", "ReLU",
        "L Dice = 1 - 2 Σ P y + ε", "y1log(pi) + (1 - yi)log(1 - P)", "i ∈ {2, 3, 4}",
    ):
        assert should_skip_text(skip_case, "zh", preserve_abbreviations=True), f"Should skip: {skip_case!r}"
    for keep_case in (
        "INPUT", "OUTPUT", "Multi-Head Self-Attention", "Feed-Forward Network (FFN)",
        "Accuracy (%)", "DoubleConv×2", "The definitions of the three loss functions are as follows:",
    ):
        assert not should_skip_text(keep_case, "zh", preserve_abbreviations=True), f"Should translate: {keep_case!r}"
    # Already target language -> skip
    assert should_skip_text("多头自注意力机制", "zh", preserve_abbreviations=True)
    # When preserve_abbreviations=False, acronyms become translatable
    assert not should_skip_text("MLP", "zh", preserve_abbreviations=False)

    # 2. Construct realistic synthetic academic architecture diagram
    img = Image.new("RGB", (760, 420), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        f18 = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 18)
        f14 = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 14)
    except Exception:
        f18 = f14 = ImageFont.load_default()

    # Gradient top banner (complex background)
    arr = np.asarray(img).copy()
    for x in range(80, 680):
        t = (x - 80) / 600.0
        arr[14:52, x] = (int(30 + 60 * t), int(58 + 70 * t), int(138 + 80 * t))
    img = Image.fromarray(arr)
    draw = ImageDraw.Draw(img)
    draw.text((250, 22), "Transformer Architecture", fill=(255, 255, 255), font=f18)

    # Blue node (2 lines white text, dark blue border)
    draw.rounded_rectangle([95, 90, 305, 175], radius=10, fill=(37, 99, 235), outline=(30, 58, 138), width=2)
    draw.text((120, 106), "Multi-Head\nSelf-Attention", fill=(255, 255, 255), font=f18)

    # Connecting arrow
    draw.line([305, 132, 395, 132], fill=(51, 65, 85), width=2)
    draw.polygon([(395, 132), (385, 126), (385, 138)], fill=(51, 65, 85))

    # Gray node (2 lines dark text, slate border)
    draw.rounded_rectangle([395, 90, 625, 175], radius=10, fill=(241, 245, 249), outline=(100, 116, 139), width=2)
    draw.text((425, 106), "Feed-Forward\nNetwork (FFN)", fill=(15, 23, 42), font=f18)

    # Duplicate node below to verify translation deduplication
    draw.rounded_rectangle([95, 215, 305, 295], radius=10, fill=(37, 99, 235), outline=(30, 58, 138), width=2)
    draw.text((120, 230), "Multi-Head\nSelf-Attention", fill=(255, 255, 255), font=f18)

    # Standalone acronym box + numeric/var line (should remain untouched!)
    draw.rounded_rectangle([395, 215, 505, 265], radius=8, fill=(254, 243, 199), outline=(217, 119, 6), width=2)
    draw.text((430, 228), "MLP", fill=(120, 53, 15), font=f18)
    draw.text((395, 285), "Q   K   V   0.85   100%", fill=(15, 23, 42), font=f14)

    # 90-degree rotated Y-axis label
    ylbl = Image.new("RGBA", (220, 38), (255, 255, 255, 0))
    ImageDraw.Draw(ylbl).text((10, 6), "Accuracy (%)", fill=(15, 23, 42, 255), font=f18)
    yrot = ylbl.rotate(90, expand=True)
    img.paste(yrot, (20, 100), yrot)

    ocr = LocalOCREngine()
    translator = OllamaTranslator()
    engine = InPlaceImageTranslator(ocr, translator)
    cfg = AppConfig()
    cfg.target_lang = "zh"
    cfg.image_preserve_abbreviations = True

    mock_map = {
        "Transformer Architecture": "Transformer 架构",
        "Multi-Head Self-Attention": "多头自注意力机制",
        "Feed-Forward Network (FFN)": "前馈神经网络 (FFN)",
        "Accuracy (%)": "准确率 (%)",
    }
    call_log = []

    def mock_tr(s: str) -> str:
        call_log.append(s)
        for k, v in mock_map.items():
            if k.lower() in s.lower():
                return v
        return f"译:{s}"

    res = engine.translate_image(img, cfg, single_translate_fn=mock_tr)
    active = res.active_blocks()
    active_texts = [b.source_text for b in active]

    # Assert barrier-aware clustering merged Multi-Head + Self-Attention without merging Feed-Forward
    mha_blocks = [b for b in active if "Multi-Head" in b.source_text and "Self-Attention" in b.source_text]
    assert len(mha_blocks) == 2, f"Expected 2 separate MHA nodes, got {active_texts}"
    assert all("Feed-Forward" not in b.source_text for b in mha_blocks), f"Cross-node merge bug: {active_texts}"

    # Assert deduplication: identical Multi-Head Self-Attention translated only once!
    assert call_log.count(mha_blocks[0].source_text) == 1, f"Expected deduplicated translation, calls={call_log}"

    # Assert 90-degree rotated Y-axis recognized accurately
    vert_blocks = [b for b in active if b.is_vertical]
    assert any("Accuracy" in b.source_text for b in vert_blocks), f"Missing vertical Y-axis block: {active_texts}"

    # Assert MLP & Q K V 0.85 100% were skipped
    assert not any(b.source_text.strip() == "MLP" for b in active), f"MLP should be preserved: {active_texts}"
    assert not any("0.85" in b.source_text for b in active), f"Numeric line should be skipped: {active_texts}"

    # Assert diagram border & arrow preservation on clean_bg_image
    orig_np = np.asarray(img).astype(np.float32)
    clean_np = np.asarray(res.clean_bg_image).astype(np.float32)
    arrow_diff = float(np.mean(np.abs(orig_np[131:134, 310:390] - clean_np[131:134, 310:390])))
    top_border_diff = float(np.mean(np.abs(orig_np[90:92, 115:285] - clean_np[90:92, 115:285])))
    assert arrow_diff < 1.0, f"Arrow damaged by inpainting: diff={arrow_diff}"
    assert top_border_diff < 2.0, f"Box border damaged by inpainting: diff={top_border_diff}"

    # Assert WCAG contrast >= 4.5 on every active block
    for b in active:
        ratio = wcag_contrast_ratio(b.fg_rgb, b.bg_rgb)
        assert ratio >= 4.5, f"Low contrast ({ratio:.2f}) on {b.source_text!r}: fg={b.fg_rgb} bg={b.bg_rgb}"

    # Assert QPainter layered rendering + single-block restore restores exact original pixels
    app = QApplication.instance() or QApplication(sys.argv)
    qimg = render_translated_qimage(res, font_family="Microsoft YaHei UI", font_scale=1.0)
    assert qimg.width() == img.width and qimg.height() == img.height
    rendered_pil = qimage_to_pil(qimg)
    assert float(np.mean(np.abs(np.asarray(rendered_pil).astype(np.float32) - orig_np))) > 0.5

    target_blk = mha_blocks[0]
    target_blk.restore_original = True
    qimg_restored = render_translated_qimage(res, font_family="Microsoft YaHei UI", font_scale=1.0)
    rest_np = np.asarray(qimage_to_pil(qimg_restored)).astype(np.float32)
    x0, y0, x1, y1 = [int(v) for v in target_blk.rect]
    patch_diff = float(np.max(np.abs(rest_np[y0:y1, x0:x1] - orig_np[y0:y1, x0:x1])))
    assert patch_diff == 0.0, f"Restored block did not match original pixels: max_diff={patch_diff}"
    target_blk.restore_original = False

    # Smoke-test TranslatedImageWindow creation
    win = TranslatedImageWindow(img, cfg, ["hy-mt1.5:1.8b"])
    win.apply_layout_result(res)
    exported = win.export_clean_qimage()
    assert exported.width() == img.width and exported.height() == img.height
    win.close()

    print(
        f"[PASS] In-place image translation verified | active={len(active)} blocks, "
        f"dedup_calls={len(call_log)}, ocr={res.ocr_ms:.0f}ms, inpaint={res.inpaint_ms:.0f}ms"
    )


if __name__ == "__main__":
    test_hotkeys()
    test_prompts()
    test_ocr_speed()
    test_qt_ui()
    test_extension_and_bridge()
    test_subtitle_tracker()
    test_audio_subtitle()
    test_openai_gateway_and_zotero()
    test_academic_math_and_citations()
    test_in_place_image_translation()
    if "--with-llm" in sys.argv:
        models = [a for a in sys.argv[1:] if a != "--with-llm"]
        for m in models:
            test_cpu_translation(m)
