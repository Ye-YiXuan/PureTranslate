from __future__ import annotations

import math
import re
import threading
import time
from dataclasses import dataclass
from typing import List, Tuple

import numpy as np
from PIL import Image


@dataclass
class OCRResult:
    text: str
    lines: List[str]
    elapsed_ms: float


@dataclass
class OCRBox:
    """Single OCR detection polygon with text, confidence, and orientation metadata."""

    poly: List[Tuple[float, float]]
    rect: Tuple[float, float, float, float]  # (x_min, y_min, x_max, y_max)
    text: str
    score: float
    angle_deg: float = 0.0
    is_vertical: bool = False


_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_TERMINAL_PUNCT = set(".!?。！？:：;；")

BoxItem = Tuple[Tuple[float, float, float, float], str]


def _box_metrics(box) -> Tuple[float, float, float, float]:
    """Return (x_min, y_min, x_max, y_max) for a 4-point polygon."""
    xs = [float(p[0]) for p in box]
    ys = [float(p[1]) for p in box]
    return min(xs), min(ys), max(xs), max(ys)


def _detect_two_column_split(items: List[BoxItem]) -> Tuple[List[BoxItem], List[BoxItem], List[BoxItem]]:
    """Detect a clear vertical gutter (e.g., two-column academic papers/PDFs).

    Returns (full_width_top, left_col, right_col). If no clean two-column layout is
    found, returns (items, [], []).
    """
    if len(items) < 6:
        return items, [], []

    min_x = min(b[0] for b, _ in items)
    max_x = max(b[2] for b, _ in items)
    total_w = max_x - min_x
    if total_w < 300:
        return items, [], []

    # Candidate split x near center (35%..65% of total width)
    left_bound = min_x + total_w * 0.35
    right_bound = min_x + total_w * 0.65

    best_split = None
    best_gutter = 0.0

    # Test x-coordinates right after each box's right edge in the center zone
    candidates = sorted({b[2] for b, _ in items if left_bound <= b[2] <= right_bound})
    for cx in candidates:
        left_boxes = [it for it in items if it[0][2] <= cx + 2.0]
        right_boxes = [it for it in items if it[0][0] >= cx - 2.0]
        spanning = [it for it in items if it[0][0] < cx - 2.0 and it[0][2] > cx + 2.0]

        if len(left_boxes) < 3 or len(right_boxes) < 3:
            continue
        # Allow at most 2 full-width header/caption boxes (must sit strictly above or below columns)
        if len(spanning) > 2:
            continue

        min_right_x = min(it[0][0] for it in right_boxes)
        max_left_x = max(it[0][2] for it in left_boxes)
        gutter = min_right_x - max_left_x
        if gutter >= 18.0 and gutter > best_gutter:
            # Verify vertical overlap between left and right columns
            ly0, ly1 = min(it[0][1] for it in left_boxes), max(it[0][3] for it in left_boxes)
            ry0, ry1 = min(it[0][1] for it in right_boxes), max(it[0][3] for it in right_boxes)
            overlap = min(ly1, ry1) - max(ly0, ry0)
            if overlap > 30.0:
                best_gutter = gutter
                best_split = (spanning, left_boxes, right_boxes)

    if best_split is None:
        return items, [], []
    return best_split


def _merge_single_column(items: List[BoxItem]) -> Tuple[str, List[str]]:
    """Sort OCR boxes in natural reading order and smartly join wrapped lines."""
    if not items:
        return "", []

    items = sorted(items, key=lambda it: (it[0][1], it[0][0]))

    # Group into visual lines (items whose vertical centers are close)
    rows: List[List[BoxItem]] = []
    for box, text in items:
        y_mid = (box[1] + box[3]) * 0.5
        h = max(box[3] - box[1], 1.0)
        placed = False
        for row in rows:
            ref_box = row[0][0]
            ref_mid = (ref_box[1] + ref_box[3]) * 0.5
            ref_h = max(ref_box[3] - ref_box[1], 1.0)
            if abs(y_mid - ref_mid) <= 0.55 * min(h, ref_h):
                row.append((box, text))
                placed = True
                break
        if not placed:
            rows.append([(box, text)])

    merged_rows: List[BoxItem] = []
    for row in rows:
        row.sort(key=lambda it: it[0][0])
        x0 = min(b[0] for b, _ in row)
        y0 = min(b[1] for b, _ in row)
        x1 = max(b[2] for b, _ in row)
        y1 = max(b[3] for b, _ in row)
        parts: List[str] = []
        for _, txt in row:
            t = txt.strip()
            if not t:
                continue
            if not parts:
                parts.append(t)
            else:
                prev = parts[-1]
                if _CJK_RE.search(prev[-1]) and _CJK_RE.search(t[0]):
                    parts.append(t)
                else:
                    parts.append(" " + t)
        line_str = "".join(parts).strip()
        if line_str:
            merged_rows.append(((x0, y0, x1, y1), line_str))

    raw_lines = [txt for _, txt in merged_rows]
    if len(merged_rows) == 1:
        return raw_lines[0], raw_lines

    col_left = min(b[0] for b, _ in merged_rows)

    out_parts: List[str] = [merged_rows[0][1]]
    for i in range(1, len(merged_rows)):
        prev_box, prev_txt = merged_rows[i - 1]
        cur_box, cur_txt = merged_rows[i]
        prev_h = max(prev_box[3] - prev_box[1], 1.0)
        cur_h = max(cur_box[3] - cur_box[1], 1.0)
        avg_h = (prev_h + cur_h) * 0.5
        v_gap = cur_box[1] - prev_box[3]

        is_bullet = bool(re.match(r"^([•·\-*▪▸►]|\d+[\.\)]|\([a-zA-Z0-9]+\))\s*", cur_txt))
        is_indented = (cur_box[0] - col_left) >= avg_h * 1.15
        ends_sentence = prev_txt[-1] in _TERMINAL_PUNCT
        small_gap = v_gap <= avg_h * 0.85

        if small_gap and not is_bullet and not (ends_sentence and is_indented) and not ends_sentence:
            if prev_txt.endswith("-") and len(prev_txt) > 1 and prev_txt[-2].isalpha():
                out_parts[-1] = out_parts[-1][:-1] + cur_txt
            elif _CJK_RE.search(prev_txt[-1]) and _CJK_RE.search(cur_txt[0]):
                out_parts[-1] = out_parts[-1] + cur_txt
            else:
                out_parts[-1] = out_parts[-1] + " " + cur_txt
        else:
            out_parts.append(cur_txt)

    return "\n".join(out_parts), raw_lines


