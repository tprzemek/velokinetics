"""Browser verification helpers: canvas, SVG, downloads, print spy, Pillow PNG, storage, contrast."""

from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any, Callable

from PIL import Image, ImageDraw
from playwright.sync_api import Locator, Page

from tests.e2e.harness.config import DEFAULT_STORAGE_KEY


def canvas_pixel_digest(canvas: Locator, grid: int = 16) -> dict[str, Any]:
    """Sample pixels from a 2D or WebGL <canvas> across a grid and compute a deterministic digest.

    Draws the target canvas onto a temporary offscreen 2D canvas so both Canvas2D
    and WebGL canvases are sampled safely without mutating the target.
    """
    result: dict[str, Any] = canvas.evaluate(
        """(el, gridN) => {
            const w = el.width | 0;
            const h = el.height | 0;
            if (w <= 0 || h <= 0) {
                return { width: w, height: h, error: 'zero-size canvas buffer' };
            }
            const off = document.createElement('canvas');
            off.width = Math.min(w, 256);
            off.height = Math.min(h, 256);
            const ctx = off.getContext('2d', { willReadFrequently: true });
            if (!ctx) {
                return { width: w, height: h, error: 'unable to acquire 2d context' };
            }
            try {
                ctx.drawImage(el, 0, 0, off.width, off.height);
                const img = ctx.getImageData(0, 0, off.width, off.height).data;
                const stepX = Math.max(1, Math.floor(off.width / gridN));
                const stepY = Math.max(1, Math.floor(off.height / gridN));
                const samples = [];
                const distinct = new Set();
                let nonTransparent = 0;
                for (let y = Math.floor(stepY / 2); y < off.height; y += stepY) {
                    for (let x = Math.floor(stepX / 2); x < off.width; x += stepX) {
                        const idx = (y * off.width + x) * 4;
                        const r = img[idx];
                        const g = img[idx + 1];
                        const b = img[idx + 2];
                        const a = img[idx + 3];
                        samples.push(r, g, b, a);
                        if (a > 0) {
                            nonTransparent += 1;
                            distinct.add(`${r >> 2},${g >> 2},${b >> 2}`);
                        }
                    }
                }
                return {
                    width: w,
                    height: h,
                    nonTransparent,
                    distinctColors: distinct.size,
                    sampleCount: samples.length / 4,
                    samples,
                    error: null,
                };
            } catch (err) {
                return { width: w, height: h, error: String(err) };
            }
        }""",
        grid,
    )
    if result.get("error"):
        raise AssertionError(f"Canvas pixel inspection failed: {result['error']}")

    raw_bytes = bytes(int(v) & 0xFF for v in result.pop("samples"))
    result["digest"] = hashlib.sha256(raw_bytes).hexdigest()
    return result


def assert_canvas_active(
    canvas: Locator,
    *,
    min_width: int = 160,
    min_height: int = 120,
    min_distinct_colors: int = 3,
    label: str = "canvas",
) -> dict[str, Any]:
    """Assert a <canvas> is visible, sufficiently sized, and rendered with multi-color pixels."""
    canvas.wait_for(state="visible", timeout=8_000)
    box = canvas.bounding_box()
    if not box or box["width"] < min_width or box["height"] < min_height:
        raise AssertionError(
            f"Canvas '{label}' bounding box too small: {box} "
            f"(expected >= {min_width}x{min_height})."
        )
    # Wait two animation frames so active render loops have painted at least once.
    canvas.page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    info = canvas_pixel_digest(canvas)
    if info["nonTransparent"] == 0 or info["distinctColors"] < min_distinct_colors:
        raise AssertionError(
            f"Canvas '{label}' appears blank/flat: nonTransparent={info['nonTransparent']}, "
            f"distinctColors={info['distinctColors']} (required >= {min_distinct_colors})."
        )
    info["bounding_box"] = box
    return info


