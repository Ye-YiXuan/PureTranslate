"""Lightweight local HTTP OCR bridge (127.0.0.1:17432) for the browser extension."""
from __future__ import annotations

import base64
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Optional

from PIL import Image

from .ocr_engine import LocalOCREngine


class LocalOCRBridgeServer:
    def __init__(self, ocr_engine: LocalOCREngine, host: str = "127.0.0.1", port: int = 17432) -> None:
        self.ocr_engine = ocr_engine
        self.host = host
        self.port = port
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> bool:
        ocr = self.ocr_engine

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                return

            def _send_json(self, status: int, payload: dict) -> None:
                raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.end_headers()
                self.wfile.write(raw)

            def do_OPTIONS(self):
                self._send_json(200, {"ok": True})

            def do_GET(self):
                if self.path == "/health":
                    self._send_json(200, {"ok": True, "service": "local-ocr-bridge"})
                else:
                    self._send_json(404, {"ok": False, "error": "not found"})

            def do_POST(self):
                if self.path != "/ocr":
                    self._send_json(404, {"ok": False, "error": "not found"})
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    body = json.loads(self.rfile.read(length).decode("utf-8"))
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
