"""Standalone CLI speed benchmark for SciLocalTranslate.

Usage:
    .venv\\Scripts\\python.exe benchmark.py          # benchmark default model
    .venv\\Scripts\\python.exe benchmark.py --cpu    # CPU-only (zero VRAM)
    .venv\\Scripts\\python.exe benchmark.py --all    # compare all installed models
"""
from __future__ import annotations

import argparse

from app.benchmark_dialog import format_markdown_report, run_model_benchmark, run_ocr_benchmark
from app.config import AppConfig
from app.ocr_engine import LocalOCREngine
from app.translator import OllamaTranslator


def main() -> int:
    parser = argparse.ArgumentParser(description="SciLocalTranslate Speed Benchmark")
    parser.add_argument("--cpu", action="store_true", help="Force CPU-only inference (num_gpu=0)")
    parser.add_argument("--all", action="store_true", help="Benchmark all installed non-embedding models")
    parser.add_argument("--model", type=str, default="", help="Benchmark a specific model ID")
    args = parser.parse_args()

    cfg = AppConfig.load()
    tr = OllamaTranslator(
        base_url=cfg.ollama_url,
        backend=cfg.backend,
        openai_base_url=cfg.openai_base_url,
        openai_api_key=cfg.openai_api_key,
    )
    ocr = LocalOCREngine()
    cpu_only = args.cpu or cfg.cpu_only

    print("Running offline RapidOCR benchmark...")
    ocr_ms = run_ocr_benchmark(ocr)
    print(f"  RapidOCR (CPU): {ocr_ms:.0f} ms\n")

    if args.model:
        models = [args.model]
    elif args.all:
        models = [m for m in tr.list_models() if "embed" not in m.lower()] or [cfg.default_model]
    else:
        models = [cfg.default_model]

    entries = []
    for m in models:
        print(f"Benchmarking {m} ({'CPU' if cpu_only else cfg.backend})...")
        e = run_model_benchmark(tr, m, cpu_only=cpu_only, keep_alive="0s" if cpu_only else cfg.keep_alive)
        entries.append(e)

    print("\n" + format_markdown_report(ocr_ms, entries))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
