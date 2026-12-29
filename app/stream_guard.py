"""Source-aware streaming repetition loop breaker for small local LLMs.

Small quantized local models (1.8B–4B) occasionally enter degenerate repetition
loops on noisy OCR, dense LaTeX, or unusual punctuation. `RepetitionGuard`
monitors streamed chunks, calibrates against repetitions already present in the
source text (so tables, repeated UI labels, or staccato dialogue are never
false-flagged), and aborts the stream early with a clean trimmed prefix.
"""
from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Dict


_WS_RE = re.compile(r"\s+")
_PUNCT_WS_RE = re.compile(r"[\s,.;:!?，。；：！？\-–—_]+")


def _norm_line(line: str) -> str:
    return _WS_RE.sub(" ", line).strip().lower()


def _max_consec_lines_in_text(text: str) -> int:
    best = 0
    cur = 0
    prev = ""
    for raw in text.splitlines():
        norm = _norm_line(raw)
        if not norm:
            continue
        if norm == prev:
            cur += 1
        else:
            prev = norm
            cur = 1
        if cur > best:
            best = cur
    return best


def _max_short_run_in_text(text: str) -> int:
    """Longest consecutive repeat of any 1..4 char token in source text."""
    best = 0
    n = len(text)
    if n < 8:
        return 0
    # Sample sliding windows for speed on very long inputs
    sample = text[:4000]
    m = len(sample)
    for unit_len in (1, 2, 3, 4):
        i = 0
        while i + unit_len * 4 <= m:
            u = sample[i : i + unit_len]
            if not u.strip():
                i += 1
                continue
            cnt = 1
            j = i + unit_len
            while j + unit_len <= m and sample[j : j + unit_len] == u:
                cnt += 1
                j += unit_len
            if cnt > best:
                best = cnt
            i = j if cnt > 1 else i + 1
    return best


def _count_source_phrase_repeats(source: str, unit: str) -> int:
    """Count max consecutive occurrences of `unit` (or its trimmed core) in source."""
    if not source or not unit:
        return 0
    core = unit.strip()
    if len(core) < 4:
        return 0
    # Quick substring count upper bound
    low_src = source.lower()
    low_core = core.lower()
    total = low_src.count(low_core)
    if total <= 1:
        return total
    # Count max consecutive occurrences allowing minor whitespace between repeats
    pattern = re.compile(rf"(?:{re.escape(low_core)}\s*)+")
    best = 0
    for m in pattern.finditer(low_src):
        seg = m.group(0)
        c = seg.count(low_core)
        if c > best:
            best = c
    return best


@dataclass
class GuardResult:
    triggered: bool = False
    reason: str = ""
    clean_text: str = ""


