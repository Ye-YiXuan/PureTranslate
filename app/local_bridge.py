"""Lightweight local HTTP OCR & OpenAI-compatible translation gateway (127.0.0.1:17432)."""
from __future__ import annotations

import base64
import io
import json
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from PIL import Image, ImageDraw, ImageFont

from . import __version__
from .config import AppConfig
from .history_store import HistoryStore
from .image_translator import ImageTranslationResult, InPlaceImageTranslator
from .ocr_engine import LocalOCREngine
from .rich_academic import strip_citations
from .translator import OllamaTranslator


_EMBED_RE = re.compile(r"embed|bge|nomic|mxbai|rerank", re.IGNORECASE)
_LANG_HINT_PATTERNS: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(zh[-_]?cn|zh[-_]?hans|simplified chinese|chinese)\b|简体中文|中文", re.IGNORECASE), "zh"),
    (re.compile(r"\b(en[-_]?us|en[-_]?gb|english)\b|英语|英文", re.IGNORECASE), "en"),
    (re.compile(r"\b(ja[-_]?jp|japanese)\b|日语|日文", re.IGNORECASE), "ja"),
    (re.compile(r"\b(ko[-_]?kr|korean)\b|韩语|韩文", re.IGNORECASE), "ko"),
]
_BOILERPLATE_PREFIX_RE = re.compile(
    r"^(?:please\s+)?(?:translate|render)\b[^\n]{0,140}(?:into|to)\s+[^\n:：]{1,40}[:：]\s*\n+",
    re.IGNORECASE,
)
_ZH_BOILERPLATE_PREFIX_RE = re.compile(
    r"^(?:请)?将以下[^\n]{0,60}翻译(?:为|成)[^\n:：]{1,30}[:：]\s*\n+",
)
_ZOTERO_FOLLOWS_RE = re.compile(
    r"(?:text\s+is\s+as\s+follows|as\s+follows|原文如下|文本如下)[:：]?\s*\U0001F524\s*(.*?)\s*\U0001F524",
    re.IGNORECASE | re.DOTALL,
)
_ZOTERO_PAIR_RE = re.compile(r"\U0001F524\s*(.*?)\s*\U0001F524", re.DOTALL)
_PLACEHOLDER_RE = re.compile(r"\{v\d+\}")


def _extract_message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: List[str] = []
        for item in content:
            if isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text", "")))
        return "\n".join(p for p in parts if p)
    return str(content or "")


def _infer_target_lang(system_text: str, user_text: str, explicit: str, default_lang: str) -> str:
    if explicit and explicit in ("auto", "zh", "en", "ja", "ko"):
        return explicit
    probe = f"{system_text}\n{user_text[:200]}"
    for pattern, code in _LANG_HINT_PATTERNS:
        if pattern.search(probe):
            return code
    return default_lang or "auto"


def _strip_translation_wrapper(text: str) -> str:
    """Unwrap common 'Translate the following text into X:' or Translate-for-Zotero 🔤...🔤 wrappers."""
    s = text.strip()
    m = _ZOTERO_FOLLOWS_RE.search(s)
    if m and m.group(1).strip():
        return m.group(1).strip()
    if s.count("\U0001F524") == 2:
        m2 = _ZOTERO_PAIR_RE.search(s)
        if m2 and m2.group(1).strip():
            return m2.group(1).strip()
    s2 = _BOILERPLATE_PREFIX_RE.sub("", s, count=1)
    if s2 != s:
        return s2.strip()
    s3 = _ZH_BOILERPLATE_PREFIX_RE.sub("", s, count=1)
    if s3 != s:
        return s3.strip()
    return s


