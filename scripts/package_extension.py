"""Package browser-extension/ into a clean Release zip (excluding _metadata and junk)."""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = ROOT / "browser-extension"
DIST_DIR = ROOT / "dist"


def build_extension_zip() -> Path:
    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    version = manifest.get("version", "0.3.0")
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_zip = DIST_DIR / f"SciLocalTranslate-extension-v{version}.zip"

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(EXT_DIR.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(EXT_DIR)
            if any(part.startswith("_") or part.startswith(".") for part in rel.parts):
                continue
            zf.write(path, arcname=str(Path("SciLocalTranslate-extension") / rel))

    print(f"Packaged: {out_zip} ({out_zip.stat().st_size / 1024:.1f} KB)")
    return out_zip


if __name__ == "__main__":
    build_extension_zip()
