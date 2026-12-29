/* SciLocalTranslate for Zotero — 100% local offline scientific translator
 * Compatible with Zotero 7 - 11 (Gecko 115 - 140+)
 * Architecture:
 *  - Pure HTML5 overlay mounted directly inside Zotero's HTML5 reader document (reader.html)
 *    for 100% reliable native drag (with iframe drag-shield), middle-click close, right-click
 *    menu, double-click copy, Ctrl/Alt+Wheel, and 60fps PDF #viewerContainer scroll-following.
 *  - Smart left/right paragraph-side placement + one-click Follow/Free-Float toggle.
 *  - One-click "↗ 窗外" (Pop Out) sends any card (or stitched passage) to SciLocalTranslate Desktop
 *    (127.0.0.1:17432/popup) as a native Windows borderless floating window that can be placed
 *    anywhere outside Zotero or on a second monitor.
 *  - Cross-page & cross-column PDF selection stitching (+ 续接) with soft-hyphen repair & undo.
 *  - Uses Zotero.HTTP.request with streaming progress to bypass Gecko CORS on local Ollama.
 */
(function () {
  "use strict";

  const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
  const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const PREF_PREFIX = "extensions.scilocaltranslate.";
  const HOST_ID = "ptz-reader-host";
  const STYLE_ID = "ptz-reader-style";
  const LEGACY_HOST_ID = "puretranslate-zotero-host";
  const LEGACY_STYLE_ID = "puretranslate-zotero-style";
  const LEGACY_POPUPSET_ID = "puretranslate-zotero-popupset";
  const MENU_ITEM_ID = "scilocaltranslate-zotero-itemmenu-translate";
  const POPUP_BTN_CLASS = "scilocaltranslate-zotero-popup-btn";
  const TOOLBAR_BTN_CLASS = "scilocaltranslate-zotero-toolbar-btn";

  const DEFAULTS = {
    ollamaUrl: "http://127.0.0.1:11434",
    bridgeUrl: "http://127.0.0.1:17432",
    model: "hy-mt1.5:1.8b",
    style: "academic",
    targetLang: "auto",
    theme: "light",
    fontFamily: "auto",
    latinFontFamily: "auto",
    fontSize: 14,
    lineHeight: 1.74,
    letterSpacing: 0.2,
    paragraphSpacing: 11,
    maxCardWidth: 480,
    panguSpacing: true,
    citationMode: "hide", // "hide" | "dim" | "keep"
    renderMarkdown: true,
    cpuOnly: false,
    opacity: 0.98,
    autoPopup: false,
    preferDesktopPopup: false,
    keepAlive: "10m",
  };

  const Z_THEMES = {
    light: { zh: "温润纸白", en: "Warm Paper", dark: false, bg: "#fafaf8", border: "rgba(15,23,42,0.14)", text: "#181a1e", muted: "#7a808d", sideBg: "rgba(15,23,42,0.025)" },
    pure:  { zh: "纯白极简", en: "Pure White", dark: false, bg: "#ffffff", border: "rgba(15,23,42,0.13)", text: "#111827", muted: "#6b7280", sideBg: "rgba(248,250,252,0.9)" },
    sepia: { zh: "护眼米黄", en: "Warm Sepia", dark: false, bg: "#f7f1e3", border: "rgba(120,96,62,0.22)", text: "#3b2f23", muted: "#8a7965", sideBg: "rgba(239,231,212,0.75)" },
    dark:  { zh: "炭灰暗色", en: "Charcoal Dark", dark: true, bg: "#202124", border: "rgba(255,255,255,0.14)", text: "#eaedf2", muted: "#9aa0a6", sideBg: "rgba(255,255,255,0.03)" },
    oled:  { zh: "深夜纯黑", en: "Midnight Black", dark: true, bg: "#101114", border: "rgba(255,255,255,0.16)", text: "#f1f5f9", muted: "#94a3b8", sideBg: "rgba(255,255,255,0.025)" },
  };

  function buildFontStack(cfg) {
    const parts = [];
    const lat = String((cfg && cfg.latinFontFamily) || "auto").trim();
    if (lat && lat.toLowerCase() !== "auto") parts.push(`'${lat}'`);
    const cjk = String((cfg && cfg.fontFamily) || "auto").trim();
    if (cjk && cjk.toLowerCase() !== "auto") parts.push(`'${cjk}'`);
    for (const fb of ["HarmonyOS Sans SC", "PingFang SC", "Noto Sans SC", "Microsoft YaHei UI", "Segoe UI"]) {
      if (!parts.includes(`'${fb}'`)) parts.push(`'${fb}'`);
    }
    parts.push("sans-serif");
    return parts.join(", ");
  }

  const STYLE_META = {
    default: { zh: "默认直译", en: "Default", prompt: "" },
    academic: {
      zh: "学术论文",
      en: "Academic",
      prompt: "保持学术论文严谨风格，关键专业术语首次出现时在中文后括号保留英文原词。",
    },
    tech: {
      zh: "技术文档",
      en: "Tech / Code",
      prompt: "保持技术文档简洁干练风格，代码、参数名、API、CLI 命令与专有名词保留英文原样。",
    },
    casual: {
      zh: "影视/游戏口语",
      en: "Game / Casual",
      prompt: "译成自然、干脆、有画面感的中文口语与对话风格，去除翻译腔。",
    },
  };

  const LANG_META = {
    auto: { zh: "自动", en: "Auto" },
    zh: { zh: "中文", en: "Chinese", iso: "zh-Hans", enName: "Chinese" },
    en: { zh: "英文", en: "English", iso: "en", enName: "English" },
    ja: { zh: "日文", en: "Japanese", iso: "ja", enName: "Japanese" },
    ko: { zh: "韩文", en: "Korean", iso: "ko", enName: "Korean" },
  };

  const CITATION_MODES = {
    hide: { zh: "隐藏引用", en: "Hide Refs", descZh: "纯净隐藏（翻译前剥离防污染）", descEn: "Hide (strip before translation)" },
    dim:  { zh: "淡化角标", en: "Dim Refs",  descZh: "淡化角标（保留定位，不打断阅读）", descEn: "Dim badges (keep reference locators)" },
    keep: { zh: "原样保留", en: "Keep Refs", descZh: "原样保留", descEn: "Keep verbatim" },
  };

  const EMBED_RE = /embed|bge|nomic|mxbai|rerank/i;

  function isZhLocale() {
    try {
      const loc = (Zotero.locale || "").toLowerCase();
      return loc.startsWith("zh") || !loc;
    } catch (_) {
      return true;
    }
  }

  function t(zh, en) {
    return isZhLocale() ? zh : en;
  }

  function getPref(key) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      if (val !== undefined && val !== null && val !== "") {
        if (typeof DEFAULTS[key] === "number") {
          const n = Number(val);
          return Number.isFinite(n) ? n : DEFAULTS[key];
        }
        if (typeof DEFAULTS[key] === "boolean") {
          return val === true || val === "true";
        }
        return val;
      }
    } catch (_) {}
    return DEFAULTS[key];
  }

  function setPref(key, value) {
    try {
      if (typeof value === "number" && !Number.isInteger(value)) {
        Zotero.Prefs.set(PREF_PREFIX + key, String(value), true);
      } else {
        Zotero.Prefs.set(PREF_PREFIX + key, value, true);
      }
    } catch (_) {}
  }

  function getSettings() {
    return {
      ollamaUrl: String(getPref("ollamaUrl") || DEFAULTS.ollamaUrl).replace(/\/+$/, ""),
      bridgeUrl: String(getPref("bridgeUrl") || DEFAULTS.bridgeUrl).replace(/\/+$/, ""),
      model: String(getPref("model") || DEFAULTS.model),
      style: String(getPref("style") || DEFAULTS.style),
      targetLang: String(getPref("targetLang") || DEFAULTS.targetLang),
      theme: String(getPref("theme") || DEFAULTS.theme),
      fontFamily: String(getPref("fontFamily") || DEFAULTS.fontFamily),
      latinFontFamily: String(getPref("latinFontFamily") || DEFAULTS.latinFontFamily),
      fontSize: Math.max(11, Math.min(24, Number(getPref("fontSize")) || DEFAULTS.fontSize)),
      lineHeight: Math.max(1.25, Math.min(2.4, Number(getPref("lineHeight")) || DEFAULTS.lineHeight)),
      letterSpacing: Math.max(0, Math.min(3.5, Number(getPref("letterSpacing") ?? DEFAULTS.letterSpacing))),
      paragraphSpacing: Math.max(0, Math.min(28, Number(getPref("paragraphSpacing") ?? DEFAULTS.paragraphSpacing))),
      maxCardWidth: Math.max(340, Math.min(840, Number(getPref("maxCardWidth")) || DEFAULTS.maxCardWidth)),
      panguSpacing: Boolean(getPref("panguSpacing")),
      citationMode: ["hide", "dim", "keep"].includes(String(getPref("citationMode")))
        ? String(getPref("citationMode"))
        : DEFAULTS.citationMode,
      renderMarkdown: getPref("renderMarkdown") !== false,
      cpuOnly: Boolean(getPref("cpuOnly")),
      opacity: Math.max(0.45, Math.min(1.0, Number(getPref("opacity")) || DEFAULTS.opacity)),
      autoPopup: Boolean(getPref("autoPopup")),
      preferDesktopPopup: Boolean(getPref("preferDesktopPopup")),
      keepAlive: String(getPref("keepAlive") || DEFAULTS.keepAlive),
    };
  }

  function inferModelFamily(modelId) {
    const low = String(modelId || "").toLowerCase();
    if (low.includes("hy-mt") || low.includes("hymt")) return "hymt";
    if (low.includes("translategemma")) return "translategemma";
    return "llm";
  }

  function detectSourceLang(text) {
    const kana = (text.match(/[\u3040-\u30ff]/g) || []).length;
    const hangul = (text.match(/[\uac00-\ud7af]/g) || []).length;
    const han = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    if (kana >= 2) return "ja";
    if (hangul >= 2) return "ko";
    if (han > 0 && han >= latin * 0.35) return "zh";
    return "en";
  }

  function panguSpacing(text) {
    if (!text) return "";
    return text
      .split("\n")
      .map((line) => {
        if (line.includes("http://") || line.includes("https://") || line.includes(":\\")) {
          return line;
        }
        return line
          .replace(/([\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])([A-Za-z0-9@$%])/g, "$1 $2")
          .replace(/([A-Za-z0-9%])([\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])/g, "$1 $2");
      })
      .join("\n");
  }

  function cleanModelOutput(text, usePangu = true) {
    let s = String(text || "").trim();
    if (
      s.length >= 2 &&
      ((s[0] === '"' && s[s.length - 1] === '"') ||
        (s[0] === "\u201c" && s[s.length - 1] === "\u201d"))
    ) {
      const inner = s.slice(1, -1);
      if (!inner.includes('"') && !inner.includes("\u201c")) {
        s = inner;
      }
    }
    s = s.replace(/\n{3,}/g, "\n\n");
    return usePangu ? panguSpacing(s) : s;
  }

  function cleanPdfText(raw) {
    if (!raw) return "";
    let s = String(raw).replace(/\r\n?/g, "\n").trim();
    s = s.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");
    const paragraphs = s.split(/\n{2,}/);
    const cleaned = paragraphs.map((para) => {
      const lines = para
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length <= 1) return lines.join("");
      let merged = lines[0];
      for (let i = 1; i < lines.length; i++) {
        const next = lines[i];
        if (/^([•●▪\-*]|\d+[.)]|\([a-z0-9]+\))\s+/i.test(next)) {
          merged += "\n" + next;
          continue;
        }
        const lastCh = merged[merged.length - 1] || "";
        const firstCh = next[0] || "";
        const cjkJoin =
          /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(lastCh) &&
          /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(firstCh);
        if (lastCh === "-" && /[a-z]/.test(firstCh)) {
          merged = merged.slice(0, -1) + next;
        } else if (cjkJoin) {
          merged += next;
        } else {
          merged += " " + next;
        }
      }
      return merged.replace(/[ \t]{2,}/g, " ");
    });
    return cleaned.filter(Boolean).join("\n\n");
  }

  function stitchSegments(prevText, nextText) {
    const a = String(prevText || "").trim();
    const b = cleanPdfText(nextText);
    if (!a) return b;
    if (!b) return a;
    if (a.endsWith("-") && /^[a-z]/.test(b)) {
      return a.slice(0, -1) + b;
    }
    const lastCh = a[a.length - 1];
    const firstCh = b[0];
    if (
      /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(lastCh) &&
      /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(firstCh)
    ) {
      return a + b;
    }
    return a + " " + b;
  }

  // ==================== Smart Academic Citation Detection & Cleaning ====================

  const NON_AUTHOR_PREFIX_RE = /^(?:Fig(?:ure)?|Table|Tab|Eq(?:uation)?|Section|Sec|Chapter|Ch|Appendix|Model|Dataset|Version|Release|Step|Case|Group|Phase|Stage|Sample|Run|Test|Trial|Part|Line|Page|Vol|No|图|表|式|公式|第\d|模型|数据集)\b/i;
  // Supports Unicode Latin letters, combining marks (\u0300-\u036F), and PDF.js decomposed spacing diacritics (e.g., Polaˇcek, Fabija´nska)
  const NAME_CHAR = "[A-Za-z\\u00C0-\\u024F\\u1E00-\\u1EFF\\u0300-\\u036F\\u02B0-\\u02FF\\u00A8\\u00B4\\u00B8'\\-\\u2019.]";
  const NAME_START = "[A-Z\\u00C0-\\u024F\\u1E00-\\u1EFF]";
  const AUTHOR_YEAR_SEG_RE = new RegExp(
    "^(?:(?:see|cf\\.?|e\\.g\\.?,?|i\\.e\\.?,?|for\\s+example,?|also|reviewed\\s+in|adapted\\s+from|cited\\s+in|如|见|参见)\\s+)*" +
      `(?:${NAME_START}${NAME_CHAR}+` +
      `(?:\\s+(?:van|von|de|del|della|da|di|le|la|du|al|el|bin|st\\.?|der|den|ter|ten)\\s+${NAME_START}${NAME_CHAR}+|\\s+${NAME_START}${NAME_CHAR}+){0,3}` +
      `(?:\\s*(?:et\\s+al\\.?|(?:&|and|und|et)\\s+${NAME_START}${NAME_CHAR}+(?:\\s+${NAME_START}${NAME_CHAR}+){0,2}))?` +
      `|[\\u4e00-\\u9fff]{2,4}(?:等|(?:与|和|、)[\\u4e00-\\u9fff]{2,4})?)` +
      "[,，]?\\s*(?:19|20)\\d{2}[a-z]?(?:\\s*[,，;；]\\s*(?:(?:19|20)\\d{2}[a-z]?|[a-z]|pp?\\.?\\s*\\d+(?:\\s*[-–—]\\s*\\d+)?))*$"
  );

  function normalizeCitationCandidate(raw) {
    return String(raw || "")
      .replace(/[\u02C7\u02CA\u02CB\u02C6\u02DC\u00B4\u00A8\u00B8]/g, "") // strip PDF.js decomposed spacing accents for matching
      .replace(/\s+/g, " ")
      .trim();
  }

  function isAuthorYearCitation(inner) {
    const trimmed = String(inner || "").trim();
    if (!trimmed || trimmed.length > 900) return false;
    if (!/(?:19|20)\d{2}/.test(trimmed)) return false;
    const parts = trimmed.split(/\s*[;；]\s*/).filter(Boolean);
    if (!parts.length) return false;
    for (const part of parts) {
      const norm = normalizeCitationCandidate(part);
      if (!norm || NON_AUTHOR_PREFIX_RE.test(norm)) return false;
      if (!AUTHOR_YEAR_SEG_RE.test(norm)) return false;
    }
    return true;
  }

  function findCitations(text) {
    const s = String(text || "");
    if (!s) return [];
    const hits = [];
    const addHit = (start, end, raw, kind) => {
      if (end <= start) return;
      for (const h of hits) {
        if (start < h.end && end > h.start) return;
      }
      hits.push({ start, end, raw, kind });
    };

    // 1. Numeric bracket citations: [1], [1, 2], [1-3], [1–3, 5, 7-9], 【1】, ［1, 2］
    const bracketRe = /[\[【［]([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?(?:\s*[,，;；]\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)[\]】］]/g;
    let m;
    while ((m = bracketRe.exec(s)) !== null) {
      const idx = m.index;
      // Avoid array indexing like x[1] or dp[2], while allowing word[1], results.[1], 方法[1], and space [1]
      if (idx > 0) {
        const before = s.slice(Math.max(0, idx - 4), idx);
        if (/(?:^|[^A-Za-z])[A-Za-z]{1,2}$/.test(before)) continue;
      }
      addHit(idx, idx + m[0].length, m[0], "bracket");
    }

    // 2. Author-year parenthetical citations (ASCII (...) and Chinese full-width （...）):
    //    e.g., (Fabijańska et al., 2017; Kim et al., 2023; Polaˇcek et al., 2023; Wang et al., 2025)
    const parenRe = /[(（]([^()（）]{4,900})[)）]/g;
    while ((m = parenRe.exec(s)) !== null) {
      if (isAuthorYearCitation(m[1])) {
        addHit(m.index, m.index + m[0].length, m[0], "author-year");
      }
    }

    // 3. Unicode superscript citations: ¹⁻³, ¹,² (guard against units m², cm³, 10⁻³, x²)
    const uniSupRe = /([.,;:!?。，；：！？)）]|(?<![A-Za-z0-9])[A-Za-z]{4,}|[\u4e00-\u9fff])([¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹,，⁻–-]*)(?![A-Za-z0-9⁰¹²³⁴⁵⁶⁷⁸⁹])/g;
    while ((m = uniSupRe.exec(s)) !== null) {
      const prefixLen = m[1].length;
      const start = m.index + prefixLen;
      addHit(start, start + m[2].length, m[2], "superscript");
    }

    // 4. Conservative PDF-extracted attached superscripts after punctuation:
    //    e.g., "was observed.1,2 Next" or "previous studies.12–15" or "shown.3 The"
    const pdfMultiSupRe = /([A-Za-z\u4e00-\u9fff][.,;)])([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2}|(?:\s*,\s*[1-9]\d{0,2})+)(?:\s*,\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)(?=$|[\s.,;:!?。，；：！？)）])/g;
    while ((m = pdfMultiSupRe.exec(s)) !== null) {
      const start = m.index + m[1].length;
      addHit(start, start + m[2].length, m[2], "pdf-sup");
    }
    const pdfSingleSupRe = /([A-Za-z\u4e00-\u9fff][.;)])([1-9]\d{0,2})(?=$|\s+[A-Z\u4e00-\u9fff]|\s*\n)/g;
    while ((m = pdfSingleSupRe.exec(s)) !== null) {
      const start = m.index + m[1].length;
      addHit(start, start + m[2].length, m[2], "pdf-sup");
    }

    hits.sort((a, b) => a.start - b.start);
    return hits;
  }

  function stripCitations(text) {
    const s = String(text || "");
    const hits = findCitations(s);
    if (!hits.length) return { text: s, count: 0, items: [] };
    let out = "";
    let pos = 0;
    for (const h of hits) {
      out += s.slice(pos, h.start);
      pos = h.end;
    }
    out += s.slice(pos);
    // Repair leftover spacing around punctuation cleanly
    out = out
      .replace(/[ \t]+([.,;:!?。，；：！？)）])/g, "$1")
      .replace(/([(\（])[ \t]+/g, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ *\n */g, "\n")
      .trim();
    return { text: out, count: hits.length, items: hits };
  }

  // ==================== Offline LaTeX -> Native MathML Core Compiler ====================

  const LATEX_SYMBOLS = {
    // Lowercase Greek
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
    lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ",
    rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ",
    phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    // Uppercase Greek
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    // Operators, relations, arrows & misc
    times: "×", cdot: "·", cdotp: "·", pm: "±", mp: "∓", div: "÷", ast: "∗", star: "⋆",
    circ: "∘", bullet: "•", oplus: "⊕", otimes: "⊗", odot: "⊙",
    leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
    equiv: "≡", sim: "∼", simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫",
    in: "∈", notin: "∉", ni: "∋", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
    cup: "∪", cap: "∩", setminus: "∖", emptyset: "∅", varnothing: "∅",
    forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨",
    to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", mapsto: "↦",
    Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔",
    uparrow: "↑", downarrow: "↓",
    infty: "∞", partial: "∂", nabla: "∇", prime: "′", degree: "°", angle: "∠",
    perp: "⊥", parallel: "∥", dagger: "†", ddagger: "‡", ell: "ℓ", hbar: "ℏ",
    ldots: "…", cdots: "⋯", dots: "…", vdots: "⋮", ddots: "⋱",
    sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮",
    bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂",
    langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    mid: "|", Vert: "‖", "|": "‖", "{": "{", "}": "}", "%": "%", "&": "&", "_": "_", "#": "#", "$": "$",
    ",": "\u2009", ";": "\u2005", ":": "\u2005", "!": "", " ": "\u00A0", quad: "\u2001", qquad: "\u2001\u2001",
  };

  const LATEX_FUNCS = new Set([
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "coth", "log", "ln", "lg", "exp",
    "lim", "limsup", "liminf", "max", "min", "sup", "inf", "arg", "argmin", "argmax",
    "det", "dim", "ker", "hom", "deg", "gcd", "Pr", "softmax", "sigmoid", "Re", "Im", "tr", "diag",
  ]);

  const BIG_OPS = new Set(["∑", "∏", "∐", "⋃", "⋂", "⨁", "⨂", "lim", "max", "min", "sup", "inf", "argmax", "argmin"]);

  const ACCENTS = {
    hat: "^", widehat: "^", bar: "¯", overline: "¯", tilde: "~", widetilde: "~",
    vec: "→", dot: "˙", ddot: "¨", check: "ˇ", breve: "˘", acute: "´", grave: "`",
  };

  const BLACKBOARD_MAP = {
    A: "𝔸", B: "𝔹", C: "ℂ", D: "𝔻", E: "𝔼", F: "𝔽", G: "𝔾", H: "ℍ", I: "𝕀", J: "𝕁", K: "𝕂", L: "𝕃", M: "𝕄",
    N: "ℕ", O: "𝕆", P: "ℙ", Q: "ℚ", R: "ℝ", S: "𝕊", T: "𝕋", U: "𝕌", V: "𝕍", W: "𝕎", X: "𝕏", Y: "𝕐", Z: "ℤ",
  };

  function tokenizeLatex(src) {
    const tokens = [];
    let i = 0;
    const n = src.length;
    while (i < n) {
      const ch = src[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === "\\") {
        if (i + 1 < n && src[i + 1] === "\\") {
          tokens.push({ t: "rowsep", v: "\\\\" });
          i += 2;
          continue;
        }
        let j = i + 1;
        if (j < n && /[A-Za-z]/.test(src[j])) {
          while (j < n && /[A-Za-z]/.test(src[j])) j += 1;
          tokens.push({ t: "cmd", v: src.slice(i + 1, j) });
          i = j;
        } else if (j < n) {
          tokens.push({ t: "cmd", v: src[j] });
          i = j + 1;
        } else {
          i += 1;
        }
        continue;
      }
      if (ch === "{" || ch === "}" || ch === "^" || ch === "_" || ch === "&") {
        tokens.push({ t: ch, v: ch });
        i += 1;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < n && /[0-9.]/.test(src[j])) j += 1;
        tokens.push({ t: "num", v: src.slice(i, j) });
        i = j;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) {
        tokens.push({ t: "id", v: ch });
        i += 1;
        continue;
      }
      tokens.push({ t: "op", v: ch });
      i += 1;
    }
    return tokens;
  }

  function latexToMathML(doc, rawLatex, displayMode = false) {
    const m = (tag, text, attrs) => {
      const node = doc.createElementNS(MATHML_NS, tag);
      if (text !== undefined && text !== null) node.textContent = text;
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      }
      return node;
    };

    const mathEl = m("math", null, displayMode ? { display: "block" } : null);
    try {
      const tokens = tokenizeLatex(String(rawLatex || "").trim());
      let pos = 0;

      const peek = () => tokens[pos] || null;
      const next = () => tokens[pos++] || null;

      const readRawGroupText = () => {
        const tok = peek();
        if (!tok) return "";
        if (tok.t === "{") {
          next();
          let depth = 1;
          const parts = [];
          while (pos < tokens.length && depth > 0) {
            const cur = next();
            if (cur.t === "{") depth += 1;
            else if (cur.t === "}") {
              depth -= 1;
              if (depth === 0) break;
            } else {
              parts.push(cur.t === "cmd" ? (LATEX_SYMBOLS[cur.v] || cur.v) : cur.v);
            }
          }
          return parts.join("");
        }
        next();
        return tok.v;
      };

      const parseAtom = () => {
        const tok = peek();
        if (!tok) return m("mrow");
        if (tok.t === "{") {
          next();
          const nodes = parseSeq("}");
          if (peek() && peek().t === "}") next();
          if (nodes.length === 1) return nodes[0];
          const row = m("mrow");
          for (const ch of nodes) row.appendChild(ch);
          return row;
        }
        if (tok.t === "num") {
          next();
          return m("mn", tok.v);
        }
        if (tok.t === "id") {
          next();
          return m("mi", tok.v);
        }
        if (tok.t === "op") {
          next();
          return m("mo", tok.v);
        }
        if (tok.t === "cmd") {
          next();
          const cmd = tok.v;
          if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
            const num = parseAtom();
            const den = parseAtom();
            const el = m("mfrac");
            el.appendChild(num);
            el.appendChild(den);
            return el;
          }
          if (cmd === "binom" || cmd === "dbinom") {
            const num = parseAtom();
            const den = parseAtom();
            const frac = m("mfrac", null, { linethickness: "0" });
            frac.appendChild(num);
            frac.appendChild(den);
            const row = m("mrow");
            row.appendChild(m("mo", "("));
            row.appendChild(frac);
            row.appendChild(m("mo", ")"));
            return row;
          }
          if (cmd === "sqrt") {
            let rootIdx = null;
            if (peek() && peek().t === "op" && peek().v === "[") {
              next();
              const idxNodes = [];
              while (peek() && !(peek().t === "op" && peek().v === "]")) {
                idxNodes.push(parseItem());
              }
              if (peek() && peek().t === "op" && peek().v === "]") next();
              rootIdx = idxNodes.length === 1 ? idxNodes[0] : (() => {
                const r = m("mrow");
                idxNodes.forEach((x) => r.appendChild(x));
                return r;
              })();
            }
            const body = parseAtom();
            if (rootIdx) {
              const el = m("mroot");
              el.appendChild(body);
              el.appendChild(rootIdx);
              return el;
            }
            const el = m("msqrt");
            el.appendChild(body);
            return el;
          }
          if (cmd === "text" || cmd === "textrm" || cmd === "mbox" || cmd === "operatorname") {
            const txt = readRawGroupText();
            return m(cmd === "operatorname" ? "mi" : "mtext", txt, cmd === "operatorname" ? { mathvariant: "normal" } : null);
          }
          if (cmd === "mathrm" || cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm" || cmd === "mathit" || cmd === "mathcal" || cmd === "mathsf" || cmd === "mathtt") {
            const variantMap = {
              mathrm: "normal", mathbf: "bold", boldsymbol: "bold-italic", bm: "bold-italic",
              mathit: "italic", mathcal: "script", mathsf: "sans-serif", mathtt: "monospace",
            };
            const inner = parseAtom();
            inner.setAttribute("mathvariant", variantMap[cmd] || "normal");
            return inner;
          }
          if (cmd === "mathbb") {
            const raw = readRawGroupText();
            const mapped = raw.split("").map((c) => BLACKBOARD_MAP[c] || c).join("");
            return m("mi", mapped, { mathvariant: "normal" });
          }
          if (cmd === "underline") {
            const base = parseAtom();
            const u = m("munder");
            u.appendChild(base);
            u.appendChild(m("mo", "_", { stretchy: "true" }));
            return u;
          }
          if (ACCENTS[cmd]) {
            const base = parseAtom();
            const ov = m("mover", null, { accent: "true" });
            ov.appendChild(base);
            ov.appendChild(m("mo", ACCENTS[cmd]));
            return ov;
          }
          if (cmd === "left") {
            const openTok = next();
            const openSym = openTok ? (openTok.t === "cmd" ? (LATEX_SYMBOLS[openTok.v] || openTok.v) : openTok.v) : "(";
            const inner = parseSeq("right");
            let closeSym = ")";
            if (peek() && peek().t === "cmd" && peek().v === "right") {
              next();
              const closeTok = next();
              if (closeTok) closeSym = closeTok.t === "cmd" ? (LATEX_SYMBOLS[closeTok.v] || closeTok.v) : closeTok.v;
            }
            const row = m("mrow");
            if (openSym !== ".") row.appendChild(m("mo", openSym, { stretchy: "true" }));
            for (const ch of inner) row.appendChild(ch);
            if (closeSym !== ".") row.appendChild(m("mo", closeSym, { stretchy: "true" }));
            return row;
          }
          if (cmd === "begin") {
            const env = readRawGroupText();
            const table = m("mtable");
            let tr = m("mtr");
            let td = m("mtd");
            while (pos < tokens.length) {
              const p = peek();
              if (p.t === "cmd" && p.v === "end") {
                next();
                readRawGroupText();
                break;
              }
              if (p.t === "rowsep") {
                next();
                tr.appendChild(td);
                table.appendChild(tr);
                tr = m("mtr");
                td = m("mtd");
                continue;
              }
              if (p.t === "&") {
                next();
                tr.appendChild(td);
                td = m("mtd");
                continue;
              }
              td.appendChild(parseItem());
            }
            tr.appendChild(td);
            table.appendChild(tr);
            const fences = {
              pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"],
              vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""],
            };
            const f = fences[env];
            if (!f) return table;
            const row = m("mrow");
            if (f[0]) row.appendChild(m("mo", f[0], { stretchy: "true" }));
            row.appendChild(table);
            if (f[1]) row.appendChild(m("mo", f[1], { stretchy: "true" }));
            return row;
          }
          if (cmd === "displaystyle" || cmd === "textstyle" || cmd === "limits" || cmd === "nolimits" || cmd === "big" || cmd === "Big" || cmd === "bigg" || cmd === "Bigg") {
            return m("mrow");
          }
          if (LATEX_FUNCS.has(cmd)) {
            return m("mi", cmd, { mathvariant: "normal" });
          }
          if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOLS, cmd)) {
            const sym = LATEX_SYMBOLS[cmd];
            const isGreek = /^[α-ωΑ-Ωϵϑϖϱςϕ]$/.test(sym);
            return m(isGreek ? "mi" : "mo", sym);
          }
          return m("mi", cmd);
        }
        next();
        return m("mo", tok.v);
      };

      const parseItem = () => {
        let base = parseAtom();
        let sub = null;
        let sup = null;
        while (peek() && (peek().t === "_" || peek().t === "^")) {
          const kind = next().t;
          const arg = parseAtom();
          if (kind === "_") sub = arg;
          else sup = arg;
        }
        if (sub || sup) {
          const useUnderOver = displayMode && BIG_OPS.has((base.textContent || "").trim());
          if (sub && sup) {
            const el = m(useUnderOver ? "munderover" : "msubsup");
            el.appendChild(base);
            el.appendChild(sub);
            el.appendChild(sup);
            base = el;
          } else if (sub) {
            const el = m(useUnderOver ? "munder" : "msub");
            el.appendChild(base);
            el.appendChild(sub);
            base = el;
          } else {
            const el = m(useUnderOver ? "mover" : "msup");
            el.appendChild(base);
            el.appendChild(sup);
            base = el;
          }
        }
        return base;
      };

      const parseSeq = (stopKind) => {
        const out = [];
        while (pos < tokens.length) {
          const p = peek();
          if (stopKind === "}" && p.t === "}") break;
          if (stopKind === "right" && p.t === "cmd" && p.v === "right") break;
          if (p.t === "cmd" && p.v === "end") break;
          if (p.t === "rowsep" || p.t === "&") break;
          out.push(parseItem());
        }
        return out;
      };

      const nodes = parseSeq(null);
      for (const node of nodes) mathEl.appendChild(node);
    } catch (_) {
      mathEl.appendChild(m("mtext", String(rawLatex || "")));
    }
    return mathEl;
  }

  // ==================== Safe DOM Rich Markdown + Math + Citation Renderer ====================

  function appendProseWithCitations(doc, parent, rawText, cfg) {
    if (!rawText) return;
    const mode = cfg.citationMode || "dim";
    const applyPangu = (s) => (cfg.panguSpacing ? panguSpacing(s) : s);

    if (mode === "keep") {
      parent.appendChild(doc.createTextNode(applyPangu(rawText)));
      return;
    }

    const hits = findCitations(rawText);
    if (!hits.length) {
      parent.appendChild(doc.createTextNode(applyPangu(rawText)));
      return;
    }

    let pos = 0;
    for (const h of hits) {
      let before = rawText.slice(pos, h.start);
      if (mode === "hide") {
        // Trim extra space before removed citation if followed by punctuation or space
        const afterCh = rawText[h.end] || "";
        if (/[.,;:!?。，；：！？)）]/.test(afterCh)) {
          before = before.replace(/[ \t]+$/, "");
        }
        if (before) parent.appendChild(doc.createTextNode(applyPangu(before)));
      } else {
        // mode === "dim": subtle muted superscript citation badge with full tooltip
        if (before) parent.appendChild(doc.createTextNode(applyPangu(before)));
        const sup = doc.createElement("sup");
        sup.className = "ptz-cite";
        sup.title = t(`参考文献引用: ${h.raw}`, `Reference citation: ${h.raw}`);
        sup.textContent = h.raw.length > 18 ? `${h.raw.slice(0, 16)}…)` : h.raw;
        parent.appendChild(sup);
      }
      pos = h.end;
    }
    const tail = rawText.slice(pos);
    if (tail) parent.appendChild(doc.createTextNode(applyPangu(tail)));
  }

  function renderInlineRich(doc, parent, text, cfg) {
    const s = String(text || "");
    if (!s) return;

    // Combined inline scanner: inline code, inline math ($...$, \(...\)), bold/italic/strike
    const inlineRe = /(`[^`\n]+`)|(\\\((.+?)\\\))|(\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$)|(\*\*\*([^*\n]+?)\*\*\*)|(\*\*([^*\n]+?)\*\*)|(__([^_\n]+?)__)|(\*([^*\n]+?)\*)|(~~([^~\n]+?)~~)/g;
    let lastIdx = 0;
    let m;

    while ((m = inlineRe.exec(s)) !== null) {
      // Guard against currency like "$100 to $200" being parsed as inline math
      if (m[4]) {
        const innerMath = m[4].slice(1, -1);
        if (/^\d[\d,.]*\s+(?:to|and|or|-|–|—|至|到)\s+\d/i.test(innerMath) || /^\d[\d,.]*\s+[A-Za-z]{2,}/.test(innerMath)) {
          continue;
        }
      }

      if (m.index > lastIdx) {
        appendProseWithCitations(doc, parent, s.slice(lastIdx, m.index), cfg);
      }

      if (m[1]) {
        const code = doc.createElement("code");
        code.className = "ptz-inline-code";
        code.textContent = m[1].slice(1, -1);
        parent.appendChild(code);
      } else if (m[2]) {
        const span = doc.createElement("span");
        span.className = "ptz-math-inline";
        span.appendChild(latexToMathML(doc, m[3], false));
        parent.appendChild(span);
      } else if (m[4]) {
        const span = doc.createElement("span");
        span.className = "ptz-math-inline";
        span.appendChild(latexToMathML(doc, m[4].slice(1, -1), false));
        parent.appendChild(span);
      } else if (m[5]) {
        const strong = doc.createElement("strong");
        const em = doc.createElement("em");
        renderInlineRich(doc, em, m[6], cfg);
        strong.appendChild(em);
        parent.appendChild(strong);
      } else if (m[7] || m[9]) {
        const strong = doc.createElement("strong");
        renderInlineRich(doc, strong, m[8] || m[10], cfg);
        parent.appendChild(strong);
      } else if (m[11]) {
        const em = doc.createElement("em");
        renderInlineRich(doc, em, m[12], cfg);
        parent.appendChild(em);
      } else if (m[13]) {
        const del = doc.createElement("del");
        renderInlineRich(doc, del, m[14], cfg);
        parent.appendChild(del);
      }

      lastIdx = inlineRe.lastIndex;
    }

    if (lastIdx < s.length) {
      appendProseWithCitations(doc, parent, s.slice(lastIdx), cfg);
    }
  }

  function extractLatexFormulas(text) {
    const scan = String(text || "").replace(/```[\s\S]*?```/g, "");
    const out = [];
    const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$/g;
    let m;
    while ((m = re.exec(scan)) !== null) {
      const raw = (m[1] || m[2] || m[3] || m[4] || "").trim();
      if (!raw) continue;
      if (m[4] && (/^\d[\d,.]*\s+(?:to|and|or|-|–|—|至|到)\s+\d/i.test(raw) || /^\d[\d,.]*\s+[A-Za-z]{2,}/.test(raw))) {
        continue;
      }
      out.push(m[1] || m[2] ? `$$${raw}$$` : `$${raw}$`);
    }
    return out;
  }

  function extractLatexTag(rawLatex) {
    let expr = String(rawLatex || "").trim();
    let tag = "";
    const tagMatch = expr.match(/\\tag\*?\{([^{}]+)\}\s*$/);
    if (tagMatch) {
      tag = tagMatch[1].trim();
      expr = expr.slice(0, tagMatch.index).trim();
    }
    // Trim trailing spacing/punctuation commands occasionally appended inside display math
    expr = expr.replace(/(?:\\qquad|\\quad|\\,|\\;|\\:|\\ )+$/g, "").trim();
    return { expr, tag };
  }

  function isHeavyEquationLatex(latex) {
    const s = String(latex || "").trim();
    if (!s) return false;
    if (/\\begin\{/.test(s)) return true;
    const hasEq = /=|\\leq|\\geq|\\approx|\\equiv|\\propto|\\sim/.test(s);
    const hasHeavyOp = /\\(?:d?frac|sum|prod|int|iint|oint|lim|sqrt)/.test(s);
    if (hasEq && hasHeavyOp) return true;
    if (hasEq && s.length >= 24) return true;
    return false;
  }

  function normalizeDisplayMathLayout(raw) {
    let text = String(raw || "").replace(/\r\n?/g, "\n");

    // 1. Lift any mid-line $$...$$ or \[...\] onto its own dedicated line, capturing trailing (7) / （7）
    text = text.replace(
      /([^\n]*?)\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*(?:[,，.。;；]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?\s*([,，.。;；]?)/g,
      (full, before, d1, d2, eqNum, trailPunct) => {
        const expr = (d1 || d2 || "").trim();
        const tagPart = eqNum ? ` \\tag{${eqNum}}` : "";
        const pre = before.trim();
        const prefix = pre ? `${pre}\n` : "";
        // Avoid leaving orphan period/comma after block equation
        const suffix = trailPunct && trailPunct !== "." && trailPunct !== "。" ? "" : "";
        return `${prefix}$$${expr}${tagPart}$$\n${suffix}`;
      }
    );

    // 2. Promote heavy inline equations ($LHS = RHS$ with length>=24 or \frac/\sum/\int) to display blocks
    const outLines = [];
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("```") || trimmed.startsWith("$$")) {
        outLines.push(line);
        continue;
      }
      // Check if line contains a heavy inline $...$ equation
      const heavyRe = /\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$\s*(?:[,，]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?/g;
      let match;
      let foundHeavy = false;
      let cursor = 0;
      const pieces = [];
      while ((match = heavyRe.exec(trimmed)) !== null) {
        const inner = match[1].trim();
        if (!isHeavyEquationLatex(inner)) continue;
        foundHeavy = true;
        const before = trimmed.slice(cursor, match.index).trim();
        if (before) pieces.push(before);
        const eqTag = match[2] ? ` \\tag{${match[2]}}` : "";
        pieces.push(`$$${inner}${eqTag}$$`);
        cursor = heavyRe.lastIndex;
      }
      if (!foundHeavy) {
        outLines.push(line);
      } else {
        let after = trimmed.slice(cursor).trim();
        // Clean stray leading comma/period left right after the promoted equation
        after = after.replace(/^[,，.。;；]+\s*/, "");
        if (after && !/^[,，.。;；]+$/.test(after)) {
          pieces.push(after);
        }
        for (const p of pieces) outLines.push(p);
      }
    }
    return outLines.join("\n");
  }

  function renderRichMarkdown(doc, container, text, cfg) {
    while (container.firstChild) container.removeChild(container.firstChild);
    const raw = normalizeDisplayMathLayout(text);
    if (!raw.trim()) {
      container.appendChild(doc.createElement("p"));
      return;
    }

    const lines = raw.split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Drop ugly orphan punctuation lines immediately after a display math block (e.g. lone "。" or ".")
      if (/^[.。,，;；:：]+$/.test(trimmed) && blocks.length > 0 && blocks[blocks.length - 1].type === "math") {
        i += 1;
        continue;
      }

      // Fenced code block ```...```
      if (trimmed.startsWith("```")) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        blocks.push({ type: "code", text: codeLines.join("\n") });
        continue;
      }

      // Display math block $$...$$ or \[...\]
      if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
        const isBracket = trimmed.startsWith("\\[");
        const closeToken = isBracket ? "\\]" : "$$";
        let rawMath = "";
        let extraTag = "";
        if (trimmed.length > 4 && trimmed.includes(closeToken, 2)) {
          const endIdx = trimmed.indexOf(closeToken, 2);
          rawMath = trimmed.slice(2, endIdx).trim();
          const tail = trimmed.slice(endIdx + 2).trim();
          const tm = tail.match(/^[,，.。]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]/);
          if (tm) extraTag = tm[1];
          i += 1;
        } else {
          const mathLines = [trimmed.slice(2)];
          i += 1;
          while (i < lines.length) {
            const cur = lines[i];
            const cIdx = cur.indexOf(closeToken);
            if (cIdx >= 0) {
              mathLines.push(cur.slice(0, cIdx));
              const tail = cur.slice(cIdx + 2).trim();
              const tm = tail.match(/^[,，.。]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]/);
              if (tm) extraTag = tm[1];
              i += 1;
              break;
            }
            mathLines.push(cur);
            i += 1;
          }
          rawMath = mathLines.join("\n").trim();
        }
        const parsed = extractLatexTag(rawMath);
        blocks.push({ type: "math", text: parsed.expr, tag: parsed.tag || extraTag });
        continue;
      }

      // Horizontal rule
      if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
        blocks.push({ type: "hr" });
        i += 1;
        continue;
      }

      // Heading # .. ###
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        blocks.push({ type: "heading", level: Math.min(3, hMatch[1].length), text: hMatch[2].trim() });
        i += 1;
        continue;
      }

      // Blockquote > ...
      if (trimmed.startsWith("> ")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i += 1;
        }
        blocks.push({ type: "quote", text: qLines.join(" ") });
        continue;
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
          i += 1;
        }
        blocks.push({ type: "ul", items });
        continue;
      }

      // Ordered list
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
          i += 1;
        }
        blocks.push({ type: "ol", items });
        continue;
      }

      // Normal paragraph — if immediately following an untagged math block and contains a trailing
      // equation number like "其中 $i \in \{2,3,4\}$ （7）。", hoist (7) cleanly onto the equation block!
      let paraText = trimmed;
      if (blocks.length > 0 && blocks[blocks.length - 1].type === "math") {
        paraText = paraText.replace(/^[,，]\s*/, "");
        const prevMath = blocks[blocks.length - 1];
        if (!prevMath.tag) {
          const eqNumInline = paraText.match(/\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]\s*([.。]?)/);
          if (eqNumInline && eqNumInline.index < 64) {
            prevMath.tag = eqNumInline[1];
            paraText = (
              paraText.slice(0, eqNumInline.index).replace(/\s+$/, "") +
              (eqNumInline[2] || "") +
              paraText.slice(eqNumInline.index + eqNumInline[0].length)
            ).trim();
          }
        }
      }
      if (paraText && !/^[.。,，;；]+$/.test(paraText)) {
        blocks.push({ type: "p", text: paraText });
      }
      i += 1;
    }

    blocks.forEach((b, idx) => {
      const mb = idx === blocks.length - 1 ? "0px" : `${cfg.paragraphSpacing}px`;
      if (b.type === "code") {
        const pre = doc.createElement("pre");
        pre.className = "ptz-code-block";
        pre.style.marginBottom = mb;
        const code = doc.createElement("code");
        code.textContent = b.text;
        pre.appendChild(code);
        container.appendChild(pre);
      } else if (b.type === "math") {
        const wrap = doc.createElement("div");
        wrap.className = b.tag ? "ptz-math-block ptz-has-tag" : "ptz-math-block";
        wrap.style.marginBottom = mb;
        const exprWrap = doc.createElement("div");
        exprWrap.className = "ptz-math-expr";
        exprWrap.appendChild(latexToMathML(doc, b.text, true));
        wrap.appendChild(exprWrap);
        if (b.tag) {
          const tagEl = doc.createElement("span");
          tagEl.className = "ptz-math-tag";
          tagEl.textContent = `(${b.tag})`;
          wrap.appendChild(tagEl);
        }
        container.appendChild(wrap);
      } else if (b.type === "hr") {
        const hr = doc.createElement("hr");
        hr.className = "ptz-hr";
        hr.style.marginBottom = mb;
        container.appendChild(hr);
      } else if (b.type === "heading") {
        const h = doc.createElement("div");
        h.className = `ptz-h ptz-h${b.level}`;
        h.style.marginBottom = `${Math.max(4, Math.round(cfg.paragraphSpacing * 0.65))}px`;
        renderInlineRich(doc, h, b.text, cfg);
        container.appendChild(h);
      } else if (b.type === "quote") {
        const bq = doc.createElement("blockquote");
        bq.className = "ptz-quote";
        bq.style.lineHeight = String(cfg.lineHeight);
        bq.style.marginBottom = mb;
        renderInlineRich(doc, bq, b.text, cfg);
        container.appendChild(bq);
      } else if (b.type === "ul" || b.type === "ol") {
        const list = doc.createElement(b.type);
        list.className = "ptz-list";
        list.style.lineHeight = String(cfg.lineHeight);
        list.style.marginBottom = mb;
        for (const itemText of b.items) {
          const li = doc.createElement("li");
          renderInlineRich(doc, li, itemText, cfg);
          list.appendChild(li);
        }
        container.appendChild(list);
      } else {
        const p = doc.createElement("p");
        p.style.lineHeight = String(cfg.lineHeight);
        p.style.marginBottom = mb;
        renderInlineRich(doc, p, b.text, cfg);
        container.appendChild(p);
      }
    });
  }

  function buildMessages(text, modelId, targetLang, styleKey) {
    const srcCode = detectSourceLang(text);
    const tgtCode = targetLang === "auto" ? (srcCode === "zh" ? "en" : "zh") : targetLang;
    const srcMeta = LANG_META[srcCode] || LANG_META.en;
    const tgtMeta = LANG_META[tgtCode] || LANG_META.zh;
    const family = inferModelFamily(modelId);

    if (family === "hymt") {
      const prompt =
        tgtCode === "zh" || srcCode === "zh"
          ? `将以下文本翻译为${tgtMeta.zh}，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}`
          : `Translate the following segment into ${tgtMeta.enName}, without additional explanation.\n\n${text}`;
      return { family, messages: [{ role: "user", content: prompt }] };
    }

    if (family === "translategemma") {
      const prompt =
        `You are a professional ${srcMeta.enName} (${srcMeta.iso}) to ${tgtMeta.enName} (${tgtMeta.iso}) translator. ` +
        `Your goal is to accurately convey the meaning and nuances of the original ${srcMeta.enName} text ` +
        `while adhering to ${tgtMeta.enName} grammar, vocabulary, and cultural sensitivities. ` +
        `Produce only the ${tgtMeta.enName} translation, without any additional explanations or commentary. ` +
        `Please translate the following ${srcMeta.enName} text into ${tgtMeta.enName}:\n\n\n${text}`;
      return { family, messages: [{ role: "user", content: prompt }] };
    }

    const stylePrompt = (STYLE_META[styleKey] && STYLE_META[styleKey].prompt) || "";
    const sys =
      `你是一名专业精准的翻译引擎。请将用户输入准确自然地翻译为${tgtMeta.zh}（${tgtMeta.enName}）。` +
      "严格要求：只输出最终译文，保留专有名词/代码标识符/数字格式，不要任何解释、前言或多余引号；" +
      "若原文含独立数学公式，请独占一行使用 $$...$$（若带公式编号如 (7)，写在 $$...$$ 末尾的 \\tag{7} 中，不要把编号混入中文句子）；行内变量才使用 $...$。" +
      (stylePrompt ? "\n" + stylePrompt : "");
    return {
      family,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: text },
      ],
    };
  }

  function isOpenAIGatewayUrl(url) {
    return /\/v1\/?$/i.test(url) || /:17432(\/|$)/.test(url);
  }

  function safeUnwaive(obj) {
    if (!obj) return obj;
    try {
      const topWin = Zotero.getMainWindow && Zotero.getMainWindow();
      const Comp = (topWin && topWin.Components) || (typeof Components !== "undefined" ? Components : null);
      if (Comp && Comp.utils && typeof Comp.utils.unwaiveXrays === "function") {
        return Comp.utils.unwaiveXrays(obj);
      }
    } catch (_) {}
    return obj;
  }

  function copyStringToClipboard(win, text) {
    try {
      const topWin = (win && win.top) || (Zotero.getMainWindow && Zotero.getMainWindow());
      const Comp = (topWin && topWin.Components) || (typeof Components !== "undefined" ? Components : null);
      if (Comp && Comp.classes && Comp.interfaces) {
        const helper = Comp.classes["@mozilla.org/widget/clipboardhelper;1"].getService(
          Comp.interfaces.nsIClipboardHelper
        );
        helper.copyString(text);
        return true;
      }
    } catch (_) {}
    try {
      if (win && win.navigator && win.navigator.clipboard) {
        win.navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchLocalModels(ollamaUrl) {
    const base = String(ollamaUrl || DEFAULTS.ollamaUrl).replace(/\/+$/, "");
    try {
      if (isOpenAIGatewayUrl(base)) {
        const endpoint = base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
        const xhr = await Zotero.HTTP.request("GET", endpoint, { timeout: 4000 });
        const d = JSON.parse(xhr.responseText || "{}");
        return (d.data || []).map((m) => m.id).filter((id) => id && !EMBED_RE.test(id));
      }
      const xhr = await Zotero.HTTP.request("GET", `${base}/api/tags`, { timeout: 4000 });
      const d = JSON.parse(xhr.responseText || "{}");
      return (d.models || []).map((m) => m.name).filter((n) => n && !EMBED_RE.test(n));
    } catch (_) {
      return [];
    }
  }

  async function sendToDesktopPopup(text, model, style) {
    const cfg = getSettings();
    const base = cfg.bridgeUrl.replace(/\/+$/, "");
    try {
      const xhr = await Zotero.HTTP.request("POST", `${base}/popup`, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          model: model || cfg.model,
          style: style || cfg.style,
        }),
        timeout: 2500,
      });
      return xhr && xhr.status >= 200 && xhr.status < 300;
    } catch (_) {
      return false;
    }
  }

  // Source-aware streaming repetition loop breaker (mirrors Desktop app/stream_guard.py)
  function createRepetitionGuard(sourceText) {
    const src = String(sourceText || "");
    const normLine = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
    let srcMaxConsecLines = 0;
    const srcLineCounts = new Map();
    let prevL = "";
    let curL = 0;
    for (const raw of src.split(/\r?\n/)) {
      const nl = normLine(raw);
      if (!nl) continue;
      srcLineCounts.set(nl, (srcLineCounts.get(nl) || 0) + 1);
      if (nl === prevL) curL += 1;
      else { prevL = nl; curL = 1; }
      if (curL > srcMaxConsecLines) srcMaxConsecLines = curL;
    }
    let srcMaxShortRun = 0;
    const srcSample = src.slice(0, 4000);
    if (srcSample.length >= 8) {
      for (let u = 1; u <= 4; u++) {
        let i = 0;
        while (i + u * 4 <= srcSample.length) {
          const unit = srcSample.slice(i, i + u);
          if (!unit.trim()) { i++; continue; }
          let cnt = 1;
          let j = i + u;
          while (j + u <= srcSample.length && srcSample.slice(j, j + u) === unit) { cnt++; j += u; }
          if (cnt > srcMaxShortRun) srcMaxShortRun = cnt;
          i = cnt > 1 ? j : i + 1;
        }
      }
    }
    const minShortReps = Math.max(18, srcMaxShortRun + 10);
    const lowSrc = src.toLowerCase();
    const countSrcUnit = (unit) => {
      const core = unit.trim().toLowerCase();
      if (core.length < 4 || !lowSrc.includes(core)) return 0;
      let best = 0;
      let idx = 0;
      while ((idx = lowSrc.indexOf(core, idx)) !== -1) {
        let c = 1;
        let pos = idx + core.length;
        while (pos < lowSrc.length) {
          while (pos < lowSrc.length && /\s/.test(lowSrc[pos])) pos++;
          if (lowSrc.startsWith(core, pos)) { c++; pos += core.length; }
          else break;
        }
        if (c > best) best = c;
        idx += core.length;
      }
      return best;
    };

    let buf = "";
    let triggered = false;
    let reason = "";
    let cleanText = "";
    const trip = (r, clean) => {
      triggered = true;
      reason = r;
      cleanText = clean.replace(/\s+$/, "");
      return { triggered: true, reason, cleanText };
    };

    return {
      feed(chunk) {
        if (triggered) return { triggered: true, reason, cleanText };
        if (!chunk) return { triggered: false, reason: "", cleanText: buf };
        buf += chunk;
        if (buf.length < 24) return { triggered: false, reason: "", cleanText: buf };

        // 1. Short-token flood (source-calibrated 1..4 chars)
        const tailShort = buf.slice(-256);
        const sn = tailShort.length;
        for (let u = 1; u <= 4; u++) {
          if (sn < u * minShortReps) continue;
          const unit = tailShort.slice(sn - u);
          if (!unit.trim()) continue;
          let cnt = 1;
          let pos = sn - u;
          while (pos - u >= 0 && tailShort.slice(pos - u, pos) === unit) { cnt++; pos -= u; }
          if (cnt >= minShortReps) {
            return trip(`short-flood(x${cnt})`, buf.slice(0, buf.length - (cnt - 1) * u));
          }
        }

        // 2. Consecutive duplicate lines
        if (buf.includes("\n")) {
          const lines = buf.split(/\r?\n/);
          const nonEmpty = [];
          for (let i = 0; i < lines.length; i++) {
            const nl = normLine(lines[i]);
            if (nl) nonEmpty.push([i, nl]);
          }
          if (nonEmpty.length >= 4) {
            const lastNorm = nonEmpty[nonEmpty.length - 1][1];
            if (lastNorm.length >= 4) {
              let cnt = 1;
              let firstIdx = nonEmpty[nonEmpty.length - 1][0];
              for (let k = nonEmpty.length - 2; k >= 0; k--) {
                if (nonEmpty[k][1] === lastNorm) { cnt++; firstIdx = nonEmpty[k][0]; }
                else break;
              }
              const allowed = Math.max(srcMaxConsecLines, srcLineCounts.get(lastNorm) || 0);
              if (cnt >= Math.max(4, allowed + 2)) {
                return trip(`dup-lines(x${cnt})`, lines.slice(0, firstIdx + 1).join("\n"));
              }
            }
          }
        }

        // 3. Periodic phrase cycle (6..96 chars x4+)
        const tail = buf.slice(-480);
        const tn = tail.length;
        const maxL = Math.min(96, Math.floor(tn / 4));
        for (let L = 6; L <= maxL; L++) {
          const unit = tail.slice(tn - L);
          if (unit.replace(/[\s,.;:!?，。；：！？\-–—_]+/g, "").length < 3) continue;
          let cnt = 1;
          let pos = tn - L;
          while (pos - L >= 0 && tail.slice(pos - L, pos) === unit) { cnt++; pos -= L; }
          if (cnt >= 4) {
            const srcReps = countSrcUnit(unit);
            if (cnt >= Math.max(4, srcReps + 2)) {
              return trip(`phrase-cycle(len=${L}x${cnt})`, buf.slice(0, buf.length - (cnt - 1) * L));
            }
          }
        }
        return { triggered: false, reason: "", cleanText: buf };
      },
    };
  }

  async function streamLocalTranslate({ text, model, style, targetLang, cpuOnly, ollamaUrl, keepAlive, signal, onChunk }) {
    const base = String(ollamaUrl || DEFAULTS.ollamaUrl).replace(/\/+$/, "");
    const t0 = Date.now();
    let ttft = 0;
    let tokens = 0;
    const useGateway = isOpenAIGatewayUrl(base);
    const guard = createRepetitionGuard(text);
    let abortedRepetition = false;
    let repCleanText = "";

    let endpoint = "";
    let payload = null;
    if (useGateway) {
      endpoint = base.endsWith("/v1")
        ? `${base}/chat/completions`
        : `${base}/v1/chat/completions`;
      payload = {
        model,
        stream: true,
        target_lang: targetLang,
        scilocaltranslate_style: style,
        cpu_only: cpuOnly,
        messages: [{ role: "user", content: text }],
      };
    } else {
      endpoint = `${base}/api/chat`;
      const { family, messages } = buildMessages(text, model, targetLang, style);
      const options =
        family === "hymt"
          ? { temperature: 0.3, top_k: 20, top_p: 0.6, repeat_penalty: 1.05 }
          : { temperature: 0.1, top_p: 0.9 };
      if (cpuOnly) options.num_gpu = 0;
      payload = {
        model,
        messages,
        stream: true,
        keep_alive: keepAlive || "10m",
        options,
      };
      if (family === "llm") payload.think = false;
    }

    let processedOffset = 0;
    let lineBuf = "";
    let activeXhr = null;
    let aborted = false;

    const parseLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      if (useGateway) {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        try {
          const obj = JSON.parse(data);
          const delta = obj.choices && obj.choices[0] && obj.choices[0].delta;
          const content = delta && delta.content;
          if (content) {
            if (!ttft) ttft = Date.now() - t0;
            tokens += 1;
            const gres = guard.feed(content);
            if (gres.triggered) {
              abortedRepetition = true;
              repCleanText = gres.cleanText;
              aborted = true;
              if (activeXhr) { try { activeXhr.abort(); } catch (_) {} }
              return;
            }
            onChunk(content);
          }
        } catch (_) {}
      } else {
        try {
          const obj = JSON.parse(line);
          const content = obj.message && obj.message.content;
          if (content) {
            if (!ttft) ttft = Date.now() - t0;
            tokens += 1;
            const gres = guard.feed(content);
            if (gres.triggered) {
              abortedRepetition = true;
              repCleanText = gres.cleanText;
              aborted = true;
              if (activeXhr) { try { activeXhr.abort(); } catch (_) {} }
              return;
            }
            onChunk(content);
          }
          if (obj.done && typeof obj.eval_count === "number" && obj.eval_count > 0) {
            tokens = obj.eval_count;
          }
        } catch (_) {}
      }
    };

    const drainResponse = (respText, flushAll) => {
      if (!respText || respText.length <= processedOffset) return;
      const chunk = respText.slice(processedOffset);
      processedOffset = respText.length;
      lineBuf += chunk;
      const lines = lineBuf.split("\n");
      lineBuf = flushAll ? "" : lines.pop() || "";
      for (const l of lines) parseLine(l);
      if (flushAll && lineBuf) {
        parseLine(lineBuf);
        lineBuf = "";
      }
    };

    const onAbort = () => {
      aborted = true;
      if (activeXhr) {
        try {
          activeXhr.abort();
        } catch (_) {}
      }
    };
    if (signal) {
      if (signal.aborted) {
        const e = new Error("Aborted");
        e.name = "AbortError";
        throw e;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      const xhr = await Zotero.HTTP.request("POST", endpoint, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeout: 120000,
        responseType: "text",
        requestObserver: (req) => {
          activeXhr = req;
          try {
            req.overrideMimeType("text/plain; charset=utf-8");
          } catch (_) {}
          req.addEventListener("progress", () => {
            if (aborted) return;
            try {
              drainResponse(req.responseText || "", false);
            } catch (_) {}
          });
        },
      });
      if (!aborted) drainResponse(xhr.responseText || "", true);
      return { ttft, total: Date.now() - t0, tokens, abortedRepetition, cleanText: repCleanText };
    } catch (err) {
      if (abortedRepetition) {
        return { ttft, total: Date.now() - t0, tokens, abortedRepetition: true, cleanText: repCleanText };
      }
      if (aborted) {
        const e = new Error("Aborted");
        e.name = "AbortError";
        throw e;
      }
      const status = err && err.status;
      const detail =
        (err && err.xmlhttp && err.xmlhttp.responseText && err.xmlhttp.responseText.slice(0, 160)) ||
        (err && err.message) ||
        String(err);
      throw new Error(status ? `HTTP ${status}: ${detail}` : detail);
    } finally {
      if (signal) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch (_) {}
      }
    }
  }

  function findReaderScrollContext(readerDoc) {
    if (!readerDoc) return { scrollEl: null, selRect: null };
    const iframes = readerDoc.querySelectorAll("#primary-view iframe, #secondary-view iframe, iframe");
    let fallbackScrollEl = null;
    for (const fr of iframes) {
      try {
        const fdoc = fr.contentDocument;
        const fwin = fr.contentWindow;
        if (!fdoc || !fwin) continue;
        const vc = fdoc.getElementById("viewerContainer");
        if (vc && !fallbackScrollEl) fallbackScrollEl = vc;
        const sel = fwin.getSelection && fwin.getSelection();
        if (sel && sel.rangeCount > 0 && String(sel).trim()) {
          const r = sel.getRangeAt(0).getBoundingClientRect();
          if (r && (r.width > 0 || r.height > 0)) {
            const frRect = fr.getBoundingClientRect();
            return {
              scrollEl: vc || fallbackScrollEl,
              selRect: {
                left: frRect.left + r.left,
                top: frRect.top + r.top,
                right: frRect.left + r.right,
                bottom: frRect.top + r.bottom,
                width: r.width,
                height: r.height,
              },
            };
          }
        }
      } catch (_) {}
    }
    return {
      scrollEl: fallbackScrollEl || readerDoc.getElementById("viewerContainer") || null,
      selRect: null,
    };
  }

  function buildReaderStylesheet() {
    return `
      #${HOST_ID} {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 999990;
        font-family: 'HarmonyOS Sans SC', 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei UI', 'Segoe UI', sans-serif;
      }
      #${HOST_ID}.ptz-dragging {
        pointer-events: auto;
        cursor: grabbing;
      }
      .ptz-card {
        position: fixed;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        min-width: 240px;
        max-width: 94vw;
        max-height: 76vh;
        border-radius: 10px;
        background: #fafaf8;
        color: #181a1e;
        border: 1px solid rgba(15, 23, 42, 0.14);
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08);
        box-sizing: border-box;
        -moz-user-select: none;
        user-select: none;
        -moz-window-dragging: no-drag;
        touch-action: none;
        transition: border-color 0.15s ease, opacity 0.14s ease;
      }
      .ptz-card.ptz-is-dragging,
      .ptz-card.ptz-is-dragging * {
        cursor: grabbing !important;
      }
      .ptz-card.ptz-dark {
        background: #202124;
        color: #eaedf2;
        border-color: rgba(255, 255, 255, 0.14);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.28);
      }
      .ptz-card.ptz-stitch-armed {
        border-color: #0284c7;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.28), 0 12px 32px rgba(15, 23, 42, 0.2);
      }
      .ptz-card.ptz-dark.ptz-stitch-armed {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.32), 0 16px 40px rgba(0, 0, 0, 0.48);
      }
      .ptz-card.ptz-offscreen {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .ptz-stitch-banner {
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 5px 12px;
        font-size: 11px;
        font-weight: 500;
        color: #0369a1;
        background: rgba(2, 132, 199, 0.1);
        border-bottom: 1px solid rgba(2, 132, 199, 0.16);
        border-radius: 10px 10px 0 0;
      }
      .ptz-card.ptz-dark .ptz-stitch-banner {
        color: #7dd3fc;
        background: rgba(56, 189, 248, 0.16);
        border-bottom-color: rgba(56, 189, 248, 0.22);
      }
      .ptz-card.ptz-stitch-armed .ptz-stitch-banner {
        display: flex;
      }
      .ptz-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 8px 2px 8px;
        flex-shrink: 0;
      }
      .ptz-tabs {
        display: none;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
        padding: 4px 12px 6px 12px;
        border-bottom: 1px solid rgba(15, 23, 42, 0.07);
        flex-shrink: 0;
      }
      .ptz-card.ptz-dark .ptz-tabs {
        border-bottom-color: rgba(255, 255, 255, 0.08);
      }
      .ptz-tabs.ptz-visible {
        display: flex;
      }
      .ptz-tab {
        max-width: 196px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        border: 1px solid rgba(15, 23, 42, 0.1);
        background: rgba(15, 23, 42, 0.03);
        color: #525866;
        border-radius: 6px;
        padding: 2px 8px;
        font-size: 11px;
        cursor: pointer;
        line-height: 1.4;
      }
      .ptz-card.ptz-dark .ptz-tab {
        border-color: rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.05);
        color: #9aa0a6;
      }
      .ptz-tab.ptz-active {
        background: rgba(2, 132, 199, 0.12);
        border-color: rgba(2, 132, 199, 0.38);
        color: #0369a1;
        font-weight: 600;
      }
      .ptz-card.ptz-dark .ptz-tab.ptz-active {
        background: rgba(56, 189, 248, 0.18);
        border-color: rgba(56, 189, 248, 0.45);
        color: #7dd3fc;
      }
      .ptz-main {
        display: flex;
        flex-direction: row;
        flex: 1 1 auto;
        min-height: 0;
        overflow: hidden;
      }
      .ptz-source-pane {
        display: none;
        flex-direction: column;
        width: 44%;
        min-width: 220px;
        max-width: 400px;
        padding: 14px 14px 12px 16px;
        border-right: 1px solid rgba(15, 23, 42, 0.08);
        background: rgba(15, 23, 42, 0.02);
        box-sizing: border-box;
      }
      .ptz-card.ptz-dark .ptz-source-pane {
        border-right-color: rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.025);
      }
      .ptz-card.ptz-split .ptz-source-pane {
        display: flex;
      }
      .ptz-source-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: 11px;
        color: #6b7280;
      }
      .ptz-card.ptz-dark .ptz-source-header {
        color: #9ca3af;
      }
      .ptz-source-input {
        flex: 1 1 auto;
        min-height: 110px;
        max-height: 52vh;
        resize: none;
        border: 1px solid rgba(15, 23, 42, 0.1);
        border-radius: 6px;
        padding: 8px 10px;
        background: rgba(255, 255, 255, 0.85);
        color: inherit;
        font-family: inherit;
        font-size: 12.5px;
        line-height: 1.62;
        outline: none;
        user-select: text;
        box-sizing: border-box;
      }
      .ptz-card.ptz-dark .ptz-source-input {
        border-color: rgba(255, 255, 255, 0.12);
        background: rgba(0, 0, 0, 0.25);
      }
      .ptz-source-input:focus {
        border-color: #0284c7;
      }
      .ptz-retrans-btn {
        border: none;
        background: rgba(2, 132, 199, 0.12);
        color: #0369a1;
        border-radius: 5px;
        padding: 2px 8px;
        font-size: 11px;
        cursor: pointer;
      }
      .ptz-card.ptz-dark .ptz-retrans-btn {
        background: rgba(56, 189, 248, 0.18);
        color: #7dd3fc;
      }
      .ptz-body-wrap {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .ptz-body {
        flex: 1 1 auto;
        overflow-y: auto;
        padding: 8px 18px 12px 18px;
        letter-spacing: 0.2px;
        word-break: break-word;
        cursor: default;
      }
      .ptz-card.ptz-free-drag .ptz-body {
        cursor: grab;
      }
      .ptz-card.ptz-free-drag .ptz-body:active {
        cursor: grabbing;
      }
      .ptz-pin-btn {
        flex: 0 0 auto;
        width: 24px;
        height: 24px;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 7px;
        border: 1px solid rgba(15, 23, 42, 0.1);
        background: rgba(250, 250, 248, 0.94);
        color: #6b7280;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
        cursor: pointer;
        opacity: 0.72;
        transition: opacity 0.14s ease, color 0.16s ease, background 0.16s ease, border-color 0.16s ease;
      }
      .ptz-pin-btn svg {
        width: 13px;
        height: 13px;
        transform: rotate(36deg);
        transition: transform 0.18s ease;
      }
      .ptz-card:hover .ptz-pin-btn,
      .ptz-pin-btn.ptz-pinned {
        opacity: 1;
      }
      .ptz-pin-btn:hover {
        background: rgba(15, 23, 42, 0.08);
        color: #374151;
      }
      .ptz-pin-btn.ptz-pinned {
        color: #0284c7;
        background: rgba(2, 132, 199, 0.12);
        border-color: rgba(2, 132, 199, 0.34);
      }
      .ptz-pin-btn.ptz-pinned svg {
        transform: rotate(0deg);
      }
      .ptz-card.ptz-dark .ptz-pin-btn {
        background: rgba(32, 33, 36, 0.94);
        border-color: rgba(255, 255, 255, 0.12);
        color: #9ca3af;
      }
      .ptz-card.ptz-dark .ptz-pin-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #e5e7eb;
      }
      .ptz-card.ptz-dark .ptz-pin-btn.ptz-pinned {
        color: #38bdf8;
        background: rgba(56, 189, 248, 0.18);
        border-color: rgba(56, 189, 248, 0.42);
      }
      .ptz-body p {
        margin: 0 0 11px 0;
        line-height: 1.74;
      }
      .ptz-body p:last-child {
        margin-bottom: 0;
      }
      .ptz-body.ptz-muted {
        color: #7a808d;
      }
      .ptz-body strong {
        font-weight: 650;
      }
      .ptz-body em {
        font-style: italic;
      }
      .ptz-body del {
        opacity: 0.65;
      }
      .ptz-h {
        font-weight: 650;
        line-height: 1.4;
      }
      .ptz-h1 { font-size: 1.16em; }
      .ptz-h2 { font-size: 1.08em; }
      .ptz-h3 { font-size: 1.02em; }
      .ptz-list {
        margin: 0 0 10px 0;
        padding-left: 1.35em;
      }
      .ptz-list li {
        margin-bottom: 4px;
      }
      .ptz-list li:last-child {
        margin-bottom: 0;
      }
      .ptz-quote {
        margin: 0 0 10px 0;
        padding: 4px 10px;
        border-left: 3px solid rgba(2, 132, 199, 0.45);
        background: rgba(15, 23, 42, 0.03);
        border-radius: 0 6px 6px 0;
      }
      .ptz-card.ptz-dark .ptz-quote {
        border-left-color: rgba(56, 189, 248, 0.5);
        background: rgba(255, 255, 255, 0.04);
      }
      .ptz-hr {
        border: none;
        border-top: 1px solid rgba(15, 23, 42, 0.1);
        margin: 8px 0;
      }
      .ptz-card.ptz-dark .ptz-hr {
        border-top-color: rgba(255, 255, 255, 0.12);
      }
      .ptz-inline-code {
        font-family: 'Cascadia Code', 'Consolas', 'JetBrains Mono', monospace;
        font-size: 0.88em;
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(15, 23, 42, 0.065);
        border: 1px solid rgba(15, 23, 42, 0.07);
      }
      .ptz-card.ptz-dark .ptz-inline-code {
        background: rgba(255, 255, 255, 0.09);
        border-color: rgba(255, 255, 255, 0.1);
      }
      .ptz-code-block {
        margin: 0 0 10px 0;
        padding: 8px 10px;
        border-radius: 7px;
        background: rgba(15, 23, 42, 0.055);
        border: 1px solid rgba(15, 23, 42, 0.08);
        overflow-x: auto;
        font-family: 'Cascadia Code', 'Consolas', 'JetBrains Mono', monospace;
        font-size: 0.86em;
        line-height: 1.5;
        white-space: pre;
      }
      .ptz-card.ptz-dark .ptz-code-block {
        background: rgba(0, 0, 0, 0.32);
        border-color: rgba(255, 255, 255, 0.1);
      }
      .ptz-cite {
        display: inline-block;
        margin: 0 1px;
        padding: 0 4px;
        font-size: 0.72em;
        line-height: 1.35;
        vertical-align: super;
        border-radius: 4px;
        color: #64748b;
        background: rgba(15, 23, 42, 0.055);
        opacity: 0.62;
        transition: opacity 0.15s ease, color 0.15s ease;
        cursor: help;
      }
      .ptz-cite:hover {
        opacity: 1;
        color: #0284c7;
        background: rgba(2, 132, 199, 0.12);
      }
      .ptz-card.ptz-dark .ptz-cite {
        color: #94a3b8;
        background: rgba(255, 255, 255, 0.08);
      }
      .ptz-card.ptz-dark .ptz-cite:hover {
        color: #7dd3fc;
        background: rgba(56, 189, 248, 0.18);
      }
      .ptz-math-inline {
        display: inline;
        margin: 0 1px;
        vertical-align: baseline;
      }
      .ptz-math-block {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        margin: 6px 0 10px 0;
        padding: 8px 12px;
        border-radius: 7px;
        background: rgba(15, 23, 42, 0.028);
        overflow-x: auto;
      }
      .ptz-math-block.ptz-has-tag {
        justify-content: space-between;
      }
      .ptz-math-expr {
        flex: 1 1 auto;
        text-align: center;
        white-space: nowrap;
        overflow-x: auto;
      }
      .ptz-math-tag {
        flex: 0 0 auto;
        font-size: 0.82em;
        color: #7a808d;
        opacity: 0.78;
        padding-left: 8px;
        user-select: none;
      }
      .ptz-card.ptz-dark .ptz-math-block {
        background: rgba(255, 255, 255, 0.04);
      }
      .ptz-card.ptz-dark .ptz-math-tag {
        color: #9aa0a6;
      }
      .ptz-top-pill {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 2px;
        padding: 2px 5px;
        border-radius: 7px;
        background: rgba(250, 250, 248, 0.95);
        border: 1px solid rgba(15, 23, 42, 0.1);
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
        opacity: 0.62;
        transition: opacity 0.14s ease;
      }
      .ptz-card.ptz-dark .ptz-top-pill {
        background: rgba(32, 33, 36, 0.95);
        border-color: rgba(255, 255, 255, 0.12);
      }
      .ptz-card:hover .ptz-top-pill,
      .ptz-card.ptz-stitch-armed .ptz-top-pill {
        opacity: 1;
      }
      .ptz-pill-btn {
        border: none;
        background: transparent;
        color: #4b5563;
        font-family: inherit;
        font-size: 11px;
        padding: 2px 6px;
        border-radius: 5px;
        cursor: pointer;
        line-height: 1.4;
        white-space: nowrap;
      }
      .ptz-card.ptz-dark .ptz-pill-btn {
        color: #cbd5e1;
      }
      .ptz-pill-btn:hover {
        background: rgba(15, 23, 42, 0.08);
        color: #111827;
      }
      .ptz-card.ptz-dark .ptz-pill-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      .ptz-pill-btn.ptz-active {
        background: rgba(2, 132, 199, 0.14);
        color: #0369a1;
        font-weight: 600;
      }
      .ptz-card.ptz-dark .ptz-pill-btn.ptz-active {
        background: rgba(56, 189, 248, 0.22);
        color: #7dd3fc;
      }
      .ptz-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 0 14px 8px 14px;
        min-height: 22px;
        opacity: 0.55;
        transition: opacity 0.15s ease;
      }
      .ptz-card:hover .ptz-footer,
      .ptz-card.ptz-loading .ptz-footer,
      .ptz-card.ptz-stitch-armed .ptz-footer {
        opacity: 1;
      }
      .ptz-footer-left {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .ptz-chip {
        border: 1px solid rgba(15, 23, 42, 0.11);
        background: rgba(15, 23, 42, 0.04);
        color: #4b5563;
        font-family: inherit;
        font-size: 10.5px;
        padding: 1px 7px;
        border-radius: 5px;
        cursor: pointer;
        line-height: 1.5;
      }
      .ptz-card.ptz-dark .ptz-chip {
        border-color: rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06);
        color: #cbd5e1;
      }
      .ptz-chip:hover {
        border-color: rgba(2, 132, 199, 0.45);
        color: #0369a1;
      }
      .ptz-card.ptz-dark .ptz-chip:hover {
        border-color: rgba(56, 189, 248, 0.5);
        color: #7dd3fc;
      }
      .ptz-status {
        font-size: 10.5px;
        color: #8a909d;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 210px;
      }
      .ptz-toast {
        position: absolute;
        left: 50%;
        bottom: 12px;
        transform: translateX(-50%);
        background: rgba(17, 24, 39, 0.92);
        color: #ffffff;
        font-size: 11.5px;
        padding: 4px 10px;
        border-radius: 6px;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.16s ease;
        white-space: nowrap;
        z-index: 6;
      }
      .ptz-toast.ptz-show {
        opacity: 1;
      }
      .ptz-menu-backdrop {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        background: transparent;
        z-index: 999997;
      }
      .ptz-menu {
        position: fixed;
        pointer-events: auto;
        min-width: 216px;
        max-height: 70vh;
        overflow-y: auto;
        padding: 5px;
        border-radius: 9px;
        background: #ffffff;
        color: #1f2937;
        border: 1px solid rgba(15, 23, 42, 0.14);
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.22);
        z-index: 999999;
        font-size: 12px;
      }
      .ptz-menu.ptz-dark {
        background: #282a2e;
        color: #e5e7eb;
        border-color: rgba(255, 255, 255, 0.14);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52);
      }
      .ptz-menu-section {
        padding: 4px 9px 2px 9px;
        font-size: 10.5px;
        color: #8a909d;
        font-weight: 600;
      }
      .ptz-menu-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 5px 9px;
        border-radius: 6px;
        cursor: pointer;
        line-height: 1.35;
      }
      .ptz-menu-item:hover {
        background: rgba(2, 132, 199, 0.12);
        color: #0369a1;
      }
      .ptz-menu.ptz-dark .ptz-menu-item:hover {
        background: rgba(56, 189, 248, 0.18);
        color: #7dd3fc;
      }
      .ptz-menu-sep {
        height: 1px;
        margin: 4px 6px;
        background: rgba(15, 23, 42, 0.08);
      }
      .ptz-menu.ptz-dark .ptz-menu-sep {
        background: rgba(255, 255, 255, 0.1);
      }
      .ptz-check {
        font-weight: 700;
        color: #0284c7;
      }
      .ptz-menu.ptz-dark .ptz-check {
        color: #38bdf8;
      }
      .ptz-typo-dialog {
        position: fixed;
        top: 64px;
        right: 24px;
        width: 344px;
        max-height: 82vh;
        overflow-y: auto;
        pointer-events: auto;
        -moz-window-dragging: no-drag;
        padding: 14px 16px;
        border-radius: 11px;
        background: #fafaf8;
        color: #181a1e;
        border: 1px solid rgba(15, 23, 42, 0.14);
        box-shadow: 0 16px 40px rgba(15, 23, 42, 0.22);
        z-index: 999998;
        font-size: 12px;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .ptz-typo-dialog.ptz-dark {
        background: #232529;
        color: #e5e7eb;
        border-color: rgba(255, 255, 255, 0.14);
      }
      .ptz-typo-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-weight: 600;
        font-size: 13px;
        cursor: grab;
        -moz-user-select: none;
        user-select: none;
      }
      .ptz-typo-head:active {
        cursor: grabbing;
      }
      .ptz-typo-preview {
        padding: 10px 12px;
        border-radius: 8px;
        border: 1px solid rgba(15, 23, 42, 0.1);
      }
      .ptz-typo-themes {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .ptz-typo-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .ptz-typo-row input[type="text"] {
        width: 196px;
        padding: 4px 7px;
        border-radius: 6px;
        border: 1px solid rgba(15, 23, 42, 0.16);
        background: rgba(255, 255, 255, 0.88);
        color: #111827;
        font-size: 12px;
        font-family: inherit;
      }
      .ptz-typo-dialog.ptz-dark .ptz-typo-row input[type="text"] {
        background: rgba(0, 0, 0, 0.28);
        color: #f1f5f9;
        border-color: rgba(255, 255, 255, 0.16);
      }
      .ptz-typo-slider {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .ptz-typo-slider-top {
        display: flex;
        justify-content: space-between;
        font-size: 11.5px;
      }
      .ptz-typo-slider-top em {
        font-style: normal;
        color: #0284c7;
        font-weight: 600;
      }
      .ptz-typo-slider input[type="range"] {
        width: 100%;
        accent-color: #0284c7;
      }
    `;
  }

  class ReaderOverlay {
    constructor(doc, manager, winOverride) {
      this.doc = safeUnwaive(doc);
      this.win = safeUnwaive(winOverride || (this.doc && this.doc.defaultView));
      this.manager = manager;
      this.cards = [];
      this.armedStitchCard = null;
      this.activeMenu = null;
      this.activeMenuBackdrop = null;
      this.zCounter = 20;
      this.host = null;
      this.styleEl = null;
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onMouseDown = this._onMouseDown.bind(this);
      this._onBlur = this._onBlur.bind(this);
      this._onUnload = this._onUnload.bind(this);
      this.mount();
    }

    el(tag, className, text) {
      const node = this.doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = text;
      return node;
    }

    mount() {
      const body = this.doc.body || this.doc.documentElement;
      if (!body) return;

      const oldStyle = this.doc.getElementById(STYLE_ID);
      if (oldStyle && oldStyle.parentNode) oldStyle.parentNode.removeChild(oldStyle);
      this.styleEl = this.doc.createElement("style");
      this.styleEl.id = STYLE_ID;
      this.styleEl.textContent = buildReaderStylesheet();
      (this.doc.head || body).appendChild(this.styleEl);

      const oldHost = this.doc.getElementById(HOST_ID);
      if (oldHost && oldHost.parentNode) oldHost.parentNode.removeChild(oldHost);
      this.host = this.el("div");
      this.host.id = HOST_ID;
      body.appendChild(this.host);

      this.win.addEventListener("keydown", this._onKeyDown, true);
      this.win.addEventListener("pointerdown", this._onMouseDown, true);
      this.win.addEventListener("mousedown", this._onMouseDown, true);
      this.win.addEventListener("blur", this._onBlur);
      this.win.addEventListener("unload", this._onUnload, { once: true });
    }

    _onUnload() {
      this.manager.detachReader(this.doc);
    }

    destroy() {
      this.closeAllCards();
      this.closeMenu();
      this.closeAppearanceDialog();
      try {
        this.win.removeEventListener("keydown", this._onKeyDown, true);
        this.win.removeEventListener("pointerdown", this._onMouseDown, true);
        this.win.removeEventListener("mousedown", this._onMouseDown, true);
        this.win.removeEventListener("blur", this._onBlur);
      } catch (_) {}
      if (this.host && this.host.parentNode) this.host.parentNode.removeChild(this.host);
      if (this.styleEl && this.styleEl.parentNode) this.styleEl.parentNode.removeChild(this.styleEl);
    }

    _onKeyDown(ev) {
      if (ev.key !== "Escape") return;
      if (this.activeMenu) {
        this.closeMenu();
        ev.stopPropagation();
        return;
      }
      if (this.armedStitchCard) {
        this.setArmedStitchCard(null);
        ev.stopPropagation();
        return;
      }
      if (this.cards.length > 0) {
        const top = this.cards.reduce((a, b) => (a.zIndex >= b.zIndex ? a : b));
        this.closeCard(top);
        ev.stopPropagation();
      }
    }

    _onMouseDown(ev) {
      if (this.activeMenu && !this.activeMenu.contains(ev.target)) {
        this.closeMenu();
      }
    }

    _onBlur() {
      if (this.activeMenu) this.closeMenu();
    }

    closeMenu() {
      if (this.activeMenuBackdrop && this.activeMenuBackdrop.parentNode) {
        this.activeMenuBackdrop.parentNode.removeChild(this.activeMenuBackdrop);
      }
      this.activeMenuBackdrop = null;
      if (this.activeMenu && this.activeMenu.parentNode) {
        this.activeMenu.parentNode.removeChild(this.activeMenu);
      }
      this.activeMenu = null;
    }

    openMenu(x, y, items) {
      this.closeMenu();
      const backdrop = this.el("div", "ptz-menu-backdrop");
      const dismiss = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeMenu();
      };
      backdrop.addEventListener("pointerdown", dismiss);
      backdrop.addEventListener("mousedown", dismiss);
      backdrop.addEventListener("contextmenu", dismiss);
      this.host.appendChild(backdrop);
      this.activeMenuBackdrop = backdrop;

      const menu = this.el("div", "ptz-menu");
      if ((Z_THEMES[getSettings().theme] || Z_THEMES.light).dark) menu.classList.add("ptz-dark");

      for (const spec of items) {
        if (spec.separator) {
          menu.appendChild(this.el("div", "ptz-menu-sep"));
          continue;
        }
        if (spec.header) {
          menu.appendChild(this.el("div", "ptz-menu-section", spec.header));
          continue;
        }
        const row = this.el("div", "ptz-menu-item");
        row.appendChild(this.el("span", "", spec.label));
        if (spec.checked) row.appendChild(this.el("span", "ptz-check", "✓"));
        row.addEventListener("pointerdown", (e) => e.stopPropagation());
        row.addEventListener("mousedown", (e) => e.stopPropagation());
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          this.closeMenu();
          spec.onClick();
        });
        menu.appendChild(row);
      }

      this.host.appendChild(menu);
      this.activeMenu = menu;

      const vw = this.win.innerWidth || 1200;
      const vh = this.win.innerHeight || 800;
      const rect = menu.getBoundingClientRect();
      const left = Math.max(8, Math.min(vw - (rect.width || 220) - 10, x));
      const top = y + (rect.height || 220) > vh - 10 ? Math.max(8, y - (rect.height || 220) - 6) : Math.max(8, y);
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
    }

    bringToFront(card) {
      this.zCounter += 1;
      card.zIndex = this.zCounter;
      card.root.style.zIndex = String(this.zCounter);
    }

    setArmedStitchCard(card) {
      if (this.armedStitchCard && this.armedStitchCard !== card) {
        this.armedStitchCard.setStitchArmed(false);
      }
      this.armedStitchCard = card;
      if (card) card.setStitchArmed(true);
    }

    closeCard(card) {
      if (this.armedStitchCard === card) this.armedStitchCard = null;
      card.destroy();
      const idx = this.cards.indexOf(card);
      if (idx >= 0) this.cards.splice(idx, 1);
    }

    closeAllCards() {
      for (const card of [...this.cards]) card.destroy();
      this.cards = [];
      this.armedStitchCard = null;
    }

    syncAppearance() {
      const cfg = getSettings();
      for (const card of this.cards) card.applyAppearance(cfg);
    }

    computeSmartPlacement(anchorBtn, textLen) {
      const vw = this.win.innerWidth || 1200;
      const vh = this.win.innerHeight || 800;
      const cardW = textLen < 32 ? 270 : textLen < 120 ? 360 : textLen < 360 ? 430 : 480;
      const { scrollEl, selRect } = findReaderScrollContext(this.doc);

      let left = Math.round(vw * 0.5 - cardW * 0.5);
      let top = 80;

      if (selRect) {
        // Place neatly to the right or left of the selected paragraph (never covering it!)
        const availRight = vw - (selRect.right + 16);
        const availLeft = selRect.left - 16;
        if (availRight >= cardW - 30) {
          left = Math.round(selRect.right + 14);
          top = Math.round(selRect.top - 6);
        } else if (availLeft >= cardW - 30) {
          left = Math.round(selRect.left - 14 - cardW);
          top = Math.round(selRect.top - 6);
        } else {
          left = Math.round(Math.max(12, selRect.left));
          top = Math.round(selRect.bottom + 12);
        }
      } else if (anchorBtn) {
        const br = anchorBtn.getBoundingClientRect();
        if (vw - (br.right + 16) >= cardW - 30) {
          left = Math.round(br.right + 12);
          top = Math.round(br.top - 8);
        } else {
          left = Math.round(Math.max(12, br.left - cardW - 12));
          top = Math.round(br.top - 8);
        }
      }

      left = Math.max(10, Math.min(vw - cardW - 12, left));
      top = Math.max(44, Math.min(vh - 200, top));
      return {
        left,
        top,
        scrollEl,
        followScroll: Boolean(scrollEl),
      };
    }

    async openCard(sourceText, placement) {
      const cleaned = cleanPdfText(sourceText);
      if (!cleaned) return null;
      const cfg = getSettings();
      if (cfg.preferDesktopPopup) {
        const ok = await sendToDesktopPopup(cleaned, cfg.model, cfg.style);
        if (ok) return null;
      }
      const card = new ReaderFloatingCard(this, cleaned, placement);
      this.cards.push(card);
      this.bringToFront(card);
      card.translate();
      return card;
    }

    openAppearanceDialog() {
      this.closeAppearanceDialog();
      const cfg = getSettings();
      const pal = Z_THEMES[cfg.theme] || Z_THEMES.light;
      const dlg = this.el("div", `ptz-typo-dialog${pal.dark ? " ptz-dark" : ""}`);

      const head = this.el("div", "ptz-typo-head");
      head.appendChild(this.el("span", "", t("🎨 外观与排版自定义", "🎨 Appearance & Typography")));
      const closeBtn = this.el("button", "ptz-pill-btn", "×");
      closeBtn.addEventListener("click", () => this.closeAppearanceDialog());
      head.appendChild(closeBtn);
      dlg.appendChild(head);

      // Allow dragging the Appearance dialog by its header
      let dlgDragId = null;
      let dlgSX = 0;
      let dlgSY = 0;
      let dlgOL = 0;
      let dlgOT = 0;
      head.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || (e.target && e.target.closest && e.target.closest("button"))) return;
        e.preventDefault();
        const r = dlg.getBoundingClientRect();
        dlgDragId = e.pointerId;
        dlgSX = e.clientX;
        dlgSY = e.clientY;
        dlgOL = r.left;
        dlgOT = r.top;
        dlg.style.right = "auto";
        dlg.style.left = `${Math.round(dlgOL)}px`;
        dlg.style.top = `${Math.round(dlgOT)}px`;
        this.host.classList.add("ptz-dragging");
        try { head.setPointerCapture(e.pointerId); } catch (_) {}
      });
      head.addEventListener("pointermove", (e) => {
        if (dlgDragId === null || e.pointerId !== dlgDragId) return;
        const vw = this.win.innerWidth || 1200;
        const vh = this.win.innerHeight || 800;
        const left = Math.max(8, Math.min(vw - 120, dlgOL + (e.clientX - dlgSX)));
        const top = Math.max(8, Math.min(vh - 80, dlgOT + (e.clientY - dlgSY)));
        dlg.style.left = `${Math.round(left)}px`;
        dlg.style.top = `${Math.round(top)}px`;
      });
      const endDlgDrag = () => {
        if (dlgDragId === null) return;
        try { if (head.hasPointerCapture(dlgDragId)) head.releasePointerCapture(dlgDragId); } catch (_) {}
        dlgDragId = null;
        this.host.classList.remove("ptz-dragging");
      };
      head.addEventListener("pointerup", endDlgDrag);
      head.addEventListener("pointercancel", endDlgDrag);

      const preview = this.el("div", "ptz-typo-preview");
      dlg.appendChild(preview);

      const updatePreview = () => {
        const cur = getSettings();
        const tp = Z_THEMES[cur.theme] || Z_THEMES.light;
        dlg.classList.toggle("ptz-dark", tp.dark);
        preview.style.background = tp.bg;
        preview.style.color = tp.text;
        preview.style.borderColor = tp.border;
        preview.style.fontFamily = buildFontStack(cur);
        preview.style.fontSize = `${cur.fontSize}px`;
        preview.style.letterSpacing = `${cur.letterSpacing}px`;
        const sample1 = cur.panguSpacing
          ? panguSpacing(t("Transformer架构(2017)显著提升了NLP并行效率。", "Transformer (2017) revolutionized sequence modeling."))
          : t("Transformer架构(2017)显著提升了NLP并行效率。", "Transformer (2017) revolutionized sequence modeling.");
        const sample2 = cur.panguSpacing
          ? panguSpacing(t("实时调节字体、行距、字距与段距，立即同步全部卡片。", "Tune fonts, line-height, letter-spacing & gap live."))
          : t("实时调节字体、行距、字距与段距，立即同步全部卡片。", "Tune fonts, line-height, letter-spacing & gap live.");
        while (preview.firstChild) preview.removeChild(preview.firstChild);
        const p1 = this.el("p", "", sample1);
        p1.style.margin = `0 0 ${cur.paragraphSpacing}px 0`;
        p1.style.lineHeight = String(cur.lineHeight);
        const p2 = this.el("p", "", sample2);
        p2.style.margin = "0";
        p2.style.lineHeight = String(cur.lineHeight);
        preview.appendChild(p1);
        preview.appendChild(p2);
      };

      // Theme buttons
      const themeWrap = this.el("div", "ptz-typo-themes");
      const themeBtns = {};
      for (const [k, m] of Object.entries(Z_THEMES)) {
        const b = this.el("button", `ptz-tab${k === cfg.theme ? " ptz-active" : ""}`, isZhLocale() ? m.zh : m.en);
        b.addEventListener("click", () => {
          setPref("theme", k);
          for (const [kk, bb] of Object.entries(themeBtns)) bb.classList.toggle("ptz-active", kk === k);
          this.manager.syncAllAppearance();
          updatePreview();
        });
        themeBtns[k] = b;
        themeWrap.appendChild(b);
      }
      dlg.appendChild(themeWrap);

      // Font datalists
      const makeFontRow = (label, prefKey, listId, presets, curVal) => {
        const row = this.el("div", "ptz-typo-row");
        row.appendChild(this.el("span", "", label));
        const inp = this.el("input");
        inp.type = "text";
        inp.value = curVal;
        inp.setAttribute("list", listId);
        const dl = this.el("datalist");
        dl.id = listId;
        for (const f of presets) {
          const opt = this.el("option");
          opt.value = f;
          dl.appendChild(opt);
        }
        inp.addEventListener("change", () => {
          setPref(prefKey, inp.value.trim() || "auto");
          this.manager.syncAllAppearance();
          updatePreview();
        });
        row.appendChild(inp);
        row.appendChild(dl);
        dlg.appendChild(row);
        return inp;
      };

      const cjkInp = makeFontRow(
        t("中文字体", "CJK Font"),
        "fontFamily",
        "ptz-cjk-fonts",
        ["auto", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "LXGW WenKai", "system-ui"],
        cfg.fontFamily
      );
      const latInp = makeFontRow(
        t("英文字体", "Latin Font"),
        "latinFontFamily",
        "ptz-latin-fonts",
        ["auto", "Inter", "Segoe UI", "Georgia", "Arial", "Consolas"],
        cfg.latinFontFamily
      );

      const makeRange = (label, prefKey, min, max, step, curVal, fmt) => {
        const wrap = this.el("div", "ptz-typo-slider");
        const top = this.el("div", "ptz-typo-slider-top");
        top.appendChild(this.el("span", "", label));
        const valEl = this.el("em", "", fmt(curVal));
        top.appendChild(valEl);
        const rng = this.el("input");
        rng.type = "range";
        rng.min = String(min);
        rng.max = String(max);
        rng.step = String(step);
        rng.value = String(curVal);
        rng.addEventListener("input", () => {
          const v = Number(rng.value);
          valEl.textContent = fmt(v);
          setPref(prefKey, v);
          this.manager.syncAllAppearance();
          updatePreview();
        });
        wrap.appendChild(top);
        wrap.appendChild(rng);
        dlg.appendChild(wrap);
        return { rng, valEl, fmt };
      };

      const rSize = makeRange(t("字号大小", "Font Size"), "fontSize", 11, 24, 1, cfg.fontSize, (v) => `${v}px`);
      const rLh = makeRange(t("行间距", "Line Height"), "lineHeight", 1.3, 2.3, 0.02, cfg.lineHeight, (v) => `${v.toFixed(2)}×`);
      const rLs = makeRange(t("字间距", "Letter Spacing"), "letterSpacing", 0, 3, 0.1, cfg.letterSpacing, (v) => `${v.toFixed(1)}px`);
      const rPg = makeRange(t("段间距", "Paragraph Gap"), "paragraphSpacing", 0, 26, 1, cfg.paragraphSpacing, (v) => `${v}px`);
      const rMw = makeRange(t("卡片最大宽", "Max Width"), "maxCardWidth", 340, 820, 10, cfg.maxCardWidth, (v) => `${v}px`);
      const rOp = makeRange(t("不透明度", "Opacity"), "opacity", 0.45, 1.0, 0.02, cfg.opacity, (v) => `${Math.round(v * 100)}%`);

      const panguRow = this.el("label", "ptz-typo-row");
      panguRow.style.cursor = "pointer";
      panguRow.appendChild(this.el("span", "", t("中英混排自动留白（盘古之白）", "Auto CJK-Latin Spacing (Pangu)")));
      const panguChk = this.el("input");
      panguChk.type = "checkbox";
      panguChk.checked = cfg.panguSpacing;
      panguChk.addEventListener("change", () => {
        setPref("panguSpacing", panguChk.checked);
        this.manager.syncAllAppearance();
        updatePreview();
      });
      panguRow.appendChild(panguChk);
      dlg.appendChild(panguRow);

      const mdRow = this.el("label", "ptz-typo-row");
      mdRow.style.cursor = "pointer";
      mdRow.appendChild(this.el("span", "", t("渲染 Markdown 与 LaTeX 公式", "Render Markdown & LaTeX Math")));
      const mdChk = this.el("input");
      mdChk.type = "checkbox";
      mdChk.checked = cfg.renderMarkdown;
      mdChk.addEventListener("change", () => {
        setPref("renderMarkdown", mdChk.checked);
        this.manager.syncAllAppearance();
      });
      mdRow.appendChild(mdChk);
      dlg.appendChild(mdRow);

      const foot = this.el("div", "ptz-typo-row");
      const resetBtn = this.el("button", "ptz-chip", t("恢复默认排版", "Reset Defaults"));
      resetBtn.addEventListener("click", () => {
        setPref("theme", DEFAULTS.theme);
        setPref("fontFamily", DEFAULTS.fontFamily);
        setPref("latinFontFamily", DEFAULTS.latinFontFamily);
        setPref("fontSize", DEFAULTS.fontSize);
        setPref("lineHeight", DEFAULTS.lineHeight);
        setPref("letterSpacing", DEFAULTS.letterSpacing);
        setPref("paragraphSpacing", DEFAULTS.paragraphSpacing);
        setPref("maxCardWidth", DEFAULTS.maxCardWidth);
        setPref("panguSpacing", DEFAULTS.panguSpacing);
        setPref("renderMarkdown", DEFAULTS.renderMarkdown);
        setPref("opacity", DEFAULTS.opacity);
        this.manager.syncAllAppearance();
        this.openAppearanceDialog();
      });
      const doneBtn = this.el("button", "ptz-retrans-btn", t("完成", "Done"));
      doneBtn.addEventListener("click", () => this.closeAppearanceDialog());
      foot.appendChild(resetBtn);
      foot.appendChild(doneBtn);
      dlg.appendChild(foot);

      this.host.appendChild(dlg);
      this.appearanceDialog = dlg;
      updatePreview();
    }

    closeAppearanceDialog() {
      if (this.appearanceDialog && this.appearanceDialog.parentNode) {
        this.appearanceDialog.parentNode.removeChild(this.appearanceDialog);
      }
      this.appearanceDialog = null;
    }

    openToolbarMenu(clientX, clientY) {
      const cfg = getSettings();
      const models = this.manager.getModels(cfg.model);
      const items = [
        { header: `SciLocalTranslate · ${cfg.model}` },
        {
          label: t("🎨 外观与排版自定义（字体/行距/字距）…", "🎨 Appearance & Typography…"),
          onClick: () => this.openAppearanceDialog(),
        },
        {
          label: t("划词自动弹出翻译", "Auto-Translate on Select"),
          checked: cfg.autoPopup,
          onClick: () => setPref("autoPopup", !cfg.autoPopup),
        },
        {
          label: t("默认弹出桌面独立窗（可放 Zotero 窗外）", "Default to Desktop Pop-Out Card"),
          checked: cfg.preferDesktopPopup,
          onClick: () => setPref("preferDesktopPopup", !cfg.preferDesktopPopup),
        },
        {
          label: t("纯 CPU 模式（不占显存）", "CPU-Only Mode (Zero VRAM)"),
          checked: cfg.cpuOnly,
          onClick: () => setPref("cpuOnly", !cfg.cpuOnly),
        },
        {
          label:
            cfg.theme === "dark"
              ? t("切换浅色纸张主题", "Switch to Warm Paper Theme")
              : t("切换炭灰暗色主题", "Switch to Charcoal Dark Theme"),
          onClick: () => {
            setPref("theme", cfg.theme === "dark" ? "light" : "dark");
            this.manager.syncAllAppearance();
          },
        },
        {
          label: t("渲染 Markdown 与数学公式", "Render Markdown & Math"),
          checked: cfg.renderMarkdown,
          onClick: () => {
            setPref("renderMarkdown", !cfg.renderMarkdown);
            this.manager.syncAllAppearance();
          },
        },
        { separator: true },
        { header: t("参考文献引用处理", "Citation Handling") },
        ...Object.keys(CITATION_MODES).map((k) => ({
          label: isZhLocale() ? CITATION_MODES[k].descZh : CITATION_MODES[k].descEn,
          checked: k === cfg.citationMode,
          onClick: () => {
            setPref("citationMode", k);
            for (const c of this.cards) c.setCitationMode(k, false);
          },
        })),
        { separator: true },
        { header: t("切换默认模型", "Default Local Model") },
        ...models.map((m) => ({
          label: m,
          checked: m === cfg.model,
          onClick: () => setPref("model", m),
        })),
        { separator: true },
        { header: t("翻译场景", "Scenario") },
        ...Object.keys(STYLE_META).map((k) => ({
          label: isZhLocale() ? STYLE_META[k].zh : STYLE_META[k].en,
          checked: k === cfg.style,
          onClick: () => setPref("style", k),
        })),
        { separator: true },
        {
          label: t("配置本地服务地址…", "Configure Local Server URL…"),
          onClick: () => this.manager.promptServerUrl(),
        },
        {
          label: t("刷新模型列表", "Refresh Model List"),
          onClick: () => this.manager.refreshModels(),
        },
      ];
      if (this.cards.length > 0) {
        items.push({ separator: true });
        items.push({
          label: t(`关闭全部浮窗 (${this.cards.length})`, `Close All Cards (${this.cards.length})`),
          onClick: () => this.closeAllCards(),
        });
      }
      this.openMenu(clientX, clientY, items);
    }
  }

  class ReaderFloatingCard {
    constructor(overlay, sourceText, placement) {
      this.overlay = overlay;
      this.win = overlay.win;
      this.sourceText = sourceText;
      this.stitchHistory = [];
      this.cache = new Map();
      this.activeModel = getSettings().model;
      this.activeStyle = getSettings().style;
      this.citationMode = getSettings().citationMode;
      this._translatedWithoutCitations = false;
      this.currentText = "";
      this.abortCtrl = null;
      this.splitOpen = false;
      this.stitchArmed = false;
      this.zIndex = 20;
      this._toastTimer = null;

      this.left = (placement && placement.left) || 80;
      this.top = (placement && placement.top) || 80;
      this.scrollEl = (placement && placement.scrollEl) || null;
      this.reader = (placement && placement.reader) || null;
      this.annotationSeed = (placement && placement.annotationSeed) || null;
      this.savedAnnotationKey = (this.annotationSeed && (this.annotationSeed.key || this.annotationSeed.id)) || null;
      this.isPinned = true; // Pinned (blue tack) by default: locked in place & follows PDF scroll
      this.followScroll = Boolean(this.isPinned && this.scrollEl);
      this._lastScrollTop = this.scrollEl ? this.scrollEl.scrollTop : 0;
      this._lastScrollLeft = this.scrollEl ? this.scrollEl.scrollLeft : 0;
      this._onScroll = this._onScroll.bind(this);

      this._buildDom();
      this.applyAppearance(getSettings());
      if (this.scrollEl) {
        this.scrollEl.addEventListener("scroll", this._onScroll, { passive: true });
      }
    }

    _buildDom() {
      const o = this.overlay;
      this.root = o.el("div", "ptz-card");

      this.stitchBanner = o.el("div", "ptz-stitch-banner");
      this.stitchBanner.appendChild(
        o.el(
          "span",
          "",
          t("跨页续接已开启：翻页并划选下一段即可自动拼接重译", "Stitch armed: select next passage to merge & re-translate")
        )
      );
      const cancelStitch = o.el("button", "ptz-pill-btn", t("取消", "Cancel"));
      cancelStitch.addEventListener("click", (e) => {
        e.stopPropagation();
        this.overlay.setArmedStitchCard(null);
      });
      this.stitchBanner.appendChild(cancelStitch);
      this.root.appendChild(this.stitchBanner);

      // Top-left pushpin lock button (Blue = pinned/locked + follow scroll, Grey = free drag)
      this.btnPin = o.el("button", "ptz-pin-btn");
      this.btnPin.type = "button";
      const pinSvg = o.doc.createElementNS(SVG_NS, "svg");
      pinSvg.setAttribute("viewBox", "0 0 24 24");
      pinSvg.setAttribute("fill", "currentColor");
      const pinPath = o.doc.createElementNS(SVG_NS, "path");
      pinPath.setAttribute(
        "d",
        "M16 3a1 1 0 0 1 .7.29l4 4a1 1 0 0 1-.29 1.63l-2.36.94-3.36 3.36.7 3.5a1 1 0 0 1-1.69.9L10.5 14.4l-5.3 5.3a1 1 0 0 1-1.4-1.4l5.3-5.3-3.22-3.22a1 1 0 0 1 .9-1.69l3.5.7 3.36-3.36.94-2.36A1 1 0 0 1 16 3z"
      );
      pinSvg.appendChild(pinPath);
      this.btnPin.appendChild(pinSvg);
      this.btnPin.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setPinned(!this.isPinned);
        this.showToast(
          this.isPinned
            ? t("📌 已固定（锁定位置并跟随段落）", "📌 Pinned (locked & following scroll)")
            : t("已解锁：可按住卡片自由拖动", "Unpinned: drag card freely")
        );
      });
      // Clean flex header bar: [Pushpin] on left, [Action Pill] on right — never overlaps compare tabs!
      this.topBar = o.el("div", "ptz-topbar");
      this.topBar.appendChild(this.btnPin);

      // Top-right action pill
      this.topPill = o.el("div", "ptz-top-pill");

      this.btnCopy = o.el("button", "ptz-pill-btn", t("复制", "Copy"));
      this.btnCopy.addEventListener("click", (e) => {
        e.stopPropagation();
        this._copyTranslation();
      });

      this.btnSaveNote = o.el("button", "ptz-pill-btn", t("存批注", "Save"));
      this.btnSaveNote.title = t("将译文保存为 Zotero 文献批注（可在左侧批注栏查看与导出）", "Save translation into a native Zotero PDF annotation comment");
      this.btnSaveNote.addEventListener("click", (e) => {
        e.stopPropagation();
        this.saveToZoteroAnnotation();
      });

      this.btnStitch = o.el("button", "ptz-pill-btn", t("+ 续接", "+ Stitch"));
      this.btnStitch.title = t("跨页/跨栏续接下一段选区", "Stitch next selection across pages/columns");
      this.btnStitch.addEventListener("click", (e) => {
        e.stopPropagation();
        this.overlay.setArmedStitchCard(this.stitchArmed ? null : this);
      });

      this.btnSplit = o.el("button", "ptz-pill-btn", t("对照", "Split"));
      this.btnSplit.title = t("左右水平分栏对照原文（可编辑重译）", "Horizontal side-by-side comparison");
      this.btnSplit.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleSplit();
      });

      this.btnPopOut = o.el("button", "ptz-pill-btn", t("↗ 窗外", "↗ Pop"));
      this.btnPopOut.title = t("弹出为桌面独立浮窗（可拖到 Zotero 窗外/副屏）", "Pop out to native desktop floating window");
      this.btnPopOut.addEventListener("click", async (e) => {
        e.stopPropagation();
        const payloadText = this._effectiveSourceText();
        const ok = await sendToDesktopPopup(payloadText, this.activeModel, this.activeStyle);
        if (ok) {
          this.overlay.closeCard(this);
        } else {
          this.showToast(t("请先启动桌面端 SciLocalTranslate (start.vbs)", "Start SciLocalTranslate Desktop first"));
        }
      });

      this.btnClose = o.el("button", "ptz-pill-btn", "×");
      this.btnClose.title = t("关闭（中键或 Esc 也可关闭）", "Close (Middle-click or Esc)");
      this.btnClose.addEventListener("click", (e) => {
        e.stopPropagation();
        this.overlay.closeCard(this);
      });

      this.topPill.appendChild(this.btnCopy);
      if (this.reader && this.annotationSeed) this.topPill.appendChild(this.btnSaveNote);
      this.topPill.appendChild(this.btnStitch);
      this.topPill.appendChild(this.btnSplit);
      this.topPill.appendChild(this.btnPopOut);
      this.topPill.appendChild(this.btnClose);
      this.topBar.appendChild(this.topPill);
      this.root.appendChild(this.topBar);
      this._syncPinVisual();

      this.tabsBar = o.el("div", "ptz-tabs");
      this.root.appendChild(this.tabsBar);

      const main = o.el("div", "ptz-main");
      this.sourcePane = o.el("div", "ptz-source-pane");
      const srcHeader = o.el("div", "ptz-source-header");
      srcHeader.appendChild(o.el("span", "", t("原文（可编辑 / 续接拼接）", "Source (editable / stitched)")));
      const retransBtn = o.el("button", "ptz-retrans-btn", t("重新翻译", "Retranslate"));
      retransBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const edited = this.sourceInput.value.trim();
        if (!edited) return;
        this.sourceText = edited;
        this._updateCitationChip();
        this.cache.clear();
        this._renderTabs();
        this.translate();
      });
      srcHeader.appendChild(retransBtn);

      this.sourceInput = o.el("textarea", "ptz-source-input");
      this.sourceInput.value = this.sourceText;
      this.sourceInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          retransBtn.click();
        }
      });
      this.sourcePane.appendChild(srcHeader);
      this.sourcePane.appendChild(this.sourceInput);

      const bodyWrap = o.el("div", "ptz-body-wrap");
      this.bodyEl = o.el("div", "ptz-body ptz-muted", t("正在翻译…", "Translating…"));

      const footer = o.el("div", "ptz-footer");
      const footerLeft = o.el("div", "ptz-footer-left");

      this.chipModel = o.el("button", "ptz-chip", `${this.activeModel} ▾`);
      this.chipModel.title = t("切换模型（保留对比标签）", "Switch model (keeps comparison tabs)");
      this.chipModel.addEventListener("click", (e) => {
        e.stopPropagation();
        this._openModelMenu(e.clientX, e.clientY);
      });

      this.chipStyle = o.el("button", "ptz-chip", `${this._styleLabel(this.activeStyle)} ▾`);
      this.chipStyle.title = t("切换翻译场景风格", "Switch scenario");
      this.chipStyle.addEventListener("click", (e) => {
        e.stopPropagation();
        this._openStyleMenu(e.clientX, e.clientY);
      });

      this.chipCite = o.el("button", "ptz-chip", "");
      this.chipCite.title = t("检测到文献引用：点击切换隐藏 / 淡化角标 / 保留", "Citations detected: click to hide / dim / keep");
      this.chipCite.style.display = "none";
      this.chipCite.addEventListener("click", (e) => {
        e.stopPropagation();
        this._openCitationMenu(e.clientX, e.clientY);
      });

      footerLeft.appendChild(this.chipModel);
      footerLeft.appendChild(this.chipStyle);
      footerLeft.appendChild(this.chipCite);
      this._updateCitationChip();

      this.statusEl = o.el("span", "ptz-status", "");
      footer.appendChild(footerLeft);
      footer.appendChild(this.statusEl);

      bodyWrap.appendChild(this.bodyEl);
      bodyWrap.appendChild(footer);

      main.appendChild(this.sourcePane);
      main.appendChild(bodyWrap);
      this.root.appendChild(main);

      this.toastEl = o.el("div", "ptz-toast", "");
      this.root.appendChild(this.toastEl);

      this.root.style.width = `${this._preferredWidth()}px`;
      this.root.style.left = `${Math.round(this.left)}px`;
      this.root.style.top = `${Math.round(this.top)}px`;

      this._bindInteractions();
      this.overlay.host.appendChild(this.root);
    }

    _preferredWidth() {
      const cfg = getSettings();
      const maxW = cfg.maxCardWidth || 480;
      const len = this.sourceText.length;
      if (this.splitOpen) return Math.min(920, Math.max(600, Math.round((this.win.innerWidth || 1200) * 0.64)));
      if (len < 32) return Math.min(270, maxW);
      if (len < 120) return Math.min(360, maxW);
      if (len < 360) return Math.min(430, maxW);
      return maxW;
    }

    _styleLabel(key) {
      const m = STYLE_META[key] || STYLE_META.default;
      return isZhLocale() ? m.zh : m.en;
    }

    _citationLabel(mode) {
      const m = CITATION_MODES[mode] || CITATION_MODES.dim;
      return isZhLocale() ? m.zh : m.en;
    }

    _effectiveSourceText() {
      if (this.citationMode === "hide") {
        const res = stripCitations(this.sourceText);
        return res.text || this.sourceText;
      }
      return this.sourceText;
    }

    _updateCitationChip() {
      if (!this.chipCite) return;
      const count = findCitations(this.sourceText).length;
      if (count > 0) {
        this.chipCite.style.display = "";
        this.chipCite.textContent = t(
          `引用(${count}): ${this._citationLabel(this.citationMode)} ▾`,
          `Refs(${count}): ${this._citationLabel(this.citationMode)} ▾`
        );
      } else {
        this.chipCite.style.display = "none";
      }
    }

    setCitationMode(mode, persist = true) {
      if (!CITATION_MODES[mode]) return;
      if (persist) setPref("citationMode", mode);
      const prevHide = this.citationMode === "hide";
      const nextHide = mode === "hide";
      this.citationMode = mode;
      this._updateCitationChip();
      const hasCites = findCitations(this.sourceText).length > 0;
      if (hasCites && prevHide !== nextHide) {
        this.cache.clear();
        this._renderTabs();
        this.showToast(
          nextHide
            ? t("已剥离参考文献引用，重新翻译中…", "Stripped citations, re-translating…")
            : t("已恢复参考文献引用，重新翻译中…", "Restored citations, re-translating…")
        );
        this.translate();
      } else if (this.currentText) {
        this._renderParagraphs(this.currentText, false);
        this.showToast(this._citationLabel(mode), 1100);
      }
    }

    _syncPinVisual() {
      if (!this.btnPin) return;
      this.btnPin.classList.toggle("ptz-pinned", this.isPinned);
      this.root.classList.toggle("ptz-free-drag", !this.isPinned);
      this.btnPin.title = this.isPinned
        ? t("已固定（蓝色：锁定防误拖，跟随段落滚动）· 点击切为灰色自由拖动", "Pinned (Blue: locked & follows scroll) · Click for free drag")
        : t("自由拖动（灰色：按住卡片可任意拖动）· 点击切为蓝色固定位置", "Unpinned (Grey: drag freely) · Click to pin & lock");
    }

    setPinned(pinned) {
      this.isPinned = Boolean(pinned);
      this.followScroll = Boolean(this.isPinned && this.scrollEl);
      if (this.scrollEl) {
        this._lastScrollTop = this.scrollEl.scrollTop;
        this._lastScrollLeft = this.scrollEl.scrollLeft;
      }
      this.root.classList.remove("ptz-offscreen");
      this._syncPinVisual();
    }

    setFollowScroll(enabled) {
      this.setPinned(enabled);
    }

    _onScroll() {
      if (!this.followScroll || !this.scrollEl) return;
      const curTop = this.scrollEl.scrollTop;
      const curLeft = this.scrollEl.scrollLeft;
      const dy = curTop - this._lastScrollTop;
      const dx = curLeft - this._lastScrollLeft;
      this._lastScrollTop = curTop;
      this._lastScrollLeft = curLeft;
      if (dy === 0 && dx === 0) return;

      this.left -= dx;
      this.top -= dy;
      this.root.style.left = `${Math.round(this.left)}px`;
      this.root.style.top = `${Math.round(this.top)}px`;

      const vh = this.win.innerHeight || 800;
      const ch = this.root.offsetHeight || 160;
      const off = this.top + ch < 40 || this.top > vh - 20;
      this.root.classList.toggle("ptz-offscreen", off);
    }

    applyAppearance(cfg) {
      const pal = Z_THEMES[cfg.theme] || Z_THEMES.light;
      this.root.classList.toggle("ptz-dark", pal.dark);
      this.root.style.background = pal.bg;
      this.root.style.color = pal.text;
      this.root.style.borderColor = pal.border;
      this.root.style.opacity = String(cfg.opacity);
      this.root.style.width = `${this._preferredWidth()}px`;
      this.sourcePane.style.background = pal.sideBg;
      this.bodyEl.style.fontFamily = buildFontStack(cfg);
      this.bodyEl.style.fontSize = `${cfg.fontSize}px`;
      this.bodyEl.style.letterSpacing = `${cfg.letterSpacing}px`;
      if (this.currentText) {
        this._renderParagraphs(this.currentText, false);
      }
    }

    setStitchArmed(armed) {
      this.stitchArmed = Boolean(armed);
      this.root.classList.toggle("ptz-stitch-armed", this.stitchArmed);
      this.btnStitch.classList.toggle("ptz-active", this.stitchArmed);
      this.btnStitch.textContent = this.stitchArmed ? t("续接中…", "Armed…") : t("+ 续接", "+ Stitch");
    }

    stitchAppend(nextFragment) {
      this.stitchHistory.push(this.sourceText);
      this.sourceText = stitchSegments(this.sourceText, nextFragment);
      this.sourceInput.value = this.sourceText;
      this._updateCitationChip();
      this.cache.clear();
      this._renderTabs();
      this.root.style.width = `${this._preferredWidth()}px`;
      this.root.classList.remove("ptz-offscreen");
      // Keep card inside visible viewport after flipping page
      const vh = this.win.innerHeight || 800;
      if (this.top < 44 || this.top > vh - 160) {
        this.top = 72;
        this.root.style.top = `${this.top}px`;
      }
      this.showToast(t("✓ 已拼接续接段，重新翻译中…", "✓ Stitched next passage, re-translating…"));
      this.translate();
    }

    undoStitch() {
      if (!this.stitchHistory.length) return;
      this.sourceText = this.stitchHistory.pop();
      this.sourceInput.value = this.sourceText;
      this._updateCitationChip();
      this.cache.clear();
      this._renderTabs();
      this.showToast(t("已撤回上次续接", "Undid last stitch"));
      this.translate();
    }

    toggleSplit() {
      this.splitOpen = !this.splitOpen;
      this.root.classList.toggle("ptz-split", this.splitOpen);
      this.btnSplit.classList.toggle("ptz-active", this.splitOpen);
      const w = this._preferredWidth();
      this.root.style.width = `${w}px`;
      const vw = this.win.innerWidth || 1200;
      if (this.left + w > vw - 12) {
        this.left = Math.max(10, vw - w - 12);
        this.root.style.left = `${Math.round(this.left)}px`;
      }
    }

    showToast(msg, ms = 1600) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add("ptz-show");
      if (this._toastTimer) this.win.clearTimeout(this._toastTimer);
      this._toastTimer = this.win.setTimeout(() => {
        this.toastEl.classList.remove("ptz-show");
      }, ms);
    }

    _copyTranslation() {
      const txt = (this.currentText || "").trim();
      if (!txt) return;
      if (copyStringToClipboard(this.win, txt)) {
        this.showToast(t("✓ 已复制译文", "✓ Copied translation"));
      }
    }

    async saveToZoteroAnnotation() {
      const translation = (this.currentText || "").trim();
      if (!translation) {
        this.showToast(t("请等待翻译完成后再存为批注", "Wait for translation before saving"));
        return;
      }
      if (!this.reader || !this.annotationSeed) {
        this.showToast(t("当前卡片未关联 PDF 选区位置", "No PDF selection position linked"));
        return;
      }
      try {
        const attachment =
          this.reader._item ||
          (this.reader.itemID && Zotero.Items && (await Zotero.Items.getAsync(this.reader.itemID)));
        if (!attachment || !attachment.libraryID) {
          this.showToast(t("无法定位当前 PDF 附件条目", "Cannot locate attachment item"));
          return;
        }
        const isUpdate = Boolean(this.savedAnnotationKey);
        const key =
          this.savedAnnotationKey ||
          (Zotero.DataObjectUtilities && Zotero.DataObjectUtilities.generateKey
            ? Zotero.DataObjectUtilities.generateKey()
            : Math.random().toString(36).slice(2, 10).toUpperCase());

        const seed = this.annotationSeed;
        const json = {
          key,
          type: seed.type || "highlight",
          authorName: seed.authorName || "",
          text: this.sourceText,
          comment: translation,
          color: seed.color || "#2ea8e5",
          pageLabel: seed.pageLabel || "",
          sortIndex: seed.sortIndex || "",
          position: seed.position || {},
          isExternal: Boolean(seed.isExternal),
          tags: Array.isArray(seed.tags) ? seed.tags : [],
        };

        await Zotero.Annotations.saveFromJSON(attachment, json);
        this.savedAnnotationKey = key;
        this.btnSaveNote.classList.add("ptz-active");
        this.btnSaveNote.textContent = t("已存批注", "Saved");
        this.showToast(
          isUpdate
            ? t("✓ 已更新 Zotero 批注译文", "✓ Updated Zotero annotation")
            : t("✓ 已存为 Zotero 高亮批注", "✓ Saved to Zotero annotation")
        );
      } catch (err) {
        if (Zotero.logError) Zotero.logError(err);
        this.showToast(t("保存批注失败（详见 Zotero 错误控制台）", "Failed to save annotation"));
      }
    }

    _renderParagraphs(text, muted = false) {
      const cfg = getSettings();
      const effCfg = { ...cfg, citationMode: this.citationMode || cfg.citationMode };
      this.bodyEl.classList.toggle("ptz-muted", muted);
      if (!muted && effCfg.renderMarkdown) {
        renderRichMarkdown(this.overlay.doc, this.bodyEl, text, effCfg);
        return;
      }
      while (this.bodyEl.firstChild) this.bodyEl.removeChild(this.bodyEl.firstChild);
      const paras = String(text || "")
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (!paras.length) {
        this.bodyEl.appendChild(this.overlay.el("p", "", ""));
        return;
      }
      paras.forEach((p, idx) => {
        const node = this.overlay.el("p");
        node.style.lineHeight = String(effCfg.lineHeight);
        node.style.marginBottom = idx === paras.length - 1 ? "0px" : `${effCfg.paragraphSpacing}px`;
        if (muted) {
          node.textContent = p;
        } else {
          appendProseWithCitations(this.overlay.doc, node, p, effCfg);
        }
        this.bodyEl.appendChild(node);
      });
    }

    _renderTabs() {
      while (this.tabsBar.firstChild) this.tabsBar.removeChild(this.tabsBar.firstChild);
      if (this.cache.size <= 1) {
        this.tabsBar.classList.remove("ptz-visible");
        return;
      }
      this.tabsBar.classList.add("ptz-visible");
      for (const [modelName, entry] of this.cache.entries()) {
        const tab = this.overlay.el("button", "ptz-tab", modelName);
        tab.title = modelName;
        if (modelName === this.activeModel) tab.classList.add("ptz-active");
        tab.addEventListener("click", (e) => {
          e.stopPropagation();
          this.activeModel = modelName;
          this.chipModel.textContent = `${modelName} ▾`;
          this.currentText = entry.text;
          this._renderParagraphs(entry.text, false);
          this.statusEl.textContent = entry.status || modelName;
          this._renderTabs();
        });
        this.tabsBar.appendChild(tab);
      }
    }

    async translate(forceModel, forceStyle) {
      if (this.abortCtrl) {
        try {
          this.abortCtrl.abort();
        } catch (_) {}
      }
      const cfg = getSettings();
      const model = forceModel || this.activeModel || cfg.model;
      const style = forceStyle || this.activeStyle || cfg.style;
      this.activeModel = model;
      this.activeStyle = style;
      this.chipModel.textContent = `${model} ▾`;
      this.chipStyle.textContent = `${this._styleLabel(style)} ▾`;

      this.abortCtrl = new this.win.AbortController();
      this.root.classList.add("ptz-loading");
      this.currentText = "";
      this._renderParagraphs(t("正在翻译…", "Translating…"), true);

      const family = inferModelFamily(model);
      const isDedicatedWithStyle = (family === "hymt" || family === "translategemma") && style !== "default";
      this.statusEl.textContent = isDedicatedWithStyle
        ? t(`${model} (专用直译模型)`, `${model} (dedicated MT)`)
        : `${model} · ${cfg.cpuOnly ? "CPU" : "GPU"}…`;

      try {
        let rawAcc = "";
        const sourceForModel = this._effectiveSourceText();
        this._translatedWithoutCitations = this.citationMode === "hide" && sourceForModel !== this.sourceText;
        const metrics = await streamLocalTranslate({
          text: sourceForModel,
          model,
          style,
          targetLang: cfg.targetLang,
          cpuOnly: cfg.cpuOnly,
          ollamaUrl: cfg.ollamaUrl,
          keepAlive: cfg.keepAlive,
          signal: this.abortCtrl.signal,
          onChunk: (chunk) => {
            rawAcc += chunk;
            this.currentText = rawAcc;
            this._renderParagraphs(rawAcc, false);
          },
        });
        const effectiveRaw = metrics.abortedRepetition && metrics.cleanText ? metrics.cleanText : rawAcc;
        const finalOut = cleanModelOutput(effectiveRaw, !cfg.renderMarkdown && cfg.panguSpacing);
        this.currentText = finalOut;
        this._renderParagraphs(finalOut || t("（未返回译文）", "(Empty response)"), !finalOut);
        const sec = (metrics.total / 1000).toFixed(2);
        const tps =
          metrics.tokens > 0 && metrics.total > 0
            ? ` · ${Math.round(metrics.tokens / Math.max(0.05, (metrics.total - metrics.ttft) / 1000))} tok/s`
            : "";
        let status = `${sec}s${tps}`;
        if (metrics.abortedRepetition) status += t(" · ⚠ 已拦截复读", " · ⚠ Loop stopped");
        if (isDedicatedWithStyle) status += t(" · 专用直译模型忽略风格", " · MT ignores style");
        this.statusEl.textContent = status;
        if (finalOut) {
          this.cache.set(model, { text: finalOut, status });
          this._renderTabs();
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        this._renderParagraphs(
          t(
            `无法连接本地翻译服务 (${cfg.ollamaUrl})\n请确认 Ollama 或 SciLocalTranslate 已启动。\n\n详情: ${err.message || err}`,
            `Cannot reach local translator (${cfg.ollamaUrl})\nEnsure Ollama or SciLocalTranslate is running.\n\nDetails: ${err.message || err}`
          ),
          true
        );
        this.statusEl.textContent = t("连接失败", "Connection failed");
      } finally {
        this.root.classList.remove("ptz-loading");
      }
    }

    _bindInteractions() {
      // Bring to front + middle-click close
      const onMiddle = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          e.stopPropagation();
          this.overlay.closeCard(this);
        }
      };
      this.root.addEventListener("mousedown", (e) => {
        this.overlay.bringToFront(this);
        onMiddle(e);
      });
      this.root.addEventListener("auxclick", onMiddle);
      this.root.addEventListener("dragstart", (e) => e.preventDefault());

      // Smooth drag using Pointer Events + setPointerCapture (same pattern as Zotero's own UtilityPopup)
      // plus full-viewport drag shield & window fallbacks so PDF iframe never steals events.
      let dragging = false;
      let moved = false;
      let activePointerId = null;
      let startX = 0;
      let startY = 0;
      let origL = 0;
      let origT = 0;
      let lastDragEndTs = 0;

      const applyPos = (clientX, clientY) => {
        const dx = clientX - startX;
        const dy = clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        if (!moved) {
          moved = true;
          this.root.classList.add("ptz-is-dragging");
          if (this.followScroll) this.setFollowScroll(false);
        }
        const vw = this.win.innerWidth || 1200;
        const vh = this.win.innerHeight || 800;
        const cw = this.root.offsetWidth || 360;
        this.left = Math.max(-cw + 80, Math.min(vw - 80, origL + dx));
        this.top = Math.max(4, Math.min(vh - 44, origT + dy));
        this.root.style.inset = "auto";
        this.root.style.right = "auto";
        this.root.style.bottom = "auto";
        this.root.style.transform = "none";
        this.root.style.left = `${Math.round(this.left)}px`;
        this.root.style.top = `${Math.round(this.top)}px`;
      };

      const onPointerMove = (e) => {
        if (!dragging) return;
        if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) return;
        if (typeof e.buttons === "number" && (e.buttons & 1) === 0) {
          finishDrag();
          return;
        }
        applyPos(e.clientX, e.clientY);
      };

      const finishDrag = () => {
        if (!dragging) return;
        const wasMoved = moved;
        dragging = false;
        moved = false;
        if (activePointerId !== null) {
          try {
            if (typeof this.root.hasPointerCapture === "function" && this.root.hasPointerCapture(activePointerId)) {
              this.root.releasePointerCapture(activePointerId);
            }
          } catch (_) {}
          activePointerId = null;
        }
        this.root.classList.remove("ptz-is-dragging");
        if (this.overlay && this.overlay.host) {
          this.overlay.host.classList.remove("ptz-dragging");
        }
        try {
          this.win.removeEventListener("pointermove", onPointerMove, true);
          this.win.removeEventListener("pointerup", finishDrag, true);
          this.win.removeEventListener("pointercancel", finishDrag, true);
          this.win.removeEventListener("mousemove", onPointerMove, true);
          this.win.removeEventListener("mouseup", finishDrag, true);
          this.win.removeEventListener("blur", finishDrag, true);
        } catch (_) {}
        if (wasMoved) lastDragEndTs = Date.now();
      };

      this._cleanupDrag = finishDrag;

      this.root.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        // Card only drags when unpinned (grey tack); when pinned (blue tack), it stays locked so
        // scrolling long formulas or interacting inside the card never accidentally moves the window!
        if (this.isPinned) return;
        const target = e.target;
        const tag = ((target && target.tagName) || "").toLowerCase();
        if (tag === "button" || tag === "textarea" || tag === "input" || tag === "select" || tag === "a") return;
        if (target && typeof target.closest === "function" && target.closest("button, textarea, input, select, a")) {
          return;
        }
        // Let the user grab the horizontal scrollbar of wide math/code blocks without triggering card drag
        const scrollBox =
          target && typeof target.closest === "function"
            ? target.closest(".ptz-math-expr, .ptz-math-block, .ptz-code-block")
            : null;
        if (scrollBox && scrollBox.scrollWidth > scrollBox.clientWidth) {
          const sbr = scrollBox.getBoundingClientRect();
          if (e.clientY >= sbr.bottom - 14) return;
        }
        // Let the user grab the vertical scrollbar of .ptz-body without triggering card drag
        if (target === this.bodyEl && this.bodyEl.scrollHeight > this.bodyEl.clientHeight) {
          const br = this.bodyEl.getBoundingClientRect();
          if (e.clientX >= br.right - 14) return;
        }

        e.preventDefault();
        this.overlay.bringToFront(this);

        const rect = this.root.getBoundingClientRect();
        dragging = true;
        moved = false;
        activePointerId = e.pointerId !== undefined ? e.pointerId : null;
        startX = e.clientX;
        startY = e.clientY;
        origL = Number.isFinite(rect.left) ? rect.left : this.left;
        origT = Number.isFinite(rect.top) ? rect.top : this.top;
        this.left = origL;
        this.top = origT;

        if (this.overlay && this.overlay.host) {
          this.overlay.host.classList.add("ptz-dragging");
        }
        if (activePointerId !== null && typeof this.root.setPointerCapture === "function") {
          try {
            this.root.setPointerCapture(activePointerId);
          } catch (_) {}
        }
        this.win.addEventListener("pointermove", onPointerMove, true);
        this.win.addEventListener("pointerup", finishDrag, true);
        this.win.addEventListener("pointercancel", finishDrag, true);
        this.win.addEventListener("mousemove", onPointerMove, true);
        this.win.addEventListener("mouseup", finishDrag, true);
        this.win.addEventListener("blur", finishDrag, true);
      });

      this.root.addEventListener("pointermove", onPointerMove);
      this.root.addEventListener("pointerup", finishDrag);
      this.root.addEventListener("pointercancel", finishDrag);

      // Double-click translation body -> copy (bound on root so pointer capture never swallows it)
      this.root.addEventListener("dblclick", (e) => {
        if (Date.now() - lastDragEndTs < 260) return;
        const target = e.target;
        if (
          target &&
          typeof target.closest === "function" &&
          target.closest("button, textarea, input, select, a, .ptz-top-pill, .ptz-footer, .ptz-tabs, .ptz-source-pane")
        ) {
          return;
        }
        e.stopPropagation();
        this._copyTranslation();
      });

      // Ctrl+Wheel font zoom, Alt+Wheel opacity
      this.root.addEventListener(
        "wheel",
        (e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            e.stopPropagation();
            const cur = getSettings().fontSize;
            const next = Math.max(11, Math.min(24, cur + (e.deltaY < 0 ? 1 : -1)));
            setPref("fontSize", next);
            this.overlay.manager.syncAllAppearance();
            this.showToast(`${next}px`, 800);
          } else if (e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            const cur = getSettings().opacity;
            const next = Math.max(0.45, Math.min(1.0, Math.round((cur + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100));
            setPref("opacity", next);
            this.overlay.manager.syncAllAppearance();
            this.showToast(`${Math.round(next * 100)}%`, 800);
          }
        },
        { passive: false }
      );

      // Right-click context menu
      this.root.addEventListener("contextmenu", (e) => {
        if (((e.target && e.target.tagName) || "").toLowerCase() === "textarea") return;
        e.preventDefault();
        e.stopPropagation();
        this._openContextMenu(e.clientX, e.clientY);
      });
    }

    _openModelMenu(x, y) {
      const models = this.overlay.manager.getModels(this.activeModel);
      this.overlay.openMenu(x, y, [
        { header: t("选择本地模型（保留对比标签）", "Local Models (Compare Tabs)") },
        ...models.map((m) => ({
          label: m,
          checked: m === this.activeModel,
          onClick: () => {
            setPref("model", m);
            if (this.cache.has(m)) {
              const hit = this.cache.get(m);
              this.activeModel = m;
              this.chipModel.textContent = `${m} ▾`;
              this.currentText = hit.text;
              this._renderParagraphs(hit.text, false);
              this.statusEl.textContent = hit.status;
              this._renderTabs();
            } else {
              this.translate(m, this.activeStyle);
            }
          },
        })),
        { separator: true },
        {
          label: t("刷新模型列表", "Refresh Model List"),
          onClick: () => {
            this.overlay.manager.refreshModels();
            this.showToast(t("已刷新模型列表", "Model list refreshed"));
          },
        },
      ]);
    }

    _openStyleMenu(x, y) {
      this.overlay.openMenu(x, y, [
        { header: t("翻译场景风格", "Translation Scenario") },
        ...Object.keys(STYLE_META).map((key) => ({
          label: this._styleLabel(key),
          checked: key === this.activeStyle,
          onClick: () => {
            setPref("style", key);
            this.activeStyle = key;
            this.cache.delete(this.activeModel);
            this.translate(this.activeModel, key);
          },
        })),
      ]);
    }

    _openCitationMenu(x, y) {
      const found = findCitations(this.sourceText);
      const preview = found.slice(0, 4).map((h) => h.raw).join("  ");
      this.overlay.openMenu(x, y, [
        {
          header: preview
            ? t(`检测到 ${found.length} 处引用：${preview}`, `Detected ${found.length} refs: ${preview}`)
            : t("参考文献引用处理", "Citation Handling"),
        },
        ...Object.keys(CITATION_MODES).map((k) => ({
          label: isZhLocale() ? CITATION_MODES[k].descZh : CITATION_MODES[k].descEn,
          checked: k === this.citationMode,
          onClick: () => this.setCitationMode(k, true),
        })),
      ]);
    }

    _openContextMenu(x, y) {
      const cfg = getSettings();
      const latexList = extractLatexFormulas(this.currentText);
      const items = [
        { label: t("复制译文", "Copy Translation"), onClick: () => this._copyTranslation() },
        ...(latexList.length
          ? [
              {
                label: t("复制 LaTeX 公式源码", "Copy LaTeX Formula Source"),
                onClick: () => {
                  if (copyStringToClipboard(this.win, latexList.join("\n"))) {
                    this.showToast(t("✓ 已复制 LaTeX 源码", "✓ Copied LaTeX source"));
                  }
                },
              },
            ]
          : []),
        {
          label: t("复制原文", "Copy Source"),
          onClick: () => {
            if (copyStringToClipboard(this.win, this.sourceText)) {
              this.showToast(t("✓ 已复制原文", "✓ Copied source"));
            }
          },
        },
        ...(this.reader && this.annotationSeed
          ? [
              {
                label: this.savedAnnotationKey
                  ? t("更新 Zotero 批注译文", "Update Zotero Annotation")
                  : t("存为 Zotero 文献批注", "Save to Zotero Annotation"),
                onClick: () => this.saveToZoteroAnnotation(),
              },
            ]
          : []),
        {
          label: t("↗ 弹出为桌面独立窗（可放 Zotero 窗外）", "↗ Pop Out to Desktop Card"),
          onClick: async () => {
            const ok = await sendToDesktopPopup(this.sourceText, this.activeModel, this.activeStyle);
            if (ok) this.overlay.closeCard(this);
            else this.showToast(t("请先启动桌面端 SciLocalTranslate (start.vbs)", "Start SciLocalTranslate Desktop first"));
          },
        },
        {
          label: this.stitchArmed
            ? t("取消跨页续接", "Cancel Stitch Mode")
            : t("+ 续接下一段选区（跨页/跨栏）", "+ Stitch Next Selection"),
          checked: this.stitchArmed,
          onClick: () => this.overlay.setArmedStitchCard(this.stitchArmed ? null : this),
        },
      ];
      if (this.stitchHistory.length > 0) {
        items.push({ label: t("撤回上次续接", "Undo Last Stitch"), onClick: () => this.undoStitch() });
      }
      items.push({
        label: this.isPinned
          ? t("解锁自由拖动（灰图钉）", "Unpin for Free Drag (Grey Pin)")
          : t("固定位置并跟随段落（蓝图钉）", "Pin & Lock Position (Blue Pin)"),
        checked: this.isPinned,
        onClick: () => this.setPinned(!this.isPinned),
      });
      items.push({
        label: t("水平分栏对照原文", "Side-by-Side Compare"),
        checked: this.splitOpen,
        onClick: () => this.toggleSplit(),
      });
      items.push({ separator: true });
      items.push({ header: t("参考文献引用处理", "Citation Handling") });
      for (const k of Object.keys(CITATION_MODES)) {
        items.push({
          label: isZhLocale() ? CITATION_MODES[k].descZh : CITATION_MODES[k].descEn,
          checked: k === this.citationMode,
          onClick: () => this.setCitationMode(k, true),
        });
      }
      items.push({
        label: t("渲染 Markdown 与数学公式", "Render Markdown & Math"),
        checked: cfg.renderMarkdown,
        onClick: () => {
          setPref("renderMarkdown", !cfg.renderMarkdown);
          this.overlay.manager.syncAllAppearance();
        },
      });
      items.push({ separator: true });
      items.push({ header: t("目标语言", "Target Language") });
      for (const code of ["auto", "zh", "en", "ja", "ko"]) {
        const meta = LANG_META[code];
        items.push({
          label: isZhLocale() ? meta.zh : meta.en,
          checked: cfg.targetLang === code,
          onClick: () => {
            setPref("targetLang", code);
            this.cache.clear();
            this._renderTabs();
            this.translate();
          },
        });
      }
      items.push({ separator: true });
      items.push({
        label: t("纯 CPU 模式（不占显存）", "CPU-Only Mode (Zero VRAM)"),
        checked: cfg.cpuOnly,
        onClick: () => {
          setPref("cpuOnly", !cfg.cpuOnly);
          this.showToast(!cfg.cpuOnly ? t("已开启纯 CPU 模式", "CPU-Only enabled") : t("已恢复 GPU 加速", "GPU enabled"));
        },
      });
      items.push({
        label: t("划词自动弹出翻译", "Auto-Translate on Select"),
        checked: cfg.autoPopup,
        onClick: () => {
          setPref("autoPopup", !cfg.autoPopup);
          this.showToast(!cfg.autoPopup ? t("已开启划词自动翻译", "Auto-translate ON") : t("已切回点击「译」触发", "Click button mode"));
        },
      });
      items.push({
        label:
          cfg.theme === "dark"
            ? t("切换浅色纸张主题", "Switch to Warm Paper Theme")
            : t("切换炭灰暗色主题", "Switch to Charcoal Dark Theme"),
        onClick: () => {
          setPref("theme", cfg.theme === "dark" ? "light" : "dark");
          this.overlay.manager.syncAllAppearance();
        },
      });
      items.push({
        label: t("🎨 外观与排版自定义（字体/行距/字距）…", "🎨 Appearance & Typography…"),
        onClick: () => this.overlay.openAppearanceDialog(),
      });
      items.push({
        label: t("配置本地服务地址…", "Configure Local Server URL…"),
        onClick: () => this.overlay.manager.promptServerUrl(),
      });
      items.push({ separator: true });
      items.push({ label: t("关闭当前卡片", "Close Card"), onClick: () => this.overlay.closeCard(this) });
      if (this.overlay.cards.length > 1) {
        items.push({ label: t("关闭全部卡片", "Close All Cards"), onClick: () => this.overlay.closeAllCards() });
      }
      this.overlay.openMenu(x, y, items);
    }

    destroy() {
      if (typeof this._cleanupDrag === "function") {
        try {
          this._cleanupDrag();
        } catch (_) {}
      }
      if (this.abortCtrl) {
        try {
          this.abortCtrl.abort();
        } catch (_) {}
      }
      if (this.scrollEl) {
        try {
          this.scrollEl.removeEventListener("scroll", this._onScroll);
        } catch (_) {}
      }
      if (this._toastTimer) this.win.clearTimeout(this._toastTimer);
      if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    }
  }

  class SciLocalTranslateManager {
    constructor() {
      this.pluginID = typeof pluginID !== "undefined" ? pluginID : "scilocaltranslate@yeyixuan.github.io";
      this.readers = new Map(); // readerDoc -> ReaderOverlay
      this.mainWindows = new Set();
      this.installedModels = [];
      this._selectionHandler = null;
      this._toolbarHandler = null;
    }

    getModels(activeModel) {
      const list = [...this.installedModels];
      if (activeModel && !list.includes(activeModel)) list.unshift(activeModel);
      if (!list.length) list.push(DEFAULTS.model, "qwen3.5:4b");
      return list;
    }

    async refreshModels() {
      const models = await fetchLocalModels(getSettings().ollamaUrl);
      if (models && models.length) this.installedModels = models;
    }

    getOrCreateReader(doc, reader) {
      const cleanWin = (reader && reader._iframeWindow) || safeUnwaive(doc && doc.defaultView);
      const cleanDoc = (cleanWin && cleanWin.document) || safeUnwaive(doc);
      if (!cleanDoc) return null;
      let ov = this.readers.get(cleanDoc);
      if (!ov) {
        ov = new ReaderOverlay(cleanDoc, this, cleanWin);
        this.readers.set(cleanDoc, ov);
      }
      return ov;
    }

    detachReader(doc) {
      const cleanDoc = safeUnwaive(doc);
      const ov = this.readers.get(cleanDoc);
      if (ov) {
        ov.destroy();
        this.readers.delete(cleanDoc);
      }
    }

    syncAllAppearance() {
      for (const ov of this.readers.values()) ov.syncAppearance();
    }

    promptServerUrl() {
      const win = Zotero.getMainWindow && Zotero.getMainWindow();
      const svc = typeof Services !== "undefined" ? Services : win && win.Services;
      if (!svc || !svc.prompt) return;
      const cur = getSettings().ollamaUrl;
      const input = { value: cur };
      const ok = svc.prompt.prompt(
        win,
        "SciLocalTranslate",
        t(
          "请输入本地 Ollama 地址（默认 http://127.0.0.1:11434）或 SciLocalTranslate 网关（http://127.0.0.1:17432/v1）：",
          "Enter local Ollama URL (default http://127.0.0.1:11434) or SciLocalTranslate Gateway (http://127.0.0.1:17432/v1):"
        ),
        input,
        null,
        {}
      );
      if (ok && input.value && input.value.trim()) {
        setPref("ollamaUrl", input.value.trim().replace(/\/+$/, ""));
        this.refreshModels();
      }
    }

    async translateSelectedItem(win) {
      try {
        const zp = (win && win.ZoteroPane) || (Zotero.getActiveZoteroPane && Zotero.getActiveZoteroPane());
        const items = zp ? zp.getSelectedItems() : [];
        if (!items || items.length === 0) return;
        const item = items[0];
        const title = item.getField ? item.getField("title") : "";
        const abs = item.getField ? item.getField("abstractNote") : "";
        const parts = [];
        if (title) parts.push(title.trim());
        if (abs) parts.push(abs.trim());
        if (!parts.length) return;
        const text = parts.join("\n\n");
        const cfg = getSettings();
        // Prefer native desktop floating popup when SciLocalTranslate Desktop is running
        const popped = await sendToDesktopPopup(text, cfg.model, cfg.style);
        if (popped) return;
        // Fallback: open inside any open reader overlay if available
        const firstOv = this.readers.values().next().value;
        if (firstOv) {
          firstOv.openCard(text, { left: 80, top: 80, scrollEl: null, followScroll: false });
        } else if (Zotero.alert) {
          Zotero.alert(
            win,
            "SciLocalTranslate",
            t("请先打开任意 PDF 标签页，或启动 SciLocalTranslate 桌面端后再翻译文献摘要。", "Open a PDF tab or launch SciLocalTranslate Desktop to translate abstracts.")
          );
        }
      } catch (err) {
        if (Zotero.logError) Zotero.logError(err);
      }
    }

    _cleanupLegacyMainWindowDom(win) {
      try {
        const d = win && win.document;
        if (!d) return;
        for (const id of [LEGACY_HOST_ID, LEGACY_STYLE_ID, LEGACY_POPUPSET_ID]) {
          const el = d.getElementById(id);
          if (el && el.parentNode) el.parentNode.removeChild(el);
        }
        for (const p of d.querySelectorAll("panel.ptz-panel")) {
          try {
            p.hidePopup();
          } catch (_) {}
          if (p.parentNode) p.parentNode.removeChild(p);
        }
      } catch (_) {}
    }

    onMainWindowLoad(win) {
      if (!win || this.mainWindows.has(win)) return;
      this.mainWindows.add(win);
      this._cleanupLegacyMainWindowDom(win);
      try {
        const doc = win.document;
        const itemMenu = doc.getElementById("zotero-itemmenu");
        if (itemMenu && !doc.getElementById(MENU_ITEM_ID)) {
          const mi = doc.createXULElement
            ? doc.createXULElement("menuitem")
            : doc.createElementNS(XUL_NS, "menuitem");
          mi.id = MENU_ITEM_ID;
          mi.setAttribute("label", t("SciLocalTranslate: 翻译标题与摘要", "SciLocalTranslate: Translate Title & Abstract"));
          mi.addEventListener("command", () => this.translateSelectedItem(win));
          itemMenu.appendChild(mi);
        }
      } catch (err) {
        if (Zotero.logError) Zotero.logError(err);
      }
    }

    onMainWindowUnload(win) {
      if (!win) return;
      this.mainWindows.delete(win);
      this._cleanupLegacyMainWindowDom(win);
      try {
        const mi = win.document && win.document.getElementById(MENU_ITEM_ID);
        if (mi && mi.parentNode) mi.parentNode.removeChild(mi);
      } catch (_) {}
    }

    async startup({ id }) {
      if (id) this.pluginID = id;
      this.refreshModels();

      this._selectionHandler = ({ reader, doc, params, append }) => {
        try {
          const rawText = (params && params.annotation && params.annotation.text) || (params && params.text) || "";
          const cleaned = cleanPdfText(rawText);
          if (!cleaned || !doc) return;

          const ov = this.getOrCreateReader(doc, reader);
          if (!ov) return;

          if (ov.armedStitchCard) {
            const target = ov.armedStitchCard;
            ov.setArmedStitchCard(null);
            target.stitchAppend(cleaned);
            ov.bringToFront(target);
            return;
          }

          const annotationSeed =
            params && params.annotation
              ? {
                  id: params.annotation.id || null,
                  key: params.annotation.key || params.annotation.id || null,
                  type: params.annotation.type || "highlight",
                  color: params.annotation.color || "#2ea8e5",
                  pageLabel: params.annotation.pageLabel || "",
                  sortIndex: params.annotation.sortIndex || "",
                  position: params.annotation.position || {},
                  authorName: params.annotation.authorName || "",
                  isExternal: Boolean(params.annotation.isExternal),
                  tags: Array.isArray(params.annotation.tags) ? params.annotation.tags : [],
                }
              : null;

          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = POPUP_BTN_CLASS;
          btn.textContent = t("译", "SLT");
          btn.title = t("SciLocalTranslate 本地翻译", "Translate with SciLocalTranslate");
          btn.style.cssText =
            "border:none;border-radius:6px;padding:3px 9px;margin:2px 4px;cursor:pointer;" +
            "background:#0f172a;color:#fafaf8;font-size:12px;font-weight:600;line-height:1.4;" +
            "font-family:'HarmonyOS Sans SC','Microsoft YaHei UI',sans-serif;";
          btn.addEventListener("mouseenter", () => {
            btn.style.background = "#1e293b";
          });
          btn.addEventListener("mouseleave", () => {
            btn.style.background = "#0f172a";
          });
          btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
          btn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const placement = ov.computeSmartPlacement(btn, cleaned.length);
            placement.reader = reader;
            placement.annotationSeed = annotationSeed;
            ov.openCard(cleaned, placement);
          });
          if (typeof append === "function") append(btn);

          if (getSettings().autoPopup) {
            const now = Date.now();
            if (ov._lastAutoText === cleaned && now - (ov._lastAutoTs || 0) < 500) return;
            ov._lastAutoText = cleaned;
            ov._lastAutoTs = now;
            ov.win.setTimeout(() => {
              const placement = ov.computeSmartPlacement(btn, cleaned.length);
              placement.reader = reader;
              placement.annotationSeed = annotationSeed;
              ov.openCard(cleaned, placement);
            }, 40);
          }
        } catch (err) {
          if (Zotero.logError) Zotero.logError(err);
        }
      };

      this._toolbarHandler = ({ reader, doc, append }) => {
        try {
          if (!doc || typeof append !== "function") return;
          const ov = this.getOrCreateReader(doc, reader);
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = `toolbar-button ${TOOLBAR_BTN_CLASS}`;
          btn.textContent = t("译", "SLT");
          btn.title = t("SciLocalTranslate 本地翻译设置", "SciLocalTranslate Settings");
          btn.style.cssText =
            "border:none;border-radius:5px;padding:2px 8px;margin:0 4px;cursor:pointer;" +
            "background:#0f172a;color:#fafaf8;font-size:12px;font-weight:600;line-height:1.45;" +
            "font-family:'HarmonyOS Sans SC','Microsoft YaHei UI',sans-serif;";
          btn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (ov) ov.openToolbarMenu(ev.clientX, ev.clientY + 12);
          });
          append(btn);
        } catch (err) {
          if (Zotero.logError) Zotero.logError(err);
        }
      };

      if (Zotero.Reader && typeof Zotero.Reader.registerEventListener === "function") {
        Zotero.Reader.registerEventListener("renderTextSelectionPopup", this._selectionHandler, this.pluginID);
        Zotero.Reader.registerEventListener("renderToolbar", this._toolbarHandler, this.pluginID);
      }

      const wins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
      for (const win of wins) this.onMainWindowLoad(win);
    }

    shutdown() {
      if (Zotero.Reader && typeof Zotero.Reader.unregisterEventListener === "function") {
        try {
          if (this._selectionHandler) {
            Zotero.Reader.unregisterEventListener("renderTextSelectionPopup", this._selectionHandler);
          }
          if (this._toolbarHandler) {
            Zotero.Reader.unregisterEventListener("renderToolbar", this._toolbarHandler);
          }
        } catch (_) {}
      }
      for (const [doc, ov] of this.readers.entries()) {
        try {
          ov.destroy();
        } catch (_) {}
        this.readers.delete(doc);
      }
      for (const win of [...this.mainWindows]) {
        this.onMainWindowUnload(win);
      }
    }
  }

  Zotero.SciLocalTranslate = new SciLocalTranslateManager();
})();
