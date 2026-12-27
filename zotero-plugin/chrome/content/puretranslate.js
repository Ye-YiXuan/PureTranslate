/* PureTranslate for Zotero — PureRef-style local offline translator
 * Compatible with Zotero 7 - 11 (Gecko 115 - 140+)
 * Architecture:
 *  - Pure HTML5 overlay mounted directly inside Zotero's HTML5 reader document (reader.html)
 *    for 100% reliable native drag (with iframe drag-shield), middle-click close, right-click
 *    menu, double-click copy, Ctrl/Alt+Wheel, and 60fps PDF #viewerContainer scroll-following.
 *  - Smart left/right paragraph-side placement + one-click Follow/Free-Float toggle.
 *  - One-click "↗ 窗外" (Pop Out) sends any card (or stitched passage) to PureTranslate Desktop
 *    (127.0.0.1:17432/popup) as a real native Windows borderless PureRef card that can be placed
 *    anywhere outside Zotero or on a second monitor.
 *  - Cross-page & cross-column PDF selection stitching (+ 续接) with soft-hyphen repair & undo.
 *  - Uses Zotero.HTTP.request with streaming progress to bypass Gecko CORS on local Ollama.
 */
(function () {
  "use strict";

  const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
  const PREF_PREFIX = "extensions.puretranslate.";
  const HOST_ID = "ptz-reader-host";
  const STYLE_ID = "ptz-reader-style";
  const LEGACY_HOST_ID = "puretranslate-zotero-host";
  const LEGACY_STYLE_ID = "puretranslate-zotero-style";
  const LEGACY_POPUPSET_ID = "puretranslate-zotero-popupset";
  const MENU_ITEM_ID = "puretranslate-zotero-itemmenu-translate";
  const POPUP_BTN_CLASS = "puretranslate-zotero-popup-btn";
  const TOOLBAR_BTN_CLASS = "puretranslate-zotero-toolbar-btn";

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
    dark:  { zh: "PureRef 暗灰", en: "PureRef Dark", dark: true, bg: "#202124", border: "rgba(255,255,255,0.14)", text: "#eaedf2", muted: "#9aa0a6", sideBg: "rgba(255,255,255,0.03)" },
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

  async function streamLocalTranslate({ text, model, style, targetLang, cpuOnly, ollamaUrl, keepAlive, signal, onChunk }) {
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
        user-select: none;
        transition: border-color 0.15s ease, opacity 0.14s ease;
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
        padding: 28px 18px 12px 18px;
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
        gap: 2px;
        padding: 2px 5px;
        border-radius: 7px;
        background: rgba(250, 250, 248, 0.95);
        border: 1px solid rgba(15, 23, 42, 0.1);
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
        opacity: 0.52;
        transition: opacity 0.14s ease;
        z-index: 3;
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
    constructor(doc, manager) {
      this.doc = doc;
      this.win = doc.defaultView;
      this.manager = manager;
      this.cards = [];
      this.armedStitchCard = null;
      this.activeMenu = null;
      this.zCounter = 20;
      this.host = null;
      this.styleEl = null;
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onMouseDown = this._onMouseDown.bind(this);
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
      this.win.addEventListener("mousedown", this._onMouseDown, true);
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
        this.win.removeEventListener("mousedown", this._onMouseDown, true);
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

    closeMenu() {
      if (this.activeMenu && this.activeMenu.parentNode) {
        this.activeMenu.parentNode.removeChild(this.activeMenu);
      }
      this.activeMenu = null;
    }

    openMenu(x, y, items) {
      this.closeMenu();
      const menu = this.el("div", "ptz-menu");
      if (getSettings().theme === "dark") menu.classList.add("ptz-dark");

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
        { header: `PureTranslate · ${cfg.model}` },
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
              : t("切换深色 PureRef 主题", "Switch to Dark Charcoal Theme"),
          onClick: () => {
            setPref("theme", cfg.theme === "dark" ? "light" : "dark");
            this.manager.syncAllAppearance();
          },
        },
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
      this.followScroll = Boolean(placement && placement.followScroll && this.scrollEl);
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

      // Top-right action pill
      this.topPill = o.el("div", "ptz-top-pill");

      this.btnFollow = o.el("button", "ptz-pill-btn", this.followScroll ? t("跟随", "Follow") : t("自由", "Float"));
      this.btnFollow.title = t("切换「跟随段落滚动」或「固定位置」", "Toggle follow PDF scroll vs free position");
      if (this.followScroll) this.btnFollow.classList.add("ptz-active");
      this.btnFollow.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!this.scrollEl) return;
        this.setFollowScroll(!this.followScroll);
        this.showToast(
          this.followScroll ? t("已开启：跟随段落滚动", "Follow scroll ON") : t("已切换：自由拖动固定", "Free position mode")
        );
      });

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
      this.btnPopOut.title = t("弹出为桌面独立 PureRef 浮窗（可拖到 Zotero 窗外/副屏）", "Pop out to native desktop PureRef card");
      this.btnPopOut.addEventListener("click", async (e) => {
        e.stopPropagation();
        const ok = await sendToDesktopPopup(this.sourceText, this.activeModel, this.activeStyle);
        if (ok) {
          this.overlay.closeCard(this);
        } else {
          this.showToast(t("请先启动桌面端 PureTranslate (start.vbs)", "Start PureTranslate Desktop first"));
        }
      });

      this.btnClose = o.el("button", "ptz-pill-btn", "×");
      this.btnClose.title = t("关闭（中键或 Esc 也可关闭）", "Close (Middle-click or Esc)");
      this.btnClose.addEventListener("click", (e) => {
        e.stopPropagation();
        this.overlay.closeCard(this);
      });

      if (this.scrollEl) this.topPill.appendChild(this.btnFollow);
      this.topPill.appendChild(this.btnCopy);
      if (this.reader && this.annotationSeed) this.topPill.appendChild(this.btnSaveNote);
      this.topPill.appendChild(this.btnStitch);
      this.topPill.appendChild(this.btnSplit);
      this.topPill.appendChild(this.btnPopOut);
      this.topPill.appendChild(this.btnClose);
      this.root.appendChild(this.topPill);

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

      footerLeft.appendChild(this.chipModel);
      footerLeft.appendChild(this.chipStyle);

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

    setFollowScroll(enabled) {
      this.followScroll = Boolean(enabled && this.scrollEl);
      if (this.scrollEl) {
        this._lastScrollTop = this.scrollEl.scrollTop;
        this._lastScrollLeft = this.scrollEl.scrollLeft;
      }
      this.root.classList.remove("ptz-offscreen");
      this.btnFollow.classList.toggle("ptz-active", this.followScroll);
      this.btnFollow.textContent = this.followScroll ? t("跟随", "Follow") : t("自由", "Float");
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
      this.bodyEl.classList.toggle("ptz-muted", muted);
      while (this.bodyEl.firstChild) this.bodyEl.removeChild(this.bodyEl.firstChild);
      const display = muted || !cfg.panguSpacing ? String(text || "") : panguSpacing(String(text || ""));
      const paras = display
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (!paras.length) {
        this.bodyEl.appendChild(this.overlay.el("p", "", ""));
        return;
      }
      paras.forEach((p, idx) => {
        const node = this.overlay.el("p", "", p);
        node.style.lineHeight = String(cfg.lineHeight);
        node.style.marginBottom = idx === paras.length - 1 ? "0px" : `${cfg.paragraphSpacing}px`;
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
        const metrics = await streamLocalTranslate({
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
        const finalOut = cleanModelOutput(rawAcc, cfg.panguSpacing);
        this.currentText = finalOut;
        this._renderParagraphs(finalOut || t("（未返回译文）", "(Empty response)"), !finalOut);
        const sec = (metrics.total / 1000).toFixed(2);
        const tps =
          metrics.tokens > 0 && metrics.total > 0
            ? ` · ${Math.round(metrics.tokens / Math.max(0.05, (metrics.total - metrics.ttft) / 1000))} tok/s`
            : "";
        let status = `${sec}s${tps}`;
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

      // Double-click translation body -> copy
      this.bodyEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        this._copyTranslation();
      });

      // Smooth drag with full-viewport iframe drag shield (never drops over PDF iframe!)
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let origL = 0;
      let origT = 0;

      const onMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        if (!moved) {
          moved = true;
          this.overlay.host.classList.add("ptz-dragging");
          if (this.followScroll) this.setFollowScroll(false);
        }
        const vw = this.win.innerWidth || 1200;
        const vh = this.win.innerHeight || 800;
        const cw = this.root.offsetWidth || 360;
        this.left = Math.max(-cw + 80, Math.min(vw - 80, origL + dx));
        this.top = Math.max(4, Math.min(vh - 44, origT + dy));
        this.root.style.left = `${Math.round(this.left)}px`;
        this.root.style.top = `${Math.round(this.top)}px`;
      };

      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        moved = false;
        this.overlay.host.classList.remove("ptz-dragging");
        this.win.removeEventListener("mousemove", onMove, true);
        this.win.removeEventListener("mouseup", onUp, true);
      };

      this.root.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const tag = ((e.target && e.target.tagName) || "").toLowerCase();
        if (tag === "button" || tag === "textarea" || tag === "input") return;
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        origL = this.left;
        origT = this.top;
        this.win.addEventListener("mousemove", onMove, true);
        this.win.addEventListener("mouseup", onUp, true);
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

      // Right-click PureRef context menu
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

    _openContextMenu(x, y) {
      const cfg = getSettings();
      const items = [
        { label: t("复制译文", "Copy Translation"), onClick: () => this._copyTranslation() },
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
            else this.showToast(t("请先启动桌面端 PureTranslate (start.vbs)", "Start PureTranslate Desktop first"));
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
      if (this.scrollEl) {
        items.push({
          label: t("跟随文献段落滚动", "Follow PDF Paragraph Scroll"),
          checked: this.followScroll,
          onClick: () => this.setFollowScroll(!this.followScroll),
        });
      }
      items.push({
        label: t("水平分栏对照原文", "Side-by-Side Compare"),
        checked: this.splitOpen,
        onClick: () => this.toggleSplit(),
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
            : t("切换深色 PureRef 主题", "Switch to Dark Charcoal Theme"),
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

  class PureTranslateManager {
    constructor() {
      this.pluginID = typeof pluginID !== "undefined" ? pluginID : "puretranslate@yeyixuan.github.io";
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

    getOrCreateReader(doc) {
      if (!doc) return null;
      let ov = this.readers.get(doc);
      if (!ov) {
        ov = new ReaderOverlay(doc, this);
        this.readers.set(doc, ov);
      }
      return ov;
    }

    detachReader(doc) {
      const ov = this.readers.get(doc);
      if (ov) {
        ov.destroy();
        this.readers.delete(doc);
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
        // Prefer real desktop PureRef popup when PureTranslate Desktop is running
        const popped = await sendToDesktopPopup(text, cfg.model, cfg.style);
        if (popped) return;
        // Fallback: open inside any open reader overlay if available
        const firstOv = this.readers.values().next().value;
        if (firstOv) {
          firstOv.openCard(text, { left: 80, top: 80, scrollEl: null, followScroll: false });
        } else if (Zotero.alert) {
          Zotero.alert(
            win,
            "PureTranslate",
            t("请先打开任意 PDF 标签页，或启动 PureTranslate 桌面端后再翻译文献摘要。", "Open a PDF tab or launch PureTranslate Desktop to translate abstracts.")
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
          mi.setAttribute("label", t("PureTranslate: 翻译标题与摘要", "PureTranslate: Translate Title & Abstract"));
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

          const ov = this.getOrCreateReader(doc);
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

      this._toolbarHandler = ({ doc, append }) => {
        try {
          if (!doc || typeof append !== "function") return;
          const ov = this.getOrCreateReader(doc);
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = `toolbar-button ${TOOLBAR_BTN_CLASS}`;
          btn.textContent = t("译", "PT");
          btn.title = t("PureTranslate 本地翻译设置", "PureTranslate Settings");
          btn.style.cssText =
            "border:none;border-radius:5px;padding:2px 8px;margin:0 4px;cursor:pointer;" +
            "background:#0284c7;color:#fff;font-size:12px;font-weight:600;line-height:1.45;" +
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

  Zotero.PureTranslate = new PureTranslateManager();
})();
