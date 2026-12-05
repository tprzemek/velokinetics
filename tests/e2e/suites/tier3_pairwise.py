"""Tier 3 — Cross-Feature Combinations / Pairwise Integration (T3-01 through T3-06)."""

from __future__ import annotations

import json
import re

from tests.e2e.harness.browser_helpers import (
    assert_canvas_active,
    assert_svg_non_empty,
    canvas_pixel_digest,
    capture_download,
    install_print_spy,
    read_store,
    svg_geometry_fingerprint,
    validate_json_backup_file,
    validate_pdf_file,
)
from tests.e2e.harness.invariants import assert_no_nan_or_infinity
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
from tests.e2e.harness.visual_qa import assert_modal_visual_health
from tests.e2e.suites._shared import (
    AERO_CALIBRATION_MODE,
    AERO_CDA_VALUE,
    AERO_DELTA_CDA,
    AERO_FRONT_AREA,
    AERO_FRONT_CANVAS,
    AERO_HIP_GUARDRAIL,
    AERO_MODE_FRONT,
    AERO_MODE_SIDE,
    AERO_MODE_TWIN,
    AERO_SAVE_BASELINE_BTN,
    AERO_SELECT_HELMET,
    AERO_SELECT_KIT,
    AERO_SET_BASELINE_BTN,
    AERO_SLIDER_FOREARM,
    AERO_SLIDER_TORSO,
    AERO_SLIDER_TUCK,
    AERO_SLIDER_WIDTH,
    AERO_SWAP_AB_BTN,
    AERO_TWIN_FRONT,
    AERO_TWIN_SIDE,
    AERO_WATTS_SAVED,
    BF_BIKE_TYPE,
    BF_COMPARE_A,
    BF_COMPARE_B,
    BF_COMPARE_CANVAS,
    BF_COMPARE_TAB,
    BF_DEMO_PRESET,
    BF_FADER_SLIDER,
    BF_FIT_GOAL,
    BF_MOBILITY_SLIDER,
    BF_MOBILITY_SYNCED_BADGE,
    BF_SAVE_SESSION_BTN,
    BF_SEND_TO_GYM_BTN,
    BF_SESSION_NAME_INPUT,
    BF_SPLIT_SLIDER,
    BTN_DOWNLOAD_PDF,
    BTN_PRINT_PREVIEW,
    DISPLACEMENT_CHART,
    GYM_EXERCISE_SELECT,
    GYM_HUD_CANVAS,
    GYM_MODE_MIRROR,
    GYM_MODE_MOBILITY,
    GYM_MODE_STRENGTH,
    GYM_MODE_VIDEO,
    INPUT_HEIGHT_CM,
    INPUT_LOAD_KG,
    INPUT_WEIGHT_KG,
    MIRROR_GAUGES,
    MOBILITY_CAPTURE_BTN,
    PDF_PREVIEW_MODAL,
    PROFILE_CRANK,
    PROFILE_EXPORT_JSON,
    PROFILE_HEIGHT,
    PROFILE_IMPORT_JSON_INPUT,
    PROFILE_NAME,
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
    ensure_demo_mode,
    extract_regex_float,
    locate_file_input,
    navigate_tab,
    open_aero_submode,
    open_gym_submode,
    read_aero_time_saved_seconds,
    read_testid_or_regex_float,
    resolve_svg_locator,
    try_click_if_visible,
    wait_for_bikefit_analysis,
    wait_for_rep_recorded,
)


