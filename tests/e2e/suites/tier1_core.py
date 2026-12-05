"""Tier 1 — Core Feature Coverage (T1-01 through T1-10)."""

from __future__ import annotations

import re
from urllib.parse import urljoin

from tests.e2e.harness.browser_helpers import (
    assert_canvas_active,
    assert_canvas_animating,
    capture_download,
    contrast_ratio,
    extract_color_luminance,
    read_store,
    svg_geometry_fingerprint,
    validate_json_backup_file,
    validate_pdf_file,
)
from tests.e2e.harness.invariants import (
    assert_no_nan_or_infinity,
    assert_pwa_manifest_valid,
)
from tests.e2e.harness.locators import (
    LocatorSpec,
    click_control,
    read_all_numbers,
    require_visible,
    resolve_visible,
    select_option_or_button,
    set_numeric_input,
    set_slider_value,
)
from tests.e2e.harness.registry import e2e_test
from tests.e2e.harness.runner import TestContext
from tests.e2e.suites._shared import (
    AERO_CALIBRATION_MODE,
    AERO_CDA_VALUE,
    AERO_DELTA_CDA,
    AERO_FRONT_AREA,
    AERO_FRONT_CANVAS,
    AERO_MODE_FRONT,
    AERO_MODE_SIDE,
    AERO_MODE_TWIN,
    AERO_SELECT_HELMET,
    AERO_SELECT_KIT,
    AERO_SET_BASELINE_BTN,
    AERO_SLIDER_FOREARM,
    AERO_SLIDER_REACH,
    AERO_SLIDER_TORSO,
    AERO_SLIDER_TUCK,
    AERO_SLIDER_WIDTH,
    AERO_TWIN_FRONT,
    AERO_TWIN_SIDE,
    AERO_WATTS_SAVED,
    BF_BIKE_TYPE,
    BF_COMPARE_A,
    BF_COMPARE_B,
    BF_COMPARE_TAB,
    BF_CRANK_LENGTH,
    BF_DEMO_PRESET,
    BF_FADER_SLIDER,
    BF_FIT_GOAL,
    BF_SAVE_SESSION_BTN,
    BF_SEND_TO_GYM_BTN,
    BF_SESSION_NAME_INPUT,
    BTN_DOWNLOAD_PDF,
    BTN_PRINT_PREVIEW,
    DISPLACEMENT_CHART,
    GYM_EXERCISE_SELECT,
    GYM_HUD_CANVAS,
    GYM_MODE_MIRROR,
    GYM_MODE_MOBILITY,
    GYM_MODE_STRENGTH,
    GYM_MODE_VIDEO,
    GYM_PAUSE_RESUME,
    GYM_RESET_SET,
    GYM_TOGGLE_GHOST,
    GYM_TOGGLE_MIRROR,
    GYM_TOGGLE_PLUMB,
    INPUT_HEIGHT_CM,
    INPUT_LOAD_KG,
    INPUT_WEIGHT_KG,
    MIRROR_GAUGES,
    MIRROR_PROFILE_SELECT,
    MOBILITY_CAPTURE_BTN,
    PDF_PREVIEW_MODAL,
    PROFILE_CRANK,
    PROFILE_EXPORT_JSON,
    PROFILE_HEIGHT,
    PROFILE_IMPORT_JSON_INPUT,
    PROFILE_INSEAM,
    PROFILE_NAME,
    PROFILE_SHOULDER,
    PROFILE_WEIGHT,
    REP_BREAKDOWN_TABLE,
    TAB_AERO,
    TAB_BIKEFIT,
    TAB_GYM,
    TAB_PROFILE,
    VIDEO_SCRUBBER,
    assert_chart_rendered,
    assert_text_contains,
    body_text,
    check_element_dom_order_y,
    ensure_demo_mode,
    extract_bdc_knee_extension_window,
    extract_regex_float,
    locate_file_input,
    navigate_tab,
    open_aero_submode,
    open_gym_submode,
    read_aero_time_saved_seconds,
    read_playhead_seconds,
    read_testid_or_regex_float,
    resolve_svg_locator,
    try_click_if_visible,
    wait_for_bikefit_analysis,
    wait_for_rep_recorded,
)