class RepetitionGuard:
    """Streaming repetition detector calibrated against source text."""

    def __init__(
        self,
        source_text: str = "",
        *,
        min_phrase_len: int = 6,
        max_phrase_len: int = 96,
        phrase_repeats: int = 4,
        line_repeats: int = 4,
        short_run_repeats: int = 18,
    ) -> None:
        self.source_text = source_text or ""
        self.min_phrase_len = min_phrase_len
        self.max_phrase_len = max_phrase_len
        self.phrase_repeats = phrase_repeats
        self.line_repeats = line_repeats
        self.short_run_repeats = short_run_repeats

        self._src_max_consec_lines = _max_consec_lines_in_text(self.source_text)
        self._src_max_short_run = _max_short_run_in_text(self.source_text)
        self._src_line_counts: Dict[str, int] = {}
        for raw in self.source_text.splitlines():
            nl = _norm_line(raw)
            if nl:
                self._src_line_counts[nl] = self._src_line_counts.get(nl, 0) + 1

        self._buf: str = ""
        self._triggered: bool = False
        self._reason: str = ""
        self._clean_text: str = ""

    @property
    def triggered(self) -> bool:
        return self._triggered

    @property
    def reason(self) -> str:
        return self._reason

    @property
    def clean_text(self) -> str:
        return self._clean_text if self._triggered else self._buf

    def feed(self, chunk: str) -> GuardResult:
        """Append a newly streamed chunk and return GuardResult."""
        if self._triggered:
            return GuardResult(True, self._reason, self._clean_text)
        if not chunk:
            return GuardResult(False, "", self._buf)

        self._buf += chunk
        if len(self._buf) < 24:
            return GuardResult(False, "", self._buf)

        # 1. Check short-token flood (1..4 chars repeated >= threshold at tail)
        res = self._check_short_flood()
        if res is not None:
            return res

        # 2. Check consecutive duplicate lines
        res = self._check_duplicate_lines()
        if res is not None:
            return res

        # 3. Check periodic phrase/sentence loop at tail
        res = self._check_phrase_cycle()
        if res is not None:
            return res

        return GuardResult(False, "", self._buf)

    def _trip(self, reason: str, clean_text: str) -> GuardResult:
        self._triggered = True
        self._reason = reason
        self._clean_text = clean_text.rstrip()
        return GuardResult(True, reason, self._clean_text)

    def _check_short_flood(self) -> GuardResult | None:
        tail = self._buf[-256:]
        n = len(tail)
        min_reps = max(self.short_run_repeats, self._src_max_short_run + 10)
        for ulen in (1, 2, 3, 4):
            if n < ulen * min_reps:
                continue
            unit = tail[n - ulen :]
            if not unit.strip():
                continue
            cnt = 1
            pos = n - ulen
            while pos - ulen >= 0 and tail[pos - ulen : pos] == unit:
                cnt += 1
                pos -= ulen
            if cnt >= min_reps:
                # Keep one copy of the unit and strip the flood tail
                cut_from_end = (cnt - 1) * ulen
                clean = self._buf[: len(self._buf) - cut_from_end]
                return self._trip(f"short-token-flood({unit!r}x{cnt})", clean)
        return None

    def _check_duplicate_lines(self) -> GuardResult | None:
        if "\n" not in self._buf:
            return None
        lines = self._buf.splitlines()
        non_empty = [(idx, _norm_line(ln)) for idx, ln in enumerate(lines) if _norm_line(ln)]
        if len(non_empty) < self.line_repeats:
            return None
        last_norm = non_empty[-1][1]
        if len(last_norm) < 4:
            return None
        cnt = 1
        first_idx = non_empty[-1][0]
        for k in range(len(non_empty) - 2, -1, -1):
            if non_empty[k][1] == last_norm:
                cnt += 1
                first_idx = non_empty[k][0]
            else:
                break
        src_allowed = max(self._src_max_consec_lines, self._src_line_counts.get(last_norm, 0))
        threshold = max(self.line_repeats, src_allowed + 2)
        if cnt >= threshold:
            clean = "\n".join(lines[: first_idx + 1])
            return self._trip(f"duplicate-lines(x{cnt})", clean)
        return None

    def _check_phrase_cycle(self) -> GuardResult | None:
        window_size = self.max_phrase_len * (self.phrase_repeats + 1)
        tail = self._buf[-window_size:]
        tlen = len(tail)
        max_l = min(self.max_phrase_len, tlen // self.phrase_repeats)
        if max_l < self.min_phrase_len:
            return None

        # Scan shortest-to-longest period so tight loops trip immediately
        for L in range(self.min_phrase_len, max_l + 1):
            unit = tail[tlen - L :]
            # Skip whitespace/punctuation-only cycles
            if len(_PUNCT_WS_RE.sub("", unit)) < 3:
                continue
            cnt = 1
            pos = tlen - L
            while pos - L >= 0 and tail[pos - L : pos] == unit:
                cnt += 1
                pos -= L
            if cnt < self.phrase_repeats:
                continue
            src_reps = _count_source_phrase_repeats(self.source_text, unit)
            if cnt < max(self.phrase_repeats, src_reps + 2):
                continue
            cut_from_end = (cnt - 1) * L
            clean = self._buf[: len(self._buf) - cut_from_end]
            return self._trip(f"phrase-cycle(len={L}x{cnt})", clean)
        return None
