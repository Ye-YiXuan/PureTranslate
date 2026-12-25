from __future__ import annotations

import base64
import io
import json
import re
import time
from dataclasses import dataclass
from typing import Callable, Generator, List, Optional, Tuple

import httpx
from PIL import Image

from .config import infer_model_style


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


def build_prompt(
    text: str,
    model_id: str,
    target_lang: str,
    context_lines: Optional[List[str]] = None,
) -> Tuple[Optional[str], str]:
    """Return (system_prompt, user_prompt) optimized for the chosen model family."""
    src_code, tgt_code = resolve_language_pair(text, target_lang)
    src_en, src_iso, _ = LANG_INFO.get(src_code, ("English", "en", "英文"))
    tgt_en, tgt_iso, tgt_zh = LANG_INFO.get(tgt_code, ("Chinese", "zh-Hans", "中文"))
    style = infer_model_style(model_id)
    ctx_block = "\n".join(c.strip() for c in (context_lines or []) if c.strip())

    if style == "hymt":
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
        # Official TranslateGemma prompt format (two blank lines before source text)
        user_prompt = (
            f"You are a professional {src_en} ({src_iso}) to {tgt_en} ({tgt_iso}) translator. "
            f"Your goal is to accurately convey the meaning and nuances of the original {src_en} text "
            f"while adhering to {tgt_en} grammar, vocabulary, and cultural sensitivities. "
            f"Produce only the {tgt_en} translation, without any additional explanations or commentary. "
            f"Please translate the following {src_en} text into {tgt_en}:\n\n\n"
            f"{text}"
        )
        return None, user_prompt

    # Generic LLM (Qwen3.5, Gemma4, etc.)
    if ctx_block:
        system_prompt = (
            f"你是一名专业精准的字幕翻译引擎。参考前文语境，将最新一句准确自然地翻译为{tgt_zh}（{tgt_en}）。"
            "严格要求：只输出最新一句的译文，绝不翻译前文，不要任何解释、前言或引号。\n"
            f"前文参考：\n{ctx_block}"
        )
    else:
        system_prompt = (
            f"你是一名专业精准的翻译引擎。请将用户输入准确自然地翻译为{tgt_zh}（{tgt_en}）。"
            "严格要求：只输出最终译文，保留专有名词/代码标识符/数字格式，不要任何解释、前言或引号。"
        )
    return system_prompt, text


def build_vlm_prompt(target_lang: str) -> str:
    if target_lang == "auto":
        tgt_desc = "简体中文（若图片主要是中文则译为英文）"
    else:
        tgt_desc = LANG_INFO.get(target_lang, ("Chinese", "zh-Hans", "简体中文"))[2]
    return (
        f"请直接识别图片中的所有文字并将其准确翻译为{tgt_desc}。"
        "要求：只输出最终译文，保持清晰分段与公式/代码原样，不要输出多余说明。"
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


class OllamaTranslator:
    def __init__(self, base_url: str = "http://127.0.0.1:11434") -> None:
        self.base_url = base_url.rstrip("/")

    def list_models(self, timeout: float = 3.0) -> List[str]:
        try:
            with httpx.Client(timeout=timeout) as client:
                r = client.get(f"{self.base_url}/api/tags")
                r.raise_for_status()
                data = r.json()
                return [m["name"] for m in data.get("models", []) if "name" in m]
        except Exception:
            return []

    def list_running_models(self, timeout: float = 3.0) -> List[str]:
        try:
            with httpx.Client(timeout=timeout) as client:
                r = client.get(f"{self.base_url}/api/ps")
                r.raise_for_status()
                data = r.json()
                return [m["name"] for m in data.get("models", []) if "name" in m]
        except Exception:
            return []

    def unload_all_models(self, model_names: Optional[List[str]] = None) -> int:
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
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        sys_prompt, user_prompt = build_prompt(text, model_id, target_lang, context_lines=context_lines)
        messages = []
        if sys_prompt:
            messages.append({"role": "system", "content": sys_prompt})
        messages.append({"role": "user", "content": user_prompt})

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
        # Only pass think=False to models that support thinking (e.g. Qwen3/3.5, DeepSeek)
        if style == "llm":
            payload["think"] = False

        yield from self._stream_chat(payload, should_cancel=should_cancel)

    def translate_image_stream(
        self,
        image: Image.Image,
        model_id: str,
        target_lang: str = "auto",
        cpu_only: bool = False,
        keep_alive: str = "10m",
        should_cancel: Optional[Callable[[], bool]] = None,
    ) -> Generator[Tuple[str, Optional[StreamMetrics]], None, None]:
        b64 = pil_to_base64_png(image)
        prompt = build_vlm_prompt(target_lang)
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

        yield from self._stream_chat(payload, should_cancel=should_cancel)

    def _stream_chat(
        self,
        payload: dict,
        should_cancel: Optional[Callable[[], bool]] = None,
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
