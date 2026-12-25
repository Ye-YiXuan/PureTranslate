const statusLine = document.getElementById('statusLine');
const modelSelect = document.getElementById('modelSelect');
const langSelect = document.getElementById('langSelect');
const themeSelect = document.getElementById('themeSelect');
const chkInstant = document.getElementById('chkInstant');
const chkCpu = document.getElementById('chkCpu');

const btnSnip = document.getElementById('btnSnip');
const btnBilingual = document.getElementById('btnBilingual');
const btnClear = document.getElementById('btnClear');
const btnFreeVram = document.getElementById('btnFreeVram');

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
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
  const resp = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (!resp?.ok) {
    statusLine.textContent = '扩展后台未响应';
    statusLine.className = 'sub err';
    return;
  }

  const { ollama, bridgeOnline, settings } = resp;
  if (ollama?.ok) {
    const ocrNote = bridgeOnline ? ' · RapidOCR 桥已连' : ' · VLM 截屏可用';
    statusLine.textContent = `Ollama 已连接 (${ollama.models.length} 模型)${ocrNote}`;
    statusLine.className = 'sub ok';
  } else {
    statusLine.textContent = `未连上本机 Ollama (${ollama?.error || '请启动 Ollama'})`;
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

  langSelect.value = settings.targetLang || 'auto';
  themeSelect.value = settings.theme || 'light';
  chkInstant.checked = Boolean(settings.instantSelect);
  chkCpu.checked = Boolean(settings.cpuOnly);
}

modelSelect.addEventListener('change', async () => {
  await savePatch({ model: modelSelect.value });
});

langSelect.addEventListener('change', async () => {
  await savePatch({ targetLang: langSelect.value });
});

themeSelect.addEventListener('change', async () => {
  await savePatch({ theme: themeSelect.value });
});

chkInstant.addEventListener('change', async () => {
  await savePatch({ instantSelect: chkInstant.checked });
});

chkCpu.addEventListener('change', async () => {
  await savePatch({ cpuOnly: chkCpu.checked });
});

btnSnip.addEventListener('click', async () => {
  const ok = await sendToActiveTab({ type: 'CMD_START_SNIP' });
  if (ok) window.close();
});

btnBilingual.addEventListener('click', async () => {
  const ok = await sendToActiveTab({ type: 'CMD_TOGGLE_BILINGUAL_PAGE' });
  if (ok) window.close();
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
