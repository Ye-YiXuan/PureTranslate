"""Package zotero-plugin/ into an installable Zotero 7-10 .xpi archive."""
from __future__ import annotations

import json
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ZOTERO_DIR = ROOT / "zotero-plugin"
EXT_ICONS_DIR = ROOT / "browser-extension" / "icons"
DIST_DIR = ROOT / "dist"


def ensure_zotero_icons() -> None:
    icons_dir = ZOTERO_DIR / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    src_128 = EXT_ICONS_DIR / "icon-128.png"
    src_48 = EXT_ICONS_DIR / "icon-48.png"

    for size in (48, 96):
        target = icons_dir / f"icon-{size}.png"
        if target.exists():
            continue
        if size == 48 and src_48.exists():
            Image.open(src_48).convert("RGBA").resize((48, 48), Image.Resampling.LANCZOS).save(target)
        elif src_128.exists():
            Image.open(src_128).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS).save(target)
        else:
            img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
            draw = ImageDraw.Draw(img)
            pad = max(2, size // 16)
            radius = max(8, size // 5)
            draw.rounded_rectangle(
                [pad, pad, size - pad - 1, size - pad - 1],
                radius=radius,
                fill=(2, 132, 199, 255),
            )
            try:
                font = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", int(size * 0.52))
            except Exception:
                font = ImageFont.load_default()
            bbox = draw.textbbox((0, 0), "译", font=font)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
            draw.text(
                ((size - tw) / 2 - bbox[0], (size - th) / 2 - bbox[1]),
                "译",
                fill=(255, 255, 255, 255),
                font=font,
            )
            img.save(target)


def build_zotero_xpi() -> Path:
    ensure_zotero_icons()
    manifest = json.loads((ZOTERO_DIR / "manifest.json").read_text(encoding="utf-8"))
    version = manifest.get("version", "0.5.0")
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_xpi = DIST_DIR / f"SciLocalTranslate-zotero-v{version}.xpi"

    # Zotero/Gecko .xpi MUST place manifest.json & bootstrap.js at archive root
    with zipfile.ZipFile(out_xpi, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(ZOTERO_DIR.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(ZOTERO_DIR)
            if any(part.startswith("_") or part.startswith(".") for part in rel.parts):
                continue
            if rel.as_posix() == "update.json":
                continue
            zf.write(path, arcname=rel.as_posix())

    print(f"Packaged: {out_xpi} ({out_xpi.stat().st_size / 1024:.1f} KB)")
    return out_xpi


if __name__ == "__main__":
    build_zotero_xpi()
