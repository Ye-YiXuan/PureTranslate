"""Pure-Python offline academic citation filter, Markdown renderer & LaTeX-to-SVG math engine.

Zero external dependencies beyond Python stdlib (rendered at 2x HiDPI via PySide6.QtSvg
in Desktop QTextBrowser). Mirrors SciLocalTranslate's Zotero/Browser citation & math rules so
all three clients + the local OpenAI gateway behave consistently.
"""
from __future__ import annotations

import html
import math
import re
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Tuple


# ==================== Pangu Spacing (W3C CLREQ) ====================

_CJK_RANGE = r"\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af"
_CJK_TO_LATIN = re.compile(rf"([{_CJK_RANGE}])([A-Za-z0-9@\$%])")
_LATIN_TO_CJK = re.compile(rf"([A-Za-z0-9%])([{_CJK_RANGE}])")


def pangu_spacing(text: str) -> str:
    """Apply quarter-space aesthetic between CJK and Latin/digits without mangling URLs/paths."""
    if not text:
        return text
    out: List[str] = []
    for line in text.split("\n"):
        if "http://" in line or "https://" in line or ":\\" in line:
            out.append(line)
            continue
        s = _CJK_TO_LATIN.sub(r"\1 \2", line)
        s = _LATIN_TO_CJK.sub(r"\1 \2", s)
        out.append(s)
    return "\n".join(out)


# ==================== Smart Academic Citation Detection & Stripping ====================

@dataclass
class CitationHit:
    start: int
    end: int
    raw: str
    kind: str  # "bracket" | "author-year" | "superscript" | "pdf-sup"


_NON_AUTHOR_PREFIX_RE = re.compile(
    r"^(?:Fig(?:ure)?|Table|Tab|Eq(?:uation)?|Section|Sec|Chapter|Ch|Appendix|"
    r"Model|Dataset|Version|Release|Step|Case|Group|Phase|Stage|Sample|Run|"
    r"Test|Trial|Part|Line|Page|Vol|No|图|表|式|公式|第\d|模型|数据集)\b",
    re.IGNORECASE,
)

_NAME_CHAR = r"[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u0300-\u036F\u02B0-\u02FF\u00A8\u00B4\u00B8'\-\u2019.]"
_NAME_START = r"[A-Z\u00C0-\u024F\u1E00-\u1EFF]"

_AUTHOR_YEAR_SEG_RE = re.compile(
    r"^(?:(?:see|cf\.?|e\.g\.?,?|i\.e\.?,?|for\s+example,?|also|reviewed\s+in|"
    r"adapted\s+from|cited\s+in|如|见|参见)\s+)*"
    rf"(?:{_NAME_START}{_NAME_CHAR}+"
    rf"(?:\s+(?:van|von|de|del|della|da|di|le|la|du|al|el|bin|st\.?|der|den|ter|ten)\s+{_NAME_START}{_NAME_CHAR}+"
    rf"|\s+{_NAME_START}{_NAME_CHAR}+){{0,3}}"
    rf"(?:\s*(?:et\s+al\.?|(?:&|and|und|et)\s+{_NAME_START}{_NAME_CHAR}+(?:\s+{_NAME_START}{_NAME_CHAR}+){{0,2}}))?"
    r"|[\u4e00-\u9fff]{2,4}(?:等|(?:与|和|、)[\u4e00-\u9fff]{2,4})?)"
    r"[,，]?\s*(?:19|20)\d{2}[a-z]?"
    r"(?:\s*[,，;；]\s*(?:(?:19|20)\d{2}[a-z]?|[a-z]|pp?\.?\s*\d+(?:\s*[-–—]\s*\d+)?))*$"
)

_SPACING_ACCENTS_RE = re.compile(r"[\u02C7\u02CA\u02CB\u02C6\u02DC\u00B4\u00A8\u00B8]")
_BRACKET_CITE_RE = re.compile(
    r"[\[【［]([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?(?:\s*[,，;；]\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)[\]】］]"
)
_PAREN_CITE_RE = re.compile(r"[(（]([^()（）]{4,900})[)）]")
_UNI_SUP_CITE_RE = re.compile(
    r"([.,;:!?。，；：！？)）]|(?<![A-Za-z0-9])[A-Za-z]{4,}|[\u4e00-\u9fff])"
    r"([¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹,，⁻–-]*)(?![A-Za-z0-9⁰¹²³⁴⁵⁶⁷⁸⁹])"
)
_PDF_MULTI_SUP_RE = re.compile(
    r"([A-Za-z\u4e00-\u9fff][.,;)])"
    r"([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2}|(?:\s*,\s*[1-9]\d{0,2})+)"
    r"(?:\s*,\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)"
    r"(?=$|[\s.,;:!?。，；：！？)）])"
)
_PDF_SINGLE_SUP_RE = re.compile(
    r"([A-Za-z\u4e00-\u9fff][.;)])([1-9]\d{0,2})(?=$|\s+[A-Z\u4e00-\u9fff]|\s*\n)"
)


def _normalize_citation_candidate(raw: str) -> str:
    s = _SPACING_ACCENTS_RE.sub("", raw or "")
    return re.sub(r"\s+", " ", s).strip()


def is_author_year_citation(inner: str) -> bool:
    trimmed = (inner or "").strip()
    if not trimmed or len(trimmed) > 900:
        return False
    if not re.search(r"(?:19|20)\d{2}", trimmed):
        return False
    parts = [p for p in re.split(r"\s*[;；]\s*", trimmed) if p]
    if not parts:
        return False
    for part in parts:
        norm = _normalize_citation_candidate(part)
        if not norm or _NON_AUTHOR_PREFIX_RE.match(norm):
            return False
        if not _AUTHOR_YEAR_SEG_RE.match(norm):
            return False
    return True


def find_citations(text: str) -> List[CitationHit]:
    s = str(text or "")
    if not s:
        return []
    hits: List[CitationHit] = []

    def add_hit(start: int, end: int, raw: str, kind: str) -> None:
        if end <= start:
            return
        for h in hits:
            if start < h.end and end > h.start:
                return
        hits.append(CitationHit(start=start, end=end, raw=raw, kind=kind))

    for m in _BRACKET_CITE_RE.finditer(s):
        idx = m.start()
        if idx > 0:
            before = s[max(0, idx - 4) : idx]
            if re.search(r"(?:^|[^A-Za-z])[A-Za-z]{1,2}$", before):
                continue
        add_hit(idx, m.end(), m.group(0), "bracket")

    for m in _PAREN_CITE_RE.finditer(s):
        if is_author_year_citation(m.group(1)):
            add_hit(m.start(), m.end(), m.group(0), "author-year")

    for m in _UNI_SUP_CITE_RE.finditer(s):
        start = m.start() + len(m.group(1))
        add_hit(start, start + len(m.group(2)), m.group(2), "superscript")

    for m in _PDF_MULTI_SUP_RE.finditer(s):
        start = m.start() + len(m.group(1))
        add_hit(start, start + len(m.group(2)), m.group(2), "pdf-sup")

    for m in _PDF_SINGLE_SUP_RE.finditer(s):
        start = m.start() + len(m.group(1))
        add_hit(start, start + len(m.group(2)), m.group(2), "pdf-sup")

    hits.sort(key=lambda h: h.start)
    return hits


