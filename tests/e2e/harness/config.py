"""Configuration, viewport presets, CDN offline allowlist, and screenshot path guard."""

from __future__ import annotations

import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

REPO_ROOT: Path = Path(__file__).resolve().parents[3]
DEFAULT_TIMEOUT_MS: int = 10_000
MIN_TIMEOUT_MS: int = 1_000
DEFAULT_STORAGE_KEY: str = "velokinetics_state_v1"

# Strictly scoped allowlist for third-party CDN hosts that may fail in offline
# sandboxed runs. Same-origin failures are NEVER allowlisted.
ALLOWED_EXTERNAL_OFFLINE_HOSTS: frozenset[str] = frozenset(
    {
        "fonts.googleapis.com",
        "fonts.gstatic.com",
        "cdn.jsdelivr.net",
        "storage.googleapis.com",
    }
)


@dataclass(frozen=True)
class ViewportPreset:
    """Playwright BrowserContext viewport configuration preset."""

    name: str
    width: int
    height: int
    device_scale_factor: int = 1
    is_mobile: bool = False
    has_touch: bool = False

    def to_context_kwargs(self) -> dict[str, Any]:
        """Return kwargs suitable for browser.new_context(...)."""
        return {
            "viewport": {"width": self.width, "height": self.height},
            "device_scale_factor": self.device_scale_factor,
            "is_mobile": self.is_mobile,
            "has_touch": self.has_touch,
        }


VIEWPORTS: dict[str, ViewportPreset] = {
    "desktop": ViewportPreset(
        name="desktop",
        width=1280,
        height=800,
        device_scale_factor=1,
        is_mobile=False,
        has_touch=False,
    ),
    "mobile_portrait": ViewportPreset(
        name="mobile_portrait",
        width=390,
        height=844,
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    ),
    "mobile_landscape": ViewportPreset(
        name="mobile_landscape",
        width=844,
        height=390,
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    ),
}


def validate_screenshots_dir(
    path: str | Path,
    repo_root: Path | None = None,
) -> Path:
    """Validate that screenshots_dir lies strictly outside the git repository tree.

    Raises ValueError if the resolved path equals or is inside repo_root.
    """
    root = (repo_root or REPO_ROOT).resolve()
    raw = Path(path).expanduser()
    resolved = raw.resolve()

    if resolved == root or resolved.is_relative_to(root):
        raise ValueError(
            f"Screenshots directory '{resolved}' MUST NOT be inside the git "
            f"repository working tree '{root}'. Choose a directory outside the "
            f"repo (for example under /tmp)."
        )
    return resolved


def create_default_screenshots_dir(repo_root: Path | None = None) -> Path:
    """Create a fresh temporary directory outside the repository for screenshots."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="velokinetics-e2e-shots-"))
    return validate_screenshots_dir(tmp_dir, repo_root=repo_root)


@dataclass
class RunConfig:
    """Parsed CLI and runtime configuration for the E2E runner."""

    tier: str = "all"
    list_tests: bool = False
    self_test: bool = False
    base_url: str | None = None
    screenshots_dir: Path | None = None
    screenshots_dir_is_temp: bool = False
    json_report: Path | None = None
    timeout_ms: int = DEFAULT_TIMEOUT_MS
    test_filter: str | None = None
    repo_root: Path = field(default_factory=lambda: REPO_ROOT)
    headless: bool = True
