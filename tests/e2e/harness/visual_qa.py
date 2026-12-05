"""Automated visual & layout QA assertions (V1-V8) and repo-safe screenshot capture."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from playwright.sync_api import Page

from tests.e2e.harness.browser_helpers import (
    assert_canvas_active,
    assert_svg_non_empty,
    contrast_ratio,
    extract_color_luminance,
)
from tests.e2e.harness.config import validate_screenshots_dir
from tests.e2e.harness.invariants import NAN_TEXT_RE


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", name.strip())
    return cleaned.strip("._") or "screenshot"


def capture_screenshot(
    page: Page,
    screenshots_dir: Path,
    name: str,
    *,
    full_page: bool = False,
    repo_root: Path | None = None,
) -> Path:
    """Capture a PNG screenshot strictly outside the git repository working tree (V8)."""
    safe_dir = validate_screenshots_dir(screenshots_dir, repo_root=repo_root)
    safe_dir.mkdir(parents=True, exist_ok=True)
    filename = _sanitize_filename(name)
    if not filename.lower().endswith(".png"):
        filename += ".png"
    target = safe_dir / filename
    page.screenshot(path=str(target), full_page=full_page)
    return target


def _viewport_fallback(page: Page) -> dict[str, int]:
    """Return Playwright's configured viewport dimensions (or 0x0 if unset)."""
    vp = page.viewport_size or {}
    return {
        "width": int(vp.get("width") or 0),
        "height": int(vp.get("height") or 0),
    }


def _check_v1_overflow(page: Page, tolerance_px: int = 2) -> list[str]:
    report = page.evaluate(
        """({ tol, vp }) => {
            const docEl = document.documentElement;
            const body = document.body;
            const innerW = window.innerWidth || 0;
            const clientW = (docEl && docEl.clientWidth) || 0;
            const domW = clientW > 0 ? Math.min(innerW || clientW, clientW) : innerW;
            const effectiveW = (vp.width > 0 && domW > 0) ? Math.min(domW, vp.width) : (domW || vp.width);
            const scrollW = docEl ? docEl.scrollWidth : 0;
            const bodyScrollW = body ? body.scrollWidth : 0;
            const overflow = (scrollW > effectiveW + tol) || (bodyScrollW > effectiveW + tol);
            const offenders = [];
            if (overflow) {
                for (const el of document.querySelectorAll('*')) {
                    if (offenders.length >= 5) break;
                    const r = el.getBoundingClientRect();
                    if (r.width > 0 && r.height > 0 && r.right > effectiveW + tol) {
                        offenders.push({
                            tag: el.tagName.toLowerCase(),
                            id: el.id || '',
                            right: Math.round(r.right),
                            width: Math.round(r.width),
                        });
                    }
                }
            }
            return { clientW: effectiveW, scrollW, bodyScrollW, innerW, overflow, offenders };
        }""",
        {"tol": tolerance_px, "vp": _viewport_fallback(page)},
    )
    if not report["overflow"]:
        return []
    return [
        f"V1 Horizontal overflow: scrollWidth={report['scrollW']}px "
        f"(body={report['bodyScrollW']}px) > clientWidth={report['clientW']}px+{tolerance_px}px; "
        f"offenders={report['offenders']}"
    ]


