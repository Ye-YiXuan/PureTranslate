const DEFAULT_SETTINGS = {
  ollamaUrl: 'http://127.0.0.1:11434',
  bridgeUrl: 'http://127.0.0.1:17432',
  model: 'hy-mt1.5:1.8b',
  vlmModel: 'qwen3.5:4b',
  targetLang: 'auto',
  translationStyle: 'default',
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
  keepAlive: '10m',
  disabledHosts: [],
};

const STYLE_PROMPTS = {
  default: '',
  academic: '保持学术论文严谨风格，关键专业术语首次出现时在中文后括号保留英文原词。',
  tech: '保持技术文档简洁干练风格，代码、参数名、API、CLI 命令与专有名词保留英文原样。',
  casual: '译成自然、干脆、有画面感的中文口语与游戏/影视台词风格，彻底去除翻译腔。',
};

const LANG_INFO = {
  zh: { en: 'Chinese', iso: 'zh-Hans', zh: '中文' },
  en: { en: 'English', iso: 'en', zh: '英语' },
  ja: { en: 'Japanese', iso: 'ja', zh: '日语' },
  ko: { en: 'Korean', iso: 'ko', zh: '韩语' },
};

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function saveSettings(patch) {
  await chrome.storage.local.set(patch);
  return await getSettings();
}

function inferStyle(modelId) {
  const lower = (modelId || '').toLowerCase();
  if (lower.includes('hy-mt') || lower.includes('hymt')) return 'hymt';
  if (lower.includes('translategemma')) return 'translategemma';
  return 'llm';
}

function detectSourceLang(text) {
  const kana = (text.match(/[\u3040-\u30ff]/g) || []).length;
  const hangul = (text.match(/[\uac00-\ud7af]/g) || []).length;
  const han = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (kana >= 2) return 'ja';
  if (hangul >= 2) return 'ko';
  if (han > 0 && han >= latin * 0.35) return 'zh';
  return 'en';
}

function buildMessages(text, modelId, targetLang, translationStyle = 'default') {
  const srcCode = detectSourceLang(text);
  const tgtCode = targetLang === 'auto' ? (srcCode === 'zh' ? 'en' : 'zh') : targetLang;
  const src = LANG_INFO[srcCode] || LANG_INFO.en;
  const tgt = LANG_INFO[tgtCode] || LANG_INFO.zh;
  const style = inferStyle(modelId);

  if (style === 'hymt') {
    const prompt =
      tgtCode === 'zh' || srcCode === 'zh'
        ? `将以下文本翻译为${tgt.zh}，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}`
        : `Translate the following segment into ${tgt.en}, without additional explanation.\n\n${text}`;
    return { style, messages: [{ role: 'user', content: prompt }] };
  }

  if (style === 'translategemma') {
    const prompt =
      `You are a professional ${src.en} (${src.iso}) to ${tgt.en} (${tgt.iso}) translator. ` +
      `Your goal is to accurately convey the meaning and nuances of the original ${src.en} text ` +
      `while adhering to ${tgt.en} grammar, vocabulary, and cultural sensitivities. ` +
      `Produce only the ${tgt.en} translation, without any additional explanations or commentary. ` +
      `Please translate the following ${src.en} text into ${tgt.en}:\n\n\n${text}`;
    return { style, messages: [{ role: 'user', content: prompt }] };
  }

  const extra = STYLE_PROMPTS[translationStyle] || '';
  return {
    style,
    messages: [
      {
        role: 'system',
        content:
          `你是一名专业精准的翻译引擎。请将用户输入准确自然地翻译为${tgt.zh}（${tgt.en}）。` +
          '严格要求：只输出最终译文，保留专有名词/代码标识符/数字格式，不要任何解释、前言或多余引号；' +
          '若原文含独立数学公式，请独占一行使用 $$...$$（若带编号如 (7) 写在 $$...$$ 末尾的 \\tag{7} 中，不要混入中文句子）；行内变量才使用 $...$。' +
          (extra ? `\n${extra}` : ''),
      },
      { role: 'user', content: text },
    ],
  };
}