def strip_citations(text: str) -> Tuple[str, List[CitationHit]]:
    s = str(text or "")
    hits = find_citations(s)
    if not hits:
        return s, []
    parts: List[str] = []
    pos = 0
    for h in hits:
        parts.append(s[pos : h.start])
        pos = h.end
    parts.append(s[pos:])
    out = "".join(parts)
    out = re.sub(r"[ \t]+([.,;:!?。，；：！？)）])", r"\1", out)
    out = re.sub(r"([(\（])[ \t]+", r"\1", out)
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r" *\n *", "\n", out).strip()
    return out, hits


# ==================== LaTeX Extraction & Normalization ====================

_LATEX_TAG_RE = re.compile(r"\\tag\*?\{([^{}]+)\}\s*$")
_TRAILING_TEX_SPACE_RE = re.compile(r"(?:\\qquad|\\quad|\\,|\\;|\\:|\\ )+$")
_MIDLINE_DISPLAY_MATH_RE = re.compile(
    r"([^\n]*?)\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*"
    r"(?:[,，.。;；]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?\s*([,，.。;；]?)"
)
_HEAVY_INLINE_RE = re.compile(
    r"\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$\s*(?:[,，]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?"
)
_CURRENCY_GUARD_RE = re.compile(
    r"^\d[\d,.]*\s+(?:to|and|or|-|–|—|至|到)\s+\d|^\d[\d,.]*\s+[A-Za-z]{2,}",
    re.IGNORECASE,
)


def extract_latex_tag(raw_latex: str) -> Tuple[str, str]:
    expr = (raw_latex or "").strip()
    tag = ""
    m = _LATEX_TAG_RE.search(expr)
    if m:
        tag = m.group(1).strip()
        expr = expr[: m.start()].strip()
    expr = _TRAILING_TEX_SPACE_RE.sub("", expr).strip()
    return expr, tag


def is_heavy_equation_latex(latex: str) -> bool:
    s = (latex or "").strip()
    if not s:
        return False
    if r"\begin{" in s:
        return True
    has_eq = bool(re.search(r"=|\\leq|\\geq|\\approx|\\equiv|\\propto|\\sim", s))
    has_heavy_op = bool(re.search(r"\\(?:d?frac|sum|prod|int|iint|oint|lim|sqrt)", s))
    if has_eq and has_heavy_op:
        return True
    if has_eq and len(s) >= 24:
        return True
    return False


def normalize_display_math_layout(raw: str) -> str:
    text = str(raw or "").replace("\r\n", "\n").replace("\r", "\n")

    def _lift_display(m: re.Match) -> str:
        before = (m.group(1) or "").strip()
        expr = (m.group(2) or m.group(3) or "").strip()
        eq_num = m.group(4) or ""
        tag_part = f" \\tag{{{eq_num}}}" if eq_num else ""
        prefix = f"{before}\n" if before else ""
        return f"{prefix}$${expr}{tag_part}$$\n"

    text = _MIDLINE_DISPLAY_MATH_RE.sub(_lift_display, text)

    out_lines: List[str] = []
    for line in text.split("\n"):
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("```") or trimmed.startswith("$$"):
            out_lines.append(line)
            continue
        cursor = 0
        pieces: List[str] = []
        found_heavy = False
        for m in _HEAVY_INLINE_RE.finditer(trimmed):
            inner = m.group(1).strip()
            if _CURRENCY_GUARD_RE.match(inner) or not is_heavy_equation_latex(inner):
                continue
            found_heavy = True
            before = trimmed[cursor : m.start()].strip()
            if before:
                pieces.append(before)
            eq_tag = f" \\tag{{{m.group(2)}}}" if m.group(2) else ""
            pieces.append(f"$${inner}{eq_tag}$$")
            cursor = m.end()
        if not found_heavy:
            out_lines.append(line)
        else:
            after = re.sub(r"^[,，.。;；]+\s*", "", trimmed[cursor:].strip())
            if after and not re.match(r"^[,，.。;；]+$", after):
                pieces.append(after)
            out_lines.extend(pieces)
    return "\n".join(out_lines)


def extract_latex_formulas(text: str) -> List[str]:
    """Extract all display and inline LaTeX formulas from translation text for Copy LaTeX."""
    if not text:
        return []
    found: List[str] = []
    scan = str(text)
    # Remove fenced code blocks so code dollar signs aren't captured
    scan = re.sub(r"```[\s\S]*?```", "", scan)

    pattern = re.compile(
        r"\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$"
    )
    for m in pattern.finditer(scan):
        raw = (m.group(1) or m.group(2) or m.group(3) or m.group(4) or "").strip()
        if not raw:
            continue
        if m.group(4) and _CURRENCY_GUARD_RE.match(raw):
            continue
        if m.group(1) or m.group(2):
            found.append(f"$${raw}$$")
        else:
            found.append(f"${raw}$")
    return found


# ==================== Pure-Python LaTeX -> Crisp SVG Math Renderer ====================

_LATEX_SYMBOLS: Dict[str, str] = {
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ϵ", "varepsilon": "ε",
    "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ",
    "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "varpi": "ϖ",
    "rho": "ρ", "varrho": "ϱ", "sigma": "σ", "varsigma": "ς", "tau": "τ", "upsilon": "υ",
    "phi": "ϕ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
    "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π",
    "Sigma": "Σ", "Upsilon": "Υ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
    "times": "×", "cdot": "·", "cdotp": "·", "pm": "±", "mp": "∓", "div": "÷", "ast": "∗", "star": "⋆",
    "circ": "∘", "bullet": "•", "oplus": "⊕", "otimes": "⊗", "odot": "⊙",
    "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "neq": "≠", "ne": "≠", "approx": "≈",
    "equiv": "≡", "sim": "∼", "simeq": "≃", "cong": "≅", "propto": "∝", "ll": "≪", "gg": "≫",
    "in": "∈", "notin": "∉", "ni": "∋", "subset": "⊂", "subseteq": "⊆", "supset": "⊃", "supseteq": "⊇",
    "cup": "∪", "cap": "∩", "setminus": "∖", "emptyset": "∅", "varnothing": "∅",
    "forall": "∀", "exists": "∃", "neg": "¬", "lnot": "¬", "land": "∧", "wedge": "∧", "lor": "∨", "vee": "∨",
    "to": "→", "rightarrow": "→", "leftarrow": "←", "leftrightarrow": "↔", "mapsto": "↦",
    "Rightarrow": "⇒", "Leftarrow": "⇐", "Leftrightarrow": "⇔", "implies": "⇒", "iff": "⇔",
    "uparrow": "↑", "downarrow": "↓",
    "infty": "∞", "partial": "∂", "nabla": "∇", "prime": "′", "degree": "°", "angle": "∠",
    "perp": "⊥", "parallel": "∥", "dagger": "†", "ddagger": "‡", "ell": "ℓ", "hbar": "ℏ",
    "ldots": "…", "cdots": "⋯", "dots": "…", "vdots": "⋮", "ddots": "⋱",
    "sum": "∑", "prod": "∏", "coprod": "∐", "int": "∫", "iint": "∬", "iiint": "∭", "oint": "∮",
    "bigcup": "⋃", "bigcap": "⋂", "bigoplus": "⨁", "bigotimes": "⨂",
    "langle": "⟨", "rangle": "⟩", "lfloor": "⌊", "rfloor": "⌋", "lceil": "⌈", "rceil": "⌉",
    "mid": "|", "Vert": "‖", "|": "‖", "{": "{", "}": "}", "%": "%", "&": "&", "_": "_", "#": "#", "$": "$",
    ",": "\u2009", ";": "\u2005", ":": "\u2005", "!": "", " ": "\u00A0", "quad": "\u2001", "qquad": "\u2001\u2001",
}