def _check_v2_nav_bounds_and_hittest(page: Page) -> tuple[list[str], dict[str, Any] | None]:
    report = page.evaluate(
        """(vp) => {
            const docEl = document.documentElement;
            const innerW = window.innerWidth || 0;
            const innerH = window.innerHeight || 0;
            const clientW = (docEl && docEl.clientWidth) || 0;
            const clientH = (docEl && docEl.clientHeight) || 0;
            const domW = clientW > 0 ? Math.min(innerW || clientW, clientW) : innerW;
            const domH = clientH > 0 ? Math.min(innerH || clientH, clientH) : innerH;
            const vw = (vp.width > 0 && domW > 0) ? Math.min(domW, vp.width) : (domW || vp.width);
            const vh = (vp.height > 0 && domH > 0) ? Math.min(domH, vp.height) : (domH || vp.height);

            const isVisible = (el) => {
                if (!el) return false;
                const r = el.getBoundingClientRect();
                const s = window.getComputedStyle(el);
                return (
                    r.width >= 2 &&
                    r.height >= 2 &&
                    s.display !== 'none' &&
                    s.visibility !== 'hidden' &&
                    s.opacity !== '0'
                );
            };

            // Strict priority:
            // 1) Visible [data-testid="bottom-nav"]
            // 2) Visible <nav> (prefer bottom-docked <nav> if multiple visible <nav>s exist)
            // 3) Visible [role="tablist"] ONLY if no visible <nav> exists
            let nav = Array.from(document.querySelectorAll('[data-testid="bottom-nav"]')).find(isVisible) || null;
            if (!nav) {
                const visibleNavs = Array.from(document.querySelectorAll('nav')).filter(isVisible);
                if (visibleNavs.length > 0) {
                    nav = visibleNavs.find(el => el.getBoundingClientRect().top > vh * 0.6) || visibleNavs[0];
                }
            }
            if (!nav) {
                nav = Array.from(document.querySelectorAll('[role="tablist"]')).find(isVisible) || null;
            }
            if (!nav) {
                return { found: false, vw, vh };
            }

            const nr = nav.getBoundingClientRect();
            const items = Array.from(
                nav.querySelectorAll('[role="tab"], button, a')
            ).filter(el => {
                const r = el.getBoundingClientRect();
                const s = window.getComputedStyle(el);
                return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
            });
            const itemChecks = items.map(el => {
                const r = el.getBoundingClientRect();
                const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
                const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
                const hit = document.elementFromPoint(cx, cy);
                const hitSelf = Boolean(hit && (hit === el || el.contains(hit)));
                return {
                    label: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
                    width: Math.round(r.width),
                    height: Math.round(r.height),
                    inBounds: r.left >= -2 && r.right <= vw + 2 && r.top >= -2 && r.bottom <= vh + 2,
                    hitSelf,
                    hitTag: hit ? hit.tagName.toLowerCase() : null,
                };
            });
            return {
                found: true,
                vw,
                vh,
                navBox: { x: nr.left, y: nr.top, width: nr.width, height: nr.height },
                itemChecks,
            };
        }""",
        _viewport_fallback(page),
    )
    if not report["found"]:
        return (["V2 Nav bar missing: no visible <nav> or [role='tablist'] found."], None)

    issues: list[str] = []
    vw = report["vw"]
    vh = report["vh"]
    nb = report["navBox"]
    if nb["x"] < -2 or nb["x"] + nb["width"] > vw + 2 or nb["y"] < -2 or nb["y"] + nb["height"] > vh + 2:
        issues.append(
            f"V2 Nav bar out of viewport bounds: box={nb}, viewport={vw}x{vh}"
        )
    if not report["itemChecks"]:
        issues.append("V2 Nav bar contains no visible tab/button items.")
    for item in report["itemChecks"]:
        if item["height"] < 32:
            issues.append(
                f"V2 Nav item '{item['label']}' height {item['height']}px < 32px minimum tap target."
            )
        if not item["inBounds"]:
            issues.append(f"V2 Nav item '{item['label']}' clipped outside viewport.")
        if not item["hitSelf"]:
            issues.append(
                f"V2 Nav item '{item['label']}' occluded by <{item['hitTag']}> at center."
            )
    return (issues, nb)