// Smart academic citation pre-translation stripper (mirrors Desktop & Zotero v0.6.0)
const SW_NON_AUTHOR_RE = /^(?:Fig(?:ure)?|Table|Tab|Eq(?:uation)?|Section|Sec|Chapter|Ch|Appendix|Model|Dataset|Version|Release|Step|Case|Group|Phase|Stage|Sample|Run|Test|Trial|Part|Line|Page|Vol|No|图|表|式|公式|第\d|模型|数据集)\b/i;
const SW_NAME_CHAR = "[A-Za-z\\u00C0-\\u024F\\u1E00-\\u1EFF\\u0300-\\u036F\\u02B0-\\u02FF\\u00A8\\u00B4\\u00B8'\\-\\u2019.]";
const SW_NAME_START = "[A-Z\\u00C0-\\u024F\\u1E00-\\u1EFF]";
const SW_AUTHOR_YEAR_RE = new RegExp(
  "^(?:(?:see|cf\\.?|e\\.g\\.?,?|i\\.e\\.?,?|for\\s+example,?|also|reviewed\\s+in|adapted\\s+from|cited\\s+in|如|见|参见)\\s+)*" +
    `(?:${SW_NAME_START}${SW_NAME_CHAR}+` +
    `(?:\\s+(?:van|von|de|del|della|da|di|le|la|du|al|el|bin|st\\.?|der|den|ter|ten)\\s+${SW_NAME_START}${SW_NAME_CHAR}+|\\s+${SW_NAME_START}${SW_NAME_CHAR}+){0,3}` +
    `(?:\\s*(?:et\\s+al\\.?|(?:&|and|und|et)\\s+${SW_NAME_START}${SW_NAME_CHAR}+(?:\\s+${SW_NAME_START}${SW_NAME_CHAR}+){0,2}))?` +
    `|[\\u4e00-\\u9fff]{2,4}(?:等|(?:与|和|、)[\\u4e00-\\u9fff]{2,4})?)` +
    "[,，]?\\s*(?:19|20)\\d{2}[a-z]?(?:\\s*[,，;；]\\s*(?:(?:19|20)\\d{2}[a-z]?|[a-z]|pp?\\.?\\s*\\d+(?:\\s*[-–—]\\s*\\d+)?))*$"
);

