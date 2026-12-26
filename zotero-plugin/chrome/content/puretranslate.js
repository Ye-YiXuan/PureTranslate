/* PureTranslate for Zotero — PureRef-style local offline translator
 * Compatible with Zotero 7 - 10 (Gecko 115+)
 * Features:
 *  - Borderless PureRef floating cards (Warm Paper & Charcoal Dark, CLREQ typography)
 *  - Cross-page & cross-column PDF selection stitching (+ 续接) with soft-hyphen repair & undo
 *  - Horizontal side-by-side source/translation split drawer (zero vertical squishing)
 *  - Raw Ollama model switcher + same-card multi-model comparison tabs (never silently auto-switches)
 *  - Item right-click menu: Translate Title & Abstract
 *  - Connects directly to local Ollama (127.0.0.1:11434) or PureTranslate Gateway (127.0.0.1:17432)
 */
(function () {
  "use strict";

  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
  const PREF_PREFIX = "extensions.puretranslate.";
  const HOST_ID = "puretranslate-zotero-host";
  const STYLE_ID = "puretranslate-zotero-style";
  const MENU_ITEM_ID = "puretranslate-zotero-itemmenu-translate";
  const POPUP_BTN_CLASS = "puretranslate-zotero-popup-btn";

  const DEFAULTS = {
    ollamaUrl: "http://127.0.0.1:11434",
    model: "hy-mt1.5:1.8b",
    style: "academic",
    targetLang: "auto",
    theme: "light",
    cpuOnly: false,
    fontSize: 14,
    opacity: 0.98,
    autoPopup: false,
    keepAlive: "10m",
  };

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
      model: String(getPref("model") || DEFAULTS.model),
      style: String(getPref("style") || DEFAULTS.style),
      targetLang: String(getPref("targetLang") || DEFAULTS.targetLang),
      theme: String(getPref("theme") || DEFAULTS.theme),
      cpuOnly: Boolean(getPref("cpuOnly")),
      fontSize: Math.max(11, Math.min(24, Number(getPref("fontSize")) || DEFAULTS.fontSize)),
      opacity: Math.max(0.45, Math.min(1.0, Number(getPref("opacity")) || DEFAULTS.opacity)),
      autoPopup: Boolean(getPref("autoPopup")),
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

  function cleanModelOutput(text) {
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
    return panguSpacing(s);
  }

  function cleanPdfText(raw) {
    if (!raw) return "";
    let s = String(raw).replace(/\r\n?/g, "\n").trim();
    // Repair PDF line-end soft hyphens: "trans-\nformer" -> "transformer"
    s = s.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");
    // Preserve intentional double newlines as paragraph markers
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
        // Keep explicit list/bullet lines on their own line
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
      "严格要求：只输出最终译文，保留专有名词/公式/变量/代码标识符/数字格式，不要任何解释、前言或引号。" +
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

  function buildStylesheet() {
    return `
      #${HOST_ID} {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483640;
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
        max-width: 92vw;
        max-height: 78vh;
        border-radius: 10px;
        background: #fafaf8;
        color: #181a1e;
        border: 1px solid rgba(15, 23, 42, 0.11);
        box-shadow: 0 14px 36px rgba(15, 23, 42, 0.16), 0 2px 8px rgba(15, 23, 42, 0.06);
        box-sizing: border-box;
        user-select: none;
        transition: box-shadow 0.15s ease, border-color 0.15s ease;
      }
      .ptz-card.ptz-dark {
        background: #202124;
        color: #eaedf2;
        border-color: rgba(255, 255, 255, 0.11);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.25);
      }
      .ptz-card.ptz-stitch-armed {
        border-color: #0284c7;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.25), 0 14px 36px rgba(15, 23, 42, 0.18);
      }
      .ptz-card.ptz-dark.ptz-stitch-armed {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.28), 0 16px 40px rgba(0, 0, 0, 0.45);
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
        background: rgba(2, 132, 199, 0.09);
        border-bottom: 1px solid rgba(2, 132, 199, 0.14);
        border-radius: 10px 10px 0 0;
      }
      .ptz-card.ptz-dark .ptz-stitch-banner {
        color: #7dd3fc;
        background: rgba(56, 189, 248, 0.14);
        border-bottom-color: rgba(56, 189, 248, 0.2);
      }
      .ptz-card.ptz-stitch-armed .ptz-stitch-banner {
        display: flex;
      }
      .ptz-tabs {
        display: none;
        flex-wrap: wrap;
        gap: 4px;
        padding: 8px 14px 0 14px;
      }
      .ptz-tabs.ptz-visible {
        display: flex;
      }
      .ptz-tab {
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
        min-width: 240px;
        max-width: 420px;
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
        max-height: 54vh;
        resize: none;
        border: 1px solid rgba(15, 23, 42, 0.1);
        border-radius: 6px;
        padding: 8px 10px;
        background: rgba(255, 255, 255, 0.72);
        color: inherit;
        font-family: inherit;
        font-size: 12.5px;
        line-height: 1.62;
        outline: none;
        user-select: text;
        box-sizing: border-box;
      }
      .ptz-card.ptz-dark .ptz-source-input {
        border-color: rgba(255, 255, 255, 0.1);
        background: rgba(0, 0, 0, 0.22);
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
      .ptz-retrans-btn:hover {
        filter: brightness(0.95);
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
        padding: 16px 18px 14px 18px;
        letter-spacing: 0.2px;
        word-break: break-word;
        cursor: grab;
      }
      .ptz-body:active {
        cursor: grabbing;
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
      .ptz-top-pill {
        position: absolute;
        top: 6px;
        right: 8px;
        display: flex;
        align-items: center;
        gap: 3px;
        padding: 2px 5px;
        border-radius: 7px;
        background: rgba(250, 250, 248, 0.92);
        border: 1px solid rgba(15, 23, 42, 0.08);
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.14s ease;
        z-index: 3;
      }
      .ptz-card.ptz-dark .ptz-top-pill {
        background: rgba(32, 33, 36, 0.92);
        border-color: rgba(255, 255, 255, 0.1);
      }
      .ptz-card:hover .ptz-top-pill,
      .ptz-card.ptz-stitch-armed .ptz-top-pill {
        opacity: 1;
        pointer-events: auto;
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
        background: rgba(15, 23, 42, 0.07);
        color: #111827;
      }
      .ptz-card.ptz-dark .ptz-pill-btn:hover {
        background: rgba(255, 255, 255, 0.1);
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
        opacity: 0.32;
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
        border: 1px solid rgba(15, 23, 42, 0.1);
        background: rgba(15, 23, 42, 0.035);
        color: #4b5563;
        font-family: inherit;
        font-size: 10.5px;
        padding: 1px 7px;
        border-radius: 5px;
        cursor: pointer;
        line-height: 1.5;
      }
      .ptz-card.ptz-dark .ptz-chip {
        border-color: rgba(255, 255, 255, 0.11);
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
        max-width: 220px;
      }
      .ptz-toast {
        position: absolute;
        left: 50%;
        bottom: 12px;
        transform: translateX(-50%);
        background: rgba(17, 24, 39, 0.88);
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
      .ptz-menu {
        position: fixed;
        pointer-events: auto;
        min-width: 210px;
        max-height: 70vh;
        overflow-y: auto;
        padding: 5px;
        border-radius: 9px;
        background: #ffffff;
        color: #1f2937;
        border: 1px solid rgba(15, 23, 42, 0.12);
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18);
        z-index: 2147483645;
        font-size: 12px;
      }
      .ptz-menu.ptz-dark {
        background: #282a2e;
        color: #e5e7eb;
        border-color: rgba(255, 255, 255, 0.12);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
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
        background: rgba(2, 132, 199, 0.11);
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
    `;
  }

  class WindowController {
    constructor(win, manager) {
      this.win = win;
      this.doc = win.document;
      this.manager = manager;
      this.cards = [];
      this.armedStitchCard = null;
      this.activeMenu = null;
      this.zCounter = 10;
      this.host = null;
      this.styleEl = null;
      this.menuItemEl = null;
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onGlobalMouseDown = this._onGlobalMouseDown.bind(this);
      this.mount();
    }

    el(tag, className, text) {
      const node = this.doc.createElementNS(XHTML_NS, tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = text;
      return node;
    }

    mount() {
      const root = this.doc.documentElement;
      if (!root) return;

      this.styleEl = this.doc.getElementById(STYLE_ID);
      if (!this.styleEl) {
        this.styleEl = this.el("style");
        this.styleEl.id = STYLE_ID;
        this.styleEl.textContent = buildStylesheet();
        root.appendChild(this.styleEl);
      }

      this.host = this.doc.getElementById(HOST_ID);
      if (!this.host) {
        this.host = this.el("div");
        this.host.id = HOST_ID;
        root.appendChild(this.host);
      }

      this._attachItemContextMenu();
      this.win.addEventListener("keydown", this._onKeyDown, true);
      this.win.addEventListener("mousedown", this._onGlobalMouseDown, true);
    }

    _attachItemContextMenu() {
      const itemMenu = this.doc.getElementById("zotero-itemmenu");
      if (!itemMenu || this.doc.getElementById(MENU_ITEM_ID)) return;
      const mi = this.doc.createElementNS(XUL_NS, "menuitem");
      mi.id = MENU_ITEM_ID;
      mi.setAttribute("label", t("PureTranslate: 翻译标题与摘要", "PureTranslate: Translate Title & Abstract"));
      mi.addEventListener("command", () => this.translateSelectedItem());
      itemMenu.appendChild(mi);
      this.menuItemEl = mi;
    }

    destroy() {
      this.closeAllCards();
      this.closeMenu();
      this.win.removeEventListener("keydown", this._onKeyDown, true);
      this.win.removeEventListener("mousedown", this._onGlobalMouseDown, true);
      if (this.menuItemEl && this.menuItemEl.parentNode) {
        this.menuItemEl.parentNode.removeChild(this.menuItemEl);
      }
      if (this.host && this.host.parentNode) {
        this.host.parentNode.removeChild(this.host);
      }
      if (this.styleEl && this.styleEl.parentNode) {
        this.styleEl.parentNode.removeChild(this.styleEl);
      }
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

    _onGlobalMouseDown(ev) {
      if (this.activeMenu && !this.activeMenu.contains(ev.target)) {
        this.closeMenu();
      }
    }

    closeMenu() {
      if (this.activeMenu && this.activeMenu.parentNode) {
        this.activeMenu.parentNode.removeChild(this.activeMenu);
      }
      this.activeMenu = null;
    }

    setArmedStitchCard(card) {
      if (this.armedStitchCard && this.armedStitchCard !== card) {
        this.armedStitchCard.setStitchArmed(false);
      }
      this.armedStitchCard = card;
      if (card) {
        card.setStitchArmed(true);
      }
    }

    copyText(text) {
      try {
        const Comp = this.win.Components || (typeof Components !== "undefined" ? Components : null);
        if (Comp && Comp.classes && Comp.interfaces) {
          const helper = Comp.classes["@mozilla.org/widget/clipboardhelper;1"].getService(
            Comp.interfaces.nsIClipboardHelper
          );
          helper.copyString(text);
          return true;
        }
      } catch (_) {}
      try {
        if (this.win.navigator && this.win.navigator.clipboard) {
          this.win.navigator.clipboard.writeText(text);
          return true;
        }
      } catch (_) {}
      return false;
    }

    async fetchModels(ollamaUrl) {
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

    async streamTranslate({ text, model, style, targetLang, cpuOnly, ollamaUrl, keepAlive, signal, onChunk }) {
      const base = String(ollamaUrl || DEFAULTS.ollamaUrl).replace(/\/+$/, "");
      const t0 = Date.now();
      let ttft = 0;
      let tokens = 0;
      const useGateway = isOpenAIGatewayUrl(base);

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
          puretranslate_style: style,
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
        for (const l of lines) {
          parseLine(l);
        }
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
        if (!aborted) {
          drainResponse(xhr.responseText || "", true);
        }
        return { ttft, total: Date.now() - t0, tokens };
      } catch (err) {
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

    openCard(sourceText, anchorPos) {
      const cleaned = cleanPdfText(sourceText);
      if (!cleaned) return null;
      const card = new FloatingCard(this, cleaned, anchorPos);
      this.cards.push(card);
      this.bringToFront(card);
      card.translate();
      return card;
    }

    bringToFront(card) {
      this.zCounter += 1;
      card.zIndex = this.zCounter;
      card.root.style.zIndex = String(this.zCounter);
    }

    closeCard(card) {
      if (this.armedStitchCard === card) {
        this.armedStitchCard = null;
      }
      card.destroy();
      const idx = this.cards.indexOf(card);
      if (idx >= 0) this.cards.splice(idx, 1);
    }

    closeAllCards() {
      for (const card of [...this.cards]) {
        card.destroy();
      }
      this.cards = [];
      this.armedStitchCard = null;
    }

    syncAllCardsAppearance() {
      const cfg = getSettings();
      for (const card of this.cards) {
        card.applyAppearance(cfg);
      }
    }

    promptServerUrl() {
      const cur = getSettings().ollamaUrl;
      const input = { value: cur };
      const svc = typeof Services !== "undefined" ? Services : this.win.Services;
      if (!svc || !svc.prompt) return;
      const ok = svc.prompt.prompt(
        this.win,
        "PureTranslate",
        t(
          "请输入本地 Ollama 地址（默认 http://127.0.0.1:11434）或 PureTranslate 网关（http://127.0.0.1:17432/v1）：",
          "Enter local Ollama URL (default http://127.0.0.1:11434) or PureTranslate Gateway (http://127.0.0.1:17432/v1):"
        ),
        input,
        null,
        {}
      );
      if (ok && input.value && input.value.trim()) {
        setPref("ollamaUrl", input.value.trim().replace(/\/+$/, ""));
        this.manager.refreshModels(this);
      }
    }

    translateSelectedItem() {
      try {
        const zp = this.win.ZoteroPane || Zotero.getActiveZoteroPane();
        const items = zp ? zp.getSelectedItems() : [];
        if (!items || items.length === 0) return;
        const item = items[0];
        const title = item.getField ? item.getField("title") : "";
        const abs = item.getField ? item.getField("abstractNote") : "";
        const parts = [];
        if (title) parts.push(title.trim());
        if (abs) parts.push(abs.trim());
        if (!parts.length) return;
        const x = Math.round(this.win.innerWidth * 0.5 - 240);
        const y = Math.round(this.win.innerHeight * 0.16);
        this.openCard(parts.join("\n\n"), { x, y });
      } catch (err) {
        if (Zotero.logError) Zotero.logError(err);
      }
    }

    handleSelectionPopup({ doc, params, append }) {
      const rawText = (params && params.annotation && params.annotation.text) || (params && params.text) || "";
      const cleaned = cleanPdfText(rawText);
      if (!cleaned) return;

      // 1) If a card is currently armed in Cross-Page Stitch (+ 续接) mode, stitch immediately!
      if (this.armedStitchCard) {
        const targetCard = this.armedStitchCard;
        this.setArmedStitchCard(null);
        targetCard.stitchAppend(cleaned);
        this.bringToFront(targetCard);
        return;
      }

      const computeAnchor = (anchorEl) => {
        try {
          const frame = doc.defaultView && doc.defaultView.frameElement;
          const frameRect = frame ? frame.getBoundingClientRect() : { left: 120, top: 100 };
          const r = anchorEl ? anchorEl.getBoundingClientRect() : { left: 180, bottom: 160 };
          return {
            x: Math.round(frameRect.left + r.left),
            y: Math.round(frameRect.top + r.bottom + 10),
          };
        } catch (_) {
          return { x: Math.round(this.win.innerWidth * 0.42), y: 120 };
        }
      };

      // 2) Inject compact PureTranslate button into Zotero's native selection popup
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = POPUP_BTN_CLASS;
      btn.textContent = t("译", "PT");
      btn.title = t("PureTranslate 本地翻译", "Translate with PureTranslate");
      btn.style.cssText =
        "border:none;border-radius:6px;padding:3px 9px;margin:2px 4px;cursor:pointer;" +
        "background:#0284c7;color:#fff;font-size:12px;font-weight:600;line-height:1.4;" +
        "font-family:'HarmonyOS Sans SC','Microsoft YaHei UI',sans-serif;";
      btn.addEventListener("mouseenter", () => {
        btn.style.background = "#0369a1";
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.background = "#0284c7";
      });
      btn.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
      });
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openCard(cleaned, computeAnchor(btn));
      });
      if (typeof append === "function") {
        append(btn);
      }

      // 3) Auto-popup mode if user enabled it (deduplicated within 500ms)
      if (getSettings().autoPopup) {
        const now = Date.now();
        if (this._lastAutoText === cleaned && now - (this._lastAutoTs || 0) < 500) {
          return;
        }
        this._lastAutoText = cleaned;
        this._lastAutoTs = now;
        this.win.setTimeout(() => {
          this.openCard(cleaned, computeAnchor(btn));
        }, 40);
      }
    }
  }

  class FloatingCard {
    constructor(ctrl, sourceText, anchorPos) {
      this.ctrl = ctrl;
      this.win = ctrl.win;
      this.sourceText = sourceText;
      this.stitchHistory = [];
      this.cache = new Map(); // model -> { text, status }
      this.activeModel = getSettings().model;
      this.activeStyle = getSettings().style;
      this.currentText = "";
      this.abortCtrl = null;
      this.splitOpen = false;
      this.stitchArmed = false;
      this.zIndex = 10;
      this._toastTimer = null;

      this._buildDom(anchorPos);
      this.applyAppearance(getSettings());
    }

    _buildDom(anchorPos) {
      const c = this.ctrl;
      this.root = c.el("div", "ptz-card");

      // Stitch armed banner
      this.stitchBanner = c.el("div", "ptz-stitch-banner");
      const bannerText = c.el(
        "span",
        "",
        t("跨页续接已开启：翻页并划选下一段文字即可自动拼接重译", "Stitch armed: select next passage (even on next page) to merge & re-translate")
      );
      const cancelStitch = c.el("button", "ptz-pill-btn", t("取消", "Cancel"));
      cancelStitch.addEventListener("click", (e) => {
        e.stopPropagation();
        this.ctrl.setArmedStitchCard(null);
      });
      this.stitchBanner.appendChild(bannerText);
      this.stitchBanner.appendChild(cancelStitch);
      this.root.appendChild(this.stitchBanner);

      // Top-right hover action pill
      this.topPill = c.el("div", "ptz-top-pill");
      this.btnCopy = c.el("button", "ptz-pill-btn", t("复制", "Copy"));
      this.btnCopy.addEventListener("click", (e) => {
        e.stopPropagation();
        this._copyTranslation();
      });

      this.btnStitch = c.el("button", "ptz-pill-btn", t("+ 续接", "+ Stitch"));
      this.btnStitch.title = t("跨页/跨栏续接下一段选区", "Stitch next selection across pages or columns");
      this.btnStitch.addEventListener("click", (e) => {
        e.stopPropagation();
        this.ctrl.setArmedStitchCard(this.stitchArmed ? null : this);
      });

      this.btnSplit = c.el("button", "ptz-pill-btn", t("对照", "Split"));
      this.btnSplit.title = t("左右水平分栏对照原文（可编辑重译）", "Horizontal side-by-side source comparison");
      this.btnSplit.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleSplit();
      });

      this.btnClose = c.el("button", "ptz-pill-btn", "×");
      this.btnClose.addEventListener("click", (e) => {
        e.stopPropagation();
        this.ctrl.closeCard(this);
      });

      this.topPill.appendChild(this.btnCopy);
      this.topPill.appendChild(this.btnStitch);
      this.topPill.appendChild(this.btnSplit);
      this.topPill.appendChild(this.btnClose);
      this.root.appendChild(this.topPill);

      // Multi-model comparison tabs bar
      this.tabsBar = c.el("div", "ptz-tabs");
      this.root.appendChild(this.tabsBar);

      // Main horizontal body (Source split pane on left + Translation pane on right)
      const main = c.el("div", "ptz-main");

      this.sourcePane = c.el("div", "ptz-source-pane");
      const srcHeader = c.el("div", "ptz-source-header");
      srcHeader.appendChild(c.el("span", "", t("原文（可编辑 / 续接拼接）", "Source (editable / stitched)")));
      const retransBtn = c.el("button", "ptz-retrans-btn", t("重新翻译", "Retranslate"));
      retransBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const edited = this.sourceInput.value.trim();
        if (!edited) return;
        this.sourceText = edited;
        this.cache.clear();
        this._renderTabs();
        this.translate();
      });
      srcHeader.appendChild(retransBtn);

      this.sourceInput = c.el("textarea", "ptz-source-input");
      this.sourceInput.value = this.sourceText;
      this.sourceInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          retransBtn.click();
        }
      });

      this.sourcePane.appendChild(srcHeader);
      this.sourcePane.appendChild(this.sourceInput);

      const bodyWrap = c.el("div", "ptz-body-wrap");
      this.bodyEl = c.el("div", "ptz-body ptz-muted");
      this.bodyEl.textContent = t("正在翻译…", "Translating...");

      // Footer hover chips ([model ▾] [style ▾] + status)
      const footer = c.el("div", "ptz-footer");
      const footerLeft = c.el("div", "ptz-footer-left");
      this.chipModel = c.el("button", "ptz-chip", `${this.activeModel} ▾`);
      this.chipModel.title = t("切换模型（保留当前卡片多模型对比标签）", "Switch model (keeps comparison tabs)");
      this.chipModel.addEventListener("click", (e) => {
        e.stopPropagation();
        this._openModelMenu(e.clientX, e.clientY);
      });

      this.chipStyle = c.el("button", "ptz-chip", `${this._styleLabel(this.activeStyle)} ▾`);
      this.chipStyle.title = t("切换翻译场景风格", "Switch translation scenario");
      this.chipStyle.addEventListener("click", (e) => {
        e.stopPropagation();
        this._openStyleMenu(e.clientX, e.clientY);
      });

      footerLeft.appendChild(this.chipModel);
      footerLeft.appendChild(this.chipStyle);

      this.statusEl = c.el("span", "ptz-status", "");
      footer.appendChild(footerLeft);
      footer.appendChild(this.statusEl);

      bodyWrap.appendChild(this.bodyEl);
      bodyWrap.appendChild(footer);

      main.appendChild(this.sourcePane);
      main.appendChild(bodyWrap);
      this.root.appendChild(main);

      this.toastEl = c.el("div", "ptz-toast", "");
      this.root.appendChild(this.toastEl);

      // Compute smart initial width from text length
      const initW = this._preferredWidth();
      this.root.style.width = `${initW}px`;

      const winW = this.win.innerWidth || 1280;
      const winH = this.win.innerHeight || 800;
      const x = Math.max(16, Math.min(winW - initW - 20, (anchorPos && anchorPos.x) || 260));
      const y = Math.max(24, Math.min(winH - 220, (anchorPos && anchorPos.y) || 120));
      this.root.style.left = `${x}px`;
      this.root.style.top = `${y}px`;

      this._bindInteractions();
      this.ctrl.host.appendChild(this.root);
    }

    _preferredWidth() {
      const len = this.sourceText.length;
      if (this.splitOpen) return Math.min(860, Math.max(660, Math.round((this.win.innerWidth || 1280) * 0.62)));
      if (len < 32) return 280;
      if (len < 120) return 380;
      if (len < 360) return 460;
      return 530;
    }

    _styleLabel(key) {
      const m = STYLE_META[key] || STYLE_META.default;
      return isZhLocale() ? m.zh : m.en;
    }

    applyAppearance(cfg) {
      this.root.classList.toggle("ptz-dark", cfg.theme === "dark");
      this.root.style.opacity = String(cfg.opacity);
      this.bodyEl.style.fontSize = `${cfg.fontSize}px`;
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
      this.cache.clear();
      this._renderTabs();
      this.root.style.width = `${this._preferredWidth()}px`;
      this.showToast(t("✓ 已拼接续接段，重新翻译中…", "✓ Stitched next passage, re-translating…"));
      this.translate();
    }

    undoStitch() {
      if (!this.stitchHistory.length) return;
      this.sourceText = this.stitchHistory.pop();
      this.sourceInput.value = this.sourceText;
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
      // Clamp left position so split card never overflows right edge
      const curLeft = parseInt(this.root.style.left, 10) || 24;
      const maxLeft = Math.max(16, (this.win.innerWidth || 1280) - w - 16);
      if (curLeft > maxLeft) {
        this.root.style.left = `${maxLeft}px`;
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
      if (this.ctrl.copyText(txt)) {
        this.showToast(t("✓ 已复制译文", "✓ Copied translation"));
      }
    }

    _renderParagraphs(text, muted = false) {
      this.bodyEl.classList.toggle("ptz-muted", muted);
      while (this.bodyEl.firstChild) {
        this.bodyEl.removeChild(this.bodyEl.firstChild);
      }
      const display = muted ? String(text || "") : panguSpacing(String(text || ""));
      const paras = display
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (!paras.length) {
        this.bodyEl.appendChild(this.ctrl.el("p", "", ""));
        return;
      }
      for (const p of paras) {
        this.bodyEl.appendChild(this.ctrl.el("p", "", p));
      }
    }

    _renderTabs() {
      while (this.tabsBar.firstChild) {
        this.tabsBar.removeChild(this.tabsBar.firstChild);
      }
      if (this.cache.size <= 1) {
        this.tabsBar.classList.remove("ptz-visible");
        return;
      }
      this.tabsBar.classList.add("ptz-visible");
      for (const [modelName, entry] of this.cache.entries()) {
        const tab = this.ctrl.el("button", "ptz-tab", modelName);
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
        const metrics = await this.ctrl.streamTranslate({
          text: this.sourceText,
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
        const finalOut = cleanModelOutput(rawAcc);
        this.currentText = finalOut;
        this._renderParagraphs(finalOut || t("（未返回译文）", "(Empty response)"), !finalOut);
        const sec = (metrics.total / 1000).toFixed(2);
        const tps =
          metrics.tokens > 0 && metrics.total > 0
            ? ` · ${Math.round(metrics.tokens / Math.max(0.05, (metrics.total - metrics.ttft) / 1000))} tok/s`
            : "";
        let status = `${sec}s${tps}`;
        if (isDedicatedWithStyle) {
          status += t(" · 专用直译模型忽略风格", " · MT model ignores style");
        }
        this.statusEl.textContent = status;
        if (finalOut) {
          this.cache.set(model, { text: finalOut, status });
          this._renderTabs();
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        this._renderParagraphs(
          t(
            `无法连接本地翻译服务 (${cfg.ollamaUrl})\n请确认 Ollama 或 PureTranslate 已启动。\n\n详情: ${err.message || err}`,
            `Cannot reach local translator (${cfg.ollamaUrl})\nEnsure Ollama or PureTranslate is running.\n\nDetails: ${err.message || err}`
          ),
          true
        );
        this.statusEl.textContent = t("连接失败", "Connection failed");
      } finally {
        this.root.classList.remove("ptz-loading");
      }
    }

    _bindInteractions() {
      // Bring to front on press
      this.root.addEventListener("mousedown", (e) => {
        this.ctrl.bringToFront(this);
        if (e.button === 1) {
          e.preventDefault();
          e.stopPropagation();
          this.ctrl.closeCard(this);
        }
      });

      // Double click body to copy
      this.bodyEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        this._copyTranslation();
      });

      // Smooth drag anywhere on card (except buttons/textarea)
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;

      const onMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const nx = Math.max(-this.root.offsetWidth + 80, Math.min((this.win.innerWidth || 1280) - 80, origLeft + dx));
        const ny = Math.max(0, Math.min((this.win.innerHeight || 800) - 48, origTop + dy));
        this.root.style.left = `${nx}px`;
        this.root.style.top = `${ny}px`;
      };

      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        this.ctrl.host.classList.remove("ptz-dragging");
        this.win.removeEventListener("mousemove", onMove, true);
        this.win.removeEventListener("mouseup", onUp, true);
      };

      this.root.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const tag = (e.target && e.target.tagName || "").toLowerCase();
        if (tag === "button" || tag === "textarea" || tag === "input") return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        origLeft = parseInt(this.root.style.left, 10) || 0;
        origTop = parseInt(this.root.style.top, 10) || 0;
        this.ctrl.host.classList.add("ptz-dragging");
        this.win.addEventListener("mousemove", onMove, true);
        this.win.addEventListener("mouseup", onUp, true);
      });

      // Ctrl+Wheel font zoom, Alt+Wheel opacity
      this.root.addEventListener(
        "wheel",
        (e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            const cur = getSettings().fontSize;
            const next = Math.max(11, Math.min(24, cur + (e.deltaY < 0 ? 1 : -1)));
            setPref("fontSize", next);
            this.ctrl.syncAllCardsAppearance();
            this.showToast(`${next}px`, 800);
          } else if (e.altKey) {
            e.preventDefault();
            const cur = getSettings().opacity;
            const next = Math.max(0.45, Math.min(1.0, Math.round((cur + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100));
            setPref("opacity", next);
            this.ctrl.syncAllCardsAppearance();
            this.showToast(`${Math.round(next * 100)}%`, 800);
          }
        },
        { passive: false }
      );

      // Right-click PureRef context menu
      this.root.addEventListener("contextmenu", (e) => {
        if ((e.target && e.target.tagName || "").toLowerCase() === "textarea") return;
        e.preventDefault();
        e.stopPropagation();
        this._openContextMenu(e.clientX, e.clientY);
      });
    }

    _createMenu(x, y) {
      this.ctrl.closeMenu();
      const menu = this.ctrl.el("div", "ptz-menu");
      if (getSettings().theme === "dark") menu.classList.add("ptz-dark");
      this.ctrl.host.appendChild(menu);
      this.ctrl.activeMenu = menu;

      const winW = this.win.innerWidth || 1280;
      const winH = this.win.innerHeight || 800;
      menu.style.left = `${Math.max(8, Math.min(winW - 230, x))}px`;
      menu.style.top = `${Math.max(8, Math.min(winH - 280, y))}px`;
      return menu;
    }

    _addMenuItem(menu, label, checked, onClick) {
      const item = this.ctrl.el("div", "ptz-menu-item");
      item.appendChild(this.ctrl.el("span", "", label));
      if (checked) {
        item.appendChild(this.ctrl.el("span", "ptz-check", "✓"));
      }
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        this.ctrl.closeMenu();
        onClick();
      });
      menu.appendChild(item);
    }

    _clampMenuPosition(menu, x, y) {
      const winW = this.win.innerWidth || 1280;
      const winH = this.win.innerHeight || 800;
      const rect = menu.getBoundingClientRect();
      const mw = rect.width || 220;
      const mh = rect.height || 240;
      const left = Math.max(8, Math.min(winW - mw - 10, x));
      const top = y + mh > winH - 12 ? Math.max(8, y - mh - 6) : Math.max(8, y);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }

    _openModelMenu(x, y) {
      const menu = this._createMenu(x, y);
      menu.appendChild(this.ctrl.el("div", "ptz-menu-section", t("选择本地模型（保留对比标签）", "Local Models (Compare Tabs)")));
      const models = this.ctrl.manager.getModels(this.activeModel);
      for (const m of models) {
        this._addMenuItem(menu, m, m === this.activeModel, () => {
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
        });
      }
      menu.appendChild(this.ctrl.el("div", "ptz-menu-sep"));
      this._addMenuItem(menu, t("刷新模型列表", "Refresh Model List"), false, () => {
        this.ctrl.manager.refreshModels(this.ctrl);
        this.showToast(t("已刷新模型列表", "Model list refreshed"));
      });
      this._clampMenuPosition(menu, x, y);
    }

    _openStyleMenu(x, y) {
      const menu = this._createMenu(x, y);
      menu.appendChild(this.ctrl.el("div", "ptz-menu-section", t("翻译场景风格", "Translation Scenario")));
      for (const key of Object.keys(STYLE_META)) {
        this._addMenuItem(menu, this._styleLabel(key), key === this.activeStyle, () => {
          setPref("style", key);
          this.activeStyle = key;
          this.cache.delete(this.activeModel);
          this.translate(this.activeModel, key);
        });
      }
      this._clampMenuPosition(menu, x, y);
    }

    _openContextMenu(x, y) {
      const cfg = getSettings();
      const menu = this._createMenu(x, y);

      this._addMenuItem(menu, t("复制译文", "Copy Translation"), false, () => this._copyTranslation());
      this._addMenuItem(menu, t("复制原文", "Copy Source"), false, () => {
        if (this.ctrl.copyText(this.sourceText)) {
          this.showToast(t("✓ 已复制原文", "✓ Copied source"));
        }
      });
      this._addMenuItem(
        menu,
        this.stitchArmed ? t("取消跨页续接", "Cancel Stitch Mode") : t("+ 续接下一段选区（跨页/跨栏）", "+ Stitch Next Selection"),
        this.stitchArmed,
        () => this.ctrl.setArmedStitchCard(this.stitchArmed ? null : this)
      );
      if (this.stitchHistory.length > 0) {
        this._addMenuItem(menu, t("撤回上次续接", "Undo Last Stitch"), false, () => this.undoStitch());
      }
      this._addMenuItem(menu, t("水平分栏对照原文", "Side-by-Side Compare"), this.splitOpen, () => this.toggleSplit());

      menu.appendChild(this.ctrl.el("div", "ptz-menu-sep"));
      menu.appendChild(this.ctrl.el("div", "ptz-menu-section", t("目标语言", "Target Language")));
      for (const code of ["auto", "zh", "en", "ja", "ko"]) {
        const meta = LANG_META[code];
        this._addMenuItem(menu, isZhLocale() ? meta.zh : meta.en, cfg.targetLang === code, () => {
          setPref("targetLang", code);
          this.cache.clear();
          this._renderTabs();
          this.translate();
        });
      }

      menu.appendChild(this.ctrl.el("div", "ptz-menu-sep"));
      this._addMenuItem(menu, t("纯 CPU 模式（不占显存）", "CPU-Only Mode (Zero VRAM)"), cfg.cpuOnly, () => {
        setPref("cpuOnly", !cfg.cpuOnly);
        this.showToast(!cfg.cpuOnly ? t("已开启纯 CPU 模式", "CPU-Only enabled") : t("已恢复 GPU 加速", "GPU acceleration enabled"));
      });
      this._addMenuItem(menu, t("划词自动弹出翻译", "Auto-Translate on Select"), cfg.autoPopup, () => {
        setPref("autoPopup", !cfg.autoPopup);
        this.showToast(!cfg.autoPopup ? t("已开启划词自动翻译", "Auto-translate enabled") : t("已切换为点击「译」触发", "Click button to translate"));
      });
      this._addMenuItem(
        menu,
        cfg.theme === "dark" ? t("切换浅色纸张主题", "Switch to Warm Paper Theme") : t("切换深色 PureRef 主题", "Switch to Dark Charcoal Theme"),
        false,
        () => {
          setPref("theme", cfg.theme === "dark" ? "light" : "dark");
          this.ctrl.syncAllCardsAppearance();
        }
      );
      this._addMenuItem(menu, t("配置本地服务地址…", "Configure Local Server URL…"), false, () => {
        this.ctrl.promptServerUrl();
      });

      menu.appendChild(this.ctrl.el("div", "ptz-menu-sep"));
      this._addMenuItem(menu, t("关闭当前卡片", "Close Card"), false, () => this.ctrl.closeCard(this));
      if (this.ctrl.cards.length > 1) {
        this._addMenuItem(menu, t("关闭全部卡片", "Close All Cards"), false, () => this.ctrl.closeAllCards());
      }
      this._clampMenuPosition(menu, x, y);
    }

    destroy() {
      if (this.abortCtrl) {
        try {
          this.abortCtrl.abort();
        } catch (_) {}
      }
      if (this._toastTimer) this.win.clearTimeout(this._toastTimer);
      if (this.root && this.root.parentNode) {
        this.root.parentNode.removeChild(this.root);
      }
    }
  }

  class PureTranslateManager {
    constructor() {
      this.pluginID = typeof pluginID !== "undefined" ? pluginID : "puretranslate@yeyixuan.github.io";
      this.controllers = new Map(); // window -> WindowController
      this.installedModels = [];
      this._readerHandler = null;
    }

    getModels(activeModel) {
      const list = [...this.installedModels];
      if (activeModel && !list.includes(activeModel)) list.unshift(activeModel);
      if (!list.length) list.push(DEFAULTS.model, "qwen3.5:4b");
      return list;
    }

    async refreshModels(ctrl) {
      if (!ctrl) return;
      const models = await ctrl.fetchModels(getSettings().ollamaUrl);
      if (models && models.length) {
        this.installedModels = models;
      }
    }

    async startup({ id }) {
      if (id) this.pluginID = id;

      // Register native Zotero 7-10 PDF/EPUB Reader selection popup hook
      this._readerHandler = (event) => {
        try {
          const doc = event.doc;
          const mainWin =
            (doc && doc.defaultView && doc.defaultView.top) ||
            Zotero.getMainWindow();
          if (mainWin && !this.controllers.has(mainWin)) {
            // Support detached standalone Zotero reader windows lazily
            this.onMainWindowLoad(mainWin);
            mainWin.addEventListener("unload", () => this.onMainWindowUnload(mainWin), { once: true });
          }
          const ctrl = this.controllers.get(mainWin) || this.controllers.values().next().value;
          if (ctrl) {
            ctrl.handleSelectionPopup(event);
          }
        } catch (err) {
          if (Zotero.logError) Zotero.logError(err);
        }
      };

      if (Zotero.Reader && typeof Zotero.Reader.registerEventListener === "function") {
        Zotero.Reader.registerEventListener("renderTextSelectionPopup", this._readerHandler, this.pluginID);
      }

      // Attach to already-open main windows (hot-install without restart)
      const wins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
      for (const win of wins) {
        this.onMainWindowLoad(win);
      }
    }

    onMainWindowLoad(win) {
      if (!win || this.controllers.has(win)) return;
      const ctrl = new WindowController(win, this);
      this.controllers.set(win, ctrl);
      this.refreshModels(ctrl);
    }

    onMainWindowUnload(win) {
      const ctrl = this.controllers.get(win);
      if (ctrl) {
        ctrl.destroy();
        this.controllers.delete(win);
      }
    }

    shutdown() {
      if (this._readerHandler && Zotero.Reader && typeof Zotero.Reader.unregisterEventListener === "function") {
        try {
          Zotero.Reader.unregisterEventListener("renderTextSelectionPopup", this._readerHandler);
        } catch (_) {}
      }
      for (const [win, ctrl] of this.controllers.entries()) {
        try {
          ctrl.destroy();
        } catch (_) {}
        this.controllers.delete(win);
      }
    }
  }

  Zotero.PureTranslate = new PureTranslateManager();
})();