_LATEX_FUNCS = {
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "coth", "log", "ln", "lg", "exp",
    "lim", "limsup", "liminf", "max", "min", "sup", "inf", "arg", "argmin", "argmax",
    "det", "dim", "ker", "hom", "deg", "gcd", "Pr", "softmax", "sigmoid", "Re", "Im", "tr", "diag",
}

_BIG_OPS = {"∑", "∏", "∐", "∫", "∬", "∭", "∮", "⋃", "⋂", "⨁", "⨂", "lim", "max", "min", "sup", "inf", "argmax", "argmin"}
_STACKED_OPS = {"∑", "∏", "∐", "⋃", "⋂", "⨁", "⨂", "lim", "max", "min", "sup", "inf", "argmax", "argmin"}
_SPACED_BINARY_OPS = {"=", "+", "-", "−", "×", "±", "∓", "÷", "≤", "≥", "≠", "≈", "≡", "∼", "∝", "∈", "∉", "⊂", "⊆", "→", "←", "↔", "⇒", "⇔", "<", ">"}

_ACCENTS = {
    "hat": "^", "widehat": "^", "bar": "¯", "overline": "¯", "tilde": "~", "widetilde": "~",
    "vec": "→", "dot": "˙", "ddot": "¨", "check": "ˇ", "breve": "˘",
}

_BLACKBOARD = {
    "A": "𝔸", "B": "𝔹", "C": "ℂ", "D": "𝔻", "E": "𝔼", "F": "𝔽", "G": "𝔾", "H": "ℍ",
    "I": "𝕀", "J": "𝕁", "K": "𝕂", "L": "𝕃", "M": "𝕄", "N": "ℕ", "O": "𝕆", "P": "ℙ",
    "Q": "ℚ", "R": "ℝ", "S": "𝕊", "T": "𝕋", "U": "𝕌", "V": "𝕍", "W": "𝕎", "X": "𝕏",
    "Y": "𝕐", "Z": "ℤ",
}

_MATH_FONT = "Cambria Math, STIX Two Math, Georgia, Times New Roman, serif"


def _tokenize_latex(src: str) -> List[Tuple[str, str]]:
    tokens: List[Tuple[str, str]] = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        if ch.isspace():
            i += 1
            continue
        if ch == "\\":
            if i + 1 < n and src[i + 1] == "\\":
                tokens.append(("rowsep", "\\\\"))
                i += 2
                continue
            j = i + 1
            if j < n and src[j].isalpha():
                while j < n and src[j].isalpha():
                    j += 1
                tokens.append(("cmd", src[i + 1 : j]))
                i = j
            elif j < n:
                tokens.append(("cmd", src[j]))
                i = j + 1
            else:
                i += 1
            continue
        if ch in "{}_^&":
            tokens.append((ch, ch))
            i += 1
            continue
        if ch.isdigit():
            j = i
            while j < n and (src[j].isdigit() or src[j] == "."):
                j += 1
            tokens.append(("num", src[i:j]))
            i = j
            continue
        if ch.isalpha():
            tokens.append(("id", ch))
            i += 1
            continue
        tokens.append(("op", ch))
        i += 1
    return tokens


@dataclass
class _MBox:
    """Positioned SVG math fragment with baseline metrics (y=0 is baseline)."""
    w: float
    asc: float
    desc: float
    svg: str
    is_big_op: bool = False
    is_stacked_op: bool = False


def _estimate_text_width(text: str, size: float, italic: bool = False) -> float:
    w = 0.0
    for ch in text:
        if ch in "ilI1.,;:|!()[]'":
            w += 0.34
        elif ch in "mwMW∑∏∫":
            w += 0.88
        elif ord(ch) > 0x2E80:
            w += 1.02
        elif ch in "LTJFY":
            w += 0.54
        elif ch.isupper():
            w += 0.64
        elif ch.isspace():
            w += 0.28
        else:
            w += 0.56
    if italic:
        w += 0.08
    return max(size * 0.25, w * size)


def _text_box(
    text: str,
    size: float,
    color: str,
    italic: bool = False,
    bold: bool = False,
    pad_x: float = 0.0,
) -> _MBox:
    if not text:
        return _MBox(0.0, size * 0.72, size * 0.22, "")
    tw = _estimate_text_width(text, size, italic=italic)
    style_parts = [f"font-family:{_MATH_FONT}", f"font-size:{size:.2f}px", f"fill:{color}"]
    if italic:
        style_parts.append("font-style:italic")
    if bold:
        style_parts.append("font-weight:700")
    style = ";".join(style_parts)
    esc = html.escape(text)
    svg = f'<text x="{pad_x:.2f}" y="0" style="{style}">{esc}</text>'
    return _MBox(
        w=tw + pad_x * 2,
        asc=size * 0.78,
        desc=size * 0.24,
        svg=svg,
    )


def _hbox(items: List[_MBox], gap: float = 0.0) -> _MBox:
    if not items:
        return _MBox(0.0, 0.0, 0.0, "")
    x = 0.0
    asc = 0.0
    desc = 0.0
    parts: List[str] = []
    for idx, b in enumerate(items):
        if idx > 0:
            x += gap
        if b.svg:
            parts.append(f'<g transform="translate({x:.2f},0)">{b.svg}</g>')
        x += b.w
        asc = max(asc, b.asc)
        desc = max(desc, b.desc)
    return _MBox(x, asc, desc, "".join(parts))