function swStripCitations(text) {
  const s = String(text || '');
  if (!s) return s;
  const hits = [];
  const addHit = (start, end) => {
    if (end <= start) return;
    for (const h of hits) if (start < h.end && end > h.start) return;
    hits.push({ start, end });
  };
  let m;
  const bRe = /[\[【［]([1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?(?:\s*[,，;；]\s*[1-9]\d{0,2}(?:\s*[-–—]\s*[1-9]\d{0,2})?)*)[\]】］]/g;
  while ((m = bRe.exec(s)) !== null) {
    if (m.index > 0 && /(?:^|[^A-Za-z])[A-Za-z]{1,2}$/.test(s.slice(Math.max(0, m.index - 4), m.index))) continue;
    addHit(m.index, m.index + m[0].length);
  }
  const pRe = /[(（]([^()（）]{4,900})[)）]/g;
  while ((m = pRe.exec(s)) !== null) {
    const inner = m[1].trim();
    if (!/(?:19|20)\d{2}/.test(inner)) continue;
    const parts = inner.split(/\s*[;；]\s*/).filter(Boolean);
    if (parts.length && parts.every((pt) => {
      const norm = pt.replace(/[\u02C7\u02CA\u02CB\u02C6\u02DC\u00B4\u00A8\u00B8]/g, '').replace(/\s+/g, ' ').trim();
      return norm && !SW_NON_AUTHOR_RE.test(norm) && SW_AUTHOR_YEAR_RE.test(norm);
    })) {
      addHit(m.index, m.index + m[0].length);
    }
  }
  const uRe = /([.,;:!?。，；：！？)）]|(?<![A-Za-z0-9])[A-Za-z]{4,}|[\u4e00-\u9fff])([¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹,，⁻–-]*)(?![A-Za-z0-9⁰¹²³⁴⁵⁶⁷⁸⁹])/g;
  while ((m = uRe.exec(s)) !== null) addHit(m.index + m[1].length, m.index + m[0].length);
  if (!hits.length) return s;
  hits.sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const h of hits) { out += s.slice(pos, h.start); pos = h.end; }
  out += s.slice(pos);
  return out
    .replace(/[ \t]+([.,;:!?。，；：！？)）])/g, '$1')
    .replace(/([(\（])[ \t]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim() || s;
}

function buildOptions(style, cpuOnly) {
  const options =
    style === 'hymt'
      ? { temperature: 0.3, top_k: 20, top_p: 0.6, repeat_penalty: 1.05 }
      : { temperature: 0.1, top_p: 0.9 };
  if (cpuOnly) options.num_gpu = 0;
  return options;
}

// Source-aware streaming repetition loop breaker (mirrors Desktop app/stream_guard.py)
function createRepetitionGuard(sourceText) {
  const src = String(sourceText || '');
  const normLine = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  let srcMaxConsecLines = 0;
  const srcLineCounts = new Map();
  let prevL = '';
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

  let buf = '';
  let triggered = false;
  let reason = '';
  let cleanText = '';
  const trip = (r, clean) => {
    triggered = true;
    reason = r;
    cleanText = clean.replace(/\s+$/, '');
    return { triggered: true, reason, cleanText };
  };

  return {
    feed(chunk) {
      if (triggered) return { triggered: true, reason, cleanText };
      if (!chunk) return { triggered: false, reason: '', cleanText: buf };
      buf += chunk;
      if (buf.length < 24) return { triggered: false, reason: '', cleanText: buf };

      const tailShort = buf.slice(-256);
      const sn = tailShort.length;
      for (let u = 1; u <= 4; u++) {
        if (sn < u * minShortReps) continue;
        const unit = tailShort.slice(sn - u);
        if (!unit.trim()) continue;
        let cnt = 1;
        let pos = sn - u;
        while (pos - u >= 0 && tailShort.slice(pos - u, pos) === unit) { cnt++; pos -= u; }
        if (cnt >= minShortReps) return trip(`short-flood(x${cnt})`, buf.slice(0, buf.length - (cnt - 1) * u));
      }

      if (buf.includes('\n')) {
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
              return trip(`dup-lines(x${cnt})`, lines.slice(0, firstIdx + 1).join('\n'));
            }
          }
        }
      }

      const tail = buf.slice(-480);
      const tn = tail.length;
      const maxL = Math.min(96, Math.floor(tn / 4));
      for (let L = 6; L <= maxL; L++) {
        const unit = tail.slice(tn - L);
        if (unit.replace(/[\s,.;:!?，。；：！？\-–—_]+/g, '').length < 3) continue;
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
      return { triggered: false, reason: '', cleanText: buf };
    },
  };
}

// Persistent LRU translation cache (max 300 entries in chrome.storage.local)
const CACHE_STORAGE_KEY = 'slt_trans_cache_v1';
const CACHE_MAX_ENTRIES = 300;
let _memCache = null;

async function _loadCache() {
  if (_memCache) return _memCache;
  try {
    const res = await chrome.storage.local.get(CACHE_STORAGE_KEY);
    const arr = Array.isArray(res[CACHE_STORAGE_KEY]) ? res[CACHE_STORAGE_KEY] : [];
    _memCache = new Map(arr);
  } catch {
    _memCache = new Map();
  }
  return _memCache;
}

async function _persistCache() {
  if (!_memCache) return;
  try {
    await chrome.storage.local.set({ [CACHE_STORAGE_KEY]: Array.from(_memCache.entries()) });
  } catch {
    // ignore quota errors
  }
}

