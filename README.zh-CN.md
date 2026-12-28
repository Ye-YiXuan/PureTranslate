<div align="center">

# PureTranslate

**支持公式保留与引文过滤的本地离线翻译套件**
PureRef 风格无边框交互 · Windows 桌面端 · Chrome/Edge 扩展 · Zotero 7–11 插件 · 本地 OpenAI 网关
*译前可选隐藏或淡化文内引用 · 离线渲染 LaTeX 公式并支持复制源码 · 完全本地运行，无订阅与调用限制*

[![Version](https://img.shields.io/badge/version-v0.6.0-0f172a?style=flat-square)](https://github.com/Ye-YiXuan/PureTranslate/releases)
[![CI](https://github.com/Ye-YiXuan/PureTranslate/actions/workflows/ci.yml/badge.svg)](https://github.com/Ye-YiXuan/PureTranslate/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0-10b981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Chrome%2FEdge%20%7C%20Zotero%207--11-38bdf8?style=flat-square)](#)

[English](README.md) | 简体中文

</div>

---

## 定位与特点

现有开源学术翻译工具主要分为两类：**整篇 PDF 重排工具**（如 `pdf2zh` / `BabelDOC`，适合批量输出译后文档，但在逐段精读时流程偏重）；**常规划词工具**（如 `zotero-pdf-translate`，触发快捷，但数学公式往往难以保持结构，且密集的 `[1, 2–4]` / `(Author et al., 2023)` 引文容易打断本地小模型的断句与译文连贯性）。

**PureTranslate `v0.6.0`** 专注于两者之间的论文精读场景：

| 核心能力 | 常规划词翻译插件 | 整篇 PDF 批量重排 | **PureTranslate `v0.6.0`** |
| :--- | :---: | :---: | :---: |
| **PureRef 极简随划随看浮窗** | 侧边栏/独立弹窗 | 批量生成新文件 | **三端统一（桌面 · 浏览器 · Zotero）** |
| **译前文内引用过滤（`隐藏`/`淡化`/`保留`）** | 需依赖 Prompt 约束 | 原样保留 | **原生引文识别规则（兼容东欧拆分重音符 `Polaˇcek`），三端 + 网关全覆盖** |
| **离线 LaTeX 块级公式 + 右对齐 `(7)` + 复制公式** | 无 | 仅限 PDF 版面 | **原生 MathML Core + 纯 Python 2× HiDPI SVG + 一键复制 LaTeX** |
| **复杂/扫描版公式视觉识别（`∑ VLM`）** | 无 | 需外接 OCR | **内置本地 VLM 视觉公式翻译 + 纯 LaTeX 提取** |
| **跨页续接（`+ 续接`）、蓝/灰图钉锁与一键存批注** | 无 | 不适用 | **Zotero 7–11 原生集成** |

---

## 套件总览

| 端侧组件 | 核心亮点 | 可独立使用？ |
| :--- | :--- | :---: |
| **Windows 桌面端**（`PySide6`） | PureRef 无边框截屏浮窗、**纯 Python 2× HiDPI SVG 离线公式渲染**、**`∑ VLM` 视觉公式识别与提取 LaTeX**、译前引文过滤、双栏论文 OCR、`Space` 原位闪看、左右分栏、原图贴纸、**WASAPI 音频听译**、**OCR 追字幕**、私密历史、实时排版工坊 | ✅ 是 |
| **Chrome / Edge 扩展**（`MV3`） | 向下预译 `2.2` 屏**支持引文过滤的沉浸式双语**、划词 PureRef 浮窗（**原生 Chromium MathML 公式** + 图钉锁定 + 复制 LaTeX）、网页框选截屏、内置 DNR 零跨域直连 Ollama、5 套护眼主题与排版自定义 | ✅ 是 *（直连本机 Ollama）* |
| **Zotero 7–11 插件**（`.xpi`） | PDF/EPUB 阅读器内 PureRef 浮窗、**译前引文过滤（隐藏/淡化/保留）**、**原生 MathML 独立公式块 + 复制 LaTeX**、**蓝/灰图钉防误拖**、**跨页续接（`+ 续接`）**、**一键存批注（`存批注`）**、**弹出窗外（`↗ 窗外`）**、右键译标题摘要 | ✅ 是 *（直连本机 Ollama）* |
| **本地 OpenAI 网关**（`:17432/v1`） | 开放 `/v1/models` 与 `/v1/chat/completions`（流式+非流式），内置**译前引文过滤**与 `{v0}` 公式占位符保护，可直接接入 **Translate for Zotero**、**pdf2zh** 等任意 OpenAI 客户端 | 随桌面端自动启动 |

---

## 效果演示

### 1. 公式保留、文内引用过滤与多模型对比（`v0.6.0`）
![公式保留与引文过滤演示](docs/assets/demo-formula-citation.gif)

### 2. 桌面截屏翻译、`Space` 闪看与左右并排对照（`Alt + Q`）
![桌面 PureRef 卡片演示](docs/assets/demo-desktop.gif)

### 3. Zotero 7–11 —— 跨页/跨栏无缝续接（`+ 续接`）、随段落滚动跟随与水平分栏对照
![Zotero 跨页续接演示](docs/assets/demo-zotero-stitch.gif)

### 4. 同卡多模型对比标签 + 全三端外观与排版自定义（5 套主题 & 中英字体配对）
![排版自定义与多模型对比演示](docs/assets/demo-typography-models.gif)

### 5. 系统音频实时听译字幕（`Alt + A`）
![系统音频实时听译演示](docs/assets/demo-audio-subtitle.gif)

### 6. 浏览器扩展 —— 沉浸式向下随滚双语对照（`Alt + B`）
![网页随滚双语演示](docs/assets/demo-web-bilingual.gif)

---

## 核心特性

- **PureRef 极简无边框卡片**：去掉所有常驻标题栏与冗余表单；窗口紧贴内容自动伸缩（单词可缩至 `140×74`，长段优雅收束在黄金行宽）。
- **全三端统一的学术精读与视觉公式引擎（桌面端 + 浏览器 + Zotero + 本地网关）**：
  - **译前文内引用过滤（`隐藏引用` / `淡化角标` / `原样保留`）**：三端与网关共用同一套引文识别规则（兼容方括号 `[1, 2–4]`、多作者年份 `(Fabijańska et al., 2017; Poláček et al., 2023)`、PDF.js 拆分音调符、全半角括号与上角标，同时保留统计值/单位/图表编号与 `{v0}` 占位符）。默认 **隐藏引用** 会在发送至模型前过滤文内引用，减少长串引用对断句与译文连贯性的干扰；需要定位出处时可随时切换为 **淡化角标** 或 **原样保留**。
  - **100% 离线 Markdown + LaTeX 块级公式排版**：Zotero 与浏览器使用原生 **MathML Core**，Windows 桌面端采用**零新增依赖的纯 Python LaTeX → 2× HiDPI SVG 矢量引擎**，自动将独立长公式居中成块并把编号 `(7)` / `\tag{7}` 浅灰右对齐抽离正文。
  - **本地 VLM 视觉公式识别（`∑ VLM`）与一键复制 LaTeX**：桌面端截屏（`Alt + Q`）遇到扫描版或复杂二维公式时，点击卡片 **`∑ VLM`** 直接调用本机视觉模型（`qwen3.5:4b` / `gemma4:e4b`）输出带公式的中文译文，或右键 **`提取截图 LaTeX 公式`** / **`复制 LaTeX 公式源码`** 直接粘贴至 Overleaf / Typora。
- **全三端高度自定义排版与 5 套护眼主题（桌面端 + 浏览器 + Zotero）**：三端均内置实时预览的 **🎨 外观与排版自定义** 面板——支持自由搭配 **中文字体 + 英文/数字字体**（桌面端自动枚举系统全部已装字体，无鸿蒙字体也可自由挑选思源黑体 / 微软雅黑 / 霞鹜文楷 / Inter / Georgia 等，并自带跨平台智能回退），自由调节 **字号、行间距、字间距、段间距、卡片最大宽、透明度与盘古之白开关**，提供 5 套护眼主题（`温润纸白` / `纯白极简` / `护眼米黄` / `PureRef 暗灰` / `深夜纯黑`）。
- **零挤压原文/原图对照**：
  - 按住 **`Space`** 像 Lightroom 一样原地闪看原图/原文（窗口零跳动）；
  - 点 **`对照`** 水平展开左右双栏（左原文可改字重译 / 右译文不挤压）；
  - 右键 **`原图独立贴屏`** 生成可自由缩放拖拽的真 · PureRef 截图贴纸。
- **Zotero 7–11 独立科研阅读插件（`.xpi`）**：
  - **图钉锁定 + 随段落滚动**：划选段落点击 **`译`** 自动靠段落左/右侧弹出不挡正文。卡片左上角矢量图钉图标一键切换：**蓝色图钉（默认）**锁定防误拖并 60fps 跟随 PDF 段落滚动（横向滑动超长公式绝不误拖窗口），点一下切为**灰色图钉**即可流畅自由拖动，放好后再点回蓝色重新钉牢。
  - **无重叠对比标签 + 点外即关菜单**：多模型对比标签独立排在顶栏下方绝不重叠；所有下拉/右键菜单支持点击 PDF 或窗外任意处立刻自动收起。
  - **跨页 / 跨栏无缝续接（`+ 续接`）**：先翻译前半段 → 点 **`+ 续接`** → 翻页/切栏划选后半段，自动修复 PDF 断词连字符（`paral-\nlelization` → `parallelization`）、拼接整句并原地重译（支持撤回续接）。
  - **一键存为 Zotero 文献批注（`存批注`）与弹出窗外（`↗ 窗外`）**：点击卡片右上角 **`存批注`**，直接将译文写入 Zotero 原生 PDF 高亮批注注释（重复保存自动原地更新不重复）；点击 **`↗ 窗外`** 可把卡片弹成桌面独立 PureRef 浮窗拖到窗外或副屏；文献列表右键支持一键 **翻译标题与摘要**。
- **内置本地 OpenAI 兼容网关（`http://127.0.0.1:17432/v1`）**：桌面端运行时自动开放 `/v1/models` 与 `/v1/chat/completions`，可直接接入 **Translate for Zotero**（自动解包默认 `🔤 ... 🔤` 提示词）或 **pdf2zh**（自动保护 `{v0}` 公式占位符），零额度复用术语表、学术风格、关闭思考（`think: false`）、纯 CPU 模式与私密历史记录。
- **音频听译 + OCR 双引擎实时字幕**：
  - **`Alt + A` 系统音频实时听译**：Windows 原生 WASAPI 回环监听（免虚拟声卡，自动探测 SteelSeries Sonar 等多声道播放设备）→ 本地 `faster-whisper`（纯 CPU `int8`，零显存占用）→ `HY-MT1.5` 带前文语境流式译出。
  - **`Alt + R` 固定区域 OCR 追字幕**：像素帧差门控 + 逐词生长防抖 + 文本去重，适合无配音游戏与硬字幕。
- **模型与场景完全自选 + 同卡多模型对比**：全部使用模型原始名称方便辨别，鼠标悬停卡片底栏即可一键切模型与场景（内置默认/学术/技术/口语，支持在 `config.json` 的 `custom_styles` 自定义），**绝不暗中自动换模型**；同卡换模型重译自动保留多模型对比标签。
- **本地私密翻译历史（`Alt + H`）**：翻译记录静默保存在已被 `.gitignore` 忽略的隐藏目录 `.puretranslate/history.json` 中，支持检索、一键重开为卡片与自由设置容量（**50 / 100 / 500 / 1000 条**）。
- **多后端、自定义术语表与测速**：同时支持 **Ollama** 与 **OpenAI 兼容接口（LM Studio / llama.cpp / vLLM）**，内置 `⚡ 测速`（统计 OCR / 首字延迟 / `tok/s`）、中英双语界面（`i18n`）、**纯 CPU 模式**与一键 **释放显存**。

---

## 速度参考

使用内置 `benchmark.py` 在常规桌面环境下的热启动参考耗时（两句英文技术段落 → 中文；不同设备表现会有差异，可运行 `benchmark.py` 测试本机实际速度）：

| 组件 / 模型 | 体积 | 运行方式 | 首字延迟 (TTFT) | 总耗时 | 生成速度 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`translategemma:4b`** | 2.5 GB | 独立显卡（GPU） | ~60 ms | ~0.20 s | ~199 tok/s |
| **`qwen3.5:4b`** (`think: false`) | 3.4 GB | 独立显卡（GPU） | ~70 ms | ~0.23 s | ~178 tok/s |
| **`hy-mt1.5:1.8b`**（默认推荐） | 1.1 GB | 独立显卡（GPU） | ~50 ms | ~0.32 s | ~109 tok/s |
| **`hy-mt1.5:1.8b`**（纯 CPU 模式） | 1.1 GB | 桌面 CPU（零显存） | ~90 ms | ~0.83 s | ~37 tok/s |
| **`RapidOCR` (`PP-OCRv6`)** | ~18 MB | CPU（8 线程） | — | ~0.55–0.95 s | 零显存 |
| **`faster-whisper-base`** | ~145 MB | CPU（`int8` 8 线程） | — | ~0.71 s *（4秒语音）* | 零显存 |

---

## 快速开始

### 环境要求
- **Windows 10 / 11**（桌面端；浏览器与 Zotero 插件跨平台通用，有 Ollama 即可）
- **Python 3.11+**（安装 [`uv`](https://docs.astral.sh/uv/) 可极大加速依赖安装）
- 本机安装并运行 **[Ollama](https://ollama.com/)**（默认 `http://127.0.0.1:11434`）

### 1. 一键安装桌面端
```powershell
git clone https://github.com/Ye-YiXuan/PureTranslate.git
cd PureTranslate
.\install.bat
```
安装脚本会自动创建 `.venv`、安装依赖（支持勾选清华 PyPI 与魔搭 ModelScope 国内高速源）、预下载离线 RapidOCR（`PP-OCRv6`）权重，并拉取超轻量的 **`hy-mt1.5:1.8b`**（约 1.1 GB）专用翻译模型（可选顺带安装 `qwen3.5:4b` 用于 VLM 看图直译）。

- 双击 **`start.vbs`**（静默常驻系统托盘，推荐）或 **`start_debug.bat`**（带终端日志）。
- 托盘右键或卡片右键点 **`🎨 外观与排版自定义…`** 即可实时定制字体、行距、字距与主题。

### 2. 安装浏览器扩展（Chrome / Edge / Brave 通用）
> **免 Git 懒人安装**：可直接从 [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) 下载 `PureTranslate-extension-v0.6.0.zip` 解压加载，无需克隆仓库。

1. 浏览器地址栏打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`）。
2. 开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择解压后的插件目录（或项目里的 `browser-extension` 目录）即可。

> **独立可用**：即使不启动 Python 桌面端，浏览器插件也能直连本机 Ollama 完成划词与整页双语翻译；同时开着桌面端时，网页内框选截屏（`Alt + S`）会自动调用本地 RapidOCR 服务桥（`127.0.0.1:17432`）加速。

### 3. 安装 Zotero 插件（支持 Zotero 7 / 8 / 9 / 10）

#### 方案一：安装 PureTranslate for Zotero 独立插件（推荐）
1. 从 [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) 下载 `PureTranslate-zotero-v0.6.0.xpi`（或本地运行 `.venv\Scripts\python.exe scripts\package_zotero.py` 生成）。
2. 打开 Zotero → **工具（Tools）→ 插件（Plugins）** → 直接把 `.xpi` 拖进插件窗口（或点右上角齿轮 → **Install Plugin From File…**）。
3. 打开任意 PDF / EPUB，划选段落点击 **`译`** 弹出 PureRef 浮窗（顶部工具栏蓝色 **`译`** 按钮可随时打开设置与 **🎨 外观与排版自定义**）。
4. **跨页 / 跨栏续接**：先翻译前半段 → 点 **`+ 续接`** → 翻到下一页划选后半段，自动修复断词连字符、合并整句并原地重译。
5. **弹出到 Zotero 窗外**：启动桌面端后点卡片右上角 **`↗ 窗外`**，即可弹成桌面独立 PureRef 浮窗任意拖动到窗外或副屏。

#### 方案二：接入已有 *Translate for Zotero* / *pdf2zh*
启动 PureTranslate 桌面端（`start.vbs`），在对应插件中选择 OpenAI 兼容服务并填写：

| 配置项 | 填写内容 |
| :--- | :--- |
| **接口 / Base URL** | `http://127.0.0.1:17432/v1` |
| **API Key** | `local` *（任意非空字符）* |
| **模型（Model）** | `auto` *（自动跟随 PureTranslate 当前模型、术语表与风格）*，或填具体模型名如 `hy-mt1.5:1.8b` / `qwen3.5:4b` |

---

## 快捷键与 PureRef 手势

### 桌面端全局热键（可在 `config.json` 自定义）
| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + Q` | 框选截屏翻译（支持多屏/高分屏与双栏学术论文自动分栏排序） |
| `Alt + A` | 系统音频实时听译字幕（WASAPI 回环 + `faster-whisper`） |
| `Alt + R` | 固定区域 OCR 实时追字幕（适合无配音文字游戏 / 硬字幕） |
| `Alt + W` | 框选纯 OCR 提取文字并自动复制到剪贴板 |
| `Alt + E` | 直接翻译当前剪贴板内容 |
| `Alt + H` | 打开本地私密翻译历史（支持 50 / 100 / 500 / 1000 条上限与搜索） |

### 悬浮卡片手势（桌面端 · 浏览器 · Zotero 通用）
| 手势 | 效果 |
| :--- | :--- |
| **任意位置拖动** | 自由移动卡片（Zotero 内点击左上角图钉切换：**蓝图钉固定防误拖** / **灰图钉自由拖动**） |
| **双击卡片** | 一键复制译文 |
| **中键点击 / `Esc`** | 秒关卡片 |
| **按住 `Space`** *（桌面端）* | 原地闪看截屏原图或原文（松开立刻回译文） |
| **`Ctrl + 滚轮`** | 无级缩放字号 |
| **`Alt + 滚轮`** | 调节卡片透明度（45%–100%） |
| **右键单击** | 切换模型（保留多模型对比标签）、切换场景/语种、外观排版工坊、左右对照、纯 CPU 模式、释放显存 |

### 浏览器页内快捷键
| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + B` | 开启/关闭整页随滚双语对照（向下自动预译 2.2 屏） |
| `Alt + D` | 切换鼠标悬停段落的下方双语译文 |
| `Alt + T` | 呼出 PureRef 浮窗翻译选中文本或悬停段落 |
| `Alt + S` | 网页内框选图片/图表/PDF 截屏翻译 |

---

## 致谢

- 与 **Gemini**（Google Antigravity）协作开发。
- 基于 [Ollama](https://ollama.com/)、[RapidOCR](https://github.com/RapidAI/RapidOCR)、[HY-MT1.5](https://github.com/Tencent-Hunyuan/HY-MT) 与 [faster-whisper](https://github.com/SYSTRAN/faster-whisper) 构建。

---

## 开源协议

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 协议开源：你可以自由使用、修改与分发本项目，任何基于本项目的二次修改或打包分发版本都必须同样遵循 GPL-3.0 开源。