@e2e_test(
    test_id="T1-01",
    tier=1,
    title="App shell, dark sports-lab contrast, PWA manifest, PNG icons, relative ./ assets & SW",
    viewports=("mobile_portrait",),
    feature_ids=("CORE-01", "CORE-02"),
    allow_service_workers=True,
    check_pwa_manifest=True,
)
def test_t1_01_app_shell_and_pwa(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # Title check
    title = page.title()
    assert "velokinetics" in title.lower(), f"Expected 'VeloKinetics' in <title>, got '{title}'."

    # Dark sports-lab contrast check
    colors = page.evaluate(
        """() => {
            const b = window.getComputedStyle(document.body);
            const h = window.getComputedStyle(document.documentElement);
            const bg = (b.backgroundColor && b.backgroundColor !== 'rgba(0, 0, 0, 0)')
                ? b.backgroundColor : h.backgroundColor;
            return { bg, fg: b.color };
        }"""
    )
    bg_lum = extract_color_luminance(colors["bg"])
    fg_lum = extract_color_luminance(colors["fg"])
    ratio = contrast_ratio(bg_lum, fg_lum)
    assert bg_lum < 0.15, f"Expected dark sports-lab background (lum < 0.15), got {bg_lum:.3f} ({colors['bg']})."
    assert fg_lum > 0.60, f"Expected high-contrast primary text (lum > 0.60), got {fg_lum:.3f} ({colors['fg']})."
    assert ratio >= 4.5, f"Expected WCAG contrast ratio >= 4.5:1, got {ratio:.2f}:1."

    # Full PWA manifest + icons + maskable + relative ./ asset audit
    assert_pwa_manifest_valid(page, require_orientation_any=True, require_maskable=True)

    # Required iOS/Android mobile PWA meta tags
    meta = page.evaluate(
        """() => {
            const get = (sel) => {
                const el = document.querySelector(sel);
                return el ? (el.getAttribute('content') || el.getAttribute('href') || '') : null;
            };
            return {
                viewport: get('meta[name="viewport"]'),
                themeColor: get('meta[name="theme-color"]'),
                appleCapable: get('meta[name="apple-mobile-web-app-capable"]'),
                appleStatusBar: get('meta[name="apple-mobile-web-app-status-bar-style"]'),
                appleTitle: get('meta[name="apple-mobile-web-app-title"]'),
                appleIcon: get('link[rel="apple-touch-icon"]'),
                manifest: get('link[rel="manifest"]'),
            };
        }"""
    )
    assert meta["viewport"] and "viewport-fit=cover" in meta["viewport"], f"Missing viewport-fit=cover: {meta['viewport']}"
    assert meta["themeColor"] and meta["themeColor"].startswith("#"), f"Missing hex theme-color: {meta['themeColor']}"
    assert meta["appleCapable"] == "yes", f"Missing apple-mobile-web-app-capable=yes: {meta['appleCapable']}"
    assert meta["appleStatusBar"], "Missing apple-mobile-web-app-status-bar-style meta tag."
    assert meta["appleTitle"] and "velokinetics" in meta["appleTitle"].lower(), f"Invalid apple-mobile-web-app-title: {meta['appleTitle']}"
    assert meta["appleIcon"], "Missing <link rel='apple-touch-icon'>."
    assert meta["manifest"] and "manifest.webmanifest" in meta["manifest"], f"Invalid manifest link: {meta['manifest']}"

    # Service Worker asset availability check (./sw.js)
    sw_resp = page.request.get(urljoin(page.url, "./sw.js"))
    assert sw_resp.status == 200, f"Expected ./sw.js HTTP 200, got {sw_resp.status}."
    assert len(sw_resp.body()) > 100, "Expected non-empty ./sw.js service worker script."


@e2e_test(
    test_id="T1-02",
    tier=1,
    title="Top-level 4-tab navigation (Gym, Bike Fit, Aero, Profile)",
    viewports=("desktop", "mobile_portrait"),
    feature_ids=("CORE-04", "INT-01"),
)
def test_t1_02_top_level_navigation(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    for tab_spec, expected_pattern, desc in (
        (TAB_GYM, r"rdl|hinge|squat|mobility|mirror|kinematics|demo", "Gym domain content"),
        (TAB_BIKEFIT, r"saddle|crank|pedal|tdc|bdc|bike\s*type|fit\s*goal", "Bike Fit domain content"),
        (TAB_AERO, r"cda|frontal\s*area|silhouette|watts\s*saved|digital.?twin", "Aero domain content"),
        (TAB_PROFILE, r"height|weight|inseam|crank|export\s*json|import", "Profile domain content"),
        (TAB_GYM, r"rdl|hinge|squat|mobility|mirror|demo", "Gym return navigation"),
    ):
        tab_loc = navigate_tab(page, tab_spec, timeout_ms=ctx.timeout_ms)
        # Verify semantic active ARIA/data attribute, non-variant active class, or distinct computed style vs siblings
        is_active = tab_loc.evaluate(
            """el => {
                if (
                    el.getAttribute('aria-selected') === 'true' ||
                    el.getAttribute('aria-current') === 'page' ||
                    el.getAttribute('aria-pressed') === 'true' ||
                    el.getAttribute('data-active') === 'true' ||
                    el.getAttribute('data-state') === 'active'
                ) {
                    return true;
                }
                const tokens = String(el.className || '').split(/\\s+/).filter(Boolean);
                const plain = tokens.filter(t => !t.includes(':'));
                if (plain.some(t => /^(?:active|is-active|tab-active)$/i.test(t))) {
                    return true;
                }
                const nav = el.closest('[data-testid="bottom-nav"], nav, [role="tablist"]');
                if (nav) {
                    const st = window.getComputedStyle(el);
                    const sig = `${st.color}|${st.backgroundColor}|${st.borderBottomColor}`;
                    const sibs = Array.from(nav.querySelectorAll('button, a, [role="tab"]')).filter(s => s !== el);
                    if (sibs.length > 0 && sibs.some(s => {
                        const ss = window.getComputedStyle(s);
                        return `${ss.color}|${ss.backgroundColor}|${ss.borderBottomColor}` !== sig;
                    })) {
                        return true;
                    }
                }
                return false;
            }"""
        )
        assert is_active, f"Tab '{tab_spec.name}' did not reflect active state after click."
        assert_text_contains(page, expected_pattern, description=desc)
        ctx.check_invariants(check_nan=True)


@e2e_test(
    test_id="T1-03",
    tier=1,
    title="Section 1 Gym HUD Demo playback, active canvas, controls & all 7 exercises",
    viewports=("desktop",),
    feature_ids=(
        "S1-HUD-01",
        "S1-HUD-02",
        "S1-HUD-03",
        "S1-HUD-04",
        "S1-HUD-05",
        "S1-HUD-06",
        "S1-EX-01",
        "S1-EX-02",
        "S1-EX-03",
        "S1-EX-04",
        "S1-EX-05",
        "S1-EX-06",
        "S1-DEMO-01",
    ),
)
def test_t1_03_gym_hud_and_seven_exercises(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)

    # Verify HUD canvas is visible, multi-color, and actively animating
    canvas = require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_animating(page, canvas, interval_ms=400, min_width=200, min_height=150, label="gym-hud")

    # Exercise required HUD controls (Ghost, Plumb, Mirror flip, Pause/Resume, Reset) — zero silent skips
    click_control(page, GYM_TOGGLE_GHOST, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_GHOST, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_PLUMB, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_PLUMB, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_MIRROR, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_TOGGLE_MIRROR, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_PAUSE_RESUME, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    click_control(page, GYM_PAUSE_RESUME, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_RESET_SET, timeout_ms=ctx.timeout_ms)

    # Cycle through all 7 required exercise configurations
    exercises = (
        (r"rdl|romanian|hip\s*hinge", r"hip|knee|torso|shin", "RDL"),
        (r"^(?:back|goblet)?\s*squat|back\s*/\s*goblet\s*squat", r"knee|hip|torso|shin", "Squat"),
        (r"split\s*squat|bulgarian", r"knee|shin|torso|hip", "Split Squat"),
        (r"step.?up", r"knee|hip|drive|lockout", "Step-Up"),
        (r"leg\s*press", r"knee|hip|lockout", "Leg Press"),
        (r"(?:overhead\s*press|ohp).*front|overhead\s*press|ohp", r"elbow|forearm|symmetry|shoulder|bar", "OHP Front"),
    )
    for ex_pat, cue_pat, label in exercises:
        select_option_or_button(page, GYM_EXERCISE_SELECT, ex_pat, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(300)
        assert_canvas_active(canvas, min_width=200, min_height=150, label=f"gym-{label}")
        assert_text_contains(page, cue_pat, description=f"{label} biomechanical telemetry")
        angles = read_all_numbers(body_text(page), r"(\d+(?:\.\d+)?)\s*°")
        assert angles and any(0.0 <= a <= 180.0 for a in angles), (
            f"Expected finite live angle callout in [0, 180]° for {label}, got {angles[:8]}."
        )

    # Verify OHP Side mode (either a separate exercise option or Front/Side view toggle)
    try:
        select_option_or_button(page, GYM_EXERCISE_SELECT, r"(?:overhead\s*press|ohp).*side", timeout_ms=2_500)
    except AssertionError:
        select_option_or_button(page, None, r"^side(?:\s*view)?$", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    assert_canvas_active(canvas, min_width=200, min_height=150, label="gym-OHP-Side")
    assert_text_contains(page, r"elbow|torso|lumbar|shoulder|bar", description="OHP Side cues")

    # Switch back to RDL and wait for >= 1 completed rep with /100 rep score
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|romanian|hip\s*hinge", timeout_ms=ctx.timeout_ms)
    wait_for_rep_recorded(page, min_reps=1, timeout_ms=18_000)
    score = extract_regex_float(body_text(page), r"\b(\d{1,3})\s*/\s*100\b", label="rep score /100")
    assert 0.0 <= score <= 100.0, f"Rep score out of [0, 100]: {score}"
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-04",
    tier=1,
    title="Section 1 Mobility Assessment — all 4 cycling drills, ROM gauge & composite score",
    viewports=("desktop",),
    feature_ids=("S1-MOB-01", "S1-MOB-02"),
)
def test_t1_04_mobility_assessment(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_MOBILITY, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)

    drills = (
        ("Hamstring / Toe-Touch", r"hamstring|toe.?touch"),
        ("Hip Flexion", r"hip\s*flexion"),
        ("Ankle Dorsiflexion", r"ankle|dorsiflexion"),
        ("Thoracic / Shoulder", r"thoracic|shoulder"),
    )
    for label, pattern in drills:
        select_option_or_button(page, GYM_EXERCISE_SELECT, pattern, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(300)
        angles = read_all_numbers(body_text(page), r"(\d+(?:\.\d+)?)\s*°")
        assert angles, f"Expected live ROM angle (°) for drill '{label}'."
        click_control(page, MOBILITY_CAPTURE_BTN, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(250)

    # Verify composite score (0-100) and tier displayed
    txt = body_text(page)
    assert re.search(r"limited|moderate|high", txt, re.I), (
        "Expected mobility tier ('Limited' / 'Moderate' / 'High') in UI."
    )
    store = read_store(page)
    assert store is not None, "Expected localStorage['velokinetics_state_v1'] after Mobility capture."
    mobility = store.get("riderProfile", {}).get("mobility", {})
    overall = mobility.get("overallScore")
    assert isinstance(overall, (int, float)) and 0 < overall <= 100, (
        f"Expected persisted positive composite mobility overallScore in (0, 100], got {overall!r}."
    )
    assert mobility.get("source") == "gym_assessment", (
        f"Expected mobility.source == 'gym_assessment', got {mobility.get('source')!r}."
    )
    assert str(int(round(overall))) in txt, (
        f"Expected composite mobility score '{int(round(overall))}' displayed in UI."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-05",
    tier=1,
    title="Section 1 Bike-Angle Mirror — Road/Gravel/TT-Aero profiles, gauges, Match % & delta",
    viewports=("desktop",),
    feature_ids=("S1-MIR-01", "S1-MIR-02"),
)
def test_t1_05_bike_angle_mirror(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_MIRROR, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)

    # Select Road profile and capture Torso target band
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"road", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    road_text = body_text(page)
    road_torso_match = re.search(
        r"(?:torso|back)[^\n°]{0,45}?(\d+(?:\.\d+)?)\s*[–\-to]+\s*(\d+(?:\.\d+)?)\s*°",
        road_text,
        re.I,
    )
    assert road_torso_match, "Expected Road Torso target angle band (e.g. '40-50°') in Mirror mode."
    road_torso_mid = (float(road_torso_match.group(1)) + float(road_torso_match.group(2))) / 2.0

    # Switch to Gravel
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"gravel", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)

    # Switch to TT / Aero and verify Torso target drops significantly
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"tt|tri|aero", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    tt_text = body_text(page)
    tt_torso_match = re.search(
        r"(?:torso|back)[^\n°]{0,45}?(\d+(?:\.\d+)?)\s*[–\-to]+\s*(\d+(?:\.\d+)?)\s*°",
        tt_text,
        re.I,
    )
    assert tt_torso_match, "Expected TT/Aero Torso target angle band in Mirror mode."
    tt_torso_mid = (float(tt_torso_match.group(1)) + float(tt_torso_match.group(2))) / 2.0
    assert tt_torso_mid < road_torso_mid - 10.0, (
        f"Expected TT Torso target midpoint ({tt_torso_mid:.1f}°) to be lower than Road ({road_torso_mid:.1f}°)."
    )

    # Verify live cycling joint gauges, Bike Match %, and delta / IN ZONE indicator
    require_visible(page, MIRROR_GAUGES, timeout_ms=ctx.timeout_ms)
    for joint_pat, name in (
        (r"torso|back", "Torso/Back gauge"),
        (r"hip", "Hip gauge"),
        (r"knee", "Knee gauge"),
        (r"shin|shoulder|elbow", "Shin/Shoulder/Elbow gauge"),
    ):
        assert_text_contains(page, joint_pat, description=name)

    match_pct = extract_regex_float(tt_text, r"(\d{1,3})\s*%", label="Bike Match %")
    assert 0.0 <= match_pct <= 100.0, f"Bike Match % out of [0, 100]: {match_pct}"
    assert re.search(r"in\s*zone|[Δ∆]\s*[+-]?\d+|[+-]\d+(?:\.\d+)?\s*°", tt_text, re.I), (
        "Expected live delta (°) or IN ZONE badge in Bike-Angle Mirror."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-06",
    tier=1,
    title="Section 1 Load Kinematics — calibration, displacement chart, velocity/power monotonicity & rep table",
    viewports=("desktop",),
    feature_ids=("S1-KIN-01", "S1-KIN-02", "S1-KIN-03"),
)
def test_t1_06_load_kinematics(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|hip\s*hinge", timeout_ms=ctx.timeout_ms)

    # Set calibration with External Load = 40 kg
    set_numeric_input(page, INPUT_HEIGHT_CM, 180, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_WEIGHT_KG, 75, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_LOAD_KG, 40, timeout_ms=ctx.timeout_ms)

    click_control(page, GYM_RESET_SET, timeout_ms=ctx.timeout_ms)
    wait_for_rep_recorded(page, min_reps=2, timeout_ms=22_000)

    # Inspect Displacement Chart & Per-Rep Table
    chart_loc = require_visible(page, DISPLACEMENT_CHART, timeout_ms=ctx.timeout_ms)
    assert_chart_rendered(chart_loc, min_width=140, min_height=80, label="displacement-chart")

    table_loc = require_visible(page, REP_BREAKDOWN_TABLE, timeout_ms=ctx.timeout_ms)
    row_count = table_loc.locator("tbody tr").count()
    assert row_count >= 1, f"Expected >= 1 rows in Per-Rep Breakdown Table, got {row_count}."

    txt_40 = body_text(page)
    vel = extract_regex_float(txt_40, r"(\d+\.\d{1,2})\s*m/s", label="velocity (m/s)")
    assert 0.05 <= vel <= 3.0, f"Velocity out of realistic range [0.05, 3.0] m/s: {vel}"

    power_40_vals = read_all_numbers(txt_40, r"(\d+(?:\.\d+)?)\s*W\b")
    power_40_pos = [p for p in power_40_vals if p > 0]
    assert power_40_pos, "Expected positive estimated power (W) at 40 kg load."
    w_40 = max(power_40_pos)

    vl = extract_regex_float(txt_40, r"(?:velocity\s*loss|vl)[^\n%]{0,25}?(\d+(?:\.\d+)?)\s*%", label="velocity loss %")
    assert 0.0 <= vl <= 100.0, f"Velocity Loss % out of [0, 100]: {vl}"
    assert re.search(r"[↓↑]|ecc|con", txt_40, re.I), "Expected tempo (↓/↑ or Ecc/Con) readout."

    # Increase External Load to 100 kg and verify power monotonicity (W_100 > W_40)
    set_numeric_input(page, INPUT_LOAD_KG, 100, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_RESET_SET, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    wait_for_rep_recorded(page, min_reps=1, timeout_ms=18_000)

    txt_100 = body_text(page)
    power_100_vals = read_all_numbers(txt_100, r"(\d+(?:\.\d+)?)\s*W\b")
    power_100_pos = [p for p in power_100_vals if p > 0]
    assert power_100_pos, "Expected positive estimated power (W) at 100 kg load."
    w_100 = max(power_100_pos)
    assert w_100 > w_40, (
        f"Expected physics monotonicity W_100 > W_40, but got W_100={w_100:.1f} W <= W_40={w_40:.1f} W."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-07",
    tier=1,
    title="Section 1 Recorded Video / Demo Scrubber & PDF Biomechanics Report + Print Preview",
    viewports=("desktop",),
    feature_ids=("S1-VID-01", "S1-VID-02", "S1-PDF-01"),
)
def test_t1_07_video_scrubber_and_pdf(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_VIDEO, timeout_ms=ctx.timeout_ms)

    # Load built-in Demo Clip if an explicit load button is displayed
    try_click_if_visible(
        page,
        LocatorSpec(
            name="Load Demo Clip",
            roles=(("button", r"load\s*demo|demo\s*clip|analyze\s*demo"),),
        ),
        timeout_ms=2_500,
    )

    scrubber = require_visible(page, VIDEO_SCRUBBER, timeout_ms=ctx.timeout_ms)
    bounds = scrubber.evaluate(
        "el => ({ min: Number(el.min || 0), max: Number(el.max || 100) })"
    )
    span = max(1.0, bounds["max"] - bounds["min"])

    def _read_playhead_and_angles() -> tuple[float, list[float]]:
        t_sec = read_playhead_seconds(page, scrubber)
        angles = read_all_numbers(body_text(page), r"(\d+(?:\.\d+)?)\s*°")
        return (t_sec, angles)

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.15 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    t_15, a_15 = _read_playhead_and_angles()

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.55 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    t_55, a_55 = _read_playhead_and_angles()

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.85 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    t_85, a_85 = _read_playhead_and_angles()

    assert t_15 < t_55 < t_85, (
        f"Scrubber timestamps did not advance monotonically: t_15={t_15}, t_55={t_55}, t_85={t_85}."
    )
    assert (a_15 != a_55) or (a_55 != a_85), (
        "Expected live angle/telemetry readout to update when scrubbing across timeline."
    )

    # Verify playback speed or frame step control works (S1-VID-02)
    select_option_or_button(
        page,
        None,
        r"0\.5x|0\.25x|\+1|next\s*frame|step",
        timeout_ms=ctx.timeout_ms,
    )

    # Download genuine multi-page PDF report
    pdf_path = capture_download(
        page,
        lambda: click_control(page, BTN_DOWNLOAD_PDF, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".pdf",
        timeout_ms=15_000,
    )
    validate_pdf_file(pdf_path, min_bytes=2_000, min_pages=2)

    # Open Print Preview modal unconditionally and inspect required sections (V-03)
    click_control(page, BTN_PRINT_PREVIEW, timeout_ms=ctx.timeout_ms)
    dlg = require_visible(page, PDF_PREVIEW_MODAL, timeout_ms=ctx.timeout_ms)
    dlg_txt = dlg.inner_text()
    assert re.search(r"what\s*you\s*do\s*well", dlg_txt, re.I), "Missing 'What You Do Well' in preview modal."
    assert re.search(r"what\s*to\s*improve", dlg_txt, re.I), "Missing 'What to Improve' in preview modal."
    click_control(
        dlg,
        LocatorSpec(name="Close Print Preview", roles=(("button", r"close|dismiss|done|×|✕"),)),
        timeout_ms=ctx.timeout_ms,
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-08",
    tier=1,
    title="Section 2A Dynamic Bike Fit — presets, 4-phase dual BDC notation, Priority 1-4, compare & Send to Gym",
    viewports=("desktop",),
    feature_ids=(
        "BF-01",
        "BF-02",
        "BF-03",
        "BF-04",
        "BF-05",
        "BF-06",
        "BF-07",
        "BF-08",
        "BF-09",
        "BF-10",
        "BF-11",
        "BF-12",
        "BF-13",
        "BF-14",
        "BF-15",
    ),
)
def test_t1_08_dynamic_bike_fit(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)

    # Verify profile controls
    select_option_or_button(page, BF_BIKE_TYPE, r"road", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_FIT_GOAL, r"balanced", timeout_ms=ctx.timeout_ms)
    require_visible(page, BF_CRANK_LENGTH, timeout_ms=ctx.timeout_ms)

    # Run Road Balanced preset
    select_option_or_button(page, BF_DEMO_PRESET, r"road\s*balanced|balanced", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)

    txt = body_text(page)
    # Multi-rev & cadence check
    rpm = extract_regex_float(txt, r"(\d+(?:\.\d+)?)\s*rpm", label="cadence RPM")
    assert 40.0 <= rpm <= 140.0, f"Implausible cadence RPM: {rpm}"

    # 4-Phase presence
    assert_text_contains(page, r"closed\s*hip", description="TDC Closed Hip")
    assert_text_contains(page, r"max\s*knee\s*flexion|knee\s*flexion", description="TDC Max Knee Flexion")
    assert_text_contains(page, r"open\s*hip", description="BDC Open Hip")
    assert_text_contains(page, r"ankle", description="BDC Ankle")
    assert_text_contains(page, r"kops|fore.?aft", description="3 o'clock KOPS")
    assert_text_contains(page, r"hip\s*rock|rocking|stability", description="Joint Tracking Stability")
    assert_text_contains(page, r"center\s*of\s*mass|com\b", description="Center of Mass")
    assert_text_contains(page, r"back|torso", description="Phase 4 Overall: Back/Torso Angle (BF-09)")
    assert_text_contains(page, r"shoulder", description="Phase 4 Overall: Shoulder Angle (BF-09)")
    assert_text_contains(page, r"elbow", description="Phase 4 Overall: Elbow Angle (BF-09)")

    # Strictly scoped BDC Knee Extension dual-notation check (flexion 10..75° + internal 105..170° == 180° ± 2°)
    bdc_window = extract_bdc_knee_extension_window(page)
    bdc_measured = re.sub(r"\d+(?:\.\d+)?\s*[–\-]\s*\d+(?:\.\d+)?\s*°", "", bdc_window)
    bdc_degs = read_all_numbers(bdc_measured, r"(\d+(?:\.\d+)?)\s*°")
    dual_pair = any(
        10.0 <= f <= 75.0 and 105.0 <= i <= 170.0 and abs((f + i) - 180.0) <= 2.0
        for f in bdc_degs
        for i in bdc_degs
    )
    assert dual_pair, (
        "Expected BDC Knee Extension card to display BOTH measured cycling flexion (°) and internal (°) "
        f"notation summing to 180° ± 2°; bdc_window={bdc_window!r}, parsed={bdc_degs}."
    )

    # Priority 1-4 adjustments strict ordering
    check_element_dom_order_y(
        page,
        [
            r"saddle\s*height",
            r"saddle\s*fore.?aft",
            r"handlebar\s*height|stack",
            r"handlebar\s*reach",
        ],
        label="Priority 1-4 Bike Fit Adjustments",
    )

    # Save Road Baseline session
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "Road Baseline", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # Verify optional Front-View Knee Tracking demo preset (BF-05)
    select_option_or_button(
        page, BF_DEMO_PRESET, r"front.?view|front\s*knee|knee\s*track", timeout_ms=ctx.timeout_ms
    )
    page.wait_for_timeout(400)
    assert_text_contains(
        page,
        r"knee\s*track|lateral\s*(?:knee|excursion)|valgus|flare|plumb",
        description="Front-View Knee Tracking readout (BF-05)",
    )
    assert_text_contains(page, r"\d+(?:\.\d+)?\s*mm", description="Front-View lateral knee excursion mm (BF-05)")

    # Switch to Saddle Too Low preset -> Priority 1 recommends raising saddle
    select_option_or_button(page, BF_DEMO_PRESET, r"saddle\s*too\s*low", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(500)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    assert_text_contains(page, r"raise|\+\s*\d+\s*mm", description="Raise Saddle recommendation on Saddle Too Low")

    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "After Preset", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # Open Before/After Compare and verify interactive fader unconditionally (V-08)
    click_control(page, BF_COMPARE_TAB, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    try:
        select_option_or_button(page, BF_COMPARE_A, r"road\s*baseline", timeout_ms=2_500)
        select_option_or_button(page, BF_COMPARE_B, r"after\s*preset", timeout_ms=2_500)
    except AssertionError:
        pass
    assert_text_contains(page, r"Δ|delta|before|after", description="Before/After angle deltas")
    try_click_if_visible(
        page,
        LocatorSpec(name="Opacity Fader Mode", roles=(("button", r"fader|opacity"), ("tab", r"fader|opacity"))),
    )
    set_slider_value(page, BF_FADER_SLIDER, 50, timeout_ms=ctx.timeout_ms)

    # Verify "Send Angles to Gym Mode" CTA is visible and enabled
    send_btn = require_visible(page, BF_SEND_TO_GYM_BTN, timeout_ms=ctx.timeout_ms)
    assert send_btn.is_enabled(), "Expected 'Send Angles to Gym Mode' button to be enabled."
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-09",
    tier=1,
    title="Section 2B Aerodynamic Fit — Front Silhouette (A_tt < A_road), Side Posture & 7-Slider Digital Twin",
    viewports=("desktop",),
    feature_ids=(
        "AE-01",
        "AE-02",
        "AE-03",
        "AE-04",
        "AE-05",
        "AE-06",
        "AE-07",
        "AE-08",
        "AE-09",
        "AE-10",
        "AE-11",
    ),
)
def test_t1_09_aerodynamic_fit(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)

    # 1. Front Silhouette Segmentation
    open_aero_submode(page, AERO_MODE_FRONT, timeout_ms=ctx.timeout_ms)
    front_canvas = require_visible(page, AERO_FRONT_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(front_canvas, min_width=160, min_height=140, label="aero-front-canvas")

    select_option_or_button(page, None, r"road\s*hoods", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    a_road = read_testid_or_regex_float(
        page,
        AERO_FRONT_AREA,
        r"(?:frontal\s*area|rider\s*a|total\s*a)[^\n0-9]{0,30}?(\d+\.\d{2,3})\s*m",
        label="A_road (m²)",
    )
    assert 0.20 <= a_road <= 0.65, f"A_road out of [0.20, 0.65] m²: {a_road}"

    # Zonal exposure readouts
    assert_text_contains(page, r"head|helmet", description="Head/Helmet exposure")
    assert_text_contains(page, r"shoulder|shrug", description="Shoulder/Shrug exposure")
    assert_text_contains(page, r"arm|elbow", description="Arm/Elbow exposure")

    # Switch to TT Tuck -> A_tt < A_road
    select_option_or_button(page, None, r"tt\s*tuck", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(300)
    a_tt = read_testid_or_regex_float(
        page,
        AERO_FRONT_AREA,
        r"(?:frontal\s*area|rider\s*a|total\s*a)[^\n0-9]{0,30}?(\d+\.\d{2,3})\s*m",
        label="A_tt (m²)",
    )
    assert 0.18 <= a_tt < a_road, f"Expected A_tt ({a_tt}) < A_road ({a_road})."

    # Cycle all 3 calibration modes
    for cal_pat in (r"wheel", r"shoulder", r"height"):
        select_option_or_button(page, AERO_CALIBRATION_MODE, cal_pat, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(150)
        assert_no_nan_or_infinity(page)

    # 2. Side Aero Posture
    open_aero_submode(page, AERO_MODE_SIDE, timeout_ms=ctx.timeout_ms)
    assert_text_contains(page, r"back|torso", description="Side Back/Torso Angle")
    assert_text_contains(page, r"flatness", description="Back Flatness Index")
    assert_text_contains(page, r"head|tuck|gap", description="Head/Helmet Tuck")
    assert_text_contains(page, r"forearm", description="Forearm Tilt")

    # 3. 7-Slider Digital-Twin Simulator
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    front_twin = require_visible(page, AERO_TWIN_FRONT, timeout_ms=ctx.timeout_ms)
    side_twin = require_visible(page, AERO_TWIN_SIDE, timeout_ms=ctx.timeout_ms)
    front_svg = resolve_svg_locator(front_twin, label="aero-twin-front")
    side_svg = resolve_svg_locator(side_twin, label="aero-twin-side")
    fp_before = svg_geometry_fingerprint(front_svg) + svg_geometry_fingerprint(side_svg)

    # Establish upright Baseline A
    set_slider_value(page, AERO_SLIDER_TORSO, 42, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 42, timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SET_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    cda_a = read_testid_or_regex_float(
        page, AERO_CDA_VALUE, r"cda[^\n0-9]{0,20}?(0\.\d{2,4})", label="CdA_A"
    )
    assert 0.17 <= cda_a <= 0.50, f"Baseline CdA_A out of [0.17, 0.50]: {cda_a}"

    # Interact with ALL 7 "What-If" aero controls toward optimized Position B
    set_slider_value(page, AERO_SLIDER_TORSO, 16, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_REACH, 460, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 26, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_FOREARM, 15, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TUCK, 80, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, AERO_SELECT_HELMET, r"tt\s*tail|aero\s*tt|aero", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, AERO_SELECT_KIT, r"skinsuit|pro\s*ribbed", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    fp_after = svg_geometry_fingerprint(front_svg) + svg_geometry_fingerprint(side_svg)
    assert fp_after != fp_before, "Expected Digital-Twin Front/Side SVGs to morph after slider changes."

    cda_b = read_testid_or_regex_float(
        page, AERO_CDA_VALUE, r"cda[^\n0-9]{0,20}?(0\.\d{2,4})", label="CdA_B"
    )
    assert 0.15 <= cda_b < cda_a, f"Expected optimized CdA_B ({cda_b}) < CdA_A ({cda_a})."
    delta_cda = read_testid_or_regex_float(
        page,
        AERO_DELTA_CDA,
        r"(?:Δ\s*cda|delta\s*cda)[^\n0-9+-]{0,20}?([+-]?\d+\.\d+)",
        label="ΔCdA",
    )
    assert delta_cda < 0, f"Expected negative ΔCdA indicating drag reduction, got {delta_cda}."

    # Speed monotonicity: 35 < 40 < 45 km/h
    watts_by_speed: dict[int, float] = {}
    for spd in (35, 40, 45):
        select_option_or_button(page, None, rf"{spd}\s*km/h|^{spd}$", timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(120)
        watts_by_speed[spd] = read_testid_or_regex_float(
            page,
            AERO_WATTS_SAVED,
            r"watts\s*saved[^\n0-9+-]{0,25}?([+-]?\d+(?:\.\d+)?)\s*w",
            label=f"Watts Saved @ {spd} km/h",
        )
    assert 0 < watts_by_speed[35] < watts_by_speed[40] < watts_by_speed[45], (
        f"Expected 0 < W_35 < W_40 < W_45, got {watts_by_speed}."
    )
    ratio_45_35 = watts_by_speed[45] / watts_by_speed[35]
    assert 1.85 <= ratio_45_35 <= 2.45, (
        f"Expected cubic aero power ratio W_45/W_35 ≈ 2.12, got {ratio_45_35:.2f}."
    )

    # Distance monotonicity: 20 < 40 < 90 < 180 km
    times_by_dist: dict[int, float] = {}
    for dist, dist_pat in (
        (20, r"20\s*km"),
        (40, r"40\s*km"),
        (90, r"90\s*km|70\.3"),
        (180, r"180\s*km|ironman"),
    ):
        select_option_or_button(page, None, dist_pat, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(120)
        times_by_dist[dist] = abs(
            read_aero_time_saved_seconds(page, distance_km=dist, timeout_ms=1_500)
        )
    assert 0 < times_by_dist[20] < times_by_dist[40] < times_by_dist[90] < times_by_dist[180], (
        f"Expected 0 < T_20 < T_40 < T_90 < T_180, got {times_by_dist}."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T1-10",
    tier=1,
    title="Profile biometrics, localStorage['velokinetics_state_v1'] reload persistence & JSON export/import",
    viewports=("desktop",),
    feature_ids=("CORE-04", "INT-01"),
)
def test_t1_10_profile_persistence_and_backup(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)

    set_numeric_input(page, PROFILE_NAME, "Alex Cyclist", timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_HEIGHT, 183, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_WEIGHT, 74, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_INSEAM, 85, timeout_ms=ctx.timeout_ms)
    if resolve_visible(page, PROFILE_SHOULDER, timeout_ms=1_500) is not None:
        set_numeric_input(page, PROFILE_SHOULDER, 43, timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, PROFILE_CRANK, r"172\.5", timeout_ms=2_000)
    except AssertionError:
        set_numeric_input(page, PROFILE_CRANK, 172.5, timeout_ms=ctx.timeout_ms)

    page.wait_for_timeout(200)
    store = read_store(page)
    assert store is not None and store.get("schemaVersion") == 1, f"Invalid persisted store: {store}"
    rp = store["riderProfile"]
    assert rp["name"] == "Alex Cyclist"
    assert abs(float(rp["heightCm"]) - 183.0) < 0.1
    assert abs(float(rp["bodyWeightKg"]) - 74.0) < 0.1
    assert abs(float(rp["inseamCm"]) - 85.0) < 0.1
    assert abs(float(rp["crankLengthMm"]) - 172.5) < 0.1

    # Full page reload persistence
    page.reload(wait_until="domcontentloaded")
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Alex Cyclist"
    assert float(require_visible(page, PROFILE_HEIGHT, timeout_ms=ctx.timeout_ms).input_value()) == 183.0
    assert float(require_visible(page, PROFILE_WEIGHT, timeout_ms=ctx.timeout_ms).input_value()) == 74.0

    # JSON export
    backup_path = capture_download(
        page,
        lambda: click_control(page, PROFILE_EXPORT_JSON, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".json",
        timeout_ms=15_000,
    )
    exported = validate_json_backup_file(backup_path, expected_schema_version=1)
    assert exported["riderProfile"]["name"] == "Alex Cyclist"

    # Mutate name to Temp Edit, then import JSON to restore Alex Cyclist
    set_numeric_input(page, PROFILE_NAME, "Temp Edit", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    file_input = locate_file_input(page, PROFILE_IMPORT_JSON_INPUT)
    file_input.set_input_files(str(backup_path))
    try_click_if_visible(
        page,
        LocatorSpec(name="Replace Backup Mode", roles=(("button", r"replace|confirm|import"),)),
        timeout_ms=2_000,
    )
    page.wait_for_timeout(300)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Alex Cyclist"
    assert_no_nan_or_infinity(page)
