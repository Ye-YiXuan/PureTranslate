(() => {
  if (window.__SCILOCALTRANSLATE_LOADED__) return;
  window.__SCILOCALTRANSLATE_LOADED__ = true;

  const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
  const SVG_NS = 'http://www.w3.org/2000/svg';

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
    citationMode: 'hide',
    renderMarkdown: true,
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
  let lastContextImageEl = null;
  let activeTriggerBtn = null;
  let openCards = new Set();
  let activeContextMenu = null;
  let activeSubmenu = null;
  let activeMenuBackdrop = null;
  let activeInputPill = null;
  let activeHoverImgPill = null;
  let hoveredImageEl = null;
  let hoverImgHideTimer = null;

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
    return settings.renderMarkdown !== false || settings.panguSpacing === false ? s : panguSpacing(s);
  }

  // --- Academic Citation Filter + Offline Native MathML + Safe DOM Markdown ---
  const NON_AUTHOR_PREFIX_RE = /^(?:Fig(?:ure)?|Table|Tab|Eq(?:uation)?|Section|Sec|Chapter|Ch|Appendix|Model|Dataset|Version|Release|Step|Case|Group|Phase|Stage|Sample|Run|Test|Trial|Part|Line|Page|Vol|No|图|表|式|公式|第\d|模型|数据集)\b/i;
  const NAME_CHAR = "[A-Za-z\\u00C0-\\u024F\\u1E00-\\u1EFF\\u0300-\\u036F\\u02B0-\\u02FF\\u00A8\\u00B4\\u00B8'\\-\\u2019.]";
  const NAME_START = '[A-Z\\u00C0-\\u024F\\u1E00-\\u1EFF]';
  const AUTHOR_YEAR_SEG_RE = new RegExp(
    "^(?:(?:see|cf\\.?|e\\.g\\.?,?|i\\.e\\.?,?|for\\s+example,?|also|reviewed\\s+in|adapted\\s+from|cited\\s+in|如|见|参见)\\s+)*" +
      `(?:${NAME_START}${NAME_CHAR}+` +
      `(?:\\s+(?:van|von|de|del|della|da|di|le|la|du|al|el|bin|st\\.?|der|den|ter|ten)\\s+${NAME_START}${NAME_CHAR}+|\\s+${NAME_START}${NAME_CHAR}+){0,3}` +
      `(?:\\s*(?:et\\s+al\\.?|(?:&|and|und|et)\\s+${NAME_START}${NAME_CHAR}+(?:\\s+${NAME_START}${NAME_CHAR}+){0,2}))?` +
      `|[\\u4e00-\\u9fff]{2,4}(?:等|(?:与|和|、)[\\u4e00-\\u9fff]{2,4})?)` +
      "[,，]?\\s*(?:19|20)\\d{2}[a-z]?(?:\\s*[,，;；]\\s*(?:(?:19|20)\\d{2}[a-z]?|[a-z]|pp?\\.?\\s*\\d+(?:\\s*[-–—]\\s*\\d+)?))*$"
  );

  function findCitations(text) {
    const s = String(text || '');
    if (!s) return [];
    const hits = [];
    const addHit = (start, end, raw, kind) => {
      if (end <= start) return;
      for (const h of hits) if (start < h.end && end > h.start) return;
      hits.push({ start, end, raw, kind });
    };
    let m;
    const bracketRe = /[\[【［]([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?(?:\s*[,，;；]\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)[\]】］]/g;
    while ((m = bracketRe.exec(s)) !== null) {
      if (m.index > 0 && /(?:^|[^A-Za-z])[A-Za-z]{1,2}$/.test(s.slice(Math.max(0, m.index - 4), m.index))) continue;
      addHit(m.index, m.index + m[0].length, m[0], 'bracket');
    }
    const parenRe = /[(（]([^()（）]{4,900})[)）]/g;
    while ((m = parenRe.exec(s)) !== null) {
      const inner = m[1].trim();
      if (!/(?:19|20)\d{2}/.test(inner)) continue;
      const parts = inner.split(/\s*[;；]\s*/).filter(Boolean);
      if (parts.length && parts.every((pt) => {
        const norm = pt.replace(/[\u02C7\u02CA\u02CB\u02C6\u02DC\u00B4\u00A8\u00B8]/g, '').replace(/\s+/g, ' ').trim();
        return norm && !NON_AUTHOR_PREFIX_RE.test(norm) && AUTHOR_YEAR_SEG_RE.test(norm);
      })) {
        addHit(m.index, m.index + m[0].length, m[0], 'author-year');
      }
    }
    const uniSupRe = /([.,;:!?。，；：！？)）]|(?<![A-Za-z0-9])[A-Za-z]{4,}|[\u4e00-\u9fff])([¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹,，⁻–-]*)(?![A-Za-z0-9⁰¹²³⁴⁵⁶⁷⁸⁹])/g;
    while ((m = uniSupRe.exec(s)) !== null) {
      addHit(m.index + m[1].length, m.index + m[0].length, m[2], 'superscript');
    }
    hits.sort((a, b) => a.start - b.start);
    return hits;
  }

  function extractLatexFormulas(text) {
    const scan = String(text || '').replace(/```[\s\S]*?```/g, '');
    const out = [];
    const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$/g;
    let m;
    while ((m = re.exec(scan)) !== null) {
      const raw = (m[1] || m[2] || m[3] || m[4] || '').trim();
      if (!raw) continue;
      if (m[4] && (/^\d[\d,.]*\s+(?:to|and|or|-|–|—|至|到)\s+\d/i.test(raw) || /^\d[\d,.]*\s+[A-Za-z]{2,}/.test(raw))) continue;
      out.push(m[1] || m[2] ? `$$${raw}$$` : `$${raw}$`);
    }
    return out;
  }

  const LATEX_SYM = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
    theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
    rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    times: '×', cdot: '·', pm: '±', mp: '∓', div: '÷', circ: '∘', oplus: '⊕', otimes: '⊗',
    leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝',
    in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅',
    forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
    to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⇒', iff: '⇔',
    infty: '∞', partial: '∂', nabla: '∇', prime: '′', degree: '°', ldots: '…', cdots: '⋯', dots: '…',
    sum: '∑', prod: '∏', int: '∫', iint: '∬', oint: '∮', bigcup: '⋃', bigcap: '⋂',
    langle: '⟨', rangle: '⟩', mid: '|', Vert: '‖', '|': '‖', '{': '{', '}': '}', '%': '%', '&': '&', '_': '_',
    ',': '\u2009', ';': '\u2005', ':': '\u2005', '!': '', ' ': '\u00A0', quad: '\u2001', qquad: '\u2001\u2001',
  };
  const LATEX_FN = new Set(['sin','cos','tan','log','ln','exp','lim','max','min','sup','inf','arg','argmin','argmax','det','Pr','softmax','tanh','Re','Im','tr']);
  const BIG_OPS = new Set(['∑','∏','⋃','⋂','lim','max','min','sup','inf','argmax','argmin']);
  const ACCENTS = { hat: '^', widehat: '^', bar: '¯', overline: '¯', tilde: '~', widetilde: '~', vec: '→', dot: '˙', ddot: '¨' };
  const BB_MAP = { C: 'ℂ', E: '𝔼', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' };

  function latexToMathML(rawLatex, displayMode = false) {
    const mk = (tag, txt, attrs) => {
      const n = document.createElementNS(MATHML_NS, tag);
      if (txt !== undefined && txt !== null) n.textContent = txt;
      if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const mathEl = mk('math', null, displayMode ? { display: 'block' } : null);
    try {
      const src = String(rawLatex || '').trim();
      const toks = [];
      for (let i = 0; i < src.length; ) {
        const ch = src[i];
        if (/\s/.test(ch)) { i++; continue; }
        if (ch === '\\') {
          if (src[i + 1] === '\\') { toks.push({ t: 'rowsep', v: '\\\\' }); i += 2; continue; }
          let j = i + 1;
          if (j < src.length && /[A-Za-z]/.test(src[j])) {
            while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
            toks.push({ t: 'cmd', v: src.slice(i + 1, j) }); i = j;
          } else if (j < src.length) {
            toks.push({ t: 'cmd', v: src[j] }); i = j + 1;
          } else i++;
          continue;
        }
        if ('{}_^&'.includes(ch)) { toks.push({ t: ch, v: ch }); i++; continue; }
        if (/[0-9]/.test(ch)) { let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++; toks.push({ t: 'num', v: src.slice(i, j) }); i = j; continue; }
        if (/[A-Za-z]/.test(ch)) { toks.push({ t: 'id', v: ch }); i++; continue; }
        toks.push({ t: 'op', v: ch }); i++;
      }
      let pos = 0;
      const peek = () => toks[pos] || null;
      const next = () => toks[pos++] || null;
      const readRaw = () => {
        const tok = peek();
        if (!tok) return '';
        if (tok.t === '{') {
          next();
          let d = 1; const parts = [];
          while (pos < toks.length && d > 0) {
            const c = next();
            if (c.t === '{') d++;
            else if (c.t === '}') { if (--d === 0) break; }
            else parts.push(c.t === 'cmd' ? (LATEX_SYM[c.v] || c.v) : c.v);
          }
          return parts.join('');
        }
        next();
        return tok.v;
      };
      const parseAtom = () => {
        const tok = peek();
        if (!tok) return mk('mrow');
        if (tok.t === '{') {
          next();
          const arr = parseSeq('}');
          if (peek()?.t === '}') next();
          if (arr.length === 1) return arr[0];
          const r = mk('mrow'); arr.forEach((x) => r.appendChild(x)); return r;
        }
        if (tok.t === 'num') { next(); return mk('mn', tok.v); }
        if (tok.t === 'id') { next(); return mk('mi', tok.v); }
        if (tok.t === 'op') { next(); return mk('mo', tok.v); }
        if (tok.t === 'cmd') {
          next(); const cmd = tok.v;
          if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
            const el = mk('mfrac'); el.appendChild(parseAtom()); el.appendChild(parseAtom()); return el;
          }
          if (cmd === 'sqrt') {
            let rootIdx = null;
            if (peek()?.t === 'op' && peek().v === '[') {
              next(); const idxArr = [];
              while (peek() && !(peek().t === 'op' && peek().v === ']')) idxArr.push(parseItem());
              if (peek()?.v === ']') next();
              rootIdx = idxArr.length === 1 ? idxArr[0] : (() => { const r = mk('mrow'); idxArr.forEach((x) => r.appendChild(x)); return r; })();
            }
            const body = parseAtom();
            if (rootIdx) { const el = mk('mroot'); el.appendChild(body); el.appendChild(rootIdx); return el; }
            const el = mk('msqrt'); el.appendChild(body); return el;
          }
          if (cmd === 'text' || cmd === 'textrm' || cmd === 'mbox' || cmd === 'operatorname') {
            return mk(cmd === 'operatorname' ? 'mi' : 'mtext', readRaw(), cmd === 'operatorname' ? { mathvariant: 'normal' } : null);
          }
          if (['mathrm','mathbf','boldsymbol','bm','mathit','mathcal'].includes(cmd)) {
            const inner = parseAtom();
            inner.setAttribute('mathvariant', cmd === 'mathrm' ? 'normal' : cmd === 'mathbf' ? 'bold' : cmd === 'mathcal' ? 'script' : 'bold-italic');
            return inner;
          }
          if (cmd === 'mathbb') {
            return mk('mi', readRaw().split('').map((c) => BB_MAP[c] || c).join(''), { mathvariant: 'normal' });
          }
          if (ACCENTS[cmd]) {
            const ov = mk('mover', null, { accent: 'true' }); ov.appendChild(parseAtom()); ov.appendChild(mk('mo', ACCENTS[cmd])); return ov;
          }
          if (cmd === 'left') {
            const ot = next(); const os = ot ? (ot.t === 'cmd' ? (LATEX_SYM[ot.v] || ot.v) : ot.v) : '(';
            const inner = parseSeq('right'); let cs = ')';
            if (peek()?.t === 'cmd' && peek().v === 'right') { next(); const ct = next(); if (ct) cs = ct.t === 'cmd' ? (LATEX_SYM[ct.v] || ct.v) : ct.v; }
            const r = mk('mrow');
            if (os !== '.') r.appendChild(mk('mo', os, { stretchy: 'true' }));
            inner.forEach((x) => r.appendChild(x));
            if (cs !== '.') r.appendChild(mk('mo', cs, { stretchy: 'true' }));
            return r;
          }
          if (cmd === 'begin') {
            const env = readRaw();
            const tbl = mk('mtable'); let tr = mk('mtr'); let td = mk('mtd');
            while (pos < toks.length) {
              const p = peek();
              if (p.t === 'cmd' && p.v === 'end') { next(); readRaw(); break; }
              if (p.t === 'rowsep') { next(); tr.appendChild(td); tbl.appendChild(tr); tr = mk('mtr'); td = mk('mtd'); continue; }
              if (p.t === '&') { next(); tr.appendChild(td); td = mk('mtd'); continue; }
              td.appendChild(parseItem());
            }
            tr.appendChild(td); tbl.appendChild(tr);
            const f = { pmatrix: ['(',')'], bmatrix: ['[',']'], Bmatrix: ['{','}'], vmatrix: ['|','|'], cases: ['{',''] }[env];
            if (!f) return tbl;
            const r = mk('mrow');
            if (f[0]) r.appendChild(mk('mo', f[0], { stretchy: 'true' }));
            r.appendChild(tbl);
            if (f[1]) r.appendChild(mk('mo', f[1], { stretchy: 'true' }));
            return r;
          }
          if (['displaystyle','textstyle','limits','nolimits'].includes(cmd)) return mk('mrow');
          if (LATEX_FN.has(cmd)) return mk('mi', cmd, { mathvariant: 'normal' });
          if (Object.prototype.hasOwnProperty.call(LATEX_SYM, cmd)) {
            const sym = LATEX_SYM[cmd];
            return mk(/^[α-ωΑ-Ωϵϑϕ]$/.test(sym) ? 'mi' : 'mo', sym);
          }
          return mk('mi', cmd);
        }
        next(); return mk('mo', tok.v);
      };
      const parseItem = () => {
        let base = parseAtom(); let sub = null; let sup = null;
        while (peek() && (peek().t === '_' || peek().t === '^')) {
          const k = next().t; const a = parseAtom();
          if (k === '_') sub = a; else sup = a;
        }
        if (sub || sup) {
          const uo = displayMode && BIG_OPS.has((base.textContent || '').trim());
          const el = mk(sub && sup ? (uo ? 'munderover' : 'msubsup') : sub ? (uo ? 'munder' : 'msub') : (uo ? 'mover' : 'msup'));
          el.appendChild(base); if (sub) el.appendChild(sub); if (sup) el.appendChild(sup);
          base = el;
        }
        return base;
      };
      const parseSeq = (stop) => {
        const out = [];
        while (pos < toks.length) {
          const p = peek();
          if (stop === '}' && p.t === '}') break;
          if (stop === 'right' && p.t === 'cmd' && p.v === 'right') break;
          if (p.t === 'cmd' && p.v === 'end') break;
          if (p.t === 'rowsep' || p.t === '&') break;
          out.push(parseItem());
        }
        return out;
      };
      parseSeq(null).forEach((n) => mathEl.appendChild(n));
    } catch {
      mathEl.appendChild(mk('mtext', String(rawLatex || '')));
    }
    return mathEl;
  }

  function appendProseWithCitations(parent, rawText) {
    if (!rawText) return;
    const mode = settings.citationMode || 'hide';
    const fmt = (s) => (settings.panguSpacing === false ? s : panguSpacing(s));
    if (mode === 'keep') { parent.appendChild(document.createTextNode(fmt(rawText))); return; }
    const hits = findCitations(rawText);
    if (!hits.length) { parent.appendChild(document.createTextNode(fmt(rawText))); return; }
    let pos = 0;
    for (const h of hits) {
      let before = rawText.slice(pos, h.start);
      if (mode === 'hide') {
        if (/[.,;:!?。，；：！？)）]/.test(rawText[h.end] || '')) before = before.replace(/[ \t]+$/, '');
        if (before) parent.appendChild(document.createTextNode(fmt(before)));
      } else {
        if (before) parent.appendChild(document.createTextNode(fmt(before)));
        const sup = document.createElement('sup');
        sup.className = 'pr-cite';
        sup.title = `参考文献引用: ${h.raw}`;
        sup.textContent = h.raw.length > 18 ? `${h.raw.slice(0, 16)}…)` : h.raw;
        parent.appendChild(sup);
      }
      pos = h.end;
    }
    const tail = rawText.slice(pos);
    if (tail) parent.appendChild(document.createTextNode(fmt(tail)));
  }

  function renderInlineRich(parent, text) {
    const s = String(text || '');
    const re = /(`[^`\n]+`)|(\\\((.+?)\\\))|(\$(?!\s)(?:\\.|[^$\n])+?(?<!\s)\$)|(\*\*\*([^*\n]+?)\*\*\*)|(\*\*([^*\n]+?)\*\*)|(__([^_\n]+?)__)|(\*([^*\n]+?)\*)|(~~([^~\n]+?)~~)/g;
    let last = 0; let m;
    while ((m = re.exec(s)) !== null) {
      if (m[4]) {
        const im = m[4].slice(1, -1);
        if (/^\d[\d,.]*\s+(?:to|and|or|-|–|—|至|到)\s+\d/i.test(im) || /^\d[\d,.]*\s+[A-Za-z]{2,}/.test(im)) continue;
      }
      if (m.index > last) appendProseWithCitations(parent, s.slice(last, m.index));
      if (m[1]) {
        const c = document.createElement('code'); c.className = 'pr-inline-code'; c.textContent = m[1].slice(1, -1); parent.appendChild(c);
      } else if (m[2] || m[4]) {
        const sp = document.createElement('span'); sp.className = 'pr-math-inline';
        sp.appendChild(latexToMathML(m[2] ? m[3] : m[4].slice(1, -1), false));
        parent.appendChild(sp);
      } else if (m[5]) {
        const st = document.createElement('strong'); const em = document.createElement('em');
        renderInlineRich(em, m[6]); st.appendChild(em); parent.appendChild(st);
      } else if (m[7] || m[9]) {
        const st = document.createElement('strong'); renderInlineRich(st, m[8] || m[10]); parent.appendChild(st);
      } else if (m[11]) {
        const em = document.createElement('em'); renderInlineRich(em, m[12]); parent.appendChild(em);
      } else if (m[13]) {
        const del = document.createElement('del'); renderInlineRich(del, m[14]); parent.appendChild(del);
      }
      last = re.lastIndex;
    }
    if (last < s.length) appendProseWithCitations(parent, s.slice(last));
  }

  function normalizeDisplayMath(raw) {
    let text = String(raw || '').replace(/\r\n?/g, '\n');
    text = text.replace(
      /([^\n]*?)\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*(?:[,，.。;；]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?\s*([,，.。;；]?)/g,
      (_, before, d1, d2, eqNum) => {
        const expr = (d1 || d2 || '').trim();
        const tag = eqNum ? ` \\tag{${eqNum}}` : '';
        return `${before.trim() ? before.trim() + '\n' : ''}$$${expr}${tag}$$\n`;
      }
    );
    const out = [];
    for (const line of text.split('\n')) {
      const tr = line.trim();
      if (!tr || tr.startsWith('```') || tr.startsWith('$$')) { out.push(line); continue; }
      const re = /\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$\s*(?:[,，]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）])?/g;
      let m; let cur = 0; let hit = false; const pieces = [];
      while ((m = re.exec(tr)) !== null) {
        const inner = m[1].trim();
        const heavy = /\\begin\{/.test(inner) || (/=|\\leq|\\geq|\\approx|\\equiv/.test(inner) && (/\\(?:d?frac|sum|prod|int|sqrt|lim)/.test(inner) || inner.length >= 24));
        if (!heavy) continue;
        hit = true;
        if (tr.slice(cur, m.index).trim()) pieces.push(tr.slice(cur, m.index).trim());
        pieces.push(`$$${inner}${m[2] ? ` \\tag{${m[2]}}` : ''}$$`);
        cur = re.lastIndex;
      }
      if (!hit) out.push(line);
      else {
        const after = tr.slice(cur).trim().replace(/^[,，.。;；]+\s*/, '');
        if (after && !/^[,，.。;；]+$/.test(after)) pieces.push(after);
        out.push(...pieces);
      }
    }
    return out.join('\n');
  }

  function renderRichMarkdown(container, text) {
    container.textContent = '';
    const raw = normalizeDisplayMath(text);
    const lines = raw.split('\n');
    const blocks = [];
    for (let i = 0; i < lines.length; ) {
      const tr = lines[i].trim();
      if (!tr) { i++; continue; }
      if (/^[.。,，;；:：]+$/.test(tr) && blocks.length && blocks[blocks.length - 1].type === 'math') { i++; continue; }
      if (tr.startsWith('```')) {
        const cl = []; i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) cl.push(lines[i++]);
        if (i < lines.length) i++;
        blocks.push({ type: 'code', text: cl.join('\n') }); continue;
      }
      if (tr.startsWith('$$') || tr.startsWith('\\[')) {
        const close = tr.startsWith('\\[') ? '\\]' : '$$';
        let rawM = ''; let extraTag = '';
        if (tr.length > 4 && tr.includes(close, 2)) {
          const ei = tr.indexOf(close, 2);
          rawM = tr.slice(2, ei).trim();
          const tm = tr.slice(ei + 2).trim().match(/^[,，.。]?\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]/);
          if (tm) extraTag = tm[1];
          i++;
        } else {
          const ml = [tr.slice(2)]; i++;
          while (i < lines.length) {
            const ci = lines[i].indexOf(close);
            if (ci >= 0) { ml.push(lines[i].slice(0, ci)); i++; break; }
            ml.push(lines[i++]);
          }
          rawM = ml.join('\n').trim();
        }
        const tagM = rawM.match(/\\tag\*?\{([^{}]+)\}\s*$/);
        const tag = tagM ? tagM[1].trim() : extraTag;
        const expr = (tagM ? rawM.slice(0, tagM.index) : rawM).replace(/(?:\\qquad|\\quad|\\,|\\;|\\:|\\ )+$/g, '').trim();
        blocks.push({ type: 'math', text: expr, tag }); continue;
      }
      const hm = tr.match(/^(#{1,4})\s+(.+)$/);
      if (hm) { blocks.push({ type: 'h', level: Math.min(3, hm[1].length), text: hm[2].trim() }); i++; continue; }
      if (tr.startsWith('> ')) {
        const ql = []; while (i < lines.length && lines[i].trim().startsWith('>')) ql.push(lines[i++].trim().replace(/^>\s?/, ''));
        blocks.push({ type: 'quote', text: ql.join(' ') }); continue;
      }
      if (/^[-*•]\s+/.test(tr)) {
        const items = []; while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) items.push(lines[i++].trim().replace(/^[-*•]\s+/, ''));
        blocks.push({ type: 'ul', items }); continue;
      }
      if (/^\d+[.)]\s+/.test(tr)) {
        const items = []; while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) items.push(lines[i++].trim().replace(/^\d+[.)]\s+/, ''));
        blocks.push({ type: 'ol', items }); continue;
      }
      let pt = tr;
      if (blocks.length && blocks[blocks.length - 1].type === 'math') {
        pt = pt.replace(/^[,，]\s*/, '');
        const pm = blocks[blocks.length - 1];
        if (!pm.tag) {
          const em = pt.match(/\s*[(（](\d{1,3}(?:\.\d{1,2})?[a-z]?)[)）]\s*([.。]?)/);
          if (em && em.index < 64) {
            pm.tag = em[1];
            pt = (pt.slice(0, em.index).trimEnd() + (em[2] || '') + pt.slice(em.index + em[0].length)).trim();
          }
        }
      }
      if (pt && !/^[.。,，;；]+$/.test(pt)) blocks.push({ type: 'p', text: pt });
      i++;
    }
    for (const b of blocks) {
      if (b.type === 'code') {
        const pre = document.createElement('pre'); pre.className = 'pr-code-block';
        const c = document.createElement('code'); c.textContent = b.text; pre.appendChild(c); container.appendChild(pre);
      } else if (b.type === 'math') {
        const w = document.createElement('div'); w.className = b.tag ? 'pr-math-block has-tag' : 'pr-math-block';
        const ex = document.createElement('div'); ex.className = 'pr-math-expr'; ex.appendChild(latexToMathML(b.text, true)); w.appendChild(ex);
        if (b.tag) { const tg = document.createElement('span'); tg.className = 'pr-math-tag'; tg.textContent = `(${b.tag})`; w.appendChild(tg); }
        container.appendChild(w);
      } else if (b.type === 'h') {
        const h = document.createElement('div'); h.className = `pr-h pr-h${b.level}`; renderInlineRich(h, b.text); container.appendChild(h);
      } else if (b.type === 'quote') {
        const q = document.createElement('blockquote'); q.className = 'pr-quote'; renderInlineRich(q, b.text); container.appendChild(q);
      } else if (b.type === 'ul' || b.type === 'ol') {
        const l = document.createElement(b.type); l.className = 'pr-list';
        for (const it of b.items) { const li = document.createElement('li'); renderInlineRich(li, it); l.appendChild(li); }
        container.appendChild(l);
      } else {
        const p = document.createElement('p'); renderInlineRich(p, b.text); container.appendChild(p);
      }
    }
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
  host.id = 'scilocaltranslate-host';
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
        padding: 28px 20px 14px 20px;
        font-size: ${fs}px;
        line-height: ${lh};
        letter-spacing: ${ls}px;
        word-break: break-word;
        max-width: ${maxW}px;
        max-height: 440px;
        overflow-y: auto;
        cursor: default;
      }
      .pr-card.free-drag .pr-card-body { cursor: grab; }
      .pr-card.free-drag .pr-card-body:active { cursor: grabbing; }
      .pr-card-body.compact {
        padding: 10px 15px;
        line-height: ${Math.min(lh, 1.55)};
      }
      .pr-card-body.muted { color: ${pal.muted}; }
      .pr-card-body p { margin: 0 0 ${pgap}px 0; }
      .pr-card-body p:last-child { margin-bottom: 0; }
      .pr-h { font-weight: 650; line-height: 1.4; margin: 0 0 ${Math.max(4, Math.round(pgap * 0.6))}px 0; }
      .pr-h1 { font-size: 1.15em; }
      .pr-h2 { font-size: 1.07em; }
      .pr-h3 { font-size: 1.02em; }
      .pr-list { margin: 0 0 ${pgap}px 0; padding-left: 1.35em; }
      .pr-list li { margin-bottom: 3px; }
      .pr-quote {
        margin: 0 0 ${pgap}px 0; padding: 4px 10px;
        border-left: 3px solid ${dark ? 'rgba(56,189,248,0.5)' : 'rgba(2,132,199,0.45)'};
        background: ${dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.03)'};
        border-radius: 0 6px 6px 0;
      }
      .pr-inline-code {
        font-family: 'Cascadia Code','Consolas',monospace; font-size: 0.88em;
        padding: 1px 5px; border-radius: 4px;
        background: ${dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.065)'};
      }
      .pr-code-block {
        margin: 0 0 ${pgap}px 0; padding: 8px 10px; border-radius: 7px;
        background: ${dark ? 'rgba(0,0,0,0.32)' : 'rgba(15,23,42,0.055)'};
        font-family: 'Cascadia Code','Consolas',monospace; font-size: 0.86em;
        overflow-x: auto; white-space: pre;
      }
      .pr-cite {
        display: inline-block; margin: 0 1px; padding: 0 4px; font-size: 0.72em;
        vertical-align: super; border-radius: 4px; opacity: 0.62; cursor: help;
        color: ${dark ? '#94a3b8' : '#64748b'};
        background: ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.055)'};
      }
      .pr-cite:hover { opacity: 1; color: ${dark ? '#7dd3fc' : '#0284c7'}; }
      .pr-math-inline { display: inline; margin: 0 1px; }
      .pr-math-block {
        display: flex; align-items: center; justify-content: center; gap: 10px;
        margin: 5px 0 ${pgap}px 0; padding: 7px 10px; border-radius: 7px;
        background: ${dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.028)'};
        overflow-x: auto;
      }
      .pr-math-block.has-tag { justify-content: space-between; }
      .pr-math-expr { flex: 1 1 auto; text-align: center; white-space: nowrap; overflow-x: auto; }
      .pr-math-tag { flex: 0 0 auto; font-size: 0.82em; color: ${pal.muted}; padding-left: 8px; }
      .pr-pin-btn {
        position: absolute; top: 6px; left: 7px; width: 22px; height: 22px; padding: 0;
        display: flex; align-items: center; justify-content: center;
        border-radius: 6px; border: 1px solid ${dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)'};
        background: ${dark ? 'rgba(44,46,51,0.92)' : 'rgba(255,255,255,0.94)'};
        color: ${dark ? '#9ca3af' : '#6b7280'}; cursor: pointer; opacity: 0.72;
        transition: opacity 0.14s ease, color 0.14s ease, background 0.14s ease;
      }
      .pr-pin-btn svg { width: 12px; height: 12px; transform: rotate(36deg); transition: transform 0.18s ease; }
      .pr-card:hover .pr-pin-btn, .pr-pin-btn.pinned { opacity: 1; }
      .pr-pin-btn.pinned {
        color: ${dark ? '#38bdf8' : '#0284c7'};
        background: ${dark ? 'rgba(56,189,248,0.18)' : 'rgba(2,132,199,0.12)'};
        border-color: ${dark ? 'rgba(56,189,248,0.4)' : 'rgba(2,132,199,0.34)'};
      }
      .pr-pin-btn.pinned svg { transform: rotate(0deg); }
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

      .pr-menu-backdrop {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        background: transparent;
        z-index: 9;
      }
      .pr-menu {
        position: fixed;
        pointer-events: auto;
        z-index: 10;
        min-width: 184px;
        max-width: 260px;
        padding: 4px;
        border-radius: 9px;
        background: ${dark ? '#242529' : '#ffffff'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.11)'};
        box-shadow: 0 12px 32px rgba(0,0,0,${dark ? '0.52' : '0.16'});
        color: ${dark ? '#e8eaed' : '#1e293b'};
        font-size: 12.5px;
        user-select: none;
      }
      .pr-submenu {
        position: fixed;
        pointer-events: auto;
        z-index: 11;
        min-width: 168px;
        max-width: 248px;
        max-height: 224px;
        overflow-y: auto;
        padding: 4px;
        border-radius: 9px;
        background: ${dark ? '#242529' : '#ffffff'};
        border: 1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.11)'};
        box-shadow: 0 12px 32px rgba(0,0,0,${dark ? '0.56' : '0.18'});
        color: ${dark ? '#e8eaed' : '#1e293b'};
        font-size: 12.5px;
        user-select: none;
      }
      .pr-submenu::-webkit-scrollbar { width: 4px; }
      .pr-submenu::-webkit-scrollbar-thumb {
        background: ${dark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)'};
        border-radius: 2px;
      }
      .pr-menu-item > span:first-child {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .pr-menu-hint {
        flex-shrink: 0;
        opacity: 0.62;
        font-size: 11px;
        max-width: 112px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        margin-left: 8px;
      }
      .pr-img-hover-pill {
        position: fixed;
        pointer-events: auto;
        z-index: 7;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 24px;
        padding: 0 9px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,0.24);
        background: rgba(15, 23, 42, 0.78);
        backdrop-filter: blur(8px);
        color: #f8fafc;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(0,0,0,0.24);
        opacity: 0.86;
        transition: opacity 0.14s ease, background 0.14s ease, transform 0.14s ease;
        font-family: inherit;
      }
      .pr-img-hover-pill:hover {
        opacity: 1;
        background: rgba(2, 132, 199, 0.94);
        transform: translateY(-1px);
      }
      .pr-img-model-btn {
        max-width: 124px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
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
      .snip-mode-bar {
        position: fixed;
        top: 18px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 6px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #f8fafc;
        font-size: 12px;
        pointer-events: auto;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
      }
      .snip-mode-pill {
        border: none;
        background: transparent;
        color: #cbd5e1;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
        font-size: 12px;
        font-family: inherit;
      }
      .snip-mode-pill.active {
        background: #0284c7;
        color: #ffffff;
        font-weight: 600;
      }
      .snip-mode-tip {
        color: #94a3b8;
        font-size: 11px;
        padding: 0 6px;
        user-select: none;
      }
      .pr-img-card {
        position: fixed;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        border-radius: 12px;
        background: ${pal.bg};
        border: 1px solid ${pal.border};
        box-shadow: 0 18px 46px rgba(0, 0, 0, ${dark ? '0.58' : '0.20'});
        color: ${pal.text};
        overflow: hidden;
        max-width: 92vw;
        max-height: 90vh;
        z-index: 8;
      }
      .pr-img-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 10px;
        border-bottom: 1px solid ${pal.border};
        background: ${pal.sideBg};
        cursor: grab;
        user-select: none;
        font-size: 12px;
      }
      .pr-img-bar:active { cursor: grabbing; }
      .pr-img-title {
        font-weight: 600;
        color: ${pal.text};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 240px;
      }
      .pr-img-actions {
        display: flex;
        align-items: center;
        gap: 3px;
        flex-wrap: wrap;
      }
      .pr-img-btn {
        border: 1px solid ${pal.border};
        background: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.88)'};
        color: ${pal.text};
        font-size: 11.5px;
        padding: 2px 8px;
        border-radius: 6px;
        cursor: pointer;
        font-family: inherit;
      }
      .pr-img-btn:hover {
        background: ${dark ? 'rgba(56,189,248,0.2)' : 'rgba(2,132,199,0.12)'};
        border-color: ${dark ? 'rgba(56,189,248,0.45)' : 'rgba(2,132,199,0.35)'};
      }
      .pr-img-btn.active {
        background: #0284c7;
        color: #ffffff;
        border-color: #0284c7;
      }
      .pr-img-stage {
        position: relative;
        overflow: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 10px;
        background: ${dark ? 'rgba(15,17,20,0.65)' : 'rgba(241,245,249,0.75)'};
        min-width: 280px;
        min-height: 160px;
        max-width: 90vw;
        max-height: 78vh;
      }
      .pr-img-stage img {
        display: block;
        max-width: 100%;
        height: auto;
        border-radius: 6px;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
        transition: width 0.08s ease;
      }
      .pr-img-loading {
        padding: 36px 28px;
        font-size: 13px;
        color: ${pal.muted};
      }
      .pr-input-pill {
        position: fixed;
        pointer-events: auto;
        z-index: 12;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 10px;
        border-radius: 999px;
        background: ${dark ? 'rgba(30,32,38,0.96)' : 'rgba(15,23,42,0.92)'};
        color: #f8fafc;
        font-size: 12px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
      }
      .pr-input-pill button {
        border: 1px solid rgba(255, 255, 255, 0.26);
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        border-radius: 999px;
        padding: 1px 8px;
        font-size: 11px;
        cursor: pointer;
        font-family: inherit;
      }
      .pr-input-pill button:hover {
        background: rgba(56, 189, 248, 0.35);
      }
    `;
  }

  function buildBilingualStyleCss() {
    const fontStack = buildFontStack();
    const lh = Math.max(1.2, Math.min(2.5, Number(settings.lineHeight) || 1.72));
    const ls = Math.max(0, Math.min(4, Number(settings.letterSpacing ?? 0.2)));
    return `
      .local-pr-bilingual-line {
        display: block;
        box-sizing: border-box;
        white-space: normal;
        word-break: break-word;
        overflow-wrap: anywhere;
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
      .local-pr-bilingual-line.slt-flex-full {
        flex: 0 0 100%;
        width: 100%;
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
      [data-slt-unclamped="1"] {
        -webkit-line-clamp: unset !important;
        line-clamp: unset !important;
        max-height: none !important;
      }
    `;
  }

  function ensureBilingualStyle(root = document) {
    const targetParent = root === document ? document.head || document.documentElement : root;
    if (!targetParent) return;
    let s =
      root === document
        ? document.getElementById('scilocaltranslate-bilingual-style')
        : root.querySelector('#scilocaltranslate-bilingual-style');
    if (!s) {
      s = document.createElement('style');
      s.id = 'scilocaltranslate-bilingual-style';
      targetParent.appendChild(s);
    }
    s.textContent = buildBilingualStyleCss();
  }

  function setEditorialContent(container, text, muted) {
    container.classList.toggle('muted', Boolean(muted));
    const raw = String(text || '');
    const compact = raw.length <= 24 && !raw.includes('\n') && !raw.includes('$');
    container.classList.toggle('compact', compact);

    if (!muted && settings.renderMarkdown !== false) {
      renderRichMarkdown(container, raw);
      return;
    }
    container.textContent = '';
    const paras = raw.split(/\n+/).filter((p) => p.trim().length > 0);
    if (paras.length <= 1) {
      if (muted) container.textContent = raw;
      else appendProseWithCitations(container, raw);
      return;
    }
    for (const p of paras) {
      const el = document.createElement('p');
      if (muted) el.textContent = p.trim();
      else appendProseWithCitations(el, p.trim());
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

  function closeSubmenu() {
    if (activeSubmenu) {
      activeSubmenu.remove();
      activeSubmenu = null;
    }
  }

  function closeContextMenu() {
    closeSubmenu();
    if (activeMenuBackdrop) {
      activeMenuBackdrop.remove();
      activeMenuBackdrop = null;
    }
    if (activeContextMenu) {
      activeContextMenu.remove();
      activeContextMenu = null;
    }
  }
  window.addEventListener('blur', closeContextMenu);

  function shortModelLabel(modelId) {
    const s = String(modelId || '');
    const slash = s.lastIndexOf('/');
    const base = slash >= 0 ? s.slice(slash + 1) : s;
    return base.length > 18 ? `${base.slice(0, 17)}…` : base;
  }

  function openCompactSubmenu(anchorEl, items, preferBelow = false) {
    closeSubmenu();
    const sub = document.createElement('div');
    sub.className = 'pr-submenu';
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'pr-menu-item';
      if (it.title) row.title = it.title;
      const lSpan = document.createElement('span');
      lSpan.textContent = it.label;
      row.appendChild(lSpan);
      if (it.hint) {
        const rSpan = document.createElement('span');
        rSpan.className = 'pr-menu-hint';
        rSpan.textContent = it.hint;
        row.appendChild(rSpan);
      }
      row.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        await it.onClick();
      });
      sub.appendChild(row);
    }
    layer.appendChild(sub);
    const r = anchorEl.getBoundingClientRect();
    const sr = sub.getBoundingClientRect();
    let left;
    let top;
    if (preferBelow) {
      left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - sr.width - 10));
      top = r.bottom + 4;
      if (top + sr.height > window.innerHeight - 10) {
        top = Math.max(8, r.top - sr.height - 4);
      }
    } else {
      left = r.right + 4;
      if (left + sr.width > window.innerWidth - 10) {
        left = Math.max(8, r.left - sr.width - 4);
      }
      top = Math.min(Math.max(8, r.top - 4), Math.max(8, window.innerHeight - sr.height - 10));
    }
    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
    activeSubmenu = sub;
    return sub;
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

  // --- Borderless Floating Translation Window Factory (with Side-by-Side Split Compare) ---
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

    // Top-left pushpin lock (Blue = pinned/locked against accidental drag; Grey = free drag)
    let isPinned = false; // Default free drag on web; click pin to lock blue when scrolling wide formulas
    const btnPin = document.createElement('button');
    btnPin.className = 'pr-pin-btn';
    btnPin.type = 'button';
    const pinSvg = document.createElementNS(SVG_NS, 'svg');
    pinSvg.setAttribute('viewBox', '0 0 24 24');
    pinSvg.setAttribute('fill', 'currentColor');
    const pinPath = document.createElementNS(SVG_NS, 'path');
    pinPath.setAttribute('d', 'M16 3a1 1 0 0 1 .7.29l4 4a1 1 0 0 1-.29 1.63l-2.36.94-3.36 3.36.7 3.5a1 1 0 0 1-1.69.9L10.5 14.4l-5.3 5.3a1 1 0 0 1-1.4-1.4l5.3-5.3-3.22-3.22a1 1 0 0 1 .9-1.69l3.5.7 3.36-3.36.94-2.36A1 1 0 0 1 16 3z');
    pinSvg.appendChild(pinPath);
    btnPin.appendChild(pinSvg);
    const syncPinUi = () => {
      btnPin.classList.toggle('pinned', isPinned);
      card.classList.toggle('free-drag', !isPinned);
      btnPin.title = isPinned ? '已固定锁定（防滑动公式误拖）· 点击切灰解锁拖动' : '自由拖动中（灰色）· 点击变蓝锁定位置';
    };
    syncPinUi();
    btnPin.addEventListener('click', (e) => {
      e.stopPropagation();
      isPinned = !isPinned;
      syncPinUi();
      showToast(isPinned ? '📌 已锁定位置' : '已解锁自由拖动');
    });
    card.appendChild(btnPin);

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
          const m = msg.metrics || {};
          const rawFinal = m.abortedRepetition && m.cleanText ? m.cleanText : currentTranslation;
          currentTranslation = cleanTranslation(rawFinal);
          const doneModel = msg.model || activeModelId;
          modelOutputs.set(doneModel, currentTranslation);
          setEditorialContent(body, currentTranslation, false);
          const parts = [doneModel];
          if (msg.ocrMs) parts.push(`OCR ${msg.ocrMs}ms`);
          if (m.totalMs) parts.push(`${(m.totalMs / 1000).toFixed(2)}s`);
          parts.push(msg.cpuOnly ? '纯CPU' : 'GPU');
          if (m.abortedRepetition) {
            parts.push('⚠ 已拦截复读');
            showToast('已自动拦截模型复读，右键可换模型重译');
          }
          statusSummary = parts.join(' · ');
          requestAnimationFrame(keepInBounds);
        } else if (msg.type === 'ERROR') {
          setEditorialContent(body, `出错：${msg.error}`, true);
          requestAnimationFrame(keepInBounds);
        }
      });

      const payload =
        currentImage && !currentSource
          ? { type: 'TRANSLATE_IMAGE', imageBase64: currentImage, citationMode: settings.citationMode || 'hide' }
          : { type: 'TRANSLATE_TEXT', text: currentSource, citationMode: settings.citationMode || 'hide' };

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

    // Drag Anywhere + Middle-Click Close + Double-Click Copy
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
      if (e.button !== 0 || isPinned) return;
      const scrollBox = e.target?.closest?.('.pr-math-expr, .pr-math-block, .pr-code-block');
      if (scrollBox && scrollBox.scrollWidth > scrollBox.clientWidth) {
        const sbr = scrollBox.getBoundingClientRect();
        if (e.clientY >= sbr.bottom - 14) return;
      }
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

    async function copyLatex() {
      const list = extractLatexFormulas(currentTranslation);
      if (!list.length) return;
      try {
        await navigator.clipboard.writeText(list.join('\n'));
        showToast('✓ 已复制 LaTeX 源码');
      } catch {
        showToast('复制失败');
      }
    }

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCardMenu(e.clientX, e.clientY, {
        statusSummary,
        copyTranslation,
        hasLatex: extractLatexFormulas(currentTranslation).length > 0,
        copyLatex,
        isPinned,
        togglePin: () => {
          isPinned = !isPinned;
          syncPinUi();
          showToast(isPinned ? '📌 已锁定位置' : '已解锁自由拖动');
        },
        rerender: () => {
          if (currentTranslation) setEditorialContent(body, currentTranslation, false);
        },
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
    const backdrop = document.createElement('div');
    backdrop.className = 'pr-menu-backdrop';
    const dismiss = (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    };
    backdrop.addEventListener('pointerdown', dismiss);
    backdrop.addEventListener('mousedown', dismiss);
    backdrop.addEventListener('contextmenu', dismiss);
    layer.appendChild(backdrop);
    activeMenuBackdrop = backdrop;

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
        rSpan.className = 'pr-menu-hint';
        rSpan.textContent = rightHint;
        el.appendChild(rSpan);
      }
      el.addEventListener('mouseenter', closeSubmenu);
      el.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        await onClick();
      });
      menu.appendChild(el);
    };

    const addSubmenuTrigger = (label, rightHint, getItems) => {
      const el = document.createElement('div');
      el.className = 'pr-menu-item';
      const lSpan = document.createElement('span');
      lSpan.textContent = label;
      el.appendChild(lSpan);
      const rSpan = document.createElement('span');
      rSpan.className = 'pr-menu-hint';
      rSpan.textContent = `${rightHint} ▸`;
      el.appendChild(rSpan);
      const openIt = (ev) => {
        ev.stopPropagation();
        openCompactSubmenu(el, getItems(), false);
      };
      el.addEventListener('mouseenter', openIt);
      el.addEventListener('click', openIt);
      menu.appendChild(el);
    };

    addSep();
    addItem('复制译文', '双击', api.copyTranslation);
    if (api.hasLatex) addItem('复制 LaTeX 公式源码', '', api.copyLatex);
    addItem(api.isPinned ? '解锁自由拖动（灰图钉）' : '图钉锁定防误拖（蓝图钉）', '', api.togglePin);
    addItem(api.isSplit ? '收起左右对照' : '并排对照原文', '', api.toggleCompare);
    addSep();

    const citeLabels = { hide: '纯净隐藏', dim: '淡化角标', keep: '原样保留' };
    addSubmenuTrigger('文献引用处理', citeLabels[settings.citationMode || 'hide'] || '纯净隐藏', () =>
      [
        ['hide', '纯净隐藏（译前剥离）'],
        ['dim', '淡化角标（保留定位）'],
        ['keep', '原样保留'],
      ].map(([ck, cl]) => ({
        label: `${(settings.citationMode || 'hide') === ck ? '● ' : '○ '}${cl}`,
        onClick: async () => {
          const prevHide = (settings.citationMode || 'hide') === 'hide';
          settings.citationMode = ck;
          await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { citationMode: ck } });
          if (prevHide !== (ck === 'hide')) api.retranslate(null, null);
          else api.rerender();
        },
      }))
    );

    const allModels = Array.from(new Set([settings.model, ...(installedModels || [])])).filter(Boolean);
    addSubmenuTrigger('切换模型', shortModelLabel(settings.model), () =>
      allModels.map((m) => ({
        label: `${m === settings.model ? '● ' : '○ '}${m}`,
        title: m,
        hint: m === settings.model ? '当前' : '',
        onClick: async () => {
          settings.model = m;
          await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { model: m } });
          api.retranslate(m, null);
        },
      }))
    );

    addItem(
      settings.renderMarkdown !== false ? '● 渲染 Markdown 与公式' : '○ 渲染 Markdown 与公式',
      '',
      async () => {
        settings.renderMarkdown = settings.renderMarkdown === false;
        await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { renderMarkdown: settings.renderMarkdown } });
        api.rerender();
      }
    );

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
  // Universal Shadow-DOM-Aware Bilingual Engine
  // - Recursive tree walker piercing open Shadow DOMs (Reddit, YouTube, Web Components)
  // - Covers semantic tags, academic publisher div paragraphs (MDPI html-p, PMC div.p,
  //   arXiv ltx_p, OpenReview, Scholar), social/docs leaf divs (X, Notion, HN, GitHub)
  // - Math-safe text extraction (dedups KaTeX/MathJax assistive MML; reads arXiv <math alttext>)
  // - Automatic sentence-bounded chunking for long academic paragraphs (> 1400 chars)
  // - Auto-relaxes -webkit-line-clamp with full cleanup on stop()
  // =========================================================================
  const SEMANTIC_BLOCK_TAGS = new Set([
    'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'LI', 'BLOCKQUOTE', 'DT', 'DD', 'FIGCAPTION', 'CAPTION', 'SUMMARY', 'TH', 'TD',
  ]);
  const KNOWN_CONTENT_BLOCK_SELECTOR = [
    'div.html-p', 'div.html-caption', 'div.html-abstract',
    'div.para', 'div.paragraph', 'div.p', 'div[role="paragraph"]',
    '.ltx_p', '.ltx_abstract', '.ltx_caption', '.ltx_title',
    '[data-testid="tweetText"]', '[data-testid="UserDescription"]',
    '[data-block-id]', 'div.gs_rs', 'div.commtext', 'span.titleline',
    '.note_content_value', '#content-text',
  ].join(', ');
  const NESTED_BLOCK_SELECTOR =
    'p, h1, h2, h3, h4, h5, h6, li, ul, ol, blockquote, dt, dd, figcaption, caption, summary, th, td, table, article, section, pre, figure';
  const PRUNE_SUBTREE_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed',
    'pre', 'code', 'kbd', 'samp', 'textarea', 'input', 'select', 'option', 'button',
    'nav', 'footer', 'aside',
    '[contenteditable="true"]', '[contenteditable=""]',
    '[aria-hidden="true"]', '[hidden]', '.notranslate', '[translate="no"]',
    '.MathJax', '.MathJax_Display', '.katex', '.katex-display', '.mwe-math-element',
    '.ltx_Math', '.ltx_equation', '.ltx_equationgroup',
    '.mfp-hide', '.mw-editsection', '.bib-tooltip', 'tool-tip',
    '#scilocaltranslate-host', '.local-pr-bilingual-line',
  ].join(', ');
  const HIDDEN_TEXT_SELECTOR = [
    '.local-pr-bilingual-line', 'button', 'svg', 'script', 'style', 'noscript', 'template',
    'tool-tip', '[hidden]', '[aria-hidden="true"]', '.sr-only', '.visually-hidden',
    '.visuallyhidden', '.screen-reader-text', '.Tooltip', '.mw-editsection', '.mfp-hide',
    // Prevent KaTeX / MathJax / assistive MathML from duplicating formulas in text extraction
    '.katex-mathml', '.MJX_Assistive_MathML', 'mjx-assistive-mml', '.MathJax_Preview',
  ].join(', ');
  const UI_NOISE_EXACT_RE =
    /^(?:home|login|log in|sign in|sign up|register|menu|search|share|reply|edit|delete|close|cancel|save|next|prev|previous|back|more|less|skip to content|cookie|privacy|terms|download|pdf|xml|cite|export|view|open|show|hide|copy|like|follow|subscribe)$/i;
  const TIMESTAMP_ONLY_RE =
    /^(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks|mo|month|months|y|yr|year|years)\s*ago|just now|yesterday|today|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})$/i;

  function hasVisibleNestedBlock(el, includeDiv = false) {
    const sel = includeDiv ? `${NESTED_BLOCK_SELECTOR}, div` : NESTED_BLOCK_SELECTOR;
    const nested = el.querySelectorAll(sel);
    for (const child of nested) {
      if (child.classList?.contains('local-pr-bilingual-line')) continue;
      if (child.matches?.(HIDDEN_TEXT_SELECTOR)) continue;
      const cs = window.getComputedStyle(child);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (cs.position === 'absolute' && parseFloat(cs.width) <= 2 && parseFloat(cs.height) <= 2) continue;
      // Ignore inline/inline-block decorative spans disguised as divs (e.g. citation badges / icons)
      if (child.tagName === 'DIV' && cs.display.startsWith('inline')) continue;
      return true;
    }
    return false;
  }

  function hasDirectReadableText(el) {
    let directLen = 0;
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        directLen += (node.nodeValue || '').trim().length;
        if (directLen >= 10) return true;
      }
    }
    return false;
  }

  function isLeafTextContainer(el) {
    // Matches leaf <div>/<section>/<article>/<span display:block> holding prose text
    // (either directly or inside inline tags like <span>/<a>/<em>/<strong>/<sup>)
    const tag = el.tagName;
    if (tag !== 'DIV' && tag !== 'SECTION' && tag !== 'ARTICLE' && tag !== 'SPAN') return false;
    const cs = window.getComputedStyle(el);
    if (tag === 'SPAN' && cs.display !== 'block' && cs.display !== 'list-item') return false;
    if (hasVisibleNestedBlock(el, true)) return false;
    if (hasDirectReadableText(el)) return true;
    // Also allow leaf divs whose prose is wrapped purely in inline spans/anchors (e.g., X tweets, Notion blocks)
    for (const child of el.children) {
      if (child.matches?.(HIDDEN_TEXT_SELECTOR)) continue;
      const ccs = window.getComputedStyle(child);
      if (ccs.display === 'none' || ccs.visibility === 'hidden') continue;
      if (!ccs.display.startsWith('inline')) return false;
    }
    return (el.textContent || '').trim().length >= 20;
  }

  function splitLongParagraph(text, maxChars = 1400) {
    const s = String(text || '').trim();
    if (s.length <= maxChars + 120) return [s];
    // Split on sentence boundaries while keeping citations/abbreviations intact as much as possible
    const sentences = s.match(/[^.!?\n。！？]+(?:[.!?。！？]+(?:\s*[\[（(][^\]）)]{1,40}[\]）)])*|\n+|$)/g) || [s];
    const chunks = [];
    let cur = '';
    for (const sent of sentences) {
      const piece = sent.trim();
      if (!piece) continue;
      if (!cur) {
        if (piece.length <= maxChars) {
          cur = piece;
        } else {
          // Extremely long single sentence without period: split cleanly on clause/space
          let rest = piece;
          while (rest.length > maxChars) {
            let cut = rest.lastIndexOf(' ', maxChars);
            if (cut < maxChars * 0.5) cut = maxChars;
            chunks.push(rest.slice(0, cut).trim());
            rest = rest.slice(cut).trim();
          }
          cur = rest;
        }
      } else if (cur.length + 1 + piece.length <= maxChars) {
        cur += ' ' + piece;
      } else {
        chunks.push(cur);
        cur = piece;
      }
    }
    if (cur) chunks.push(cur);
    return chunks.length ? chunks : [s];
  }

  function findExistingBilingualLine(el) {
    if (!el) return null;
    const child = el.querySelector(':scope > .local-pr-bilingual-line');
    if (child) return child;
    const next = el.nextElementSibling;
    if (next && next.classList?.contains('local-pr-bilingual-line') && next.dataset?.sltSibling === '1') {
      return next;
    }
    return null;
  }

  function mountBilingualLine(el) {
    const existing = findExistingBilingualLine(el);
    if (existing) return existing;
    const line = document.createElement('span');
    line.className = 'local-pr-bilingual-line loading';
    line.textContent = '…';

    const cs = window.getComputedStyle(el);
    // Relax CSS line-clamp so injected bilingual line is never clipped invisible (restored on stop)
    const clampVal = cs.webkitLineClamp || cs.lineClamp || '';
    if (clampVal && clampVal !== 'none' && clampVal !== 'unset' && clampVal !== '0') {
      el.dataset.sltUnclamped = '1';
      bilingualEngine.unclampedEls.add(el);
    }

    const isHorizFlexOrGrid =
      (cs.display.includes('flex') && !cs.flexDirection.startsWith('column')) ||
      cs.display.includes('grid');

    if (isHorizFlexOrGrid) {
      const parent = el.parentElement;
      const pcs = parent ? window.getComputedStyle(parent) : null;
      const parentIsHorizFlex =
        pcs && ((pcs.display.includes('flex') && !pcs.flexDirection.startsWith('column')) || pcs.display.includes('grid'));
      if (parent && !parentIsHorizFlex) {
        // Place cleanly beneath horizontal flex/grid row (e.g. GitHub commit title row)
        line.dataset.sltSibling = '1';
        el.insertAdjacentElement('afterend', line);
        return line;
      }
      // Inside a wrapping flex row, occupy a full new line rather than squishing into 1-char vertical strip
      line.classList.add('slt-flex-full');
    }
    el.appendChild(line);
    return line;
  }

  const bilingualEngine = {
    active: false,
    io: null,
    mo: null,
    shadowMOs: new Set(),
    styledRoots: new Set(),
    unclampedEls: new Set(),
    observed: new WeakSet(),
    queued: new WeakSet(),
    pendingQueue: [],
    inFlight: 0,
    maxConcurrency: 2,
    translatedCount: 0,
    activePorts: new Set(),
    cache: new Map(), // key: `${model}|${style}|${targetLang}|${citationMode}|${text}` -> translatedText
    hudEl: null,
    hudDot: null,
    hudText: null,

    cacheKey(text, modelOverride = null) {
      const m = modelOverride || settings.model;
      return `${m}|${settings.translationStyle || 'default'}|${settings.targetLang}|${settings.citationMode || 'hide'}|${text}`;
    },

    isEligible(el, isKnownExplicit = false) {
      if (!(el instanceof Element)) return false;
      if (this.observed.has(el)) return false;
      if (el.classList?.contains('local-pr-bilingual-line')) return false;
      if (el.closest(PRUNE_SUBTREE_SELECTOR)) return false;
      if (findExistingBilingualLine(el) || el.querySelector('.local-pr-bilingual-line')) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 10) return false;
      const text = this.extractOriginalText(el);
      const isHeading = /^H[1-6]$/.test(el.tagName);
      const minLen = isHeading ? 4 : isKnownExplicit ? 8 : el.tagName === 'DIV' ? 18 : 10;
      if (text.length < minLen || text.length > 12000) return false;
      if (UI_NOISE_EXACT_RE.test(text) || TIMESTAMP_ONLY_RE.test(text)) return false;
      if (isNoiseSelection(text)) return false;
      // When auto or zh target, skip blocks that are already pure Chinese
      if ((settings.targetLang === 'auto' || settings.targetLang === 'zh') && isPredominantlyChinese(text)) {
        return false;
      }
      return true;
    },

    extractOriginalText(el) {
      // Recursively read ONLY visible human-readable text, skipping injected bilingual spans,
      // action buttons, SVGs, screen-reader-only (.sr-only) text, and duplicate KaTeX/MathJax MML.
      // Preserves arXiv HTML LaTeXML <math alttext="..."> cleanly as inline/block LaTeX.
      let out = '';
      const walk = (parent) => {
        for (const node of parent.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            out += node.nodeValue || '';
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches?.(HIDDEN_TEXT_SELECTOR)) continue;
            const cs = window.getComputedStyle(node);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            // Skip classic 1px x 1px clipped screen-reader accessibility text
            if (cs.position === 'absolute' && parseFloat(cs.width) <= 2 && parseFloat(cs.height) <= 2) continue;
            // Preserve native <math alttext="..."> (e.g. arXiv HTML LaTeXML) cleanly instead of garbled MML text
            if (node.tagName.toLowerCase() === 'math') {
              const alt = (node.getAttribute('alttext') || '').trim();
              if (alt) {
                const isBlock = node.getAttribute('display') === 'block';
                out += isBlock ? ` $$${alt}$$ ` : ` $${alt}$ `;
                continue;
              }
            }
            if (node.tagName === 'BR') {
              out += '\n';
              continue;
            }
            walk(node);
            if (cs.display === 'block' || cs.display === 'flex') out += ' ';
          }
        }
      };
      walk(el);
      return out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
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

    attachShadowRoot(shadowRoot) {
      if (!this.active || !shadowRoot || this.styledRoots.has(shadowRoot)) return;
      this.styledRoots.add(shadowRoot);
      ensureBilingualStyle(shadowRoot);
      const smo = new MutationObserver((mutations) => {
        if (!this.active) return;
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE && !node.classList?.contains('local-pr-bilingual-line')) {
              this.observeSubtree(node);
            }
          }
        }
      });
      smo.observe(shadowRoot, { childList: true, subtree: true });
      this.shadowMOs.add(smo);
    },

    observeSubtree(root) {
      if (!this.active || !this.io || !root) return;
      const walk = (node) => {
        if (!node || !this.active) return;
        if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
          for (const ch of node.children) walk(ch);
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (node === host || node.id === 'scilocaltranslate-host') return;
        if (node.matches?.(PRUNE_SUBTREE_SELECTOR)) return;

        const cs = window.getComputedStyle(node);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;

        // Pierce open Shadow DOM (Reddit shreddit-post/comment, YouTube, Web Components)
        if (node.shadowRoot) {
          this.attachShadowRoot(node.shadowRoot);
          walk(node.shadowRoot);
        }

        const isKnownExplicit = Boolean(node.matches?.(KNOWN_CONTENT_BLOCK_SELECTOR));
        const isSemantic = SEMANTIC_BLOCK_TAGS.has(node.tagName);

        if (isKnownExplicit || isSemantic) {
          const isDiv = node.tagName === 'DIV';
          if (!hasVisibleNestedBlock(node, isDiv)) {
            if (this.isEligible(node, isKnownExplicit)) {
              this.observed.add(node);
              this.io.observe(node);
            }
            return; // Stop descending into leaf text block
          }
          // Container wraps nested blocks -> descend into children cleanly
        } else if (isLeafTextContainer(node)) {
          if (this.isEligible(node, false)) {
            this.observed.add(node);
            this.io.observe(node);
          }
          return;
        }

        for (const ch of node.children) {
          walk(ch);
        }
      };

      walk(root);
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

    openParagraphModelPicker(anchorEl, item, line) {
      closeContextMenu();
      const backdrop = document.createElement('div');
      backdrop.className = 'pr-menu-backdrop';
      const dismiss = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeContextMenu();
      };
      backdrop.addEventListener('pointerdown', dismiss);
      backdrop.addEventListener('mousedown', dismiss);
      backdrop.addEventListener('contextmenu', dismiss);
      layer.appendChild(backdrop);
      activeMenuBackdrop = backdrop;

      const menu = document.createElement('div');
      menu.className = 'pr-submenu';
      const head = document.createElement('div');
      head.className = 'pr-menu-head';
      head.textContent = '仅用所选模型补译本段（不改默认）';
      menu.appendChild(head);

      const models = Array.from(new Set([settings.model, ...(installedModels || [])])).filter(Boolean);
      for (const mid of models) {
        const row = document.createElement('div');
        row.className = 'pr-menu-item';
        row.title = mid;
        const span = document.createElement('span');
        span.textContent = mid === settings.model ? `● ${mid}` : `○ ${mid}`;
        row.appendChild(span);
        row.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeContextMenu();
          line.classList.add('loading');
          line.textContent = `使用 ${mid} 重译中…`;
          this.translateBlock(item, mid, true);
        });
        menu.appendChild(row);
      }

      layer.appendChild(menu);
      const r = anchorEl.getBoundingClientRect();
      const pos = clampPosition(r.left, r.bottom + 4, menu);
      menu.style.left = `${pos.left}px`;
      menu.style.top = `${pos.top}px`;
      activeContextMenu = menu;
    },

    attachRetryControls(line, item, labelText) {
      const retryBtn = document.createElement('span');
      retryBtn.className = 'local-pr-bilingual-retry';
      retryBtn.textContent = '↻ 重试';
      retryBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        line.classList.add('loading');
        line.textContent = '…';
        this.translateBlock(item, null, true);
      });
      const switchBtn = document.createElement('span');
      switchBtn.className = 'local-pr-bilingual-retry';
      switchBtn.textContent = '⇄ 换模型';
      switchBtn.title = '只用其他本机模型补译本段，不改变默认模型';
      switchBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.openParagraphModelPicker(switchBtn, item, line);
      });
      if (labelText) {
        const badge = document.createElement('span');
        badge.style.opacity = '0.72';
        badge.style.fontSize = '0.85em';
        badge.style.marginLeft = '6px';
        badge.textContent = labelText;
        line.appendChild(badge);
      }
      line.appendChild(retryBtn);
      line.appendChild(switchBtn);
    },

    streamSingleSegment(segText, modelOverride, onProgress) {
      return new Promise((resolve) => {
        const port = chrome.runtime.connect({ name: 'translate-stream' });
        this.activePorts.add(port);
        let acc = '';
        let settled = false;

        const finish = (res) => {
          if (settled) return;
          settled = true;
          this.activePorts.delete(port);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
          resolve(res);
        };

        port.onDisconnect.addListener(() => finish({ ok: false, aborted: true, text: acc }));
        port.onMessage.addListener((msg) => {
          if (!this.active) {
            finish({ ok: false, aborted: true, text: acc });
            return;
          }
          if (msg.type === 'CHUNK') {
            acc += msg.chunk;
            onProgress(acc);
          } else if (msg.type === 'DONE') {
            const m = msg.metrics || {};
            const rawFinal = m.abortedRepetition && m.cleanText ? m.cleanText : acc;
            finish({
              ok: true,
              text: cleanTranslation(rawFinal),
              abortedRepetition: Boolean(m.abortedRepetition),
            });
          } else if (msg.type === 'ERROR') {
            finish({ ok: false, error: msg.error || '翻译失败', text: acc });
          }
        });

        const reqPayload = { type: 'TRANSLATE_TEXT', text: segText };
        if (modelOverride) reqPayload.model = modelOverride;
        port.postMessage(reqPayload);
      });
    },

    async translateBlock(item, modelOverride = null, bypassCache = false) {
      const { el, text } = item;
      const key = this.cacheKey(text, modelOverride);

      // Inject placeholder in rAF for smooth rendering (flexbox/grid/line-clamp safe placement)
      const line = await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(mountBilingualLine(el)))
      );

      // Instant in-memory or persistent LRU cache hit!
      if (!bypassCache) {
        if (this.cache.has(key)) {
          line.classList.remove('loading');
          line.textContent = this.cache.get(key);
          this.translatedCount += 1;
          this.updateHud();
          return;
        }
        try {
          const cached = await chrome.runtime.sendMessage({ type: 'CACHE_GET', key });
          if (cached?.ok && cached.value && line.isConnected) {
            this.cache.set(key, cached.value);
            line.classList.remove('loading');
            line.textContent = cached.value;
            this.translatedCount += 1;
            this.updateHud();
            return;
          }
        } catch {
          // ignore cache lookup error
        }
      }

      this.inFlight += 1;
      this.updateHud();

      try {
        // Auto-split very long academic paragraphs (> 1400 chars) on sentence boundaries
        // so compact local 1.8B/4B models preserve high quality without dropping long blocks.
        const chunks = splitLongParagraph(text, 1400);
        const doneParts = [];
        let hadRepetition = false;
        let failed = false;

        for (let ci = 0; ci < chunks.length; ci++) {
          if (!this.active || !line.isConnected) return;
          const prefix = doneParts.length ? doneParts.join('') : '';
          const res = await this.streamSingleSegment(chunks[ci], modelOverride, (partial) => {
            if (!this.active || !line.isConnected) return;
            line.classList.remove('loading');
            line.textContent = panguSpacing(prefix + partial);
          });
          if (!this.active || !line.isConnected) return;
          if (!res.ok) {
            if (res.aborted) return;
            failed = true;
            break;
          }
          if (res.abortedRepetition) hadRepetition = true;
          if (res.text) doneParts.push(res.text);
        }

        if (failed) {
          line.classList.remove('loading');
          line.textContent = doneParts.length ? panguSpacing(doneParts.join('')) + ' ' : '翻译失败';
          this.attachRetryControls(line, item, doneParts.length ? '部分失败' : '');
          return;
        }

        const finalTxt = cleanTranslation(doneParts.join(''));
        line.classList.remove('loading');
        line.textContent = finalTxt;
        if (hadRepetition) {
          this.attachRetryControls(line, item, '⚠ 已拦截复读');
        } else if (finalTxt) {
          this.cache.set(key, finalTxt);
          chrome.runtime.sendMessage({ type: 'CACHE_SET', key, value: finalTxt }).catch(() => {});
          this.translatedCount += 1;
        }
      } finally {
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.updateHud();
        if (this.active) this.pump();
      }
    },

    start() {
      if (this.active) return;
      this.styledRoots.clear();
      this.styledRoots.add(document);
      ensureBilingualStyle(document);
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
      for (const smo of this.shadowMOs) {
        try {
          smo.disconnect();
        } catch {
          // ignore
        }
      }
      this.shadowMOs.clear();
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
      for (const el of this.unclampedEls) {
        try {
          delete el.dataset.sltUnclamped;
        } catch {
          // ignore
        }
      }
      this.unclampedEls.clear();
      for (const root of this.styledRoots) {
        try {
          for (const node of root.querySelectorAll('.local-pr-bilingual-line')) {
            node.remove();
          }
        } catch {
          // ignore
        }
      }
      this.styledRoots.clear();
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
    const existing = findExistingBilingualLine(el);
    if (existing) {
      existing.remove();
      return;
    }
    const text = bilingualEngine.extractOriginalText(el);
    if (!text) return;

    const line = mountBilingualLine(el);
    line.textContent = '翻译中…';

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

  // --- Selection Trigger & Editable / Fullscreen Protection ---
  function isEditableElement(node) {
    const el = node instanceof Element ? node : node?.parentElement;
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image'].includes(t);
    }
    return Boolean(el.closest?.('[contenteditable="true"], [contenteditable=""], textarea, input'));
  }

  document.addEventListener('contextmenu', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.tagName === 'IMG') {
      lastContextImageEl = target;
    } else if (target?.closest) {
      lastContextImageEl = target.closest('img') || null;
    } else {
      lastContextImageEl = null;
    }
  });

  // --- Hover Image Action Pill (Zero Right-Click Needed; Penetrates Overlays) ---
  function hideHoverImgPill() {
    clearTimeout(hoverImgHideTimer);
    if (activeHoverImgPill) {
      activeHoverImgPill.remove();
      activeHoverImgPill = null;
    }
    hoveredImageEl = null;
  }

  function scheduleHideHoverImgPill() {
    clearTimeout(hoverImgHideTimer);
    hoverImgHideTimer = setTimeout(hideHoverImgPill, 220);
  }

  function findDiagramImageAtPoint(x, y) {
    if (document.fullscreenElement) return null;
    const els = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    for (const el of els) {
      if (el === host || el.closest?.('#scilocaltranslate-host')) return null;
      if (el.tagName === 'IMG') {
        const r = el.getBoundingClientRect();
        if (r.width >= 180 && r.height >= 120) return el;
      }
    }
    return null;
  }

  function showHoverImgPillFor(imgEl) {
    if (!imgEl || !imgEl.isConnected || document.fullscreenElement) return;
    clearTimeout(hoverImgHideTimer);
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 120 || rect.bottom < 0 || rect.top > window.innerHeight) {
      hideHoverImgPill();
      return;
    }
    hoveredImageEl = imgEl;
    if (!activeHoverImgPill) {
      const pill = document.createElement('button');
      pill.className = 'pr-img-hover-pill';
      pill.textContent = '🖼 译图';
      pill.title = '图内就地翻译（保留原图版面）';
      pill.addEventListener('mouseenter', () => clearTimeout(hoverImgHideTimer));
      pill.addEventListener('mouseleave', scheduleHideHoverImgPill);
      pill.addEventListener('mousedown', (ev) => ev.stopPropagation());
      pill.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const targetImg = hoveredImageEl;
        hideHoverImgPill();
        if (!targetImg) return;
        const b64 = await extractImageBase64(targetImg, targetImg.currentSrc || targetImg.src || '');
        if (!b64) {
          showInputPill(
            { left: ev.clientX, top: ev.clientY },
            '未能直接读取该图，请按 Alt+S 后按 Tab 框选图内翻译',
            null,
            null,
            3500
          );
          return;
        }
        const r = targetImg.getBoundingClientRect();
        openInPlaceImageOverlay({
          origBase64: b64,
          imgEl: targetImg,
          x: Math.max(16, r.left),
          y: Math.max(16, r.top),
        });
      });
      layer.appendChild(pill);
      activeHoverImgPill = pill;
    }
    const left = Math.min(window.innerWidth - 78, Math.max(8, rect.right - 72));
    const top = Math.min(window.innerHeight - 34, Math.max(8, rect.top + 8));
    activeHoverImgPill.style.left = `${left}px`;
    activeHoverImgPill.style.top = `${top}px`;
  }

  document.addEventListener('scroll', hideHoverImgPill, { passive: true, capture: true });

  document.addEventListener('fullscreenchange', () => {
    const fs = Boolean(document.fullscreenElement);
    if (bilingualEngine.hudEl) {
      bilingualEngine.hudEl.style.display = fs ? 'none' : '';
    }
    if (fs) {
      removeTriggerDot();
      hideHoverImgPill();
    }
  });

  document.addEventListener('mousemove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    lastHoverElement = e.target;
    if (e.target === host) return;
    const imgCandidate = findDiagramImageAtPoint(e.clientX, e.clientY);
    if (imgCandidate) {
      showHoverImgPillFor(imgCandidate);
    } else if (activeHoverImgPill) {
      scheduleHideHoverImgPill();
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (e.target !== host) {
      closeContextMenu();
      removeTriggerDot();
    }
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0 || e.target === host || document.fullscreenElement) return;
    const curHost = location.hostname || '';
    if (Array.isArray(settings.disabledHosts) && curHost && settings.disabledHosts.includes(curHost)) {
      removeTriggerDot();
      return;
    }
    const inEditable = isEditableElement(e.target);
    setTimeout(() => {
      const sel = window.getSelection();
      const text = (sel ? sel.toString() : '').trim();
      if (!text || text.length < 2 || text.length > 4000 || isNoiseSelection(text)) {
        removeTriggerDot();
        return;
      }
      const anchorX = e.clientX + 10;
      const anchorY = e.clientY + 12;

      // Protect drafts in input/textarea/contenteditable: never auto-fire instantSelect
      if (settings.instantSelect && !inEditable) {
        createFloatingCard({ x: anchorX, y: anchorY, sourceText: text });
        return;
      }

      removeTriggerDot();
      const dot = document.createElement('button');
      dot.className = 'trigger-dot';
      dot.textContent = '译';
      dot.title = '点击本地翻译';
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

  // --- Offline Input-Box Translation (Alt+`) with Race Protection & Undo ---
  function clearInputPill() {
    if (activeInputPill) {
      activeInputPill.remove();
      activeInputPill = null;
    }
  }

  function showInputPill(anchorRect, text, actionLabel = null, onAction = null, autoHideMs = 0) {
    clearInputPill();
    const pill = document.createElement('div');
    pill.className = 'pr-input-pill';
    const span = document.createElement('span');
    span.textContent = text;
    pill.appendChild(span);
    if (actionLabel && onAction) {
      const btn = document.createElement('button');
      btn.textContent = actionLabel;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onAction();
        clearInputPill();
      });
      pill.appendChild(btn);
    }
    layer.appendChild(pill);
    activeInputPill = pill;
    const left = Math.max(12, Math.min(window.innerWidth - 280, (anchorRect?.left || 24)));
    const top = Math.max(12, (anchorRect?.top || 60) - 36);
    pill.style.left = `${left}px`;
    pill.style.top = `${top}px`;
    if (autoHideMs > 0) {
      setTimeout(() => {
        if (activeInputPill === pill) clearInputPill();
      }, autoHideMs);
    }
  }

  function readEditableValue(el) {
    if (!el) return '';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el.value || '';
    return el.innerText || el.textContent || '';
  }

  function replaceEditableValue(el, newText) {
    if (!el || !el.isConnected) return false;
    el.focus();
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      try {
        el.select();
        if (document.execCommand('insertText', false, newText)) return true;
      } catch {
        // fallback below
      }
      el.value = newText;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      if (document.execCommand('insertText', false, newText)) return true;
    } catch {
      // fallback below
    }
    el.innerText = newText;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  async function translateFocusedInputBox() {
    const active = document.activeElement;
    if (!isEditableElement(active)) return;
    const el = active.isContentEditable || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'
      ? active
      : active.closest?.('[contenteditable="true"], [contenteditable=""], textarea, input');
    if (!el) return;

    const snapshot = readEditableValue(el);
    const trimmed = snapshot.trim();
    if (!trimmed) return;
    const rect = el.getBoundingClientRect();
    showInputPill(rect, `本地翻译输入框中 (${settings.model})…`);

    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_INPUT_ONCE',
        text: trimmed,
      });
      if (!resp?.ok || !resp.text) {
        showInputPill(rect, `翻译失败：${resp?.error || 'Ollama 未连接'}`, null, null, 3500);
        return;
      }
      const translated = cleanTranslation(resp.text);
      // Race-condition protection: never clobber if user edited or switched away
      if (!el.isConnected || readEditableValue(el) !== snapshot) {
        showInputPill(
          rect,
          '输入框内容已变更，未覆盖新内容',
          '复制译文',
          () => navigator.clipboard.writeText(translated).catch(() => {}),
          6000
        );
        return;
      }
      replaceEditableValue(el, translated);
      showInputPill(
        rect,
        '✓ 已替换为本地译文',
        '撤销',
        () => replaceEditableValue(el, snapshot),
        5000
      );
    } catch (err) {
      showInputPill(rect, `输入框翻译失败：${err?.message || err}`, null, null, 3500);
    }
  }

  // --- 3-Tier Zero-New-Permission Image Capture & Web In-Place Diagram Overlay ---
  async function extractImageBase64(imgEl, srcUrl) {
    // Tier 1: Direct natural-resolution canvas read (same-origin / CORS-enabled images)
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      try {
        const c = document.createElement('canvas');
        c.width = imgEl.naturalWidth;
        c.height = imgEl.naturalHeight;
        c.getContext('2d').drawImage(imgEl, 0, 0);
        return c.toDataURL('image/png').split(',')[1];
      } catch {
        // Cross-origin tainted canvas -> proceed to Tier 2
      }
    }
    // Tier 2: Service worker fetch (works when server allows fetch without extra permissions)
    const url = srcUrl || imgEl?.currentSrc || imgEl?.src || '';
    if (url && /^https?:\/\//.test(url)) {
      try {
        const r = await chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_BASE64', url });
        if (r?.ok && r.base64) return r.base64;
      } catch {
        // Proceed to Tier 3
      }
    }
    // Tier 3: Zero-permission visible-tab crop via activeTab captureVisibleTab
    if (imgEl && imgEl.isConnected) {
      const rect = imgEl.getBoundingClientRect();
      if (rect.width >= 20 && rect.height >= 20) {
        const cap = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' });
        if (cap?.ok && cap.dataUrl) {
          const shot = new Image();
          shot.src = cap.dataUrl;
          await shot.decode();
          const sx = shot.naturalWidth / window.innerWidth;
          const sy = shot.naturalHeight / window.innerHeight;
          const vx = Math.max(0, rect.left);
          const vy = Math.max(0, rect.top);
          const vw = Math.min(window.innerWidth - vx, rect.right - vx);
          const vh = Math.min(window.innerHeight - vy, rect.bottom - vy);
          if (vw >= 12 && vh >= 12) {
            const cw = Math.max(1, Math.round(vw * sx));
            const ch = Math.max(1, Math.round(vh * sy));
            const c = document.createElement('canvas');
            c.width = cw;
            c.height = ch;
            c.getContext('2d').drawImage(shot, Math.round(vx * sx), Math.round(vy * sy), cw, ch, 0, 0, cw, ch);
            return c.toDataURL('image/png').split(',')[1];
          }
        }
      }
    }
    return '';
  }

  async function openInPlaceImageOverlay({ origBase64, imgEl = null, x = 100, y = 80 }) {
    if (!origBase64) return;
    const origDataUrl = `data:image/png;base64,${origBase64}`;
    let translatedDataUrl = '';
    let translatedBase64 = '';
    let activeModel = settings.model;
    let reqSeq = 0;
    let destroyed = false;
    let zoom = 1.0;
    let splitMode = false;
    let peekOrig = false;
    let overlayApplied = false;
    let savedOrigSrc = imgEl ? imgEl.src : '';
    let savedOrigSrcset = imgEl ? imgEl.srcset : '';

    const card = document.createElement('div');
    card.className = 'pr-img-card';
    card.style.left = `${Math.max(16, Math.min(window.innerWidth - 460, x))}px`;
    card.style.top = `${Math.max(16, Math.min(window.innerHeight - 360, y))}px`;

    const bar = document.createElement('div');
    bar.className = 'pr-img-bar';
    const titleEl = document.createElement('span');
    titleEl.className = 'pr-img-title';
    titleEl.textContent = '🖼 图内就地翻译中…';
    const actions = document.createElement('div');
    actions.className = 'pr-img-actions';

    const mkBtn = (label, title) => {
      const b = document.createElement('button');
      b.className = 'pr-img-btn';
      b.textContent = label;
      if (title) b.title = title;
      return b;
    };

    const btnModel = mkBtn(`${shortModelLabel(activeModel)} ▾`, `切换翻译模型（当前：${activeModel}）`);
    btnModel.classList.add('pr-img-model-btn');
    const btnOrig = mkBtn('原图', '按住 Space 也可闪看原图');
    const btnSplit = mkBtn('对照', '左右并排对照原图与译图');
    const btnOverlay = imgEl ? mkBtn('覆叠原图', '将译后图直接替换到网页原图位置（可随时恢复）') : null;
    const btnDesktop = mkBtn('桌面编辑 ↗', '发送到桌面端 TranslatedImageWindow 双击改字或单框还原');
    const btnCopy = mkBtn('复制', '复制高清译图 PNG');
    const btnSave = mkBtn('保存', '下载高清译图 PNG');
    const btnClose = mkBtn('×', '关闭 (Esc / 中键)');

    actions.append(btnModel, btnOrig, btnSplit);
    if (btnOverlay) actions.append(btnOverlay);
    actions.append(btnDesktop, btnCopy, btnSave, btnClose);
    bar.append(titleEl, actions);

    const stage = document.createElement('div');
    stage.className = 'pr-img-stage';
    const loadingEl = document.createElement('div');
    loadingEl.className = 'pr-img-loading';
    loadingEl.textContent = '正在调用本机离线 OCR + 擦除重绘引擎 (:17432)…';
    stage.appendChild(loadingEl);

    const toast = document.createElement('div');
    toast.className = 'pr-toast';
    let toastTimer = null;
    const showToast = (msg) => {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('show'), 1800);
    };

    card.append(bar, stage, toast);
    layer.appendChild(card);

    let naturalW = 540;
    const renderStage = () => {
      if (!translatedDataUrl) return;
      stage.innerHTML = '';
      const targetW = Math.round(naturalW * zoom);
      if (splitMode) {
        const iOrig = document.createElement('img');
        iOrig.src = origDataUrl;
        iOrig.style.width = `${Math.round(targetW * 0.68)}px`;
        const iTrans = document.createElement('img');
        iTrans.src = translatedDataUrl;
        iTrans.style.width = `${Math.round(targetW * 0.68)}px`;
        stage.append(iOrig, iTrans);
      } else {
        const img = document.createElement('img');
        img.src = peekOrig ? origDataUrl : translatedDataUrl;
        img.style.width = `${targetW}px`;
        stage.appendChild(img);
      }
      btnOrig.classList.toggle('active', peekOrig && !splitMode);
      btnSplit.classList.toggle('active', splitMode);
    };

    const restorePageImg = () => {
      if (overlayApplied && imgEl && imgEl.isConnected) {
        imgEl.src = savedOrigSrc;
        imgEl.srcset = savedOrigSrcset;
        overlayApplied = false;
        if (btnOverlay) {
          btnOverlay.textContent = '覆叠原图';
          btnOverlay.classList.remove('active');
        }
      }
    };

    const onKeyDown = (ev) => {
      if (ev.code === 'Space' && !ev.repeat && translatedDataUrl && !isEditableElement(document.activeElement)) {
        ev.preventDefault();
        peekOrig = true;
        renderStage();
      }
    };
    const onKeyUp = (ev) => {
      if (ev.code === 'Space' && peekOrig) {
        peekOrig = false;
        renderStage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // Drag bar
    let dragging = false;
    let sx = 0, sy = 0, ox = 0, oy = 0;
    bar.addEventListener('mousedown', (ev) => {
      if (ev.button === 1) { ev.preventDefault(); cardApi.destroy(); return; }
      if (ev.button !== 0 || ev.target.closest('button')) return;
      dragging = true;
      sx = ev.clientX; sy = ev.clientY;
      ox = parseFloat(card.style.left) || 0;
      oy = parseFloat(card.style.top) || 0;
      ev.preventDefault();
    });
    const onMove = (ev) => {
      if (!dragging) return;
      card.style.left = `${ox + (ev.clientX - sx)}px`;
      card.style.top = `${oy + (ev.clientY - sy)}px`;
    };
    const onUp = () => { dragging = false; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    stage.addEventListener('wheel', (ev) => {
      if (!translatedDataUrl) return;
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.12 : 0.89;
      zoom = Math.max(0.35, Math.min(3.0, zoom * factor));
      renderStage();
      showToast(`${Math.round(zoom * 100)}%`);
    }, { passive: false });

    const cardApi = {
      destroy: () => {
        destroyed = true;
        reqSeq += 1;
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        openCards.delete(cardApi);
        card.remove();
      },
    };
    openCards.add(cardApi);

    btnOrig.addEventListener('click', () => {
      splitMode = false;
      peekOrig = !peekOrig;
      renderStage();
    });
    btnSplit.addEventListener('click', () => {
      splitMode = !splitMode;
      if (splitMode) peekOrig = false;
      renderStage();
    });
    if (btnOverlay) {
      btnOverlay.addEventListener('click', () => {
        if (!translatedDataUrl || !imgEl || !imgEl.isConnected) return;
        if (!overlayApplied) {
          imgEl.srcset = '';
          imgEl.src = translatedDataUrl;
          overlayApplied = true;
          btnOverlay.textContent = '恢复原图';
          btnOverlay.classList.add('active');
          showToast('✓ 已覆叠到网页原图');
        } else {
          restorePageImg();
          showToast('已恢复网页原图');
        }
      });
    }
    btnDesktop.addEventListener('click', async () => {
      const r = await chrome.runtime.sendMessage({
        type: 'OPEN_IMAGE_IN_DESKTOP',
        imageBase64: origBase64,
        model: activeModel,
      });
      if (r?.ok) showToast('✓ 已在桌面端打开分层编辑窗');
      else showToast('请先启动桌面端 SciLocalTranslate');
    });
    btnCopy.addEventListener('click', async () => {
      if (!translatedBase64) return;
      try {
        const bin = atob(translatedBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'image/png' });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('✓ 已复制译图 PNG');
      } catch {
        showToast('复制失败，请使用「保存」');
      }
    });
    btnSave.addEventListener('click', () => {
      if (!translatedDataUrl) return;
      const a = document.createElement('a');
      a.href = translatedDataUrl;
      a.download = `scilocaltranslate-diagram-${Date.now()}.png`;
      a.click();
      showToast('✓ 已下载译图 PNG');
    });
    btnClose.addEventListener('click', () => cardApi.destroy());

    const runInPlaceTranslate = async (modelToUse) => {
      const mySeq = ++reqSeq;
      activeModel = modelToUse || settings.model;
      btnModel.textContent = `${shortModelLabel(activeModel)} ▾`;
      btnModel.title = `切换翻译模型（当前：${activeModel}）`;
      titleEl.textContent = `🖼 图内翻译中 (${shortModelLabel(activeModel)})…`;
      if (!translatedDataUrl) {
        stage.innerHTML = '';
        const l = document.createElement('div');
        l.className = 'pr-img-loading';
        l.textContent = '正在调用本机离线 OCR + 擦除重绘引擎 (:17432)…';
        stage.appendChild(l);
      } else {
        showToast(`使用 ${shortModelLabel(activeModel)} 重译中…`);
      }

      const resp = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_IMAGE_INPLACE',
        imageBase64: origBase64,
        model: activeModel,
        targetLang: settings.targetLang,
      });
      if (destroyed || mySeq !== reqSeq) return;

      if (!resp?.ok) {
        if (resp?.bridgeOffline) {
          cardApi.destroy();
          const fallback = createFloatingCard({ x, y, imageBase64: origBase64 });
          showInputPill(
            { left: x, top: y + 40 },
            '桌面端未启动，已切本机 VLM 看图译文（启动桌面端可图内重绘）',
            null,
            null,
            4500
          );
          return fallback;
        }
        showToast(`图内翻译失败：${resp?.error || '未知错误'}`);
        return;
      }

      translatedBase64 = resp.image_base64;
      translatedDataUrl = `data:image/png;base64,${translatedBase64}`;
      const probe = new Image();
      probe.src = translatedDataUrl;
      await probe.decode().catch(() => {});
      if (destroyed || mySeq !== reqSeq) return;
      const maxInitW = Math.min(window.innerWidth * 0.72, 860);
      naturalW = Math.min(maxInitW, Math.max(280, probe.naturalWidth || 540));

      const tCnt = resp.translated_count ?? (resp.blocks?.length || 0);
      const sCnt = resp.skipped_count ?? 0;
      const sec = resp.translate_ms ? `${(resp.translate_ms / 1000).toFixed(1)}s` : '';
      titleEl.textContent = `🖼 重绘 ${tCnt} 处${sCnt ? ` · 保留 ${sCnt} 处` : ''}${sec ? ` · ${sec}` : ''}`;
      if (overlayApplied && imgEl && imgEl.isConnected) {
        imgEl.src = translatedDataUrl;
      }
      renderStage();
      requestAnimationFrame(() => {
        const pos = clampPosition(parseFloat(card.style.left) || x, parseFloat(card.style.top) || y, card);
        card.style.left = `${pos.left}px`;
        card.style.top = `${pos.top}px`;
      });
    };

    const openImageModelPopover = (anchor) => {
      closeContextMenu();
      const backdrop = document.createElement('div');
      backdrop.className = 'pr-menu-backdrop';
      backdrop.addEventListener('mousedown', (ev) => { ev.stopPropagation(); closeContextMenu(); });
      layer.appendChild(backdrop);
      activeMenuBackdrop = backdrop;

      const models = Array.from(new Set([activeModel, settings.model, ...(installedModels || [])])).filter(Boolean);
      const sub = openCompactSubmenu(
        anchor,
        models.map((m) => ({
          label: `${m === activeModel ? '● ' : '○ '}${m}`,
          title: m,
          hint: m === activeModel ? '当前' : '',
          onClick: async () => {
            await runInPlaceTranslate(m);
          },
        })),
        true
      );
      activeContextMenu = sub;
      activeSubmenu = null;
    };

    btnModel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openImageModelPopover(btnModel);
    });

    // Right-click menu inside the translated image card itself!
    stage.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeContextMenu();
      const backdrop = document.createElement('div');
      backdrop.className = 'pr-menu-backdrop';
      const dismiss = (e) => { e.preventDefault(); e.stopPropagation(); closeContextMenu(); };
      backdrop.addEventListener('pointerdown', dismiss);
      backdrop.addEventListener('mousedown', dismiss);
      backdrop.addEventListener('contextmenu', dismiss);
      layer.appendChild(backdrop);
      activeMenuBackdrop = backdrop;

      const menu = document.createElement('div');
      menu.className = 'pr-menu';
      const addMItem = (label, hint, fn) => {
        const row = document.createElement('div');
        row.className = 'pr-menu-item';
        const l = document.createElement('span');
        l.textContent = label;
        row.appendChild(l);
        if (hint) {
          const r = document.createElement('span');
          r.className = 'pr-menu-hint';
          r.textContent = hint;
          row.appendChild(r);
        }
        row.addEventListener('mouseenter', closeSubmenu);
        row.addEventListener('click', (e) => { e.stopPropagation(); closeContextMenu(); fn(); });
        menu.appendChild(row);
      };
      const addMSep = () => {
        const sep = document.createElement('div');
        sep.className = 'pr-menu-sep';
        menu.appendChild(sep);
      };

      // Compact model submenu inside image card right-click menu
      const mRow = document.createElement('div');
      mRow.className = 'pr-menu-item';
      const ml = document.createElement('span');
      ml.textContent = '切换模型重译';
      const mr = document.createElement('span');
      mr.className = 'pr-menu-hint';
      mr.textContent = `${shortModelLabel(activeModel)} ▸`;
      mRow.append(ml, mr);
      const showSub = (e) => {
        e.stopPropagation();
        const models = Array.from(new Set([activeModel, settings.model, ...(installedModels || [])])).filter(Boolean);
        openCompactSubmenu(
          mRow,
          models.map((m) => ({
            label: `${m === activeModel ? '● ' : '○ '}${m}`,
            title: m,
            hint: m === activeModel ? '当前' : '',
            onClick: () => runInPlaceTranslate(m),
          })),
          false
        );
      };
      mRow.addEventListener('mouseenter', showSub);
      mRow.addEventListener('click', showSub);
      menu.appendChild(mRow);

      addMSep();
      addMItem(peekOrig ? '显示译后图' : '查看原图', 'Space', () => btnOrig.click());
      addMItem(splitMode ? '退出并排对照' : '左右并排对照', '', () => btnSplit.click());
      if (btnOverlay) addMItem(overlayApplied ? '恢复网页原图' : '覆叠到网页原图', '', () => btnOverlay.click());
      addMSep();
      addMItem('桌面分层编辑（改字/还原单框）', '↗', () => btnDesktop.click());
      addMItem('∑ 转为 VLM 公式卡片', '', () => {
        cardApi.destroy();
        createFloatingCard({ x, y, imageBase64: origBase64 });
      });
      addMSep();
      addMItem('复制高清译图 PNG', '', () => btnCopy.click());
      addMItem('保存为 PNG…', '', () => btnSave.click());
      addMItem('关闭译图浮层', 'Esc', () => cardApi.destroy());

      layer.appendChild(menu);
      const pos = clampPosition(ev.clientX, ev.clientY, menu);
      menu.style.left = `${pos.left}px`;
      menu.style.top = `${pos.top}px`;
      activeContextMenu = menu;
    });

    await runInPlaceTranslate(activeModel);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (activeContextMenu) {
        closeContextMenu();
        return;
      }
      removeTriggerDot();
      clearInputPill();
      hideHoverImgPill();
      const cards = Array.from(openCards);
      if (cards.length > 0) {
        cards[cards.length - 1].destroy();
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

  // --- In-Page Snip Capture Overlay (Alt+S, Tab switches Text <-> In-Place Image) ---
  async function startInPageSnip() {
    removeTriggerDot();
    closeContextMenu();

    const resp = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' });
    if (!resp?.ok || !resp.dataUrl) return;

    let snipMode = 'text'; // 'text' | 'image_inplace'
    const backdrop = document.createElement('div');
    backdrop.className = 'snip-backdrop';

    const modeBar = document.createElement('div');
    modeBar.className = 'snip-mode-bar';
    const btnModeText = document.createElement('button');
    btnModeText.className = 'snip-mode-pill active';
    btnModeText.textContent = '文字/公式浮窗';
    const btnModeImg = document.createElement('button');
    btnModeImg.className = 'snip-mode-pill';
    btnModeImg.textContent = '🖼 图内就地翻译';
    const modeTip = document.createElement('span');
    modeTip.className = 'snip-mode-tip';
    modeTip.textContent = 'Tab 切换 · 右键/Esc 取消';
    modeBar.append(btnModeText, btnModeImg, modeTip);

    const syncModeUi = () => {
      btnModeText.classList.toggle('active', snipMode === 'text');
      btnModeImg.classList.toggle('active', snipMode === 'image_inplace');
    };
    btnModeText.addEventListener('mousedown', (ev) => { ev.stopPropagation(); snipMode = 'text'; syncModeUi(); });
    btnModeImg.addEventListener('mousedown', (ev) => { ev.stopPropagation(); snipMode = 'image_inplace'; syncModeUi(); });

    const box = document.createElement('div');
    box.className = 'snip-box';
    box.style.display = 'none';

    backdrop.appendChild(modeBar);
    backdrop.appendChild(box);
    layer.appendChild(backdrop);

    let sx = 0;
    let sy = 0;
    let active = false;

    const cleanup = () => {
      backdrop.remove();
      window.removeEventListener('keydown', onKey, true);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanup();
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        snipMode = snipMode === 'text' ? 'image_inplace' : 'text';
        syncModeUi();
      }
    };
    window.addEventListener('keydown', onKey, true);

    backdrop.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      cleanup();
    });

    backdrop.addEventListener('mousedown', (ev) => {
      if (ev.target.closest?.('.snip-mode-bar')) return;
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
      const chosenMode = snipMode;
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
      if (chosenMode === 'image_inplace') {
        openInPlaceImageOverlay({ origBase64: base64, imgEl: null, x, y });
      } else {
        createFloatingCard({ x, y: y + h + 8, imageBase64: base64 });
      }
    });
  }

  // --- Listen to Messages from Service Worker / Popup ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings };
      renderStyles();
      if (document.getElementById('scilocaltranslate-bilingual-style')) ensureBilingualStyle(document);
      for (const root of bilingualEngine.styledRoots) {
        try {
          ensureBilingualStyle(root);
        } catch {
          // ignore
        }
      }
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_TRANSLATE_SELECTION' && msg.text) {
      createFloatingCard({ x: lastPointer.x + 12, y: lastPointer.y + 12, sourceText: msg.text });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_TRANSLATE_INPUT') {
      translateFocusedInputBox();
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CMD_TRANSLATE_IMAGE_INPLACE') {
      (async () => {
        let imgEl = lastContextImageEl;
        if ((!imgEl || !imgEl.isConnected) && msg.srcUrl) {
          imgEl = Array.from(document.images).find(
            (i) => i.currentSrc === msg.srcUrl || i.src === msg.srcUrl
          ) || null;
        }
        const b64 = await extractImageBase64(imgEl, msg.srcUrl || '');
        if (!b64) {
          showInputPill(
            { left: lastPointer.x, top: lastPointer.y },
            '未能读取该图片像素，请按 Alt+S 后按 Tab 框选图内翻译',
            null,
            null,
            4000
          );
          return;
        }
        const rect = imgEl?.getBoundingClientRect?.();
        openInPlaceImageOverlay({
          origBase64: b64,
          imgEl,
          x: rect ? Math.max(16, rect.left) : lastPointer.x,
          y: rect ? Math.max(16, rect.top) : lastPointer.y,
        });
      })();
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
