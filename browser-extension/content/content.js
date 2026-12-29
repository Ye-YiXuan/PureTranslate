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
  let activeTriggerBtn = null;
  let openCards = new Set();
  let activeContextMenu = null;
  let activeMenuBackdrop = null;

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
    let s = document.getElementById('scilocaltranslate-bilingual-style');
    if (!s) {
      s = document.createElement('style');
      s.id = 'scilocaltranslate-bilingual-style';
      document.head.appendChild(s);
    }
    const fontStack = buildFontStack();
    const lh = Math.max(1.2, Math.min(2.5, Number(settings.lineHeight) || 1.72));
    const ls = Math.max(0, Math.min(4, Number(settings.letterSpacing ?? 0.2)));
    s.textContent = `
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
    `;
    document.head.appendChild(s);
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

  function closeContextMenu() {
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
    if (api.hasLatex) addItem('复制 LaTeX 公式源码', '', api.copyLatex);
    addItem(api.isPinned ? '解锁自由拖动（灰图钉）' : '图钉锁定防误拖（蓝图钉）', '', api.togglePin);
    addItem(api.isSplit ? '收起左右对照' : '并排对照原文', '', api.toggleCompare);
    addSep();

    for (const [ck, cl] of [
      ['hide', '引用：纯净隐藏（译前剥离）'],
      ['dim', '引用：淡化角标'],
      ['keep', '引用：原样保留'],
    ]) {
      const active = (settings.citationMode || 'hide') === ck;
      addItem(`${active ? '● ' : '○ '}${cl}`, '', async () => {
        const prevHide = (settings.citationMode || 'hide') === 'hide';
        settings.citationMode = ck;
        await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { citationMode: ck } });
        if (prevHide !== (ck === 'hide')) api.retranslate(null, null);
        else api.rerender();
      });
    }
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
  const NESTED_CONTAINER_SELECTOR = 'p, h1, h2, h3, h4, li, ul, ol, blockquote, dd, figcaption, td, table, article, section';
  const SKIP_ANCESTOR_SELECTOR =
    'pre, code, kbd, samp, script, style, noscript, nav, header, footer, aside, button, textarea, input, select, svg, tool-tip, .katex, .MathJax, [contenteditable="true"], #scilocaltranslate-host';
  const HIDDEN_TEXT_SELECTOR =
    '.local-pr-bilingual-line, button, svg, script, style, noscript, template, tool-tip, [hidden], [aria-hidden="true"], .sr-only, .visually-hidden, .visuallyhidden, .screen-reader-text, .Tooltip';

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
      return `${settings.model}|${settings.targetLang}|${settings.citationMode || 'hide'}|${text}`;
    },

    isEligible(el) {
      if (!(el instanceof Element)) return false;
      if (this.observed.has(el)) return false;
      if (el.classList?.contains('local-pr-bilingual-line')) return false;
      if (el.closest(SKIP_ANCESTOR_SELECTOR)) return false;
      if (findExistingBilingualLine(el) || el.querySelector('.local-pr-bilingual-line')) return false;
      // Strict leaf-block rule: skip any container that wraps nested block/list/table children
      // (prevents GitHub commit day groups & nested <li>/<h4> from being translated twice and piled together!)
      if (el.querySelector(NESTED_CONTAINER_SELECTOR)) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 12) return false;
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
      // Recursively read ONLY visible human-readable text, skipping injected bilingual spans,
      // action buttons, SVGs, and screen-reader-only (.sr-only / hidden) accessibility descriptions.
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
            walk(node);
            if (cs.display === 'block' || cs.display === 'flex' || node.tagName === 'BR') out += ' ';
          }
        }
      };
      walk(el);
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

      // Inject placeholder in rAF for smooth rendering (flexbox/grid-safe placement)
      const line = await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(mountBilingualLine(el)))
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
      if (document.getElementById('scilocaltranslate-bilingual-style')) ensureBilingualStyle();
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
