"""Pure-offline in-place image translation engine (OCR -> Filter -> Cluster -> Stroke Inpaint -> Translate)."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
import json
import math
import re
import time
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image

from .config import AppConfig, infer_model_style
from .ocr_engine import LocalOCREngine, OCRBox
from .translator import OllamaTranslator, detect_source_language, resolve_language_pair


RectF = Tuple[float, float, float, float]
RGB = Tuple[int, int, int]


# Common short English words (2-5 chars) that SHOULD still be translated even in ALL-CAPS headings.
_COMMON_CAPS_WORDS = frozenset({
    "IN", "ON", "OF", "TO", "BY", "OR", "AS", "AT", "IS", "IT", "UP", "NO", "GO", "DO", "IF", "SO", "WE",
    "ADD", "ALL", "AND", "ANY", "ARE", "END", "FOR", "GET", "HOW", "KEY", "LOW", "MAP", "MAX", "MIN",
    "NEW", "NOT", "NOW", "OFF", "OLD", "ONE", "OUT", "PAD", "RAW", "RED", "ROW", "RUN", "SET", "SUM",
    "TOP", "TRY", "TWO", "USE", "WAY", "WHY", "YES", "ACT", "AGE", "AIR", "ARM", "ART", "BAD", "BAR",
    "BIG", "BIT", "BOX", "BUS", "BUY", "CAN", "CAR", "CAT", "CUT", "DAY", "DOG", "DOT", "DRY", "DUE",
    "EAR", "EAT", "EYE", "FAR", "FAT", "FIT", "FIX", "FLY", "FUN", "GAP", "GAS", "GOT", "HAS", "HAT",
    "HER", "HIS", "HIT", "HOT", "ICE", "JOB", "JOY", "LAB", "LAW", "LAY", "LED", "LEG", "LET", "LIE",
    "LOG", "LOT", "MAN", "MEN", "MET", "MIX", "NET", "NOD", "NOR", "ODD", "OIL", "OPT", "OUR", "OWN",
    "PAY", "PEN", "PER", "PET", "PIE", "PIN", "PIT", "POP", "POT", "PRO", "PUT", "RAN", "RAT", "RID",
    "ROD", "SAD", "SAT", "SAW", "SAY", "SEA", "SEE", "SHE", "SHY", "SIN", "SIP", "SIR", "SIT", "SIX",
    "SKI", "SKY", "SON", "SUN", "TAB", "TAG", "TAP", "TAX", "TEA", "TEN", "THE", "TIE", "TIP", "TOE",
    "TON", "TOO", "TOY", "VAN", "WAR", "WAS", "WET", "WHO", "WIN", "WIT", "WON", "YET", "YOU", "ZIP",
    "AUTO", "BACK", "BASE", "BEST", "BETA", "BIAS", "BLUE", "BODY", "BOLD", "BOOK", "BOTH", "BULK",
    "CALL", "CARD", "CASE", "CELL", "CHAT", "CHIP", "CITY", "CODE", "COLD", "COPY", "CORE", "COST",
    "CROP", "DARK", "DATA", "DATE", "DEAD", "DEEP", "DESK", "DOCS", "DONE", "DOWN", "DRAG", "DRAW",
    "DROP", "DUAL", "EACH", "EASY", "EDGE", "EDIT", "ELSE", "EXIT", "FACE", "FACT", "FAIL", "FAIR",
    "FALL", "FAST", "FEED", "FEEL", "FILE", "FILL", "FILM", "FIND", "FINE", "FIRE", "FIRM", "FIVE",
    "FLAT", "FLOW", "FOLD", "FONT", "FOOD", "FOOT", "FORM", "FOUR", "FREE", "FROM", "FULL", "FUSE",
    "GAIN", "GAME", "GATE", "GEAR", "GIFT", "GIVE", "GOAL", "GOLD", "GOOD", "GRAY", "GREY", "GRID",
    "GROW", "HALF", "HALL", "HAND", "HARD", "HASH", "HAVE", "HEAD", "HEAR", "HEAT", "HELP", "HERE",
    "HIGH", "HINT", "HOLD", "HOME", "HOOK", "HOPE", "HOST", "HOUR", "HUGE", "ICON", "IDEA", "IDLE",
    "INFO", "INIT", "INTO", "ITEM", "JOIN", "JUMP", "JUST", "KEEP", "KIND", "KING", "KNEW", "KNOW",
    "LACK", "LADY", "LAND", "LANE", "LAST", "LATE", "LEAD", "LEAF", "LEAN", "LEFT", "LEND", "LESS",
    "LIFE", "LIFT", "LIKE", "LINE", "LINK", "LION", "LIST", "LIVE", "LOAD", "LOAN", "LOCK", "LOGO",
    "LONG", "LOOK", "LOOP", "LOSE", "LOSS", "LOST", "LOTS", "LOUD", "LOVE", "LUCK", "MADE", "MAIL",
    "MAIN", "MAKE", "MALE", "MANY", "MARK", "MASK", "MASS", "MATH", "MEAL", "MEAN", "MEAT", "MEET",
    "MENU", "MESH", "MIND", "MINE", "MISS", "MODE", "MOOD", "MOON", "MORE", "MOST", "MOVE", "MUCH",
    "MUST", "NAME", "NEAR", "NEAT", "NECK", "NEED", "NEWS", "NEXT", "NICE", "NINE", "NODE", "NONE",
    "NORM", "NOSE", "NOTE", "NULL", "OKAY", "ONCE", "ONLY", "ONTO", "OPEN", "ORAL", "OVER", "PACE",
    "PACK", "PAGE", "PAID", "PAIN", "PAIR", "PALE", "PALM", "PANE", "PARK", "PART", "PASS", "PAST",
    "PATH", "PEAK", "PEER", "PICK", "PILE", "PING", "PINK", "PIPE", "PLAN", "PLAY", "PLOT", "PLUG",
    "PLUS", "POEM", "POET", "POLL", "POND", "POOL", "POOR", "PORK", "PORT", "POSE", "POST", "POUR",
    "PRAY", "PREP", "PREY", "PULL", "PUMP", "PURE", "PUSH", "QUIT", "RACE", "RACK", "RAGE", "RAIL",
    "RAIN", "RANK", "RARE", "RATE", "READ", "REAL", "REAR", "RELY", "RENT", "REST", "RICE", "RICH",
    "RIDE", "RING", "RISE", "RISK", "ROAD", "ROCK", "ROLE", "ROLL", "ROOF", "ROOM", "ROOT", "ROPE",
    "ROSE", "RULE", "RUSH", "SAFE", "SAID", "SAIL", "SAKE", "SALE", "SALT", "SAME", "SAND", "SAVE",
    "SCAN", "SEAL", "SEAT", "SEED", "SEEK", "SEEM", "SEEN", "SELF", "SELL", "SEND", "SENT", "SHIP",
    "SHOP", "SHOT", "SHOW", "SHUT", "SICK", "SIDE", "SIGN", "SILK", "SINK", "SITE", "SIZE", "SKIN",
    "SKIP", "SLIM", "SLIP", "SLOT", "SLOW", "SNAP", "SNOW", "SOAP", "SOFT", "SOIL", "SOLD", "SOLE",
    "SOME", "SONG", "SOON", "SORT", "SOUL", "SOUP", "SPAN", "SPIN", "SPOT", "STAR", "STAY", "STEM",
    "STEP", "STOP", "SUCH", "SUIT", "SURE", "SWAP", "SWIM", "SYNC", "TAIL", "TAKE", "TALE", "TALK",
    "TALL", "TANK", "TAPE", "TASK", "TEAM", "TEAR", "TECH", "TELL", "TEMP", "TEND", "TENT", "TERM",
    "TEST", "TEXT", "THAN", "THAT", "THEM", "THEN", "THEY", "THIN", "THIS", "THUS", "TICK", "TIDE",
    "TIDY", "TIER", "TILE", "TILL", "TIME", "TINY", "TIRE", "TOLD", "TOLL", "TONE", "TOOK", "TOOL",
    "TORN", "TOUR", "TOWN", "TRAP", "TRAY", "TREE", "TRIM", "TRIO", "TRIP", "TRUE", "TUBE", "TUCK",
    "TUNE", "TURN", "TWIN", "TYPE", "UGLY", "UNDO", "UNIT", "UPON", "URGE", "USED", "USER", "VARY",
    "VAST", "VERB", "VERY", "VIEW", "VOID", "VOTE", "WAGE", "WAIT", "WAKE", "WALK", "WALL", "WANT",
    "WARD", "WARM", "WARN", "WASH", "WAVE", "WEAK", "WEAR", "WEEK", "WELL", "WENT", "WERE", "WEST",
    "WHAT", "WHEN", "WHOM", "WIDE", "WIFE", "WILD", "WILL", "WIND", "WINE", "WING", "WIRE", "WISE",
    "WISH", "WITH", "WOKE", "WOLF", "WOOD", "WOOL", "WORD", "WORE", "WORK", "WORM", "WORN", "WRAP",
    "YARD", "YARN", "YEAR", "YELL", "YOUR", "ZERO", "ZONE", "ZOOM",
    "INPUT", "STAGE", "LAYER", "BLOCK", "MODEL", "IMAGE", "AUDIO", "VIDEO", "TRAIN", "SCORE", "GRAPH",
    "TABLE", "QUERY", "VALUE", "TOKEN", "EMBED", "SCALE", "SHIFT", "TITLE", "START", "FINAL", "TOTAL",
    "ERROR", "VALID", "FALSE", "CHECK", "CLICK", "CLOSE", "CLEAR", "RESET", "APPLY", "ENTER", "LOGIN",
    "INDEX", "COUNT", "LEVEL", "STATE", "ORDER", "GROUP", "CLASS", "LABEL", "WIDTH", "DEPTH", "COLOR",
    "STYLE", "THEME", "LIGHT", "WHITE", "BLACK", "GREEN", "RIGHT", "FIRST", "OTHER", "ABOUT", "AFTER",
    "BELOW", "ABOVE", "UNDER", "WHERE", "WHICH", "WHILE", "WHOLE", "WORLD", "WRITE", "PRINT", "SHARE",
    "MATCH", "MERGE", "SPLIT", "SLICE", "STACK", "QUEUE", "CACHE", "PROXY", "CLOUD", "LOCAL", "MOUNT",
    "BUILD", "BENCH", "CHART", "CURVE", "POINT", "FRAME", "EVENT", "ALERT", "BADGE", "MODAL", "PANEL",
    "POPUP", "TOAST", "FIELD", "RANGE", "SLIDE", "TRACK", "MEDIA", "VOICE", "SOUND", "SPEED", "RATIO",
})

_CJK_CHAR_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_ALPHA_RE = re.compile(r"[A-Za-z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_NUMERIC_TOKEN_RE = re.compile(
    r"^[+\-±~≈<>≤≥]?(\d+([.,:]\d+)*)([eE][+\-]?\d+)?(%|‰|°|px|pt|ms|s|Hz|kHz|MHz|GHz|mm|cm|nm|μm|um|km|m|kg|mg|g|mL|L|dB|fps|K|M|B|G|T|MB|GB|KB|TB|×\d+([.,]\d+)?|x\d+([.,]\d+)?)?$"
)
_DIM_TOKEN_RE = re.compile(r"^[A-Za-z0-9]+([×x\*\/][A-Za-z0-9]+)+$")
_VAR_TOKEN_RE = re.compile(r"^[A-Za-z]([_^]?[A-Za-z0-9])?$")
_PANEL_MARKER_RE = re.compile(r"^(?:\([a-zA-Z0-9]{1,3}\)|[a-zA-Z][.)]|\d{1,3}[.)])$")
_URL_EMAIL_RE = re.compile(r"^(https?://|www\.|[\w.+-]+@[\w-]+\.[\w.-]+)", re.IGNORECASE)
_VERSION_RE = re.compile(r"^v?\d+(\.\d+){1,3}[a-zA-Z0-9\-]*$", re.IGNORECASE)
_CAMEL_OR_ALNUM_ID_RE = re.compile(
    r"^(?:[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][a-z]+[A-Z][A-Za-z0-9]*|[A-Z]{2,}[a-z]+[A-Za-z0-9]*|[A-Za-z]+[-_]?\d+[A-Za-z0-9\-]*)$"
)
_UPPER_ACRONYM_RE = re.compile(r"^[A-Z]{2,5}s?$")
_CONSONANT_ONLY_CAPS_RE = re.compile(r"^[BCDFGHJKLMNPQRSTVWXZ]{3,8}$")
_SUB_UNIT_RE = re.compile(r"^(pH|kDa|mRNA|tRNA|cDNA|fMRI|qPCR|kHz|MHz|GHz|mL|dB|ms|ns|us|μs|nm|μm|um|mm|cm|km|mg|kg|fps|mAP|IoU|FPS|FLOPs|MACs)$")
_MATH_SYM_RE = re.compile(r"[=+\-−∑∫∏∈∉≤≥≈≠±∞√∂∇αβγδεζηθικλμνξπρστυφχψωΣΔΠΩℒ{}\[\]]")
_MATH_FUNC_WORDS = frozenset({
    "log", "ln", "exp", "sin", "cos", "tan", "tanh", "sinh", "cosh", "max", "min",
    "argmax", "argmin", "sum", "prod", "lim", "inf", "sup", "det", "mod", "sqrt",
    "softmax", "sigmoid", "relu", "gelu", "bce", "dice", "focal", "mse", "mae", "iou",
    "main", "aux", "dsi", "cls", "reg", "loss",
})
_PROSE_WORD_RE = re.compile(r"\b[A-Za-z]{4,}\b")


@dataclass
class ImageTextBlock:
    """A logical, independently editable text region on the image."""

    block_id: int
    rect: RectF                               # Tight union bbox (x0, y0, x1, y1)
    expand_rect: RectF                        # Safe whitespace-expanded rect for longer translations
    line_rects: List[RectF] = field(default_factory=list)
    orig_line_height: float = 18.0
    angle_deg: float = 0.0
    is_vertical: bool = False
    align: str = "left"                       # "left" | "center"
    source_text: str = ""
    translated_text: str = ""
    bg_rgb: RGB = (255, 255, 255)
    fg_rgb: RGB = (24, 24, 27)
    bg_std: float = 0.0
    is_complex_bg: bool = False               # textured/noisy bg needing frosted pill
    needs_inpaint: bool = False               # gradient or complex bg using Telea inpaint
    skipped: bool = False
    restore_original: bool = False
    user_edited: bool = False


@dataclass
class ImageTranslationResult:
    """Layered output: clean inpainted background + structured editable text blocks."""

    original_image: Image.Image
    clean_bg_image: Image.Image
    blocks: List[ImageTextBlock] = field(default_factory=list)
    ocr_ms: float = 0.0
    inpaint_ms: float = 0.0
    translate_ms: float = 0.0
    model_id: str = ""

    def active_blocks(self) -> List[ImageTextBlock]:
        return [b for b in self.blocks if not b.skipped]

    def to_metadata_list(self) -> List[Dict[str, object]]:
        return [
            {
                "id": b.block_id,
                "rect": [round(v, 1) for v in b.rect],
                "source": b.source_text,
                "translation": b.translated_text,
                "is_vertical": b.is_vertical,
                "skipped": b.skipped,
            }
            for b in self.blocks
        ]


# ---------------------------------------------------------------------------
# Stage 1: Non-translatable & cross-domain abbreviation filter
# ---------------------------------------------------------------------------

def _is_non_translatable_token(tok: str, preserve_abbreviations: bool = True) -> bool:
    t = tok.strip("()[]{}<>.,;:!?'\"`~·•—–-+*/=|\\")
    if not t:
        return True
    if not _ALPHA_RE.search(t):
        return True
    if _NUMERIC_TOKEN_RE.match(t) or _VERSION_RE.match(t):
        return True
    if _URL_EMAIL_RE.match(t):
        return True
    if len(t) == 1 and not _CJK_CHAR_RE.search(t):
        return True
    if _VAR_TOKEN_RE.match(t) and not t.islower():
        # Single uppercase/indexed math variable like Q, K, V, W1, h_t, L2
        return True
    if _DIM_TOKEN_RE.match(t) and len(t) <= 10:
        # e.g. NxD, HxW, 3x3, C/2
        return True
    if preserve_abbreviations:
        if _SUB_UNIT_RE.match(t):
            return True
        if _CONSONANT_ONLY_CAPS_RE.match(t):
            return True
        if _UPPER_ACRONYM_RE.match(t):
            base = t[:-1] if (t.endswith("s") and len(t) >= 3 and t[:-1].isupper()) else t
            if base not in _COMMON_CAPS_WORDS:
                return True
        if _CAMEL_OR_ALNUM_ID_RE.match(t) and len(t) <= 18:
            # e.g. Conv2d, LayerNorm, ResNet-50, ReLU, GELU, ViT, GPT-4, LoRA, PyTorch
            return True
    return False


def is_math_formula_text(text: str) -> bool:
    """Detect standalone display equations / math fragments so original crisp PDF equations stay untouched."""
    s = (text or "").strip()
    if not s or _CJK_CHAR_RE.search(s):
        return False
    math_hits = _MATH_SYM_RE.findall(s)
    if not math_hits:
        return False

    # Count normal non-math English prose words (len >= 4)
    prose_words = [w for w in _PROSE_WORD_RE.findall(s) if w.lower() not in _MATH_FUNC_WORDS]
    # Strong equation indicators (=, ∑, ∫, ∈, ≤, ≥, Greek letters, log(...))
    has_strong_op = bool(re.search(r"[=∑∫∏∈∉≤≥≈≠±∞√∂∇αβγδεθλμσπωΣΔΠΩℒ]|log\s*\(|exp\s*\(|σ\s*\(", s))

    if has_strong_op and len(prose_words) == 0:
        return True
    if len(math_hits) >= 3 and len(prose_words) <= 1 and len(s) <= 85:
        return True
    return False


def is_pure_numeric_or_symbol_box(text: str) -> bool:
    """Fast pre-clustering check for standalone numbers / ticks / single math vars / equations."""
    s = (text or "").strip()
    if not s:
        return True
    if _PANEL_MARKER_RE.match(s) and not _CJK_CHAR_RE.search(s):
        return True
    if is_math_formula_text(s):
        return True
    tokens = [t for t in re.split(r"[\s,;/]+", s) if t]
    if not tokens:
        return True
    return all(_is_non_translatable_token(t, preserve_abbreviations=False) for t in tokens)


def should_skip_text(
    text: str,
    target_lang: str = "auto",
    preserve_abbreviations: bool = True,
) -> bool:
    """Return True if a text block should NOT be erased or translated."""
    s = (text or "").strip()
    if not s:
        return True
    if not _ALPHA_RE.search(s):
        return True
    if _PANEL_MARKER_RE.match(s) and not _CJK_CHAR_RE.search(s):
        return True
    if is_math_formula_text(s):
        return True
    if _URL_EMAIL_RE.match(s):
        return True

    tokens = [t for t in re.split(r"[\s,;:|/]+", s) if t]
    if tokens and all(_is_non_translatable_token(t, preserve_abbreviations=preserve_abbreviations) for t in tokens):
        return True

    # Already in target language -> leave original crisp pixels untouched
    src_lang = detect_source_language(s)
    if target_lang != "auto" and src_lang == target_lang:
        return True

    return False


# ---------------------------------------------------------------------------
# Stage 2: Barrier-Aware Spatial Clustering (preserves diagram nodes & tables)
# ---------------------------------------------------------------------------

def _clamp_int(val: float, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(round(val))))


def _sample_ring_pixels(arr: np.ndarray, rect: RectF, pad: int = 3) -> np.ndarray:
    """Sample pixels in a thin ring immediately outside `rect` (shape Nx3)."""
    h_img, w_img = arr.shape[:2]
    x0 = _clamp_int(rect[0], 0, w_img - 1)
    y0 = _clamp_int(rect[1], 0, h_img - 1)
    x1 = _clamp_int(rect[2], x0 + 1, w_img)
    y1 = _clamp_int(rect[3], y0 + 1, h_img)

    ox0 = max(0, x0 - pad)
    oy0 = max(0, y0 - pad)
    ox1 = min(w_img, x1 + pad)
    oy1 = min(h_img, y1 + pad)

    strips: List[np.ndarray] = []
    if oy0 < y0:
        strips.append(arr[oy0:y0, ox0:ox1].reshape(-1, 3))
    if y1 < oy1:
        strips.append(arr[y1:oy1, ox0:ox1].reshape(-1, 3))
    if ox0 < x0:
        strips.append(arr[y0:y1, ox0:x0].reshape(-1, 3))
    if x1 < ox1:
        strips.append(arr[y0:y1, x1:ox1].reshape(-1, 3))

    if strips:
        pts = np.concatenate(strips, axis=0)
        if pts.shape[0] >= 8:
            return pts

    # Fallback: perimeter pixels inside the box itself
    roi = arr[y0:y1, x0:x1]
    if roi.size == 0:
        return np.array([[255, 255, 255]], dtype=np.uint8)
    border = np.concatenate(
        [roi[0, :], roi[-1, :], roi[:, 0], roi[:, -1]],
        axis=0,
    ).reshape(-1, 3)
    return border


def _dominant_roi_bg_color(
    img_bgr: np.ndarray,
    img_lab: np.ndarray,
    rect: RectF,
) -> Tuple[np.ndarray, np.ndarray]:
    """Find the true interior background color of `rect` via quantized color histogram mode.

    Avoids being fooled by a tight colored box border sitting 1-2px outside the OCR rect
    (e.g., thin orange box borders around '5x5 Conv' / '1x1 Conv').
    """
    h_img, w_img = img_bgr.shape[:2]
    x0 = _clamp_int(rect[0], 0, w_img - 1)
    y0 = _clamp_int(rect[1], 0, h_img - 1)
    x1 = _clamp_int(rect[2], x0 + 1, w_img)
    y1 = _clamp_int(rect[3], y0 + 1, h_img)

    roi_bgr = img_bgr[y0:y1, x0:x1].reshape(-1, 3)
    roi_lab = img_lab[y0:y1, x0:x1].reshape(-1, 3)
    if roi_bgr.shape[0] < 16:
        return np.median(roi_bgr.astype(np.float32), axis=0), np.median(roi_lab.astype(np.float32), axis=0)

    # Quantize BGR to 16-level bins (4 bits/channel) to locate the dominant background cluster
    q = (roi_bgr >> 4).astype(np.int32)
    keys = (q[:, 0] << 8) | (q[:, 1] << 4) | q[:, 2]
    uniq, counts = np.unique(keys, return_counts=True)
    best_idx = int(np.argmax(counts))
    # Only trust modal bin if it represents >= 30% of ROI pixels (true for almost all text boxes)
    if counts[best_idx] >= roi_bgr.shape[0] * 0.28:
        mask = keys == uniq[best_idx]
        return (
            np.median(roi_bgr[mask].astype(np.float32), axis=0),
            np.median(roi_lab[mask].astype(np.float32), axis=0),
        )
    return np.median(roi_bgr.astype(np.float32), axis=0), np.median(roi_lab.astype(np.float32), axis=0)


def _robust_ring_stats(
    img_bgr: np.ndarray,
    img_lab: np.ndarray,
    rect: RectF,
) -> Tuple[np.ndarray, np.ndarray, float, float]:
    """Return (bg_bgr_float, bg_lab_float, inlier_lab_std, ring_p90_p10_span)."""
    # Interior modal background is immune to tight outer box borders (e.g. orange borders on white boxes)
    dom_bgr, dom_lab = _dominant_roi_bg_color(img_bgr, img_lab, rect)

    ring_bgr = _sample_ring_pixels(img_bgr, rect, pad=2).astype(np.float32)
    ring_lab = _sample_ring_pixels(img_lab, rect, pad=2).astype(np.float32)

    # Measure ring pixels close to the interior dominant background to detect smooth gradients vs outer borders
    dists_to_dom = np.linalg.norm(ring_lab - dom_lab, axis=1)
    close_ring = ring_lab[dists_to_dom <= 35.0]
    if close_ring.shape[0] >= 8:
        lab_std = float(np.mean(np.std(close_ring, axis=0)))
        p90 = np.percentile(close_ring, 90, axis=0)
        p10 = np.percentile(close_ring, 10, axis=0)
        ring_span = float(np.linalg.norm(p90 - p10))
        # If the outer ring closely matches interior mode, refine median with inlier ring
        close_bgr = ring_bgr[dists_to_dom <= 35.0]
        if close_ring.shape[0] >= ring_lab.shape[0] * 0.55 and lab_std < 8.0:
            bg_bgr = np.median(close_bgr, axis=0)
            bg_lab = np.median(close_ring, axis=0)
        else:
            bg_bgr, bg_lab = dom_bgr, dom_lab
        return bg_bgr, bg_lab, lab_std, ring_span

    # Fallback when outer ring differs completely (tight box surrounded by border): trust interior mode
    h_img, w_img = img_lab.shape[:2]
    x0 = _clamp_int(rect[0], 0, w_img - 1)
    y0 = _clamp_int(rect[1], 0, h_img - 1)
    x1 = _clamp_int(rect[2], x0 + 1, w_img)
    y1 = _clamp_int(rect[3], y0 + 1, h_img)
    roi_lab = img_lab[y0:y1, x0:x1].reshape(-1, 3).astype(np.float32)
    roi_bg = roi_lab[np.linalg.norm(roi_lab - dom_lab, axis=1) <= 22.0]
    if roi_bg.shape[0] >= 8:
        lab_std = float(np.mean(np.std(roi_bg, axis=0)))
        ring_span = float(np.linalg.norm(np.percentile(roi_bg, 90, axis=0) - np.percentile(roi_bg, 10, axis=0)))
    else:
        lab_std, ring_span = 0.0, 0.0
    return dom_bgr, dom_lab, lab_std, ring_span


def _estimate_line_fg_lab(img_lab: np.ndarray, rect: RectF, bg_lab: np.ndarray) -> np.ndarray:
    """Estimate the foreground ink LAB color of a line (used to avoid merging differently colored legend rows)."""
    h_img, w_img = img_lab.shape[:2]
    x0 = _clamp_int(rect[0], 0, w_img - 1)
    y0 = _clamp_int(rect[1], 0, h_img - 1)
    x1 = _clamp_int(rect[2], x0 + 1, w_img)
    y1 = _clamp_int(rect[3], y0 + 1, h_img)
    roi = img_lab[y0:y1, x0:x1].reshape(-1, 3).astype(np.float32)
    if roi.size == 0:
        return np.array([0.0, 128.0, 128.0], dtype=np.float32)
    dists = np.linalg.norm(roi - bg_lab, axis=1)
    ink = roi[dists > 24.0]
    if ink.shape[0] < 6:
        top_n = max(4, int(roi.shape[0] * 0.15))
        idx = np.argpartition(dists, max(0, len(dists) - top_n))[-top_n:]
        ink = roi[idx]
    else:
        # Use darkest/most-saturated 40% of ink pixels (core of strokes, not anti-aliased fringe)
        ink_d = dists[dists > 24.0]
        top_n = max(4, int(len(ink_d) * 0.40))
        idx = np.argpartition(ink_d, max(0, len(ink_d) - top_n))[-top_n:]
        ink = ink[idx]
    return np.median(ink, axis=0)


def _left_strip_has_shared_wall(
    img_lab: np.ndarray,
    prev_rect: RectF,
    cur_rect: RectF,
    bg_lab: np.ndarray,
) -> bool:
    """Return True if the left-margin pixels beside `prev` and `cur` are a single continuous enclosing box wall."""
    h_img, w_img = img_lab.shape[:2]
    h = max(8.0, min(prev_rect[3] - prev_rect[1], cur_rect[3] - cur_rect[1]))
    x0 = min(prev_rect[0], cur_rect[0])
    sx0 = _clamp_int(x0 - max(36.0, h * 2.2), 0, w_img)
    sx1 = _clamp_int(x0 - 4.0, 0, w_img)
    sy0 = _clamp_int(prev_rect[1] + h * 0.25, 0, h_img)
    sy1 = _clamp_int(cur_rect[3] - h * 0.25, 0, h_img)
    if sx1 - sx0 < 6 or sy1 - sy0 < 8:
        return False
    strip = img_lab[sy0:sy1, sx0:sx1].astype(np.float32)
    diff = np.linalg.norm(strip - bg_lab, axis=2) > 24.0
    # A continuous vertical box wall has at least one column that stays non-bg for >= 85% of the full height
    col_fill = np.mean(diff, axis=0)
    return bool(col_fill.size > 0 and float(np.max(col_fill)) >= 0.85)


def _detect_left_markers(
    img_lab: np.ndarray,
    all_rects: Sequence[RectF],
    cur_rect: RectF,
    bg_lab: np.ndarray,
) -> Tuple[bool, bool]:
    """Return (has_left_ocr_badge, has_left_drawn_icon) for legend/table row detection.

    - `has_left_ocr_badge`: another OCR box (e.g. [Enc], [CBAM], (FPN), [Dec]) sits directly to the left
      at the same row -> HARD row boundary!
    - `has_left_drawn_icon`: drawn pixels (arrow/bullet/icon, or a box's own border) sit to the left.
    """
    x0, y0, x1, y1 = cur_rect
    h = max(8.0, y1 - y0)
    has_ocr_badge = False
    for r in all_rects:
        if r == cur_rect:
            continue
        rw = max(1.0, r[2] - r[0])
        rh = max(1.0, r[3] - r[1])
        # A legend badge (e.g. [Enc], [CBAM], (FPN)) is a horizontal box of similar height to this row
        if rh > rw * 1.45 or not (0.50 * h <= rh <= 1.75 * h):
            continue
        if r[2] <= x0 + 2.0 and (x0 - r[2]) <= max(52.0, h * 3.2):
            y_ov = min(r[3], y1) - max(r[1], y0)
            if y_ov >= 0.35 * min(h, rh):
                has_ocr_badge = True
                break

    has_drawn_icon = False
    h_img, w_img = img_lab.shape[:2]
    sx0 = _clamp_int(x0 - max(36.0, h * 2.2), 0, w_img)
    sx1 = _clamp_int(x0 - 4.0, 0, w_img)
    sy0 = _clamp_int(y0 + h * 0.10, 0, h_img)
    sy1 = _clamp_int(y1 - h * 0.10, 0, h_img)
    if sx1 - sx0 >= 10 and sy1 - sy0 >= 4:
        strip = img_lab[sy0:sy1, sx0:sx1].astype(np.float32)
        diff = np.linalg.norm(strip - bg_lab, axis=2)
        if float(np.mean(diff > 24.0)) >= 0.06:
            has_drawn_icon = True
    return has_ocr_badge, has_drawn_icon


def _has_horizontal_barrier(
    img_bgr: np.ndarray,
    img_lab: np.ndarray,
    edges: np.ndarray,
    rect_a: RectF,
    rect_b: RectF,
    bg_lab_a: np.ndarray,
    bg_lab_b: np.ndarray,
) -> bool:
    """Detect whether a box border, divider, or color boundary separates stacked rects A (top) and B (bottom)."""
    if float(np.linalg.norm(bg_lab_a - bg_lab_b)) > 20.0:
        return True

    h_img, w_img = edges.shape[:2]
    # Trim 2px away from ascenders/descenders so tightly stacked text lines inside one box
    # never trigger false horizontal border detections.
    y_start = _clamp_int(rect_a[3] + 2, 0, h_img)
    y_end = _clamp_int(rect_b[1] - 2, 0, h_img)
    if y_end - y_start < 2:
        return False

    x_start = _clamp_int(max(rect_a[0], rect_b[0]), 0, w_img)
    x_end = _clamp_int(min(rect_a[2], rect_b[2]), 0, w_img)
    if x_end - x_start < 10:
        x_start = _clamp_int(min(rect_a[0], rect_b[0]), 0, w_img)
        x_end = _clamp_int(max(rect_a[2], rect_b[2]), 0, w_img)
    if x_end - x_start < 6:
        return False

    strip_edges = edges[y_start:y_end, x_start:x_end]
    row_density = np.mean(strip_edges > 0, axis=1)
    if row_density.size > 0 and float(np.max(row_density)) >= 0.42:
        return True

    # Also check if a solid colored bar/band sits in the gap (different from shared bg_lab)
    strip_lab = img_lab[y_start:y_end, x_start:x_end].astype(np.float32)
    mean_bg = 0.5 * (bg_lab_a + bg_lab_b)
    diff = np.linalg.norm(strip_lab - mean_bg, axis=2)
    row_diff_ratio = np.mean(diff > 22.0, axis=1)
    if row_diff_ratio.size > 0 and float(np.max(row_diff_ratio)) >= 0.50:
        return True

    return False


def _has_vertical_barrier(
    img_lab: np.ndarray,
    edges: np.ndarray,
    rect_a: RectF,
    rect_b: RectF,
    bg_lab_a: np.ndarray,
    bg_lab_b: np.ndarray,
) -> bool:
    """Detect whether a vertical border, table column line, or color boundary separates side-by-side A and B."""
    if float(np.linalg.norm(bg_lab_a - bg_lab_b)) > 20.0:
        return True

    h_img, w_img = edges.shape[:2]
    x_start = _clamp_int(rect_a[2] + 1, 0, w_img)
    x_end = _clamp_int(rect_b[0] - 1, 0, w_img)
    if x_end - x_start < 2:
        return False

    y_start = _clamp_int(max(rect_a[1], rect_b[1]), 0, h_img)
    y_end = _clamp_int(min(rect_a[3], rect_b[3]), 0, h_img)
    if y_end - y_start < 6:
        return False

    strip_edges = edges[y_start:y_end, x_start:x_end]
    col_density = np.mean(strip_edges > 0, axis=0)
    if col_density.size > 0 and float(np.max(col_density)) >= 0.42:
        return True

    strip_lab = img_lab[y_start:y_end, x_start:x_end].astype(np.float32)
    mean_bg = 0.5 * (bg_lab_a + bg_lab_b)
    diff = np.linalg.norm(strip_lab - mean_bg, axis=2)
    col_diff_ratio = np.mean(diff > 22.0, axis=0)
    if col_diff_ratio.size > 0 and float(np.max(col_diff_ratio)) >= 0.50:
        return True

    return False


def _join_texts(a: str, b: str) -> str:
    a = a.strip()
    b = b.strip()
    if not a:
        return b
    if not b:
        return a
    if a.endswith("-") and len(a) > 1 and a[-2].isalpha() and b[0].isalpha():
        return a[:-1] + b
    if _CJK_CHAR_RE.search(a[-1]) and _CJK_CHAR_RE.search(b[0]):
        return a + b
    return f"{a} {b}"


def cluster_ocr_boxes(
    boxes: Sequence[OCRBox],
    img_bgr: np.ndarray,
    img_lab: np.ndarray,
    edges: np.ndarray,
    target_lang: str = "auto",
    preserve_abbreviations: bool = True,
) -> List[ImageTextBlock]:
    """Cluster raw OCR boxes into logical diagram/table/paragraph blocks without crossing borders."""
    if not boxes:
        return []

    # Separate vertical boxes, standalone pure-numeric/symbol boxes, and regular horizontal boxes
    vertical_boxes: List[OCRBox] = []
    numeric_boxes: List[OCRBox] = []
    horiz_boxes: List[OCRBox] = []

    for b in boxes:
        if b.is_vertical:
            vertical_boxes.append(b)
        elif is_pure_numeric_or_symbol_box(b.text):
            numeric_boxes.append(b)
        else:
            horiz_boxes.append(b)

    # Precompute background LAB for horizontal boxes
    h_bgs = [_robust_ring_stats(img_bgr, img_lab, b.rect)[1] for b in horiz_boxes]

    # Step 2A: Merge tightly adjacent fragments on the same visual line (e.g. split words)
    order = sorted(range(len(horiz_boxes)), key=lambda i: (horiz_boxes[i].rect[1], horiz_boxes[i].rect[0]))
    line_groups: List[List[int]] = []
    for idx in order:
        cur = horiz_boxes[idx]
        cur_h = max(1.0, cur.rect[3] - cur.rect[1])
        placed = False
        for grp in line_groups:
            last_idx = grp[-1]
            prev = horiz_boxes[last_idx]
            prev_h = max(1.0, prev.rect[3] - prev.rect[1])
            min_h = min(cur_h, prev_h)
            max_h = max(cur_h, prev_h)
            if max_h / min_h > 1.42:
                continue
            y_overlap = min(cur.rect[3], prev.rect[3]) - max(cur.rect[1], prev.rect[1])
            if y_overlap < 0.55 * min_h:
                continue
            x_gap = cur.rect[0] - prev.rect[2]
            if x_gap < -0.25 * min_h or x_gap > 0.85 * min_h:
                continue
            if _has_vertical_barrier(img_lab, edges, prev.rect, cur.rect, h_bgs[last_idx], h_bgs[idx]):
                continue
            grp.append(idx)
            placed = True
            break
        if not placed:
            line_groups.append([idx])

    # Build merged horizontal lines
    @dataclass
    class _LineItem:
        rect: RectF
        text: str
        height: float
        angle_deg: float
        bg_lab: np.ndarray
        fg_lab: np.ndarray
        has_left_ocr_badge: bool
        has_left_drawn_icon: bool

    all_box_rects = [b.rect for b in boxes]
    lines: List[_LineItem] = []
    for grp in line_groups:
        grp.sort(key=lambda i: horiz_boxes[i].rect[0])
        x0 = min(horiz_boxes[i].rect[0] for i in grp)
        y0 = min(horiz_boxes[i].rect[1] for i in grp)
        x1 = max(horiz_boxes[i].rect[2] for i in grp)
        y1 = max(horiz_boxes[i].rect[3] for i in grp)
        txt = ""
        for i in grp:
            txt = _join_texts(txt, horiz_boxes[i].text)
        avg_h = float(np.mean([horiz_boxes[i].rect[3] - horiz_boxes[i].rect[1] for i in grp]))
        ang = horiz_boxes[grp[0]].angle_deg
        lrect = (x0, y0, x1, y1)
        bg_lab = _robust_ring_stats(img_bgr, img_lab, lrect)[1]
        fg_lab = _estimate_line_fg_lab(img_lab, lrect, bg_lab)
        left_badge, left_icon = _detect_left_markers(img_lab, all_box_rects, lrect, bg_lab)
        lines.append(
            _LineItem(
                rect=lrect,
                text=txt,
                height=avg_h,
                angle_deg=ang,
                bg_lab=bg_lab,
                fg_lab=fg_lab,
                has_left_ocr_badge=left_badge,
                has_left_drawn_icon=left_icon,
            )
        )

    # Step 2B: Merge stacked multi-line text inside the same node/paragraph (barrier + legend + color aware)
    lines.sort(key=lambda ln: (ln.rect[1], ln.rect[0]))
    block_groups: List[List[_LineItem]] = []
    for ln in lines:
        best_grp: Optional[List[_LineItem]] = None
        best_gap = 1e9
        for grp in block_groups:
            prev = grp[-1]
            # Never merge tilted lines into horizontal blocks
            if abs(prev.angle_deg - ln.angle_deg) > 5.0:
                continue
            min_h = max(1.0, min(prev.height, ln.height))
            max_h = max(prev.height, ln.height)
            if max_h / min_h > 1.45:
                continue
            avg_h = 0.5 * (prev.height + ln.height)
            v_gap = ln.rect[1] - prev.rect[3]
            if v_gap < -0.2 * avg_h or v_gap > 0.72 * avg_h:
                continue

            # 1. Foreground ink color jump -> separate legend/label item (e.g. black -> orange -> blue)
            if float(np.linalg.norm(prev.fg_lab - ln.fg_lab)) > 24.0:
                continue

            pw = max(1.0, prev.rect[2] - prev.rect[0])
            cw = max(1.0, ln.rect[2] - ln.rect[0])
            x_overlap = min(prev.rect[2], ln.rect[2]) - max(prev.rect[0], ln.rect[0])
            left_aligned = abs(prev.rect[0] - ln.rect[0]) <= max(10.0, 0.65 * avg_h)
            prev_cx = 0.5 * (prev.rect[0] + prev.rect[2])
            cur_cx = 0.5 * (ln.rect[0] + ln.rect[2])
            center_aligned = abs(prev_cx - cur_cx) <= max(12.0, 0.28 * max(pw, cw))
            tight_center = abs(prev_cx - cur_cx) <= max(6.0, 0.14 * max(pw, cw))

            # 2. Legend/table row boundary checks:
            #    - Another OCR badge directly to the left (e.g. [Enc], [CBAM], (FPN)) is a HARD row boundary!
            #    - A drawn icon/arrow on the left is also a row boundary unless:
            #      (a) `ln` is a lowercase wrap continuation ("dur" + "ing training"),
            #      (b) `ln` is tightly centered inside a small node ("Output" + "Layer"), or
            #      (c) the left ink is a single continuous enclosing box wall shared by `prev` and `ln`.
            cur_stripped = ln.text.lstrip()
            cur_starts_lower = bool(cur_stripped) and cur_stripped[0].islower()
            if ln.has_left_ocr_badge and not cur_starts_lower:
                continue
            if ln.has_left_drawn_icon and not cur_starts_lower and not tight_center:
                if not _left_strip_has_shared_wall(img_lab, prev.rect, ln.rect, ln.bg_lab):
                    continue

            if x_overlap < 0.30 * min(pw, cw) and not left_aligned and not center_aligned:
                continue
            if not (left_aligned or center_aligned or x_overlap >= 0.50 * min(pw, cw)):
                continue

            # 3. Typographic wrap plausibility for left-aligned non-centered items:
            #    If `prev` is a short standalone title (e.g. "Encoder", width 50px) and `ln` is much wider
            #    and starts with uppercase (e.g. "Convolutional Block..."), `prev` did NOT wrap into `ln`!
            prev_ends_hyphen = prev.text.rstrip().endswith("-")
            cur_starts_upper = bool(ln.text.lstrip()) and ln.text.lstrip()[0].isupper()
            if (
                left_aligned
                and not center_aligned
                and not prev_ends_hyphen
                and cur_starts_upper
                and pw < cw * 0.68
            ):
                continue

            if _has_horizontal_barrier(img_bgr, img_lab, edges, prev.rect, ln.rect, prev.bg_lab, ln.bg_lab):
                continue

            if v_gap < best_gap:
                best_gap = v_gap
                best_grp = grp

        if best_grp is not None:
            best_grp.append(ln)
        else:
            block_groups.append([ln])

    blocks: List[ImageTextBlock] = []
    bid = 0

    for grp in block_groups:
        x0 = min(ln.rect[0] for ln in grp)
        y0 = min(ln.rect[1] for ln in grp)
        x1 = max(ln.rect[2] for ln in grp)
        y1 = max(ln.rect[3] for ln in grp)
        text = ""
        for ln in grp:
            text = _join_texts(text, ln.text)
        orig_h = float(np.median([ln.height for ln in grp]))
        # Infer alignment: centered if multi-line centers match better than left edges, or short standalone node
        if len(grp) >= 2:
            left_spread = max(ln.rect[0] for ln in grp) - min(ln.rect[0] for ln in grp)
            cx_vals = [0.5 * (ln.rect[0] + ln.rect[2]) for ln in grp]
            cx_spread = max(cx_vals) - min(cx_vals)
            align = "center" if (cx_spread + 2.5 < left_spread) else "left"
        else:
            # Legend descriptions sitting right of an icon/badge should stay crisply left-aligned
            has_legend_left = grp[0].has_left_ocr_badge or grp[0].has_left_drawn_icon
            align = "left" if has_legend_left else ("center" if (len(text) <= 28 and (x1 - x0) < 260) else "left")

        skipped = should_skip_text(
            text,
            target_lang=target_lang,
            preserve_abbreviations=preserve_abbreviations,
        )
        blocks.append(
            ImageTextBlock(
                block_id=bid,
                rect=(x0, y0, x1, y1),
                expand_rect=(x0, y0, x1, y1),
                line_rects=[ln.rect for ln in grp],
                orig_line_height=orig_h,
                angle_deg=grp[0].angle_deg,
                is_vertical=False,
                align=align,
                source_text=text,
                skipped=skipped,
            )
        )
        bid += 1

    # Add vertical blocks (e.g., 90-degree Y-axis chart labels)
    for vb in vertical_boxes:
        skipped = should_skip_text(
            vb.text,
            target_lang=target_lang,
            preserve_abbreviations=preserve_abbreviations,
        )
        line_thickness = max(8.0, vb.rect[2] - vb.rect[0])
        blocks.append(
            ImageTextBlock(
                block_id=bid,
                rect=vb.rect,
                expand_rect=vb.rect,
                line_rects=[vb.rect],
                orig_line_height=line_thickness,
                angle_deg=vb.angle_deg,
                is_vertical=True,
                align="center",
                source_text=vb.text.strip(),
                skipped=skipped,
            )
        )
        bid += 1

    # Keep numeric/symbol boxes as skipped obstacles so safe expansion never collides with them
    for nb in numeric_boxes:
        blocks.append(
            ImageTextBlock(
                block_id=bid,
                rect=nb.rect,
                expand_rect=nb.rect,
                line_rects=[nb.rect],
                orig_line_height=max(8.0, nb.rect[3] - nb.rect[1]),
                angle_deg=nb.angle_deg,
                is_vertical=False,
                align="center",
                source_text=nb.text.strip(),
                skipped=True,
            )
        )
        bid += 1

    return blocks


# ---------------------------------------------------------------------------
# Stage 3 & 4: Border-Preserving Stroke Inpainting, WCAG Contrast & Safe Expand
# ---------------------------------------------------------------------------

def _relative_luminance(rgb: RGB) -> float:
    def _lin(c: int) -> float:
        s = c / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    return 0.2126 * _lin(rgb[0]) + 0.7152 * _lin(rgb[1]) + 0.0722 * _lin(rgb[2])


def wcag_contrast_ratio(fg: RGB, bg: RGB) -> float:
    l1 = _relative_luminance(fg)
    l2 = _relative_luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def ensure_wcag_contrast(fg: RGB, bg: RGB, min_ratio: float = 4.5) -> RGB:
    if wcag_contrast_ratio(fg, bg) >= min_ratio:
        return fg
    dark = (24, 24, 27)
    light = (248, 250, 252)
    return dark if wcag_contrast_ratio(dark, bg) >= wcag_contrast_ratio(light, bg) else light


def _remove_border_line_components(stroke_mask: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Separate genuine text strokes from long straight box/table border lines touching ROI edges.

    Returns (clean_stroke_mask, protected_border_mask).
    """
    rh, rw = stroke_mask.shape[:2]
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(stroke_mask, connectivity=8)
    clean = np.zeros_like(stroke_mask)
    protected = np.zeros_like(stroke_mask)

    for c in range(1, num_labels):
        cx = int(stats[c, cv2.CC_STAT_LEFT])
        cy = int(stats[c, cv2.CC_STAT_TOP])
        cw = int(stats[c, cv2.CC_STAT_WIDTH])
        ch = int(stats[c, cv2.CC_STAT_HEIGHT])
        area = int(stats[c, cv2.CC_STAT_AREA])

        touches_edge = (cx <= 1) or (cy <= 1) or (cx + cw >= rw - 1) or (cy + ch >= rh - 1)
        is_horiz_border = touches_edge and cw >= max(16, int(0.82 * rw)) and ch <= max(4, int(0.22 * rh))
        is_vert_border = touches_edge and ch >= max(16, int(0.82 * rh)) and cw <= max(4, int(0.22 * rw))
        # Also protect an L-shaped corner frame touching two borders with low fill ratio
        is_frame_border = (
            touches_edge
            and cw >= max(18, int(0.85 * rw))
            and ch >= max(14, int(0.85 * rh))
            and (area / float(max(1, cw * ch))) < 0.35
        )
        if is_horiz_border or is_vert_border or is_frame_border:
            protected[labels == c] = 255
        else:
            clean[labels == c] = 255

    return clean, protected


def extract_colors_and_inpaint(
    img_bgr: np.ndarray,
    img_lab: np.ndarray,
    blocks: Sequence[ImageTextBlock],
) -> Image.Image:
    """Erase original text strokes while preserving diagram borders/tables, and populate bg/fg RGB."""
    h_img, w_img = img_bgr.shape[:2]
    clean_bgr = img_bgr.copy()
    complex_inpaint_mask = np.zeros((h_img, w_img), dtype=np.uint8)
    complex_protected_mask = np.zeros((h_img, w_img), dtype=np.uint8)
    kernel_1 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))

    for blk in blocks:
        if blk.skipped:
            continue

        bg_bgr, _bg_lab, lab_std, ring_span = _robust_ring_stats(img_bgr, img_lab, blk.rect)
        bg_rgb: RGB = (
            int(np.clip(round(bg_bgr[2]), 0, 255)),
            int(np.clip(round(bg_bgr[1]), 0, 255)),
            int(np.clip(round(bg_bgr[0]), 0, 255)),
        )
        blk.bg_rgb = bg_rgb
        blk.bg_std = lab_std
        # Smooth gradients have ring_span >= 8 -> Telea inpaint seamlessly, no frosted pill needed.
        # Busy textures/photos have lab_std >= 16 -> Telea inpaint + subtle frosted pill for legibility.
        blk.needs_inpaint = (lab_std >= 4.0) or (ring_span >= 8.0)
        blk.is_complex_bg = lab_std >= 16.0

        fg_samples: List[np.ndarray] = []

        for lrect in (blk.line_rects or [blk.rect]):
            # Pad by 2px so tall ascenders/descenders at OCR box edges are cleanly erased
            # (tight box borders remain safe via _remove_border_line_components).
            x0 = _clamp_int(lrect[0] - 2, 0, w_img - 1)
            y0 = _clamp_int(lrect[1] - 2, 0, h_img - 1)
            x1 = _clamp_int(lrect[2] + 2, x0 + 1, w_img)
            y1 = _clamp_int(lrect[3] + 2, y0 + 1, h_img)

            roi_bgr = img_bgr[y0:y1, x0:x1]
            if roi_bgr.size == 0:
                continue

            l_bg_bgr, _, l_std, l_span = _robust_ring_stats(img_bgr, img_lab, lrect)
            use_telea = (l_std >= 4.0) or (l_span >= 8.0) or blk.needs_inpaint
            dist = np.linalg.norm(roi_bgr.astype(np.float32) - l_bg_bgr.astype(np.float32), axis=2)

            if not use_telea:
                thr = max(22.0, min(58.0, float(np.percentile(dist, 60)) * 0.55 + 18.0))
                raw_mask = (dist > thr).astype(np.uint8) * 255
            else:
                thr = max(26.0, l_std * 2.4)
                color_mask = (dist > thr).astype(np.uint8) * 255
                gray_roi = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2GRAY)
                blk_sz = max(7, min(21, (min(roi_bgr.shape[:2]) // 2) * 2 + 1))
                bg_gray = 0.114 * l_bg_bgr[0] + 0.587 * l_bg_bgr[1] + 0.299 * l_bg_bgr[2]
                if bg_gray >= 128.0:
                    adp = cv2.adaptiveThreshold(
                        gray_roi, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, blk_sz, 7
                    )
                else:
                    adp = cv2.adaptiveThreshold(
                        gray_roi, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, blk_sz, -7
                    )
                raw_mask = cv2.bitwise_or(color_mask, adp)

            stroke_clean, border_prot = _remove_border_line_components(raw_mask)

            # Sample true ink core pixels for foreground color estimation
            ink_idx = stroke_clean > 0
            if np.any(ink_idx):
                ink_dists = dist[ink_idx]
                ink_pixels = roi_bgr[ink_idx]
                top_k = max(4, int(len(ink_dists) * 0.35))
                top_idx = np.argpartition(ink_dists, max(0, len(ink_dists) - top_k))[-top_k:]
                fg_samples.append(ink_pixels[top_idx])

            # Dilate slightly to remove anti-aliased fringes without touching protected borders
            dil_iter = 1 if not use_telea else 2
            erase_mask = cv2.dilate(stroke_clean, kernel_1, iterations=dil_iter)
            if np.any(border_prot > 0):
                erase_mask[border_prot > 0] = 0

            if not use_telea:
                fill_color = np.clip(np.round(l_bg_bgr), 0, 255).astype(np.uint8)
                sub = clean_bgr[y0:y1, x0:x1]
                sub[erase_mask > 0] = fill_color
                # Subtle 1px feather blend around erased pixels for seamless anti-aliasing
                ring = cv2.dilate(erase_mask, kernel_1, iterations=1)
                ring[erase_mask > 0] = 0
                if np.any(border_prot > 0):
                    ring[border_prot > 0] = 0
                if np.any(ring > 0):
                    sub[ring > 0] = (
                        0.65 * sub[ring > 0].astype(np.float32) + 0.35 * l_bg_bgr
                    ).astype(np.uint8)
            else:
                complex_inpaint_mask[y0:y1, x0:x1] = cv2.bitwise_or(
                    complex_inpaint_mask[y0:y1, x0:x1], erase_mask
                )
                complex_protected_mask[y0:y1, x0:x1] = cv2.bitwise_or(
                    complex_protected_mask[y0:y1, x0:x1], border_prot
                )

        if fg_samples:
            all_fg = np.concatenate(fg_samples, axis=0).astype(np.float32)
            med_fg_bgr = np.median(all_fg, axis=0)
            fg_rgb: RGB = (
                int(np.clip(round(med_fg_bgr[2]), 0, 255)),
                int(np.clip(round(med_fg_bgr[1]), 0, 255)),
                int(np.clip(round(med_fg_bgr[0]), 0, 255)),
            )
            blk.fg_rgb = ensure_wcag_contrast(fg_rgb, bg_rgb, min_ratio=4.5)
        else:
            blk.fg_rgb = ensure_wcag_contrast((24, 24, 27), bg_rgb, min_ratio=4.5)

    # Execute OpenCV Telea inpainting once for all complex-background regions
    if np.any(complex_inpaint_mask > 0):
        complex_inpaint_mask[complex_protected_mask > 0] = 0
        clean_bgr = cv2.inpaint(clean_bgr, complex_inpaint_mask, inpaintRadius=3, flags=cv2.INPAINT_TELEA)

    clean_rgb = cv2.cvtColor(clean_bgr, cv2.COLOR_BGR2RGB)
    return Image.fromarray(clean_rgb)


def _rects_overlap(a: RectF, b: RectF, margin: float = 2.0) -> bool:
    return not (
        a[2] + margin <= b[0]
        or b[2] + margin <= a[0]
        or a[3] + margin <= b[1]
        or b[3] + margin <= a[1]
    )


def compute_safe_expand_rects(
    img_bgr: np.ndarray,
    edges: np.ndarray,
    blocks: Sequence[ImageTextBlock],
) -> None:
    """Probe obstacle-free same-color whitespace around each active block for longer translations."""
    h_img, w_img = img_bgr.shape[:2]

    for blk in blocks:
        if blk.skipped or blk.is_vertical or blk.is_complex_bg:
            blk.expand_rect = blk.rect
            continue

        x0, y0, x1, y1 = blk.rect
        bw = max(1.0, x1 - x0)
        bh = max(1.0, y1 - y0)
        max_dx = min(28, max(4, int(bw * 0.25)))
        max_dy = min(14, max(3, int(bh * 0.22)))
        bg_bgr = np.array([blk.bg_rgb[2], blk.bg_rgb[1], blk.bg_rgb[0]], dtype=np.float32)

        others = [o.rect for o in blocks if o.block_id != blk.block_id]

        def _strip_clear(sx0: int, sy0: int, sx1: int, sy1: int) -> bool:
            if sx0 < 1 or sy0 < 1 or sx1 >= w_img - 1 or sy1 >= h_img - 1:
                return False
            cand = (float(sx0), float(sy0), float(sx1), float(sy1))
            for o in others:
                if _rects_overlap(cand, o, margin=3.0):
                    return False
            if np.any(edges[sy0:sy1, sx0:sx1] > 0):
                return False
            patch = img_bgr[sy0:sy1, sx0:sx1].astype(np.float32)
            diff = np.linalg.norm(patch - bg_bgr, axis=2)
            return float(np.mean(diff > 24.0)) < 0.08

        ex0 = int(math.floor(x0))
        ey0 = int(math.floor(y0))
        ex1 = int(math.ceil(x1))
        ey1 = int(math.ceil(y1))

        # Keep >= 6px breathing buffer from edges/borders so expanded text never crowds box borders
        border_buf = 6
        avail_l = 0
        avail_r = 0
        for _ in range(max_dx):
            if _strip_clear(ex0 - avail_l - border_buf - 1, ey0, ex0 - avail_l - border_buf, ey1):
                avail_l += 1
            else:
                break
        for _ in range(max_dx):
            if _strip_clear(ex1 + avail_r + border_buf, ey0, ex1 + avail_r + border_buf + 1, ey1):
                avail_r += 1
            else:
                break

        if blk.align == "left":
            # Keep left-aligned text anchored to its original left margin; expand rightward only
            ex1 += avail_r
        else:
            # Expand symmetrically around center so node labels stay optically centered
            sym = min(avail_l, avail_r)
            ex0 -= sym
            ex1 += sym

        for _ in range(max_dy):
            if _strip_clear(ex0, ey0 - border_buf - 1, ex1, ey0 - border_buf):
                ey0 -= 1
            else:
                break
        for _ in range(max_dy):
            if _strip_clear(ex0, ey1 + border_buf, ex1, ey1 + border_buf + 1):
                ey1 += 1
            else:
                break

        blk.expand_rect = (float(ex0), float(ey0), float(ex1), float(ey1))


# ---------------------------------------------------------------------------
# Stage 5: Model-Aware Deduplicated Translation (zero misalignment guarantee)
# ---------------------------------------------------------------------------

def _clean_block_translation(text: str) -> str:
    s = (text or "").strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "“" and s[-1] == "”")):
        inner = s[1:-1]
        if '"' not in inner and "“" not in inner:
            s = inner
    # Flatten accidental multi-blank lines inside compact diagram labels
    s = re.sub(r"\s*\n+\s*", " ", s).strip()
    return s


def _translate_single_text(
    translator: OllamaTranslator,
    text: str,
    model_id: str,
    target_lang: str,
    cpu_only: bool,
    keep_alive: str,
    glossary: Optional[Dict[str, str]],
    translation_style: str,
    custom_styles: Optional[Dict[str, str]],
    should_cancel: Optional[Callable[[], bool]] = None,
    enable_repetition_guard: bool = True,
) -> str:
    chunks: List[str] = []
    rep_clean = ""
    for chunk, metrics in translator.translate_stream(
        text=text,
        model_id=model_id,
        target_lang=target_lang,
        cpu_only=cpu_only,
        keep_alive=keep_alive,
        should_cancel=should_cancel,
        glossary=glossary,
        translation_style=translation_style,
        custom_styles=custom_styles,
        enable_repetition_guard=enable_repetition_guard,
    ):
        if should_cancel and should_cancel():
            return ""
        if chunk:
            chunks.append(chunk)
        if metrics is not None and metrics.aborted_repetition and metrics.clean_text:
            rep_clean = metrics.clean_text
    return _clean_block_translation(rep_clean or "".join(chunks))


def _try_llm_json_batch(
    translator: OllamaTranslator,
    batch_items: List[Tuple[str, str]],  # [(id_str, source_text), ...]
    all_context_texts: List[str],
    model_id: str,
    target_lang: str,
    cpu_only: bool,
    keep_alive: str,
    glossary: Optional[Dict[str, str]],
    preserve_abbreviations: bool,
    should_cancel: Optional[Callable[[], bool]] = None,
) -> Dict[str, str]:
    """Translate a small batch via strict JSON ID map for general LLMs; returns only valid matched IDs."""
    if not batch_items:
        return {}
    sample_concat = " ".join(t for _, t in batch_items)
    _, tgt_code = resolve_language_pair(sample_concat, target_lang)
    tgt_name = {"zh": "简体中文", "en": "English", "ja": "日本語", "ko": "한국어"}.get(tgt_code, "简体中文")

    abbr_rule = (
        "保留括号或独立的专业英文缩写（如 FFN、MLP、CNN、GPU、DNA、MRI）原样不强行展开。"
        if preserve_abbreviations
        else ""
    )
    gloss_hint = ""
    if glossary:
        matched = [(k, v) for k, v in glossary.items() if k.lower() in sample_concat.lower()][:12]
        if matched:
            gloss_hint = "术语对照：" + "；".join(f"{k}->{v}" for k, v in matched) + "。"

    ctx_preview = " | ".join(t[:40] for t in all_context_texts[:16])
    payload_obj = {k: v for k, v in batch_items}
    sys_prompt = (
        f"你是一名专业图表与界面本地化翻译引擎。请将输入 JSON 中每个键对应的文本精准、简练地翻译为{tgt_name}，"
        "适合放回原图文本框中（译文尽量精炼，不要添加解释）。"
        f"{abbr_rule}{gloss_hint}"
        "严格要求：仅输出一个合法 JSON 对象，必须保留与输入完全一致的键名，不要输出 Markdown 代码块或任何多余文字。"
    )
    user_prompt = (
        f"整图上下文参考（勿翻译）：{ctx_preview}\n\n"
        f"待翻译 JSON：\n{json.dumps(payload_obj, ensure_ascii=False)}"
    )

    try:
        chunks: List[str] = []
        messages = [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_prompt},
        ]
        if translator.backend == "openai":
            req = {"model": model_id, "messages": messages, "stream": True, "temperature": 0.1}
            stream = translator._stream_openai_chat(req, should_cancel=should_cancel)
        else:
            options: Dict[str, object] = {"temperature": 0.1, "top_p": 0.9}
            if cpu_only:
                options["num_gpu"] = 0
            req = {
                "model": model_id,
                "messages": messages,
                "stream": True,
                "think": False,
                "keep_alive": keep_alive,
                "options": options,
            }
            stream = translator._stream_ollama_chat(req, should_cancel=should_cancel)

        for chunk, _ in stream:
            if should_cancel and should_cancel():
                return {}
            if chunk:
                chunks.append(chunk)

        raw = "".join(chunks).strip()
        # Strip optional ```json ... ``` wrapper
        raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
        raw = re.sub(r"\s*```$", "", raw)
        m = re.search(r"\{[\s\S]*\}", raw)
        if not m:
            return {}
        parsed = json.loads(m.group(0))
        if not isinstance(parsed, dict):
            return {}

        valid: Dict[str, str] = {}
        expected_keys = {k for k, _ in batch_items}
        for k in expected_keys:
            val = parsed.get(k)
            if isinstance(val, str) and val.strip():
                valid[k] = _clean_block_translation(val)
        return valid
    except Exception:
        return {}