async function cacheGet(key) {
  const m = await _loadCache();
  if (!m.has(key)) return null;
  const val = m.get(key);
  m.delete(key);
  m.set(key, val);
  return val;
}

async function cacheSet(key, val) {
  if (!key || !val) return;
  const m = await _loadCache();
  if (m.has(key)) m.delete(key);
  m.set(key, val);
  while (m.size > CACHE_MAX_ENTRIES) {
    const oldest = m.keys().next().value;
    m.delete(oldest);
  }
  await _persistCache();
}

async function cacheClear() {
  _memCache = new Map();
  try {
    await chrome.storage.local.remove(CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function callBridgeImageTranslate(bridgeUrl, imageBase64, model, targetLang) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  try {
    const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/image_translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: imageBase64,
        model: model || 'auto',
        target_lang: targetLang || 'auto',
      }),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, error: `Bridge HTTP ${resp.status}: ${txt.slice(0, 140)}` };
    }
    return await resp.json();
  } catch (err) {
    return { ok: false, bridgeOffline: true, error: err?.message || 'Local bridge offline' };
  } finally {
    clearTimeout(timer);
  }
}

async function callBridgeImageOpen(bridgeUrl, imageBase64, model) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/image_open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: imageBase64, model: model || '' }),
      signal: ctrl.signal,
    });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    return await resp.json();
  } catch (err) {
    return { ok: false, bridgeOffline: true, error: err?.message || 'Local bridge offline' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOllamaModels(ollamaUrl) {
  try {
    const resp = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/tags`);
    if (!resp.ok) return { ok: false, models: [], error: `HTTP ${resp.status}` };
    const data = await resp.json();
    const models = (data.models || [])
      .map((m) => m.name)
      .filter((n) => n && !n.toLowerCase().includes('embed'));
    return { ok: true, models };
  } catch (err) {
    return { ok: false, models: [], error: err.message || '无法连接 Ollama' };
  }
}

async function checkBridgeHealth(bridgeUrl) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 900);
    const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    return resp.ok;
  } catch {
    return false;
  }
}

async function callBridgeOCR(bridgeUrl, imageBase64) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: imageBase64 }),
      signal: ctrl.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function unloadOllamaVram(ollamaUrl) {
  const base = ollamaUrl.replace(/\/$/, '');
  const psResp = await fetch(`${base}/api/ps`);
  if (!psResp.ok) return 0;
  const psData = await psResp.json();
  const running = (psData.models || []).map((m) => m.name).filter(Boolean);
  for (const name of running) {
    await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name, prompt: '', keep_alive: 0, stream: false }),
    });
  }
  return running.length;
}

async function streamOllamaChat(ollamaUrl, payload, onChunk, signal, sourceText = '') {
  const t0 = performance.now();
  let ttftMs = 0;
  let tokens = 0;
  const guard = createRepetitionGuard(sourceText);
  let abortedRepetition = false;
  let cleanText = '';

  const resp = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    if (resp.status === 403) {
      throw new Error('Ollama 返回 403：请在系统环境变量设置 OLLAMA_ORIGINS=* 或重载本扩展');
    }
    throw new Error(`Ollama HTTP ${resp.status}: ${errBody.slice(0, 180)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processLine = async (line) => {
    if (!line.trim()) return false;
    const obj = JSON.parse(line);
    const content = obj?.message?.content || '';
    if (content) {
      if (!ttftMs) ttftMs = performance.now() - t0;
      tokens += 1;
      const gres = guard.feed(content);
      if (gres.triggered) {
        abortedRepetition = true;
        cleanText = gres.cleanText;
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return true;
      }
      onChunk(content);
    }
    if (obj.done && typeof obj.eval_count === 'number' && obj.eval_count > 0) {
      tokens = obj.eval_count;
    }
    return false;
  };

  outer: while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (await processLine(line)) break outer;
    }
  }
  if (!abortedRepetition && buffer.trim()) {
    try {
      await processLine(buffer);
    } catch {
      // ignore partial trailing fragment
    }
  }

  return {
    ttftMs: Math.round(ttftMs),
    totalMs: Math.round(performance.now() - t0),
    tokens,
    abortedRepetition,
    cleanText,
  };
}

// --- Streaming Port Handler (content script <-> service worker) ---
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'translate-stream') return;
  let controller = null;

  port.onDisconnect.addListener(() => {
    if (controller) controller.abort();
  });

  port.onMessage.addListener((msg) => {
    (async () => {
      if (controller) controller.abort();
      controller = new AbortController();

      const settings = await getSettings();
      const modelId = msg.model || settings.model;
      const targetLang = msg.targetLang || settings.targetLang;
      const translationStyle = msg.translationStyle || settings.translationStyle || 'default';
      const citationMode = msg.citationMode || settings.citationMode || 'hide';
      const cpuOnly = typeof msg.cpuOnly === 'boolean' ? msg.cpuOnly : settings.cpuOnly;

      const safePost = (data) => {
        try {
          port.postMessage(data);
        } catch {
          // Port disconnected
        }
      };

      try {
        if (msg.type === 'TRANSLATE_TEXT') {
          const effText = citationMode === 'hide' ? swStripCitations(msg.text) : msg.text;
          const { style, messages } = buildMessages(effText, modelId, targetLang, translationStyle);
          const payload = {
            model: modelId,
            messages,
            stream: true,
            keep_alive: settings.keepAlive,
            options: buildOptions(style, cpuOnly),
          };
          if (style === 'llm') payload.think = false;

          const metrics = await streamOllamaChat(
            settings.ollamaUrl,
            payload,
            (chunk) => safePost({ type: 'CHUNK', chunk }),
            controller.signal,
            effText
          );
          safePost({ type: 'DONE', metrics, model: modelId, cpuOnly });
          return;
        }

        if (msg.type === 'TRANSLATE_IMAGE') {
          let ocrText = '';
          let ocrMs = 0;

          // Prefer ultra-fast local RapidOCR bridge if desktop app is running
          const ocrResult = await callBridgeOCR(settings.bridgeUrl, msg.imageBase64);
          if (ocrResult && ocrResult.ok) {
            ocrText = (ocrResult.text || '').trim();
            ocrMs = Math.round(ocrResult.elapsed_ms || 0);
            safePost({ type: 'OCR_DONE', text: ocrText, ocrMs });

            if (ocrText) {
              const effOcr = citationMode === 'hide' ? swStripCitations(ocrText) : ocrText;
              const { style, messages } = buildMessages(effOcr, modelId, targetLang, translationStyle);
              const payload = {
                model: modelId,
                messages,
                stream: true,
                keep_alive: settings.keepAlive,
                options: buildOptions(style, cpuOnly),
              };
              if (style === 'llm') payload.think = false;

              const metrics = await streamOllamaChat(
                settings.ollamaUrl,
                payload,
                (chunk) => safePost({ type: 'CHUNK', chunk }),
                controller.signal,
                effOcr
              );
              safePost({ type: 'DONE', metrics, ocrMs, model: modelId, cpuOnly });
              return;
            }
          }

          // Fallback: direct local VLM image translation via Ollama (no Python bridge needed)
          const vlmModel = settings.vlmModel || 'qwen3.5:4b';
          const tgtDesc =
            targetLang === 'auto'
              ? '简体中文（若图片主要是中文则译为英语）'
              : (LANG_INFO[targetLang] || LANG_INFO.zh).zh;
          safePost({ type: 'STATUS', text: `看图直译中 (${vlmModel})…` });

          const payload = {
            model: vlmModel,
            messages: [
              {
                role: 'user',
                content:
                  `请直接识别图片中的所有文字与数学公式，并将文字准确翻译为${tgtDesc}。` +
                  '要求：只输出最终译文与公式，独立公式独占一行使用 $$...$$（若带公式编号如 (7) 写在 $$...$$ 末尾的 \\tag{7} 中），行内符号使用 $...$，不要多余说明。',
                images: [msg.imageBase64],
              },
            ],
            stream: true,
            think: false,
            keep_alive: settings.keepAlive,
            options: buildOptions('llm', cpuOnly),
          };
          const metrics = await streamOllamaChat(
            settings.ollamaUrl,
            payload,
            (chunk) => safePost({ type: 'CHUNK', chunk }),
            controller.signal
          );
          safePost({ type: 'DONE', metrics, ocrMs: 0, model: vlmModel, cpuOnly });
        }
      } catch (err) {
        if (err.name === 'AbortError') return;
        safePost({ type: 'ERROR', error: err.message || String(err) });
      }
    })();
  });
});

