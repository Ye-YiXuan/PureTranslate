"""Generate unified high-resolution SciLocalTranslate icons (AB-3 Paper & Ink Layered ∑/译) across Desktop, Browser, Zotero & README."""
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
    """AB-3 Paper & Ink Layered emblem: warm ivory paper + back ∑ sheet + front deep-ink '译' card."""
    if compact:
        # 16x16 optimized: crisp warm ivory squircle + bold deep-ink inner frame for maximum clarity at tiny sizes
        return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect x="4" y="4" width="120" height="120" rx="28" fill="#fafaf8"/>
  <rect x="6" y="6" width="116" height="116" rx="26" fill="none" stroke="#94a3b8" stroke-width="5"/>
  <rect x="18" y="18" width="92" height="92" rx="18" fill="#0f172a"/>
</svg>"""

    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <!-- Warm ivory paper squircle -->
  <rect x="10" y="10" width="236" height="236" rx="54" fill="#fafaf8"/>
  <rect x="12" y="12" width="232" height="232" rx="52" fill="none" stroke="#cbd5e1" stroke-width="4"/>

  <!-- Back layer: original scientific document sheet with crisp Sigma (∑) -->
  <rect x="42" y="44" width="116" height="126" rx="19" fill="#f1f5f9" stroke="#94a3b8" stroke-width="7.5"/>
  <path d="M 97 72 L 69 72 L 84 86 L 69 100 L 97 100" fill="none" stroke="#334155" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- Front layer: deep ink translated overlay block -->
  <rect x="92" y="84" width="124" height="128" rx="21" fill="#0f172a"/>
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

    font = QFont(font_family)
    font.setWeight(QFont.Weight.Bold)
    if compact:
        font.setPixelSize(68)
        glyph_rect = QRectF(18, 18, 92, 92)
    else:
        font.setPixelSize(84)
        glyph_rect = QRectF(92, 84, 124, 128)

    painter.setFont(font)
    painter.setPen(QColor("#fafaf8"))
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
