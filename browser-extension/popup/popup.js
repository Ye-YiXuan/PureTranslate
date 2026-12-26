const statusLine = document.getElementById('statusLine');
const modelSelect = document.getElementById('modelSelect');
const styleSelect = document.getElementById('styleSelect');
const langSelect = document.getElementById('langSelect');
const themeSelect = document.getElementById('themeSelect');
const ollamaUrlInput = document.getElementById('ollamaUrlInput');
const chkInstant = document.getElementById('chkInstant');
const chkCpu = document.getElementById('chkCpu');
const chkDisableSite = document.getElementById('chkDisableSite');
const disableSiteLabel = document.getElementById('disableSiteLabel');
const benchBox = document.getElementById('benchBox');

const btnSnip = document.getElementById('btnSnip');
const btnBilingual = document.getElementById('btnBilingual');
const btnBench = document.getElementById('btnBench');
const btnClear = document.getElementById('btnClear');
const btnFreeVram = document.getElementById('btnFreeVram');

const isZh = (navigator.language || 'zh').toLowerCase().startsWith('zh');
const L = isZh
  ? {
      snip: '网页框选翻译',
      bi: '双语翻译本页',
      bench: '⚡ 翻译测速',
      clear: '清除页内译文',
      free: '释放 Ollama 显存',
      connected: (n, bridge) => `Ollama 已连接 (${n} 模型)${bridge ? ' · RapidOCR 桥已连' : ' · VLM 截屏可用'}`,
      offline: (err) => `未连上 Ollama (${err || '请检查地址'})`,
      disableHost: (h) => `在 ${h} 禁用划词`,
      noHost: '当前页无需禁用划词',
    }
  : {
      snip: 'Snip Webpage',
      bi: 'Bilingual Page',
      bench: '⚡ Benchmark',
      clear: 'Clear Page',
      free: 'Unload Ollama VRAM',
      connected: (n, bridge) => `Ollama ready (${n} models)${bridge ? ' · OCR Bridge' : ' · VLM Ready'}`,
      offline: (err) => `Ollama offline (${err || 'check URL'})`,
      disableHost: (h) => `Disable selection on ${h}`,
      noHost: 'Selection disabled on system page',
    };

let currentHost = '';
let disabledHosts = [];

function applyLocale() {
  btnSnip.innerHTML = `${L.snip} <span>Alt+S</span>`;
  btnBilingual.innerHTML = `${L.bi} <span>Alt+B</span>`;
  btnBench.textContent = L.bench;
  btnClear.textContent = L.clear;
  btnFreeVram.textContent = L.free;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) return false;
  try {
    await chrome.tabs.sendMessage(tab.id, message);
    return true;
  } catch {
    statusLine.textContent = '当前页面不支持注入（请切到普通网页）';
    statusLine.className = 'sub err';
    return false;
  }
}

async function savePatch(patch) {
  await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch });
}

async function init() {
  applyLocale();
  const [resp, tab] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }),
    getActiveTab(),
  ]);

  if (!resp?.ok) {
    statusLine.textContent = '扩展后台未响应';
    statusLine.className = 'sub err';
    return;
  }

  const { ollama, bridgeOnline, settings } = resp;
  if (ollama?.ok) {
    statusLine.textContent = L.connected(ollama.models.length, bridgeOnline);
    statusLine.className = 'sub ok';
  } else {
    statusLine.textContent = L.offline(ollama?.error);
    statusLine.className = 'sub err';
  }

  const models = ollama?.models?.length
    ? ollama.models
    : ['hy-mt1.5:1.8b', 'translategemma:4b', 'qwen3.5:4b'];

  modelSelect.innerHTML = '';
  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    modelSelect.appendChild(opt);
  }
  if (models.includes(settings.model)) {
    modelSelect.value = settings.model;
  }

  styleSelect.value = settings.translationStyle || 'default';
  langSelect.value = settings.targetLang || 'auto';
  themeSelect.value = settings.theme || 'light';
  ollamaUrlInput.value = settings.ollamaUrl || 'http://127.0.0.1:11434';
  chkInstant.checked = Boolean(settings.instantSelect);
  chkCpu.checked = Boolean(settings.cpuOnly);

  disabledHosts = Array.isArray(settings.disabledHosts) ? [...settings.disabledHosts] : [];
  if (tab?.url && /^https?:\/\//.test(tab.url)) {
    currentHost = new URL(tab.url).hostname;
    disableSiteLabel.textContent = L.disableHost(currentHost);
    chkDisableSite.checked = disabledHosts.includes(currentHost);
  } else {
    chkDisableSite.disabled = true;
    disableSiteLabel.textContent = L.noHost;
  }
}