def _fence_svg(sym: str, h: float, asc: float, desc: float, size: float, color: str) -> _MBox:
    if not sym or sym == ".":
        return _MBox(0.0, asc, desc, "")
    total_h = max(size * 1.1, h)
    top = -asc
    bot = desc
    mid = (top + bot) / 2.0
    sw = max(1.0, size * 0.075)
    if sym in "()":
        w = max(size * 0.38, min(size * 0.7, total_h * 0.22))
        if sym == "(":
            d = f"M {w*0.82:.2f} {top:.2f} Q {w*0.08:.2f} {mid:.2f} {w*0.82:.2f} {bot:.2f}"
        else:
            d = f"M {w*0.18:.2f} {top:.2f} Q {w*0.92:.2f} {mid:.2f} {w*0.18:.2f} {bot:.2f}"
        svg = f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw:.2f}" stroke-linecap="round"/>'
        return _MBox(w, asc, desc, svg)
    if sym in "[]":
        w = max(size * 0.36, size * 0.42)
        if sym == "[":
            d = f"M {w*0.85:.2f} {top:.2f} H {w*0.25:.2f} V {bot:.2f} H {w*0.85:.2f}"
        else:
            d = f"M {w*0.15:.2f} {top:.2f} H {w*0.75:.2f} V {bot:.2f} H {w*0.15:.2f}"
        svg = f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw:.2f}" stroke-linejoin="miter"/>'
        return _MBox(w, asc, desc, svg)
    if sym in "{}":
        w = max(size * 0.46, size * 0.52)
        if sym == "{":
            d = (
                f"M {w*0.85:.2f} {top:.2f} C {w*0.4:.2f} {top:.2f} {w*0.45:.2f} {mid:.2f} {w*0.15:.2f} {mid:.2f} "
                f"C {w*0.45:.2f} {mid:.2f} {w*0.4:.2f} {bot:.2f} {w*0.85:.2f} {bot:.2f}"
            )
        else:
            d = (
                f"M {w*0.15:.2f} {top:.2f} C {w*0.6:.2f} {top:.2f} {w*0.55:.2f} {mid:.2f} {w*0.85:.2f} {mid:.2f} "
                f"C {w*0.55:.2f} {mid:.2f} {w*0.6:.2f} {bot:.2f} {w*0.15:.2f} {bot:.2f}"
            )
        svg = f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw:.2f}" stroke-linecap="round"/>'
        return _MBox(w, asc, desc, svg)
    if sym in ("|", "‖"):
        w = size * (0.42 if sym == "‖" else 0.28)
        if sym == "‖":
            svg = (
                f'<line x1="{w*0.32:.2f}" y1="{top:.2f}" x2="{w*0.32:.2f}" y2="{bot:.2f}" stroke="{color}" stroke-width="{sw:.2f}"/>'
                f'<line x1="{w*0.68:.2f}" y1="{top:.2f}" x2="{w*0.68:.2f}" y2="{bot:.2f}" stroke="{color}" stroke-width="{sw:.2f}"/>'
            )
        else:
            svg = f'<line x1="{w*0.5:.2f}" y1="{top:.2f}" x2="{w*0.5:.2f}" y2="{bot:.2f}" stroke="{color}" stroke-width="{sw:.2f}"/>'
        return _MBox(w, asc, desc, svg)
    return _text_box(sym, size, color, italic=False, pad_x=size * 0.05)


