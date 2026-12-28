from __future__ import annotations

import os
import queue
import re
import threading
import time
from collections import deque
from pathlib import Path
from typing import Deque, Dict, List, Optional, Tuple

import numpy as np
from PySide6.QtCore import QPoint, Qt, Signal, QObject
from PySide6.QtGui import QAction, QActionGroup, QColor, QGuiApplication
from PySide6.QtWidgets import (
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from .config import AppConfig, BUILTIN_PRESETS, PROJECT_ROOT, TARGET_LANGUAGES
from .i18n import resolve_ui_language, tr
from .popup_window import _menu_qss, clean_model_output, pangu_spacing, pick_editorial_font
from .subtitle_tracker import _subtitle_qss
from .translator import OllamaTranslator, StreamMetrics


# Known Whisper phantom hallucinations on music/noise/silence
_HALLUCINATION_SET = {
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching.",
    "thank you for watching",
    "thank you for watching.",
    "please subscribe",
    "you",
    "you.",
    "bye",
    "bye.",
    "bye-bye",
    "subtitle by",
    "subtitles by",
    "amara.org",
    "...",
    "…",
}

ASR_SOURCE_LANGS = [
    ("auto", "自动检测语种"),
    ("en", "仅识别英语 (更准更快)"),
    ("ja", "仅识别日语"),
    ("ko", "仅识别韩语"),
    ("zh", "仅识别中文"),
]


def discover_whisper_models(extra_dir: str = "") -> Dict[str, str]:
    """Find locally cached faster-whisper snapshot directories."""
    search_roots: List[Path] = []
    if extra_dir:
        search_roots.append(Path(extra_dir))
    env_dir = (
        os.environ.get("SCILOCALTRANSLATE_WHISPER_DIR", "").strip()
        or os.environ.get("PURETRANSLATE_WHISPER_DIR", "").strip()
    )
    if env_dir:
        search_roots.append(Path(env_dir))
    search_roots.extend(
        [
            PROJECT_ROOT / "models" / "faster_whisper",
            Path.home() / ".cache" / "huggingface" / "hub",
        ]
    )
    name_patterns = [
        ("base", "faster-whisper-base"),
        ("small", "faster-whisper-small"),
        ("large-v3-turbo", "faster-whisper-large-v3-turbo"),
        ("medium", "faster-whisper-medium"),
        ("tiny", "faster-whisper-tiny"),
    ]
    found: Dict[str, str] = {}
    for root in search_roots:
        if not root.exists():
            continue
        for short_name, needle in name_patterns:
            if short_name in found:
                continue
            for cand in root.glob(f"*{needle}*"):
                snaps = cand / "snapshots"
                if snaps.exists():
                    for snap in snaps.iterdir():
                        if (snap / "model.bin").exists():
                            found[short_name] = str(snap)
                            break
                elif (cand / "model.bin").exists():
                    found[short_name] = str(cand)
                if short_name in found:
                    break
    return found


def list_loopback_devices() -> List[Dict]:
    """Return available Windows WASAPI loopback devices."""
    try:
        import pyaudiowpatch as pyaudio
    except Exception:
        return []
    p = pyaudio.PyAudio()
    devices: List[Dict] = []
    try:
        wasapi_info = p.get_host_api_info_by_type(pyaudio.paWASAPI)
        def_out = p.get_device_info_by_index(wasapi_info["defaultOutputDevice"])
        def_name = def_out.get("name", "")
        for lb in p.get_loopback_device_info_generator():
            devices.append(
                {
                    "index": int(lb["index"]),
                    "name": str(lb["name"]),
                    "rate": int(lb["defaultSampleRate"]),
                    "channels": int(lb["maxInputChannels"]),
                    "is_default": bool(def_name and def_name in str(lb["name"])),
                }
            )
    except Exception:
        pass
    finally:
        p.terminate()
    # Put default & Sonar Media/Gaming first
    def _rank(d: Dict) -> Tuple[int, str]:
        n = d["name"].lower()
        if d["is_default"]:
            return (0, n)
        if "sonar - media" in n:
            return (1, n)
        if "sonar - gaming" in n:
            return (2, n)
        if "sonar" in n and "microphone" not in n:
            return (3, n)
        if "steam" in n or "todesk" in n or "microphone" in n:
            return (9, n)
        return (4, n)

    devices.sort(key=_rank)
    return devices


def resample_to_16k_mono(pcm: np.ndarray, src_rate: int, channels: int) -> np.ndarray:
    """Fast pure-NumPy downmix + linear resample to 16kHz mono float32."""
    if channels > 1:
        # Handle 2ch or 8ch (e.g. SteelSeries Sonar 7.1): take front L/R or mean of active channels
        reshaped = pcm.reshape(-1, channels)
        if channels >= 6:
            # In 7.1 virtual devices, front-left (0), front-right (1), center (2) carry speech
            mono = reshaped[:, :3].mean(axis=1)
        else:
            mono = reshaped.mean(axis=1)
    else:
        mono = pcm
    if src_rate == 16000 or len(mono) == 0:
        return mono.astype(np.float32, copy=False)
    out_len = max(1, int(round(len(mono) * 16000.0 / float(src_rate))))
    x_old = np.linspace(0.0, 1.0, len(mono), endpoint=False)
    x_new = np.linspace(0.0, 1.0, out_len, endpoint=False)
    return np.interp(x_new, x_old, mono).astype(np.float32)


def normalize_for_whisper(audio: np.ndarray) -> np.ndarray:
    """Boost quiet Windows speaker volume cleanly without clipping."""
    if len(audio) == 0:
        return audio
    peak = float(np.max(np.abs(audio)))
    if 0.001 < peak < 0.35:
        gain = min(15.0, 0.55 / peak)
        return np.clip(audio * gain, -1.0, 1.0).astype(np.float32)
    return audio


def is_hallucination(text: str) -> bool:
    s = re.sub(r"\s+", " ", (text or "").strip())
    if not s or len(s) < 2:
        return True
    low = s.lower().strip(" .!?,~♪♫[]()")
    if not low or low in _HALLUCINATION_SET:
        return True
    if any(k in low for k in ("amara.org", "thanks for watching", "thank you for watching")):
        return True
    return False


class _AudioSignals(QObject):
    status_changed = Signal(str)
    level_pulse = Signal(str, float)                 # active_device_short, rms
    asr_ready = Signal(int, str, float)              # seq, text, asr_ms
    chunk_ready = Signal(int, str)                   # seq, chunk
    translation_done = Signal(int, str, object, float)
    error = Signal(str)


class AudioSubtitleWindow(QWidget):
    """Real-time Windows WASAPI Loopback -> faster-whisper -> Ollama contextual subtitle bar."""

    switch_to_ocr_requested = Signal()
    stopped = Signal()
    settings_changed = Signal()

    SHADOW_PAD = 14

    def __init__(
        self,
        config: AppConfig,
        translator: OllamaTranslator,
        installed_models: List[str],
    ) -> None:
        super().__init__(None)
        self._config = config
        self._translator = translator
        self._installed_models = list(installed_models)
        self._whisper_catalog = discover_whisper_models(self._config.asr_models_dir)
        self._loopback_devices: List[Dict] = []
        self._font_family = pick_editorial_font()

        self._running = False
        self._paused = False
        self._click_through = False
        self._stop_event = threading.Event()
        self._audio_queue: "queue.Queue[np.ndarray]" = queue.Queue(maxsize=3)
        self._whisper_model = None
        self._loaded_whisper_key: Optional[str] = None
        self._whisper_lock = threading.Lock()
        self._context_history: Deque[str] = deque(maxlen=2)
        self._seq_id = 0
        self._seq_lock = threading.Lock()
        self._current_stream = ""
        self._has_translated_any = False
        self._status_summary = self._bi("准备就绪", "Ready")
        self._device_name = ""

        # Drag state
        self._drag_start: Optional[QPoint] = None
        self._win_origin: Optional[QPoint] = None
        self._drag_moved = False

        self._signals = _AudioSignals()
        self._signals.status_changed.connect(self._on_status_changed)
        self._signals.level_pulse.connect(self._on_level_pulse)
        self._signals.asr_ready.connect(self._on_asr_ready)
        self._signals.chunk_ready.connect(self._on_chunk_ready)
        self._signals.translation_done.connect(self._on_translation_done)
        self._signals.error.connect(self._on_error)

        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(self.SHADOW_PAD, self.SHADOW_PAD, self.SHADOW_PAD, self.SHADOW_PAD)

        self.card = QFrame()
        self.card.setObjectName("SubCard")
        sh = QGraphicsDropShadowEffect(self.card)
        sh.setBlurRadius(24)
        sh.setOffset(0, 6)
        sh.setColor(QColor(0, 0, 0, 92))
        self.card.setGraphicsEffect(sh)
        outer.addWidget(self.card)

        lay = QVBoxLayout(self.card)
        lay.setContentsMargins(26, 13, 26, 13)
        lay.setSpacing(5)

        self._src_label = QLabel("")
        self._src_label.setObjectName("SubSource")
        self._src_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._src_label.setWordWrap(True)
        self._src_label.setVisible(self._config.subtitle_bilingual)
        lay.addWidget(self._src_label)

        self._sub_label = QLabel(self._bi("🎧 正在加载本地语音模型…", "🎧 Loading local speech model…"))
        self._sub_label.setObjectName("SubText")
        self._sub_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._sub_label.setWordWrap(True)
        self._set_dimmed(True)
        lay.addWidget(self._sub_label)

        # Hover micro-bar
        self._hover_bar = QFrame(self.card)
        self._hover_bar.setObjectName("HoverBar")
        hb = QHBoxLayout(self._hover_bar)
        hb.setContentsMargins(3, 2, 3, 2)
        hb.setSpacing(1)

        self._btn_pause = QPushButton("暂停")
        self._btn_pause.setObjectName("MiniBtn")
        self._btn_pause.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_pause.clicked.connect(self.toggle_pause)
        hb.addWidget(self._btn_pause)

        self._btn_ocr_mode = QPushButton("切OCR")
        self._btn_ocr_mode.setObjectName("MiniBtn")
        self._btn_ocr_mode.setToolTip("切换到固定区域 OCR 字幕模式（适合无配音游戏）")
        self._btn_ocr_mode.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_ocr_mode.clicked.connect(self._switch_to_ocr)
        hb.addWidget(self._btn_ocr_mode)

        self._btn_close = QPushButton("×")
        self._btn_close.setObjectName("MiniBtn")
        self._btn_close.setCursor(Qt.CursorShape.PointingHandCursor)
        self._btn_close.clicked.connect(self.stop_listening)
        hb.addWidget(self._btn_close)
        self._hover_bar.hide()

        self.apply_appearance()

    def set_installed_models(self, models: List[str]) -> None:
        if models:
            self._installed_models = list(models)

    def _t(self, key: str, **kwargs) -> str:
        return tr(key, self._config.ui_language, **kwargs)

    def apply_appearance(self) -> None:
        self.card.setStyleSheet(
            _subtitle_qss(self._config.subtitle_theme, self._font_family, self._config.subtitle_font_size)
        )
        self.setWindowOpacity(max(0.30, min(1.0, self._config.subtitle_opacity)))
        self._btn_pause.setText(self._t("sub_resume") if self._paused else self._t("sub_pause"))
        self._btn_ocr_mode.setText(self._t("sub_to_ocr"))
        self._btn_ocr_mode.setToolTip(
            self._bi("切换到固定区域 OCR 字幕模式（适合无配音游戏）", "Switch to fixed-region OCR subtitles (ideal for silent games)")
        )
        self._src_label.setVisible(self._config.subtitle_bilingual and bool(self._src_label.text()))
        self._hover_bar.adjustSize()
        self._fit_size()

    def _set_dimmed(self, dimmed: bool) -> None:
        self._sub_label.setProperty("dimmed", "true" if dimmed else "false")
        self._sub_label.style().unpolish(self._sub_label)
        self._sub_label.style().polish(self._sub_label)

    def _fit_size(self) -> None:
        base_w = 700
        self.card.setMinimumWidth(base_w)
        self.card.setMaximumWidth(960)
        self._sub_label.setMaximumWidth(910)
        self._src_label.setMaximumWidth(910)
        self.card.adjustSize()
        target_w = max(base_w, self.card.sizeHint().width())
        target_h = max(58, self.card.sizeHint().height())
        self.resize(target_w + self.SHADOW_PAD * 2, target_h + self.SHADOW_PAD * 2)
        self._position_hover_bar()

    def _position_hover_bar(self) -> None:
        cw = self.card.width()
        if cw <= 0:
            return
        bw = self._hover_bar.sizeHint().width()
        bh = self._hover_bar.sizeHint().height()
        self._hover_bar.resize(bw, bh)
        self._hover_bar.move(max(6, cw - bw - 8), 5)

    def _place_bottom_center(self) -> None:
        screen = QGuiApplication.primaryScreen()
        if not screen:
            return
        avail = screen.availableGeometry()
        x = avail.left() + (avail.width() - self.width()) // 2
        y = avail.bottom() - self.height() - 48
        self.move(x, max(avail.top() + 12, y))

    # --- Start / Stop / Restart Audio Pipeline ---

    def start_listening(self) -> None:
        if self._running:
            self.show()
            self.raise_()
            return
        self._whisper_catalog = discover_whisper_models(self._config.asr_models_dir)
        self._loopback_devices = list_loopback_devices()
        self._running = True
        self._paused = False
        self._has_translated_any = False
        self._current_stream = ""
        self._stop_event.clear()
        self._context_history.clear()
        self._btn_pause.setText(self._t("sub_pause"))
        self._src_label.setText("")
        self._sub_label.setText(self._t("sub_loading_asr", m=self._config.asr_model))
        self._set_dimmed(True)

        self._fit_size()
        if self.x() == 0 and self.y() == 0:
            self._place_bottom_center()
        self.show()
        self.raise_()

        while not self._audio_queue.empty():
            try:
                self._audio_queue.get_nowait()
            except queue.Empty:
                break

        threading.Thread(target=self._worker_loop, daemon=True).start()
        threading.Thread(target=self._capture_loop, daemon=True).start()

    def stop_listening(self) -> None:
        self._running = False
        self._stop_event.set()
        with self._seq_lock:
            self._seq_id += 1
        self.hide()
        self.stopped.emit()

    def _restart_capture_only(self) -> None:
        if not self._running:
            return
        self._stop_event.set()
        time.sleep(0.18)
        self._stop_event.clear()
        self._has_translated_any = False
        self._current_stream = ""
        threading.Thread(target=self._worker_loop, daemon=True).start()
        threading.Thread(target=self._capture_loop, daemon=True).start()

    def _bi(self, zh: str, en: str) -> str:
        return zh if resolve_ui_language(self._config.ui_language) == "zh" else en

    def toggle_pause(self) -> None:
        self._paused = not self._paused
        self._btn_pause.setText(self._t("sub_resume") if self._paused else self._t("sub_pause"))
        if self._paused:
            self._set_dimmed(True)
            self._status_summary = self._bi("已暂停听译", "Audio subtitles paused")
        else:
            self._set_dimmed(False)
            self._status_summary = self._bi(f"监听中 · {self._config.asr_model}", f"Listening · {self._config.asr_model}")

    def set_click_through(self, enabled: bool) -> None:
        self._click_through = enabled
        self.setWindowFlag(Qt.WindowType.WindowTransparentForInput, enabled)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, enabled)
        self.show()
        self.raise_()

    def _switch_to_ocr(self) -> None:
        self.stop_listening()
        self.switch_to_ocr_requested.emit()

    def _ensure_whisper_loaded(self):
        key = self._config.asr_model
        with self._whisper_lock:
            if self._whisper_model is not None and self._loaded_whisper_key == key:
                return self._whisper_model
            from faster_whisper import WhisperModel

            model_path = self._whisper_catalog.get(key)
            if model_path:
                self._signals.status_changed.emit(
                    self._bi(f"🎧 加载本地语音模型 ({key} · CPU int8)…", f"🎧 Loading local Whisper ({key} · CPU int8)…")
                )
                self._whisper_model = WhisperModel(
                    model_path,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=8,
                    local_files_only=True,
                )
            else:
                # Auto-download lightweight faster-whisper into local models/faster_whisper on first use
                dl_root = PROJECT_ROOT / "models" / "faster_whisper"
                dl_root.mkdir(parents=True, exist_ok=True)
                self._signals.status_changed.emit(
                    self._bi(f"🎧 首次下载语音模型 ({key})，请稍候…", f"🎧 Downloading Whisper ({key}) for first use…")
                )
                self._whisper_model = WhisperModel(
                    key,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=8,
                    download_root=str(dl_root),
                )
            self._loaded_whisper_key = key
            return self._whisper_model

    def _select_capture_candidates(self, all_devs: List[Dict]) -> List[Dict]:
        """Return device(s) to monitor. In 'auto' mode, monitors all active playback devices simultaneously!"""
        wanted = (self._config.asr_device or "auto").strip()
        if wanted != "auto":
            for d in all_devs:
                if d["name"] == wanted:
                    return [d]

        # Auto mode: listen to all real playback loopback devices (Default + Sonar Media/Gaming/Chat + Speakers)
        # Skip microphone/ToDesk/Steam dummy loopback sinks to keep overhead tiny.
        chosen = []
        for d in all_devs:
            low = d["name"].lower()
            if any(skip in low for skip in ("microphone", "todesk", "steam streaming")):
                continue
            chosen.append(d)
        return chosen[:6] if chosen else all_devs[:2]

    def _capture_loop(self) -> None:
        """Non-blocking WASAPI loopback capture with multi-device auto-detection & silence flush."""
        try:
            import pyaudiowpatch as pyaudio
        except Exception as e:
            self._signals.error.emit(
                self._bi(f"缺少音频捕获模块 PyAudioWPatch: {e}", f"Missing audio capture module PyAudioWPatch: {e}")
            )
            return

        all_devs = list_loopback_devices()
        self._loopback_devices = all_devs
        if not all_devs:
            self._signals.error.emit(
                self._bi("未检测到 Windows WASAPI 回环输出设备", "No Windows WASAPI loopback output device detected")
            )
            return

        candidates = self._select_capture_candidates(all_devs)
        p = pyaudio.PyAudio()
        streams = []
        chunk_q: "queue.Queue[Tuple[str, np.ndarray]]" = queue.Queue(maxsize=64)

        active_source_name: Optional[str] = None
        last_active_ts = 0.0

        try:
            for dev in candidates:
                sr = dev["rate"]
                ch = dev["channels"]
                dname = dev["name"]
                frames_per_buf = max(256, int(sr * 0.1))  # 100ms

                def _make_cb(dev_name: str, dev_rate: int, dev_ch: int):
                    def _cb(in_data, frame_count, time_info, status):
                        if self._stop_event.is_set():
                            return (None, pyaudio.paComplete)
                        pcm_i16 = np.frombuffer(in_data, dtype=np.int16)
                        pcm_f32 = pcm_i16.astype(np.float32) / 32768.0
                        mono_16k = resample_to_16k_mono(pcm_f32, dev_rate, dev_ch)
                        try:
                            chunk_q.put_nowait((dev_name, mono_16k))
                        except queue.Full:
                            try:
                                chunk_q.get_nowait()
                                chunk_q.put_nowait((dev_name, mono_16k))
                            except Exception:
                                pass
                        return (None, pyaudio.paContinue)

                    return _cb

                try:
                    st = p.open(
                        format=pyaudio.paInt16,
                        channels=ch,
                        rate=sr,
                        input=True,
                        input_device_index=dev["index"],
                        frames_per_buffer=frames_per_buf,
                        stream_callback=_make_cb(dname, sr, ch),
                    )
                    st.start_stream()
                    streams.append(st)
                except Exception:
                    continue

            if not streams:
                self._signals.error.emit(
                    self._bi(
                        "无法打开任何系统音频回环设备，请右键手动指定输出设备",
                        "Could not open any WASAPI loopback device; right-click to pick an output manually",
                    )
                )
                return

            if len(candidates) == 1:
                self._device_name = candidates[0]["name"]
            else:
                self._device_name = self._bi(
                    f"自动探测 ({len(streams)} 个输出设备)",
                    f"Auto-Detect ({len(streams)} output devices)",
                )

            pre_roll: Deque[np.ndarray] = deque(maxlen=3)  # 300ms pre-roll
            utterance: List[np.ndarray] = []
            in_speech = False
            speech_sec = 0.0
            silence_sec = 0.0

            speech_rms_thresh = 0.0022  # Sensitive enough for 15%-100% Windows speaker volume
            min_utterance_sec = 0.60
            pause_cut_sec = 0.45
            soft_max_sec = 4.0
            hard_max_sec = 5.5
            last_ui_pulse = 0.0

            def _flush_utterance() -> None:
                nonlocal utterance, in_speech, speech_sec, silence_sec
                if not utterance:
                    in_speech = False
                    speech_sec = 0.0
                    silence_sec = 0.0
                    return
                clip = normalize_for_whisper(np.concatenate(utterance))
                utterance = []
                in_speech = False
                speech_sec = 0.0
                silence_sec = 0.0
                if self._audio_queue.full():
                    try:
                        self._audio_queue.get_nowait()
                    except queue.Empty:
                        pass
                try:
                    self._audio_queue.put_nowait(clip)
                except queue.Full:
                    pass

            while not self._stop_event.is_set():
                try:
                    dname, mono_16k = chunk_q.get(timeout=0.1)
                except queue.Empty:
                    # CRITICAL for Windows WASAPI Loopback:
                    # When playback stops/pauses, WASAPI sends 0 packets -> treat timeout as silence!
                    if in_speech and not self._paused:
                        silence_sec += 0.1
                        speech_sec += 0.1
                        if silence_sec >= pause_cut_sec and speech_sec >= min_utterance_sec:
                            _flush_utterance()
                    continue

                if self._paused:
                    utterance.clear()
                    in_speech = False
                    speech_sec = 0.0
                    silence_sec = 0.0
                    continue

                rms = float(np.sqrt(np.mean(mono_16k * mono_16k))) if len(mono_16k) else 0.0
                now = time.monotonic()

                # Auto-lock onto whichever loopback device is actively carrying sound (e.g. SteelSeries Sonar Media vs Monitor)
                if active_source_name is None:
                    if rms >= speech_rms_thresh:
                        active_source_name = dname
                        last_active_ts = now
                        self._device_name = dname
                    else:
                        continue
                elif dname != active_source_name:
                    # Only switch active device if current one has been silent for >2.0s and another device has real audio
                    if rms >= speech_rms_thresh * 1.5 and (now - last_active_ts) > 2.0 and not in_speech:
                        active_source_name = dname
                        last_active_ts = now
                        self._device_name = dname
                    else:
                        continue

                if rms >= speech_rms_thresh:
                    last_active_ts = now

                if now - last_ui_pulse >= 0.35:
                    last_ui_pulse = now
                    short_dev = (active_source_name or self._device_name).replace(" [Loopback]", "")
                    self._signals.level_pulse.emit(short_dev[:28], rms)

                chunk_dur = len(mono_16k) / 16000.0
                if rms >= speech_rms_thresh:
                    if not in_speech:
                        in_speech = True
                        utterance = list(pre_roll)
                        speech_sec = 0.0
                        silence_sec = 0.0
                    utterance.append(mono_16k)
                    speech_sec += chunk_dur
                    silence_sec = 0.0
                else:
                    pre_roll.append(mono_16k)
                    if in_speech:
                        utterance.append(mono_16k)
                        silence_sec += chunk_dur
                        speech_sec += chunk_dur

                if in_speech:
                    if silence_sec >= pause_cut_sec and speech_sec >= min_utterance_sec:
                        _flush_utterance()
                    elif speech_sec >= soft_max_sec and rms < speech_rms_thresh * 1.6:
                        _flush_utterance()
                    elif speech_sec >= hard_max_sec:
                        _flush_utterance()
        except Exception as e:
            if not self._stop_event.is_set():
                self._signals.error.emit(
                    self._bi(f"系统音频捕获失败: {e}", f"System audio capture failed: {e}")
                )
        finally:
            for st in streams:
                try:
                    st.stop_stream()
                    st.close()
                except Exception:
                    pass
            p.terminate()

    def _worker_loop(self) -> None:
        try:
            self._ensure_whisper_loaded()
            self._signals.status_changed.emit(self._t("sub_waiting_audio", m=self._config.asr_model))
        except Exception as e:
            self._signals.error.emit(str(e))
            return

        while not self._stop_event.is_set():
            try:
                clip = self._audio_queue.get(timeout=0.25)
            except queue.Empty:
                continue

            if self._stop_event.is_set() or self._paused:
                continue

            try:
                model = self._ensure_whisper_loaded()
                t0 = time.perf_counter()
                lang_arg = None if self._config.asr_language == "auto" else self._config.asr_language
                segments, info = model.transcribe(
                    clip,
                    language=lang_arg,
                    beam_size=1,
                    vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 250},
                    condition_on_previous_text=False,
                    no_speech_threshold=0.65,
                )
                recognized = " ".join(s.text.strip() for s in segments if s.text.strip()).strip()
                asr_ms = (time.perf_counter() - t0) * 1000.0

                if self._stop_event.is_set() or is_hallucination(recognized):
                    continue

                with self._seq_lock:
                    self._seq_id += 1
                    seq = self._seq_id

                self._signals.asr_ready.emit(seq, recognized, asr_ms)

                ctx = list(self._context_history) if self._config.subtitle_context else None
                acc = []
                final_metrics = StreamMetrics()
                for chunk, metrics in self._translator.translate_stream(
                    text=recognized,
                    model_id=self._config.default_model,
                    target_lang=self._config.target_lang,
                    cpu_only=self._config.cpu_only,
                    keep_alive=self._config.keep_alive,
                    should_cancel=lambda s=seq: self._stop_event.is_set() or self._is_stale(s),
                    context_lines=ctx,
                ):
                    if self._stop_event.is_set() or self._is_stale(seq):
                        break
                    if chunk:
                        acc.append(chunk)
                        self._signals.chunk_ready.emit(seq, chunk)
                    if metrics is not None:
                        final_metrics = metrics

                final_txt = clean_model_output("".join(acc))
                if final_txt and not self._stop_event.is_set():
                    self._context_history.append(recognized)
                    self._signals.translation_done.emit(seq, final_txt, final_metrics, asr_ms)
            except Exception as e:
                if not self._stop_event.is_set():
                    self._signals.error.emit(str(e))

    def _is_stale(self, seq: int) -> bool:
        with self._seq_lock:
            return seq != self._seq_id

    # --- UI Signal Handlers ---

    def _on_status_changed(self, text: str) -> None:
        self._status_summary = text
        if not self._has_translated_any:
            self._set_dimmed(True)
            self._sub_label.setText(text)
            self._fit_size()

    def _on_level_pulse(self, dev_short: str, rms: float) -> None:
        if self._has_translated_any or self._paused:
            return
        bars = min(5, int(rms * 140))
        meter = "▮" * max(1, bars) + "▯" * (5 - max(1, bars))
        self._set_dimmed(True)
        self._sub_label.setText(self._t("sub_captured_audio", dev=dev_short, meter=meter))
        self._fit_size()

    def _on_asr_ready(self, seq: int, text: str, asr_ms: float) -> None:
        if self._is_stale(seq):
            return
        self._current_stream = ""
        self._src_label.setText(text)
        self._src_label.setVisible(self._config.subtitle_bilingual)
        self._fit_size()

    def _on_chunk_ready(self, seq: int, chunk: str) -> None:
        if self._is_stale(seq):
            return
        self._has_translated_any = True
        self._current_stream += chunk
        self._set_dimmed(False)
        self._sub_label.setText(pangu_spacing(self._current_stream))
        self._fit_size()

    def _on_translation_done(self, seq: int, final_text: str, metrics: StreamMetrics, asr_ms: float) -> None:
        if self._is_stale(seq):
            return
        self._has_translated_any = True
        self._set_dimmed(False)
        self._sub_label.setText(final_text)
        self._fit_size()
        total_s = (asr_ms + metrics.total_ms) / 1000.0
        mode = self._t("mode_cpu") if self._config.cpu_only else self._t("mode_gpu")
        self._status_summary = self._bi(
            f"听译 {self._config.asr_model} ({asr_ms:.0f}ms) + {self._config.default_model} ({metrics.total_ms:.0f}ms) · 共 {total_s:.2f}s · {mode}",
            f"ASR {self._config.asr_model} ({asr_ms:.0f}ms) + {self._config.default_model} ({metrics.total_ms:.0f}ms) · {total_s:.2f}s · {mode}",
        )

    def _on_error(self, msg: str) -> None:
        self._set_dimmed(True)
        self._sub_label.setText(self._bi(f"[音频字幕错误: {msg[:70]}]", f"[Audio Subtitle Error: {msg[:70]}]"))
        self._fit_size()

    # --- Floating Gestures & Context Menu ---

    def enterEvent(self, event) -> None:
        self._position_hover_bar()
        self._hover_bar.show()
        self._hover_bar.raise_()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        if not self.rect().contains(self.mapFromGlobal(self.cursor().pos())):
            self._hover_bar.hide()
        super().leaveEvent(event)

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        self._position_hover_bar()

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.MiddleButton:
            self.stop_listening()
            return
        self._drag_start = event.globalPosition().toPoint()
        self._win_origin = self.frameGeometry().topLeft()
        self._drag_moved = False

    def mouseMoveEvent(self, event) -> None:
        if self._drag_start is not None and self._win_origin is not None:
            delta = event.globalPosition().toPoint() - self._drag_start
            if delta.manhattanLength() > 4:
                self._drag_moved = True
            if self._drag_moved:
                self.move(self._win_origin + delta)

    def mouseReleaseEvent(self, event) -> None:
        was_right = event.button() == Qt.MouseButton.RightButton
        moved = self._drag_moved
        self._drag_start = None
        self._win_origin = None
        self._drag_moved = False
        if was_right and not moved:
            self._open_context_menu(event.globalPosition().toPoint())

    def wheelEvent(self, event) -> None:
        delta = event.angleDelta().y()
        if delta == 0:
            return
        step = 1 if delta > 0 else -1
        if event.modifiers() & Qt.KeyboardModifier.ControlModifier:
            new_sz = max(14, min(36, self._config.subtitle_font_size + step))
            self._config.subtitle_font_size = new_sz
            self._config.save()
            self.apply_appearance()
            self.settings_changed.emit()
        elif event.modifiers() & Qt.KeyboardModifier.AltModifier:
            new_op = round(max(0.30, min(1.0, self._config.subtitle_opacity + step * 0.05)), 2)
            self._config.subtitle_opacity = new_op
            self._config.save()
            self.apply_appearance()
            self.settings_changed.emit()

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.stop_listening()
        elif event.key() == Qt.Key.Key_Space:
            self.toggle_pause()

    def _open_context_menu(self, gpos: QPoint) -> None:
        menu_theme = "dark" if self._config.subtitle_theme == "cinema" else "light"
        qss = _menu_qss(menu_theme, self._font_family)
        menu = QMenu(self)
        menu.setStyleSheet(qss)

        info = QAction(self._status_summary, menu)
        info.setEnabled(False)
        menu.addAction(info)
        if self._device_name:
            dev_act = QAction(
                self._bi(
                    f"当前音源: {self._device_name.replace(' [Loopback]', '')[:38]}",
                    f"Audio Source: {self._device_name.replace(' [Loopback]', '')[:38]}",
                ),
                menu,
            )
            dev_act.setEnabled(False)
            menu.addAction(dev_act)
        menu.addSeparator()

        act_pause = QAction(
            self._bi("继续听译 (Space)" if self._paused else "暂停听译 (Space)", "Resume Audio (Space)" if self._paused else "Pause Audio (Space)"),
            menu,
        )
        act_pause.triggered.connect(self.toggle_pause)
        menu.addAction(act_pause)

        act_ocr = QAction(self._bi("切换到框选 OCR 字幕模式 (Alt+R)", "Switch to Fixed-Region OCR Subtitles (Alt+R)"), menu)
        act_ocr.triggered.connect(self._switch_to_ocr)
        menu.addAction(act_ocr)

        menu.addSeparator()

        # Audio output device switcher (crucial for SteelSeries Sonar / multi-output setups!)
        dev_menu = menu.addMenu(self._t("sub_device_menu"))
        dev_menu.setStyleSheet(qss)
        d_grp = QActionGroup(dev_menu)
        d_grp.setExclusive(True)
        a_auto = QAction(self._t("sub_device_auto"), dev_menu)
        a_auto.setCheckable(True)
        a_auto.setChecked(self._config.asr_device == "auto")
        a_auto.triggered.connect(lambda: self._select_audio_device("auto"))
        d_grp.addAction(a_auto)
        dev_menu.addAction(a_auto)
        dev_menu.addSeparator()
        for dev in self._loopback_devices or list_loopback_devices():
            label = dev["name"].replace(" [Loopback]", "")
            if dev["is_default"]:
                label = f"★ {label}"
            a = QAction(label, dev_menu)
            a.setCheckable(True)
            a.setChecked(self._config.asr_device == dev["name"])
            a.triggered.connect(lambda _, n=dev["name"]: self._select_audio_device(n))
            d_grp.addAction(a)
            dev_menu.addAction(a)

        # ASR Model Switcher
        asr_menu = menu.addMenu(self._t("sub_asr_model"))
        asr_menu.setStyleSheet(qss)
        a_grp = QActionGroup(asr_menu)
        a_grp.setExclusive(True)
        is_zh = resolve_ui_language(self._config.ui_language) == "zh"
        labels = {
            "base": "faster-whisper-base (极速 ~0.7s)" if is_zh else "faster-whisper-base (Fast ~0.7s)",
            "small": "faster-whisper-small (高精度)" if is_zh else "faster-whisper-small (High Accuracy)",
            "large-v3-turbo": "faster-whisper-large-v3-turbo (最高精度)" if is_zh else "faster-whisper-large-v3-turbo (Best Quality)",
        }
        available_keys = list(self._whisper_catalog.keys()) or ["base", "small", "large-v3-turbo"]
        for key in available_keys:
            a = QAction(labels.get(key, f"faster-whisper-{key}"), asr_menu)
            a.setCheckable(True)
            a.setChecked(key == self._config.asr_model)
            a.triggered.connect(lambda _, k=key: self._set_cfg("asr_model", k))
            a_grp.addAction(a)
            asr_menu.addAction(a)

        sl_menu = menu.addMenu(self._t("sub_asr_lang"))
        sl_menu.setStyleSheet(qss)
        sl_grp = QActionGroup(sl_menu)
        sl_grp.setExclusive(True)
        asr_lang_en = {
            "auto": "Auto-Detect Spoken Language",
            "en": "English Only (Faster & More Accurate)",
            "ja": "Japanese Only",
            "ko": "Korean Only",
            "zh": "Chinese Only",
        }
        for code, lbl in ASR_SOURCE_LANGS:
            a = QAction(lbl if is_zh else asr_lang_en.get(code, lbl), sl_menu)
            a.setCheckable(True)
            a.setChecked(code == self._config.asr_language)
            a.triggered.connect(lambda _, c=code: self._set_cfg("asr_language", c))
            sl_grp.addAction(a)
            sl_menu.addAction(a)

        m_menu = menu.addMenu(self._bi("翻译模型", "Translation Model"))
        m_menu.setStyleSheet(qss)
        m_grp = QActionGroup(m_menu)
        m_grp.setExclusive(True)
        installed_set = set(self._installed_models)
        added = set()
        for preset in BUILTIN_PRESETS:
            if installed_set and preset.id not in installed_set:
                continue
            a = QAction(preset.id, m_menu)
            a.setCheckable(True)
            a.setChecked(preset.id == self._config.default_model)
            a.triggered.connect(lambda _, mid=preset.id: self._set_cfg("default_model", mid))
            m_grp.addAction(a)
            m_menu.addAction(a)
            added.add(preset.id)
        for mid in self._installed_models:
            if mid in added or "embed" in mid.lower():
                continue
            a = QAction(mid, m_menu)
            a.setCheckable(True)
            a.setChecked(mid == self._config.default_model)
            a.triggered.connect(lambda _, m=mid: self._set_cfg("default_model", m))
            m_grp.addAction(a)
            m_menu.addAction(a)

        menu.addSeparator()

        act_bi = QAction(self._t("sub_bilingual"), menu)
        act_bi.setCheckable(True)
        act_bi.setChecked(self._config.subtitle_bilingual)
        act_bi.triggered.connect(lambda c: self._set_cfg("subtitle_bilingual", c))
        menu.addAction(act_bi)

        act_ctx = QAction(self._t("sub_context"), menu)
        act_ctx.setCheckable(True)
        act_ctx.setChecked(self._config.subtitle_context)
        act_ctx.triggered.connect(lambda c: self._set_cfg("subtitle_context", c))
        menu.addAction(act_ctx)

        act_cpu = QAction(self._t("ctx_cpu"), menu)
        act_cpu.setCheckable(True)
        act_cpu.setChecked(self._config.cpu_only)
        act_cpu.triggered.connect(lambda c: self._set_cfg("cpu_only", c))
        menu.addAction(act_cpu)

        act_pass = QAction(self._t("sub_click_through"), menu)
        act_pass.triggered.connect(lambda: self.set_click_through(True))
        menu.addAction(act_pass)

        act_style = QAction(
            self._t("sub_style_to_paper") if self._config.subtitle_theme == "cinema" else self._t("sub_style_to_cinema"),
            menu,
        )
        act_style.triggered.connect(
            lambda: self._set_cfg(
                "subtitle_theme", "paper" if self._config.subtitle_theme == "cinema" else "cinema"
            )
        )
        menu.addAction(act_style)

        menu.addSeparator()
        act_stop = QAction(self._t("sub_stop"), menu)
        act_stop.triggered.connect(self.stop_listening)
        menu.addAction(act_stop)

        menu.exec(gpos)

    def _select_audio_device(self, dev_name: str) -> None:
        self._config.asr_device = dev_name
        self._config.save()
        self._restart_capture_only()

    def _set_cfg(self, field: str, val) -> None:
        setattr(self._config, field, val)
        self._config.save()
        self.apply_appearance()
        self.settings_changed.emit()