def _merge_boxes_to_text(items: List[BoxItem]) -> Tuple[str, List[str]]:
    if not items:
        return "", []

    top_or_all, left_col, right_col = _detect_two_column_split(items)
    if not left_col:
        return _merge_single_column(top_or_all)

    sections: List[str] = []
    all_lines: List[str] = []
    for group in (top_or_all, left_col, right_col):
        if not group:
            continue
        txt, lines = _merge_single_column(group)
        if txt:
            sections.append(txt)
            all_lines.extend(lines)
    return "\n\n".join(sections), all_lines


class LocalOCREngine:
    """Fast CPU-based offline OCR powered by RapidOCR + ONNX Runtime."""

    def __init__(self) -> None:
        self._engine = None
        self._lock = threading.Lock()

    def load(self) -> None:
        if self._engine is not None:
            return
        with self._lock:
            if self._engine is not None:
                return
            from rapidocr import RapidOCR

            # Load lightweight mobile cls model too so in-place image translation can
            # toggle use_cls=True per-call for 90-deg rotated chart axes without reload.
            self._engine = RapidOCR(
                params={
                    "Global.use_cls": True,
                    "EngineConfig.onnxruntime.intra_op_num_threads": 8,
                }
            )

    @staticmethod
    def _extract_raw_boxes(res, min_score: float = 0.35) -> List[OCRBox]:
        out: List[OCRBox] = []
        if res is None:
            return out

        raw_pairs: List[Tuple[object, str, float]] = []
        txts = getattr(res, "txts", None)
        boxes = getattr(res, "boxes", None)
        scores = getattr(res, "scores", None)
        if txts is not None and boxes is not None:
            for idx, (box, txt) in enumerate(zip(boxes, txts)):
                sc = float(scores[idx]) if scores is not None and idx < len(scores) else 1.0
                if txt and sc >= min_score:
                    raw_pairs.append((box, str(txt), sc))
        elif isinstance(res, tuple) and res[0]:
            for row in res[0]:
                if len(row) >= 2 and row[1]:
                    sc = float(row[2]) if len(row) >= 3 else 1.0
                    if sc >= min_score:
                        raw_pairs.append((row[0], str(row[1]), sc))

        for box, txt, sc in raw_pairs:
            poly = [(float(p[0]), float(p[1])) for p in box]
            rect = _box_metrics(poly)
            w = max(1.0, rect[2] - rect[0])
            h = max(1.0, rect[3] - rect[1])
            is_vertical = (h > w * 1.55) and (len(txt.strip()) >= 2)
            if is_vertical:
                angle_deg = -90.0
            else:
                angle_deg = 0.0
                if len(poly) >= 2:
                    dx = poly[1][0] - poly[0][0]
                    dy = poly[1][1] - poly[0][1]
                    if math.hypot(dx, dy) >= 16.0:
                        ang = math.degrees(math.atan2(dy, dx))
                        if 4.0 < abs(ang) < 42.0:
                            angle_deg = ang
            out.append(
                OCRBox(
                    poly=poly,
                    rect=rect,
                    text=txt,
                    score=sc,
                    angle_deg=angle_deg,
                    is_vertical=is_vertical,
                )
            )
        return out

    def recognize_boxes(
        self,
        image: Image.Image,
        use_cls: bool = True,
        min_score: float = 0.35,
    ) -> Tuple[List[OCRBox], float]:
        """Return raw 4-point OCR boxes with orientation & elapsed_ms."""
        t0 = time.perf_counter()
        self.load()

        rgb = image.convert("RGB")
        arr = np.asarray(rgb)[:, :, ::-1].copy()
        with self._lock:
            try:
                res = self._engine(arr, use_cls=use_cls)
            except TypeError:
                res = self._engine(arr)

        boxes = self._extract_raw_boxes(res, min_score=min_score)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return boxes, elapsed_ms

    def recognize(self, image: Image.Image) -> OCRResult:
        boxes, elapsed_ms = self.recognize_boxes(image, use_cls=False, min_score=0.35)
        items: List[BoxItem] = [(b.rect, b.text) for b in boxes]
        text, lines = _merge_boxes_to_text(items)
        return OCRResult(text=text, lines=lines, elapsed_ms=elapsed_ms)