@e2e_test(
    test_id="T3-01",
    tier=3,
    title="S1 Mobility Assessment drill completion -> auto-syncs into S2A Bike Fit & S2B Aero Hip Guardrail",
    viewports=("desktop",),
    feature_ids=("S1-MOB-01", "S1-MOB-02", "BF-02", "AE-06", "INT-01"),
)
def test_t3_01_mobility_to_bikefit_and_aero_guardrail(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # 1. Complete Hip Flexion + Hamstring mobility drills in Section 1
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_MOBILITY, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)

    for drill_pat in (r"hip\s*flexion", r"hamstring|toe.?touch"):
        select_option_or_button(page, GYM_EXERCISE_SELECT, drill_pat, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(250)
        click_control(page, MOBILITY_CAPTURE_BTN, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(250)

    store = read_store(page)
    assert store is not None, "Expected persisted store after Mobility drills."
    mob = store["riderProfile"]["mobility"]
    assert mob.get("source") == "gym_assessment", (
        f"Expected mobility.source='gym_assessment', got {mob.get('source')!r}."
    )
    m_gym = int(round(float(mob["overallScore"])))
    assert 0 <= m_gym <= 100
    assert len(store.get("mobilityAssessments") or []) >= 1

    # 2. Verify Auto-Sync into Section 2A Bike Fit
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    require_visible(page, BF_MOBILITY_SYNCED_BADGE, timeout_ms=ctx.timeout_ms)
    bf_txt = body_text(page)
    assert str(m_gym) in bf_txt, (
        f"Expected synced mobility score '{m_gym}' to appear in Bike Fit UI."
    )

    # 3. Verify Biomechanical Hip-Angle Guardrail in Section 2B Aero & mobility sensitivity
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    guardrail = require_visible(page, AERO_HIP_GUARDRAIL, timeout_ms=ctx.timeout_ms)

    # Upright torso -> SAFE
    set_slider_value(page, AERO_SLIDER_TORSO, 40, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    up_angles = read_all_numbers(guardrail.inner_text(), r"(\d+(?:\.\d+)?)\s*°")
    assert up_angles, "Expected numeric hip angle (°) in Aero Hip-Angle Guardrail."

    # Aggressive torso -> lower predicted hip angle
    set_slider_value(page, AERO_SLIDER_TORSO, 8, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    low_angles = read_all_numbers(guardrail.inner_text(), r"(\d+(?:\.\d+)?)\s*°")
    assert low_angles and min(low_angles) < max(up_angles), (
        f"Expected predicted hip angle to drop from upright ({up_angles}) to low torso ({low_angles})."
    )

    # Cross-verify mobility sensitivity: low mobility (20) raises safe floor vs high mobility (95)
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, BF_MOBILITY_SLIDER, 95, timeout_ms=ctx.timeout_ms)
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TORSO, 12, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    hi_mob_text = require_visible(page, AERO_HIP_GUARDRAIL, timeout_ms=ctx.timeout_ms).inner_text()
    hi_mob_degs = read_all_numbers(hi_mob_text, r"(\d+(?:\.\d+)?)\s*°")

    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, BF_MOBILITY_SLIDER, 20, timeout_ms=ctx.timeout_ms)
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TORSO, 12, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    low_mob_text = require_visible(page, AERO_HIP_GUARDRAIL, timeout_ms=ctx.timeout_ms).inner_text()
    low_mob_degs = read_all_numbers(low_mob_text, r"(\d+(?:\.\d+)?)\s*°")

    # Either displayed safe floor increases OR guardrail status tightens to CAUTION/VIOLATION
    floor_increased = bool(hi_mob_degs and low_mob_degs and max(low_mob_degs) > max(hi_mob_degs))
    stricter_status = bool(re.search(r"violation|caution|impingement", low_mob_text, re.I))
    assert floor_increased or stricter_status, (
        f"Expected Aero Guardrail to tighten at low mobility (20 vs 95): "
        f"hi='{hi_mob_text}', low='{low_mob_text}'."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T3-02",
    tier=3,
    title="S2A Bike Fit 'Send Angles to Gym Mode' -> loads TT targets into S1 Bike-Angle Mirror",
    viewports=("desktop",),
    feature_ids=("BF-15", "S1-MIR-01", "S1-MIR-02", "INT-01"),
)
def test_t3_02_send_angles_to_gym_mirror(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # 1. Configure TT/Triathlon + Performance/Aero in Section 2A
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_BIKE_TYPE, r"tt|tri", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_FIT_GOAL, r"performance|aero", timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, BF_DEMO_PRESET, r"tt|tri|aggressive", timeout_ms=2_500)
    except AssertionError:
        pass
    wait_for_bikefit_analysis(page, timeout_ms=14_000)

    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "E2E TT Mirror Target", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)

    # 2. Click "Send Angles to Gym Mode"
    click_control(page, BF_SEND_TO_GYM_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(350)

    # If toast deep-link CTA appears instead of immediate tab switch, click it; else ensure Mirror view
    try_click_if_visible(
        page,
        LocatorSpec(name="Open Gym Mirror CTA", roles=(("button", r"open.*mirror|view\s*in\s*gym"),)),
        timeout_ms=1_500,
    )
    if resolve_visible(page, MIRROR_GAUGES, timeout_ms=2_000) is None:
        navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
        open_gym_submode(page, GYM_MODE_MIRROR, timeout_ms=ctx.timeout_ms)

    # 3. Verify Mirror mode displays TT targets (< 30° torso midpoint), gauges, Match %, and active canvas
    require_visible(page, MIRROR_GAUGES, timeout_ms=ctx.timeout_ms)
    txt = body_text(page)
    torso_band = re.search(
        r"(?:torso|back)[^\n°]{0,50}?(\d+(?:\.\d+)?)\s*[–\-to]+\s*(\d+(?:\.\d+)?)\s*°",
        txt,
        re.I,
    )
    assert torso_band, "Expected TT Torso target angle band in Bike-Angle Mirror."
    torso_mid = (float(torso_band.group(1)) + float(torso_band.group(2))) / 2.0
    assert torso_mid < 30.0, (
        f"Expected sent TT Torso target midpoint < 30° (not stuck on Road ~45°), got {torso_mid:.1f}°."
    )

    match_pct = extract_regex_float(txt, r"(\d{1,3})\s*%", label="Mirror Bike Match %")
    assert 0.0 <= match_pct <= 100.0
    assert_canvas_active(
        require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms),
        min_width=180,
        min_height=140,
        label="mirror-hud-canvas",
    )

    # Verify localStorage store reflects activeMirrorTargetId pointing to tt_tri profile
    store = read_store(page)
    assert store is not None
    active_id = store.get("activeMirrorTargetId")
    targets = store.get("gymBikeTargets") or []
    active_target = next((t for t in targets if t.get("id") == active_id), None)
    assert active_target is not None and active_target.get("bikeType") == "tt_tri", (
        f"Expected activeMirrorTargetId='{active_id}' to resolve to a 'tt_tri' GymBikeAngleProfile; "
        f"got {active_target!r}."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T3-03",
    tier=3,
    title="S2A Save 2 Fit Sessions -> Before/After Compare (Δ° table + Opacity Fader + Split Wipe)",
    viewports=("desktop",),
    feature_ids=("BF-13", "BF-14"),
)
def test_t3_03_bikefit_save_and_before_after_compare(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)

    # 1. Save Session A: Saddle Too Low
    select_option_or_button(page, BF_DEMO_PRESET, r"saddle\s*too\s*low", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    assert_text_contains(page, r"raise|\+\s*\d+\s*mm", description="Raise saddle on Saddle Too Low")
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "E2E Before Low Saddle", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)

    # 2. Save Session B: Road Balanced
    select_option_or_button(page, BF_DEMO_PRESET, r"road\s*balanced|balanced", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(400)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "E2E After Balanced", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)

    store = read_store(page)
    assert store is not None and len(store.get("bikeFitSessions") or []) >= 2, (
        "Expected >= 2 saved BikeFitSessions in localStorage."
    )

    # 3. Open Before/After Compare & verify angle deltas
    click_control(page, BF_COMPARE_TAB, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)
    try:
        select_option_or_button(page, BF_COMPARE_A, r"before\s*low\s*saddle", timeout_ms=2_500)
        select_option_or_button(page, BF_COMPARE_B, r"after\s*balanced", timeout_ms=2_500)
    except AssertionError:
        pass

    cmp_txt = body_text(page)
    assert_text_contains(page, r"knee|hip|torso|back", description="Compare angle delta table rows")
    deltas = read_all_numbers(cmp_txt, r"([+-]\d+(?:\.\d+)?)\s*°")
    assert any(abs(d) >= 5.0 for d in deltas), (
        f"Expected significant angle delta (|Δ°| >= 5°) between Low Saddle and Balanced, got {deltas}."
    )

    # 4. Interactive Opacity Fader (0% -> 50% -> 100%, verifying visual canvas changes)
    try_click_if_visible(
        page,
        LocatorSpec(name="Opacity Fader Mode", roles=(("button", r"fader|opacity"), ("tab", r"fader|opacity"))),
    )
    cmp_canvas = require_visible(page, BF_COMPARE_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(cmp_canvas, min_width=180, min_height=120, label="bf-compare-fader")

    set_slider_value(page, BF_FADER_SLIDER, 0, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    d_0 = canvas_pixel_digest(cmp_canvas)["digest"]

    set_slider_value(page, BF_FADER_SLIDER, 50, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(120)

    set_slider_value(page, BF_FADER_SLIDER, 100, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    d_100 = canvas_pixel_digest(cmp_canvas)["digest"]
    assert d_0 != d_100, "Expected Opacity Fader 0% vs 100% to change rendered compare canvas."

    # 5. Interactive Split Wipe (20% -> 80%, verifying visual change)
    try_click_if_visible(
        page,
        LocatorSpec(name="Split Wipe Mode", roles=(("button", r"split|wipe"), ("tab", r"split|wipe"))),
    )
    set_slider_value(page, BF_SPLIT_SLIDER, 20, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    s_20 = canvas_pixel_digest(cmp_canvas)["digest"]

    set_slider_value(page, BF_SPLIT_SLIDER, 80, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    s_80 = canvas_pixel_digest(cmp_canvas)["digest"]
    assert s_20 != s_80, "Expected Split Wipe 20% vs 80% to change rendered compare canvas."
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T3-04",
    tier=3,
    title="S1 Demo Set -> Scrubber seek across timeline -> PDF Biomechanics Report download & Print Preview",
    viewports=("desktop",),
    feature_ids=("S1-KIN-02", "S1-KIN-03", "S1-VID-02", "S1-PDF-01"),
)
def test_t3_04_demo_set_scrubber_and_pdf_report(ctx: TestContext) -> None:
    page = ctx.page
    install_print_spy(page)
    ctx.goto_app()

    # 1. Configure RDL calibration (180 cm, 75 kg, 60 kg load) and load Demo Video / Review
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|hip\s*hinge", timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_HEIGHT_CM, 180, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_WEIGHT_KG, 75, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_LOAD_KG, 60, timeout_ms=ctx.timeout_ms)

    open_gym_submode(page, GYM_MODE_VIDEO, timeout_ms=ctx.timeout_ms)
    try_click_if_visible(
        page,
        LocatorSpec(name="Load Demo Clip", roles=(("button", r"load\s*demo|demo\s*clip|analyze\s*demo"),)),
        timeout_ms=2_500,
    )

    # Confirm chart + rep breakdown table populated
    assert_chart_rendered(
        require_visible(page, DISPLACEMENT_CHART, timeout_ms=ctx.timeout_ms),
        min_width=140,
        min_height=80,
        label="t3-04-displacement-chart",
    )
    wait_for_rep_recorded(page, min_reps=1, timeout_ms=15_000)
    require_visible(page, REP_BREAKDOWN_TABLE, timeout_ms=ctx.timeout_ms)

    # 2. Scrub across timeline and verify canvas digest / angle + timestamp advance
    scrubber = require_visible(page, VIDEO_SCRUBBER, timeout_ms=ctx.timeout_ms)
    bounds = scrubber.evaluate("el => ({ min: Number(el.min || 0), max: Number(el.max || 100) })")
    span = max(1.0, bounds["max"] - bounds["min"])
    canvas = require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms)

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.05 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    dig_start = canvas_pixel_digest(canvas)["digest"]

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.45 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    dig_mid = canvas_pixel_digest(canvas)["digest"]

    set_slider_value(page, VIDEO_SCRUBBER, bounds["min"] + 0.85 * span, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    dig_end = canvas_pixel_digest(canvas)["digest"]

    assert (dig_start != dig_mid) or (dig_mid != dig_end), (
        "Expected pose canvas to visually update while scrubbing across demo timeline."
    )

    # 3. Download genuine PDF report & validate binary structure
    pdf_path = capture_download(
        page,
        lambda: click_control(page, BTN_DOWNLOAD_PDF, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".pdf",
        timeout_ms=15_000,
    )
    pdf_info = validate_pdf_file(pdf_path, min_bytes=2_000, min_pages=2)
    assert pdf_info["size_bytes"] >= 2_000

    # 4. Print Preview modal visual containment & clean close (mandatory, V-03)
    click_control(page, BTN_PRINT_PREVIEW, timeout_ms=ctx.timeout_ms)
    dlg = require_visible(page, PDF_PREVIEW_MODAL, timeout_ms=ctx.timeout_ms)
    assert_modal_visual_health(page, "t3_04_pdf_preview_modal")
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
    test_id="T3-05",
    tier=3,
    title="S2B Front Silhouette A + Side Aero Posture + Digital-Twin A/B Compare, Swap A/B & Save Baseline",
    viewports=("desktop",),
    feature_ids=("AE-01", "AE-04", "AE-05", "AE-07", "AE-09", "AE-10", "AE-11"),
)
def test_t3_05_aero_front_side_twin_ab_and_save(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)

    # 1. Front Silhouette measured A (A_tt < A_road) + calibration mode switch
    open_aero_submode(page, AERO_MODE_FRONT, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(
        require_visible(page, AERO_FRONT_CANVAS, timeout_ms=ctx.timeout_ms),
        min_width=160,
        min_height=140,
        label="t3-05-aero-front",
    )
    select_option_or_button(page, None, r"road\s*hoods", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)
    a_road = read_testid_or_regex_float(
        page, AERO_FRONT_AREA, r"(\d+\.\d{2,3})\s*m", label="A_road"
    )
    select_option_or_button(page, None, r"tt\s*tuck", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)
    a_tt = read_testid_or_regex_float(
        page, AERO_FRONT_AREA, r"(\d+\.\d{2,3})\s*m", label="A_tt"
    )
    assert 0.18 <= a_tt < a_road <= 0.70, f"Expected A_tt ({a_tt}) < A_road ({a_road})."
    select_option_or_button(page, AERO_CALIBRATION_MODE, r"shoulder", timeout_ms=ctx.timeout_ms)
    assert_no_nan_or_infinity(page)

    # 2. Side Aero Posture
    open_aero_submode(page, AERO_MODE_SIDE, timeout_ms=ctx.timeout_ms)
    assert_text_contains(page, r"flatness", description="Side Back Flatness")
    assert_text_contains(page, r"forearm", description="Side Forearm Tilt")

    # 3. Digital-Twin A/B Baseline Compare + Swap A/B + Save Baseline
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    front_twin = require_visible(page, AERO_TWIN_FRONT, timeout_ms=ctx.timeout_ms)
    side_twin = require_visible(page, AERO_TWIN_SIDE, timeout_ms=ctx.timeout_ms)
    front_svg = resolve_svg_locator(front_twin, label="twin-front")
    side_svg = resolve_svg_locator(side_twin, label="twin-side")
    assert_svg_non_empty(front_svg, min_width=100, min_height=100, label="twin-front")
    assert_svg_non_empty(side_svg, min_width=100, min_height=100, label="twin-side")
    fp_before = svg_geometry_fingerprint(front_svg) + svg_geometry_fingerprint(side_svg)

    # Set upright Baseline A
    set_slider_value(page, AERO_SLIDER_TORSO, 42, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 42, timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SET_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    cda_a = read_testid_or_regex_float(page, AERO_CDA_VALUE, r"(0\.\d{2,4})", label="CdA_A")

    # Optimize Position B
    set_slider_value(page, AERO_SLIDER_TORSO, 12, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 24, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_FOREARM, 15, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_TUCK, 80, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, AERO_SELECT_HELMET, r"tt\s*tail|aero", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, AERO_SELECT_KIT, r"skinsuit|pro\s*ribbed", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    fp_after = svg_geometry_fingerprint(front_svg) + svg_geometry_fingerprint(side_svg)
    assert fp_after != fp_before, "Expected Digital-Twin SVG to update when optimizing B."
    cda_b = read_testid_or_regex_float(page, AERO_CDA_VALUE, r"(0\.\d{2,4})", label="CdA_B")
    assert cda_b < cda_a, f"Expected CdA_B ({cda_b}) < CdA_A ({cda_a})."

    delta_before_swap = read_testid_or_regex_float(
        page, AERO_DELTA_CDA, r"(?:Δ\s*cda|delta\s*cda)[^\n0-9+-]{0,20}?([+-]?\d+\.\d+)", label="ΔCdA"
    )
    assert delta_before_swap < 0, f"Expected negative ΔCdA when B < A, got {delta_before_swap}."

    # Verify cubic Watts Saved scaling (35 < 40 < 45 km/h) & distance Time Saved scaling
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

    # Swap A/B -> ΔCdA flips sign!
    click_control(page, AERO_SWAP_AB_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(150)
    delta_after_swap = read_testid_or_regex_float(
        page, AERO_DELTA_CDA, r"(?:Δ\s*cda|delta\s*cda)[^\n0-9+-]{0,20}?([+-]?\d+\.\d+)", label="ΔCdA swapped"
    )
    assert delta_after_swap > 0, (
        f"Expected Swap A/B to flip ΔCdA positive, got {delta_after_swap}."
    )
    click_control(page, AERO_SWAP_AB_BTN, timeout_ms=ctx.timeout_ms)

    # Save named Aero Baseline and verify persistence
    name_input_spec = LocatorSpec(
        name="Aero Baseline Name Input",
        roles=(("textbox", r"baseline\s*name|name"),),
        test_ids=("aero-baseline-name-input",),
    )
    if resolve_visible(page, name_input_spec, timeout_ms=1_500) is not None:
        set_numeric_input(page, name_input_spec, "E2E TT Aero Baseline", timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SAVE_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)

    store = read_store(page)
    assert store is not None and len(store.get("aeroBaselines") or []) >= 1, (
        "Expected saved Aero Baseline in localStorage['velokinetics_state_v1'].aeroBaselines."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T3-06",
    tier=3,
    title="Full localStorage reload persistence + JSON Export -> Wipe -> JSON Import lossless restoration",
    viewports=("desktop",),
    feature_ids=("CORE-04", "INT-01"),
)
def test_t3_06_full_roundtrip_persistence_export_wipe_import(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # 1. Seed cross-module user state across all 4 modules
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_NAME, "Alex VeloTest", timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_HEIGHT, 183, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_WEIGHT, 74, timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, PROFILE_CRANK, r"165", timeout_ms=2_000)
    except AssertionError:
        set_numeric_input(page, PROFILE_CRANK, 165, timeout_ms=ctx.timeout_ms)

    # Gym Mobility drill
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_MOBILITY, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"hip\s*flexion", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    click_control(page, MOBILITY_CAPTURE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # Bike Fit saved session
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    if resolve_visible(page, BF_SESSION_NAME_INPUT, timeout_ms=1_500) is not None:
        set_numeric_input(page, BF_SESSION_NAME_INPUT, "E2E Roundtrip Fit", timeout_ms=ctx.timeout_ms)
    click_control(page, BF_SAVE_SESSION_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # Aero saved baseline
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)
    click_control(page, AERO_SAVE_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # 2. Verify localStorage reload persistence
    snapshot_before = read_store(page)
    assert snapshot_before is not None
    assert snapshot_before["riderProfile"]["name"] == "Alex VeloTest"
    assert len(snapshot_before.get("bikeFitSessions") or []) >= 1
    assert len(snapshot_before.get("aeroBaselines") or []) >= 1
    assert snapshot_before["riderProfile"]["mobility"]["source"] == "gym_assessment"

    page.reload(wait_until="domcontentloaded")
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Alex VeloTest"

    # 3. Export JSON backup
    backup_path = capture_download(
        page,
        lambda: click_control(page, PROFILE_EXPORT_JSON, timeout_ms=ctx.timeout_ms),
        ctx.downloads_dir,
        expected_suffix=".json",
        timeout_ms=15_000,
    )
    exported = validate_json_backup_file(backup_path, expected_schema_version=1)
    assert exported["riderProfile"]["name"] == "Alex VeloTest"
    assert len(exported["bikeFitSessions"]) >= 1
    assert len(exported["aeroBaselines"]) >= 1

    # 4. Reject malformed JSON without corrupting existing store
    bad_path = ctx.downloads_dir / "bad_roundtrip.json"
    bad_path.write_text(json.dumps({"broken": True, "schemaVersion": 999}), encoding="utf-8")
    locate_file_input(page, PROFILE_IMPORT_JSON_INPUT).set_input_files(str(bad_path))
    page.wait_for_timeout(250)
    still_intact = read_store(page)
    assert still_intact and still_intact["riderProfile"]["name"] == "Alex VeloTest"

    # 5. Wipe localStorage + reload and verify clean reset
    page.evaluate("() => window.localStorage.clear()")
    page.reload(wait_until="domcontentloaded")
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() != "Alex VeloTest"

    # 6. Import JSON backup & verify lossless restoration across all tabs
    locate_file_input(page, PROFILE_IMPORT_JSON_INPUT).set_input_files(str(backup_path))
    try_click_if_visible(
        page,
        LocatorSpec(name="Replace Mode", roles=(("button", r"replace|confirm|import"),)),
        timeout_ms=2_000,
    )
    page.wait_for_timeout(350)

    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Alex VeloTest"
    assert float(require_visible(page, PROFILE_HEIGHT, timeout_ms=ctx.timeout_ms).input_value()) == 183.0
    assert float(require_visible(page, PROFILE_WEIGHT, timeout_ms=ctx.timeout_ms).input_value()) == 74.0

    # Verify Bike Fit + Mobility Synced badge + Aero baselines restored
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    require_visible(page, BF_MOBILITY_SYNCED_BADGE, timeout_ms=ctx.timeout_ms)
    restored = read_store(page)
    assert restored is not None
    assert restored["riderProfile"]["name"] == "Alex VeloTest"
    assert len(restored["bikeFitSessions"]) == len(exported["bikeFitSessions"])
    assert len(restored["aeroBaselines"]) == len(exported["aeroBaselines"])
    assert_no_nan_or_infinity(page)