def _check_v3_bottom_nav_cta_occlusion(
    page: Page,
    nav_box: dict[str, Any] | None,
) -> list[str]:
    if not nav_box:
        return []

    occluded: list[dict[str, Any]] = page.evaluate(
        """({ navY, vp }) => {
            const docEl = document.documentElement;
            const innerW = window.innerWidth || 0;
            const innerH = window.innerHeight || 0;
            const clientW = (docEl && docEl.clientWidth) || 0;
            const clientH = (docEl && docEl.clientHeight) || 0;
            const domW = clientW > 0 ? Math.min(innerW || clientW, clientW) : innerW;
            const domH = clientH > 0 ? Math.min(innerH || clientH, clientH) : innerH;
            const vw = (vp.width > 0 && domW > 0) ? Math.min(domW, vp.width) : (domW || vp.width);
            const vh = (vp.height > 0 && domH > 0) ? Math.min(domH, vp.height) : (domH || vp.height);

            // Only applies when navigation is docked along the bottom of the viewport
            if (navY <= vh * 0.6) {
                return [];
            }

            const navs = Array.from(
                document.querySelectorAll('[data-testid="bottom-nav"], nav')
            );
            if (navs.length === 0) {
                for (const tl of document.querySelectorAll('[role="tablist"]')) {
                    if (tl.getBoundingClientRect().top > vh * 0.6) {
                        navs.push(tl);
                    }
                }
            }
            const isInsideNav = el => navs.some(n => n.contains(el));
            const root = document.querySelector('main') || document.body;
            const buttons = Array.from(root.querySelectorAll('button')).filter(btn => {
                if (isInsideNav(btn) || btn.disabled) return false;
                const style = window.getComputedStyle(btn);
                if (style.display === 'none' || style.visibility === 'hidden') return false;
                const r = btn.getBoundingClientRect();
                return r.width >= 60 && r.height >= 28;
            });

            const origX = window.scrollX;
            const origY = window.scrollY;
            const failures = [];
            try {
                for (const btn of buttons) {
                    btn.scrollIntoView({ block: 'center', inline: 'nearest' });
                    const r = btn.getBoundingClientRect();
                    if (r.bottom <= navY + 2) continue;
                    const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
                    const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
                    const hit = document.elementFromPoint(cx, cy);
                    const hitBtn = Boolean(hit && (hit === btn || btn.contains(hit)));
                    if (!hitBtn) {
                        failures.push({
                            label: (btn.innerText || btn.getAttribute('aria-label') || '').trim().slice(0, 50),
                            btnBottom: Math.round(r.bottom),
                            navTop: Math.round(navY),
                            hitTag: hit ? hit.tagName.toLowerCase() : null,
                        });
                    }
                }
            } finally {
                window.scrollTo(origX, origY);
            }
            return failures;
        }""",
        {"navY": nav_box["y"], "vp": _viewport_fallback(page)},
    )

    return [
        f"V3 Bottom-nav occludes CTA '{f['label']}' "
        f"(btnBottom={f['btnBottom']}px > navTop={f['navTop']}px, hit=<{f['hitTag']}>)."
        for f in occluded
    ]


