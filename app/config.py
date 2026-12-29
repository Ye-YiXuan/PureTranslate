from __future__ import annotations

import json
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Dict, List

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = PROJECT_ROOT / "config.json"
PRIVATE_DATA_DIR = PROJECT_ROOT / ".scilocaltranslate"
LEGACY_PRIVATE_DATA_DIR = PROJECT_ROOT / ".puretranslate"
HISTORY_PATH = PRIVATE_DATA_DIR / "history.json"


@dataclass
class ModelPreset:
    id: str
    style: str  # "hymt" | "translategemma" | "llm"
    supports_vision: bool = False


BUILTIN_PRESETS: List[ModelPreset] = [
    ModelPreset(id="hy-mt1.5:1.8b", style="hymt", supports_vision=False),
    ModelPreset(id="translategemma:4b", style="translategemma", supports_vision=False),
    ModelPreset(id="qwen3.5:4b", style="llm", supports_vision=True),
    ModelPreset(id="huihui_ai/qwen3.5-abliterated:9b", style="llm", supports_vision=True),
    ModelPreset(id="gemma4:e4b", style="llm", supports_vision=True),
]


TARGET_LANGUAGES = [
    ("auto", "自动"),
    ("zh", "中文"),
    ("en", "EN"),
    ("ja", "日文"),
    ("ko", "韩文"),
]


BUILTIN_STYLES: Dict[str, Dict[str, str]] = {
    "default": {
        "zh": "默认直译",
        "en": "Default",
        "prompt": "",
    },
    "academic": {
        "zh": "学术论文",
        "en": "Academic",
        "prompt": "保持学术论文严谨风格，关键专业术语首次出现时在中文后括号保留英文原词。",
    },
    "tech": {
        "zh": "技术文档",
        "en": "Tech / Code",
        "prompt": "保持技术文档简洁干练风格，代码、参数名、API、CLI 命令与专有名词保留英文原样。",
    },
    "casual": {
        "zh": "影视/游戏口语",
        "en": "Game / Casual",
        "prompt": "译成自然、干脆、有画面感的中文口语与游戏/影视台词风格，彻底去除翻译腔。",
    },
}


HISTORY_LIMIT_OPTIONS = [50, 100, 500, 1000]

THEME_PRESETS: Dict[str, Dict[str, str]] = {
    "light": {
        "zh": "温润纸白",
        "en": "Warm Paper",
        "bg": "rgba(250, 250, 248, 250)",
        "hex_bg": "#fafaf8",
        "border": "rgba(15, 23, 42, 24)",
        "text": "#24292f",
        "muted": "#8b949e",
        "side_bg": "rgba(242, 244, 247, 235)",
        "side_text": "#4b5563",
        "is_dark": "0",
    },
    "pure": {
        "zh": "纯白极简",
        "en": "Pure White",
        "bg": "rgba(255, 255, 255, 252)",
        "hex_bg": "#ffffff",
        "border": "rgba(15, 23, 42, 22)",
        "text": "#111827",
        "muted": "#6b7280",
        "side_bg": "rgba(248, 250, 252, 242)",
        "side_text": "#374151",
        "is_dark": "0",
    },
    "sepia": {
        "zh": "护眼米黄",
        "en": "Warm Sepia",
        "bg": "rgba(247, 241, 227, 250)",
        "hex_bg": "#f7f1e3",
        "border": "rgba(120, 96, 62, 34)",
        "text": "#3b2f23",
        "muted": "#8a7965",
        "side_bg": "rgba(239, 231, 212, 240)",
        "side_text": "#5c4b37",
        "is_dark": "0",
    },
    "dark": {
        "zh": "炭灰暗色",
        "en": "Charcoal Dark",
        "bg": "rgba(31, 32, 35, 246)",
        "hex_bg": "#1f2023",
        "border": "rgba(255, 255, 255, 24)",
        "text": "#e6e8ec",
        "muted": "#8e949f",
        "side_bg": "rgba(255, 255, 255, 9)",
        "side_text": "#c5c9d1",
        "is_dark": "1",
    },
    "oled": {
        "zh": "深夜纯黑",
        "en": "Midnight Black",
        "bg": "rgba(16, 17, 20, 250)",
        "hex_bg": "#101114",
        "border": "rgba(255, 255, 255, 28)",
        "text": "#f1f5f9",
        "muted": "#94a3b8",
        "side_bg": "rgba(255, 255, 255, 7)",
        "side_text": "#cbd5e1",
        "is_dark": "1",
    },
}


