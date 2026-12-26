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
          '严格要求：只输出最终译文，保留专有名词/代码标识符/数字格式，不要任何解释、前言或引号。' +
          (extra ? `\n${extra}` : ''),
      },
      { role: 'user', content: text },
    ],
  };
}

function buildOptions(style, cpuOnly) {
  const options =
    style === 'hymt'
      ? { temperature: 0.3, top_k: 20, top_p: 0.6, repeat_penalty: 1.05 }
      : { temperature: 0.1, top_p: 0.9 };
  if (cpuOnly) options.num_gpu = 0;
  return options;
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

async function streamOllamaChat(ollamaUrl, payload, onChunk, signal) {
  const t0 = performance.now();
  let ttftMs = 0;
  let tokens = 0;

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

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const obj = JSON.parse(line);
      const content = obj?.message?.content || '';
      if (content) {
        if (!ttftMs) ttftMs = performance.now() - t0;
        tokens += 1;
        onChunk(content);
      }
      if (obj.done && typeof obj.eval_count === 'number' && obj.eval_count > 0) {
        tokens = obj.eval_count;
      }
    }
  }

  return {
    ttftMs: Math.round(ttftMs),
    totalMs: Math.round(performance.now() - t0),
    tokens,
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
          const { style, messages } = buildMessages(msg.text, modelId, targetLang, translationStyle);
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
            controller.signal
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
              const { style, messages } = buildMessages(ocrText, modelId, targetLang, translationStyle);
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
                controller.signal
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
                  `请直接识别图片中的所有文字并将其准确翻译为${tgtDesc}。` +
                  '只输出最终译文，不要多余说明。',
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
          }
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
    }
  } catch (err) {
    console.warn('Command delivery skipped on restricted page:', err.message);
  }
});