// --- One-shot Messages ---
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const settings = await getSettings();

      if (message.type === 'GET_SETTINGS') {
        sendResponse({ ok: true, settings });
        return;
      }

      if (message.type === 'SAVE_SETTINGS') {
        const updated = await saveSettings(message.patch || {});
        // Notify all tabs to sync theme/font/opacity seamlessly
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          if (tab.id) {
            chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings: updated }).catch(() => {});
          }
        }
        sendResponse({ ok: true, settings: updated });
        return;
      }

      if (message.type === 'GET_STATUS') {
        const [ollama, bridgeOnline] = await Promise.all([
          fetchOllamaModels(settings.ollamaUrl),
          checkBridgeHealth(settings.bridgeUrl),
        ]);
        sendResponse({ ok: true, ollama, bridgeOnline, settings });
        return;
      }

      if (message.type === 'UNLOAD_VRAM') {
        const count = await unloadOllamaVram(settings.ollamaUrl);
        sendResponse({ ok: true, count });
        return;
      }

      if (message.type === 'RUN_BENCHMARK') {
        const sample =
          'Running lightweight translation models locally removes network latency and API rate limits while keeping data private.';
        const modelId = message.model || settings.model;
        const cpuOnly = typeof message.cpuOnly === 'boolean' ? message.cpuOnly : settings.cpuOnly;
        const { style, messages } = buildMessages(sample, modelId, 'zh');
        const payload = {
          model: modelId,
          messages,
          stream: true,
          keep_alive: cpuOnly ? '0s' : settings.keepAlive,
          options: buildOptions(style, cpuOnly),
        };
        if (style === 'llm') payload.think = false;
        let out = '';
        const metrics = await streamOllamaChat(
          settings.ollamaUrl,
          payload,
          (c) => {
            out += c;
          },
          undefined,
          sample
        );
        const genSec = Math.max(0.05, (metrics.totalMs - metrics.ttftMs) / 1000);
        const tps = metrics.tokens > 0 ? Math.round((metrics.tokens / genSec) * 10) / 10 : 0;
        sendResponse({ ok: true, model: modelId, cpuOnly, metrics, tps, output: out.trim() });
        return;
      }

      if (message.type === 'CAPTURE_TAB') {
        const winId = sender?.tab?.windowId;
        const dataUrl = await chrome.tabs.captureVisibleTab(winId, { format: 'png' });
        sendResponse({ ok: true, dataUrl });
        return;
      }

      if (message.type === 'CACHE_GET') {
        const value = await cacheGet(message.key);
        sendResponse({ ok: true, value });
        return;
      }

      if (message.type === 'CACHE_SET') {
        await cacheSet(message.key, message.value);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'CACHE_CLEAR') {
        await cacheClear();
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'TRANSLATE_IMAGE_INPLACE') {
        const res = await callBridgeImageTranslate(
          settings.bridgeUrl,
          message.imageBase64,
          message.model || settings.model,
          message.targetLang || settings.targetLang
        );
        sendResponse(res);
        return;
      }

      if (message.type === 'OPEN_IMAGE_IN_DESKTOP') {
        const res = await callBridgeImageOpen(
          settings.bridgeUrl,
          message.imageBase64,
          message.model || settings.model
        );
        sendResponse(res);
        return;
      }

      if (message.type === 'FETCH_IMAGE_BASE64') {
        try {
          const r = await fetch(message.url);
          if (!r.ok) {
            sendResponse({ ok: false, error: `HTTP ${r.status}` });
            return;
          }
          const buf = await r.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          const step = 0x8000;
          for (let i = 0; i < bytes.length; i += step) {
            bin += String.fromCharCode(...bytes.subarray(i, i + step));
          }
          sendResponse({ ok: true, base64: btoa(bin) });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || 'fetch failed' });
        }
        return;
      }

      if (message.type === 'TRANSLATE_INPUT_ONCE') {
        const raw = String(message.text || '').trim();
        if (!raw) {
          sendResponse({ ok: false, error: 'empty text' });
          return;
        }
        const modelId = message.model || settings.model;
        const targetLang = message.targetLang || settings.targetLang || 'auto';
        const { style, messages } = buildMessages(raw, modelId, targetLang, settings.translationStyle || 'default');
        const payload = {
          model: modelId,
          messages,
          stream: true,
          keep_alive: settings.keepAlive,
          options: buildOptions(style, settings.cpuOnly),
        };
        if (style === 'llm') payload.think = false;
        let out = '';
        const metrics = await streamOllamaChat(
          settings.ollamaUrl,
          payload,
          (c) => {
            out += c;
          },
          undefined,
          raw
        );
        const finalText = (metrics.abortedRepetition && metrics.cleanText ? metrics.cleanText : out).trim();
        sendResponse({ ok: true, text: finalText, metrics, model: modelId });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message type' });
    } catch (err) {
      sendResponse({ ok: false, error: err.message || String(err) });
    }
  })();
  return true;
});

