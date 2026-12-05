"""Tier 4 — Real-World Multi-Viewport Athlete Workflows & Automated Visual QA (T4-01 through T4-03)."""

from __future__ import annotations

import re

from tests.e2e.harness.browser_helpers import (
    assert_canvas_active,
    capture_download,
    install_print_spy,
    validate_json_backup_file,
    validate_pdf_file,
)
from tests.e2e.harness.locators import (
    LocatorSpec,
    click_control,
    require_visible,
    resolve_visible,
    select_option_or_button,
    set_numeric_input,
    set_slider_value,
)
from tests.e2e.harness.registry import e2e_test
from tests.e2e.harness.runner import TestContext
from tests.e2e.harness.visual_qa import (
    assert_modal_visual_health,
    assert_visual_health,
)
from tests.e2e.suites._shared import (
    AERO_MODE_FRONT,
    AERO_MODE_SIDE,
    AERO_MODE_TWIN,
    AERO_SAVE_BASELINE_BTN,
    AERO_SELECT_HELMET,
    AERO_SET_BASELINE_BTN,
    AERO_SLIDER_TORSO,
    AERO_SLIDER_WIDTH,
    BF_COMPARE_TAB,
    BF_DEMO_PRESET,
    BF_FADER_SLIDER,
    BF_MOBILITY_SYNCED_BADGE,
    BF_SAVE_SESSION_BTN,
    BF_SEND_TO_GYM_BTN,
    BF_SESSION_NAME_INPUT,
    BF_SPLIT_SLIDER,
    BTN_DOWNLOAD_PDF,
    BTN_PRINT_PREVIEW,
    GYM_EXERCISE_SELECT,
    GYM_HUD_CANVAS,
    GYM_MODE_MIRROR,
    GYM_MODE_MOBILITY,
    GYM_MODE_STRENGTH,
    GYM_MODE_VIDEO,
    GYM_PAUSE_RESUME,
    GYM_RESET_SET,
    GYM_TOGGLE_GHOST,
    GYM_TOGGLE_PLUMB,
    MIRROR_GAUGES,
    MOBILITY_CAPTURE_BTN,
    PDF_PREVIEW_MODAL,
    PROFILE_CRANK,
    PROFILE_EXPORT_JSON,
    PROFILE_HEIGHT,
    PROFILE_NAME,
    PROFILE_WEIGHT,
    TAB_AERO,
    TAB_BIKEFIT,
    TAB_GYM,
    TAB_PROFILE,
    VIDEO_SCRUBBER,
    ensure_demo_mode,
    navigate_tab,
    open_aero_submode,
    open_gym_submode,
    try_click_if_visible,
    wait_for_bikefit_analysis,
)


