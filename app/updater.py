"""Privacy-safe GitHub Release update checker (manual opt-in by default).

Never transmits local configuration, history, or usage telemetry—only queries
the public GitHub Releases metadata endpoint when explicitly triggered.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
from pathlib import Path
import re
from typing import Dict, List, Tuple


DEFAULT_REPO = "Ye-YiXuan/SciLocalTranslate"
_SEMVER_RE = re.compile(r"v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-.]([A-Za-z0-9.]+))?")


def parse_version(ver: str) -> Tuple[int, int, int, int, str]:
    """Parse version string into a sortable tuple (major, minor, patch, is_stable, pre)."""
    m = _SEMVER_RE.search(str(ver or "").strip())
    if not m:
        return (0, 0, 0, 0, "")
    major = int(m.group(1))
    minor = int(m.group(2))
    patch = int(m.group(3) or 0)
    pre = m.group(4) or ""
    # Stable release (no pre-release suffix) sorts higher than pre-release of same x.y.z
    is_stable = 0 if pre else 1
    return (major, minor, patch, is_stable, pre)


def is_newer_version(latest: str, current: str) -> bool:
    return parse_version(latest) > parse_version(current)


def verify_sha256(file_path: Path, expected_hex: str) -> bool:
    """Verify a downloaded release asset against an expected SHA-256 hex digest."""
    h = hashlib.sha256()
    with Path(file_path).open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().lower() == expected_hex.strip().lower()


@dataclass
class ReleaseAsset:
    name: str
    download_url: str
    size: int = 0


@dataclass
class UpdateCheckResult:
    ok: bool
    has_update: bool = False
    current_version: str = ""
    latest_version: str = ""
    release_url: str = ""
    notes: str = ""
    assets: List[ReleaseAsset] = field(default_factory=list)
    error: str = ""


def summarize_release_notes(body: str, max_chars: int = 420) -> str:
    """Extract concise plain-text highlights from GitHub Release markdown."""
    lines = []
    for raw in (body or "").splitlines():
        s = raw.strip()
        if not s or s.startswith("![") or s.startswith("<"):
            continue
        s = re.sub(r"^#+\s*", "", s)
        s = re.sub(r"\*\*(.*?)\*\*", r"\1", s)
        lines.append(s)
        if sum(len(x) for x in lines) >= max_chars:
            break
    out = "\n".join(lines).strip()
    if len(out) > max_chars:
        out = out[: max_chars - 1].rstrip() + "…"
    return out or "(No release notes)"


def check_latest_release(
    current_version: str,
    repo: str = DEFAULT_REPO,
    timeout: float = 8.0,
) -> UpdateCheckResult:
    """Query GitHub latest release metadata without sending any user data."""
    import httpx

    url = f"https://api.github.com/repos/{repo}/releases/latest"
    headers: Dict[str, str] = {
        "Accept": "application/vnd.github+json",
        "User-Agent": f"SciLocalTranslate/{current_version}",
    }
    try:
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            resp = client.get(url, headers=headers)
            if resp.status_code != 200:
                return UpdateCheckResult(
                    ok=False,
                    current_version=current_version,
                    error=f"HTTP {resp.status_code}",
                )
            data = resp.json()
        tag = str(data.get("tag_name") or "").lstrip("vV").strip()
        html_url = str(data.get("html_url") or f"https://github.com/{repo}/releases")
        notes = summarize_release_notes(str(data.get("body") or ""))
        assets = [
            ReleaseAsset(
                name=str(a.get("name") or ""),
                download_url=str(a.get("browser_download_url") or ""),
                size=int(a.get("size") or 0),
            )
            for a in (data.get("assets") or [])
            if isinstance(a, dict) and a.get("name")
        ]
        return UpdateCheckResult(
            ok=True,
            has_update=is_newer_version(tag, current_version),
            current_version=current_version.lstrip("vV"),
            latest_version=tag,
            release_url=html_url,
            notes=notes,
            assets=assets,
        )
    except Exception as e:
        return UpdateCheckResult(
            ok=False,
            current_version=current_version,
            error=str(e),
        )