def _check_v4_dialogs(
    page: Page,
    *,
    require_dialog: bool,
) -> tuple[list[str], dict[str, Any] | None]:
    report = page.evaluate(
        """({ vp, inspectContent }) => {
            const docEl = document.documentElement;
            const innerW = window.innerWidth || 0;
            const innerH = window.innerHeight || 0;
            const clientW = (docEl && docEl.clientWidth) || 0;
            const clientH = (docEl && docEl.clientHeight) || 0;
            const domW = clientW > 0 ? Math.min(innerW || clientW, clientW) : innerW;
            const domH = clientH > 0 ? Math.min(innerH || clientH, clientH) : innerH;
            const vw = (vp.width > 0 && domW > 0) ? Math.min(domW, vp.width) : (domW || vp.width);
            const vh = (vp.height > 0 && domH > 0) ? Math.min(domH, vp.height) : (domH || vp.height);

            const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(el => {
                const r = el.getBoundingClientRect();
                const s = window.getComputedStyle(el);
                return (
                    r.width > 0 &&
                    r.height > 0 &&
                    s.display !== 'none' &&
                    s.visibility !== 'hidden' &&
                    s.opacity !== '0'
                );
            });
            if (dialogs.length === 0) {
                return { found: false, vw, vh, dialogBoxes: [] };
            }

            const dialogBoxes = dialogs.map(d => {
                const r = d.getBoundingClientRect();
                return {
                    label: (d.getAttribute('aria-label') || '').trim().slice(0, 60),
                    box: { x: r.left, y: r.top, width: r.width, height: r.height },
                };
            });

            const dlg = dialogs[dialogs.length - 1];
            const dr = dlg.getBoundingClientRect();
            const buttons = Array.from(dlg.querySelectorAll('button')).filter(b => {
                const r = b.getBoundingClientRect();
                const s = window.getComputedStyle(b);
                return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
            });
            const closeRe = /close|dismiss|done|cancel|×|✕|x/i;
            const closeBtn = buttons.find(b =>
                closeRe.test((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || ''))
            ) || buttons[0] || null;

            const inspectBtn = (btn) => {
                if (!btn) return null;
                const r = btn.getBoundingClientRect();
                const inBounds = r.left >= -1 && r.top >= -1 && r.right <= vw + 2 && r.bottom <= vh + 2;
                const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
                const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
                const hit = document.elementFromPoint(cx, cy);
                const hitSelf = Boolean(hit && (hit === btn || btn.contains(hit)));
                return {
                    label: (btn.innerText || btn.getAttribute('aria-label') || '').trim().slice(0, 40),
                    inBounds,
                    hitSelf,
                    box: { x: r.left, y: r.top, width: r.width, height: r.height },
                };
            };

            const svgNanIssues = [];
            if (inspectContent) {
                const geomAttrs = [
                    'd', 'points', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry',
                    'width', 'height', 'x1', 'y1', 'x2', 'y2', 'transform'
                ];
                const nanAttrRe = /(?:NaN|Infinity)/;
                const svgs = Array.from(dlg.querySelectorAll('svg'));
                for (let i = 0; i < svgs.length && svgNanIssues.length < 10; i++) {
                    const svg = svgs[i];
                    const st = window.getComputedStyle(svg);
                    const sr = svg.getBoundingClientRect();
                    if (sr.width <= 0 || sr.height <= 0 || st.display === 'none' || st.visibility === 'hidden') {
                        continue;
                    }
                    const vb = svg.getAttribute('viewBox');
                    if (vb && nanAttrRe.test(vb)) {
                        svgNanIssues.push({ svgIndex: i, tag: 'svg', attr: 'viewBox', val: vb.slice(0, 80) });
                        continue;
                    }
                    const prims = svg.querySelectorAll(
                        'path, polyline, polygon, rect, circle, ellipse, line, g'
                    );
                    for (const p of prims) {
                        if (svgNanIssues.length >= 10) break;
                        for (const a of geomAttrs) {
                            const v = p.getAttribute(a);
                            if (v && nanAttrRe.test(v)) {
                                svgNanIssues.push({
                                    svgIndex: i,
                                    tag: p.tagName.toLowerCase(),
                                    attr: a,
                                    val: v.slice(0, 80),
                                });
                                break;
                            }
                        }
                    }
                }
            }

            return {
                found: true,
                vw,
                vh,
                dialogBox: { x: dr.left, y: dr.top, width: dr.width, height: dr.height },
                dialogBoxes,
                closeBtn: inspectBtn(closeBtn),
                dialogText: inspectContent ? (dlg.innerText || '') : '',
                svgNanIssues,
            };
        }""",
        {"vp": _viewport_fallback(page), "inspectContent": require_dialog},
    )

    if not report["found"]:
        if require_dialog:
            return (["V4 Modal check failed: no visible [role='dialog'] found."], None)
        return ([], None)

    issues: list[str] = []
    vw = report["vw"]
    vh = report["vh"]
    for entry in report.get("dialogBoxes") or []:
        db = entry["box"]
        if (
            db["x"] < -2
            or db["y"] < -2
            or db["x"] + db["width"] > vw + 2
            or db["y"] + db["height"] > vh + 2
        ):
            issues.append(
                f"V4 Modal clipped outside viewport: box={db}, viewport={vw}x{vh}"
            )

    cb = report.get("closeBtn")
    if not cb:
        if require_dialog:
            issues.append("V4 Modal has no visible Close/action button.")
    else:
        if not cb["inBounds"]:
            issues.append(
                f"V4 Modal Close button '{cb['label']}' clipped outside viewport: {cb['box']}"
            )
        if not cb["hitSelf"]:
            issues.append(
                f"V4 Modal Close button '{cb['label']}' occluded by another element."
            )

    if require_dialog:
        m = NAN_TEXT_RE.search(str(report.get("dialogText") or ""))
        if m:
            issues.append(f"V7 Modal text contains '{m.group(0)}'.")
        for bad in report.get("svgNanIssues") or []:
            issues.append(
                f"V7 Modal SVG contains NaN/Infinity: svg[{bad['svgIndex']}] "
                f"<{bad['tag']} {bad['attr']}='{bad['val']}'>."
            )

    return (issues, report.get("dialogBox"))


