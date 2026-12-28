"""Generate unified high-resolution SciLocalTranslate icons across Desktop, Browser, Zotero & README."""
from __future__ import annotations

import sys
from pathlib import Path
from PySide6.QtCore import QByteArray, QRectF, Qt
from PySide6.QtGui import QColor, QFont, QFontDatabase, QImage, QPainter
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QApplication

ROOT = Path(__file__).resolve().parent.parent


def _pick_sans_cjk_font() -> str:
    families = set(QFontDatabase.families())
    for name in (
        "HarmonyOS Sans SC",
        "Noto Sans CJK SC",
        "Noto Sans SC",
        "Source Han Sans SC",
        "Microsoft YaHei UI",
        "PingFang SC",
    ):
        if name in families:
            return name
    return "Microsoft YaHei UI"


def _build_bg_svg(compact: bool = False) -> str:
    """Crisp vector background + scientific Sigma (∑) badge (text drawn natively via Qt Sans-Serif)."""
    if compact:
        return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="bg" x1="6%" y1="4%" x2="96%" y2="96%">
      <stop offset="0%" stop-color="#0b132b"/>
      <stop offset="52%" stop-color="#1d4ed8"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#bg)"/>
  <rect x="6" y="6" width="116" height="116" rx="26" fill="none" stroke="#ffffff" stroke-opacity="0.24" stroke-width="4"/>
  <circle cx="98" cy="30" r="12" fill="#38bdf8"/>
</svg>"""

    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="8%" y1="4%" x2="94%" y2="96%">
      <stop offset="0%" stop-color="#0b132b"/>
      <stop offset="48%" stop-color="#1d4ed8"/>
      <stop offset="100%" stop-color="#0284c7"/>
    </linearGradient>
    <radialGradient id="glow" cx="84%" cy="16%" r="58%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="badge" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#67e8f9"/>
      <stop offset="100%" stop-color="#0ea5e9"/>
    </linearGradient>
    <linearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.34"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.30"/>
    </linearGradient>
  </defs>

  <!-- Squircle body -->
  <rect x="10" y="10" width="236" height="236" rx="54" fill="url(#bg)"/>
  <rect x="10" y="10" width="236" height="236" rx="54" fill="url(#glow)"/>

  <!-- Subtle scientific orbital arc accent -->
  <path d="M 38 196 C 78 228, 178 228, 218 166" fill="none" stroke="#38bdf8" stroke-opacity="0.24" stroke-width="5" stroke-linecap="round"/>
  <path d="M 34 86 C 68 38, 148 28, 202 54" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="3.5" stroke-linecap="round"/>

  <!-- Inner glass rim -->
  <rect x="13" y="13" width="230" height="230" rx="51" fill="none" stroke="url(#rim)" stroke-width="3"/>

  <!-- Scientific Sigma (∑) emblem pill in top-right (well separated from glyph) -->
  <rect x="156" y="32" width="70" height="70" rx="20" fill="#061229" fill-opacity="0.45"/>
  <rect x="156" y="28" width="70" height="70" rx="20" fill="url(#badge)"/>
  <rect x="158" y="30" width="66" height="66" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.50" stroke-width="2"/>
  <path d="M 209 46 L 175 46 L 194 63 L 175 80 L 209 80" fill="none" stroke="#082f49" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>"""


def _render_icon(size: int, out_path: Path, font_family: str, compact: bool = False) -> None:
    canvas_sz = 256 if not compact else 128
    img = QImage(canvas_sz, canvas_sz, QImage.Format.Format_ARGB32_Premultiplied)
    img.fill(Qt.GlobalColor.transparent)

    renderer = QSvgRenderer(QByteArray(_build_bg_svg(compact=compact).encode("utf-8")))
    painter = QPainter(img)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.TextAntialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)
    renderer.render(painter)

    # Paint crisp geometric Sans-Serif '译' cleanly separated from the Sigma badge
    font = QFont(font_family)
    font.setWeight(QFont.Weight.Bold)
    if compact:
        font.setPixelSize(76)
        glyph_rect = QRectF(4, 10, 112, 112)
        shadow_offset = 2.0
    else:
        font.setPixelSize(124)
        glyph_rect = QRectF(20, 74, 152, 152)
        shadow_offset = 4.0

    painter.setFont(font)
    painter.setPen(QColor(6, 18, 41, 105))
    painter.drawText(glyph_rect.translated(0, shadow_offset), Qt.AlignmentFlag.AlignCenter, "译")
    painter.setPen(QColor(255, 255, 255, 252))
    painter.drawText(glyph_rect, Qt.AlignmentFlag.AlignCenter, "译")
    painter.end()

    final = (
        img
        if size == canvas_sz
        else img.scaled(size, size, Qt.AspectRatioMode.IgnoreAspectRatio, Qt.TransformationMode.SmoothTransformation)
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    final.save(str(out_path), "PNG")
    print(f"Generated {out_path.relative_to(ROOT)} ({size}x{size})")


def main() -> int:
    _app = QApplication.instance() or QApplication(sys.argv)
    fam = _pick_sans_cjk_font()
    print(f"Using Sans-Serif CJK font: {fam}")

    targets = [
        (True, 16, ROOT / "browser-extension/icons/icon-16.png"),
        (False, 48, ROOT / "browser-extension/icons/icon-48.png"),
        (False, 128, ROOT / "browser-extension/icons/icon-128.png"),
        (False, 48, ROOT / "zotero-plugin/icons/icon-48.png"),
        (False, 96, ROOT / "zotero-plugin/icons/icon-96.png"),
        (False, 128, ROOT / "app/assets/icon.png"),
        (False, 256, ROOT / "docs/assets/logo.png"),
    ]
    for compact, sz, path in targets:
        _render_icon(sz, path, fam, compact=compact)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