class _LatexSvgCompiler:
    def __init__(self, tokens: List[Tuple[str, str]], color: str, display_mode: bool) -> None:
        self.tokens = tokens
        self.pos = 0
        self.color = color
        self.display_mode = display_mode

    def peek(self) -> Optional[Tuple[str, str]]:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def next(self) -> Optional[Tuple[str, str]]:
        tok = self.peek()
        if tok is not None:
            self.pos += 1
        return tok

    def read_raw_group(self) -> str:
        tok = self.peek()
        if tok is None:
            return ""
        if tok[0] == "{":
            self.next()
            depth = 1
            parts: List[str] = []
            while self.pos < len(self.tokens) and depth > 0:
                cur = self.next()
                assert cur is not None
                if cur[0] == "{":
                    depth += 1
                elif cur[0] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                elif cur[0] == "cmd":
                    parts.append(_LATEX_SYMBOLS.get(cur[1], cur[1]))
                else:
                    parts.append(cur[1])
            return "".join(parts)
        self.next()
        return tok[1]

    def parse_atom(self, size: float, force_upright: bool = False, force_bold: bool = False) -> _MBox:
        tok = self.peek()
        if tok is None:
            return _MBox(0.0, size * 0.7, size * 0.2, "")
        kind, val = tok

        if kind == "{":
            self.next()
            box = self.parse_seq(size, stop_kind="}", force_upright=force_upright, force_bold=force_bold)
            if self.peek() and self.peek()[0] == "}":
                self.next()
            return box

        if kind == "num":
            self.next()
            return _text_box(val, size, self.color, italic=False, bold=force_bold)

        if kind == "id":
            self.next()
            return _text_box(val, size, self.color, italic=(not force_upright), bold=force_bold)

        if kind == "op":
            self.next()
            disp = "−" if val == "-" else val
            pad = size * 0.18 if disp in _SPACED_BINARY_OPS else (size * 0.08 if disp in ",;:" else 0.0)
            return _text_box(disp, size, self.color, italic=False, bold=force_bold, pad_x=pad)

        if kind == "cmd":
            self.next()
            cmd = val

            if cmd in ("frac", "dfrac", "tfrac"):
                sub_sz = size * (0.86 if (self.display_mode and cmd != "tfrac") else 0.74)
                num = self.parse_atom(sub_sz)
                den = self.parse_atom(sub_sz)
                w = max(num.w, den.w) + size * 0.26
                axis = -size * 0.28  # math axis above baseline
                gap = size * 0.14
                rule_h = max(0.9, size * 0.065)
                num_x = (w - num.w) / 2.0
                den_x = (w - den.w) / 2.0
                num_y = axis - gap - num.desc
                den_y = axis + gap + den.asc
                svg = (
                    f'<g transform="translate({num_x:.2f},{num_y:.2f})">{num.svg}</g>'
                    f'<line x1="{size*0.06:.2f}" y1="{axis:.2f}" x2="{w - size*0.06:.2f}" y2="{axis:.2f}" '
                    f'stroke="{self.color}" stroke-width="{rule_h:.2f}"/>'
                    f'<g transform="translate({den_x:.2f},{den_y:.2f})">{den.svg}</g>'
                )
                return _MBox(w, max(size * 0.8, -(num_y - num.asc)), max(size * 0.3, den_y + den.desc), svg)

            if cmd in ("binom", "dbinom"):
                sub_sz = size * 0.78
                num = self.parse_atom(sub_sz)
                den = self.parse_atom(sub_sz)
                inner_w = max(num.w, den.w) + size * 0.16
                axis = -size * 0.28
                gap = size * 0.14
                num_y = axis - gap - num.desc
                den_y = axis + gap + den.asc
                asc = max(size * 0.8, -(num_y - num.asc))
                desc = max(size * 0.3, den_y + den.desc)
                lf = _fence_svg("(", asc + desc, asc, desc, size, self.color)
                rf = _fence_svg(")", asc + desc, asc, desc, size, self.color)
                inner_svg = (
                    f'<g transform="translate({(inner_w - num.w)/2:.2f},{num_y:.2f})">{num.svg}</g>'
                    f'<g transform="translate({(inner_w - den.w)/2:.2f},{den_y:.2f})">{den.svg}</g>'
                )
                return _hbox([lf, _MBox(inner_w, asc, desc, inner_svg), rf], gap=size * 0.04)

            if cmd == "sqrt":
                idx_box: Optional[_MBox] = None
                if self.peek() == ("op", "["):
                    self.next()
                    idx_items: List[_MBox] = []
                    while self.peek() and self.peek() != ("op", "]"):
                        idx_items.append(self.parse_item(size * 0.56))
                    if self.peek() == ("op", "]"):
                        self.next()
                    idx_box = _hbox(idx_items)
                body = self.parse_atom(size)
                pad_top = size * 0.16
                top_y = -(body.asc + pad_top)
                bot_y = body.desc + size * 0.04
                rad_w = size * 0.62
                sw = max(1.0, size * 0.068)
                lead_w = (idx_box.w * 0.65) if idx_box else 0.0
                rx = lead_w
                total_w = rx + rad_w + body.w + size * 0.14
                path = (
                    f"M {rx:.2f} {-body.asc * 0.42:.2f} "
                    f"L {rx + rad_w * 0.26:.2f} {-body.asc * 0.48:.2f} "
                    f"L {rx + rad_w * 0.52:.2f} {bot_y * 0.72:.2f} "
                    f"L {rx + rad_w:.2f} {top_y:.2f} "
                    f"H {total_w - size * 0.04:.2f}"
                )
                parts = [
                    f'<path d="{path}" fill="none" stroke="{self.color}" stroke-width="{sw:.2f}" stroke-linejoin="round"/>',
                    f'<g transform="translate({rx + rad_w + size * 0.05:.2f},0)">{body.svg}</g>',
                ]
                if idx_box:
                    parts.append(f'<g transform="translate(0,{-body.asc * 0.58:.2f})">{idx_box.svg}</g>')
                return _MBox(total_w, abs(top_y) + sw, bot_y, "".join(parts))

            if cmd in ("text", "textrm", "mbox", "operatorname"):
                txt = self.read_raw_group()
                return _text_box(txt, size, self.color, italic=False, pad_x=size * 0.06)

            if cmd in ("mathrm", "mathsf", "mathtt"):
                return self.parse_atom(size, force_upright=True, force_bold=force_bold)

            if cmd in ("mathbf", "boldsymbol", "bm"):
                return self.parse_atom(size, force_upright=(cmd == "mathbf"), force_bold=True)

            if cmd in ("mathit", "mathcal"):
                return self.parse_atom(size, force_upright=False, force_bold=force_bold)

            if cmd == "mathbb":
                raw = self.read_raw_group()
                mapped = "".join(_BLACKBOARD.get(c, c) for c in raw)
                return _text_box(mapped, size, self.color, italic=False)

            if cmd == "underline":
                base = self.parse_atom(size)
                uy = base.desc + size * 0.1
                sw = max(0.9, size * 0.06)
                svg = (
                    base.svg
                    + f'<line x1="0" y1="{uy:.2f}" x2="{base.w:.2f}" y2="{uy:.2f}" stroke="{self.color}" stroke-width="{sw:.2f}"/>'
                )
                return _MBox(base.w, base.asc, uy + sw, svg)

            if cmd in _ACCENTS:
                base = self.parse_atom(size)
                acc_sym = _ACCENTS[cmd]
                if cmd in ("bar", "overline"):
                    ay = -(base.asc + size * 0.08)
                    sw = max(0.9, size * 0.065)
                    svg = (
                        base.svg
                        + f'<line x1="{base.w*0.08:.2f}" y1="{ay:.2f}" x2="{base.w*0.92:.2f}" y2="{ay:.2f}" '
                        f'stroke="{self.color}" stroke-width="{sw:.2f}"/>'
                    )
                    return _MBox(base.w, abs(ay) + sw, base.desc, svg)
                acc_box = _text_box(acc_sym, size * 0.78, self.color, italic=False)
                ax = (base.w - acc_box.w) / 2.0
                ay = -(base.asc * 0.72)
                svg = base.svg + f'<g transform="translate({ax:.2f},{ay:.2f})">{acc_box.svg}</g>'
                return _MBox(max(base.w, acc_box.w), base.asc + size * 0.24, base.desc, svg)

            if cmd == "left":
                open_tok = self.next()
                open_sym = _LATEX_SYMBOLS.get(open_tok[1], open_tok[1]) if open_tok and open_tok[0] == "cmd" else (open_tok[1] if open_tok else "(")
                inner = self.parse_seq(size, stop_kind="right")
                close_sym = ")"
                if self.peek() == ("cmd", "right"):
                    self.next()
                    ct = self.next()
                    if ct:
                        close_sym = _LATEX_SYMBOLS.get(ct[1], ct[1]) if ct[0] == "cmd" else ct[1]
                asc = max(inner.asc + size * 0.08, size * 0.85)
                desc = max(inner.desc + size * 0.08, size * 0.28)
                lf = _fence_svg(open_sym, asc + desc, asc, desc, size, self.color)
                rf = _fence_svg(close_sym, asc + desc, asc, desc, size, self.color)
                return _hbox([lf, inner, rf], gap=size * 0.05)

            if cmd == "begin":
                env = self.read_raw_group()
                rows: List[List[_MBox]] = []
                cur_row: List[_MBox] = []
                cur_cell: List[_MBox] = []
                while self.pos < len(self.tokens):
                    p = self.peek()
                    assert p is not None
                    if p == ("cmd", "end"):
                        self.next()
                        self.read_raw_group()
                        break
                    if p[0] == "rowsep":
                        self.next()
                        cur_row.append(_hbox(cur_cell))
                        rows.append(cur_row)
                        cur_row = []
                        cur_cell = []
                        continue
                    if p[0] == "&":
                        self.next()
                        cur_row.append(_hbox(cur_cell))
                        cur_cell = []
                        continue
                    cur_cell.append(self.parse_item(size * 0.92))
                cur_row.append(_hbox(cur_cell))
                rows.append(cur_row)

                ncols = max((len(r) for r in rows), default=1)
                col_w = [0.0] * ncols
                row_h: List[Tuple[float, float]] = []
                for r in rows:
                    ra = size * 0.72
                    rd = size * 0.24
                    for ci, cell in enumerate(r):
                        col_w[ci] = max(col_w[ci], cell.w)
                        ra = max(ra, cell.asc)
                        rd = max(rd, cell.desc)
                    row_h.append((ra, rd))

                col_gap = size * 0.65
                row_gap = size * 0.34
                total_w = sum(col_w) + col_gap * max(0, ncols - 1) + size * 0.2
                total_h = sum(a + d for a, d in row_h) + row_gap * max(0, len(rows) - 1)
                axis = -size * 0.28
                y = axis - total_h / 2.0
                parts: List[str] = []
                for r, (ra, rd) in zip(rows, row_h):
                    baseline = y + ra
                    x = size * 0.1
                    for ci, cell in enumerate(r):
                        cx = x + (col_w[ci] - cell.w) / 2.0
                        parts.append(f'<g transform="translate({cx:.2f},{baseline:.2f})">{cell.svg}</g>')
                        x += col_w[ci] + col_gap
                    y += ra + rd + row_gap
                asc = max(size * 0.8, -(axis - total_h / 2.0) + size * 0.08)
                desc = max(size * 0.3, (axis + total_h / 2.0) + size * 0.08)
                mat_box = _MBox(total_w, asc, desc, "".join(parts))
                fences = {
                    "pmatrix": ("(", ")"), "bmatrix": ("[", "]"), "Bmatrix": ("{", "}"),
                    "vmatrix": ("|", "|"), "Vmatrix": ("‖", "‖"), "cases": ("{", ""),
                }
                if env in fences:
                    lf_s, rf_s = fences[env]
                    lf = _fence_svg(lf_s, asc + desc, asc, desc, size, self.color)
                    rf = _fence_svg(rf_s, asc + desc, asc, desc, size, self.color)
                    return _hbox([lf, mat_box, rf], gap=size * 0.06)
                return mat_box

            if cmd in ("displaystyle", "textstyle", "limits", "nolimits", "big", "Big", "bigg", "Bigg"):
                return _MBox(0.0, size * 0.7, size * 0.2, "")

            if cmd in _LATEX_FUNCS:
                b = _text_box(cmd, size, self.color, italic=False, pad_x=size * 0.08)
                b.is_big_op = cmd in _BIG_OPS
                b.is_stacked_op = cmd in _STACKED_OPS
                return b

            if cmd in _LATEX_SYMBOLS:
                sym = _LATEX_SYMBOLS[cmd]
                if not sym:
                    return _MBox(0.0, size * 0.7, size * 0.2, "")
                is_big = sym in _BIG_OPS
                sym_size = size * (1.42 if (is_big and self.display_mode) else (1.18 if is_big else 1.0))
                is_greek = len(sym) == 1 and ("\u03b1" <= sym <= "\u03c9" or sym in "ϵϑϖϱςϕ")
                pad = size * 0.18 if sym in _SPACED_BINARY_OPS else (size * 0.08 if is_big else 0.0)
                b = _text_box(sym, sym_size, self.color, italic=(is_greek and not force_upright), pad_x=pad)
                if is_big:
                    # Vertically center large operator around math axis
                    shift = size * 0.14
                    b = _MBox(
                        b.w,
                        b.asc - shift + size * 0.1,
                        b.desc + shift,
                        f'<g transform="translate(0,{shift:.2f})">{b.svg}</g>',
                        is_big_op=True,
                        is_stacked_op=(sym in _STACKED_OPS),
                    )
                return b

            return _text_box(cmd, size, self.color, italic=not force_upright)

        self.next()
        return _text_box(val, size, self.color, italic=False)

    def parse_item(self, size: float, force_upright: bool = False, force_bold: bool = False) -> _MBox:
        base = self.parse_atom(size, force_upright=force_upright, force_bold=force_bold)
        sub: Optional[_MBox] = None
        sup: Optional[_MBox] = None
        sub_sz = max(8.5, size * 0.66)
        while self.peek() and self.peek()[0] in ("_", "^"):
            k = self.next()[0]
            arg = self.parse_atom(sub_sz)
            if k == "_":
                sub = arg
            else:
                sup = arg

        if sub is None and sup is None:
            return base

        # Stacked limits above/below \sum, \prod, \lim in display mode
        if self.display_mode and base.is_stacked_op:
            w = max(base.w, sub.w if sub else 0.0, sup.w if sup else 0.0)
            parts = [f'<g transform="translate({(w - base.w)/2:.2f},0)">{base.svg}</g>']
            asc = base.asc
            desc = base.desc
            if sup is not None:
                sup_y = -(base.asc + size * 0.08 + sup.desc)
                parts.append(f'<g transform="translate({(w - sup.w)/2:.2f},{sup_y:.2f})">{sup.svg}</g>')
                asc = max(asc, -(sup_y - sup.asc))
            if sub is not None:
                sub_y = base.desc + size * 0.08 + sub.asc
                parts.append(f'<g transform="translate({(w - sub.w)/2:.2f},{sub_y:.2f})">{sub.svg}</g>')
                desc = max(desc, sub_y + sub.desc)
            return _MBox(w + size * 0.08, asc, desc, "".join(parts))

        # Standard right-side subscript / superscript
        sx = base.w + size * 0.03
        parts = [base.svg]
        extra_w = 0.0
        asc = base.asc
        desc = base.desc
        if sup is not None:
            sup_y = -(base.asc * 0.56)
            parts.append(f'<g transform="translate({sx:.2f},{sup_y:.2f})">{sup.svg}</g>')
            extra_w = max(extra_w, sup.w)
            asc = max(asc, -sup_y + sup.asc)
        if sub is not None:
            sub_y = max(base.desc * 0.72, size * 0.28)
            parts.append(f'<g transform="translate({sx:.2f},{sub_y:.2f})">{sub.svg}</g>')
            extra_w = max(extra_w, sub.w)
            desc = max(desc, sub_y + sub.desc)
        return _MBox(sx + extra_w + size * 0.03, asc, desc, "".join(parts))

    def parse_seq(
        self,
        size: float,
        stop_kind: Optional[str] = None,
        force_upright: bool = False,
        force_bold: bool = False,
    ) -> _MBox:
        items: List[_MBox] = []
        while self.pos < len(self.tokens):
            p = self.peek()
            assert p is not None
            if stop_kind == "}" and p[0] == "}":
                break
            if stop_kind == "right" and p == ("cmd", "right"):
                break
            if p == ("cmd", "end") or p[0] in ("rowsep", "&"):
                break
            items.append(self.parse_item(size, force_upright=force_upright, force_bold=force_bold))
        return _hbox(items)