def _parse_openai_translation_request(
    body: Dict[str, Any],
    config: Optional[AppConfig],
) -> Tuple[str, str, str, str, Optional[Dict[str, str]]]:
    """Return (source_text, model_id, target_lang, style_key, custom_styles_override)."""
    messages = body.get("messages") or []
    system_parts: List[str] = []
    user_parts: List[str] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role", "")).lower()
        txt = _extract_message_text(msg.get("content", ""))
        if not txt.strip():
            continue
        if role == "system":
            system_parts.append(txt.strip())
        elif role == "user":
            user_parts.append(txt.strip())

    system_text = "\n".join(system_parts)
    raw_user = user_parts[-1] if user_parts else ""
    source_text = _strip_translation_wrapper(raw_user)

    # Optional pre-translation academic citation stripping (preserves {v0} pdf2zh placeholders untouched)
    req_cite = str(body.get("citation_mode") or "").strip().lower()
    eff_cite = req_cite if req_cite in ("hide", "dim", "keep") else (
        getattr(config, "citation_mode", "hide") if config else "hide"
    )
    if eff_cite == "hide" and source_text:
        cleaned_cite, _hits = strip_citations(source_text)
        if cleaned_cite:
            source_text = cleaned_cite

    req_model = str(body.get("model") or "").strip()
    default_model = config.default_model if config else "hy-mt1.5:1.8b"
    if not req_model or req_model.lower() in ("auto", "scilocaltranslate", "puretranslate", "default"):
        model_id = default_model
    else:
        model_id = req_model

    explicit_lang = str(body.get("target_lang") or "").strip().lower()
    default_lang = config.target_lang if config else "auto"
    target_lang = _infer_target_lang(system_text, raw_user, explicit_lang, default_lang)

    req_style = str(body.get("scilocaltranslate_style") or body.get("puretranslate_style") or "").strip()
    style_key = req_style or (config.translation_style if config else "default")
    custom_styles: Optional[Dict[str, str]] = dict(config.custom_styles) if config else {}

    # Preserve pdf2zh-style formula placeholders ({v0}, {v1}, ...) when detected
    if _PLACEHOLDER_RE.search(source_text):
        base_hint = (
            custom_styles.get(style_key, "")
            if style_key in custom_styles
            else ""
        )
        placeholder_rule = "严格保留形如 {v0}、{v1} 的公式与标记占位符原样，不要翻译、删除或修改花括号编号。"
        merged_key = "__gateway_placeholder__"
        custom_styles[merged_key] = f"{base_hint} {placeholder_rule}".strip()
        style_key = merged_key

    return source_text, model_id, target_lang, style_key, custom_styles


def _render_result_pil_fallback(result: ImageTranslationResult) -> Image.Image:
    """Headless Pillow fallback renderer used only when no Qt main-thread renderer is attached."""
    canvas = result.clean_bg_image.copy()
    draw = ImageDraw.Draw(canvas)
    font_candidates = (
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    )
    for blk in result.blocks:
        if blk.skipped or blk.restore_original or not blk.translated_text.strip():
            continue
        x0, y0, x1, y1 = [int(round(v)) for v in blk.rect]
        px = max(10, min(42, int(round(blk.orig_line_height * 0.85))))
        font = None
        for fp in font_candidates:
            try:
                font = ImageFont.truetype(fp, px)
                break
            except Exception:
                continue
        if font is None:
            font = ImageFont.load_default()
        draw.text((x0 + 1, y0 + 1), blk.translated_text, fill=blk.fg_rgb, font=font)
    return canvas


