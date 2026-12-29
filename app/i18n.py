from __future__ import annotations

import locale
from typing import Dict


def resolve_ui_language(setting: str = "auto") -> str:
    """Resolve 'auto' | 'zh' | 'en' into 'zh' or 'en'."""
    val = (setting or "auto").strip().lower()
    if val in ("zh", "en"):
        return val
    try:
        from PySide6.QtCore import QLocale

        sys_name = QLocale.system().name().lower()
        if sys_name.startswith("zh"):
            return "zh"
        return "en"
    except Exception:
        loc = (locale.getlocale()[0] or "").lower()
        return "zh" if ("zh" in loc or "chinese" in loc) else "en"


_STRINGS: Dict[str, Dict[str, str]] = {
    # Tray & main app
    "tray_tooltip": {
        "zh": "SciLocalTranslate (Alt+Q 截屏/图内 | Alt+E 剪贴板)",
        "en": "SciLocalTranslate (Alt+Q Snip/In-Img | Alt+E Clipboard)",
    },
    "menu_snip_translate": {"zh": "框选截屏翻译", "en": "Snip & Translate"},
    "menu_snip_image_trans": {"zh": "🖼 截屏图内就地翻译（保留原图版面）", "en": "🖼 Snip In-Place Image Translate"},
    "menu_audio_sub": {"zh": "系统音频实时听译字幕", "en": "Live Audio Subtitles"},
    "menu_ocr_sub": {"zh": "固定区域 OCR 实时追字幕", "en": "Fixed-Region OCR Subtitles"},
    "menu_snip_ocr": {"zh": "框选纯 OCR", "en": "Snip OCR Only"},
    "menu_clip_translate": {"zh": "翻译剪贴板", "en": "Translate Clipboard"},
    "menu_unlock_sub": {"zh": "取消字幕条鼠标穿透", "en": "Disable Subtitle Click-Through"},
    "menu_stop_sub": {"zh": "停止实时追字幕", "en": "Stop Live Subtitles"},
    "menu_show_popup": {"zh": "新建/显示翻译窗口", "en": "New / Show Translation Card"},
    "menu_close_all": {"zh": "关闭所有已固定卡片", "en": "Close All Pinned Cards"},
    "menu_refresh_models": {"zh": "刷新本地模型列表", "en": "Refresh Local Models"},
    "menu_benchmark": {"zh": "⚡ 翻译速度测速 (Benchmark)", "en": "⚡ Speed Benchmark"},
    "menu_appearance": {"zh": "🎨 外观与排版自定义…", "en": "🎨 Appearance & Typography…"},
    "ctx_appearance": {"zh": "🎨 外观与排版自定义…", "en": "🎨 Appearance & Typography…"},
    "menu_history": {"zh": "📜 翻译历史", "en": "📜 Translation History"},
    "ctx_history": {"zh": "📜 翻译历史", "en": "📜 Translation History"},
    "ctx_styles": {"zh": "翻译场景（风格）", "en": "Scenario / Style"},
    "style_dedicated_hint": {
        "zh": "ⓘ 当前为纯直译专用模型，风格微调建议手动改选通用模型",
        "en": "ⓘ Dedicated MT model ignores style prompts; switch model manually if needed",
    },
    "menu_open_config": {"zh": "打开配置文件 (config.json)", "en": "Open Config (config.json)"},
    "menu_reload_config": {"zh": "热重载配置文件", "en": "Reload Config"},
    "menu_free_vram": {"zh": "释放 Ollama 显存", "en": "Unload Ollama VRAM"},
    "menu_check_update": {"zh": "检查版本更新 (GitHub)", "en": "Check for Updates (GitHub)"},
    "menu_hotkey_conflict": {"zh": "⚠ 热键冲突 ({n} 项 · 点击查看)", "en": "⚠ Hotkey Conflicts ({n} · Click to View)"},
    "hotkey_conflict_dialog_title": {"zh": "全局热键冲突诊断", "en": "Global Hotkey Conflict Diagnostics"},
    "hotkey_conflict_dialog_body": {
        "zh": "以下全局热键注册失败（通常被其他软件占用）：\n\n{items}\n\n建议打开 config.json 修改 hotkeys 后点击托盘“热重载配置文件”。",
        "en": "The following global hotkeys failed to register (likely claimed by another app):\n\n{items}\n\nOpen config.json to change hotkeys, then choose 'Reload Config' from the tray.",
    },
    "update_checking": {"zh": "正在检查 GitHub 最新版本…", "en": "Checking GitHub for updates…"},
    "update_latest_title": {"zh": "已是最新版本", "en": "Up to Date"},
    "update_latest_body": {
        "zh": "当前版本 v{cur} 已是最新正式版。",
        "en": "SciLocalTranslate v{cur} is the latest release.",
    },
    "update_avail_title": {"zh": "发现新版本 v{latest}", "en": "Update Available: v{latest}"},
    "update_avail_body": {
        "zh": "当前版本：v{cur}\n最新版本：v{latest}\n\n更新要点：\n{notes}\n\n是否立即打开 GitHub Releases 页面下载？",
        "en": "Current: v{cur}\nLatest: v{latest}\n\nRelease Notes:\n{notes}\n\nOpen GitHub Releases page to download?",
    },
    "update_err_title": {"zh": "检查更新失败", "en": "Update Check Failed"},
    "update_err_body": {
        "zh": "无法访问 GitHub Releases（本软件默认离线运行，可稍后重试）：\n{err}",
        "en": "Could not reach GitHub Releases (offline by default; retry later):\n{err}",
    },
    "rep_guard_tag": {"zh": "⚠ 已拦截模型复读（右键可换模型重译）", "en": "⚠ Repetition loop stopped (Right-click to switch model)"},
    "rep_guard_toast": {"zh": "已自动拦截模型复读死循环，保留有效译文", "en": "Stopped model repetition loop; kept valid output"},
    "menu_ui_lang": {"zh": "界面语言 / UI Language", "en": "UI Language / 界面语言"},
    "menu_quit": {"zh": "退出", "en": "Quit"},
    "lang_auto": {"zh": "自动跟随系统", "en": "Auto (System Locale)"},
    "lang_zh": {"zh": "简体中文", "en": "简体中文"},
    "lang_en": {"zh": "English", "en": "English"},

    # Notifications & snip hints
    "ready_title": {"zh": "SciLocalTranslate 已就绪", "en": "SciLocalTranslate Ready"},
    "ready_body": {
        "zh": "{summary}（更多快捷键可在 config.json 自选配置）",
        "en": "{summary} (bind more shortcuts in config.json)",
    },
    "hotkey_warn_title": {"zh": "热键注册提示", "en": "Hotkey Registration Warning"},
    "hint_snip_translate": {
        "zh": "拖动框选要翻译的区域  |  Tab 切换图内翻译  |  右键或 Esc 取消",
        "en": "Drag to select region  |  Tab: In-Place Image  |  Right-click or Esc to cancel",
    },
    "hint_snip_image": {
        "zh": "拖动框选要图内就地翻译的图片/架构图  |  右键或 Esc 取消",
        "en": "Drag to select diagram/image for in-place translation  |  Right-click or Esc to cancel",
    },
    "snip_mode_text": {"zh": "文字卡片", "en": "Text Card"},
    "snip_mode_image": {"zh": "🖼 图内翻译", "en": "🖼 In-Place Image"},
    "snip_mode_tab_hint": {"zh": "Tab 切换 · 右键/Esc 取消", "en": "Tab switch · Right-click/Esc cancel"},
    "hint_snip_ocr": {
        "zh": "拖动框选要识别文字的区域（仅 OCR 并复制） |  右键或 Esc 取消",
        "en": "Drag to select region for OCR & copy  |  Right-click or Esc to cancel",
    },
    "hint_snip_subtitle": {
        "zh": "拖动框选要实时追踪翻译的字幕 / 对话区域  |  右键或 Esc 取消",
        "en": "Drag to select subtitle / dialogue region  |  Right-click or Esc to cancel",
    },
    "cfg_reloaded_title": {"zh": "配置已重载", "en": "Config Reloaded"},
    "cfg_reloaded_body": {
        "zh": "后端: {backend} | 模型: {model} | 术语表: {gloss} 条",
        "en": "Backend: {backend} | Model: {model} | Glossary: {gloss} terms",
    },
    "vram_freed_title": {"zh": "显存释放", "en": "VRAM Freed"},
    "vram_freed_n": {"zh": "已卸载 {n} 个模型释放显存", "en": "Unloaded {n} model(s) from VRAM"},
    "vram_none": {"zh": "当前无常驻显存模型", "en": "No models currently loaded in VRAM"},

    # Card UI & menus
    "btn_copy": {"zh": "复制", "en": "Copy"},
    "btn_img_trans": {"zh": "图内", "en": "In-Img"},
    "btn_compare": {"zh": "对照", "en": "Split"},
    "btn_source": {"zh": "原文", "en": "Source"},
    "btn_image": {"zh": "原图", "en": "Image"},
    "btn_sticker": {"zh": "独立贴图", "en": "Stick"},
    "btn_retranslate": {"zh": "重译 ↵", "en": "Retry ↵"},
    "src_placeholder": {
        "zh": "OCR 原文（可直接修改，Ctrl+Enter 重译）",
        "en": "OCR source text (edit & press Ctrl+Enter to retranslate)",
    },
    "toast_copied": {"zh": "✓ 已复制", "en": "✓ Copied"},
    "toast_copied_src": {"zh": "✓ 已复制原文", "en": "✓ Source copied"},
    "toast_no_img": {"zh": "当前卡片无截屏原图", "en": "No screenshot attached"},
    "toast_sticker": {"zh": "已生成原图贴纸（滚轮缩放 / 双击关闭）", "en": "Sticker created (Wheel zoom / Dbl-click close)"},
    "toast_pinned": {"zh": "已固定", "en": "Pinned"},
    "toast_unpinned": {"zh": "取消固定", "en": "Unpinned"},
    "peek_img": {"zh": "原图闪看（松开 Space 返回译文）", "en": "Original Image (Release Space to return)"},
    "peek_txt": {"zh": "原文闪看（松开 Space 返回译文）", "en": "Source Text (Release Space to return)"},
    "status_ready": {"zh": "就绪", "en": "Ready"},
    "status_recognizing": {"zh": "识别中…", "en": "Recognizing…"},
    "status_ocr_running": {"zh": "正在离线 OCR 识别…", "en": "Running offline OCR…"},
    "status_translating": {"zh": "翻译中…", "en": "Translating…"},
    "status_translating_model": {"zh": "翻译中 ({model} · {mode})…", "en": "Translating ({model} · {mode})…"},
    "status_ocr_then_translate": {"zh": "OCR {ocr:.0f}ms · 翻译中 ({model} · {mode})…", "en": "OCR {ocr:.0f}ms · Translating ({model} · {mode})…"},
    "status_ocr_only": {"zh": "纯 OCR · {ocr:.0f}ms", "en": "OCR Only · {ocr:.0f}ms"},
    "status_vlm": {"zh": "看图直译中…", "en": "Translating image (VLM)…"},
    "status_vlm_running": {"zh": "看图直译中 ({model} · {mode})…", "en": "Translating image ({model} · {mode})…"},
    "status_vlm_formula": {"zh": "视觉公式/图文翻译中…", "en": "Recognizing formulas & text (VLM)…"},
    "status_extracting_latex": {"zh": "正在提取 LaTeX 公式…", "en": "Extracting LaTeX formulas…"},
    "status_unloading_vram": {"zh": "正在卸载 Ollama 模型释放显存…", "en": "Unloading Ollama models from VRAM…"},
    "status_empty_clip": {"zh": "剪贴板为空", "en": "Clipboard is empty"},
    "status_no_text": {"zh": "未识别到文字", "en": "No text detected"},
    "vlm_src_placeholder": {"zh": "[看图直译模式：已直接发送截图至视觉模型]", "en": "[Direct Vision Mode: screenshot sent to VLM]"},
    "mode_cpu": {"zh": "纯CPU", "en": "CPU"},
    "mode_gpu": {"zh": "GPU", "en": "GPU"},
    "ttft_fmt": {"zh": "首字 {ms:.0f}ms", "en": "TTFT {ms:.0f}ms"},
    "trans_fmt": {"zh": "翻译 {s:.2f}s", "en": "Total {s:.2f}s"},
    "err_open_cfg": {"zh": "打开配置失败", "en": "Failed to open config"},
    "err_ocr_failed": {"zh": "OCR 失败: {err}", "en": "OCR failed: {err}"},
    "err_ocr_fallback_vlm": {"zh": "OCR 未检出文字，自动切换 {model} 看图直译…", "en": "No text via OCR; switching to {model} (VLM)…"},
    "err_pipeline_failed": {"zh": "识别/翻译失败: {err}", "en": "Recognition/translation failed: {err}"},
    "err_ollama_failed": {"zh": "Ollama 翻译失败: {err}", "en": "Ollama translation failed: {err}"},
    "err_vlm_failed": {"zh": "VLM 看图翻译失败: {err}", "en": "VLM image translation failed: {err}"},
    "toast_font_size": {"zh": "字号 {px}px", "en": "Font size {px}px"},
    "toast_opacity": {"zh": "透明度 {pct}%", "en": "Opacity {pct}%"},
    "no_snip_img": {"zh": "无截屏原图", "en": "No screenshot"},
    "tip_stick_img": {"zh": "把截图原图弹出为独立贴屏浮窗", "en": "Pop out screenshot as an independent floating image window"},
    "tip_vlm_formula": {"zh": "使用本地视觉模型重新识别截图中的公式与文字（LaTeX 排版）", "en": "Re-recognize formulas & text from screenshot via local VLM (LaTeX)"},
    "tip_img_trans": {"zh": "保留原图排版在图中原地替换译文（适合架构图、流程图、表格与界面）", "en": "Translate text directly inside the image preserving layout (diagrams, charts, UI)"},
    "tip_compare": {"zh": "水平展开左右双栏对照原文/原图（按住 Space 也可原地闪看）", "en": "Side-by-side source/image compare (or hold Space to peek)"},

    "ctx_copy": {"zh": "复制译文（双击卡片）", "en": "Copy Translation (Double-click)"},
    "ctx_copy_src": {"zh": "复制原文", "en": "Copy Source"},
    "ctx_copy_latex": {"zh": "复制 LaTeX 公式源码", "en": "Copy LaTeX Formula Source"},
    "ctx_img_trans": {"zh": "🖼 图内就地翻译（保留原图版面）", "en": "🖼 In-Place Image Translate (Preserve Layout)"},
    "ctx_vlm_formula": {"zh": "∑ 公式/图文视觉重译 (VLM)", "en": "∑ Visual Formula Retranslate (VLM)"},
    "ctx_vlm_latex": {"zh": "∑ 提取截图 LaTeX 公式 (VLM)", "en": "∑ Extract LaTeX Only (VLM)"},
    "ctx_citations": {"zh": "参考文献引用处理", "en": "Academic Citation Handling"},
    "cite_hide": {"zh": "纯净隐藏（翻译前剥离防污染）", "en": "Hide (strip before translation)"},
    "cite_dim": {"zh": "淡化角标（保留定位，不打断阅读）", "en": "Dim badges (subtle superscripts)"},
    "cite_keep": {"zh": "原样保留", "en": "Keep verbatim"},
    "ctx_render_md": {"zh": "渲染 Markdown 与数学公式", "en": "Render Markdown & Math Formulas"},
    "toast_copied_latex": {"zh": "✓ 已复制 LaTeX 公式源码", "en": "✓ Copied LaTeX source"},
    "ctx_cmp_open": {"zh": "并排对照（左原文 / 右译文）", "en": "Side-by-Side Compare"},
    "ctx_cmp_close": {"zh": "收起并排对照", "en": "Close Side Compare"},
    "ctx_sticker": {"zh": "原图独立贴屏", "en": "Detach Floating Image"},
    "ctx_models": {"zh": "切换模型（立即重译）", "en": "Switch Model (Auto Retranslate)"},
    "ctx_langs": {"zh": "目标语言", "en": "Target Language"},
    "ctx_mode_theme": {"zh": "模式与外观", "en": "Mode & Appearance"},
    "ctx_cpu": {"zh": "纯 CPU 模式（不占显存）", "en": "Pure CPU Mode (Zero VRAM)"},
    "ctx_vlm": {"zh": "看图直译模式（VLM 免OCR）", "en": "Direct Vision Mode (VLM)"},
    "ctx_overlay": {"zh": "原位覆盖截屏区域", "en": "Overlay on Snipped Region"},
    "ctx_pin": {"zh": "固定当前卡片（点窗外不消失）", "en": "Pin Card (Stay on Top)"},
    "ctx_theme_light": {"zh": "外观：温润纸白（护眼阅读）", "en": "Theme: Warm Paper (Light)"},
    "ctx_theme_dark": {"zh": "外观：炭灰暗色", "en": "Theme: Charcoal Dark"},
    "ctx_close": {"zh": "关闭此卡片（中键 / Esc）", "en": "Close Card (Middle-click / Esc)"},
    "ctx_close_all": {"zh": "关闭全部卡片", "en": "Close All Cards"},
    "ctx_edit_cfg": {"zh": "编辑配置文件 (术语表/热键/后端)", "en": "Edit Config (Glossary / Hotkeys / Backend)"},

    # Subtitle bar (OCR & Audio)
    "sub_pause": {"zh": "暂停", "en": "Pause"},
    "sub_resume": {"zh": "继续", "en": "Resume"},
    "sub_reselect": {"zh": "重框", "en": "Area"},
    "sub_to_audio": {"zh": "切听译", "en": "Audio"},
    "sub_to_ocr": {"zh": "切OCR", "en": "OCR"},
    "sub_listening_ocr": {"zh": "正在监听字幕区域…", "en": "Watching subtitle region…"},
    "sub_loading_asr": {"zh": "🎧 正在加载本地语音模型 ({m})…", "en": "🎧 Loading local Whisper ({m})…"},
    "sub_waiting_audio": {
        "zh": "🎧 等待声音信号 ({m} · 自动探测播放设备，右键可切换)…",
        "en": "🎧 Waiting for system audio ({m} · auto-detecting output)…",
    },
    "sub_captured_audio": {
        "zh": "🎧 已捕获声音 [{dev}] {meter} 正在识别…",
        "en": "🎧 Audio active [{dev}] {meter} transcribing…",
    },
    "sub_bilingual": {"zh": "双语显示（原文 + 译文）", "en": "Bilingual Display (Source + Translation)"},
    "sub_context": {"zh": "上下文连贯（参考前 2 句）", "en": "Contextual History (Last 2 Lines)"},
    "sub_click_through": {"zh": "开启鼠标穿透（右键托盘可恢复）", "en": "Enable Click-Through (Restore via Tray)"},
    "sub_device_menu": {"zh": "选择监听的音频设备", "en": "Audio Output Device"},
    "sub_device_auto": {"zh": "自动探测正在出声的设备（推荐）", "en": "Auto-Detect Active Output (Recommended)"},
    "sub_asr_model": {"zh": "语音识别模型 (CPU int8)", "en": "Whisper ASR Model (CPU int8)"},
    "sub_asr_lang": {"zh": "视频/音频原语种", "en": "Spoken Language"},
    "sub_rate_menu": {"zh": "刷新频率", "en": "Polling Rate"},
    "sub_style_to_paper": {"zh": "切换为温润纸白样式", "en": "Switch to Warm Paper Style"},
    "sub_style_to_cinema": {"zh": "切换为影院黑透样式", "en": "Switch to Cinema Dark Style"},
    "sub_stop": {"zh": "停止并关闭字幕条 (Esc / 中键)", "en": "Stop & Close (Esc / Middle-click)"},

    # Benchmark dialog
    "bench_title": {"zh": "⚡ 翻译速度测速 (SciLocalTranslate Benchmark)", "en": "⚡ SciLocalTranslate Speed Benchmark"},
    "bench_cpu_chk": {"zh": "纯 CPU 安全测速（不占显存）", "en": "CPU-Only Safe Mode (Zero VRAM)"},
    "bench_run_cur": {"zh": "测当前模型", "en": "Benchmark Current"},
    "bench_run_all": {"zh": "对比全部本地模型", "en": "Compare All Models"},
    "bench_copy_md": {"zh": "复制 Markdown 报告", "en": "Copy Markdown Report"},
    "bench_ready": {"zh": "就绪", "en": "Ready"},
    "bench_running": {"zh": "测速进行中…", "en": "Running benchmark…"},
    "bench_done": {"zh": "测速完成！可一键复制 Markdown 报告", "en": "Done! Click to copy Markdown report"},
    "bench_copied": {"zh": "✓ 已复制 Markdown 测速报告到剪贴板", "en": "✓ Markdown report copied"},

    # In-place image translation window
    "img_btn_orig": {"zh": "原图", "en": "Orig"},
    "img_tip_orig": {"zh": "切换查看原图（按住 Space 也可零延迟闪看原图）", "en": "Toggle original image (or hold Space to peek)"},
    "img_btn_save": {"zh": "保存", "en": "Save"},
    "img_tip_block_edit": {"zh": "双击编辑译文 · 右键可还原原图", "en": "Double-click to edit · Right-click to restore"},
    "img_edit_title": {"zh": "编辑图内译文", "en": "Edit Translated Text"},
    "img_edit_prompt": {"zh": "修改此文本框译文（留空则还原为原图）：", "en": "Edit translation for this box (leave empty to restore original):"},
    "img_toast_restored": {"zh": "已还原该框原图", "en": "Restored original region"},
    "img_toast_reapplied": {"zh": "已恢复显示译文", "en": "Re-applied translation"},
    "img_toast_copied": {"zh": "✓ 已复制高清译图到剪贴板", "en": "✓ Copied translated image"},
    "img_save_title": {"zh": "保存图内翻译结果", "en": "Save Translated Image"},
    "img_toast_saved": {"zh": "✓ 已保存图片", "en": "✓ Image saved"},
    "img_ctx_edit_block": {"zh": "✎ 编辑该框译文（双击）", "en": "✎ Edit This Box (Double-click)"},
    "img_ctx_restore_block": {"zh": "↩ 还原该框为原图", "en": "↩ Restore Original Region"},
    "img_ctx_reapply_block": {"zh": "↪ 恢复显示该框译文", "en": "↪ Show Translation Again"},
    "img_ctx_copy_block": {"zh": "复制该框译文", "en": "Copy Box Translation"},
    "img_ctx_retrans_block": {"zh": "↻ 仅重译此框", "en": "↻ Retranslate This Box"},
    "img_ctx_copy_img": {"zh": "复制高清译图 (Ctrl+C)", "en": "Copy Translated Image (Ctrl+C)"},
    "img_ctx_save_img": {"zh": "保存为 PNG… (Ctrl+S)", "en": "Save as PNG… (Ctrl+S)"},
    "img_ctx_split": {"zh": "左右并排对照（原图 | 译图）", "en": "Side-by-Side Compare (Orig | Trans)"},
    "img_ctx_preserve_abbr": {"zh": "保留各领域英文缩写不翻译", "en": "Preserve Domain Acronyms Untranslated"},
    "img_ctx_to_vlm_card": {"zh": "∑ 转为 VLM 公式卡片（适合密集公式段落）", "en": "∑ Open as VLM Formula Card (Best for Dense Math)"},
    "img_ctx_to_text_card": {"zh": "转为普通文字翻译卡片", "en": "Open as Text Translation Card"},
    "img_status_ocr": {"zh": "正在离线 OCR 识别与擦除原字…", "en": "Running offline OCR & text erasure…"},
    "img_status_translating": {"zh": "图内翻译中 {done}/{total} ({model})…", "en": "Translating {done}/{total} ({model})…"},
    "img_status_no_text": {"zh": "未检测到可翻译文字（数字/缩写已保留原样）", "en": "No translatable text found (numbers/acronyms preserved)"},
    "img_status_done": {"zh": "{model} · {n} 块 · OCR {ocr:.0f}ms · 译 {tr:.2f}s", "en": "{model} · {n} boxes · OCR {ocr:.0f}ms · {tr:.2f}s"},
    "img_status_retrans_block": {"zh": "正在重译该框…", "en": "Retranslating box…"},
}


def tr(key: str, ui_language: str = "auto", **kwargs) -> str:
    lang = resolve_ui_language(ui_language)
    entry = _STRINGS.get(key)
    if not entry:
        return key
    tpl = entry.get(lang) or entry.get("en") or key
    return tpl.format(**kwargs) if kwargs else tpl
