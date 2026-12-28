<div align="center">

# PureTranslate

**Local Offline Translator Suite with LaTeX Formula Preservation & Citation Filtering.**
PureRef-style Windows Desktop · Chrome/Edge Extension · Zotero 7–11 Plugin · Local OpenAI Gateway.
*Optional pre-translation citation filtering · Offline LaTeX math rendering & copyable LaTeX · 100% local, zero subscriptions or API limits.*

[![Version](https://img.shields.io/badge/version-v0.6.0-0f172a?style=flat-square)](https://github.com/Ye-YiXuan/PureTranslate/releases)
[![CI](https://img.shields.io/badge/ci-passing-0284c7?style=flat-square)](https://github.com/Ye-YiXuan/PureTranslate/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0-10b981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Chrome%2FEdge%20%7C%20Zotero%207--11-38bdf8?style=flat-square)](#)

English | [简体中文](README.zh-CN.md)

</div>

---

## Overview & Positioning

Most open-source academic translators sit at two ends of the spectrum: **batch whole-PDF re-typesetters** (`pdf2zh` / `BabelDOC`, well suited for generating a translated PDF file, though heavier for quick paragraph-by-paragraph reading) and **plain text selection popups** (`zotero-pdf-translate`, quick to trigger, where dense in-text citations like `[1, 2–4]` / `(Author et al., 2023)` can disrupt sentence flow in compact local models and math equations lose their layout).

PureTranslate focuses on interactive paper reading between those two workflows, running **100% locally and offline**:

| Capability | Plain Selection Translators | Whole-PDF Batch Tools | **PureTranslate `v0.6.0`** |
| :--- | :---: | :---: | :---: |
| **Instant PureRef selection / snip card** | Partial (sidebar/box) | Batch whole file | **Yes (Desktop · Browser · Zotero)** |
| **Pre-translation citation filtering (`Hide` / `Dim` / `Keep`)** | Prompt-based only | Preserves verbatim | **Native diacritic-safe filter across all 3 clients + Gateway** |
| **Offline LaTeX display equations + right-aligned `(7)` + Copy LaTeX** | No | PDF layout only | **Native MathML Core + Pure-Python 2× HiDPI SVG + Copy LaTeX** |
| **Visual Formula OCR (`∑ VLM`) for scanned / complex equations** | No | External OCR | **Built-in local VLM (`qwen3.5` / `gemma4`) + Extract LaTeX** |
| **Cross-page stitching (`+ Stitch`), Pushpin Lock & Save-to-Annotation** | No | N/A | **Native in Zotero 7–11** |

---

## Suite at a Glance

| Client | Highlights | Works Standalone? |
| :--- | :--- | :---: |
| **Windows Desktop App** (`PySide6`) | Borderless PureRef snip cards, **2× HiDPI pure-Python SVG LaTeX math**, **`∑ VLM` visual formula OCR & Extract LaTeX**, pre-translation citation filter, two-column paper OCR, `Space` peek, horizontal split, image stickers, **WASAPI live audio subtitles**, **OCR subtitles**, private local history, live Typography Studio | Yes |
| **Chrome / Edge Extension** (`MV3`) | Scroll-ahead (`2.2×`) citation-filtered immersive bilingual pages, selection PureRef cards with **native Chromium MathML equations**, pushpin lock, Copy LaTeX, in-page snip capture, built-in DNR CORS bypass, custom typography & 5 themes | Yes *(uses local Ollama)* |
| **Zotero 7–11 Plugin** (`.xpi`) | PureRef cards inside PDF/EPUB Reader, **pre-translation citation filter (`Hide`/`Dim`/`Keep`)**, **native MathML display equations + Copy LaTeX**, **Pushpin lock (Blue/Grey)**, **cross-page stitching (`+ Stitch`)**, **Save-to-Annotation (`Save`)**, **desktop pop-out (`↗ Pop`)**, library abstract translation | Yes *(uses local Ollama)* |
| **Local OpenAI Gateway** (`:17432/v1`) | Exposes `/v1/models` & `/v1/chat/completions` (SSE + JSON) with **pre-translation citation filter** & `{v0}` placeholder protection for **Translate for Zotero**, **pdf2zh**, or any OpenAI client | Runs with Desktop App |

---

## Demos

### 1. LaTeX Formula Preservation, Citation Filtering & Multi-Model Compare (`v0.6.0`)
![Formula Preservation and Citation Filtering Demo](docs/assets/demo-formula-citation-en.gif)

### 2. Desktop Screen Translation, `Space` Peek & Side-by-Side Comparison (`Alt + Q`)
![Desktop PureRef Card Demo](docs/assets/demo-desktop-en.gif)

### 3. Zotero 7–11 — Cross-Page Stitching (`+ Stitch`), Scroll-Follow & Horizontal Split
![Zotero Cross-Page Stitching Demo](docs/assets/demo-zotero-stitch-en.gif)

### 4. Same-Card Multi-Model Compare Tabs & Live Typography / 5-Theme Studio
![Typography and Multi-Model Studio Demo](docs/assets/demo-typography-models-en.gif)

### 5. Real-Time System Audio Live Subtitles (`Alt + A`)
![Audio Live Subtitle Demo](docs/assets/demo-audio-subtitle-en.gif)

### 6. Browser Extension — Scroll-Ahead Immersive Bilingual Translation (`Alt + B`)
![Browser Bilingual Demo](docs/assets/demo-web-bilingual-en.gif)

---

## Key Features

- **PureRef-Style Borderless Cards**: No permanent title bars or bulky forms. Content-fit auto-sizing from a compact single-word pill (`140×74`) to a breathable editorial paragraph.
- **Unified Academic Reading & Visual Formula Engine (Desktop + Browser + Zotero + Gateway)**:
  - **Pre-Translation Citation Filter (`Hide` / `Dim` / `Keep`)**: Automatically detects numeric brackets (`[1, 2–4]`), multi-author-year citations (`(Fabijańska et al., 2017; Poláček et al., 2023)`, diacritic-safe), Unicode superscripts (`¹⁻³`), and PDF superscripts (`observed.12–15`) while preserving stats/units (`p < 0.05`, `10⁻³ m²`, `Fig. 2`, `{v0}`). Default **Hide** mode filters in-text citations *before* calling local models to keep sentence flow uninterrupted, with one-click switching to **Dim** badges or **Keep** whenever you want to cross-reference citations.
  - **100% Offline Markdown & LaTeX Formula Rendering**: Renders headings, bold/italic, code blocks, and centered display equations with right-aligned equation numbers (`(7)` / `\tag{7}`) — natively via **MathML Core** in Zotero & Chrome/Edge, and via a **zero-dependency pure-Python LaTeX → 2× HiDPI SVG engine** in Windows Desktop (`PySide6.QtSvg`).
  - **Visual Formula OCR (`∑ VLM`) & Copy LaTeX Source**: Snip any complex equation or scanned paper block on Desktop (`Alt + Q`) → click **`∑ VLM`** to transcribe & translate formulas via your local vision model (`qwen3.5:4b` / `gemma4:e4b`), or right-click **`Extract LaTeX Only`** / **`Copy LaTeX Formula Source`** across all three clients for instant Overleaf/Typora pasting.
- **Full Typography & 5-Theme Studio (Desktop + Browser + Zotero)**: Built-in live **Appearance & Typography** panel across all three clients — pair separate **Latin/digit & CJK fonts** (auto-enumerates installed system fonts on Windows with smart cross-platform fallbacks, never requiring any single font), tune **font size, line height, letter spacing, paragraph gap, max card width, opacity, and CJK-Latin auto-spacing (Pangu)** across **5 eye-friendly themes** (`Warm Paper`, `Pure White`, `Warm Sepia`, `PureRef Dark`, `Midnight Black`).
- **Zero-Squish Source Comparison**: Hold **`Space`** for Lightroom-style in-place original preview, click **`Split`** to expand a horizontal side-by-side split pane, or spawn an independent **PureRef image sticker** (zoomable/draggable).
- **PureTranslate for Zotero (`Zotero 7–11`)**:
  - **Pushpin Lock & Scroll-Follow**: Smartly places PureRef cards beside the selected paragraph without covering what you are reading. A top-left pushpin icon toggles between **Pinned (Blue)** — locked against accidental drags while scrolling wide formulas and following PDF scroll at 60fps — and **Unpinned (Grey)** for smooth Pointer-Capture free dragging anywhere.
  - **Clean Non-Overlapping Compare Tabs & Auto-Dismiss Menus**: Multi-model comparison tabs sit cleanly below the top action bar with zero overlap; clicking anywhere outside any menu (including inside the PDF iframe) dismisses it immediately.
  - **Cross-Page & Cross-Column Stitching (`+ Stitch`)**: Select fragment 1 → click `+ Stitch` → flip to the next page/column and select fragment 2 → automatically repairs PDF line-end hyphens (`paral-\nlelization`) and re-translates the unified paragraph in place (with Undo).
  - Click **`Save`** to write the translation directly into a native Zotero PDF highlight annotation comment (updating in place if re-saved); click **`↗ Pop`** to pop any card (including stitched text) out into a native Windows desktop PureRef window draggable outside Zotero or onto another monitor; right-click any library item to translate its **Title & Abstract**.
- **Built-In Local OpenAI-Compatible Gateway (`http://127.0.0.1:17432/v1`)**: Use PureTranslate as a zero-limit local backend for **Translate for Zotero** (auto-unwraps its default `🔤 ... 🔤` prompt delimiter) or **pdf2zh** (preserves `{v0}` formula placeholders), sharing your glossary, academic style, `think: false`, CPU-only switch, and local history.
- **Dual Real-Time Subtitle Engines**:
  - **`Alt + A` System Audio Live Subtitles**: Windows WASAPI loopback (no virtual cable needed, auto-detects multi-channel devices like SteelSeries Sonar) → local `faster-whisper` (CPU `int8`, zero VRAM) → contextual `HY-MT1.5` streaming subtitles.
  - **`Alt + R` Fixed-Region OCR Subtitles**: Frame-diff gated + progressive-caption debounced OCR for unvoiced games and hardcoded subtitles.
- **Model & Scenario Freedom + Same-Card Comparison**: Always displays raw model IDs; hover any card to pick models and scenarios (`Default` / `Academic` / `Tech` / `Casual` / custom prompts in `config.json`) without ever silently auto-switching your model; switching models preserves prior outputs as instant comparison tabs.
- **Private Local History (`Alt + H`)**: Automatically saves history to a gitignored hidden folder (`.puretranslate/history.json`) with search, reopen-as-card, and configurable limits (`50` / `100` / `500` / `1000`).
- **Multi-Backend, Custom Glossary & Built-In Benchmark**: Supports **Ollama** and OpenAI-compatible servers (**LM Studio / llama.cpp / vLLM**), custom terminology glossaries, bilingual UI (`zh` / `en`), `⚡ Benchmark` (TTFT + `tok/s`), **Pure CPU Mode** (`num_gpu=0`), and one-click **Unload VRAM**.

---

## Reference Performance

Reference timings measured via `benchmark.py` (warm inference, 2-sentence English technical paragraph → Chinese; actual speed varies by hardware — run `python benchmark.py` to test on your own machine):

| Component / Model | Size | Device | TTFT | Total Time | Speed |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`translategemma:4b`** | 2.5 GB | Consumer GPU | ~60 ms | ~0.20 s | ~199 tok/s |
| **`qwen3.5:4b`** (`think: false`) | 3.4 GB | Consumer GPU | ~70 ms | ~0.23 s | ~178 tok/s |
| **`hy-mt1.5:1.8b`** (Default) | 1.1 GB | Consumer GPU | ~50 ms | ~0.32 s | ~109 tok/s |
| **`hy-mt1.5:1.8b`** (Pure CPU Mode) | 1.1 GB | Desktop CPU (0 VRAM) | ~90 ms | ~0.83 s | ~37 tok/s |
| **`RapidOCR` (`PP-OCRv6`)** | ~18 MB | CPU (8 threads) | — | ~0.55–0.95 s | Zero VRAM |
| **`faster-whisper-base`** | ~145 MB | CPU (`int8`, 8 threads) | — | ~0.71 s *(4s audio)* | Zero VRAM |

---

## Quick Start

### Prerequisites
- **Windows 10 / 11** (Desktop app; Browser & Zotero plugins work cross-platform wherever Ollama runs)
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
- Customize fonts, spacing, and themes anytime via tray → **`🎨 Appearance & Typography…`**.

### 2. Load the Browser Extension (Chrome / Edge / Brave)
> **No Git needed**: Download `PureTranslate-extension-v0.6.0.zip` directly from [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) and unzip it, or use `browser-extension/` from this repo.

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped extension folder (or `browser-extension/`).

> Works standalone with local Ollama even when the desktop app is closed. When the desktop app is running, webpage screenshot capture (`Alt + S`) automatically accelerates via its local RapidOCR bridge (`127.0.0.1:17432`).

### 3. Install PureTranslate for Zotero (Zotero 7 / 8 / 9 / 10)

#### Option A — Standalone PureRef Zotero Plugin (Recommended)
1. Download `PureTranslate-zotero-v0.6.0.xpi` from [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) (or run `.venv\Scripts\python.exe scripts\package_zotero.py` locally).
2. Open Zotero → **Tools → Plugins** → drag `PureTranslate-zotero-v0.6.0.xpi` directly into the Plugins window (or click the gear icon → **Install Plugin From File…**).
3. Open any PDF/EPUB, select text, and click **`PT`** (or use the blue **`PT`** button on the reader toolbar for settings & **Appearance & Typography**).
4. **Cross-page / cross-column stitching**: click **`+ Stitch`** on an open card, flip to the next page/column and select the continuation — PureTranslate repairs hyphenated words and re-translates in place.
5. **Pop out outside Zotero**: click **`↗ Pop`** (with PureTranslate Desktop running) to detach the card onto your desktop or second monitor.

#### Option B — Connect *Translate for Zotero* / *pdf2zh* to PureTranslate's Local Gateway
Start PureTranslate Desktop (`start.vbs`), then configure an OpenAI-compatible service:

| Setting | Value |
| :--- | :--- |
| **Base URL / Endpoint** | `http://127.0.0.1:17432/v1` |
| **API Key** | `local` *(any non-empty string)* |
| **Model** | `auto` *(follows PureTranslate active model, glossary & style)* or any raw model like `hy-mt1.5:1.8b` / `qwen3.5:4b` |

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

### Floating Card Gestures (Desktop · Browser · Zotero)
| Gesture | Action |
| :--- | :--- |
| **Drag anywhere** | Move card freely (in Zotero, click the top-left pushpin to toggle **Blue = Pinned/Locked** vs **Grey = Free Drag**) |
| **Double-click** | Copy translation |
| **Middle-click / `Esc`** | Close card |
| **Hold `Space`** *(Desktop)* | In-place before/after peek of original screenshot / OCR text |
| **`Ctrl + Wheel`** | Scale font size smoothly |
| **`Alt + Wheel`** | Adjust card opacity (`45%–100%`) |
| **Right-click** | Switch model (compare tabs), scenario, language, typography studio, CPU-only, free VRAM |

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
│   ├── main.py               # Tray controller, global hotkeys & request router
│   ├── popup_window.py       # PureRef editorial card, side-split drawer & image sticker
│   ├── appearance_dialog.py  # Live CJK/Latin typography & 5-theme customization studio
│   ├── benchmark_dialog.py   # Live translation speed benchmark UI
│   ├── history_store.py      # Gitignored private local history (.puretranslate/history.json)
│   ├── history_dialog.py     # Searchable local history viewer
│   ├── i18n.py               # Automatic bilingual UI (zh / en)
│   ├── snip_overlay.py       # Multi-monitor HiDPI screen snipping overlay
│   ├── ocr_engine.py         # RapidOCR (PP-OCRv6) + two-column vertical gutter reading order
│   ├── translator.py         # Streaming Ollama + OpenAI-compatible client (glossary & styles)
│   ├── subtitle_tracker.py   # Fixed-region OCR subtitle tracker with progressive debounce
│   ├── audio_subtitle.py     # WASAPI loopback multi-device auto-detect + faster-whisper ASR
│   ├── local_bridge.py       # Local HTTP RapidOCR + OpenAI gateway + /popup bridge (:17432)
│   ├── hotkeys.py            # Native Win32 RegisterHotKey filter
│   └── config.py             # Config, theme presets & model registry
├── browser-extension/        # Chrome / Edge Manifest V3 extension (Shadow DOM + DNR CORS)
├── zotero-plugin/            # Standalone Zotero 7-10 plugin (.xpi) with cross-page stitching
├── scripts/                  # Release packagers for Chrome (.zip) & Zotero (.xpi)
├── docs/assets/              # README animated GIF demos
├── start.vbs                 # Silent desktop tray launcher
├── start_debug.bat           # Console debug launcher
├── benchmark.py              # CLI speed benchmark tool
├── config.example.json       # Default configuration template
├── install.bat               # One-click Windows setup script
├── warmup_models.py          # Offline RapidOCR pre-downloader
└── test_pipeline.py          # CPU-safe end-to-end verification suite
```

---

## Acknowledgments

- Co-developed with **Gemini** (Google Antigravity).
- Powered by [Ollama](https://ollama.com/), [RapidOCR](https://github.com/RapidAI/RapidOCR), [HY-MT1.5](https://github.com/Tencent-Hunyuan/HY-MT), and [faster-whisper](https://github.com/SYSTRAN/faster-whisper).

---

## License

Released under the [GNU General Public License v3.0 (GPL-3.0)](LICENSE). You are free to use, modify, and redistribute this software under the terms of the GPL-3.0; any derivative or redistributed version must also be open-sourced under GPL-3.0.
