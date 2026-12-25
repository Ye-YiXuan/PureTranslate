from __future__ import annotations

import ctypes
from ctypes import wintypes
from typing import Callable, Dict, Tuple

from PySide6.QtCore import QAbstractNativeEventFilter

WM_HOTKEY = 0x0312
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000

SPECIAL_VK = {
    "SPACE": 0x20,
    "TAB": 0x09,
    "ENTER": 0x0D,
    "ESC": 0x1B,
    "INSERT": 0x2D,
    "DELETE": 0x2E,
    "HOME": 0x24,
    "END": 0x23,
    "PGUP": 0x21,
    "PGDN": 0x22,
    "F1": 0x70,
    "F2": 0x71,
    "F3": 0x72,
    "F4": 0x73,
    "F5": 0x74,
    "F6": 0x75,
    "F7": 0x76,
    "F8": 0x77,
    "F9": 0x78,
    "F10": 0x79,
    "F11": 0x7A,
    "F12": 0x7B,
}


class MSG(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("message", wintypes.UINT),
        ("wParam", wintypes.WPARAM),
        ("lParam", wintypes.LPARAM),
        ("time", wintypes.DWORD),
        ("pt", wintypes.POINT),
    ]


def parse_hotkey(shortcut: str) -> Tuple[int, int]:
    """Parse strings like 'Alt+Q', 'Ctrl+Shift+A' into (win32_modifiers, vk_code)."""
    parts = [p.strip().upper() for p in shortcut.split("+") if p.strip()]
    if not parts:
        raise ValueError(f"Empty hotkey string: {shortcut!r}")

    mods = MOD_NOREPEAT
    key_token = None
    for p in parts:
        if p in ("ALT", "OPTION"):
            mods |= MOD_ALT
        elif p in ("CTRL", "CONTROL"):
            mods |= MOD_CONTROL
        elif p == "SHIFT":
            mods |= MOD_SHIFT
        elif p in ("WIN", "SUPER", "META"):
            mods |= MOD_WIN
        else:
            key_token = p

    if not key_token:
        raise ValueError(f"Missing key in hotkey: {shortcut!r}")

    if key_token in SPECIAL_VK:
        vk = SPECIAL_VK[key_token]
    elif len(key_token) == 1 and ("A" <= key_token <= "Z" or "0" <= key_token <= "9"):
        vk = ord(key_token)
    else:
        raise ValueError(f"Unsupported key token {key_token!r} in {shortcut!r}")

    return mods, vk


class WinHotkeyFilter(QAbstractNativeEventFilter):
    """Global Windows hotkey listener using native RegisterHotKey."""

    def __init__(self) -> None:
        super().__init__()
        self._callbacks: Dict[int, Callable[[], None]] = {}
        self._next_id = 100
        self._user32 = ctypes.windll.user32

    def register(self, shortcut: str, callback: Callable[[], None]) -> Tuple[bool, str]:
        try:
            mods, vk = parse_hotkey(shortcut)
        except ValueError as e:
            return False, str(e)

        hid = self._next_id
        self._next_id += 1
        ok = bool(self._user32.RegisterHotKey(None, hid, mods, vk))
        if not ok:
            return False, f"热键 {shortcut} 注册失败（可能已被其他软件占用）"
        self._callbacks[hid] = callback
        return True, shortcut

    def unregister_all(self) -> None:
        for hid in list(self._callbacks.keys()):
            self._user32.UnregisterHotKey(None, hid)
        self._callbacks.clear()

    def nativeEventFilter(self, eventType, message):
        if eventType == b"windows_generic_MSG":
            try:
                msg = ctypes.cast(int(message), ctypes.POINTER(MSG)).contents
                if msg.message == WM_HOTKEY:
                    hid = int(msg.wParam)
                    cb = self._callbacks.get(hid)
                    if cb is not None:
                        cb()
                        return True, 0
            except Exception:
                pass
        return False, 0