def assert_canvas_animating(
    page: Page,
    canvas: Locator,
    *,
    interval_ms: int = 400,
    min_width: int = 160,
    min_height: int = 120,
    label: str = "canvas",
) -> tuple[str, str]:
    """Assert an active <canvas> updates its rendered pixels across an animation interval."""
    first = assert_canvas_active(
        canvas, min_width=min_width, min_height=min_height, label=label
    )
    for _ in range(2):
        page.wait_for_timeout(interval_ms)
        second = canvas_pixel_digest(canvas)
        if second["digest"] != first["digest"]:
            return (first["digest"], second["digest"])
    raise AssertionError(
        f"Canvas '{label}' pixels did not change across {interval_ms * 2} ms "
        f"(digest remained {first['digest'][:12]})."
    )


def assert_svg_non_empty(
    svg: Locator,
    *,
    min_width: int = 100,
    min_height: int = 80,
    min_primitives: int = 3,
    label: str = "svg",
) -> dict[str, Any]:
    """Assert an <svg> is visible, has geometry primitives with valid BBox, and zero NaN attrs."""
    svg.wait_for(state="visible", timeout=8_000)
    box = svg.bounding_box()
    if not box or box["width"] < min_width or box["height"] < min_height:
        raise AssertionError(
            f"SVG '{label}' bounding box too small: {box} "
            f"(expected >= {min_width}x{min_height})."
        )

    report: dict[str, Any] = svg.evaluate(
        """(el) => {
            const prims = el.querySelectorAll(
                'path, line, polyline, polygon, rect, circle, ellipse'
            );
            const attrs = [
                'd', 'points', 'x', 'y', 'cx', 'cy', 'r',
                'width', 'height', 'x1', 'y1', 'x2', 'y2', 'transform'
            ];
            let validCount = 0;
            const nanIssues = [];
            for (const p of prims) {
                for (const a of attrs) {
                    const v = p.getAttribute(a);
                    if (v && /(?:\\bNaN\\b|\\bInfinity\\b|-Infinity)/i.test(v)) {
                        nanIssues.push({ tag: p.tagName.toLowerCase(), attr: a, val: v.slice(0, 80) });
                    }
                }
                try {
                    const bb = p.getBBox();
                    if ((bb.width > 0 || bb.height > 0) && Number.isFinite(bb.x) && Number.isFinite(bb.y)) {
                        validCount += 1;
                    }
                } catch (_) {
                    // getBBox can throw on hidden primitives; skip
                }
            }
            return { totalPrimitives: prims.length, validPrimitives: validCount, nanIssues };
        }"""
    )

    if report["nanIssues"]:
        raise AssertionError(
            f"SVG '{label}' contains NaN/Infinity geometry attributes: {report['nanIssues']}"
        )
    if report["validPrimitives"] < min_primitives:
        raise AssertionError(
            f"SVG '{label}' has only {report['validPrimitives']} valid geometry primitives "
            f"(required >= {min_primitives}, total={report['totalPrimitives']})."
        )
    report["bounding_box"] = box
    return report


