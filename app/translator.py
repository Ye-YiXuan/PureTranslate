from __future__ import annotations

import base64
import io
import json
import re
import time
from dataclasses import dataclass
from typing import Callable, Dict, Generator, List, Optional, Tuple

import httpx
from PIL import Image

from .config import infer_model_style, resolve_style_prompt
from .stream_guard import RepetitionGuard


_HAN_RE = re.compile(r"[\u4e00-\u9fff]")
_KANA_RE = re.compile(r"[\u3040-\u30ff]")
_HANGUL_RE = re.compile(r"[\uac00-\ud7af]")
_LATIN_RE = re.compile(r"[A-Za-z]")


LANG_INFO = {
    "zh": ("Chinese", "zh-Hans", "中文"),
    "en": ("English", "en", "英语"),
    "ja": ("Japanese", "ja", "日语"),
    "ko": ("Korean", "ko", "韩语"),
}


STYLE_INSTRUCTIONS = {
    "default": "",
    "academic": "译文保持学术论文严谨风格，关键专业术语首次出现时可在中文后括号保留英文原词。",
    "casual": "译文自然口语化，贴合影视字幕与游戏对话语气，避免生硬书面腔。",
}


def detect_source_language(text: str) -> str:
    """Lightweight offline language heuristic for auto-routing."""
    kana = len(_KANA_RE.findall(text))
    hangul = len(_HANGUL_RE.findall(text))
    han = len(_HAN_RE.findall(text))
    latin = len(_LATIN_RE.findall(text))

    if kana >= 2:
        return "ja"
    if hangul >= 2:
        return "ko"
    if han > 0 and han >= latin * 0.35:
        return "zh"
    return "en"


def resolve_language_pair(text: str, target_lang: str) -> Tuple[str, str]:
    src = detect_source_language(text)
    if target_lang == "auto":
        tgt = "en" if src == "zh" else "zh"
    else:
        tgt = target_lang
    return src, tgt


def match_glossary_terms(text: str, glossary: Optional[Dict[str, str]]) -> List[Tuple[str, str]]:
    """Return glossary entries that actually appear in the input text (case-insensitive)."""
    if not glossary or not text:
        return []
    low = text.lower()
    matched: List[Tuple[str, str]] = []
    for src, tgt in glossary.items():
        s = src.strip()
        t = tgt.strip()
        if s and t and s.lower() in low:
            matched.append((s, t))
    return matched[:12]


