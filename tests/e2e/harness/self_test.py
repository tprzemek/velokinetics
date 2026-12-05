"""Anti-tautology --self-test harness proving monitors & visual/locator checks fail on real faults."""

from __future__ import annotations

import functools
import http.server
import json
import socketserver
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, sync_playwright

from tests.e2e.harness.browser_helpers import create_synthetic_png
from tests.e2e.harness.config import REPO_ROOT, VIEWPORTS, validate_screenshots_dir
from tests.e2e.harness.invariants import InvariantMonitor
from tests.e2e.harness.locators import (
    LocatorSpec,
    require_visible,
    select_option_or_button,
    set_slider_value,
)
from tests.e2e.harness.visual_qa import assert_modal_visual_health, assert_visual_health


@dataclass
class SelfTestOutcome:
    """Single self-test check result."""

    name: str
    passed: bool
    detail: str


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    """Static file handler that silences access logs during --self-test."""

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


class _ReusableThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _write_fixtures(root: Path) -> None:
    """Create isolated HTML, manifest, and Pillow PNG fixtures in a temp directory."""
    icons_dir = root / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    create_synthetic_png(icons_dir / "icon-192.png", width=192, height=192, mode="icon")
    create_synthetic_png(icons_dir / "icon-512.png", width=512, height=512, mode="icon")
    create_synthetic_png(icons_dir / "apple-touch-icon.png", width=180, height=180, mode="icon")
    (icons_dir / "corrupt-apple.png").write_bytes(b"NOT_A_PNG_HEADER_BYTES")
    create_synthetic_png(root / "sample-rider.png", width=120, height=120, mode="silhouette")

    # Valid PWA manifest
    valid_manifest = {
        "name": "VeloKinetics SelfTest",
        "short_name": "VeloKinetics",
        "start_url": "./",
        "scope": "./",
        "display": "standalone",
        "orientation": "any",
        "theme_color": "#0b0f19",
        "background_color": "#0b0f19",
        "icons": [
            {"src": "./icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {
                "src": "./icons/icon-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any maskable",
            },
        ],
    }
    (root / "manifest.webmanifest").write_text(
        json.dumps(valid_manifest, indent=2), encoding="utf-8"
    )

    # Broken JSON manifest
    (root / "manifest-broken.webmanifest").write_text("{not-valid-json", encoding="utf-8")

    # Root-absolute start_url & missing icon manifest
    bad_root_manifest = {
        "name": "Bad Manifest",
        "short_name": "Bad",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "orientation": "any",
        "theme_color": "#000000",
        "background_color": "#000000",
        "icons": [
            {"src": "./icons/does-not-exist.png", "sizes": "192x192", "type": "image/png"},
            {"src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
        ],
    }
    (root / "manifest-root-bad.webmanifest").write_text(
        json.dumps(bad_root_manifest), encoding="utf-8"
    )

    base_css = """
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; background: #0b0f19; color: #f1f5f9;
      font-family: sans-serif; width: 100%; overflow-x: hidden;
    }
    main { padding: 12px 12px 84px 12px; }
    nav[data-testid="bottom-nav"] {
      position: fixed; left: 0; right: 0; bottom: 0; height: 60px;
      display: flex; justify-content: space-around; align-items: center;
      background: #111827; border-top: 1px solid #334155; z-index: 20;
    }
    nav button { min-height: 40px; min-width: 70px; background: #1e293b; color: #f8fafc; border: 0; border-radius: 8px; }
    button.cta { min-height: 40px; padding: 8px 16px; background: #0ea5e9; color: #0b0f19; border: 0; border-radius: 8px; font-weight: bold; }
    """

    # 1. Clean fixture (passes all 6 invariants + V1-V8)
    (root / "clean.html").write_text(
        f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>VeloKinetics Clean Fixture</title>
  <link rel="manifest" href="./manifest.webmanifest" />
  <link rel="icon" href="./icons/icon-192.png" />
  <link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />
  <style>{base_css}</style>
</head>
<body>
  <main>
    <div role="tablist" aria-label="Gym Sub-Modes" style="display:flex;gap:8px;margin-bottom:8px;">
      <button role="tab" aria-selected="true" style="min-height:36px;padding:4px 10px;background:#1e293b;color:#f8fafc;border:0;border-radius:6px;">Strength</button>
      <button role="tab" aria-selected="false" style="min-height:36px;padding:4px 10px;background:#1e293b;color:#f8fafc;border:0;border-radius:6px;">Mobility</button>
    </div>
    <h1>VeloKinetics Clean</h1>
    <p>Note: undefined baseline prose is valid</p>
    <img src="./sample-rider.png" alt="Rider preview" width="80" height="80" />
    <canvas id="hud" width="260" height="160" style="display:block;width:260px;height:160px;"></canvas>
    <svg id="chart" width="260" height="120" viewBox="0 0 260 120" style="display:block;">
      <rect x="0" y="0" width="260" height="120" fill="#111827" />
      <line x1="10" y1="100" x2="250" y2="100" stroke="#334155" stroke-width="2" />
      <path d="M 10 90 L 90 40 L 170 65 L 250 20" stroke="#22c55e" stroke-width="3" fill="none" />
      <circle cx="90" cy="40" r="5" fill="#38bdf8" />
    </svg>
    <button class="cta" type="button">Save Session</button>
  </main>
  <nav data-testid="bottom-nav" role="tablist">
    <button role="tab" aria-selected="true">Gym</button>
    <button role="tab" aria-selected="false">Bike Fit</button>
    <button role="tab" aria-selected="false">Aero</button>
    <button role="tab" aria-selected="false">Profile</button>
  </nav>
  <script>
    const c = document.getElementById('hud');
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 260, 160);
    ctx.fillStyle = '#22c55e'; ctx.fillRect(20, 20, 90, 90);
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(130, 30, 90, 90);
    ctx.fillStyle = '#f59e0b'; ctx.fillRect(75, 65, 80, 50);
  </script>
</body>
</html>""",
        encoding="utf-8",
    )

    # 2. Clean page requesting allowlisted third-party CDN (fonts.googleapis.com)
    (root / "clean-blocked-cdn.html").write_text(
        f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Clean Blocked CDN</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap" />
  <style>{base_css}</style>
</head>
<body><main><h1>Offline CDN Grace Test</h1></main></body>
</html>""",
        encoding="utf-8",
    )

    # 2b. Spoofed CDN console.error via new Function (empty loc_host, no real external network failure)
    (root / "fault-spoof-cdn-console.html").write_text(
        """<!doctype html>
<html><body><h1>Spoof CDN Console Error</h1>
<script>new Function("console.error('Failed to load resource: https://fonts.googleapis.com/spoof')")();</script>
</body></html>""",
        encoding="utf-8",
    )

    # 3. Console error fault
    (root / "fault-console-error.html").write_text(
        """<!doctype html>
<html><body><h1>Console Boom</h1>
<script>console.error("SELF_TEST_CONSOLE_BOOM");</script>
</body></html>""",
        encoding="utf-8",
    )

    # 4. Uncaught pageerror fault
    (root / "fault-pageerror.html").write_text(
        """<!doctype html>
<html><body><h1>PageError Boom</h1>
<script>setTimeout(() => { throw new Error("SELF_TEST_UNCAUGHT"); }, 10);</script>
</body></html>""",
        encoding="utf-8",
    )

    # 5. Same-origin 404 script fault
    (root / "fault-404-asset.html").write_text(
        """<!doctype html>
<html><head><script src="./does-not-exist.js"></script></head>
<body><h1>404 Asset</h1></body></html>""",
        encoding="utf-8",
    )

    # 6. Broken <img> fault
    (root / "fault-broken-img.html").write_text(
        """<!doctype html>
<html><body><h1>Broken Img</h1>
<img src="./missing-photo.png" alt="broken" width="80" height="80" />
</body></html>""",
        encoding="utf-8",
    )

    # 7. Horizontal overflow fault (900px div inside 390x844 viewport)
    (root / "fault-overflow.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;background:#0b0f19;color:#f8fafc;">
  <div id="wide-offender" style="width:900px;height:40px;background:#ef4444;">wide</div>
</body></html>""",
        encoding="utf-8",
    )

    # 8a, 8b, 8c. Bad PWA manifests
    (root / "fault-manifest-404.html").write_text(
        """<!doctype html>
<html><head><link rel="manifest" href="./missing-manifest.webmanifest" /></head>
<body><h1>404 Manifest</h1></body></html>""",
        encoding="utf-8",
    )
    (root / "fault-manifest-json.html").write_text(
        """<!doctype html>
<html><head><link rel="manifest" href="./manifest-broken.webmanifest" /></head>
<body><h1>Broken JSON Manifest</h1></body></html>""",
        encoding="utf-8",
    )
    (root / "fault-manifest-root.html").write_text(
        """<!doctype html>
<html><head><link rel="manifest" href="./manifest-root-bad.webmanifest" /></head>
<body><h1>Root-Absolute Manifest</h1></body></html>""",
        encoding="utf-8",
    )

    (root / "fault-corrupt-apple-icon.html").write_text(
        """<!doctype html>
<html><head>
  <link rel="manifest" href="./manifest.webmanifest" />
  <link rel="apple-touch-icon" href="./icons/corrupt-apple.png" />
</head><body><h1>Corrupt Apple Icon</h1></body></html>""",
        encoding="utf-8",
    )
    (root / "fault-undefined-unit.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="background:#0b0f19;color:#f1f5f9;">
  <main><h1>Telemetry</h1><p>Power: undefined W</p></main>
</body></html>""",
        encoding="utf-8",
    )

    # 9. Visual QA faults
    (root / "fault-blank-canvas.html").write_text(
        f"""<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><style>{base_css}</style></head>
<body>
  <main><canvas id="blank" width="260" height="160" style="display:block;width:260px;height:160px;"></canvas></main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
</body></html>""",
        encoding="utf-8",
    )
    (root / "fault-nan-svg.html").write_text(
        f"""<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><style>{base_css}</style></head>
<body>
  <main>
    <svg width="260" height="120" viewBox="0 0 260 120" style="display:block;">
      <rect x="0" y="0" width="260" height="120" fill="#111827" />
      <path d="M NaN 10 L 50 50" stroke="#ef4444" stroke-width="3" fill="none" />
      <circle cx="40" cy="40" r="8" fill="#38bdf8" />
    </svg>
  </main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
</body></html>""",
        encoding="utf-8",
    )
    (root / "fault-occluded-cta.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  html, body { margin:0; padding:0; background:#0b0f19; color:#f1f5f9; }
  nav[data-testid="bottom-nav"] {
    position: fixed; left: 0; right: 0; bottom: 0; height: 80px;
    background: #111827; z-index: 999; display: flex; align-items: center; justify-content: center;
  }
  nav button { min-height: 40px; min-width: 80px; }
  #buried-cta {
    position: fixed; left: 20px; bottom: 10px; width: 160px; height: 44px; z-index: 1;
  }