def translate_image_blocks(
    blocks: Sequence[ImageTextBlock],
    translator: OllamaTranslator,
    model_id: str,
    target_lang: str = "auto",
    cpu_only: bool = False,
    keep_alive: str = "10m",
    glossary: Optional[Dict[str, str]] = None,
    translation_style: str = "default",
    custom_styles: Optional[Dict[str, str]] = None,
    preserve_abbreviations: bool = True,
    should_cancel: Optional[Callable[[], bool]] = None,
    on_progress: Optional[Callable[[int, int], None]] = None,
    single_translate_fn: Optional[Callable[[str], str]] = None,
    enable_repetition_guard: bool = True,
) -> float:
    """Translate all active blocks with deduplication & model-aware misalignment protection."""
    t0 = time.perf_counter()
    active = [b for b in blocks if not b.skipped and b.source_text.strip()]
    if not active:
        return 0.0

    # Deduplicate identical text labels across the diagram
    unique_order: List[str] = []
    text_to_blocks: Dict[str, List[ImageTextBlock]] = {}
    for b in active:
        key = b.source_text.strip()
        if key not in text_to_blocks:
            unique_order.append(key)
            text_to_blocks[key] = []
        text_to_blocks[key].append(b)

    total_unique = len(unique_order)
    done_unique = 0

    def _assign(src_key: str, translated: str) -> None:
        nonlocal done_unique
        for blk in text_to_blocks[src_key]:
            blk.translated_text = translated
        done_unique += 1
        if on_progress is not None:
            on_progress(done_unique, total_unique)

    # Custom injected single-text translator (e.g. unit tests / mocks)
    if single_translate_fn is not None:
        for key in unique_order:
            if should_cancel and should_cancel():
                break
            _assign(key, _clean_block_translation(single_translate_fn(key)))
        return (time.perf_counter() - t0) * 1000.0

    style = infer_model_style(model_id)
    pending_single: List[str] = []

    if style == "llm" and total_unique >= 4:
        # General LLMs: strict JSON ID batches of <= 8 items, missing items fall back individually
        batch_size = 8
        for start in range(0, total_unique, batch_size):
            if should_cancel and should_cancel():
                break
            chunk_keys = unique_order[start : start + batch_size]
            batch_items = [(str(i), txt) for i, txt in enumerate(chunk_keys)]
            res_map = _try_llm_json_batch(
                translator=translator,
                batch_items=batch_items,
                all_context_texts=unique_order,
                model_id=model_id,
                target_lang=target_lang,
                cpu_only=cpu_only,
                keep_alive=keep_alive,
                glossary=glossary,
                preserve_abbreviations=preserve_abbreviations,
                should_cancel=should_cancel,
            )
            for i, txt in enumerate(chunk_keys):
                val = res_map.get(str(i))
                if val:
                    _assign(txt, val)
                else:
                    pending_single.append(txt)
    else:
        pending_single = list(unique_order)

    # Dedicated MT models (hy-mt1.5 / translategemma) or LLM fallback items: per-box exact translation
    if pending_single and not (should_cancel and should_cancel()):
        workers = 1 if cpu_only else min(2, len(pending_single))
        if workers <= 1:
            for txt in pending_single:
                if should_cancel and should_cancel():
                    break
                out = _translate_single_text(
                    translator=translator,
                    text=txt,
                    model_id=model_id,
                    target_lang=target_lang,
                    cpu_only=cpu_only,
                    keep_alive=keep_alive,
                    glossary=glossary,
                    translation_style=translation_style,
                    custom_styles=custom_styles,
                    should_cancel=should_cancel,
                    enable_repetition_guard=enable_repetition_guard,
                )
                if out:
                    _assign(txt, out)
        else:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                fut_map = {
                    pool.submit(
                        _translate_single_text,
                        translator,
                        txt,
                        model_id,
                        target_lang,
                        cpu_only,
                        keep_alive,
                        glossary,
                        translation_style,
                        custom_styles,
                        should_cancel,
                        enable_repetition_guard,
                    ): txt
                    for txt in pending_single
                }
                for fut in as_completed(fut_map):
                    if should_cancel and should_cancel():
                        break
                    txt = fut_map[fut]
                    try:
                        out = fut.result()
                    except Exception:
                        out = ""
                    if out:
                        _assign(txt, out)

    return (time.perf_counter() - t0) * 1000.0