def _check_v5_canvas(page: Page) -> list[str]:
    canvases = page.locator("canvas:visible")
    count = canvases.count()
    if count == 0:
        return ["V5 Required <canvas> missing: no visible <canvas> element found."]
    last_err = ""
    for idx in range(count):
        try:
            assert_canvas_active(
                canvases.nth(idx),
                min_width=200,
                min_height=140,
                min_distinct_colors=3,
                label=f"canvas[{idx}]",
            )
            return []
        except AssertionError as exc:
            last_err = str(exc)
    return [f"V5 Canvas check failed across {count} visible canvas(es): {last_err}"]


def _check_v6_svg_or_chart(page: Page, *, require_chart: bool, require_twin: bool) -> list[str]:
    svgs = page.locator("svg:visible")
    svg_count = svgs.count()
    good_svgs = 0
    nan_errors: list[str] = []
    size_errors: list[str] = []
    for idx in range(svg_count):
        svg = svgs.nth(idx)
        box = svg.bounding_box()
        if not box or box["width"] < 120 or box["height"] < 100:
            continue
        try:
            assert_svg_non_empty(
                svg,
                min_width=120,
                min_height=100,
                min_primitives=3,
                label=f"svg[{idx}]",
            )
            good_svgs += 1
        except AssertionError as exc:
            msg = str(exc)
            if "NaN" in msg or "Infinity" in msg:
                nan_errors.append(msg)
            else:
                size_errors.append(msg)

    if nan_errors:
        return [f"V6 SVG NaN/Infinity geometry error: {err}" for err in nan_errors]
    if good_svgs >= 1:
        return []

    # Fallback: charts may render via <canvas> instead of <svg>
    if require_chart and not require_twin:
        canvas_issues = _check_v5_canvas(page)
        if not canvas_issues:
            return []

    kind = "digital-twin" if require_twin else "chart"
    detail = f" Details: {size_errors[0]}" if size_errors else ""
    return [
        f"V6 Required visible {kind} <svg> (>= 120x100 with >= 3 primitives) not found.{detail}"
    ]


def _check_v7_legibility_and_nan(page: Page) -> list[str]:
    info = page.evaluate(
        """() => {
            const text = document.body ? (document.body.innerText || '') : '';
            const bodyStyle = window.getComputedStyle(document.body);
            const htmlStyle = window.getComputedStyle(document.documentElement);
            let bg = bodyStyle.backgroundColor;
            if (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') {
                bg = htmlStyle.backgroundColor;
            }
            const fg = bodyStyle.color;

            const svgNanIssues = [];
            const geomAttrs = [
                'd', 'points', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry',
                'width', 'height', 'x1', 'y1', 'x2', 'y2', 'transform'
            ];
            const nanAttrRe = /(?:NaN|Infinity)/;
            const svgs = Array.from(document.querySelectorAll('svg'));
            for (let i = 0; i < svgs.length && svgNanIssues.length < 10; i++) {
                const svg = svgs[i];
                const st = window.getComputedStyle(svg);
                const sr = svg.getBoundingClientRect();
                if (sr.width <= 0 || sr.height <= 0 || st.display === 'none' || st.visibility === 'hidden') {
                    continue;
                }
                const vb = svg.getAttribute('viewBox');
                if (vb && nanAttrRe.test(vb)) {
                    svgNanIssues.push({ svgIndex: i, tag: 'svg', attr: 'viewBox', val: vb.slice(0, 80) });
                    continue;
                }
                const prims = svg.querySelectorAll(
                    'path, polyline, polygon, rect, circle, ellipse, line, g'
                );
                for (const p of prims) {
                    if (svgNanIssues.length >= 10) break;
                    for (const a of geomAttrs) {
                        const v = p.getAttribute(a);
                        if (v && nanAttrRe.test(v)) {
                            svgNanIssues.push({
                                svgIndex: i,
                                tag: p.tagName.toLowerCase(),
                                attr: a,
                                val: v.slice(0, 80),
                            });
                            break;
                        }
                    }
                }
            }
            return { text, bg, fg, svgNanIssues };
        }"""
    )
    issues: list[str] = []
    text = str(info.get("text") or "")
    match = NAN_TEXT_RE.search(text)
    if match:
        start = max(0, match.start() - 35)
        end = min(len(text), match.end() + 35)
        snippet = text[start:end].replace("\n", " ")
        issues.append(f"V7 Visible text leaked '{match.group(0)}' near '{snippet}'.")

    for bad in info.get("svgNanIssues") or []:
        issues.append(
            f"V7 SVG NaN/Infinity geometry error: visible svg[{bad['svgIndex']}] "
            f"<{bad['tag']} {bad['attr']}='{bad['val']}'> contains NaN/Infinity."
        )

    bg = str(info.get("bg") or "")
    fg = str(info.get("fg") or "")
    if bg and fg and bg == fg:
        issues.append(f"V7 Invisible text: foreground color equals background color ({fg}).")
    elif bg and fg:
        try:
            bg_lum = extract_color_luminance(bg)
            fg_lum = extract_color_luminance(fg)
            ratio = contrast_ratio(bg_lum, fg_lum)
            if ratio < 4.5:
                issues.append(
                    f"V7 Low contrast ratio {ratio:.2f}:1 (< 4.5:1) for fg='{fg}' on bg='{bg}'."
                )
        except ValueError:
            pass
    return issues