</style></head>
<body>
  <main><button id="buried-cta" type="button">Buried Save CTA</button></main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
</body></html>""",
        encoding="utf-8",
    )
    (root / "fault-clipped-modal.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  html, body { margin:0; padding:0; background:#0b0f19; color:#f1f5f9; }
  [role="dialog"] {
    position: fixed; top: 10px; left: 10px; width: 520px; height: 260px;
    background: #1e293b; color: #f8fafc; padding: 16px;
  }
  .close-btn { position: absolute; right: 8px; top: 8px; width: 70px; height: 36px; }
</style></head>
<body>
  <div role="dialog" aria-label="Clipped Report Modal">
    <h2>Clipped Modal</h2>
    <button class="close-btn" type="button">Close</button>
  </div>
</body></html>""",
        encoding="utf-8",
    )
    # 9f: In-page [role="tablist"] BEFORE bottom-nav must NOT mask V3 CTA occlusion
    (root / "fault-tablist-shadows-bottom-nav.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  html, body { margin:0; padding:0; background:#0b0f19; color:#f1f5f9; font-family:sans-serif; }
  main { padding: 12px; }
  nav[data-testid="bottom-nav"] {
    position: fixed; left: 0; right: 0; bottom: 0; height: 76px;
    background: #111827; z-index: 999; display: flex; align-items: center; justify-content: space-around;
  }
  nav button { min-height: 40px; min-width: 72px; }
  #buried-cta {
    position: fixed; left: 20px; bottom: 10px; width: 160px; height: 44px; z-index: 1;
  }
