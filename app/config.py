from __future__ import annotations

import json
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Dict, List

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = PROJECT_ROOT / "config.json"


@dataclass
class ModelPreset:
    id: str
    label: str
    short_label: str
    style: str  # "hymt" | "translategemma" | "llm"
    supports_vision: bool = False
    note: str = ""


BUILTIN_PRESETS: List[ModelPreset] = [
    ModelPreset(
        id="hy-mt1.5:1.8b",
        label="HY-MT1.5 1.8B (极速专用翻译)",
        short_label="HY-MT 1.8B",
        style="hymt",
        supports_vision=False,
        note="腾讯混元 1.8B 专用翻译，约 1.1GB，极快且原生支持术语干预与上下文",
    ),
    ModelPreset(
        id="translategemma:4b",
        label="TranslateGemma 4B (Google 精准翻译)",
        short_label="Gemma 4B",
        style="translategemma",
        supports_vision=False,
        note="Google 55 语种专用翻译模型，约 2.5GB，译文自然准确",
    ),
    ModelPreset(
        id="qwen3.5:4b",
        label="Qwen3.5 4B (通用/看图直译)",
        short_label="Qwen3.5 4B",
        style="llm",
        supports_vision=True,
        note="约 3.4GB，已关闭思考模式，支持图文直译",
    ),
    ModelPreset(
        id="huihui_ai/qwen3.5-abliterated:9b",
        label="Qwen3.5 9B (高质量长文)",
        short_label="Qwen3.5 9B",
        style="llm",
        supports_vision=True,
        note="约 6.6GB，适合显存空闲时的长难句/学术翻译",
    ),
    ModelPreset(
        id="gemma4:e4b",
        label="Gemma4 E4B (多模态备用)",
        short_label="Gemma4 E4B",
        style="llm",
        supports_vision=True,
        note="约 9.6GB，显存充足时可用",
    ),
]


TARGET_LANGUAGES = [
    ("auto", "自动"),
    ("zh", "中文"),
    ("en", "EN"),
    ("ja", "日文"),
    ("ko", "韩文"),
]


TRANSLATION_STYLES = [
    ("default", "默认自然"),
    ("academic", "学术论文（保留关键英文术语）"),
    ("casual", "影视/游戏口语自然"),
]


@dataclass
class AppConfig:
    backend: str = "ollama"                      # "ollama" | "openai"
    ollama_url: str = "http://127.0.0.1:11434"
    openai_base_url: str = "http://127.0.0.1:1234/v1"
    openai_api_key: str = ""
    default_model: str = "hy-mt1.5:1.8b"
    vlm_model: str = "qwen3.5:4b"
    target_lang: str = "auto"
    translation_style: str = "default"           # "default" | "academic" | "casual" | custom text
    glossary: Dict[str, str] = field(default_factory=dict)
    cpu_only: bool = False
    vlm_mode: bool = False
    auto_pin: bool = True
    overlay_on_snip: bool = False
    theme: str = "light"                         # "light" | "dark"
    ui_language: str = "auto"                    # "auto" | "zh" | "en"
    font_size: int = 14
    opacity: float = 0.96
    subtitle_interval_ms: int = 450
    subtitle_font_size: int = 20
    subtitle_opacity: float = 0.88
    subtitle_bilingual: bool = False
    subtitle_context: bool = True
    subtitle_theme: str = "cinema"               # "cinema" | "paper"
    asr_model: str = "base"                      # "base" | "small" | "large-v3-turbo"
    asr_language: str = "auto"                   # "auto" | "en" | "ja" | "ko" | "zh"
    asr_device: str = "auto"                     # "auto" or exact WASAPI loopback device name
    asr_models_dir: str = ""                     # Optional custom local faster-whisper cache directory
    keep_alive: str = "10m"
    auto_copy_translation: bool = False
    hotkeys: Dict[str, str] = field(
        default_factory=lambda: {
            "snip_translate": "Alt+Q",
            "snip_ocr": "Alt+W",
            "clipboard_translate": "Alt+E",
            "realtime_subtitle": "Alt+R",
            "audio_subtitle": "Alt+A",
        }
    )

    @classmethod
    def load(cls, path: Path = CONFIG_PATH) -> "AppConfig":
        if not path.exists():
            cfg = cls()
            cfg.save(path)
            return cfg
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            cfg = cls()
            for key, val in raw.items():
                if key == "hotkeys" and isinstance(val, dict):
                    cfg.hotkeys.update(val)
                elif key == "glossary" and isinstance(val, dict):
                    cfg.glossary = {str(k): str(v) for k, v in val.items() if str(k).strip()}
                elif hasattr(cfg, key):
                    setattr(cfg, key, val)
            return cfg
        except Exception:
            return cls()

    def save(self, path: Path = CONFIG_PATH) -> None:
        path.write_text(
            json.dumps(asdict(self), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )


def infer_model_style(model_id: str) -> str:
    lower = model_id.lower()
    if "hy-mt" in lower or "hymt" in lower:
        return "hymt"
    if "translategemma" in lower:
        return "translategemma"
    return "llm"