class LocalOCRBridgeServer:
    """Local HTTP server providing OCR (/ocr), in-place image translation (/image_translate), and OpenAI (/v1/*)."""

    def __init__(
        self,
        ocr_engine: LocalOCREngine,
        host: str = "127.0.0.1",
        port: int = 17432,
        config: Optional[AppConfig] = None,
        translator: Optional[OllamaTranslator] = None,
        history: Optional[HistoryStore] = None,
        on_popup_request: Optional[Callable[[str, str, str], None]] = None,
        on_image_open_request: Optional[Callable[[Image.Image, str], None]] = None,
        image_translator: Optional[InPlaceImageTranslator] = None,
        render_image_fn: Optional[Callable[[ImageTranslationResult], Image.Image]] = None,
    ) -> None:
        self.ocr_engine = ocr_engine
        self.host = host
        self.port = port
        self.config = config
        self.translator = translator
        self.history = history
        self.on_popup_request = on_popup_request
        self.on_image_open_request = on_image_open_request
        self.image_translator = image_translator or (
            InPlaceImageTranslator(ocr_engine, translator) if translator is not None else None
        )
        self.render_image_fn = render_image_fn
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> bool:
        ocr = self.ocr_engine
        bridge = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format, *args):
                return

            def _cors_headers(self) -> None:
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

            def _send_json(self, status: int, payload: dict) -> None:
                raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self._cors_headers()
                self.end_headers()
                self.wfile.write(raw)

            def _read_json_body(self) -> Dict[str, Any]:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0:
                    return {}
                raw = self.rfile.read(length).decode("utf-8")
                data = json.loads(raw)
                return data if isinstance(data, dict) else {}

            def do_OPTIONS(self):
                self._send_json(200, {"ok": True})

            def do_GET(self):
                path = urlsplit(self.path).path.rstrip("/") or "/"
                if path == "/health":
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "service": "scilocaltranslate-bridge",
                            "version": __version__,
                            "openai_gateway": bridge.translator is not None,
                            "image_translate": bridge.image_translator is not None,
                            "image_open": bridge.on_image_open_request is not None,
                        },
                    )
                    return

                if path in ("/v1/models", "/models"):
                    now_ts = int(time.time())
                    models: List[str] = ["auto"]
                    if bridge.translator is not None:
                        for name in bridge.translator.list_models(timeout=3.0):
                            if not _EMBED_RE.search(name) and name not in models:
                                models.append(name)
                    if bridge.config and bridge.config.default_model not in models:
                        models.append(bridge.config.default_model)
                    self._send_json(
                        200,
                        {
                            "object": "list",
                            "data": [
                                {
                                    "id": m,
                                    "object": "model",
                                    "created": now_ts,
                                    "owned_by": "scilocaltranslate" if m == "auto" else "local",
                                }
                                for m in models
                            ],
                        },
                    )
                    return

                self._send_json(404, {"ok": False, "error": "not found"})

            def do_POST(self):
                path = urlsplit(self.path).path.rstrip("/") or "/"
                if path == "/ocr":
                    self._handle_ocr()
                    return
                if path == "/image_translate":
                    self._handle_image_translate()
                    return
                if path == "/image_open":
                    self._handle_image_open()
                    return
                if path == "/popup":
                    self._handle_popup()
                    return
                if path in ("/v1/chat/completions", "/chat/completions"):
                    self._handle_chat_completions()
                    return
                self._send_json(404, {"ok": False, "error": "not found"})

            def _handle_popup(self) -> None:
                if bridge.on_popup_request is None:
                    self._send_json(503, {"ok": False, "error": "desktop popup handler unavailable"})
                    return
                try:
                    body = self._read_json_body()
                    text = str(body.get("text") or "").strip()
                    if not text:
                        self._send_json(400, {"ok": False, "error": "empty text"})
                        return
                    model = str(body.get("model") or "").strip()
                    style = str(body.get("style") or "").strip()
                    bridge.on_popup_request(text, model, style)
                    self._send_json(200, {"ok": True})
                except Exception as e:
                    self._send_json(500, {"ok": False, "error": str(e)})

            def _handle_ocr(self) -> None:
                try:
                    body = self._read_json_body()
                    b64 = body.get("image_base64", "")
                    if "," in b64:
                        b64 = b64.split(",", 1)[1]
                    img = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")
                    res = ocr.recognize(img)
                    self._send_json(
                        200,
                        {"ok": True, "text": res.text, "elapsed_ms": round(res.elapsed_ms, 1)},
                    )
                except Exception as e:
                    self._send_json(500, {"ok": False, "error": str(e)})

            def _handle_image_translate(self) -> None:
                if bridge.image_translator is None:
                    self._send_json(503, {"ok": False, "error": "image translator unavailable"})
                    return
                try:
                    body = self._read_json_body()
                    b64 = str(body.get("image_base64") or "")
                    if "," in b64:
                        b64 = b64.split(",", 1)[1]
                    if not b64:
                        self._send_json(400, {"ok": False, "error": "missing image_base64"})
                        return
                    img = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")
                    cfg = bridge.config or AppConfig()
                    req_model = str(body.get("model") or "").strip()
                    model_id = (
                        cfg.default_model
                        if (not req_model or req_model.lower() in ("auto", "default"))
                        else req_model
                    )
                    target_lang = str(body.get("target_lang") or cfg.target_lang)
                    preserve_abbr = (
                        bool(body["preserve_abbreviations"])
                        if "preserve_abbreviations" in body
                        else cfg.image_preserve_abbreviations
                    )
                    res = bridge.image_translator.translate_image(
                        image=img,
                        config=cfg,
                        model_id=model_id,
                        target_lang=target_lang,
                        preserve_abbreviations=preserve_abbr,
                    )
                    rendered = (
                        bridge.render_image_fn(res)
                        if bridge.render_image_fn is not None
                        else _render_result_pil_fallback(res)
                    )
                    buf = io.BytesIO()
                    rendered.save(buf, format="PNG")
                    out_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                    active_blocks = res.active_blocks()
                    skipped_count = max(0, len(res.blocks) - len(active_blocks))
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "image_base64": out_b64,
                            "model": res.model_id,
                            "blocks": res.to_metadata_list(),
                            "translated_count": len(active_blocks),
                            "skipped_count": skipped_count,
                            "ocr_ms": round(res.ocr_ms, 1),
                            "inpaint_ms": round(res.inpaint_ms, 1),
                            "translate_ms": round(res.translate_ms, 1),
                        },
                    )
                except Exception as e:
                    self._send_json(500, {"ok": False, "error": str(e)})

            def _handle_image_open(self) -> None:
                if bridge.on_image_open_request is None:
                    self._send_json(503, {"ok": False, "error": "desktop image window handler unavailable"})
                    return
                try:
                    body = self._read_json_body()
                    b64 = str(body.get("image_base64") or "")
                    if "," in b64:
                        b64 = b64.split(",", 1)[1]
                    if not b64:
                        self._send_json(400, {"ok": False, "error": "missing image_base64"})
                        return
                    img = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")
                    model = str(body.get("model") or "").strip()
                    bridge.on_image_open_request(img, model)
                    self._send_json(200, {"ok": True})
                except Exception as e:
                    self._send_json(500, {"ok": False, "error": str(e)})

            def _handle_chat_completions(self) -> None:
                if bridge.translator is None:
                    self._send_json(
                        503,
                        {"error": {"message": "Translation gateway not initialized", "type": "service_unavailable"}},
                    )
                    return

                try:
                    body = self._read_json_body()
                except Exception as e:
                    self._send_json(400, {"error": {"message": f"Invalid JSON: {e}", "type": "invalid_request_error"}})
                    return

                source_text, model_id, target_lang, style_key, custom_styles = _parse_openai_translation_request(
                    body, bridge.config
                )
                if not source_text:
                    self._send_json(400, {"error": {"message": "Empty user message", "type": "invalid_request_error"}})
                    return

                stream = bool(body.get("stream", False))
                cpu_only = bool(body.get("cpu_only", bridge.config.cpu_only if bridge.config else False))
                keep_alive = bridge.config.keep_alive if bridge.config else "10m"
                glossary = bridge.config.glossary if bridge.config else {}

                comp_id = f"chatcmpl-{uuid.uuid4().hex[:16]}"
                created = int(time.time())

                if not stream:
                    try:
                        chunks: List[str] = []
                        completion_tokens = 0
                        finish_reason = "stop"
                        rep_clean = ""
                        rep_guard = getattr(bridge.config, "enable_repetition_guard", True) if bridge.config else True
                        for chunk, metrics in bridge.translator.translate_stream(
                            text=source_text,
                            model_id=model_id,
                            target_lang=target_lang,
                            cpu_only=cpu_only,
                            keep_alive=keep_alive,
                            glossary=glossary,
                            translation_style=style_key,
                            custom_styles=custom_styles,
                            enable_repetition_guard=rep_guard,
                        ):
                            if chunk:
                                chunks.append(chunk)
                            if metrics is not None:
                                completion_tokens = metrics.tokens
                                if metrics.aborted_repetition:
                                    finish_reason = "length"
                                    rep_clean = metrics.clean_text
                        out_text = (rep_clean or "".join(chunks)).strip()
                        if bridge.history is not None and out_text:
                            record_style = style_key if not style_key.startswith("__") else (
                                bridge.config.translation_style if bridge.config else "default"
                            )
                            bridge.history.add(
                                source=source_text,
                                translation=out_text,
                                model=model_id,
                                style=record_style,
                                kind="gateway",
                            )
                        self._send_json(
                            200,
                            {
                                "id": comp_id,
                                "object": "chat.completion",
                                "created": created,
                                "model": model_id,
                                "choices": [
                                    {
                                        "index": 0,
                                        "message": {"role": "assistant", "content": out_text},
                                        "finish_reason": finish_reason,
                                    }
                               ],
                                "usage": {
                                    "prompt_tokens": max(1, len(source_text) // 4),
                                    "completion_tokens": completion_tokens,
                                    "total_tokens": max(1, len(source_text) // 4) + completion_tokens,
                                },
                            },
                        )
                    except Exception as e:
                        self._send_json(502, {"error": {"message": str(e), "type": "upstream_error"}})
                    return

                # Streaming SSE response
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self._cors_headers()
                self.end_headers()
                self.close_connection = True

                acc: List[str] = []
                try:
                    # Send initial role delta for strict OpenAI client compatibility
                    first_evt = {
                        "id": comp_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": model_id,
                        "choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}],
                    }
                    self.wfile.write(f"data: {json.dumps(first_evt, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()

                    rep_guard = getattr(bridge.config, "enable_repetition_guard", True) if bridge.config else True
                    stream_finish_reason = "stop"
                    rep_clean_sse = ""
                    for chunk, _metrics in bridge.translator.translate_stream(
                        text=source_text,
                        model_id=model_id,
                        target_lang=target_lang,
                        cpu_only=cpu_only,
                        keep_alive=keep_alive,
                        glossary=glossary,
                        translation_style=style_key,
                        custom_styles=custom_styles,
                        enable_repetition_guard=rep_guard,
                    ):
                        if chunk:
                            acc.append(chunk)
                            evt = {
                                "id": comp_id,
                                "object": "chat.completion.chunk",
                                "created": created,
                                "model": model_id,
                                "choices": [{"index": 0, "delta": {"content": chunk}, "finish_reason": None}],
                            }
                            self.wfile.write(f"data: {json.dumps(evt, ensure_ascii=False)}\n\n".encode("utf-8"))
                            self.wfile.flush()
                        if _metrics is not None and _metrics.aborted_repetition:
                            stream_finish_reason = "length"
                            rep_clean_sse = _metrics.clean_text

                    end_evt = {
                        "id": comp_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": model_id,
                        "choices": [{"index": 0, "delta": {}, "finish_reason": stream_finish_reason}],
                    }
                    self.wfile.write(f"data: {json.dumps(end_evt, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()

                    out_text = (rep_clean_sse or "".join(acc)).strip()
                    if bridge.history is not None and out_text:
                        record_style = style_key if not style_key.startswith("__") else (
                            bridge.config.translation_style if bridge.config else "default"
                        )
                        bridge.history.add(
                            source=source_text,
                            translation=out_text,
                            model=model_id,
                            style=record_style,
                            kind="gateway",
                        )
                except (BrokenPipeError, ConnectionResetError):
                    return
                except Exception as e:
                    err_evt = {"error": {"message": str(e), "type": "upstream_error"}}
                    try:
                        self.wfile.write(f"data: {json.dumps(err_evt, ensure_ascii=False)}\n\n".encode("utf-8"))
                        self.wfile.write(b"data: [DONE]\n\n")
                        self.wfile.flush()
                    except Exception:
                        pass

        try:
            self._server = ThreadingHTTPServer((self.host, self.port), Handler)
            self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
            self._thread.start()
            return True
        except OSError:
            return False

    def stop(self) -> None:
        if self._server is not None:
            try:
                self._server.shutdown()
                self._server.server_close()
            except Exception:
                pass
            self._server = None