</style></head>
<body>
  <main>
    <div role="tablist" aria-label="Sub-Modes" style="display:flex;gap:8px;">
      <button role="tab" aria-selected="true" style="min-height:40px;">Strength</button>
      <button role="tab" aria-selected="false" style="min-height:40px;">Mobility</button>
    </div>
    <button id="buried-cta" type="button">Buried CTA</button>
  </main>
  <nav data-testid="bottom-nav" role="tablist">
    <button role="tab" aria-selected="true">Gym</button>
    <button role="tab" aria-selected="false">Bike Fit</button>
  </nav>
</body></html>""",
        encoding="utf-8",
    )
    # 9g: NaN in <header> outside <main>
    (root / "fault-nan-header.html").write_text(
        f"""<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><style>{base_css}</style></head>
<body>
  <header style="padding:12px;">Live Cadence: NaN rpm</header>
  <main><h1>Clean Main</h1></main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
</body></html>""",
        encoding="utf-8",
    )
    # 9h: Small 60x60 SVG with NaN polyline under default assert_visual_health flags
    (root / "fault-small-svg-nan.html").write_text(
        f"""<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><style>{base_css}</style></head>
<body>
  <main>
    <svg width="60" height="60" viewBox="0 0 60 60" style="display:block;">
      <polyline points="0,0 NaN,10" stroke="#38bdf8" stroke-width="2" fill="none" />
    </svg>
  </main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
</body></html>""",
        encoding="utf-8",
    )
    # 9i: position:fixed overflowing modal caught automatically by assert_visual_health
    (root / "fault-fixed-overflow-modal.html").write_text(
        f"""<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><style>{base_css}</style></head>
<body>
  <main><h1>Underlying View</h1></main>
  <nav data-testid="bottom-nav" role="tablist"><button role="tab">Gym</button></nav>
  <div role="dialog" aria-label="Fixed Overflow"
    style="position:fixed;left:250px;top:80px;width:300px;height:200px;background:#1e293b;color:#f8fafc;z-index:50;padding:12px;">
    <h2>Fixed Modal</h2>
    <button type="button" style="position:absolute;left:12px;bottom:12px;width:70px;height:36px;">Close</button>
  </div>
