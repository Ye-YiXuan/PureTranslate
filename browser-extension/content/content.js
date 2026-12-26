(() => {
  if (window.__PURETRANSLATE_LOADED__) return;
  window.__PURETRANSLATE_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    model: 'hy-mt1.5:1.8b',
    targetLang: 'auto',
    cpuOnly: false,
    instantSelect: false,
    theme: 'light',
    fontFamily: 'auto',
    latinFontFamily: 'auto',
    fontSize: 14,
    lineHeight: 1.74,
    letterSpacing: 0.2,
    paragraphSpacing: 11,
    maxCardWidth: 540,
    panguSpacing: true,
    opacity: 0.96,
    disabledHosts: [],
  };

  const EXT_THEMES = {
    light: { dark: false, bg: 'rgba(250,250,248,0.98)', border: 'rgba(15,23,42,0.09)', text: '#24292f', muted: '#94a3b8', sideBg: 'rgba(242,244,247,0.9)', sideText: '#57606a' },
    pure:  { dark: false, bg: 'rgba(255,255,255,0.99)', border: 'rgba(15,23,42,0.10)', text: '#111827', muted: '#6b7280', sideBg: 'rgba(248,250,252,0.95)', sideText: '#374151' },
    sepia: { dark: false, bg: 'rgba(247,241,227,0.98)', border: 'rgba(120,96,62,0.16)', text: '#3b2f23', muted: '#8a7965', sideBg: 'rgba(239,231,212,0.92)', sideText: '#5c4b37' },
    dark:  { dark: true,  bg: 'rgba(31,32,35,0.97)',    border: 'rgba(255,255,255,0.10)', text: '#e6e8ec', muted: '#8e949f', sideBg: 'rgba(255,255,255,0.035)', sideText: '#aeb4bf' },
    oled:  { dark: true,  bg: 'rgba(16,17,20,0.98)',    border: 'rgba(255,255,255,0.13)', text: '#f1f5f9', muted: '#94a3b8', sideBg: 'rgba(255,255,255,0.03)', sideText: '#cbd5e1' },
  };

  function buildFontStack() {
    const parts = [];
    const lat = (settings.latinFontFamily || 'auto').trim();
    if (lat && lat.toLowerCase() !== 'auto') parts.push(`"${lat}"`);
    const cjk = (settings.fontFamily || 'auto').trim();
    if (cjk && cjk.toLowerCase() !== 'auto') parts.push(`"${cjk}"`);
    for (const fb of ['HarmonyOS Sans SC', 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei UI', 'Segoe UI']) {
      if (!parts.includes(`"${fb}"`)) parts.push(`"${fb}"`);
    }
    parts.push('sans-serif');
    return parts.join(', ');
  }

  let settings = { ...DEFAULT_SETTINGS };
  let installedModels = ['hy-mt1.5:1.8b', 'translategemma:4b', 'qwen3.5:4b'];
  let lastPointer = { x: 180, y: 180 };
  let lastHoverElement = null;
  let activeTriggerBtn = null;
  let openCards = new Set();
  let activeContextMenu = null;

  // --- Editorial Text Helpers (W3C CLREQ mixed CJK/Latin) ---
  function panguSpacing(text) {
    if (!text) return text;
    return text
      .split('\n')
      .map((line) => {
        if (line.includes('http://') || line.includes('https://')) return line;
        return line
          .replace(/([\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])([A-Za-z0-9@$%])/g, '$1 $2')
          .replace(/([A-Za-z0-9%])([\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])/g, '$1 $2');
      })
      .join('\n');
  }

  function cleanTranslation(text) {
    let s = (text || '').trim();
    if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === '“' && s[s.length - 1] === '”'))) {
      const inner = s.slice(1, -1);
      if (!inner.includes('"') && !inner.includes('“')) s = inner;
    }
    s = s.replace(/\n{3,}/g, '\n\n');
    return settings.panguSpacing === false ? s : panguSpacing(s);
  }

  function isPredominantlyChinese(text) {
    const han = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    const kana = (text.match(/[\u3040-\u30ff]/g) || []).length;
    if (kana >= 2) return false;
    return han >= 4 && han >= latin * 0.6;
  }

  function isNoiseSelection(text) {
    // Avoid popping the trigger dot when user copies URLs, pure numbers, or hex IDs
    if (/^https?:\/\/\S+$/i.test(text)) return true;
    if (/^[\d\s.,:%+-/]+$/.test(text)) return true;
    if (/^(0x)?[0-9a-f]{8,}$/i.test(text)) return true;
    return false;
  }

  // --- Isolated Shadow DOM Overlay Root ---
  const host = document.createElement('div');
  host.id = 'puretranslate-host';
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;pointer-events:none;width:0;height:0;overflow:visible;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  shadow.appendChild(styleEl);

  const layer = document.createElement('div');
  layer.id = 'layer';
  shadow.appendChild(layer);

  function renderStyles() {
    const pal = EXT_THEMES[settings.theme] || EXT_THEMES.light;
    const dark = pal.dark;
    const fs = Number(settings.fontSize) || 14;
    const lh = Math.max(1.2, Math.min(2.5, Number(settings.lineHeight) || 1.74));
    const ls = Math.max(0, Math.min(4, Number(settings.letterSpacing ?? 0.2)));
    const pgap = Math.max(0, Math.min(30, Number(settings.paragraphSpacing ?? 11)));
    const maxW = Math.max(360, Math.min(860, Number(settings.maxCardWidth) || 540));
    const op = Math.max(0.45, Math.min(1, settings.opacity ?? 0.96));
    const fontStack = buildFontStack();

    styleEl.textContent = `
      * { box-sizing: border-box; }
      #layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        font-family: ${fontStack};
      }
      .trigger-dot {
        position: fixed;
        pointer-events: auto;
        width: 28px;
        height: 28px;
        border-radius: 999px;
        border: 1px solid ${pal.border};
        background: ${pal.bg};
        color: ${pal.text};
        box-shadow: 0 4px 16px rgba(15,23,42,${dark ? '0.48' : '0.15'});
        font-size: 13px;
        font-weight: 600;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        user-select: none;
        transition: transform 0.12s ease;
        backdrop-filter: blur(10px);
      }
      .trigger-dot:hover { transform: scale(1.1); }

      .pr-card {
        position: fixed;
        pointer-events: auto;
        min-width: 120px;
        max-width: ${maxW}px;
        width: max-content;
        border-radius: 12px;
        background: ${pal.bg};
        border: 1px solid ${pal.border};
        box-shadow: ${
          dark
            ? '0 12px 34px rgba(0,0,0,0.52), 0 2px 6px rgba(0,0,0,0.30)'
            : '0 12px 32px rgba(15,23,42,0.13), 0 2px 6px rgba(15,23,42,0.05)'
        };
        color: ${pal.text};
        opacity: ${op};
        backdrop-filter: blur(12px);
        user-select: none;
        overflow: hidden;
        display: flex;
        flex-direction: row;
        align-items: stretch;
      }
      .pr-card.split {
        max-width: ${Math.min(1100, maxW + 280)}px;
      }
      .pr-side {
        display: none;
        width: 280px;
        flex-shrink: 0;
        padding: 16px 18px;
        font-size: ${Math.max(12, fs - 1)}px;
        line-height: 1.65;
        color: ${pal.sideText};
        background: ${pal.sideBg};
        border-right: 1px solid ${pal.border};
        max-height: 440px;
        overflow-y: auto;
        white-space: pre-wrap;
        word-break: break-word;
        user-select: text;
      }
      .pr-card.split .pr-side { display: block; }

      .pr-card-body {
        padding: 15px 20px;
        font-size: ${fs}px;
        line-height: ${lh};
        letter-spacing: ${ls}px;
        word-break: break-word;
        max-width: ${maxW}px;
        max-height: 440px;
        overflow-y: auto;
        cursor: grab;
      }
      .pr-card-body.compact {
        padding: 10px 15px;
        line-height: ${Math.min(lh, 1.55)};
      }
      .pr-card-body:active { cursor: grabbing; }
      .pr-card-body.muted { color: ${pal.muted}; }
      .pr-card-body p {
        margin: 0 0 ${pgap}px 0;
      }
      .pr-card-body p:last-child {
        margin-bottom: 0;
      }
      .pr-card-body::-webkit-scrollbar, .pr-side::-webkit-scrollbar { width: 5px; }
      .pr-card-body::-webkit-scrollbar-thumb, .pr-side::-webkit-scrollbar-thumb {
        background: ${dark ? 'rgba(255,255,255,0.20)' : 'rgba(15,23,42,0.16)'};
        border-radius: 3px;
      }

      .pr-hover-pill {
        position: absolute;
        top: 6px;
        right: 7px;
        display: flex;
        gap: 2px;
        padding: 2px 3px;
        border-radius: 7px;
        background: ${dark ? 'rgba(44,46,51,0.92)' : 'rgba(255,255,255,0.94)'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)'};
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.14s ease;
      }
      .pr-card:hover .pr-hover-pill {
        opacity: 1;
        pointer-events: auto;
      }
      .pr-pill-btn {
        border: none;
        background: transparent;
        color: ${dark ? '#dadce0' : '#475569'};
        font-size: 11px;
        padding: 2px 6px;
        border-radius: 5px;
        cursor: pointer;
        font-family: inherit;
      }
      .pr-pill-btn:hover {
        background: ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.07)'};
        color: ${dark ? '#ffffff' : '#0f172a'};
      }
      .pr-toast {
        position: absolute;
        bottom: 7px;
        right: 9px;
        padding: 2px 8px;
        border-radius: 6px;
        font-size: 11px;
        background: ${dark ? 'rgba(18,19,22,0.92)' : 'rgba(30,41,59,0.88)'};
        color: #f8fafc;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.15s ease;
      }
      .pr-toast.show { opacity: 1; }

      .pr-menu {
        position: fixed;
        pointer-events: auto;
        min-width: 184px;
        padding: 4px;
        border-radius: 9px;
        background: ${dark ? '#242529' : '#ffffff'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.11)'};
        box-shadow: 0 12px 32px rgba(0,0,0,${dark ? '0.52' : '0.16'});
        color: ${dark ? '#e8eaed' : '#1e293b'};
        font-size: 12.5px;
        user-select: none;
      }
      .pr-menu-head {
        padding: 4px 10px;
        font-size: 11px;
        color: ${dark ? '#80868b' : '#94a3b8'};
      }
      .pr-menu-sep {
        height: 1px;
        margin: 4px 6px;
        background: ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)'};
      }
      .pr-menu-item {
        padding: 5px 10px;
        border-radius: 6px;
        cursor: pointer;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
      }
      .pr-menu-item:hover {
        background: ${dark ? 'rgba(255,255,255,0.10)' : '#f1f5f9'};
      }

      /* Floating minimal status pill when Immersive Bilingual Scroll is active */
      .bilingual-hud {
        position: fixed;
        right: 18px;
        bottom: 18px;
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 11px;
        border-radius: 999px;
        background: ${dark ? 'rgba(31,32,35,0.92)' : 'rgba(250,250,248,0.95)'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.11)'};
        box-shadow: 0 6px 20px rgba(15,23,42,${dark ? '0.45' : '0.14'});
        color: ${dark ? '#dadce0' : '#334155'};
        font-size: 12px;
        backdrop-filter: blur(10px);
        user-select: none;
      }
      .bilingual-hud-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #10b981;
      }
      .bilingual-hud-dot.busy {
        background: #38bdf8;
      }
      .bilingual-hud-close {
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.7;
        cursor: pointer;
        font-size: 13px;
        padding: 0 3px;
      }
      .bilingual-hud-close:hover { opacity: 1; }

      .snip-backdrop {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        cursor: crosshair;
        background: rgba(15, 23, 42, 0.35);
      }
      .snip-hint {
        position: fixed;
        top: 20px;
        left: 50%;
        transform: translateX(-50%);
        padding: 6px 14px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.85);
        color: #f8fafc;
        font-size: 12.5px;
        pointer-events: none;
      }
      .snip-box {
        position: fixed;
        border: 1.5px solid #38bdf8;
        background: rgba(56, 189, 248, 0.08);
        pointer-events: none;
      }
    `;
  }

  function ensureBilingualStyle() {
    let s = document.getElementById('puretranslate-bilingual-style');
    if (!s) {
      s = document.createElement('style');
      s.id = 'puretranslate-bilingual-style';
      document.head.appendChild(s);
    }
    const fontStack = buildFontStack();
    const lh = Math.max(1.2, Math.min(2.5, Number(settings.lineHeight) || 1.72));
    const ls = Math.max(0, Math.min(4, Number(settings.letterSpacing ?? 0.2)));
    s.textContent = `
      .local-pr-bilingual-line {
        display: block;
        margin-top: 6px;
        margin-bottom: 8px;
        padding: 5px 12px;
        border-left: 2.5px solid rgba(100, 116, 139, 0.42);
        background: rgba(148, 163, 184, 0.075);
        border-radius: 0 7px 7px 0;
        font-family: ${fontStack};
        font-size: 0.95em;
        line-height: ${lh};
        letter-spacing: ${ls}px;
        color: inherit;
        opacity: 0.92;
      }
      .local-pr-bilingual-line.loading {
        opacity: 0.52;
      }
      .local-pr-bilingual-retry {
        display: inline-block;
        margin-left: 6px;
        padding: 1px 7px;
        border-radius: 5px;
        border: 1px solid currentColor;
        font-size: 0.85em;
        cursor: pointer;
        opacity: 0.8;
      }
      .local-pr-bilingual-retry:hover {
        opacity: 1;
      }
    `;
    document.head.appendChild(s);
  }

  function setEditorialContent(container, text, muted) {
    container.classList.toggle('muted', Boolean(muted));
    const display = muted ? text : panguSpacing(text);
    const compact = display.length <= 24 && !display.includes('\n');
    container.classList.toggle('compact', compact);

    container.textContent = '';
    const paras = display.split(/\n+/).filter((p) => p.trim().length > 0);
    if (paras.length <= 1) {
      container.textContent = display;
      return;
    }
    for (const p of paras) {
      const el = document.createElement('p');
      el.textContent = p.trim();
      container.appendChild(el);
    }
  }

  async function loadInitialState() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
      if (resp?.ok) {
        settings = { ...DEFAULT_SETTINGS, ...(resp.settings || {}) };
        if (resp.ollama?.models?.length) {
          installedModels = resp.ollama.models;
        }
      }
    } catch {
      // Fallback to defaults
    }
    renderStyles();
  }

  function removeTriggerDot() {
    if (activeTriggerBtn) {
      activeTriggerBtn.remove();
      activeTriggerBtn = null;
    }
  }

  function closeContextMenu() {
    if (activeContextMenu) {
      activeContextMenu.remove();
      activeContextMenu = null;
    }
  }

  function clampPosition(x, y, el) {
    const rect = el.getBoundingClientRect();
    const w = rect.width || 220;
    const h = rect.height || 52;
    const maxX = Math.max(8, window.innerWidth - w - 10);
    const maxY = Math.max(8, window.innerHeight - h - 10);
    return {
      left: Math.min(Math.max(8, x), maxX),
      top: Math.min(Math.max(8, y), maxY),
    };
  }

  // --- PureRef Floating Card Factory (with Side-by-Side Split Compare) ---
  function createFloatingCard({ x, y, sourceText = '', imageBase64 = null }) {
    closeContextMenu();
    removeTriggerDot();

    const card = document.createElement('div');
    card.className = 'pr-card';
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;

    // Left side-by-side comparison pane (zero vertical squishing!)
    const sideEl = document.createElement('div');
    sideEl.className = 'pr-side';
    sideEl.textContent = sourceText;
    card.appendChild(sideEl);

    const body = document.createElement('div');
    body.className = 'pr-card-body muted compact';
    body.textContent = imageBase64 ? '识别中…' : '翻译中…';
    card.appendChild(body);

    const pill = document.createElement('div');
    pill.className = 'pr-hover-pill';

    const btnCopy = document.createElement('button');
    btnCopy.className = 'pr-pill-btn';
    btnCopy.textContent = '复制';
    pill.appendChild(btnCopy);

    const btnCompare = document.createElement('button');
    btnCompare.className = 'pr-pill-btn';
    btnCompare.textContent = '对照';
    pill.appendChild(btnCompare);

    const btnClose = document.createElement('button');
    btnClose.className = 'pr-pill-btn';
    btnClose.textContent = '×';
    pill.appendChild(btnClose);
    card.appendChild(pill);

    const toast = document.createElement('div');
    toast.className = 'pr-toast';
    card.appendChild(toast);

    let toastTimer = null;
    let currentTranslation = '';
    let currentSource = sourceText;
    let currentImage = imageBase64;
    let activeModelId = settings.model;
    const modelOutputs = new Map();
    let statusSummary = settings.model;
    let activePort = null;

    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('show'), 950);
    }

    function keepInBounds() {
      const curLeft = parseFloat(card.style.left) || x;
      const curTop = parseFloat(card.style.top) || y;
      const pos = clampPosition(curLeft, curTop, card);
      card.style.left = `${pos.left}px`;
      card.style.top = `${pos.top}px`;
    }

    function toggleSplitCompare() {
      const opening = !card.classList.contains('split');
      card.classList.toggle('split', opening);
      const curLeft = parseFloat(card.style.left) || x;
      if (opening) {
        card.style.left = `${Math.max(8, curLeft - 280)}px`;
      } else {
        card.style.left = `${curLeft + 280}px`;
      }
      requestAnimationFrame(keepInBounds);
    }

    async function copyTranslation() {
      if (!currentTranslation.trim()) return;
      try {
        await navigator.clipboard.writeText(currentTranslation.trim());
        showToast('✓ 已复制');
      } catch {
        showToast('复制失败');
      }
    }

    function destroyCard() {
      if (activePort) {
        try {
          activePort.disconnect();
        } catch {
          // ignore
        }
        activePort = null;
      }
      openCards.delete(cardApi);
      card.remove();
    }

    function runStream(overrideModel = null, overrideLang = null) {
      const targetModel = overrideModel || settings.model;
      activeModelId = targetModel;
      if (overrideModel && !overrideLang && modelOutputs.has(overrideModel)) {
        currentTranslation = modelOutputs.get(overrideModel);
        setEditorialContent(body, currentTranslation, false);
        showToast(overrideModel);
        return;
      }
      if (activePort) {
        try {
          activePort.disconnect();
        } catch {
          // ignore
        }
      }
      currentTranslation = '';
      setEditorialContent(body, currentImage && !currentSource ? '识别中…' : '翻译中…', true);

      const port = chrome.runtime.connect({ name: 'translate-stream' });
      activePort = port;

      port.onMessage.addListener((msg) => {
        if (msg.type === 'OCR_DONE') {
          currentSource = msg.text || '';
          sideEl.textContent = currentSource;
          if (currentSource) setEditorialContent(body, '翻译中…', true);
        } else if (msg.type === 'STATUS') {
          if (!currentTranslation) setEditorialContent(body, msg.text, true);
        } else if (msg.type === 'CHUNK') {
          currentTranslation += msg.chunk;
          setEditorialContent(body, currentTranslation, false);
          requestAnimationFrame(keepInBounds);
        } else if (msg.type === 'DONE') {
          currentTranslation = cleanTranslation(currentTranslation);
          const doneModel = msg.model || activeModelId;
          modelOutputs.set(doneModel, currentTranslation);
          setEditorialContent(body, currentTranslation, false);
          const m = msg.metrics || {};
          const parts = [doneModel];
          if (msg.ocrMs) parts.push(`OCR ${msg.ocrMs}ms`);
          if (m.totalMs) parts.push(`${(m.totalMs / 1000).toFixed(2)}s`);
          parts.push(msg.cpuOnly ? '纯CPU' : 'GPU');
          statusSummary = parts.join(' · ');
          requestAnimationFrame(keepInBounds);
        } else if (msg.type === 'ERROR') {
          setEditorialContent(body, `出错：${msg.error}`, true);
          requestAnimationFrame(keepInBounds);
        }
      });

      const payload =
        currentImage && !currentSource
          ? { type: 'TRANSLATE_IMAGE', imageBase64: currentImage }
          : { type: 'TRANSLATE_TEXT', text: currentSource };

      if (overrideModel) payload.model = overrideModel;
      if (overrideLang) payload.targetLang = overrideLang;
      port.postMessage(payload);
    }

    btnCopy.addEventListener('click', (e) => {
      e.stopPropagation();
      copyTranslation();
    });
    btnCompare.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSplitCompare();
    });
    btnClose.addEventListener('click', (e) => {
      e.stopPropagation();
      destroyCard();
    });

    // PureRef Drag Anywhere + Middle-Click Close + Double-Click Copy
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    body.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        destroyCard();
        return;
      }
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = parseFloat(card.style.left) || 0;
      origTop = parseFloat(card.style.top) || 0;
      e.preventDefault();
    });

    const onMouseMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      if (moved) {
        card.style.left = `${origLeft + dx}px`;
        card.style.top = `${origTop + dy}px`;
      }
    };
    const onMouseUp = () => {
      dragging = false;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    body.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      copyTranslation();
    });

    card.addEventListener(
      'wheel',
      async (e) => {
        if (!e.ctrlKey && !e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.deltaY < 0 ? 1 : -1;
        if (e.ctrlKey) {
          const next = Math.max(12, Math.min(24, (settings.fontSize || 14) + step));
          settings.fontSize = next;
          renderStyles();
          showToast(`字号 ${next}px`);
          await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { fontSize: next } });
        } else if (e.altKey) {
          const next = Math.round(Math.max(0.45, Math.min(1, (settings.opacity ?? 0.96) + step * 0.05)) * 100) / 100;
          settings.opacity = next;
          renderStyles();
          showToast(`透明度 ${Math.round(next * 100)}%`);
          await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { opacity: next } });
        }
      },
      { passive: false }
    );

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCardMenu(e.clientX, e.clientY, {
        statusSummary,
        copyTranslation,
        toggleCompare: toggleSplitCompare,
        isSplit: card.classList.contains('split'),
        retranslate: (m, l) => runStream(m, l),
        closeSelf: destroyCard,
        showToast,
      });
    });

    const cardApi = {
      destroy: () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        destroyCard();
      },
    };
    openCards.add(cardApi);

    layer.appendChild(card);
    requestAnimationFrame(keepInBounds);
    runStream();
    return cardApi;
  }

  function openCardMenu(x, y, api) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'pr-menu';

    const head = document.createElement('div');
    head.className = 'pr-menu-head';
    head.textContent = api.statusSummary;
    menu.appendChild(head);

    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'pr-menu-sep';
      menu.appendChild(sep);
    };

    const addItem = (label, rightHint, onClick) => {
      const el = document.createElement('div');
      el.className = 'pr-menu-item';
      const lSpan = document.createElement('span');
      lSpan.textContent = label;
      el.appendChild(lSpan);
      if (rightHint) {
        const rSpan = document.createElement('span');
        rSpan.style.opacity = '0.6';
        rSpan.style.fontSize = '11px';
        rSpan.textContent = rightHint;
        el.appendChild(rSpan);
      }
      el.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        await onClick();
      });
      menu.appendChild(el);
    };

    addSep();
    addItem('复制译文', '双击', api.copyTranslation);
    addItem(api.isSplit ? '收起左右对照' : '并排对照原文', '', api.toggleCompare);
    addSep();

    for (const m of installedModels.slice(0, 5)) {
      const active = m === settings.model;
      addItem(`${active ? '● ' : '○ '}${m}`, active ? '当前' : '切换重译', async () => {
        settings.model = m;
        await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { model: m } });
        api.retranslate(m, null);
      });
    }

    addSep();
    addItem(
      settings.cpuOnly ? '● 纯 CPU 模式（不占显存）' : '○ 纯 CPU 模式（不占显存）',
      '',
      async () => {
        settings.cpuOnly = !settings.cpuOnly;
        await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { cpuOnly: settings.cpuOnly } });
        api.showToast(settings.cpuOnly ? '已切纯 CPU' : '已切 GPU 加速');
      }
    );
    addItem(
      settings.theme === 'light' ? '切换为暗灰极简风' : '切换为温润纸白风',
      '',
      async () => {
        settings.theme = settings.theme === 'light' ? 'dark' : 'light';
        renderStyles();
        await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { theme: settings.theme } });
      }
    );
    addSep();
    addItem('释放 Ollama 显存', '', async () => {
      const r = await chrome.runtime.sendMessage({ type: 'UNLOAD_VRAM' });
      api.showToast(r?.count ? `已释放 ${r.count} 个模型` : '当前无常驻模型');
    });
    addItem('关闭全部卡片', '', () => {
      for (const c of Array.from(openCards)) c.destroy();
    });
    addItem('关闭此卡片', '中键', api.closeSelf);

    layer.appendChild(menu);
    const pos = clampPosition(x, y, menu);
    menu.style.left = `${pos.left}px`;
    menu.style.top = `${pos.top}px`;
    activeContextMenu = menu;
  }

  // =========================================================================
  // Immersive-Translate-Style Scroll-Ahead Bilingual Engine
  // - IntersectionObserver with ~2.2 viewports downward lookahead
  // - MutationObserver for SPA / infinite scroll pages
  // - Dynamic viewport-distance priority queue + LRU page cache
  // - Smart skip for code/nav/already-Chinese text + inline retry chip
  // =========================================================================
  const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, li, blockquote, dd, figcaption, td';
  const SKIP_ANCESTOR_SELECTOR =
    'pre, code, kbd, samp, script, style, noscript, nav, header, footer, aside, button, textarea, input, select, svg, .katex, .MathJax, [contenteditable="true"], #puretranslate-host';

  const bilingualEngine = {
    active: false,
    io: null,
    mo: null,
    observed: new WeakSet(),
    queued: new WeakSet(),
    pendingQueue: [],
    inFlight: 0,
    maxConcurrency: 2,
    translatedCount: 0,
    activePorts: new Set(),
    cache: new Map(), // key: `${model}|${targetLang}|${text}` -> translatedText
    hudEl: null,
    hudDot: null,
    hudText: null,

    cacheKey(text) {
      return `${settings.model}|${settings.targetLang}|${text}`;
    },

    isEligible(el) {
      if (!(el instanceof Element)) return false;
      if (this.observed.has(el)) return false;
      if (el.closest(SKIP_ANCESTOR_SELECTOR)) return false;
      if (el.querySelector('.local-pr-bilingual-line')) return false;
      // Skip containers that wrap other block children to avoid duplicate nested translations
      if (el.tagName === 'LI' && el.querySelector('p, blockquote')) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 12) return false;
      const text = this.extractOriginalText(el);
      if (text.length < 10 || text.length > 2200) return false;
      if (isNoiseSelection(text)) return false;
      // When auto or zh target, skip blocks that are already pure Chinese
      if ((settings.targetLang === 'auto' || settings.targetLang === 'zh') && isPredominantlyChinese(text)) {
        return false;
      }
      return true;
    },

    extractOriginalText(el) {
      // Read text excluding any injected bilingual span
      let out = '';
      for (const node of el.childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && node.classList?.contains('local-pr-bilingual-line')) {
          continue;
        }
        out += node.textContent || '';
      }
      return out.replace(/\s+/g, ' ').trim();
    },

    ensureHud() {
      if (this.hudEl) return;
      const hud = document.createElement('div');
      hud.className = 'bilingual-hud';
      const dot = document.createElement('span');
      dot.className = 'bilingual-hud-dot';
      const txt = document.createElement('span');
      txt.textContent = '双语随滚翻译中';
      const btn = document.createElement('button');
      btn.className = 'bilingual-hud-close';
      btn.title = '关闭双语翻译 (Alt+B)';
      btn.textContent = '×';
      btn.addEventListener('click', () => this.stop());
      hud.append(dot, txt, btn);
      layer.appendChild(hud);
      this.hudEl = hud;
      this.hudDot = dot;
      this.hudText = txt;
    },

    updateHud() {
      if (!this.hudEl) return;
      const busy = this.inFlight > 0 || this.pendingQueue.length > 0;
      this.hudDot.classList.toggle('busy', busy);
      if (busy) {
        this.hudText.textContent = `双语翻译 · 已译 ${this.translatedCount} · 队列 ${this.pendingQueue.length + this.inFlight}`;
      } else {
        this.hudText.textContent = `双语随滚 · 已译 ${this.translatedCount} 段`;
      }
    },

    observeSubtree(root) {
      if (!this.active || !this.io || !(root instanceof Element)) return;
      const list = root.matches?.(BLOCK_SELECTOR)
        ? [root, ...root.querySelectorAll(BLOCK_SELECTOR)]
        : Array.from(root.querySelectorAll(BLOCK_SELECTOR));

      for (const el of list) {
        if (this.isEligible(el)) {
          this.observed.add(el);
          this.io.observe(el);
        }
      }
    },

    enqueue(el) {
      if (!this.active || this.queued.has(el) || !el.isConnected) return;
      const text = this.extractOriginalText(el);
      if (!text) return;
      this.queued.add(el);
      this.pendingQueue.push({ el, text });
      this.updateHud();
      this.pump();
    },

    pickClosestItem() {
      // Prioritize paragraphs closest to (or inside) the user's current viewport!
      const vh = window.innerHeight;
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let i = 0; i < this.pendingQueue.length; i++) {
        const { el } = this.pendingQueue[i];
        if (!el.isConnected) return i;
        const r = el.getBoundingClientRect();
        let dist = 0;
        if (r.bottom < 0) dist = -r.bottom + 2000; // Already scrolled past -> lower priority
        else if (r.top > vh) dist = r.top - vh;    // Below viewport -> translate in scroll order
        else dist = Math.max(0, r.top) * 0.1;      // Currently on screen -> top priority!
        if (dist < bestScore) {
          bestScore = dist;
          bestIdx = i;
        }
      }
      return bestIdx;
    },

    pump() {
      while (this.active && this.inFlight < this.maxConcurrency && this.pendingQueue.length > 0) {
        const idx = this.pickClosestItem();
        const item = this.pendingQueue.splice(idx, 1)[0];
        if (!item.el.isConnected) continue;
        this.translateBlock(item);
      }
      this.updateHud();
    },

    async translateBlock(item) {
      const { el, text } = item;
      const key = this.cacheKey(text);

      // Inject placeholder in rAF for smooth rendering
      const line = await new Promise((resolve) =>
        requestAnimationFrame(() => {
          let existing = el.querySelector(':scope > .local-pr-bilingual-line');
          if (!existing) {
            existing = document.createElement('span');
            existing.className = 'local-pr-bilingual-line loading';
            existing.textContent = '…';
            el.appendChild(existing);
          }
          resolve(existing);
        })
      );

      // Instant cache hit!
      if (this.cache.has(key)) {
        line.classList.remove('loading');
        line.textContent = this.cache.get(key);
        this.translatedCount += 1;
        this.updateHud();
        return;
      }

      this.inFlight += 1;
      this.updateHud();

      try {
        await new Promise((resolve) => {
          const port = chrome.runtime.connect({ name: 'translate-stream' });
          this.activePorts.add(port);
          let acc = '';
          let settled = false;

          const finish = () => {
            if (settled) return;
            settled = true;
            this.activePorts.delete(port);
            try {
              port.disconnect();
            } catch {
              // ignore
            }
            resolve();
          };

          port.onDisconnect.addListener(finish);
          port.onMessage.addListener((msg) => {
            if (!this.active || !line.isConnected) {
              finish();
              return;
            }
            if (msg.type === 'CHUNK') {
              if (!acc) line.classList.remove('loading');
              acc += msg.chunk;
              line.textContent = panguSpacing(acc);
            } else if (msg.type === 'DONE') {
              const finalTxt = cleanTranslation(acc);
              line.classList.remove('loading');
              line.textContent = finalTxt;
              if (finalTxt) {
                this.cache.set(key, finalTxt);
                this.translatedCount += 1;
              }
              finish();
            } else if (msg.type === 'ERROR') {
              line.classList.remove('loading');
              line.textContent = '翻译失败';
              const retryBtn = document.createElement('span');
              retryBtn.className = 'local-pr-bilingual-retry';
              retryBtn.textContent = '↻ 重试';
              retryBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                line.classList.add('loading');
                line.textContent = '…';
                this.translateBlock(item);
              });
              line.appendChild(retryBtn);
              finish();
            }
          });

          port.postMessage({ type: 'TRANSLATE_TEXT', text });
        });
      } finally {
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.updateHud();
        if (this.active) this.pump();
      }
    },

    start() {
      if (this.active) return;
      ensureBilingualStyle();
      this.active = true;
      this.observed = new WeakSet();
      this.queued = new WeakSet();
      this.pendingQueue = [];
      this.translatedCount = 0;
      this.ensureHud();
      this.updateHud();

      // Look ahead ~2.2 screens below and ~1.2 screens above the viewport!
      this.io = new IntersectionObserver(
        (entries) => {
          if (!this.active) return;
          for (const entry of entries) {
            if (entry.isIntersecting) {
              this.io.unobserve(entry.target);
              this.enqueue(entry.target);
            }
          }
        },
        {
          root: null,
          rootMargin: '120% 0px 220% 0px',
          threshold: 0.01,
        }
      );

      this.observeSubtree(document.body);

      // Watch for dynamically appended content (infinite scroll / SPA navigation)
      this.mo = new MutationObserver((mutations) => {
        if (!this.active) return;
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE && !node.classList?.contains('local-pr-bilingual-line')) {
              this.observeSubtree(node);
            }
          }
        }
      });
      this.mo.observe(document.body, { childList: true, subtree: true });
    },

    stop() {
      this.active = false;
      if (this.io) {
        this.io.disconnect();
        this.io = null;
      }
      if (this.mo) {
        this.mo.disconnect();
        this.mo = null;
      }
      for (const port of this.activePorts) {
        try {
          port.disconnect();
        } catch {
          // ignore
        }
      }
      this.activePorts.clear();
      this.pendingQueue = [];
      this.inFlight = 0;
      if (this.hudEl) {
        this.hudEl.remove();
        this.hudEl = null;
      }
      for (const node of document.querySelectorAll('.local-pr-bilingual-line')) {
        node.remove();
      }
    },

    toggle() {
      if (this.active) this.stop();
      else this.start();
    },
  };

  // --- Single Paragraph Toggle (Alt+D) ---
  function toggleBilingualOnElement(el) {
    ensureBilingualStyle();
    const existing = el.querySelector(':scope > .local-pr-bilingual-line');
    if (existing) {
      existing.remove();
      return;
    }
    const text = bilingualEngine.extractOriginalText(el);
    if (!text) return;

    const line = document.createElement('span');
    line.className = 'local-pr-bilingual-line loading';
    line.textContent = '翻译中…';
    el.appendChild(line);

    const key = bilingualEngine.cacheKey(text);
    if (bilingualEngine.cache.has(key)) {
      line.classList.remove('loading');
      line.textContent = bilingualEngine.cache.get(key);
      return;
    }

    const port = chrome.runtime.connect({ name: 'translate-stream' });
    let acc = '';
    port.onMessage.addListener((msg) => {
      if (msg.type === 'CHUNK') {
        if (!acc) line.classList.remove('loading');
        acc += msg.chunk;
        line.textContent = panguSpacing(acc);
      } else if (msg.type === 'DONE') {
        const finalTxt = cleanTranslation(acc);
        line.classList.remove('loading');
        line.textContent = finalTxt;
        if (finalTxt) bilingualEngine.cache.set(key, finalTxt);
      } else if (msg.type === 'ERROR') {
        line.classList.remove('loading');
        line.textContent = `[翻译失败: ${msg.error}]`;
      }
    });
    port.postMessage({ type: 'TRANSLATE_TEXT', text });
  }

  // --- Selection Trigger ---
  document.addEventListener('mousemove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    lastHoverElement = e.target;
  });

  document.addEventListener('mousedown', (e) => {
    if (e.target !== host) {
      closeContextMenu();
      removeTriggerDot();
    }
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0 || e.target === host) return;
    const curHost = location.hostname || '';
    if (Array.isArray(settings.disabledHosts) && curHost && settings.disabledHosts.includes(curHost)) {
      removeTriggerDot();
      return;
    }
    setTimeout(() => {
      const sel = window.getSelection();
      const text = (sel ? sel.toString() : '').trim();
      if (!text || text.length < 2 || text.length > 4000 || isNoiseSelection(text)) {
        removeTriggerDot();
        return;
      }
      const anchorX = e.clientX + 10;
      const anchorY = e.clientY + 12;

      if (settings.instantSelect) {
        createFloatingCard({ x: anchorX, y: anchorY, sourceText: text });
        return;
      }

      removeTriggerDot();
      const dot = document.createElement('button');
      dot.className = 'trigger-dot';
      dot.textContent = '译';
      dot.title = '点击本地翻译 (Alt+T)';
      dot.style.left = `${Math.min(window.innerWidth - 36, anchorX)}px`;
      dot.style.top = `${Math.min(window.innerHeight - 36, anchorY)}px`;
      dot.addEventListener('mousedown', (ev) => ev.stopPropagation());
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        createFloatingCard({ x: anchorX, y: anchorY, sourceText: text });
      });
      layer.appendChild(dot);
      activeTriggerBtn = dot;
    }, 10);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeContextMenu();
      removeTriggerDot();
      const cards = Array.from(openCards);
      if (cards.length > 0) {
        cards[cards.length - 1].destroy();
      }
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 't') {
      const selText = (window.getSelection()?.toString() || '').trim();
      const text = selText || findParagraphText(lastHoverElement);
      if (text) {
        e.preventDefault();
        createFloatingCard({ x: lastPointer.x + 12, y: lastPointer.y + 12, sourceText: text });
      }
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
      const block = findParagraphElement(lastHoverElement);
      if (block) {
        e.preventDefault();
        toggleBilingualOnElement(block);
      }
    }
  });

  function findParagraphElement(node) {
    let cur = node instanceof Element ? node : node?.parentElement;
    while (cur && cur !== document.body) {
      if (/^(P|H1|H2|H3|H4|LI|BLOCKQUOTE|TD|TH|FIGCAPTION|DD)$/.test(cur.tagName)) {
        const txt = bilingualEngine.extractOriginalText(cur);
        if (txt.length >= 6 && txt.length <= 2500) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function findParagraphText(node) {
    const el = findParagraphElement(node);
    return el ? bilingualEngine.extractOriginalText(el) : '';
  }

  // --- In-Page Snip Capture Overlay (Alt+S) ---
  async function startInPageSnip() {
    removeTriggerDot();
    closeContextMenu();

    const resp = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' });
    if (!resp?.ok || !resp.dataUrl) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'snip-backdrop';
    const hint = document.createElement('div');
    hint.className = 'snip-hint';
    hint.textContent = '拖动框选网页任意区域进行本地翻译 · Esc / 右键取消';
    const box = document.createElement('div');
    box.className = 'snip-box';
    box.style.display = 'none';

    backdrop.appendChild(hint);
    backdrop.appendChild(box);
    layer.appendChild(backdrop);

    let sx = 0;
    let sy = 0;
    let active = false;

    const cleanup = () => {
      backdrop.remove();
      window.removeEventListener('keydown', onKey);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') cleanup();
    };
    window.addEventListener('keydown', onKey);

    backdrop.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      cleanup();
    });

    backdrop.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) {
        cleanup();
        return;
      }
      active = true;
      sx = ev.clientX;
      sy = ev.clientY;
      box.style.display = 'block';
      box.style.left = `${sx}px`;
      box.style.top = `${sy}px`;
      box.style.width = '0px';
      box.style.height = '0px';
    });

    backdrop.addEventListener('mousemove', (ev) => {
      if (!active) return;
      const x = Math.min(sx, ev.clientX);
      const y = Math.min(sy, ev.clientY);
      const w = Math.abs(ev.clientX - sx);
      const h = Math.abs(ev.clientY - sy);
      box.style.left = `${x}px`;
      box.style.top = `${y}px`;
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
    });

    backdrop.addEventListener('mouseup', async (ev) => {
      if (!active) return;
      active = false;
      const x = Math.min(sx, ev.clientX);
      const y = Math.min(sy, ev.clientY);
      const w = Math.abs(ev.clientX - sx);
      const h = Math.abs(ev.clientY - sy);
      cleanup();

      if (w < 10 || h < 10) return;

      const img = new Image();
      img.src = resp.dataUrl;
      await img.decode();

      const scaleX = img.naturalWidth / window.innerWidth;
      const scaleY = img.naturalHeight / window.innerHeight;
      const cw = Math.max(1, Math.round(w * scaleX));
      const ch = Math.max(1, Math.round(h * scaleY));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, Math.round(x * scaleX), Math.round(y * scaleY), cw, ch, 0, 0, cw, ch);
      const base64 = canvas.toDataURL('image/png').split(',')[1];
      createFloatingCard({ x, y: y + h + 8, imageBase64: base64 });
    });
  }

  // --- Listen to Messages from Service Worker / Popup ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings };
      renderStyles();
      if (document.getElementById('puretranslate-bilingual-style')) ensureBilingualStyle();
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_TRANSLATE_SELECTION' && msg.text) {
      createFloatingCard({ x: lastPointer.x + 12, y: lastPointer.y + 12, sourceText: msg.text });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_START_SNIP') {
      startInPageSnip();
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_TOGGLE_BILINGUAL_PAGE') {
      bilingualEngine.toggle();
      sendResponse({ ok: true, active: bilingualEngine.active });
      return;
    }
    if (msg.type === 'CMD_CLEAR_ALL') {
      for (const c of Array.from(openCards)) c.destroy();
      bilingualEngine.stop();
      sendResponse({ ok: true });
      return;
    }
  });

  loadInitialState();
})();