# ---------------------------------------------------------------------------
# End-to-End Orchestrator
# ---------------------------------------------------------------------------

class InPlaceImageTranslator:
    """High-level coordinator running OCR -> Filter -> Cluster -> Stroke Inpaint -> Translate."""

    def __init__(self, ocr_engine: LocalOCREngine, translator: OllamaTranslator) -> None:
        self.ocr = ocr_engine
        self.translator = translator

    def prepare_layout(
        self,
        image: Image.Image,
        target_lang: str = "auto",
        preserve_abbreviations: bool = True,
    ) -> ImageTranslationResult:
        """Run CPU-only OCR, barrier-aware clustering, border-preserving inpainting, and safe expansion."""
        rgb = image.convert("RGB")
        if rgb.width < 4 or rgb.height < 4:
            return ImageTranslationResult(original_image=rgb, clean_bg_image=rgb.copy(), blocks=[])
        boxes, ocr_ms = self.ocr.recognize_boxes(rgb, use_cls=True, min_score=0.38)

        t_inp = time.perf_counter()
        img_bgr = cv2.cvtColor(np.asarray(rgb), cv2.COLOR_RGB2BGR)
        img_lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        edges = cv2.Canny(gray, 50, 140)

        blocks = cluster_ocr_boxes(
            boxes=boxes,
            img_bgr=img_bgr,
            img_lab=img_lab,
            edges=edges,
            target_lang=target_lang,
            preserve_abbreviations=preserve_abbreviations,
        )
        clean_bg = extract_colors_and_inpaint(img_bgr, img_lab, blocks)
        compute_safe_expand_rects(img_bgr, edges, blocks)
        inpaint_ms = (time.perf_counter() - t_inp) * 1000.0

        return ImageTranslationResult(
            original_image=rgb,
            clean_bg_image=clean_bg,
            blocks=blocks,
            ocr_ms=ocr_ms,
            inpaint_ms=inpaint_ms,
        )

    def translate_prepared(
        self,
        result: ImageTranslationResult,
        config: AppConfig,
        model_id: Optional[str] = None,
        target_lang: Optional[str] = None,
        preserve_abbreviations: Optional[bool] = None,
        should_cancel: Optional[Callable[[], bool]] = None,
        on_progress: Optional[Callable[[int, int], None]] = None,
        single_translate_fn: Optional[Callable[[str], str]] = None,
    ) -> ImageTranslationResult:
        eff_model = model_id or config.default_model
        eff_lang = target_lang or config.target_lang
        eff_abbr = (
            config.image_preserve_abbreviations
            if preserve_abbreviations is None
            else preserve_abbreviations
        )
        result.model_id = eff_model
        result.translate_ms = translate_image_blocks(
            blocks=result.blocks,
            translator=self.translator,
            model_id=eff_model,
            target_lang=eff_lang,
            cpu_only=config.cpu_only,
            keep_alive=config.keep_alive,
            glossary=config.glossary,
            translation_style=config.translation_style,
            custom_styles=config.custom_styles,
            preserve_abbreviations=eff_abbr,
            should_cancel=should_cancel,
            on_progress=on_progress,
            single_translate_fn=single_translate_fn,
            enable_repetition_guard=getattr(config, "enable_repetition_guard", True),
        )
        return result

    def translate_image(
        self,
        image: Image.Image,
        config: AppConfig,
        model_id: Optional[str] = None,
        target_lang: Optional[str] = None,
        preserve_abbreviations: Optional[bool] = None,
        should_cancel: Optional[Callable[[], bool]] = None,
        on_layout_ready: Optional[Callable[[ImageTranslationResult], None]] = None,
        on_progress: Optional[Callable[[int, int], None]] = None,
        single_translate_fn: Optional[Callable[[str], str]] = None,
    ) -> ImageTranslationResult:
        eff_lang = target_lang or config.target_lang
        eff_abbr = (
            config.image_preserve_abbreviations
            if preserve_abbreviations is None
            else preserve_abbreviations
        )
        result = self.prepare_layout(
            image=image,
            target_lang=eff_lang,
            preserve_abbreviations=eff_abbr,
        )
        if on_layout_ready is not None:
            on_layout_ready(result)
        if should_cancel and should_cancel():
            return result
        return self.translate_prepared(
            result=result,
            config=config,
            model_id=model_id,
            target_lang=eff_lang,
            preserve_abbreviations=eff_abbr,
            should_cancel=should_cancel,
            on_progress=on_progress,
            single_translate_fn=single_translate_fn,
        )