def latex_to_svg(
    raw_latex: str,
    color: str = "#24292f",
    font_size: int = 14,
    display_mode: bool = False,
) -> Tuple[str, int, int]:
    """Compile LaTeX into a self-contained SVG string and return (svg_xml, width_px, height_px)."""
    expr, _ = extract_latex_tag(raw_latex)
    base_size = float(font_size) * (1.14 if display_mode else 1.04)
    try:
        tokens = _tokenize_latex(expr)
        compiler = _LatexSvgCompiler(tokens, color=color, display_mode=display_mode)
        box = compiler.parse_seq(base_size)
    except Exception:
        box = _text_box(expr, base_size, color, italic=False)

    pad_x = 4.0 if display_mode else 2.0
    pad_y = 4.0 if display_mode else 2.0
    w = max(10, int(math.ceil(box.w + pad_x * 2)))
    asc = max(base_size * 0.78, box.asc)
    desc = max(base_size * 0.24, box.desc)
    h = max(14, int(math.ceil(asc + desc + pad_y * 2)))
    ty = pad_y + asc

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f'<g transform="translate({pad_x:.2f},{ty:.2f})">{box.svg}</g>'
        "</svg>"
    )
    return svg, w, h


# ==================== Rich Academic HTML Builder (for PySide6 QTextBrowser) ====================