modelSelect.addEventListener('change', async () => {
  await savePatch({ model: modelSelect.value });
});

styleSelect.addEventListener('change', async () => {
  await savePatch({ translationStyle: styleSelect.value });
});

langSelect.addEventListener('change', async () => {
  await savePatch({ targetLang: langSelect.value });
});

themeSelect.addEventListener('change', async () => {
  await savePatch({ theme: themeSelect.value });
});

ollamaUrlInput.addEventListener('change', async () => {
  const val = ollamaUrlInput.value.trim().replace(/\/$/, '');
  if (!val) return;
  await savePatch({ ollamaUrl: val });
  await init();
});

chkInstant.addEventListener('change', async () => {
  await savePatch({ instantSelect: chkInstant.checked });
});

chkCpu.addEventListener('change', async () => {
  await savePatch({ cpuOnly: chkCpu.checked });
});

chkDisableSite.addEventListener('change', async () => {
  if (!currentHost) return;
  const set = new Set(disabledHosts);
  if (chkDisableSite.checked) set.add(currentHost);
  else set.delete(currentHost);
  disabledHosts = Array.from(set);
  await savePatch({ disabledHosts });
});

btnSnip.addEventListener('click', async () => {
  const ok = await sendToActiveTab({ type: 'CMD_START_SNIP' });
  if (ok) window.close();
});

btnBilingual.addEventListener('click', async () => {
  const ok = await sendToActiveTab({ type: 'CMD_TOGGLE_BILINGUAL_PAGE' });
  if (ok) window.close();
});

btnBench.addEventListener('click', async () => {
  btnBench.disabled = true;
  benchBox.hidden = false;
  benchBox.textContent = `⚡ 正在测试 ${modelSelect.value} (${chkCpu.checked ? '纯CPU' : 'GPU'})…`;
  try {
    const r = await chrome.runtime.sendMessage({
      type: 'RUN_BENCHMARK',
      model: modelSelect.value,
      cpuOnly: chkCpu.checked,
    });
    if (r?.ok) {
      const m = r.metrics || {};
      const sec = ((m.totalMs || 0) / 1000).toFixed(2);
      benchBox.textContent =
        `✓ ${r.model} (${r.cpuOnly ? '纯CPU' : 'GPU'}) · 首字 ${m.ttftMs}ms · ` +
        `总计 ${sec}s · ${r.tps} tok/s\n译文：${r.output}`;
    } else {
      benchBox.textContent = `✗ 测速失败：${r?.error || '请确认 Ollama 已启动'}`;
    }
  } finally {
    btnBench.disabled = false;
  }
});

btnClear.addEventListener('click', async () => {
  const ok = await sendToActiveTab({ type: 'CMD_CLEAR_ALL' });
  if (ok) window.close();
});

btnFreeVram.addEventListener('click', async () => {
  btnFreeVram.disabled = true;
  try {
    const r = await chrome.runtime.sendMessage({ type: 'UNLOAD_VRAM' });
    statusLine.textContent = r?.count ? `已释放 ${r.count} 个显存模型` : '当前无常驻显存模型';
    statusLine.className = 'sub ok';
  } finally {
    btnFreeVram.disabled = false;
  }
});

init();
