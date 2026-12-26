<div align="center">

# PureTranslate

**PureRef-inspired, 100% local & offline translator for Windows Desktop + Chrome/Edge + Zotero 7–10.**
Zero subscriptions. Zero API limits. Zero visual clutter.

[![Version](https://img.shields.io/badge/version-v0.5.0-0f172a?style=flat-square)](https://github.com/Ye-YiXuan/PureTranslate)
[![License](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Chrome%2FEdge%20%7C%20Zotero%207--10-38bdf8?style=flat-square)](#)

English | [简体中文](README.zh-CN.md)

</div>

---

## Why PureTranslate?

Most screen translators feel like bulky forms; most browser translators lock speed behind cloud subscriptions. **PureTranslate** brings **PureRef's borderless, gesture-first minimalism** together with **local lightweight models** across your desktop and browser:

- **PureRef-Style Borderless Cards**: No permanent title bars, dropdowns, or chrome. Content-fit auto-sizing from a compact single-word pill (`140×74`) to a breathable editorial paragraph (`560px`).
- **Customizable Editorial Typography & 5 Themes (Desktop + Browser + Zotero)**: Built-in live **Appearance & Typography Studio** across all three clients — pair separate **Latin/digit & CJK fonts** (auto-detects installed fonts on Windows with smart cross-platform fallback, never requiring any single font), tune **font size, line height, letter spacing, paragraph gap, max card width, opacity, and CJK-Latin auto-spacing (Pangu)** with 5 themes (`Warm Paper`, `Pure White`, `Warm Sepia`, `PureRef Dark`, `Midnight Black`).
- **Zero-Squish Source Comparison**: Hold **`Space`** for Lightroom-style in-place original preview, click **`对照`** to expand a horizontal side-by-side split pane, or spawn an independent **PureRef image sticker** (zoomable/draggable).
- **Dual Real-Time Subtitle Engines**:
  - **`Alt + A` System Audio Live Subtitles**: Windows WASAPI loopback (no virtual cable needed, auto-detects multi-channel devices like SteelSeries Sonar) → local `faster-whisper` (CPU `int8`, zero VRAM) → contextual `HY-MT1.5` streaming subtitles.
  - **`Alt + R` Fixed-Region OCR Subtitles**: Frame-diff gated + progressive-caption debounced OCR for unvoiced games and hardcoded subtitles.
- **Immersive Chrome / Edge MV3 Extension**: Scroll-ahead (`2.2×` viewport lookahead) bilingual page translation, selection PureRef floating cards, and in-page screenshot capture — connects directly to local Ollama with built-in CORS handling (no env vars required).
- **PureTranslate for Zotero (Zotero 7–10 `.xpi` Plugin)**: PureRef borderless floating cards right inside Zotero's PDF/EPUB Reader — featuring one-click **Cross-Page / Cross-Column Stitching (`+ Stitch`)** with automatic soft-hyphen repair, horizontal side-by-side comparison (no squished sidebar!), same-card multi-model compare tabs, and Library item right-click **Translate Title & Abstract**.
- **Built-In OpenAI-Compatible Local Gateway (`127.0.0.1:17432/v1`)**: While the desktop app is running, any OpenAI-compatible client (such as **Translate for Zotero** or **pdf2zh**) can point to `http://127.0.0.1:17432/v1` (model `auto` or any raw local model) to share PureTranslate's local models, glossary, academic style, `think: false`, CPU-only switch, and private history.
- **Model & Scenario Freedom + Same-Card Comparison**: Hover any card to pick raw model IDs and scenarios (`Default` / `Academic` / `Tech` / `Casual` / custom prompts in `config.json`) without ever silently auto-switching your model; switching models on a card preserves prior outputs as instant comparison tabs.
- **Private Local History (`Alt + H`)**: Automatically saves history to a gitignored hidden folder (`.puretranslate/history.json`, never pushed to GitHub) with searchable UI, reopen-as-card, and configurable capacity (`50` / `100` / `500` / `1000` entries).
- **OpenAI-Compatible Backends & Custom Glossary**: Works seamlessly with **Ollama**, **LM Studio**, **llama.cpp**, or **vLLM** (`backend: "openai"` in `config.json`), supports custom terminology glossaries (using HY-MT1.5's native terminology intervention prompt) and style presets (`academic` / `casual`), plus one-click config reload from the tray.
- **Built-In Speed Benchmark**: Measure OCR latency, TTFT, total latency, and `tok/s` right from the desktop tray (`⚡ Benchmark`), browser extension popup, or CLI (`benchmark.py`) — with one-click Markdown report copy.
- **Bilingual UI (`i18n`)**: Automatically adapts desktop menus, cards, subtitles, and browser extension UI to **English or Simplified Chinese** based on system locale (with instant switcher in the tray menu).
- **GPU-Friendly (`Pure CPU Mode` & `Free VRAM`)**: Toggle CPU-only inference (`num_gpu=0`) anytime while gaming or generating images, or unload Ollama VRAM in one click.

---

## Demos

### 1. Desktop Screen Translation & Side-by-Side Comparison (`Alt + Q`)
![Desktop PureRef Card Demo](docs/assets/demo-desktop.gif)

### 2. Real-Time System Audio Subtitles (`Alt + A`)
![Audio Live Subtitle Demo](docs/assets/demo-audio-subtitle.gif)

### 3. Browser Extension — Scroll-Ahead Bilingual Translation (`Alt + B`)
![Browser Bilingual Demo](docs/assets/demo-web-bilingual.gif)

---

## Reference Performance

Reference timings measured via `benchmark.py` (warm inference, 2-sentence English technical paragraph → Chinese; actual speed varies by hardware — run `python benchmark.py` to test on your own machine):

| Component / Model | Size | Device | TTFT | Total Time | Speed |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`translategemma:4b`** | 2.5 GB | Consumer GPU (16 GB) | ~60 ms | ~0.20 s | ~199 tok/s |
| **`qwen3.5:4b`** (`think: false`) | 3.4 GB | Consumer GPU (16 GB) | ~70 ms | ~0.23 s | ~178 tok/s |
| **`hy-mt1.5:1.8b`** (Default) | 1.1 GB | Consumer GPU (16 GB) | ~50 ms | ~0.32 s | ~109 tok/s |
| **`hy-mt1.5:1.8b`** (Pure CPU Mode) | 1.1 GB | Desktop CPU (0 VRAM) | ~90 ms | ~0.83 s | ~37 tok/s |
| **`RapidOCR` (`PP-OCRv6`)** | ~18 MB | CPU (8 threads) | — | ~0.55–0.95 s | Zero VRAM |
| **`faster-whisper-base`** | ~145 MB | CPU (`int8`, 8 threads) | — | ~0.71 s *(4s audio)* | Zero VRAM |

---

## Quick Start

### Prerequisites
- **Windows 10 / 11**
- **Python 3.11+** (or [`uv`](https://docs.astral.sh/uv/) for faster setup)
- **[Ollama](https://ollama.com/)** running locally (`http://127.0.0.1:11434`)

### 1. One-Click Desktop Setup
```powershell
git clone https://github.com/Ye-YiXuan/PureTranslate.git
cd PureTranslate
.\install.bat
```
`install.bat` creates `.venv`, installs dependencies, pre-downloads offline RapidOCR (`PP-OCRv6`) weights, and pulls the lightweight **`hy-mt1.5:1.8b`** (~1.1 GB) translation model (with an optional prompt for `qwen3.5:4b` if you want VLM image-direct translation).

Launch silently to the system tray:
- Double-click **`start.vbs`** (silent tray mode) or **`start_debug.bat`** (with console logs).
- Run a quick speed benchmark anytime via the tray menu (`⚡ 翻译速度测速`) or CLI: `.venv\Scripts\python.exe benchmark.py --cpu`.

### 2. Load the Browser Extension (Chrome / Edge / Brave)
> **No Git needed**: Download `PureTranslate-extension-v0.5.0.zip` directly from the [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) page and unzip it, or use the `browser-extension/` directory from this repo.

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped extension folder (or `browser-extension/`).

> Works standalone with local Ollama even when the desktop app is closed! When the desktop app is running, webpage screenshot capture (`Alt + S`) automatically accelerates via its local RapidOCR bridge (`127.0.0.1:17432`).

### 3. Install PureTranslate for Zotero (Zotero 7 / 8 / 9 / 10)
> **Option A — Standalone PureRef Zotero Plugin (Recommended)**:
1. Download `PureTranslate-zotero-v0.5.3.xpi` from [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) (or run `.venv\Scripts\python.exe scripts\package_zotero.py` locally).
2. Open Zotero → **Tools → Plugins** → click the gear icon → **Install Plugin From File…** (or drag the `.xpi` directly into the Plugins window).
3. Select text in any PDF/EPUB and click **`译`** (or right-click a library item → **PureTranslate: Translate Title & Abstract**).
4. **Cross-page / cross-column stitching**: click **`+ Stitch`** on an open card, flip to the next page/column and select the continuation — PureTranslate merges hyphenated words and re-translates the unified paragraph in place.

> **Option B — Use PureTranslate as a Local Engine inside *Translate for Zotero* / *pdf2zh***:
- Start PureTranslate Desktop (`start.vbs`), then configure an OpenAI-compatible service with:
  - **Base URL**: `http://127.0.0.1:17432/v1`
  - **API Key**: `local` (any non-empty string)
  - **Model**: `auto` (follows PureTranslate's active model, glossary & style) or any raw local model name such as `hy-mt1.5:1.8b` / `qwen3.5:4b`.

---

## Shortcuts & PureRef Gestures

### Desktop Global Hotkeys (customizable in `config.json`)
| Shortcut | Action |
| :--- | :--- |
| `Alt + Q` | Snip & translate region (multi-monitor & HiDPI aware, two-column paper layout support) |
| `Alt + A` | Real-time system audio live subtitles (WASAPI loopback + `faster-whisper`) |
| `Alt + R` | Fixed-region OCR live subtitles (for games / hardcoded text) |
| `Alt + W` | Snip OCR only & copy to clipboard |
| `Alt + E` | Translate clipboard text |
| `Alt + H` | Open private local translation history (`.puretranslate/history.json`) |

### Floating Card Gestures
| Gesture | Action |
| :--- | :--- |
| **Drag anywhere** | Move card freely (supports multiple pinned cards simultaneously) |
| **Double-click** | Copy translation |
| **Middle-click / `Esc`** | Close card |
| **Hold `Space`** | In-place before/after peek of original screenshot / OCR text |
| **`Ctrl + Wheel`** | Scale font size smoothly |
| **`Alt + Wheel`** | Adjust card opacity (`45%–100%`) |
| **Right-click** | Switch model (auto re-translates), language, theme, CPU-only, PureRef image sticker, free VRAM |

### Browser Extension Shortcuts
| Shortcut | Action |
| :--- | :--- |
| `Alt + B` | Toggle Immersive scroll-ahead bilingual page translation |
| `Alt + D` | Toggle inline bilingual translation on hovered paragraph |
| `Alt + T` | Open PureRef floating card for selected text or hovered paragraph |
| `Alt + S` | In-page screenshot region translation |

---

## Project Structure

```text
PureTranslate/
├── app/
│   ├── main.py              # Tray controller, global hotkeys & request router
│   ├── popup_window.py      # PureRef-style editorial card, side-split drawer & image sticker
│   ├── benchmark_dialog.py  # PureRef-style live translation speed benchmark UI
│   ├── snip_overlay.py      # Multi-monitor HiDPI screen snipping overlay
│   ├── ocr_engine.py        # RapidOCR (PP-OCRv6) + two-column reading order & smart merging
│   ├── translator.py        # Streaming Ollama + OpenAI-compatible client (glossary & styles)
│   ├── subtitle_tracker.py  # Fixed-region OCR subtitle tracker with progressive debounce
│   ├── audio_subtitle.py    # WASAPI loopback multi-device auto-detect + faster-whisper ASR
│   ├── local_bridge.py      # Local HTTP RapidOCR + OpenAI-compatible gateway (127.0.0.1:17432)
│   ├── hotkeys.py           # Native Win32 RegisterHotKey filter
│   └── config.py            # Config & model registry
├── browser-extension/       # Chrome / Edge Manifest V3 extension (Shadow DOM + DNR CORS)
├── zotero-plugin/           # Standalone Zotero 7-10 plugin (.xpi) with cross-page stitching
├── scripts/                 # Release packagers for Chrome (.zip) & Zotero (.xpi)
├── docs/assets/             # README animated GIF demos
├── start.vbs                # Silent desktop tray launcher
├── start_debug.bat          # Console debug launcher
├── benchmark.py             # CLI speed benchmark tool
├── config.example.json      # Default configuration template
├── install.bat              # One-click Windows setup script
├── warmup_models.py         # Offline RapidOCR pre-downloader
└── test_pipeline.py         # CPU-safe end-to-end verification suite
```

---

## Acknowledgments

- Co-developed with **Gemini** (Google Antigravity).
- Powered by [Ollama](https://ollama.com/), [RapidOCR](https://github.com/RapidAI/RapidOCR), [HY-MT1.5](https://github.com/Tencent-Hunyuan/HY-MT), and [faster-whisper](https://github.com/SYSTRAN/faster-whisper).

---

## License

Released under the [MIT License](LICENSE).