def build_prompt(
    text: str,
    model_id: str,
    target_lang: str,
    context_lines: Optional[List[str]] = None,
    glossary: Optional[Dict[str, str]] = None,
    translation_style: str = "default",
    custom_styles: Optional[Dict[str, str]] = None,
) -> Tuple[Optional[str], str]:
    """Return (system_prompt, user_prompt) optimized for the chosen model family."""
    src_code, tgt_code = resolve_language_pair(text, target_lang)
    src_en, src_iso, _ = LANG_INFO.get(src_code, ("English", "en", "英语"))
    tgt_en, tgt_iso, tgt_zh = LANG_INFO.get(tgt_code, ("Chinese", "zh-Hans", "中文"))
    style = infer_model_style(model_id)
    ctx_block = "\n".join(c.strip() for c in (context_lines or []) if c.strip())
    terms = match_glossary_terms(text, glossary)

    if style == "hymt":
        # Official Tencent HY-MT1.5 terminology intervention prompt
        if terms and (tgt_code == "zh" or src_code == "zh"):
            term_lines = "\n".join(f"{s} 翻译成 {t}" for s, t in terms)
            user_prompt = (
                f"参考下面的翻译：\n{term_lines}\n\n"
                f"将以下文本翻译为{tgt_zh}，注意只需要输出翻译后的结果，不要额外解释：\n"
                f"{text}"
            )
            return None, user_prompt
        if ctx_block and (tgt_code == "zh" or src_code == "zh"):
            # Official Tencent HY-MT1.5 contextual subtitle prompt
            user_prompt = (
                f"{ctx_block}\n"
                f"参考上面的信息，把下面的文本翻译成{tgt_zh}，注意不需要翻译上文，也不要额外解释：\n"
                f"{text}"
            )
            return None, user_prompt
        if tgt_code == "zh" or src_code == "zh":
            user_prompt = (
                f"将以下文本翻译为{tgt_zh}，注意只需要输出翻译后的结果，不要额外解释：\n\n"
                f"{text}"
            )
        else:
            user_prompt = (
                f"Translate the following segment into {tgt_en}, without additional explanation.\n\n"
                f"{text}"
            )
        return None, user_prompt

    if style == "translategemma":
        user_prompt = (
            f"You are a professional {src_en} ({src_iso}) to {tgt_en} ({tgt_iso}) translator. "
            f"Your goal is to accurately convey the meaning and nuances of the original {src_en} text "
            f"while adhering to {tgt_en} grammar, vocabulary, and cultural sensitivities. "
            f"Produce only the {tgt_en} translation, without any additional explanations or commentary. "
            f"Please translate the following {src_en} text into {tgt_en}:\n\n\n"
            f"{text}"
        )
        return None, user_prompt

    # Generic LLM (Qwen3.5, Gemma4, OpenAI-compatible LM Studio / llama.cpp / vLLM)
    extra_parts: List[str] = []
    style_hint = resolve_style_prompt(translation_style, custom_styles)
    if style_hint:
        extra_parts.append(style_hint)
    if terms:
        term_str = "；".join(f"{s} -> {t}" for s, t in terms)
        extra_parts.append(f"必须严格遵循以下术语对照：{term_str}。")
    if ctx_block:
        extra_parts.append(f"前文参考（仅用于理解语境，不要翻译前文）：\n{ctx_block}")

    extra_block = ("\n" + "\n".join(extra_parts)) if extra_parts else ""
    system_prompt = (
        f"你是一名专业精准的翻译引擎。请将用户输入准确自然地翻译为{tgt_zh}（{tgt_en}）。"
        "严格要求：只输出最终译文，保留专有名词/代码标识符/数字格式，不要任何解释、前言或多余引号；"
        "若原文含独立数学公式，请独占一行使用 $$...$$（若带公式编号如 (7)，写在 $$...$$ 末尾的 \\tag{7} 中，不要把编号混入中文句子）；行内变量才使用 $...$。"
        f"{extra_block}"
    )
    return system_prompt, text


def build_vlm_prompt(target_lang: str, extract_latex_only: bool = False) -> str:
    if extract_latex_only:
        return (
            "请精准识别图片中的所有数学公式并直接输出为标准 LaTeX 格式。"
            "严格要求：独立公式独占一行使用 $$...$$（如有编号如 (7) 请写成 \\tag{7}），行内公式使用 $...$；"
            "若包含多个公式请逐行清晰列出；只输出 LaTeX 公式本身，不要任何解释或多余文字。"
        )
    if target_lang == "auto":
        tgt_desc = "简体中文（若图片主要是中文则译为英语）"
    else:
        tgt_desc = LANG_INFO.get(target_lang, ("Chinese", "zh-Hans", "中文"))[2]
    return (
        f"请直接识别图片中的所有文字与数学公式，并将文字准确翻译为{tgt_desc}。"
        "严格要求：只输出最终译文与公式，保持清晰分段；独立数学公式必须独占一行并用标准 LaTeX $$...$$ 表示"
        "（若带公式编号如 (7) 请写在 $$...$$ 末尾的 \\tag{7} 中，不要混入中文正文），行内符号使用 $...$；不要输出多余说明。"
    )


def pil_to_base64_png(image: Image.Image, max_side: int = 1600) -> str:
    img = image.convert("RGB")
    w, h = img.size
    if max(w, h) > max_side:
        scale = max_side / float(max(w, h))
        img = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


@dataclass
class StreamMetrics:
    ttft_ms: float = 0.0
    total_ms: float = 0.0
    tokens: int = 0
    aborted_repetition: bool = False
    abort_reason: str = ""
    clean_text: str = ""

    @property
    def tokens_per_sec(self) -> float:
        if self.tokens <= 0 or self.total_ms <= 0:
            return 0.0
        # Prefer decode rate after TTFT when available; fallback to overall rate
        gen_s = max(0.05, (self.total_ms - self.ttft_ms) / 1000.0) if self.total_ms > self.ttft_ms else self.total_ms / 1000.0
        return self.tokens / gen_s