_INLINE_RICH_RE = re.compile(
    r"(`[^`\n]+`)"
    r"|(\\\((.+?)\\\))"
    r"|(\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$)"
    r"|(\*\*\*([^*\n]+?)\*\*\*)"
    r"|(\*\*([^*\n]+?)\*\*)"
    r"|(__([^_\n]+?)__)"
    r"|(\*([^*\n]+?)\*)"
    r"|(~~([^~\n]+?)~~)"
)


def _render_prose_html(
    raw_text: str,
    citation_mode: str,
    use_pangu: bool,
    is_dark: bool,
) -> str:
    if not raw_text:
        return ""

    def fmt(s: str) -> str:
        return html.escape(pangu_spacing(s) if use_pangu else s)

    if citation_mode == "keep":
        return fmt(raw_text)

    hits = find_citations(raw_text)
    if not hits:
        return fmt(raw_text)

    cite_color = "#94a3b8" if is_dark else "#64748b"
    cite_bg = "rgba(255,255,255,0.08)" if is_dark else "rgba(15,23,42,0.06)"
    out: List[str] = []
    pos = 0
    for h in hits:
        before = raw_text[pos : h.start]
        if citation_mode == "hide":
            after_ch = raw_text[h.end : h.end + 1]
            if after_ch and after_ch in ".,;:!?。，；：！？)）":
                before = before.rstrip(" \t")
            if before:
                out.append(fmt(before))
        else:
            if before:
                out.append(fmt(before))
            label = h.raw if len(h.raw) <= 18 else (h.raw[:16] + "…)")
            out.append(
                f'<sup style="font-size:74%; color:{cite_color}; background:{cite_bg}; '
                f'padding:0 3px;">{html.escape(label)}</sup>'
            )
        pos = h.end
    tail = raw_text[pos:]
    if tail:
        out.append(fmt(tail))
    return "".join(out)


def _render_inline_html(
    text: str,
    citation_mode: str,
    use_pangu: bool,
    is_dark: bool,
    math_renderer: Optional[Callable[[str, bool], str]],
) -> str:
    if not text:
        return ""
    code_bg = "rgba(255,255,255,0.10)" if is_dark else "rgba(15,23,42,0.07)"
    out: List[str] = []
    last = 0
    for m in _INLINE_RICH_RE.finditer(text):
        if m.group(4):
            inner_math = m.group(4)[1:-1]
            if _CURRENCY_GUARD_RE.match(inner_math):
                continue
        if m.start() > last:
            out.append(_render_prose_html(text[last : m.start()], citation_mode, use_pangu, is_dark))

        if m.group(1):
            code = html.escape(m.group(1)[1:-1])
            out.append(
                f'<code style="font-family:\'Cascadia Code\',\'Consolas\',monospace; '
                f'font-size:88%; background:{code_bg}; padding:1px 4px;">{code}</code>'
            )
        elif m.group(2) or m.group(4):
            expr = (m.group(3) if m.group(2) else m.group(4)[1:-1]).strip()
            if math_renderer is not None:
                out.append(math_renderer(expr, False))
            else:
                out.append(f"<i>{html.escape(expr)}</i>")
        elif m.group(5):
            inner = _render_inline_html(m.group(6), citation_mode, use_pangu, is_dark, math_renderer)
            out.append(f"<b><i>{inner}</i></b>")
        elif m.group(7) or m.group(9):
            inner = _render_inline_html(m.group(8) or m.group(10), citation_mode, use_pangu, is_dark, math_renderer)
            out.append(f"<b>{inner}</b>")
        elif m.group(11):
            inner = _render_inline_html(m.group(12), citation_mode, use_pangu, is_dark, math_renderer)
            out.append(f"<i>{inner}</i>")
        elif m.group(13):
            inner = _render_inline_html(m.group(14), citation_mode, use_pangu, is_dark, math_renderer)
            out.append(f"<s>{inner}</s>")
        last = m.end()

    if last < len(text):
        out.append(_render_prose_html(text[last:], citation_mode, use_pangu, is_dark))
    return "".join(out)


