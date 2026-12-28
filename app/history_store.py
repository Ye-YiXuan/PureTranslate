"""Local private translation history stored inside gitignored .scilocaltranslate/history.json."""
from __future__ import annotations

import ctypes
import json
import os
import shutil
import threading
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from .config import HISTORY_PATH, LEGACY_PRIVATE_DATA_DIR, PRIVATE_DATA_DIR


@dataclass
class HistoryEntry:
    timestamp: str
    source: str
    translation: str
    model: str
    style: str = "default"
    kind: str = "snip"  # "snip" | "clipboard" | "vlm" | "subtitle"


def _ensure_hidden_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        try:
            # Mark .scilocaltranslate hidden on Windows Explorer as well
            FILE_ATTRIBUTE_HIDDEN = 0x02
            ctypes.windll.kernel32.SetFileAttributesW(str(path), FILE_ATTRIBUTE_HIDDEN)
        except Exception:
            pass


class HistoryStore:
    def __init__(self, path: Path = HISTORY_PATH, limit: int = 100) -> None:
        self.path = path
        self.limit = max(1, int(limit))
        self._lock = threading.Lock()
        self._entries: List[HistoryEntry] = []
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            # Seamless one-time migration from legacy .puretranslate/history.json if present
            legacy_file = LEGACY_PRIVATE_DATA_DIR / "history.json"
            if self.path == HISTORY_PATH and legacy_file.exists():
                try:
                    _ensure_hidden_dir(self.path.parent)
                    shutil.copy2(legacy_file, self.path)
                except Exception:
                    pass
        if not self.path.exists():
            self._entries = []
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                self._entries = [
                    HistoryEntry(
                        timestamp=str(item.get("timestamp", "")),
                        source=str(item.get("source", "")),
                        translation=str(item.get("translation", "")),
                        model=str(item.get("model", "")),
                        style=str(item.get("style", "default")),
                        kind=str(item.get("kind", "snip")),
                    )
                    for item in raw
                    if isinstance(item, dict) and item.get("translation")
                ][: self.limit]
        except Exception:
            self._entries = []

    def _save_locked(self) -> None:
        _ensure_hidden_dir(self.path.parent)
        self.path.write_text(
            json.dumps([asdict(e) for e in self._entries], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def add(
        self,
        source: str,
        translation: str,
        model: str,
        style: str = "default",
        kind: str = "snip",
    ) -> None:
        src = (source or "").strip()
        tgt = (translation or "").strip()
        if not tgt:
            return
        entry = HistoryEntry(
            timestamp=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            source=src,
            translation=tgt,
            model=model,
            style=style,
            kind=kind,
        )
        with self._lock:
            # Avoid duplicating identical consecutive entry
            if (
                self._entries
                and self._entries[0].source == entry.source
                and self._entries[0].translation == entry.translation
                and self._entries[0].model == entry.model
            ):
                return
            self._entries.insert(0, entry)
            self._entries = self._entries[: self.limit]
            try:
                self._save_locked()
            except Exception:
                pass

    def list_entries(self, query: str = "") -> List[HistoryEntry]:
        q = (query or "").strip().lower()
        with self._lock:
            if not q:
                return list(self._entries)
            return [
                e
                for e in self._entries
                if q in e.source.lower()
                or q in e.translation.lower()
                or q in e.model.lower()
                or q in e.style.lower()
            ]

    def set_limit(self, limit: int) -> None:
        with self._lock:
            self.limit = max(1, int(limit))
            if len(self._entries) > self.limit:
                self._entries = self._entries[: self.limit]
                try:
                    self._save_locked()
                except Exception:
                    pass

    def clear(self) -> None:
        with self._lock:
            self._entries = []
            try:
                self._save_locked()
            except Exception:
                pass

    def count(self) -> int:
        with self._lock:
            return len(self._entries)