def assert_visual_health(
    page: Page,
    label: str,
    *,
    screenshots_dir: Path | None = None,
    require_canvas: bool = False,
    require_chart: bool = False,
    require_twin: bool = False,
    require_nav: bool = True,
    check_cta_occlusion: bool = True,
    repo_root: Path | None = None,
) -> dict[str, Any]:
    """Run automated Visual/Layout QA checks V1-V8 and optionally capture a safe screenshot."""
    failures: list[str] = []
    failures.extend(_check_v1_overflow(page))

    nav_box: dict[str, Any] | None = None
    if require_nav:
        v2_issues, nav_box = _check_v2_nav_bounds_and_hittest(page)
        failures.extend(v2_issues)
        if check_cta_occlusion:
            failures.extend(_check_v3_bottom_nav_cta_occlusion(page, nav_box))

    v4_issues, _ = _check_v4_dialogs(page, require_dialog=False)
    failures.extend(v4_issues)

    if require_canvas:
        failures.extend(_check_v5_canvas(page))
    if require_chart or require_twin:
        failures.extend(
            _check_v6_svg_or_chart(
                page, require_chart=require_chart, require_twin=require_twin
            )
        )

    failures.extend(_check_v7_legibility_and_nan(page))

    screenshot_path: Path | None = None
    if screenshots_dir is not None:
        screenshot_path = capture_screenshot(
            page,
            screenshots_dir,
            label,
            full_page=False,
            repo_root=repo_root,
        )

    if failures:
        raise AssertionError(
            f"Visual QA failed for '{label}':\n"
            + "\n".join(f"- {msg}" for msg in failures)
        )

    return {
        "label": label,
        "screenshot_path": str(screenshot_path) if screenshot_path else None,
        "nav_box": nav_box,
    }


def assert_modal_visual_health(
    page: Page,
    label: str,
    *,
    screenshots_dir: Path | None = None,
    repo_root: Path | None = None,
) -> dict[str, Any]:
    """Verify V4 modal containment, visible Close/action hit-testing, V7 text/SVG, and V8 screenshot."""
    failures, dialog_box = _check_v4_dialogs(page, require_dialog=True)

    screenshot_path: Path | None = None
    if screenshots_dir is not None:
        screenshot_path = capture_screenshot(
            page,
            screenshots_dir,
            label,
            full_page=False,
            repo_root=repo_root,
        )

    if failures:
        raise AssertionError(
            f"Modal Visual QA failed for '{label}':\n"
            + "\n".join(f"- {msg}" for msg in failures)
        )

    return {
        "label": label,
        "screenshot_path": str(screenshot_path) if screenshot_path else None,
        "dialog_box": dialog_box,
    }
