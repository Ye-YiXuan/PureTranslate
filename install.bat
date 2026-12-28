@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ================================================
echo   SciLocalTranslate v0.7.0 - Local Setup
echo ================================================
echo.

set "PIP_MIRROR="
set /p USE_CN="Use China mirrors (Tsinghua PyPI + ModelScope)? [Y/n]: "
if /i not "%USE_CN%"=="n" (
    set "PIP_MIRROR=-i https://pypi.tuna.tsinghua.edu.cn/simple"
    set "USE_MODELSCOPE=1"
) else (
    set "USE_MODELSCOPE=0"
)

echo.
echo [1/4] Creating Python virtual environment (.venv)...
where uv >nul 2>nul
if %errorlevel%==0 (
    uv venv .venv
    if "%USE_MODELSCOPE%"=="1" (
        uv pip install --python .venv\Scripts\python.exe --default-index https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt
    ) else (
        uv pip install --python .venv\Scripts\python.exe -r requirements.txt
    )
) else (
    python -m venv .venv
    .venv\Scripts\python.exe -m pip install --upgrade pip %PIP_MIRROR%
    .venv\Scripts\pip.exe install -r requirements.txt %PIP_MIRROR%
)
if errorlevel 1 (
    echo [ERROR] Dependency installation failed.
    pause
    exit /b 1
)

echo.
echo [2/4] Preparing config.json...
if not exist config.json (
    copy config.example.json config.json >nul
)

echo.
echo [3/4] Downloading offline RapidOCR models (CPU)...
.venv\Scripts\python.exe warmup_models.py

echo.
echo [4/4] Pulling lightweight translation model (HY-MT1.5 1.8B, ~1.1GB)...
where ollama >nul 2>nul
if %errorlevel%==0 (
    if "%USE_MODELSCOPE%"=="1" (
        ollama pull modelscope.cn/Tencent-Hunyuan/HY-MT1.5-1.8B-GGUF:Q4_K_M
        ollama cp modelscope.cn/Tencent-Hunyuan/HY-MT1.5-1.8B-GGUF:Q4_K_M hy-mt1.5:1.8b
        ollama rm modelscope.cn/Tencent-Hunyuan/HY-MT1.5-1.8B-GGUF:Q4_K_M >nul 2>nul
    ) else (
        ollama pull ali6parmak/hy-mt1.5:1.8b
        ollama cp ali6parmak/hy-mt1.5:1.8b hy-mt1.5:1.8b
    )

    echo.
    set /p PULL_VLM="(Optional) Pull Qwen3.5 4B (~3.4GB) for VLM image-direct translation? [y/N]: "
    if /i "!PULL_VLM!"=="y" (
        ollama pull qwen3.5:4b
    )
) else (
    echo [WARN] Ollama not found in PATH. Please install Ollama from https://ollama.com
    echo        Then pull HY-MT1.5 1.8B and restart SciLocalTranslate.
)

echo.
echo ================================================
echo   Setup complete!
echo   - Desktop app: double-click "start.vbs" (or "start_debug.bat" for console logs)
echo   - Browser ext: load "browser-extension/" in chrome://extensions
echo ================================================
pause
