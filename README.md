<div align="center">

<img src="docs/assets/logo.png" width="84" alt="SciLocalTranslate Logo" />

# SciLocalTranslate

**100% Local Offline Scientific & All-Scenario Translator Suite.**
Windows Desktop · In-Place Diagram Translation · Chrome/Edge Extension · Zotero 7–11 Plugin · Local OpenAI Gateway.
*Pre-translation citation filtering · Offline LaTeX math rendering & copyable LaTeX · Layered in-place image translation · Zero cloud APIs or subscriptions.*

[![Version](https://img.shields.io/badge/version-v0.8.1-0f172a?style=flat-square)](https://github.com/Ye-YiXuan/SciLocalTranslate/releases)
[![CI](https://img.shields.io/badge/ci-passing-0284c7?style=flat-square)](https://github.com/Ye-YiXuan/SciLocalTranslate/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0-10b981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Chrome%2FEdge%20%7C%20Zotero%207--11-38bdf8?style=flat-square)](#)

English | [简体中文](README.zh-CN.md)

</div>

---

## Overview & Positioning

Most open-source academic translators sit at two ends of the spectrum: **batch whole-PDF re-typesetters** (`pdf2zh` / `BabelDOC`, well suited for generating a translated PDF file, though heavier for quick paragraph-by-paragraph reading) and **plain selection popups** (`zotero-pdf-translate`, quick to trigger, where dense in-text citations like `[1, 2–4]` / `(Author et al., 2023)` disrupt sentence flow in compact local models, formulas lose structure, and diagrams cannot be translated in place).

**SciLocalTranslate `v0.8.1`** bridges that gap with a **100% local, zero-cloud pipeline** covering papers, architecture diagrams, webpages, Zotero, and real-time audio/screen subtitles:

| Capability | Plain Selection Translators | Whole-PDF Batch Tools | **SciLocalTranslate `v0.8.1`** |
| :--- | :---: | :---: | :---: |
| **In-Place Image / Diagram Translation (Desktop + Browser Right-Click)** | No / Text beside image | PDF only | **Layered offline OpenCV + QPainter (border/gradient/formula/acronym safe, browser overlay + 1-click desktop edit handoff)** |
| **Source-Aware Repetition Loop Breaker for Compact Local Models** | Rare | No | **Unified streaming `RepetitionGuard` across all 3 clients + Gateway, plus bilingual per-paragraph `⇄ Switch Model` retry** |
| **Pre-translation citation filtering (`Hide` / `Dim` / `Keep`)** | Prompt-based only | Preserves verbatim | **Native diacritic-safe filter across all 3 clients + Gateway** |
| **Offline LaTeX display equations + right-aligned `(7)` + Copy LaTeX** | No | PDF layout only | **Native MathML Core + Pure-Python 2× HiDPI SVG + Copy LaTeX** |
| **Visual Formula OCR (`∑ VLM`) for scanned / complex equations** | No | External OCR | **Built-in local VLM (`qwen3.5` / `gemma4`) + Extract LaTeX** |
| **Cross-page stitching (`+ Stitch`), Pushpin Lock & Save-to-Annotation** | No | N/A | **Native in Zotero 7–11** |
| **Live System Audio & Fixed-Region OCR Subtitles** | No | No | **WASAPI + `faster-whisper` (CPU) + OCR subtitle tracker** |

---

## Suite at a Glance

| Client | Highlights | Works Standalone? |
| :--- | :--- | :---: |
| **Windows Desktop App** (`PySide6`) | **Layered in-place diagram/UI image translation** (border/gradient/90° Y-axis/formula/acronym safe, single-box edit & restore), **source-aware repetition loop breaker**, borderless snip popups, **2× HiDPI pure-Python SVG LaTeX math**, **`∑ VLM` visual formula OCR & Extract LaTeX**, pre-translation citation filter, two-column paper OCR, `Space` peek, horizontal split, **WASAPI live audio subtitles**, **OCR subtitles**, hotkey conflict diagnostics, opt-in GitHub update check, private local history, live Typography Studio | Yes |
| **Chrome / Edge Extension** (`MV3`) | **Hover-image `🖼` pill & right-click in-place diagram translation (zero extra permissions, `Space` peek / page overlay / compact in-card model switcher / 1-click desktop edit)**, dual-mode `Alt+S` (`Tab` switches Text ↔ In-Place Image), scroll-ahead (`2.2×`) citation-filtered bilingual pages with **per-paragraph `⇄ Switch Model` retry & persistent LRU cache**, **offline input-box translation (context menu or user-bound shortcut, race-safe + undo)**, floating selection popups with native MathML + compact cascading model submenu + draft/fullscreen guards, built-in DNR CORS bypass, 5 themes | Yes *(uses local Ollama)* |
| **Zotero 7–11 Plugin** (`.xpi`) | Borderless floating popups inside PDF/EPUB Reader, **pre-translation citation filter (`Hide`/`Dim`/`Keep`)**, **streaming repetition loop breaker**, **native MathML display equations + Copy LaTeX**, **Pushpin lock (Blue/Grey)**, **cross-page stitching (`+ Stitch`)**, **Save-to-Annotation (`Save`)**, **desktop pop-out (`↗ Pop`)**, library abstract translation | Yes *(uses local Ollama)* |
| **Local OpenAI & Image Gateway** (`:17432`) | Exposes `/v1/models`, `/v1/chat/completions` (SSE + JSON, with **pre-translation citation filter**, **repetition guard** & `{v0}` placeholder protection), `/ocr`, `/image_translate`, and `/image_open` (desktop editable handoff) for **Translate for Zotero**, **pdf2zh**, or custom scripts | Runs with Desktop App |

---

## Demos

### 1. LaTeX Formula Preservation, Citation Filtering & Multi-Model Compare
![Formula Preservation and Citation Filtering Demo](docs/assets/demo-formula-citation-en.gif)

### 2. Desktop Screen Translation, `Space` Peek & Side-by-Side Comparison (`Alt + Q`)
![Desktop Screen Translation Demo](docs/assets/demo-desktop-en.gif)

### 3. Zotero 7–11 — Cross-Page Stitching (`+ Stitch`), Scroll-Follow & Horizontal Split
![Zotero Cross-Page Stitching Demo](docs/assets/demo-zotero-stitch-en.gif)

### 4. Multi-Model Compare Tabs & Live Typography / 5-Theme Studio
![Typography and Multi-Model Studio Demo](docs/assets/demo-typography-models-en.gif)

### 5. Real-Time System Audio Live Subtitles *(Tray / Optional Hotkey)*
![Audio Live Subtitle Demo](docs/assets/demo-audio-subtitle-en.gif)

### 6. Browser Extension — Scroll-Ahead Immersive Bilingual Translation (`Alt + B`)
![Browser Bilingual Demo](docs/assets/demo-web-bilingual-en.gif)

---

## Key Features

- **In-Place Diagram, Chart & UI Image Translation (`v0.7.0–v0.8.0`, Desktop + Browser + `/image_translate`)**:
  - **Desktop**: Press `Alt + Q` → hit **`Tab`** (or click the top capsule) for direct in-place image translation, or click **`In-Img`** on any screenshot translation popup (which hides the text popup and opens the translated image).
  - **Browser**: Hover any webpage diagram to click the **`🖼`** pill, right-click any image → **In-Place Image Translate**, or press `Alt + S` → **`Tab`** to snip a diagram region. Supports `Space` original peek, side-by-side split, live page-image overlay, compact in-card model switching, and 1-click **`Desktop Edit ↗`** handoff (`/image_open`) for double-click text editing and single-box restore.
  - **Barrier-Aware Clustering & Legend Separation**: Checks foreground ink color jumps, left-margin legend badges/icons, and box/table borders so flowchart nodes and multi-row legends stay cleanly separated without merging across arrows or dividers.
  - **Border- & Gradient-Safe Erasure**: Uses interior modal color sampling + connected-component border protection for crisp solid diagrams, and OpenCV Telea stroke inpainting for smooth gradients and textured backgrounds, paired with WCAG 2.1 (`>= 4.5`) foreground contrast checks.
  - **Smart Protection Guardrails**: Automatically preserves domain acronyms (`MLP`, `CNN`, `FFN`, `DNA`, `MRI`, `Conv2d`, `ReLU`, etc. — toggleable), axis ticks/numbers, and standalone PDF math equations untouched; supports 90° rotated Y-axis labels via `RapidOCR` orientation classification.
  - **Layered Editable Output**: Hold **`Space`** to peek at the original image, toggle side-by-side split view, scroll to zoom (`0.25×–4.0×`), adjust global font scale (`A-`/`A+`), double-click any box to edit its text, right-click any box to restore the exact original region or switch to a **`∑ VLM` Formula Popup**, and copy/save lossless full-resolution PNGs.
- **Unified Scientific Reading & Formula Engine (Desktop + Browser + Zotero + Gateway)**:
  - **Pre-Translation Citation Filter (`Hide` / `Dim` / `Keep`)**: Detects numeric brackets (`[1, 2–4]`), multi-author-year citations (`(Fabijańska et al., 2017; Poláček et al., 2023)`, diacritic-safe), Unicode superscripts (`¹⁻³`), and PDF superscripts (`observed.12–15`) while preserving stats/units (`p < 0.05`, `10⁻³ m²`, `Fig. 2`, `{v0}`). Default **Hide** mode filters citations *before* calling local models to keep sentence flow natural, with one-click switching to **Dim** badges or **Keep**.
  - **100% Offline Markdown & LaTeX Formula Rendering**: Renders headings, bold/italic, code blocks, and centered display equations with right-aligned numbers (`(7)` / `\tag{7}`) — natively via **MathML Core** in Zotero & Chrome/Edge, and via a **zero-dependency pure-Python LaTeX → 2× HiDPI SVG engine** on Windows Desktop (`PySide6.QtSvg`).
  - **Visual Formula OCR (`∑ VLM`) & Copy LaTeX Source**: Snip complex/scanned equations on Desktop (`Alt + Q`) → click **`∑ VLM`** to transcribe & translate via your local vision model (`qwen3.5:4b` / `gemma4:e4b`), or right-click **`Extract LaTeX Only`** / **`Copy LaTeX Formula Source`** across all three clients for instant Overleaf/Typora pasting.
- **Borderless Floating Windows & Live Typography Studio (Desktop + Browser + Zotero)**: No bulky title bars; auto-fits content cleanly from a single word to a full paragraph. Pair separate **Latin/digit & CJK fonts** (auto-enumerates installed system fonts with cross-platform fallbacks), tune **font size, line height, letter spacing, paragraph gap, max width, opacity, and CJK-Latin auto-spacing (Pangu)** across **5 eye-friendly themes** (`Warm Paper`, `Pure White`, `Warm Sepia`, `Charcoal Dark`, `Midnight Black`).
- **Zero-Squish Source Comparison**: Hold **`Space`** for in-place original preview, click **`Split`** for a horizontal side-by-side pane, or detach the screenshot as a zoomable floating image window.
- **SciLocalTranslate for Zotero (`Zotero 7–11`)**:
  - **Pushpin Lock & Scroll-Follow**: Places translation windows beside the selected paragraph without covering body text. Click the top-left pushpin to toggle **Pinned (Blue)** — locked against accidental drags while scrolling wide formulas and following PDF scroll at 60fps — vs **Unpinned (Grey)** for smooth Pointer-Capture free dragging.
  - **Non-Overlapping Compare Tabs & Auto-Dismiss Menus**: Multi-model comparison tabs sit below the top action bar with zero overlap; clicking anywhere outside any menu (including inside the PDF iframe) dismisses it immediately.
  - **Cross-Page Stitching (`+ Stitch`), Save-to-Annotation (`Save`) & Desktop Pop-Out (`↗ Pop`)**: Stitch passages across pages/columns with automatic soft-hyphen repair (`paral-\nlelization`), save translations directly into native Zotero PDF highlight comments, pop windows out onto the desktop or a second monitor, and translate library **Title & Abstract** via right-click.
- **Built-In Local OpenAI-Compatible Gateway (`http://127.0.0.1:17432/v1`)**: Use SciLocalTranslate as a local backend for **Translate for Zotero** (auto-unwraps its `🔤 ... 🔤` prompt delimiter) or **pdf2zh** (preserves `{v0}` formula placeholders), sharing your glossary, academic style, `think: false`, CPU-only switch, and local history.
- **Dual Real-Time Subtitle Engines**:
  - **System Audio Live Subtitles** *(Tray / customizable hotkey)*: Windows WASAPI loopback (no virtual cable needed, auto-detects multi-channel devices like SteelSeries Sonar) → local `faster-whisper` (CPU `int8`, zero VRAM) → contextual `HY-MT1.5` streaming subtitles.
  - **Fixed-Region OCR Subtitles** *(Tray / customizable hotkey)*: Frame-diff gated + progressive-caption debounced OCR for unvoiced games and hardcoded subtitles.
- **Model & Scenario Freedom + Private Local History**: Always shows raw model IDs; hover any window to switch models (preserving comparison tabs) or scenarios without silently changing your model. Built-in **source-aware `RepetitionGuard`** aborts local small-model loops cleanly across all 3 clients and the local gateway. History is stored in a gitignored hidden folder (`.scilocaltranslate/history.json`, automatically migrated from legacy `.puretranslate/` if present) with configurable limits (`50` / `100` / `500` / `1000`).
- **Multi-Backend, Glossary, Conflict Diagnostics & Benchmark**: Supports **Ollama** and OpenAI-compatible servers (**LM Studio / llama.cpp / vLLM**), custom terminology glossaries, bilingual UI (`zh` / `en`), hotkey conflict diagnostics, opt-in GitHub update check, `⚡ Benchmark`, **Pure CPU Mode** (`num_gpu=0`), and one-click **Unload VRAM**.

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
> **No Git needed**: You can also download `SciLocalTranslate-desktop-v0.8.1-win64.zip` directly from [Releases](https://github.com/Ye-YiXuan/SciLocalTranslate/releases) (verify with `SHA256SUMS-v0.8.1.txt`), unzip it, and run `install.bat`.

```powershell
git clone https://github.com/Ye-YiXuan/SciLocalTranslate.git
cd SciLocalTranslate
.\install.bat
```
`install.bat` creates `.venv`, installs dependencies, pre-downloads offline RapidOCR (`PP-OCRv6` + lightweight rotation classifier) weights, and pulls the lightweight **`hy-mt1.5:1.8b`** (~1.1 GB) translation model (with an optional prompt for `qwen3.5:4b` for VLM formula recognition).

Launch silently to the system tray:
- Double-click **`start.vbs`** (silent tray mode) or **`start_debug.bat`** (with console logs).
- Customize fonts, spacing, and themes anytime via tray → **`🎨 Appearance & Typography…`**.

### 2. Load the Browser Extension (Chrome / Edge / Brave)
> **No Git needed**: Download `SciLocalTranslate-extension-v0.8.1.zip` directly from [Releases](https://github.com/Ye-YiXuan/SciLocalTranslate/releases) and unzip it, or use `browser-extension/` from this repo.

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped extension folder (or `browser-extension/`).

> Works standalone with local Ollama even when the desktop app is closed. When the desktop app is running, webpage screenshot capture (`Alt + S`) and hover/right-click in-place diagram translation automatically accelerate via its local bridge (`127.0.0.1:17432`).

### 3. Install SciLocalTranslate for Zotero (Zotero 7–11)

#### Option A — Standalone Zotero Plugin (Recommended)
1. Download `SciLocalTranslate-zotero-v0.8.1.xpi` from [Releases](https://github.com/Ye-YiXuan/SciLocalTranslate/releases) (or run `.venv\Scripts\python.exe scripts\package_zotero.py` locally).
2. Open Zotero → **Tools → Plugins** → drag `SciLocalTranslate-zotero-v0.8.1.xpi` directly into the Plugins window (or click the gear icon → **Install Plugin From File…**).
3. Open any PDF/EPUB, select text, and click **`SLT`** (or use the **`SLT`** button on the reader toolbar for settings & **Appearance & Typography**).
4. **Cross-page / cross-column stitching**: click **`+ Stitch`** on an open window, flip to the next page/column and select the continuation — SciLocalTranslate repairs hyphenated words and re-translates in place.
5. **Pop out outside Zotero**: click **`↗ Pop`** (with SciLocalTranslate Desktop running) to detach the translation onto your desktop or second monitor.

#### Option B — Connect *Translate for Zotero* / *pdf2zh* to the Local Gateway
Start SciLocalTranslate Desktop (`start.vbs`), then configure an OpenAI-compatible service:

| Setting | Value |
| :--- | :--- |
| **Base URL / Endpoint** | `http://127.0.0.1:17432/v1` |
| **API Key** | `local` *(any non-empty string)* |
| **Model** | `auto` *(follows active model, glossary & style)* or any raw model like `hy-mt1.5:1.8b` / `qwen3.5:4b` |

---

## Shortcuts & Gestures

### Desktop Global Hotkeys (streamlined in `v0.8.0` to avoid conflicts; all customizable in `config.json`)
| Shortcut | Action |
| :--- | :--- |
| `Alt + Q` | Snip & translate region — press **`Tab`** inside the snip overlay to switch directly to **In-Place Image Translation** |
| `Alt + E` | Translate clipboard text |
| *Tray / Optional* | **Live Audio Subtitles** (`audio_subtitle`), **Fixed-Region OCR Subtitles** (`realtime_subtitle`), **Snip OCR Only** (`snip_ocr`), **Translation History** (`history`), and **Direct In-Place Image Snip** (`snip_image_translate`) are available in the tray menu and can be bound to any hotkey in `config.json` |

### Floating Window Gestures (Desktop · Browser · Zotero)
| Gesture | Action |
| :--- | :--- |
| **Drag anywhere** | Move window freely (in Zotero, click the top-left pushpin to toggle **Blue = Pinned/Locked** vs **Grey = Free Drag**) |
| **Double-click** | Copy translation (in In-Place Image Translation, double-click any box to edit its translation) |
| **Middle-click / `Esc`** | Close window |
| **Hold `Space`** *(Desktop)* | In-place before/after peek of original screenshot / image / OCR text |
| **`Ctrl + Wheel`** / **Wheel** | Scale font size (text popup) or zoom image smoothly (in-place image window) |
| **`Alt + Wheel`** | Adjust window opacity (`45%–100%`) |
| **Right-click** | Switch model (compare tabs), scenario, language, typography studio, restore single box / convert to `∑ VLM`, CPU-only, free VRAM |

### Browser Extension Shortcuts (customizable at `chrome://extensions/shortcuts`)
| Shortcut | Action |
| :--- | :--- |
| `Alt + B` | Toggle immersive scroll-ahead bilingual page translation (supports Shadow DOM) |
| `Alt + S` | In-page screenshot region translation — press **`Tab`** to switch between Text/Formula card and **In-Place Image Translation** |
| *Context Menu / Optional* | **Translate Input Box** (`translate-input`, unbound by default to avoid conflicts) and **Right-Click / Hover `🖼` In-Place Diagram Translation** |

---

## Project Structure

```text
SciLocalTranslate/
├── app/
│   ├── main.py                  # Tray controller, global hotkeys & request router
│   ├── image_translator.py      # Offline in-place image translation engine (OCR/filter/cluster/inpaint)
│   ├── image_overlay_window.py  # Layered editable QPainter in-place translated image window
│   ├── popup_window.py          # Borderless floating popup, side-split drawer & image overlay
│   ├── rich_academic.py         # Pre-translation citation filter & pure-Python 2x HiDPI SVG LaTeX engine
│   ├── appearance_dialog.py     # Live CJK/Latin typography & 5-theme customization studio
│   ├── benchmark_dialog.py      # Live translation speed benchmark UI
│   ├── history_store.py         # Gitignored private local history (.scilocaltranslate/history.json)
│   ├── history_dialog.py        # Searchable local history viewer
│   ├── i18n.py                  # Automatic bilingual UI (zh / en)
│   ├── snip_overlay.py          # Multi-monitor HiDPI snipping overlay with Tab in-place mode toggle
│   ├── ocr_engine.py            # RapidOCR (PP-OCRv6 + rotation cls) & two-column reading order
│   ├── translator.py            # Streaming Ollama + OpenAI-compatible client (glossary & styles)
│   ├── stream_guard.py          # Source-aware streaming repetition loop breaker (RepetitionGuard)
│   ├── updater.py               # Privacy-safe opt-in GitHub Releases update checker & SHA-256 verifier
│   ├── subtitle_tracker.py      # Fixed-region OCR subtitle tracker with progressive debounce
│   ├── audio_subtitle.py        # WASAPI loopback multi-device auto-detect + faster-whisper ASR
│   ├── local_bridge.py          # Local HTTP /ocr, /image_translate, /image_open, /popup & OpenAI gateway (:17432)
│   ├── hotkeys.py               # Native Win32 RegisterHotKey filter
│   ├── config.py                # Config, theme presets & model registry
│   └── assets/icon.png          # Unified application icon
├── browser-extension/           # Chrome / Edge Manifest V3 extension (Shadow DOM + DNR CORS)
├── zotero-plugin/               # Standalone Zotero 7-11 plugin (.xpi) with cross-page stitching
├── installer/                   # Inno Setup 6 Windows installer script (SciLocalTranslate.iss)
├── scripts/                     # Icon generator, offline self-check & release packagers (.zip / .xpi / SHA256SUMS)
├── docs/assets/                 # Logo & README animated GIF demos
├── start.vbs                    # Silent desktop tray launcher
├── start_debug.bat              # Console debug launcher
├── benchmark.py                 # CLI speed benchmark tool
├── config.example.json          # Default configuration template
├── install.bat                  # One-click Windows setup script
├── warmup_models.py             # Offline RapidOCR pre-downloader
└── test_pipeline.py             # CPU-safe end-to-end verification suite (10 test suites)
```

---

## Acknowledgments

- Co-developed with **Gemini** (Google Antigravity).
- Powered by [Ollama](https://ollama.com/), [RapidOCR](https://github.com/RapidAI/RapidOCR), [HY-MT1.5](https://github.com/Tencent-Hunyuan/HY-MT), and [faster-whisper](https://github.com/SYSTRAN/faster-whisper).

---

## License

Released under the [GNU General Public License v3.0 (GPL-3.0)](LICENSE). You are free to use, modify, and redistribute this software under the terms of the GPL-3.0; any derivative or redistributed version must also be open-sourced under GPL-3.0.