def svg_geometry_fingerprint(svg: Locator) -> str:
    """Return a SHA-256 fingerprint of all SVG primitive geometry attributes."""
    raw: str = svg.evaluate(
        """(el) => {
            const prims = el.querySelectorAll(
                'path, line, polyline, polygon, rect, circle, ellipse, g'
            );
            const attrs = [
                'd', 'points', 'x', 'y', 'cx', 'cy', 'r',
                'width', 'height', 'x1', 'y1', 'x2', 'y2', 'transform'
            ];
            const chunks = [];
            for (const p of prims) {
                const parts = [p.tagName.toLowerCase()];
                for (const a of attrs) {
                    const v = p.getAttribute(a);
                    if (v !== null) parts.push(`${a}=${v}`);
                }
                if (parts.length > 1) chunks.push(parts.join(';'));
            }
            return chunks.join('|');
        }"""
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def capture_download(
    page: Page,
    trigger_fn: Callable[[], Any],
    download_dir: Path,
    *,
    expected_suffix: str | None = None,
    timeout_ms: int = 15_000,
) -> Path:
    """Capture a browser download into download_dir and validate its filename suffix."""
    download_dir.mkdir(parents=True, exist_ok=True)
    with page.expect_download(timeout=timeout_ms) as dl_info:
        trigger_fn()
    download = dl_info.value
    suggested = download.suggested_filename or "download.bin"
    if expected_suffix and not suggested.lower().endswith(expected_suffix.lower()):
        raise AssertionError(
            f"Expected download ending with '{expected_suffix}', got '{suggested}'."
        )
    dest = download_dir / suggested
    download.save_as(str(dest))
    if not dest.is_file():
        raise AssertionError(f"Saved download missing at '{dest}'.")
    return dest


def validate_pdf_file(
    pdf_path: Path,
    *,
    min_bytes: int = 2_000,
    min_pages: int = 1,
) -> dict[str, Any]:
    """Validate genuine PDF binary header, EOF trailer, size, and /Type /Page count."""
    raw = pdf_path.read_bytes()
    size = len(raw)
    if size < min_bytes:
        raise AssertionError(
            f"PDF '{pdf_path.name}' is too small ({size} bytes < {min_bytes} bytes)."
        )
    if not raw.startswith(b"%PDF-"):
        raise AssertionError(
            f"PDF '{pdf_path.name}' missing %PDF- header (starts with {raw[:16]!r})."
        )
    if b"%%EOF" not in raw:
        raise AssertionError(f"PDF '{pdf_path.name}' missing %%EOF trailer.")
    page_matches = re.findall(rb"/Type\s*/Page(?![a-zA-Z])", raw)
    page_count = len(page_matches)
    if page_count < min_pages:
        raise AssertionError(
            f"PDF '{pdf_path.name}' has {page_count} '/Type /Page' entries "
            f"(expected >= {min_pages})."
        )
    return {
        "path": str(pdf_path),
        "size_bytes": size,
        "page_count": page_count,
    }


def validate_json_backup_file(
    json_path: Path,
    *,
    expected_schema_version: int = 1,
) -> dict[str, Any]:
    """Parse and validate an exported VeloKinetics JSON backup file."""
    data = json.loads(json_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise AssertionError("Exported JSON backup root must be a JSON object.")
    if data.get("schemaVersion") != expected_schema_version:
        raise AssertionError(
            f"Exported JSON schemaVersion={data.get('schemaVersion')!r} "
            f"(expected {expected_schema_version})."
        )
    for key in ("riderProfile", "gymBikeTargets", "bikeFitSessions", "aeroBaselines"):
        if key not in data:
            raise AssertionError(f"Exported JSON backup missing required key '{key}'.")
    return data


def install_print_spy(page: Page) -> None:
    """Install a non-blocking window.print() spy tracking call count on window.__vkPrintCalls."""
    script = """() => {
        window.__vkPrintCalls = window.__vkPrintCalls || 0;
        window.print = function () {
            window.__vkPrintCalls = (window.__vkPrintCalls || 0) + 1;
        };
    }"""
    page.add_init_script(f"({script})();")
    try:
        page.evaluate(script)
    except Exception:
        pass


def get_print_call_count(page: Page) -> int:
    """Read the number of intercepted window.print() calls."""
    return int(page.evaluate("() => Number(window.__vkPrintCalls || 0)"))


def create_synthetic_png(
    path: Path,
    *,
    width: int = 320,
    height: int = 480,
    mode: str = "silhouette",
) -> Path:
    """Synthesize a clean PNG fixture via Pillow without committing binary files to git."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if mode == "icon":
        img = Image.new("RGBA", (width, height), (11, 15, 25, 255))
        draw = ImageDraw.Draw(img)
        pad = max(8, width // 10)
        draw.ellipse(
            [pad, pad, width - pad, height - pad],
            fill=(14, 165, 233, 255),
            outline=(34, 211, 238, 255),
            width=max(2, width // 48),
        )
        draw.polygon(
            [
                (width * 0.30, height * 0.32),
                (width * 0.50, height * 0.72),
                (width * 0.70, height * 0.32),
            ],
            fill=(15, 23, 42, 255),
        )
        img.save(path, format="PNG")
        return path

    # Front-view cyclist silhouette PNG on a clean studio backdrop
    img = Image.new("RGB", (width, height), (18, 24, 38))
    draw = ImageDraw.Draw(img)
    cx = width // 2
    # Helmet / head
    draw.ellipse(
        [cx - width * 0.09, height * 0.14, cx + width * 0.09, height * 0.27],
        fill=(56, 189, 248),
    )
    # Shoulders & torso
    draw.rounded_rectangle(
        [cx - width * 0.22, height * 0.26, cx + width * 0.22, height * 0.54],
        radius=18,
        fill=(34, 197, 94),
    )
    # Arms / handlebars
    draw.rectangle(
        [cx - width * 0.28, height * 0.34, cx + width * 0.28, height * 0.42],
        fill=(14, 165, 233),
    )
    # Legs
    draw.rectangle(
        [cx - width * 0.15, height * 0.52, cx - width * 0.03, height * 0.84],
        fill=(226, 232, 240),
    )
    draw.rectangle(
        [cx + width * 0.03, height * 0.52, cx + width * 0.15, height * 0.84],
        fill=(226, 232, 240),
    )
    # Front wheel silhouette
    draw.rectangle(
        [cx - width * 0.025, height * 0.58, cx + width * 0.025, height * 0.94],
        fill=(148, 163, 184),
    )
    img.save(path, format="PNG")
    return path


def read_store(
    page: Page,
    key: str = DEFAULT_STORAGE_KEY,
) -> dict[str, Any] | None:
    """Read and parse the JSON store from localStorage[key], or return None if absent."""
    raw = page.evaluate("(k) => window.localStorage.getItem(k)", key)
    if raw is None:
        return None
    return json.loads(raw)


def seed_corrupt_store(
    page: Page,
    raw_value: str = "{CORRUPT_NOT_JSON!!!",
    key: str = DEFAULT_STORAGE_KEY,
) -> None:
    """Pre-seed a corrupt localStorage entry once before initial app boot."""
    page.add_init_script(
        f"""(() => {{
            if (!window.sessionStorage.getItem('__vk_corrupt_seeded')) {{
                window.localStorage.setItem({json.dumps(key)}, {json.dumps(raw_value)});
                window.sessionStorage.setItem('__vk_corrupt_seeded', '1');
            }}
        }})();"""
    )


def _linearize_channel(val_0_255: float) -> float:
    srgb = max(0.0, min(1.0, val_0_255 / 255.0))
    if srgb <= 0.03928:
        return srgb / 12.92
    return ((srgb + 0.055) / 1.055) ** 2.4


def extract_color_luminance(css_color: str) -> float:
    """Compute WCAG 2.1 relative luminance in [0.0, 1.0] from a CSS rgb()/rgba() string."""
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", css_color)]
    if len(nums) < 3:
        raise ValueError(f"Cannot parse CSS RGB color '{css_color}'.")
    r, g, b = nums[0], nums[1], nums[2]
    lum = (
        0.2126 * _linearize_channel(r)
        + 0.7152 * _linearize_channel(g)
        + 0.0722 * _linearize_channel(b)
    )
    if not math.isfinite(lum):
        raise ValueError(f"Computed non-finite luminance from '{css_color}'.")
    return lum


def contrast_ratio(lum_a: float, lum_b: float) -> float:
    """Compute WCAG 2.1 contrast ratio (>= 1.0) between two relative luminances."""
    lighter = max(lum_a, lum_b)
    darker = min(lum_a, lum_b)
    return (lighter + 0.05) / (darker + 0.05)