class OllamaTranslator:
    """Unified local translation client supporting Ollama & OpenAI-compatible servers (LM Studio, llama.cpp, vLLM)."""

    def __init__(
        self,
        base_url: str = "http://127.0.0.1:11434",
        backend: str = "ollama",
        openai_base_url: str = "http://127.0.0.1:1234/v1",
        openai_api_key: str = "",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.backend = backend
        self.openai_base_url = openai_base_url.rstrip("/")
        self.openai_api_key = openai_api_key

    def update_endpoints(
        self,
        backend: str,
        ollama_url: str,
        openai_base_url: str,
        openai_api_key: str,
    ) -> None:
        self.backend = backend
        self.base_url = ollama_url.rstrip("/")
        self.openai_base_url = openai_base_url.rstrip("/")
        self.openai_api_key = openai_api_key

    def _openai_headers(self) -> Dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.openai_api_key:
            headers["Authorization"] = f"Bearer {self.openai_api_key}"
        return headers

    def list_models(self, timeout: float = 3.0) -> List[str]:
        if self.backend == "openai":
            try:
                with httpx.Client(timeout=timeout) as client:
                    r = client.get(f"{self.openai_base_url}/models", headers=self._openai_headers())
                    r.raise_for_status()
                    data = r.json()
                    return [m["id"] for m in data.get("data", []) if "id" in m]
            except Exception:
                return []
        try:
            with httpx.Client(timeout=timeout) as client:
                r = client.get(f"{self.base_url}/api/tags")
                r.raise_for_status()
                data = r.json()
                return [m["name"] for m in data.get("models", []) if "name" in m]
        except Exception:
            return []

    def list_running_models(self, timeout: float = 3.0) -> List[str]:
        if self.backend != "ollama":
            return []
        try:
            with httpx.Client(timeout=timeout) as client:
                r = client.get(f"{self.base_url}/api/ps")
                r.raise_for_status()
                data = r.json()
                return [m["name"] for m in data.get("models", []) if "name" in m]
        except Exception:
            return []

    def unload_all_models(self, model_names: Optional[List[str]] = None) -> int:
        if self.backend != "ollama":
            return 0
        targets = model_names if model_names is not None else self.list_running_models()
        unloaded = 0
        with httpx.Client(timeout=10.0) as client:
            for name in targets:
                try:
                    client.post(
                        f"{self.base_url}/api/generate",
                        json={"model": name, "prompt": "", "keep_alive": 0, "stream": False},
                    )
                    unloaded += 1
                except Exception:
                    pass
        return unloaded

    def translate_stream(
        self,
        text: str,
        model_id: str,
        target_lang: str = "auto",
        cpu_only: bool = False,
        keep_alive: str = "10m",
        should_cancel: Optional[Callable[[], bool]] = None,
        context_lines: Optional[List[str]] = None,
        glossary: Optional[Dict[str, str]] = None,
        translation_style: str = "default",
        custom_styles: Optional[Dict[str, str]] = None,
        enable_repetition_guard: bool = True,
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        sys_prompt, user_prompt = build_prompt(
            text,
            model_id,
            target_lang,
            context_lines=context_lines,
            glossary=glossary,
            translation_style=translation_style,
            custom_styles=custom_styles,
        )
        messages = []
        if sys_prompt:
            messages.append({"role": "system", "content": sys_prompt})
        messages.append({"role": "user", "content": user_prompt})
        guard = RepetitionGuard(text) if enable_repetition_guard else None

        if self.backend == "openai":
            payload = {
                "model": model_id,
                "messages": messages,
                "stream": True,
                "temperature": 0.2,
            }
            yield from self._stream_openai_chat(payload, should_cancel=should_cancel, guard=guard)
            return

        style = infer_model_style(model_id)
        if style == "hymt":
            options = {
                "temperature": 0.3,
                "top_k": 20,
                "top_p": 0.6,
                "repeat_penalty": 1.05,
            }
        else:
            options = {
                "temperature": 0.1,
                "top_p": 0.9,
            }
        if cpu_only:
            options["num_gpu"] = 0

        payload = {
            "model": model_id,
            "messages": messages,
            "stream": True,
            "keep_alive": keep_alive,
            "options": options,
        }
        if style == "llm":
            payload["think"] = False

        yield from self._stream_ollama_chat(payload, should_cancel=should_cancel, guard=guard)

    def translate_image_stream(
        self,
        image: Image.Image,
        model_id: str,
        target_lang: str = "auto",
        cpu_only: bool = False,
        keep_alive: str = "10m",
        should_cancel: Optional[Callable[[], bool]] = None,
        extract_latex_only: bool = False,
        enable_repetition_guard: bool = True,
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        b64 = pil_to_base64_png(image)
        prompt = build_vlm_prompt(target_lang, extract_latex_only=extract_latex_only)
        guard = RepetitionGuard("") if enable_repetition_guard else None

        if self.backend == "openai":
            payload = {
                "model": model_id,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
                        ],
                    }
                ],
                "stream": True,
                "temperature": 0.1,
            }
            yield from self._stream_openai_chat(payload, should_cancel=should_cancel, guard=guard)
            return

        options = {
            "temperature": 0.1,
            "top_p": 0.9,
        }
        if cpu_only:
            options["num_gpu"] = 0

        payload = {
            "model": model_id,
            "messages": [
                {
                    "role": "user",
                    "content": prompt,
                    "images": [b64],
                }
            ],
            "stream": True,
            "think": False,
            "keep_alive": keep_alive,
            "options": options,
        }
        yield from self._stream_ollama_chat(payload, should_cancel=should_cancel, guard=guard)

    def _stream_ollama_chat(
        self,
        payload: dict,
        should_cancel: Optional[Callable[[], bool]] = None,
        guard: Optional[RepetitionGuard] = None,
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        t0 = time.perf_counter()
        metrics = StreamMetrics()
        first_token = True

        with httpx.Client(timeout=httpx.Timeout(connect=5.0, read=120.0, write=30.0, pool=5.0)) as client:
            with client.stream("POST", f"{self.base_url}/api/chat", json=payload) as resp:
                if resp.status_code != 200:
                    body = resp.read().decode("utf-8", errors="ignore")
                    raise RuntimeError(f"Ollama HTTP {resp.status_code}: {body[:300]}")
                for line in resp.iter_lines():
                    if should_cancel and should_cancel():
                        break
                    if not line:
                        continue
                    chunk = json.loads(line)
                    msg = chunk.get("message") or {}
                    content = msg.get("content") or ""
                    if content:
                        if first_token:
                            metrics.ttft_ms = (time.perf_counter() - t0) * 1000.0
                            first_token = False
                        metrics.tokens += 1
                        if guard is not None:
                            gres = guard.feed(content)
                            if gres.triggered:
                                metrics.aborted_repetition = True
                                metrics.abort_reason = gres.reason
                                metrics.clean_text = gres.clean_text
                                break
                        yield content, None
                    if chunk.get("done"):
                        metrics.total_ms = (time.perf_counter() - t0) * 1000.0
                        eval_count = chunk.get("eval_count")
                        if isinstance(eval_count, int) and eval_count > 0:
                            metrics.tokens = eval_count
                        yield "", metrics
                        return

        metrics.total_ms = (time.perf_counter() - t0) * 1000.0
        yield "", metrics

    def _stream_openai_chat(
        self,
        payload: dict,
        should_cancel: Optional[Callable[[], bool]] = None,
        guard: Optional[RepetitionGuard] = None,
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        t0 = time.perf_counter()
        metrics = StreamMetrics()
        first_token = True

        with httpx.Client(timeout=httpx.Timeout(connect=5.0, read=120.0, write=30.0, pool=5.0)) as client:
            with client.stream(
                "POST",
                f"{self.openai_base_url}/chat/completions",
                headers=self._openai_headers(),
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    body = resp.read().decode("utf-8", errors="ignore")
                    raise RuntimeError(f"OpenAI API HTTP {resp.status_code}: {body[:300]}")
                for line in resp.iter_lines():
                    if should_cancel and should_cancel():
                        break
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    chunk = json.loads(raw)
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    content = delta.get("content") or ""
                    if content:
                        if first_token:
                            metrics.ttft_ms = (time.perf_counter() - t0) * 1000.0
                            first_token = False
                        metrics.tokens += 1
                        if guard is not None:
                            gres = guard.feed(content)
                            if gres.triggered:
                                metrics.aborted_repetition = True
                                metrics.abort_reason = gres.reason
                                metrics.clean_text = gres.clean_text
                                break
                        yield content, None

        metrics.total_ms = (time.perf_counter() - t0) * 1000.0
        yield "", metrics