</body></html>""",
        encoding="utf-8",
    )
    # 9j: position:absolute overflowing modal on 390x844 mobile (no overflow-x:hidden -> innerWidth inflates to 551px)
    (root / "fault-abs-overflow-modal.html").write_text(
        """<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  body { margin:0; background:#0b0f19; color:#f1f5f9; font-family:sans-serif; }
</style></head>
<body>
  <div role="dialog" aria-label="Abs Overflow"
    style="position:absolute;left:250px;top:80px;width:300px;height:200px;background:#1e293b;color:#f8fafc;padding:12px;">
    <h2>Abs Modal</h2>
    <button type="button" style="position:absolute;left:12px;bottom:12px;width:70px;height:36px;">Close</button>
  </div>
</body></html>""",
        encoding="utf-8",
    )

    # 10. Locator fixture (hidden dup, range slider, priority shadowing, '/' regexes, container scope, precision & ARIA)
    (root / "locators-fixture.html").write_text(
        """<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><style>
  body { background:#0b0f19; color:#f1f5f9; font-family:sans-serif; }
  .hidden { display:none; }
</style></head>
<body>
  <button class="hidden" data-testid="dup-control" type="button">Hidden Clone</button>
  <button data-testid="dup-control" type="button" onclick="this.textContent='Clicked Visible'">Visible Target</button>
  <label for="torso-slider">Torso Angle</label>
  <input id="torso-slider" type="range" min="6" max="50" step="1" value="35"
    oninput="document.getElementById('torso-out').textContent = this.value + '°'" />
  <span id="torso-out">35°</span>

  <!-- 10d: Earlier broad CSS range slider BEFORE VIDEO_SCRUBBER target -->
  <input id="wrong-slider" type="range" aria-label="Opacity" min="0" max="100" value="50" />
  <input id="right-slider" type="range" aria-label="Timeline Scrubber" data-testid="video-scrubber"
    min="0" max="100" value="0" />

  <!-- 10e: Conforming controls matched by unescaped '/' regex patterns -->
  <div id="speed-btns">
    <button id="spd-35" type="button" onclick="this.dataset.selected='1'">35 km/h</button>
    <button id="spd-40" type="button" onclick="this.dataset.selected='1'">40 km/h</button>
    <button id="tt-aero" type="button" onclick="this.dataset.selected='1'">TT / Aero</button>
  </div>
  <div data-testid="exercise-group">
    <button id="ex-rdl" type="button" onclick="this.dataset.selected='1'">Romanian Deadlift</button>
    <button id="ex-squat" type="button" onclick="this.dataset.selected='1'">Back / Goblet Squat</button>
  </div>
  <label for="custom-spd">Speed (km/h)</label>
  <input id="custom-spd" type="range" min="20" max="60" step="1" value="40" />

  <!-- 10f: Two sibling non-<select> button groups to test zero cross-container leakage -->
  <div data-testid="group-a">
    <button id="ga-road" type="button">Road</button>
    <button id="ga-gravel" type="button">Gravel</button>
  </div>
  <div data-testid="group-b">
    <button id="gb-special" type="button" onclick="window.__leakedClick = true">SpecialOnlyInB</button>
  </div>

  <!-- 10g: >4-digit float slider + working wide ARIA slider (0..180) + broken ARIA slider -->
  <label for="hi-prec-slider">High Precision Slider</label>
  <input id="hi-prec-slider" type="range" min="1000" max="2000" step="0.5" value="1000" />
  <div id="wide-aria-slider" role="slider" aria-label="Wide ARIA Slider" tabindex="0"
    aria-valuemin="0" aria-valuemax="180" aria-valuenow="0" data-step="1"
    style="width:120px;height:24px;">0</div>
  <div id="broken-aria-slider" role="slider" aria-label="Broken ARIA Slider" tabindex="0"
    aria-valuemin="0" aria-valuemax="100" aria-valuenow="10" style="width:120px;height:24px;">10</div>
  <script>
    const wide = document.getElementById('wide-aria-slider');
    wide.addEventListener('keydown', (e) => {
      let v = Number(wide.getAttribute('aria-valuenow') || '0');
      if (e.key === 'ArrowRight') v = Math.min(180, v + 1);
      else if (e.key === 'ArrowLeft') v = Math.max(0, v - 1);
      else if (e.key === 'Home') v = 0;
      else if (e.key === 'End') v = 180;
      else return;
      wide.setAttribute('aria-valuenow', String(v));
      wide.textContent = String(v);
    });
  </script>
</body></html>""",
        encoding="utf-8",
    )


def _new_mobile_page(browser: Browser) -> tuple[Any, Any]:
    vp = VIEWPORTS["mobile_portrait"]
    ctx = browser.new_context(**vp.to_context_kwargs(), service_workers="block")
    ctx.set_default_timeout(5_000)
    page = ctx.new_page()
    return ctx, page


def run_self_test() -> int:
    """Run all isolated anti-tautology self-test scenarios; return 0 iff all match expected."""
    from tests.e2e.suites._shared import AERO_CUSTOM_SPEED, VIDEO_SCRUBBER

    t0 = time.monotonic()
    outcomes: list[SelfTestOutcome] = []

    with tempfile.TemporaryDirectory(prefix="velokinetics-selftest-www-") as www_tmp, tempfile.TemporaryDirectory(
        prefix="velokinetics-selftest-shots-"
    ) as shots_tmp:
        www_dir = Path(www_tmp)
        shots_dir = Path(shots_tmp)
        _write_fixtures(www_dir)

        handler = functools.partial(_QuietHandler, directory=str(www_dir))
        httpd = _ReusableThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        base_url = f"http://127.0.0.1:{port}/"
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True)
                try:
                    # 1. Clean fixture (with in-page tablist + bottom-nav) MUST PASS all 6 invariants + V1-V8
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "clean.html", wait_until="domcontentloaded")
                        viols = mon.evaluate_all(check_pwa=True, check_nan=True)
                        vqa = assert_visual_health(
                            page,
                            "selftest_clean",
                            screenshots_dir=shots_dir,
                            require_canvas=True,
                            require_chart=True,
                            require_nav=True,
                            check_cta_occlusion=True,
                        )
                        shot_exists = bool(
                            vqa["screenshot_path"] and Path(vqa["screenshot_path"]).is_file()
                        )
                        nav_y = (vqa.get("nav_box") or {}).get("y", 0)
                        ok = len(viols) == 0 and shot_exists and nav_y > 700
                        outcomes.append(
                            SelfTestOutcome(
                                "1. Clean fixture (6 invariants + V1-V8 + bottom-nav priority)",
                                ok,
                                f"violations={len(viols)}, screenshot_exists={shot_exists}, nav_y={nav_y:.1f}",
                            )
                        )
                    except Exception as exc:
                        outcomes.append(
                            SelfTestOutcome(
                                "1. Clean fixture (6 invariants + V1-V8 + bottom-nav priority)",
                                False,
                                f"Unexpected error: {exc}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 2. Blocked allowlisted CDN MUST PASS with external_warnings recorded
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.route("**fonts.googleapis.com/**", lambda r: r.abort("failed"))
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "clean-blocked-cdn.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(150)
                        viols = mon.evaluate_all(check_pwa=False, check_nan=True)
                        ok = len(viols) == 0 and len(mon.external_warnings) >= 1
                        outcomes.append(
                            SelfTestOutcome(
                                "2. Blocked allowlisted CDN grace",
                                ok,
                                f"violations={len(viols)}, external_warnings={len(mon.external_warnings)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 2b. Spoofed CDN console.error (empty loc_host, no observed external failure) MUST FAIL
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-spoof-cdn-console.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(120)
                        cats = {v.category for v in mon.evaluate_all(check_pwa=False)}
                        ok = "console_error" in cats and len(mon.external_warnings) == 0
                        outcomes.append(
                            SelfTestOutcome(
                                "2b. Spoofed CDN console.error blocked",
                                ok,
                                f"categories={sorted(cats)}, external_warnings={len(mon.external_warnings)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 3. Injected console.error MUST FAIL with console_error
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-console-error.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(100)
                        cats = {v.category for v in mon.evaluate_all(check_pwa=False)}
                        ok = "console_error" in cats
                        outcomes.append(
                            SelfTestOutcome(
                                "3. Fault console.error detected",
                                ok,
                                f"categories={sorted(cats)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 4. Injected pageerror MUST FAIL with pageerror
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-pageerror.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(150)
                        cats = {v.category for v in mon.evaluate_all(check_pwa=False)}
                        ok = "pageerror" in cats
                        outcomes.append(
                            SelfTestOutcome(
                                "4. Fault pageerror detected",
                                ok,
                                f"categories={sorted(cats)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 5. Same-origin 404 script MUST FAIL with same_origin_http_error
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-404-asset.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(100)
                        cats = {v.category for v in mon.evaluate_all(check_pwa=False)}
                        ok = "same_origin_http_error" in cats
                        outcomes.append(
                            SelfTestOutcome(
                                "5. Fault same-origin 404 detected",
                                ok,
                                f"categories={sorted(cats)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 6. Broken <img> MUST FAIL with broken_image
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-broken-img.html", wait_until="domcontentloaded")
                        page.wait_for_timeout(150)
                        cats = {v.category for v in mon.evaluate_all(check_pwa=False)}
                        ok = "broken_image" in cats
                        outcomes.append(
                            SelfTestOutcome(
                                "6. Fault broken <img> detected",
                                ok,
                                f"categories={sorted(cats)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 7. Horizontal overflow (900px at 390x844) MUST FAIL with horizontal_overflow
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-overflow.html", wait_until="domcontentloaded")
                        viols = mon.evaluate_all(check_pwa=False)
                        ov = [v for v in viols if v.category == "horizontal_overflow"]
                        has_offender = bool(ov and ov[0].details.get("offenders"))
                        ok = bool(ov) and has_offender
                        outcomes.append(
                            SelfTestOutcome(
                                "7. Fault horizontal_overflow detected",
                                ok,
                                f"count={len(ov)}, has_offender={has_offender}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 8. Invalid PWA manifests (a: 404, b: broken JSON, c: root-absolute/missing icon)
                    for sub_label, filename in (
                        ("8a. PWA manifest 404", "fault-manifest-404.html"),
                        ("8b. PWA manifest broken JSON", "fault-manifest-json.html"),
                        ("8c. PWA manifest root-abs/missing icon", "fault-manifest-root.html"),
                    ):
                        ctx, page = _new_mobile_page(browser)
                        try:
                            mon = InvariantMonitor(page, base_url)
                            page.goto(base_url + filename, wait_until="domcontentloaded")
                            viols = mon.check_pwa_manifest_valid()
                            ok = any(v.category == "pwa_manifest" for v in viols)
                            outcomes.append(
                                SelfTestOutcome(
                                    sub_label,
                                    ok,
                                    f"pwa_violations={len(viols)}",
                                )
                            )
                        finally:
                            ctx.close()

                    # 8d. Corrupt HTML apple-touch-icon PNG MUST FAIL with pwa_manifest
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-corrupt-apple-icon.html", wait_until="domcontentloaded")
                        viols = mon.check_pwa_manifest_valid()
                        ok = any(
                            v.category == "pwa_manifest" and "PNG magic bytes" in v.message
                            for v in viols
                        )
                        outcomes.append(
                            SelfTestOutcome(
                                "8d. PWA corrupt HTML apple-touch-icon PNG",
                                ok,
                                f"pwa_violations={len(viols)}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 8e. DOM 'undefined W' MUST FAIL nan_or_infinity
                    ctx, page = _new_mobile_page(browser)
                    try:
                        mon = InvariantMonitor(page, base_url)
                        page.goto(base_url + "fault-undefined-unit.html", wait_until="domcontentloaded")
                        viols = mon.check_no_nan_or_infinity()
                        ok = any(v.category == "nan_or_infinity" and "undefined W" in v.message for v in viols)
                        outcomes.append(
                            SelfTestOutcome(
                                "8e. Telemetry 'undefined W' detected",
                                ok,
                                f"violations={[v.message for v in viols]}",
                            )
                        )
                    finally:
                        ctx.close()

                    # 9a. Blank <canvas> fails V5
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-blank-canvas.html", wait_until="domcontentloaded")
                        try:
                            assert_visual_health(page, "blank_canvas", require_canvas=True)
                            ok, detail = False, "Expected V5 failure but passed"
                        except AssertionError as exc:
                            ok = "V5" in str(exc)
                            detail = str(exc).splitlines()[-1]
                        outcomes.append(SelfTestOutcome("9a. Visual QA V5 blank canvas", ok, detail))
                    finally:
                        ctx.close()

                    # 9b. NaN SVG path fails V6
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-nan-svg.html", wait_until="domcontentloaded")
                        try:
                            assert_visual_health(page, "nan_svg", require_chart=True)
                            ok, detail = False, "Expected V6 failure but passed"
                        except AssertionError as exc:
                            ok = "V6" in str(exc) and "NaN" in str(exc)
                            detail = str(exc).splitlines()[-1]
                        outcomes.append(SelfTestOutcome("9b. Visual QA V6 NaN SVG", ok, detail))
                    finally:
                        ctx.close()

                    # 9c. Bottom-nav covering CTA fails V3
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-occluded-cta.html", wait_until="domcontentloaded")
                        try:
                            assert_visual_health(
                                page,
                                "occluded_cta",
                                require_nav=True,
                                check_cta_occlusion=True,
                            )
                            ok, detail = False, "Expected V3 failure but passed"
                        except AssertionError as exc:
                            ok = "V3" in str(exc)
                            detail = str(exc).splitlines()[-1]
                        outcomes.append(SelfTestOutcome("9c. Visual QA V3 CTA occlusion", ok, detail))
                    finally:
                        ctx.close()

                    # 9d. Clipped modal fails V4
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-clipped-modal.html", wait_until="domcontentloaded")
                        try:
                            assert_modal_visual_health(page, "clipped_modal")
                            ok, detail = False, "Expected V4 failure but passed"
                        except AssertionError as exc:
                            ok = "V4" in str(exc)
                            detail = str(exc).splitlines()[-1]
                        outcomes.append(SelfTestOutcome("9d. Visual QA V4 clipped modal", ok, detail))
                    finally:
                        ctx.close()

                    # 9e. Repo-internal screenshot path raises ValueError (V8)
                    try:
                        validate_screenshots_dir(REPO_ROOT / "illegal_shots", repo_root=REPO_ROOT)
                        outcomes.append(
                            SelfTestOutcome(
                                "9e. Visual QA V8 repo-internal screenshot guard",
                                False,
                                "Expected ValueError but succeeded",
                            )
                        )
                    except ValueError as exc:
                        outcomes.append(
                            SelfTestOutcome(
                                "9e. Visual QA V8 repo-internal screenshot guard",
                                True,
                                str(exc)[:90],
                            )
                        )

                    # 9f. Visual QA V2/V3 bottom-nav beats earlier in-page [role="tablist"]
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(
                            base_url + "fault-tablist-shadows-bottom-nav.html",
                            wait_until="domcontentloaded",
                        )
                        try:
                            assert_visual_health(
                                page,
                                "tablist_vs_bottom_nav",
                                require_nav=True,
                                check_cta_occlusion=True,
                            )
                            ok, detail = False, "Expected V3 failure despite earlier tablist, but passed"
                        except AssertionError as exc:
                            msg = str(exc)
                            ok = "V3" in msg and "Buried CTA" in msg
                            detail = msg.splitlines()[-1]
                        outcomes.append(
                            SelfTestOutcome(
                                "9f. Visual QA V2/V3 bottom-nav beats earlier tablist",
                                ok,
                                detail,
                            )
                        )
                    finally:
                        ctx.close()

                    # 9g. Visual QA V7 catches NaN in <header> outside <main>
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-nan-header.html", wait_until="domcontentloaded")
                        try:
                            assert_visual_health(page, "nan_header")
                            ok, detail = False, "Expected V7 failure on <header> NaN, but passed"
                        except AssertionError as exc:
                            msg = str(exc)
                            ok = "V7" in msg and "NaN" in msg
                            detail = msg.splitlines()[-1]
                        outcomes.append(
                            SelfTestOutcome("9g. Visual QA V7 catches NaN in <header>", ok, detail)
                        )
                    finally:
                        ctx.close()

                    # 9h. Visual QA V7 catches 60x60 SVG NaN under default flags
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "fault-small-svg-nan.html", wait_until="domcontentloaded")
                        try:
                            assert_visual_health(page, "small_svg_nan")
                            ok, detail = False, "Expected V7 failure on 60x60 SVG NaN, but passed"
                        except AssertionError as exc:
                            msg = str(exc)
                            ok = "V7" in msg and "NaN" in msg and "polyline" in msg
                            detail = msg.splitlines()[-1]
                        outcomes.append(
                            SelfTestOutcome(
                                "9h. Visual QA V7 catches 60x60 SVG NaN (default flags)",
                                ok,
                                detail,
                            )
                        )
                    finally:
                        ctx.close()

                    # 9i. Visual QA V4 auto-catches position:fixed overflowing modal in assert_visual_health
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(
                            base_url + "fault-fixed-overflow-modal.html",
                            wait_until="domcontentloaded",
                        )
                        try:
                            assert_visual_health(page, "fixed_overflow_modal")
                            ok, detail = False, "Expected V4 failure on fixed overflowing modal, but passed"
                        except AssertionError as exc:
                            msg = str(exc)
                            ok = "V4" in msg and "clipped outside viewport" in msg
                            detail = msg.splitlines()[-1]
                        outcomes.append(
                            SelfTestOutcome(
                                "9i. Visual QA V4 auto-catches fixed overflowing modal",
                                ok,
                                detail,
                            )
                        )
                    finally:
                        ctx.close()

                    # 9j. Visual QA V4 catches position:absolute overflowing modal on 390x844 mobile
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(
                            base_url + "fault-abs-overflow-modal.html",
                            wait_until="domcontentloaded",
                        )
                        try:
                            assert_modal_visual_health(page, "abs_overflow_modal")
                            ok, detail = False, "Expected V4 failure on absolute overflowing modal, but passed"
                        except AssertionError as exc:
                            msg = str(exc)
                            ok = "V4" in msg and "clipped outside viewport" in msg and "390x844" in msg
                            detail = msg.splitlines()[-1]
                        outcomes.append(
                            SelfTestOutcome(
                                "9j. Visual QA V4 catches absolute overflowing modal (390x844)",
                                ok,
                                detail,
                            )
                        )
                    finally:
                        ctx.close()

                    # 10. Locator checks: missing, :visible dup, slider, priority, '/' regex, scope, precision & ARIA
                    ctx, page = _new_mobile_page(browser)
                    try:
                        page.goto(base_url + "locators-fixture.html", wait_until="domcontentloaded")
                        # 10a: require_visible fails loudly on missing element
                        try:
                            require_visible(
                                page,
                                LocatorSpec(
                                    name="Nonexistent Widget",
                                    roles=(("button", r"does not exist anywhere"),),
                                    test_ids=("definitely-missing-id",),
                                ),
                                timeout_ms=400,
                            )
                            ok_10a, det_10a = False, "Expected AssertionError on missing element"
                        except AssertionError as exc:
                            ok_10a = "Visible controls on screen" in str(exc)
                            det_10a = "Failed loudly with visible controls dump"
                        outcomes.append(
                            SelfTestOutcome("10a. Locator require_visible fails on missing", ok_10a, det_10a)
                        )

                        # 10b: :visible skips hidden duplicate data-testid
                        dup_loc = require_visible(
                            page,
                            LocatorSpec(name="Dup Control", test_ids=("dup-control",)),
                            timeout_ms=2_000,
                        )
                        dup_loc.click()
                        after_text = dup_loc.inner_text().strip()
                        ok_10b = after_text == "Clicked Visible"
                        outcomes.append(
                            SelfTestOutcome(
                                "10b. Locator :visible skips hidden duplicate testid",
                                ok_10b,
                                f"clicked_text='{after_text}'",
                            )
                        )

                        # 10c: set_slider_value updates range slider and fires oninput
                        val = set_slider_value(
                            page,
                            LocatorSpec(
                                name="Torso Angle Slider",
                                labels=(r"torso\s*angle",),
                            ),
                            14,
                            timeout_ms=2_000,
                        )
                        out_text = page.locator("#torso-out").inner_text().strip()
                        ok_10c = abs(val - 14.0) < 1e-6 and out_text == "14°"
                        outcomes.append(
                            SelfTestOutcome(
                                "10c. Locator set_slider_value updates range input",
                                ok_10c,
                                f"slider_val={val}, readout='{out_text}'",
                            )
                        )

                        # 10d: Strict priority order (VIDEO_SCRUBBER beats earlier generic input[type="range"])
                        scrub_loc = require_visible(page, VIDEO_SCRUBBER, timeout_ms=2_000)
                        scrub_id = scrub_loc.get_attribute("id")
                        scrub_val = set_slider_value(page, VIDEO_SCRUBBER, 42, timeout_ms=2_000)
                        right_val = page.locator("#right-slider").input_value()
                        wrong_val = page.locator("#wrong-slider").input_value()
                        ok_10d = (
                            scrub_id == "right-slider"
                            and abs(scrub_val - 42.0) < 1e-6
                            and right_val == "42"
                            and wrong_val == "50"
                        )
                        outcomes.append(
                            SelfTestOutcome(
                                "10d. Locator priority order (VIDEO_SCRUBBER beats earlier range)",
                                ok_10d,
                                f"id='{scrub_id}', right='{right_val}', wrong='{wrong_val}'",
                            )
                        )

                        # 10e: Unescaped '/' regex patterns succeed on conforming HTML
                        select_option_or_button(page, None, r"35\s*km/h|^35$", timeout_ms=2_000)
                        select_option_or_button(
                            page,
                            LocatorSpec(name="Exercise Group", test_ids=("exercise-group",)),
                            r"back\s*/\s*goblet\s*squat",
                            timeout_ms=2_000,
                        )
                        select_option_or_button(page, None, r"tt\s*/\s*aero", timeout_ms=2_000)
                        spd_loc = require_visible(page, AERO_CUSTOM_SPEED, timeout_ms=2_000)
                        ok_10e = (
                            page.locator("#spd-35").get_attribute("data-selected") == "1"
                            and page.locator("#ex-squat").get_attribute("data-selected") == "1"
                            and page.locator("#tt-aero").get_attribute("data-selected") == "1"
                            and spd_loc.get_attribute("id") == "custom-spd"
                        )
                        outcomes.append(
                            SelfTestOutcome(
                                "10e. Locator unescaped '/' regex matches conforming HTML",
                                ok_10e,
                                f"spd_id='{spd_loc.get_attribute('id')}'",
                            )
                        )

                        # 10f: select_option_or_button refuses cross-container leak
                        try:
                            select_option_or_button(
                                page,
                                LocatorSpec(name="Group A", test_ids=("group-a",)),
                                r"SpecialOnlyInB",
                                timeout_ms=1_500,
                            )
                            ok_10f, det_10f = False, "Expected AssertionError on missing container option"
                        except AssertionError:
                            leaked = bool(page.evaluate("() => Boolean(window.__leakedClick)"))
                            ok_10f = not leaked
                            det_10f = f"leaked={leaked}"
                        outcomes.append(
                            SelfTestOutcome(
                                "10f. Locator select_option_or_button refuses cross-container leak",
                                ok_10f,
                                det_10f,
                            )
                        )

                        # 10g: set_slider_value >4-digit precision, wide ARIA (0..180), & broken ARIA failure
                        hi_val = set_slider_value(
                            page,
                            LocatorSpec(name="High Precision", labels=(r"high\s*precision",)),
                            1234.5,
                            timeout_ms=2_000,
                        )
                        wide_spec = LocatorSpec(
                            name="Wide ARIA", roles=(("slider", r"wide\s*aria"),)
                        )
                        wide_155 = set_slider_value(page, wide_spec, 155, timeout_ms=3_000)
                        wide_180 = set_slider_value(page, wide_spec, 180, timeout_ms=3_000)
                        broken_failed = False
                        try:
                            set_slider_value(
                                page,
                                LocatorSpec(name="Broken ARIA", roles=(("slider", r"broken\s*aria"),)),
                                50,
                                timeout_ms=1_500,
                            )
                        except AssertionError:
                            broken_failed = True
                        ok_10g = (
                            abs(hi_val - 1234.5) < 1e-6
                            and abs(wide_155 - 155.0) < 1e-6
                            and abs(wide_180 - 180.0) < 1e-6
                            and broken_failed
                        )
                        outcomes.append(
                            SelfTestOutcome(
                                "10g. Locator set_slider_value precision, wide ARIA & broken ARIA failure",
                                ok_10g,
                                f"hi_val={hi_val}, wide=({wide_155},{wide_180}), broken_failed={broken_failed}",
                            )
                        )
                    finally:
                        ctx.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    elapsed_ms = int((time.monotonic() - t0) * 1000)
    passed = sum(1 for o in outcomes if o.passed)
    failed = len(outcomes) - passed
    print("=" * 78)
    print(f"VeloKinetics E2E Harness Self-Test: {passed}/{len(outcomes)} passed ({elapsed_ms} ms)")
    print("=" * 78)
    for o in outcomes:
        tag = "PASS" if o.passed else "FAIL"
        print(f"  [{tag}] {o.name} — {o.detail}")
    print("=" * 78)
    return 0 if failed == 0 else 1