def build_academic_html(
    text: str,
    font_family: str,
    font_size: int,
    color: str,
    muted: bool = False,
    line_height: float = 1.74,
    letter_spacing: float = 0.2,
    paragraph_spacing: int = 11,
    use_pangu: bool = True,
    citation_mode: str = "hide",
    render_markdown: bool = True,
    is_dark: bool = False,
    math_renderer: Optional[Callable[[str, bool], str]] = None,
) -> str:
    """Render rich Markdown + LaTeX math + citation-aware HTML for PySide6 QTextBrowser."""
    lh_pct = int(round(max(1.2, min(2.6, line_height)) * 100))
    if len(text) <= 24 and "\n" not in text:
        lh_pct = min(lh_pct, 155)
    pgap = max(0, min(32, int(paragraph_spacing)))
    ls = max(0.0, min(4.0, float(letter_spacing)))
    css_fonts = font_family if ("," in font_family or "'" in font_family) else (
        f"'{font_family}', 'Microsoft YaHei UI', 'Segoe UI', sans-serif"
    )

    if muted or not render_markdown:
        paras = [p.strip() for p in re.split(r"\n+", text) if p.strip()] or [""]
        blocks: List[str] = []
        for idx, para in enumerate(paras):
            mb = "0px" if idx == len(paras) - 1 else f"{pgap}px"
            body = html.escape(para) if muted else _render_prose_html(para, citation_mode, use_pangu, is_dark)
            blocks.append(f'<p style="margin:0 0 {mb} 0; line-height:{lh_pct}%;">{body}</p>')
        return (
            f'<div style="font-family:{css_fonts}; font-size:{font_size}px; color:{color}; '
            f'letter-spacing:{ls:.1f}px;">' + "".join(blocks) + "</div>"
        )

    raw = normalize_display_math_layout(text)
    lines = raw.split("\n")
    parsed_blocks: List[Dict[str, object]] = []
    i = 0
    while i < len(lines):
        trimmed = lines[i].strip()
        if not trimmed:
            i += 1
            continue

        if re.match(r"^[.。,，;；:：]+$", trimmed) and parsed_blocks and parsed_blocks[-1]["type"] == "math":
            i += 1
            continue

        if trimmed.startswith("```"):
            code_lines: List[str] = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            if i < len(lines):
                i += 1
            parsed_blocks.append({"type": "code", "text": "\n".join(code_lines)})
            continue

        if trimmed.startswith("$$") or trimmed.startswith("\\["):
            close_tok = "\\]" if trimmed.startswith("\\[") else "$$"
            extra_tag = ""
            if len(trimmed) > 4 and close_tok in trimmed[2:]:
                end_idx = trimmed.index(close_tok, 2)
                raw_math = trimmed[2:end_idx].strip()
                tail = trimmed[end_idx + 2 :].strip()
                tm = re.match(r"^[,，.。]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]", tail)
                if tm:
                    extra_tag = tm.group(1)
                i += 1
            else:
                mlines = [trimmed[2:]]
                i += 1
                while i < len(lines):
                    cur = lines[i]
                    if close_tok in cur:
                        cidx = cur.index(close_tok)
                        mlines.append(cur[:cidx])
                        tail = cur[cidx + 2 :].strip()
                        tm = re.match(r"^[,，.。]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]", tail)
                        if tm:
                            extra_tag = tm.group(1)
                        i += 1
                        break
                    mlines.append(cur)
                    i += 1
                raw_math = "\n".join(mlines).strip()
            expr, tag = extract_latex_tag(raw_math)
            parsed_blocks.append({"type": "math", "text": expr, "tag": tag or extra_tag})
            continue

        if re.match(r"^(?:---+|\*\*\*+|___+)$", trimmed):
            parsed_blocks.append({"type": "hr"})
            i += 1
            continue

        hm = re.match(r"^(#{1,4})\s+(.+)$", trimmed)
        if hm:
            parsed_blocks.append({"type": "heading", "level": min(3, len(hm.group(1))), "text": hm.group(2).strip()})
            i += 1
            continue

        if trimmed.startswith("> "):
            qlines: List[str] = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                qlines.append(re.sub(r"^>\s?", "", lines[i].strip()))
                i += 1
            parsed_blocks.append({"type": "quote", "text": " ".join(qlines)})
            continue

        if re.match(r"^[-*•]\s+", trimmed):
            items: List[str] = []
            while i < len(lines) and re.match(r"^[-*•]\s+", lines[i].strip()):
                items.append(re.sub(r"^[-*•]\s+", "", lines[i].strip()))
                i += 1
            parsed_blocks.append({"type": "ul", "items": items})
            continue

        if re.match(r"^\d+[.)]\s+", trimmed):
            items = []
            while i < len(lines) and re.match(r"^\d+[.)]\s+", lines[i].strip()):
                items.append(re.sub(r"^\d+[.)]\s+", "", lines[i].strip()))
                i += 1
            parsed_blocks.append({"type": "ol", "items": items})
            continue

        para_text = trimmed
        if parsed_blocks and parsed_blocks[-1]["type"] == "math":
            para_text = re.sub(r"^[,，]\s*", "", para_text)
            prev_math = parsed_blocks[-1]
            if not prev_math.get("tag"):
                em = re.search(r"\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]\s*([.。]?)", para_text)
                if em and em.start() < 64:
                    prev_math["tag"] = em.group(1)
                    para_text = (
                        para_text[: em.start()].rstrip()
                        + (em.group(2) or "")
                        + para_text[em.end() :]
                    ).strip()
        if para_text and not re.match(r"^[.。,，;；]+$", para_text):
            parsed_blocks.append({"type": "p", "text": para_text})
        i += 1

    if not parsed_blocks:
        parsed_blocks = [{"type": "p", "text": ""}]

    code_bg = "rgba(0,0,0,0.28)" if is_dark else "rgba(15,23,42,0.055)"
    quote_bg = "rgba(255,255,255,0.04)" if is_dark else "rgba(15,23,42,0.035)"
    quote_border = "#38bdf8" if is_dark else "#0284c7"
    math_bg = "rgba(255,255,255,0.04)" if is_dark else "rgba(15,23,42,0.028)"
    tag_color = "#9aa0a6" if is_dark else "#7a808d"

    html_blocks: List[str] = []
    for idx, b in enumerate(parsed_blocks):
        mb = "0px" if idx == len(parsed_blocks) - 1 else f"{pgap}px"
        btype = b["type"]
        if btype == "code":
            esc = html.escape(str(b["text"]))
            html_blocks.append(
                f'<pre style="margin:0 0 {mb} 0; padding:8px 10px; background:{code_bg}; '
                f'font-family:\'Cascadia Code\',\'Consolas\',monospace; font-size:{max(11, font_size - 2)}px;">'
                f"{esc}</pre>"
            )
        elif btype == "math":
            expr = str(b["text"])
            tag = str(b.get("tag") or "")
            rendered = math_renderer(expr, True) if math_renderer else f"<i>{html.escape(expr)}</i>"
            if tag:
                html_blocks.append(
                    f'<table width="100%" cellspacing="0" cellpadding="6" '
                    f'style="margin:4px 0 {mb} 0; background:{math_bg};">'
                    f'<tr><td align="center" valign="middle">{rendered}</td>'
                    f'<td width="44" align="right" valign="middle" '
                    f'style="font-size:{max(11, font_size - 2)}px; color:{tag_color};">({html.escape(tag)})</td>'
                    f"</tr></table>"
                )
            else:
                html_blocks.append(
                    f'<table width="100%" cellspacing="0" cellpadding="6" '
                    f'style="margin:4px 0 {mb} 0; background:{math_bg};">'
                    f'<tr><td align="center" valign="middle">{rendered}</td></tr></table>'
                )
        elif btype == "hr":
            html_blocks.append(f'<hr style="margin:6px 0 {mb} 0;"/>')
        elif btype == "heading":
            lvl = int(b["level"])
            h_sz = font_size + (3 if lvl == 1 else 2 if lvl == 2 else 1)
            inner = _render_inline_html(str(b["text"]), citation_mode, use_pangu, is_dark, math_renderer)
            html_blocks.append(
                f'<p style="margin:0 0 {max(4, pgap // 2)}px 0; font-size:{h_sz}px; font-weight:700; '
                f'line-height:140%;">{inner}</p>'
            )
        elif btype == "quote":
            inner = _render_inline_html(str(b["text"]), citation_mode, use_pangu, is_dark, math_renderer)
            html_blocks.append(
                f'<table width="100%" cellspacing="0" cellpadding="5" style="margin:0 0 {mb} 0; background:{quote_bg};">'
                f'<tr><td width="3" style="background:{quote_border};"></td>'
                f'<td style="padding-left:8px; line-height:{lh_pct}%;">{inner}</td></tr></table>'
            )
        elif btype in ("ul", "ol"):
            li_html = "".join(
                f'<li style="margin-bottom:3px; line-height:{lh_pct}%;">'
                f'{_render_inline_html(str(it), citation_mode, use_pangu, is_dark, math_renderer)}</li>'
                for it in b["items"]  # type: ignore[index]
            )
            html_blocks.append(f'<{btype} style="margin:0 0 {mb} 0; padding-left:18px;">{li_html}</{btype}>')
        else:
            inner = _render_inline_html(str(b["text"]), citation_mode, use_pangu, is_dark, math_renderer)
            html_blocks.append(f'<p style="margin:0 0 {mb} 0; line-height:{lh_pct}%;">{inner}</p>')

    return (
        f'<div style="font-family:{css_fonts}; font-size:{font_size}px; color:{color}; '
        f'letter-spacing:{ls:.1f}px;">'
        + "".join(html_blocks)
        + "</div>"
    )