@e2e_test(
    test_id="T4-01",
    tier=4,
    title="Mobile Portrait (390x844) complete 4-tab athlete workflow + Visual/Layout QA (V1-V8)",
    viewports=("mobile_portrait",),
    feature_ids=(
        "CORE-04",
        "S1-HUD-01",
        "S1-MOB-01",
        "S1-MIR-01",
        "BF-02",
        "BF-11",
        "BF-15",
        "AE-04",
        "AE-07",
        "INT-01",
    ),
)
def test_t4_01_mobile_portrait_athlete_workflow(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # 1. Profile Tab: configure athlete biometrics
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_NAME, "Mobile Athlete", timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_HEIGHT, 179, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_WEIGHT, 71, timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, PROFILE_CRANK, r"170", timeout_ms=2_000)
    except AssertionError:
        set_numeric_input(page, PROFILE_CRANK, 170, timeout_ms=ctx.timeout_ms)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_profile",
        screenshots_dir=ctx.screenshots_dir,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 2. Gym Tab (Strength HUD + Mobility drill)
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|hip\s*hinge", timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_GHOST, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_GHOST, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_PLUMB, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_PLUMB, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_gym_hud",
        screenshots_dir=ctx.screenshots_dir,
        require_canvas=True,
        require_chart=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    open_gym_submode(page, GYM_MODE_MOBILITY, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"hip\s*flexion", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    click_control(page, MOBILITY_CAPTURE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_mobility",
        screenshots_dir=ctx.screenshots_dir,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 3. Bike Fit Tab: verify Synced badge, run Saddle Too Low, save & Send Angles to Gym Mode
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    require_visible(page, BF_MOBILITY_SYNCED_BADGE, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_DEMO_PRESET, r"saddle\s*too\s*low", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_bikefit",
        screenshots_dir=ctx.screenshots_dir,
        require_canvas=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SEND_TO_GYM_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)

    # 4. Gym Bike-Angle Mirror
    if resolve_visible(page, MIRROR_GAUGES, timeout_ms=2_000) is None:
        navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
        open_gym_submode(page, GYM_MODE_MIRROR, timeout_ms=ctx.timeout_ms)
    require_visible(page, MIRROR_GAUGES, timeout_ms=ctx.timeout_ms)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_mirror",
        screenshots_dir=ctx.screenshots_dir,
        require_canvas=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 5. Aero Tab: Front Silhouette -> Side -> Digital-Twin sliders + Save Baseline
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_FRONT, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    open_aero_submode(page, AERO_MODE_SIDE, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TORSO, 18, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 28, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, AERO_SELECT_HELMET, r"tt\s*tail|aero", timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SAVE_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    vqa = assert_visual_health(
        page,
        "t4_01_mobile_aero_twin",
        screenshots_dir=ctx.screenshots_dir,
        require_twin=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 6. Profile reload persistence & JSON export
    page.reload(wait_until="domcontentloaded")
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Mobile Athlete"
    backup = capture_download(
        page,
        lambda: click_control(page, PROFILE_EXPORT_JSON, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".json",
        timeout_ms=15_000,
    )
    validate_json_backup_file(backup, expected_schema_version=1)


@e2e_test(
    test_id="T4-02",
    tier=4,
    title="Desktop (1280x800) bike fitter lab, compare, digital twin & PDF modal workflow + Visual QA",
    viewports=("desktop",),
    feature_ids=("S1-VID-02", "S1-PDF-01", "BF-14", "AE-07", "AE-11", "CORE-04"),
)
def test_t4_02_desktop_fitter_lab_workflow(ctx: TestContext) -> None:
    page = ctx.page
    install_print_spy(page)
    ctx.goto_app()

    # 1. Gym Scrubber + PDF Report Preview Modal + PDF Download
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_VIDEO, timeout_ms=ctx.timeout_ms)
    try_click_if_visible(
        page,
        LocatorSpec(name="Load Demo Clip", roles=(("button", r"load\s*demo|demo\s*clip|analyze\s*demo"),)),
        timeout_ms=2_500,
    )
    scrubber = require_visible(page, VIDEO_SCRUBBER, timeout_ms=ctx.timeout_ms)
    bounds = scrubber.evaluate("el => ({ min: Number(el.min || 0), max: Number(el.max || 100) })")
    set_slider_value(page, VIDEO_SCRUBBER, (bounds["min"] + bounds["max"]) / 2.0, timeout_ms=ctx.timeout_ms)

    click_control(page, BTN_PRINT_PREVIEW, timeout_ms=ctx.timeout_ms)
    dlg = require_visible(page, PDF_PREVIEW_MODAL, timeout_ms=ctx.timeout_ms)
    dlg_txt = dlg.inner_text()
    assert re.search(r"what\s*you\s*do\s*well", dlg_txt, re.I), "Missing 'What You Do Well' in preview modal."
    assert re.search(r"what\s*to\s*improve", dlg_txt, re.I), "Missing 'What to Improve' in preview modal."
    mvqa = assert_modal_visual_health(
        page,
        "t4_02_desktop_pdf_modal",
        screenshots_dir=ctx.screenshots_dir,
        repo_root=ctx.repo_root,
    )
    if mvqa["screenshot_path"]:
        ctx.captured_screenshots.append(mvqa["screenshot_path"])
    click_control(
        dlg,
        LocatorSpec(name="Close Print Preview", roles=(("button", r"close|dismiss|done|×|✕"),)),
        timeout_ms=ctx.timeout_ms,
    )

    pdf_path = capture_download(
        page,
        lambda: click_control(page, BTN_DOWNLOAD_PDF, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".pdf",
        timeout_ms=15_000,
    )
    validate_pdf_file(pdf_path, min_bytes=2_000, min_pages=2)

    # 2. Bike Fit Before/After Compare (Fader 50% + Split Wipe 50%)
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_DEMO_PRESET, r"saddle\s*too\s*low", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "Desktop Before", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)

    select_option_or_button(page, BF_DEMO_PRESET, r"road\s*balanced|balanced", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "Desktop After", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)

    click_control(page, BF_COMPARE_TAB, timeout_ms=ctx.timeout_ms)
    try_click_if_visible(
        page,
        LocatorSpec(name="Opacity Fader Mode", roles=(("button", r"fader|opacity"), ("tab", r"fader|opacity"))),
    )
    set_slider_value(page, BF_FADER_SLIDER, 50, timeout_ms=ctx.timeout_ms)
    try_click_if_visible(
        page,
        LocatorSpec(name="Split Wipe Mode", roles=(("button", r"split|wipe"), ("tab", r"split|wipe"))),
    )
    set_slider_value(page, BF_SPLIT_SLIDER, 50, timeout_ms=ctx.timeout_ms)

    vqa = assert_visual_health(
        page,
        "t4_02_desktop_compare",
        screenshots_dir=ctx.screenshots_dir,
        require_canvas=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 3. Aero Digital-Twin Side-by-Side
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SET_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TORSO, 16, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 26, timeout_ms=ctx.timeout_ms)
    vqa = assert_visual_health(
        page,
        "t4_02_desktop_aero_twin",
        screenshots_dir=ctx.screenshots_dir,
        require_twin=True,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])

    # 4. Profile Dashboard
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    vqa = assert_visual_health(
        page,
        "t4_02_desktop_profile",
        screenshots_dir=ctx.screenshots_dir,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])


@e2e_test(
    test_id="T4-03",
    tier=4,
    title="Mobile Landscape Gym Stand (844x390) tripod HUD ergonomics, >= 16px telemetry & hit-test",
    viewports=("mobile_landscape",),
    feature_ids=("S1-HUD-01", "S1-HUD-02", "CORE-02"),
)
def test_t4_03_mobile_landscape_gym_stand_ergonomics(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|hip\s*hinge", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)

    # HUD canvas visible with landscape stand proportions (>= 240x180)
    canvas = require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(canvas, min_width=240, min_height=180, label="landscape-gym-stand-canvas")

    # Primary telemetry digits legible from 2-3 m (>= 16px computed fontSize)
    max_telemetry_font_px = float(
        page.evaluate(
            """() => {
                let best = 0;
                const root = document.querySelector('main') || document.body;
                for (const el of root.querySelectorAll('*')) {
                    if (el.children.length > 0) continue;
                    const txt = (el.innerText || '').trim();
                    if (!txt || !/\\d+(?:\\.\\d+)?(?:\\s*°|\\s*m\\/s|\\s*W|\\s*%|\\s*\\/\\s*100)/.test(txt)) {
                        continue;
                    }
                    const r = el.getBoundingClientRect();
                    if (r.width <= 0 || r.height <= 0) continue;
                    const fs = parseFloat(window.getComputedStyle(el).fontSize || '0');
                    if (fs > best) best = fs;
                }
                return best;
            }"""
        )
    )
    assert max_telemetry_font_px >= 16.0, (
        f"Expected legible primary telemetry fontSize >= 16px on landscape gym stand, "
        f"got max {max_telemetry_font_px:.1f}px."
    )

    # Verify BOTH HUD action controls (Pause/Reset) are visible and unoccluded (V-05)
    hit_tested = 0
    for ctrl_spec in (GYM_PAUSE_RESUME, GYM_RESET_SET):
        ctrl = require_visible(page, ctrl_spec, timeout_ms=ctx.timeout_ms)
        ctrl.scroll_into_view_if_needed(timeout=ctx.timeout_ms)
        hit_ok = ctrl.evaluate(
            """el => {
                const r = el.getBoundingClientRect();
                const vw = Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth);
                const vh = Math.min(window.innerHeight, document.documentElement.clientHeight || window.innerHeight);
                if (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) {
                    return false;
                }
                const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
                const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
                const hit = document.elementFromPoint(cx, cy);
                return Boolean(hit && (hit === el || el.contains(hit)));
            }"""
        )
        assert hit_ok, f"Landscape Gym Stand control '{ctrl_spec.name}' failed elementFromPoint hit-test."
        hit_tested += 1
    assert hit_tested == 2, f"Expected both Pause/Resume and Reset controls hit-tested, got {hit_tested}."

    # Run automated Visual QA V1-V8 and save landscape screenshot safely outside repo
    vqa = assert_visual_health(
        page,
        "t4_03_landscape_gym_stand",
        screenshots_dir=ctx.screenshots_dir,
        require_canvas=True,
        require_nav=True,
        check_cta_occlusion=False,
        repo_root=ctx.repo_root,
    )
    if vqa["screenshot_path"]:
        ctx.captured_screenshots.append(vqa["screenshot_path"])