@dataclass
class AppConfig:
    backend: str = "ollama"                      # "ollama" | "openai"
    ollama_url: str = "http://127.0.0.1:11434"
    openai_base_url: str = "http://127.0.0.1:1234/v1"
    openai_api_key: str = ""
    default_model: str = "hy-mt1.5:1.8b"
    vlm_model: str = "qwen3.5:4b"
    target_lang: str = "auto"
    translation_style: str = "default"           # built-in key or key in custom_styles
    custom_styles: Dict[str, str] = field(default_factory=dict)  # {"医学文献": "译文遵循临床医学规范..."}
    glossary: Dict[str, str] = field(default_factory=dict)
    history_limit: int = 100                     # 50 | 100 | 500 | 1000
    cpu_only: bool = False
    vlm_mode: bool = False
    auto_pin: bool = True
    overlay_on_snip: bool = False
    theme: str = "light"                         # "light" | "pure" | "sepia" | "dark" | "oled"
    ui_language: str = "auto"                    # "auto" | "zh" | "en"
    font_family: str = "auto"                    # "auto" or installed CJK font family name
    latin_font_family: str = "auto"              # "auto" (same as CJK) or dedicated Latin/digit font
    font_size: int = 14
    line_height: float = 1.74                    # 1.30 ~ 2.40
    letter_spacing: float = 0.2                  # 0.0 ~ 3.0 px
    paragraph_spacing: int = 11                  # 0 ~ 28 px
    max_card_width: int = 560                    # 360 ~ 860 px
    pangu_spacing: bool = True                   # auto quarter-space between CJK and Latin/digits
    citation_mode: str = "hide"                  # "hide" | "dim" | "keep"
    render_markdown: bool = True                 # render Markdown + offline SVG LaTeX formulas
    image_preserve_abbreviations: bool = True    # keep domain acronyms (MLP/FFN/DNA/MRI...) untouched in-place
    image_font_scale: float = 1.0                # 0.70 ~ 1.40 scale factor for in-place image overlay text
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
    enable_repetition_guard: bool = True
    check_updates_on_startup: bool = False
    hotkeys: Dict[str, str] = field(
        default_factory=lambda: {
            "snip_translate": "Alt+Q",
            "clipboard_translate": "Alt+E",
            "snip_ocr": "",
            "realtime_subtitle": "",
            "audio_subtitle": "",
            "history": "",
            "snip_image_translate": "",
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
                elif key == "custom_styles" and isinstance(val, dict):
                    cfg.custom_styles = {str(k): str(v) for k, v in val.items() if str(k).strip()}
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


def resolve_style_prompt(style_key: str, custom_styles: Dict[str, str] | None = None) -> str:
    if custom_styles and style_key in custom_styles:
        return custom_styles[style_key].strip()
    if style_key in BUILTIN_STYLES:
        return BUILTIN_STYLES[style_key]["prompt"]
    return style_key if style_key != "default" else ""


def list_all_styles(custom_styles: Dict[str, str] | None, ui_lang: str = "zh") -> List[tuple[str, str]]:
    """Return [(style_key, display_label), ...] combining built-in and user custom styles."""
    lang_col = "zh" if ui_lang == "zh" else "en"
    out = [(k, meta[lang_col]) for k, meta in BUILTIN_STYLES.items()]
    for name in (custom_styles or {}).keys():
        if name not in BUILTIN_STYLES:
            out.append((name, name))
    return out
