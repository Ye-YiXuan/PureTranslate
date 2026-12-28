"""CPU-safe model warmup & verification script (never touches GPU VRAM)."""
from __future__ import annotations

import sys
import time
from PIL import Image, ImageDraw, ImageFont

from app.ocr_engine import LocalOCREngine
from app.translator import OllamaTranslator


def main() -> int:
    print("1) Checking & pre-downloading offline RapidOCR (CPU ONNX) models...")
    img = Image.new("RGB", (680, 120), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 28)
    except Exception:
        font = ImageFont.load_default()
    draw.text((24, 38), "Local Screen Translator Ready! 本地取屏翻译就绪", fill=(0, 0, 0), font=font)

    ocr = LocalOCREngine()
    t0 = time.perf_counter()
    ocr.load()
    t_load = (time.perf_counter() - t0) * 1000.0
    res = ocr.recognize(img)
    boxes, cls_ms = ocr.recognize_boxes(img, use_cls=True)
    print(f"   OCR loaded in {t_load:.0f} ms, inference in {res.elapsed_ms:.0f} ms (cls={cls_ms:.0f} ms, boxes={len(boxes)})")
    print(f"   OCR output: {res.text!r}")

    print("\n2) Checking Ollama installed models (read-only, no VRAM usage)...")
    tr = OllamaTranslator()
    models = tr.list_models()
    if models:
        for m in models:
            print(f"   - {m}")
    else:
        print("   [WARN] Ollama API not reachable at http://127.0.0.1:11434")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
