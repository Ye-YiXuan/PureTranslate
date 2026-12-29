"""Package clean portable desktop bundle (.zip) + SHA256SUMS.txt (strictly excludes personal data)."""
from __future__ import annotations

import hashlib
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import __version__

DIST_DIR = ROOT / "dist"
INCLUDE_DIRS = ("app", "browser-extension", "zotero-plugin", "scripts", "installer")
INCLUDE_FILES = (
    "LICENSE",
    "README.md",
    "README.zh-CN.md",
    "requirements.txt",
    "config.example.json",
    "install.bat",
    "start.vbs",
    "start_debug.bat",
    "warmup_models.py",
    "benchmark.py",
)
SKIP_PARTS = {"__pycache__", ".git", ".venv", ".scilocaltranslate", ".puretranslate", "_metadata", "dist"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_desktop_bundle() -> Path:
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_zip = DIST_DIR / f"SciLocalTranslate-desktop-v{__version__}-win64.zip"
    root_folder = Path(f"SciLocalTranslate-v{__version__}")

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fname in INCLUDE_FILES:
            fp = ROOT / fname
            if fp.is_file():
                zf.write(fp, arcname=str(root_folder / fname))
        for dname in INCLUDE_DIRS:
            dp = ROOT / dname
            if not dp.is_dir():
                continue
            for fp in sorted(dp.rglob("*")):
                if not fp.is_file():
                    continue
                rel = fp.relative_to(ROOT)
                if set(rel.parts) & SKIP_PARTS or fp.suffix.lower() == ".pyc":
                    continue
                zf.write(fp, arcname=str(root_folder / rel))

    # Write SHA256SUMS.txt for all current-version release artifacts in dist/
    sums_lines = []
    for cand in sorted(DIST_DIR.glob(f"SciLocalTranslate-*-v{__version__}*")):
        if cand.is_file() and cand.suffix.lower() in (".zip", ".xpi", ".exe"):
            sums_lines.append(f"{sha256_file(cand)}  {cand.name}")
    sums_path = DIST_DIR / f"SHA256SUMS-v{__version__}.txt"
    sums_path.write_text("\n".join(sums_lines) + ("\n" if sums_lines else ""), encoding="utf-8")

    print(f"Packaged: {out_zip} ({out_zip.stat().st_size / 1024:.1f} KB)")
    print(f"Checksums: {sums_path}")
    return out_zip


if __name__ == "__main__":
    build_desktop_bundle()
