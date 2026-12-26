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
const fontFamilyInput = document.getElementById('fontFamilyInput');
const latinFontInput = document.getElementById('latinFontInput');
const rngFontSize = document.getElementById('rngFontSize');
const rngLineHeight = document.getElementById('rngLineHeight');
const rngLetterSpacing = document.getElementById('rngLetterSpacing');
const rngParaGap = document.getElementById('rngParaGap');
const rngMaxWidth = document.getElementById('rngMaxWidth');
const valFontSize = document.getElementById('valFontSize');
const valLineHeight = document.getElementById('valLineHeight');
const valLetterSpacing = document.getElementById('valLetterSpacing');
const valParaGap = document.getElementById('valParaGap');
const valMaxWidth = document.getElementById('valMaxWidth');
const chkPangu = document.getElementById('chkPangu');
const btnResetTypo = document.getElementById('btnResetTypo');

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

  fontFamilyInput.value = settings.fontFamily || 'auto';
  latinFontInput.value = settings.latinFontFamily || 'auto';
  rngFontSize.value = String(settings.fontSize ?? 14);
  rngLineHeight.value = String(settings.lineHeight ?? 1.74);
  rngLetterSpacing.value = String(settings.letterSpacing ?? 0.2);
  rngParaGap.value = String(settings.paragraphSpacing ?? 11);
  rngMaxWidth.value = String(settings.maxCardWidth ?? 540);
  chkPangu.checked = settings.panguSpacing !== false;
  syncTypoLabels();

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
  await function syncTypoLabels() {
  valFontSize.textContent = `${rngFontSize.value}px`;
  valLineHeight.textContent = `${Number(rngLineHeight.value).toFixed(2)}×`;
  valLetterSpacing.textContent = `${Number(rngLetterSpacing.value).toFixed(1)}px`;
  valParaGap.textContent = `${rngParaGap.value}px`;
  valMaxWidth.textContent = `${rngMaxWidth.value}px`;
}

fontFamilyInput.addEventListener('change', async () => {
  await savePatch({ fontFamily: fontFamilyInput.value.trim() || 'auto' });
});
latinFontInput.addEventListener('change', async () => {
  await savePatch({ latinFontFamily: latinFontInput.value.trim() || 'auto' });
});
rngFontSize.addEventListener('input', syncTypoLabels);
rngFontSize.addEventListener('change', async () => {
  await savePatch({ fontSize: Number(rngFontSize.value) });
});
rngLineHeight.addEventListener('input', syncTypoLabels);
rngLineHeight.addEventListener('change', async () => {
  await savePatch({ lineHeight: Number(rngLineHeight.value) });
});
rngLetterSpacing.addEventListener('input', syncTypoLabels);
rngLetterSpacing.addEventListener('change', async () => {
  await savePatch({ letterSpacing: Number(rngLetterSpacing.value) });
});
rngParaGap.addEventListener('input', syncTypoLabels);
rngParaGap.addEventListener('change', async () => {
  await savePatch({ paragraphSpacing: Number(rngParaGap.value) });
});
rngMaxWidth.addEventListener('input', syncTypoLabels);
rngMaxWidth.addEventListener('change', async () => {
  await savePatch({ maxCardWidth: Number(rngMaxWidth.value) });
});
chkPangu.addEventListener('change', async () => {
  await savePatch({ panguSpacing: chkPangu.checked });
});
btnResetTypo.addEventListener('click', async () => {
  const defaults = {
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
  };
  await savePatch(defaults);
  themeSelect.value = defaults.theme;
  fontFamilyInput.value = defaults.fontFamily;
  latinFontInput.value = defaults.latinFontFamily;
  rngFontSize.value = String(defaults.fontSize);
  rngLineHeight.value = String(defaults.lineHeight);
  rngLetterSpacing.value = String(defaults.letterSpacing);
  rngParaGap.value = String(defaults.paragraphSpacing);
  rngMaxWidth.value = String(defaults.maxCardWidth);
  chkPangu.checked = true;
  syncTypoLabels();
});

init();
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

function syncTypoLabels() {
  valFontSize.textContent = `${rngFontSize.value}px`;
  valLineHeight.textContent = `${Number(rngLineHeight.value).toFixed(2)}×`;
  valLetterSpacing.textContent = `${Number(rngLetterSpacing.value).toFixed(1)}px`;
  valParaGap.textContent = `${rngParaGap.value}px`;
  valMaxWidth.textContent = `${rngMaxWidth.value}px`;
}

fontFamilyInput.addEventListener('change', async () => {
  await savePatch({ fontFamily: fontFamilyInput.value.trim() || 'auto' });
});
latinFontInput.addEventListener('change', async () => {
  await savePatch({ latinFontFamily: latinFontInput.value.trim() || 'auto' });
});
rngFontSize.addEventListener('input', syncTypoLabels);
rngFontSize.addEventListener('change', async () => {
  await savePatch({ fontSize: Number(rngFontSize.value) });
});
rngLineHeight.addEventListener('input', syncTypoLabels);
rngLineHeight.addEventListener('change', async () => {
  await savePatch({ lineHeight: Number(rngLineHeight.value) });
});
rngLetterSpacing.addEventListener('input', syncTypoLabels);
rngLetterSpacing.addEventListener('change', async () => {
  await savePatch({ letterSpacing: Number(rngLetterSpacing.value) });
});
rngParaGap.addEventListener('input', syncTypoLabels);
rngParaGap.addEventListener('change', async () => {
  await savePatch({ paragraphSpacing: Number(rngParaGap.value) });
});
rngMaxWidth.addEventListener('input', syncTypoLabels);
rngMaxWidth.addEventListener('change', async () => {
  await savePatch({ maxCardWidth: Number(rngMaxWidth.value) });
});
chkPangu.addEventListener('change', async () => {
  await savePatch({ panguSpacing: chkPangu.checked });
});
btnResetTypo.addEventListener('click', async () => {
  const defaults = {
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
  };
  await savePatch(defaults);
  themeSelect.value = defaults.theme;
  fontFamilyInput.value = defaults.fontFamily;
  latinFontInput.value = defaults.latinFontFamily;
  rngFontSize.value = String(defaults.fontSize);
  rngLineHeight.value = String(defaults.lineHeight);
  rngLetterSpacing.value = String(defaults.letterSpacing);
  rngParaGap.value = String(defaults.paragraphSpacing);
  rngMaxWidth.value = String(defaults.maxCardWidth);
  chkPangu.checked = true;
  syncTypoLabels();
});

init();