// --- Context Menus & Keyboard Commands ---
async function setupContextMenus() {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: 'local-translate-selection',
    title: '本地翻译选中文本',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'local-translate-input',
    title: '本地翻译输入框内容',
    contexts: ['editable'],
  });
  chrome.contextMenus.create({
    id: 'local-translate-image-inplace',
    title: '🖼 图内就地翻译（保留原图版面）',
    contexts: ['image'],
  });
  chrome.contextMenus.create({
    id: 'local-translate-snip',
    title: '网页框选截屏翻译 (Alt+S)',
    contexts: ['page', 'image', 'selection'],
  });
  chrome.contextMenus.create({
    id: 'local-translate-bilingual',
    title: '双语对照翻译当前网页 (Alt+B)',
    contexts: ['page'],
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  await setupContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  try {
    if (info.menuItemId === 'local-translate-selection' && info.selectionText) {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'CMD_TRANSLATE_SELECTION',
        text: info.selectionText,
      });
    } else if (info.menuItemId === 'local-translate-input') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_TRANSLATE_INPUT' });
    } else if (info.menuItemId === 'local-translate-image-inplace') {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'CMD_TRANSLATE_IMAGE_INPLACE',
        srcUrl: info.srcUrl || '',
      });
    } else if (info.menuItemId === 'local-translate-snip') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_START_SNIP' });
    } else if (info.menuItemId === 'local-translate-bilingual') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_TOGGLE_BILINGUAL_PAGE' });
    }
  } catch (err) {
    console.warn('Cannot message tab:', err.message);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  try {
    if (command === 'snip-translate') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_START_SNIP' });
    } else if (command === 'bilingual-page') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_TOGGLE_BILINGUAL_PAGE' });
    } else if (command === 'translate-input') {
      await chrome.tabs.sendMessage(tab.id, { type: 'CMD_TRANSLATE_INPUT' });
    }
  } catch (err) {
    console.warn('Command delivery skipped on restricted page:', err.message);
  }
});
