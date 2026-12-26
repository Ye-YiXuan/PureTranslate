<div align="center">

# PureTranslate

**PureRef 风格的 100% 本地离线翻译工具（Windows 桌面端 + Chrome/Edge 扩展 + Zotero 7–10 插件）**
零订阅 · 零额度限制 · 零冗余边框

[![Version](https://img.shields.io/badge/version-v0.5.0-0f172a?style=flat-square)](https://github.com/Ye-YiXuan/PureTranslate)
[![License](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Chrome%2FEdge%20%7C%20Zotero%207--10-38bdf8?style=flat-square)](#)

[English](README.md) | 简体中文

</div>

---

## 为什么做 PureTranslate？

很多桌面截屏翻译工具界面像厚重表单，而好用的网页双语插件大多依赖云端收费额度。**PureTranslate** 结合了 **PureRef 的无边框极简手势美学** 与 **本地轻量专用模型**，把桌面端与浏览器打通为一套完全离线、低延迟的阅读与影音辅助工具：

- **PureRef 极简无边框卡片**：去掉所有常驻标题栏、下拉框与状态条；窗口紧贴内容自动伸缩（单词可缩至 `140×74`，长段优雅收束在 `560px` 黄金行宽）。
- **全平台高度自定义排版与 5 套护眼主题（桌面端 + 浏览器 + Zotero）**：三端均内置实时预览的 **🎨 外观与排版自定义** 面板——支持自由搭配 **中文字体 + 英文/数字字体**（桌面端自动枚举系统全部已装字体，无鸿蒙字体也可自由挑选思源黑体 / 微软雅黑 / 霞鹜文楷 / Inter 等，并自带跨平台智能回退），自由调节 **字号、行间距、字间距、段间距、卡片最大宽、透明度与盘古之白开关**，提供 5 套主题（`温润纸白` / `纯白极简` / `护眼米黄` / `PureRef 暗灰` / `深夜纯黑`）。
- **零挤压原文/原图对照**：
  - 按住 **`Space`** 像 Lightroom 一样原地闪看原图/原文（窗口零跳动）；
  - 点 **`对照`** 水平展开左右双栏（左原文可改字重译 / 右译文不挤压）；
  - 右键 **`原图独立贴屏`** 生成可自由缩放拖拽的真 · PureRef 截图贴纸。
- **音频听译 + OCR 双引擎实时字幕**：
  - **`Alt + A` 系统音频实时听译**：Windows 原生 WASAPI 回环监听（免虚拟声卡，自动探测 SteelSeries Sonar 等多声道播放设备）→ 本地 `faster-whisper`（纯 CPU `int8`，零显存占用）→ `HY-MT1.5` 带前文语境流式译出，完美适配 YouTube / 直播 / 无字幕视频。
  - **`Alt + R` 固定区域 OCR 追字幕**：像素帧差门控 + 逐词生长防抖 + 文本去重，适合无配音游戏与硬字幕。
- **沉浸式随滚双语浏览器插件（MV3）**：基于 `IntersectionObserver`（向下预译 2.2 屏）+ `MutationObserver`（支持无限滚动 SPA），内置 `declarativeNetRequest` 自动解决本地 Ollama 403 跨域问题，无需改系统环境变量。
- **Zotero 7–10 独立科研阅读插件（`.xpi`）**：将 PureRef 无边框极简卡片带入 Zotero PDF/EPUB 阅读器——内置**跨页 / 跨栏选区无缝续接（`+ 续接`）**与自动去断词连字符、**水平左右分栏对照**（彻底告别侧栏上下挤压）、同卡多模型对比标签，以及文献条目右键**一键翻译标题与摘要**，直连本机 Ollama 零跨域。
- **内置本地 OpenAI 兼容网关（`127.0.0.1:17432/v1`）**：桌面端运行时自动开放 `/v1/models` 与 `/v1/chat/completions`（支持流式与非流式），可作为 **Translate for Zotero**、**pdf2zh** 等任意 OpenAI 客户端的零额度本地翻译引擎，直接复用 PureTranslate 的术语表、学术风格、关闭思考（`think: false`）、纯 CPU 开关与本地历史记录。
- **模型与场景完全自选 + 同卡多模型对比**：全部使用模型原始名称方便辨别，鼠标悬停卡片底栏即可一键切模型与翻译场景（内置默认/学术/技术/口语，支持在 `config.json` 的 `custom_styles` 自定义），**绝不背着你自动换模型**；同张卡片换模型重译会保留多模型对比标签，随时秒切对照。
- **本地私密翻译历史（`Alt + H`）**：翻译记录静默保存在已被 `.gitignore` 忽略的隐藏目录 `.puretranslate/history.json` 中（绝不会误传 GitHub），支持关键词检索、一键重开为卡片，并可自由切换保留条数（**50 / 100 / 500 / 1000 条**）。
- **多后端与深度自定义**：同时支持 **Ollama** 与通用 **OpenAI 兼容接口（LM Studio / llama.cpp / vLLM）**，支持在 `config.json` 中配置**自定义术语表（适配 HY-MT1.5 原生术语干预模板）**与翻译风格，托盘右键可一键打开配置与热重载；浏览器扩展弹窗支持自定义 Ollama 地址与网站划词黑名单。
- **内置翻译速度测速（Benchmark）**：桌面端托盘、卡片右键、浏览器扩展弹窗以及命令行 `benchmark.py` 均支持一键测速，实时统计 **OCR 耗时、首字延迟（TTFT）、总耗时与 `tok/s`**，并支持一键复制 Markdown 报告。
- **中英双语界面（`i18n`）**：桌面端托盘、浮窗、字幕条与浏览器扩展自动跟随系统语言切换 **简体中文 / English**，也可在托盘右键随时切换。
- **生图 / 游戏友好**：一键切换 **「纯 CPU 模式（不占显存）」** 与 **「释放 Ollama 显存」**，不与显卡重负载任务打架。

---

## 效果演示

### 1. 桌面截屏翻译、`Space` 闪看与左右并排对照（`Alt + Q`）
![桌面 PureRef 卡片演示](docs/assets/demo-desktop.gif)

### 2. 系统音频实时听译字幕（`Alt + A`）
![系统音频实时听译演示](docs/assets/demo-audio-subtitle.gif)

### 3. 浏览器扩展 —— 沉浸式向下随滚双语对照（`Alt + B`）
![网页随滚双语演示](docs/assets/demo-web-bilingual.gif)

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
- **Windows 10 / 11**
- **Python 3.11+**（安装 [`uv`](https://docs.astral.sh/uv/) 可极大加速依赖安装）
- 本机安装并运行 **[Ollama](https://ollama.com/)**（默认 `http://127.0.0.1:11434`）

### 1. 一键安装桌面端
```powershell
git clone https://github.com/Ye-YiXuan/PureTranslate.git
cd PureTranslate
.\install.bat
```
安装脚本会自动创建 `.venv`、安装依赖（支持勾选清华 PyPI 与魔搭 ModelScope 国内高速源）、预下载离线 RapidOCR（`PP-OCRv6`）权重，并拉取超轻量的 **`hy-mt1.5:1.8b`**（约 1.1 GB）专用翻译模型（可选是否顺带安装 `qwen3.5:4b` 用于 VLM 看图直译）。

**启动方式**：
- 双击 **`start.vbs`**（静默常驻右下角系统托盘，推荐）
- 双击 **`start_debug.bat`**（带终端日志，方便调试）
- 测速命令（可选）：`.venv\Scripts\python.exe benchmark.py --cpu` 或直接在托盘右键点「⚡ 翻译速度测速」

### 2. 安装浏览器扩展（Chrome / Edge / Brave 通用）
> **免 Git 懒人安装**：可直接从 [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) 页面下载 `PureTranslate-extension-v0.5.0.zip` 解压加载，无需克隆仓库。

1. 浏览器地址栏打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`）。
2. 开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择解压后的插件目录（或项目里的 `browser-extension` 目录）即可。

> **独立可用**：即使不启动 Python 桌面端，浏览器插件也能直连本机 Ollama 完成划词与整页双语翻译；如果同时开着桌面端，网页内框选截屏（`Alt + S`）会自动调用桌面端本地 RapidOCR 服务桥（`127.0.0.1:17432`）加速。

### 3. 安装 Zotero 插件（支持 Zotero 7 / 8 / 9 / 10）
> **方案一：安装 PureTranslate for Zotero 独立插件（推荐）**
1. 从 [Releases](https://github.com/Ye-YiXuan/PureTranslate/releases) 下载 `PureTranslate-zotero-v0.5.0.xpi`（或本地运行 `.venv\Scripts\python.exe scripts\package_zotero.py` 生成）。
2. 打开 Zotero → **工具（Tools）→ 插件（Plugins）** → 点击右上角齿轮 → **Install Plugin From File…**（或直接把 `.xpi` 拖进插件窗口）。
3. 在 PDF / EPUB 中划选英文段落点击 **`译`** 即可弹出 PureRef 浮窗（或在文献列表右键点击 **PureTranslate: 翻译标题与摘要**）。
4. **跨页 / 跨栏续接**：遇到跨页断句时，先翻译前半段 → 点卡片右上角 **`+ 续接`** → 翻到下一页划选后半段，插件会自动修复断词连字符、合并整句并原地重新译出（支持右键撤回续接）。

> **方案二：接入已有 *Translate for Zotero* / *pdf2zh***
- 启动 PureTranslate 桌面端（`start.vbs`），在对应插件中选择 OpenAI 兼容服务并填写：
  - **API 地址 / Base URL**：`http://127.0.0.1:17432/v1`
  - **API Key**：随便填任意非空字符（如 `local`）
  - **模型（Model）**：填 `auto`（自动跟随 PureTranslate 当前模型、术语表与风格），或填具体本机模型名如 `hy-mt1.5:1.8b` / `qwen3.5:4b`。

---

## 快捷键与 PureRef 手势

### 桌面端全局热键（可在 `config.json` 自定义）
| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + Q` | 框选截屏翻译（支持多屏/高分屏与双栏学术论文自动分栏排序） |
| `Alt + A` | 系统音频实时听译字幕（WASAPI 回环 + `faster-whisper`，首次使用自动下载轻量语音模型） |
| `Alt + R` | 固定区域 OCR 实时追字幕（适合无配音文字游戏 / 硬字幕） |
| `Alt + W` | 框选纯 OCR 提取文字并自动复制到剪贴板 |
| `Alt + E` | 直接翻译当前剪贴板内容 |
| `Alt + H` | 打开本地私密翻译历史（支持 50 / 100 / 500 / 1000 条上限与搜索） |

### 悬浮卡片手势
| 手势 | 效果 |
| :--- | :--- |
| **左键/右键任意位置拖动** | 自由移动卡片（支持同时保留多张卡片对照） |
| **双击卡片** | 一键复制译文 |
| **中键点击 / `Esc`** | 秒关卡片 |
| **按住 `Space`** | 原地闪看截屏原图或原文（松开立刻回译文） |
| **`Ctrl + 滚轮`** | 无级缩放字号 |
| **`Alt + 滚轮`** | 调节卡片透明度（45%–100%） |
| **右键单击** | 切换模型（立即重译）、切换语种、左右并排对照、原图独立贴屏、纯 CPU 模式、释放显存 |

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

本项目基于 [MIT License](LICENSE) 开源。
