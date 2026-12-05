"""Tier 2 — Boundary, Corner Cases & Negative Tests (T2-01 through T2-10)."""

from __future__ import annotations

import json
import math
import re

from tests.e2e.harness.browser_helpers import (
    assert_canvas_active,
    read_store,
    seed_corrupt_store,
)
from tests.e2e.harness.invariants import assert_no_nan_or_infinity
from tests.e2e.harness.locators import (
    build_locator,
    clear_and_type_numeric,
    click_control,
    require_visible,
    resolve_visible,
    select_option_or_button,
    set_numeric_input,
    set_slider_value,
)
from tests.e2e.harness.registry import e2e_test
from tests.e2e.harness.runner import TestContext
from tests.e2e.suites._shared import (
    AERO_CUSTOM_SPEED,
    AERO_DELTA_CDA,
    AERO_HIP_GUARDRAIL,
    AERO_MODE_TWIN,
    AERO_SET_BASELINE_BTN,
    AERO_SLIDER_TORSO,
    AERO_SLIDER_WIDTH,
    AERO_WATTS_SAVED,
    APP_TOAST,
    BF_BIKE_TYPE,
    BF_CRANK_LENGTH,
    BF_DEMO_PRESET,
    BF_FIT_GOAL,
    BF_MOBILITY_SLIDER,
    BTN_DOWNLOAD_PDF,
    DISPLACEMENT_CHART,
    GYM_EXERCISE_SELECT,
    GYM_HUD_CANVAS,
    GYM_MODE_MIRROR,
    GYM_MODE_MOBILITY,
    GYM_MODE_STRENGTH,
    GYM_PAUSE_RESUME,
    GYM_RESET_SET,
    GYM_SOURCE_SELECT,
    INPUT_HEIGHT_CM,
    INPUT_LOAD_KG,
    INPUT_WEIGHT_KG,
    MIRROR_PROFILE_SELECT,
    PROFILE_HEIGHT,
    PROFILE_IMPORT_JSON_INPUT,
    PROFILE_NAME,
    REP_BREAKDOWN_TABLE,
    TAB_AERO,
    TAB_BIKEFIT,
    TAB_GYM,
    TAB_PROFILE,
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
    wait_for_bikefit_analysis,
    wait_for_rep_recorded,
)


@e2e_test(
    test_id="T2-01",
    tier=2,
    title="Extreme low/high & invalid Load Kinematics calibration inputs clamp cleanly without NaN",
    viewports=("desktop",),
    feature_ids=("S1-KIN-01", "S1-KIN-03"),
)
def test_t2_01_extreme_kinematics_calibration(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)
    select_option_or_button(page, GYM_EXERCISE_SELECT, r"rdl|hip\s*hinge", timeout_ms=ctx.timeout_ms)

    # 1. Low extremes (including External Load = 0 kg -> no divide-by-zero)
    set_numeric_input(page, INPUT_HEIGHT_CM, 110, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_WEIGHT_KG, 30, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_LOAD_KG, 0, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    assert_no_nan_or_infinity(page)

    h_low = float(require_visible(page, INPUT_HEIGHT_CM, timeout_ms=ctx.timeout_ms).input_value())
    w_low = float(require_visible(page, INPUT_WEIGHT_KG, timeout_ms=ctx.timeout_ms).input_value())
    l_low = float(require_visible(page, INPUT_LOAD_KG, timeout_ms=ctx.timeout_ms).input_value())
    assert 100.0 <= h_low <= 230.0, f"Clamped low height out of sane range: {h_low}"
    assert 25.0 <= w_low <= 180.0, f"Clamped low weight out of sane range: {w_low}"
    assert l_low >= 0.0, f"External load must be >= 0, got {l_low}"

    # 2. High extremes
    set_numeric_input(page, INPUT_HEIGHT_CM, 240, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_WEIGHT_KG, 180, timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, INPUT_LOAD_KG, 400, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    assert_no_nan_or_infinity(page)

    h_hi = float(require_visible(page, INPUT_HEIGHT_CM, timeout_ms=ctx.timeout_ms).input_value())
    w_hi = float(require_visible(page, INPUT_WEIGHT_KG, timeout_ms=ctx.timeout_ms).input_value())
    l_hi = float(require_visible(page, INPUT_LOAD_KG, timeout_ms=ctx.timeout_ms).input_value())
    assert 130.0 <= h_hi <= 230.0, f"Clamped high height out of sane bounds: {h_hi}"
    assert 35.0 <= w_hi <= 170.0, f"Clamped high weight out of sane bounds: {w_hi}"
    assert 0.0 <= l_hi <= 350.0, f"Clamped high load out of sane bounds: {l_hi}"

    # 3. Malformed / invalid entries (empty, negative, huge)
    for spec in (INPUT_HEIGHT_CM, INPUT_WEIGHT_KG, INPUT_LOAD_KG):
        clear_and_type_numeric(page, spec, "-50", verify_empty=False, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(100)
        assert_no_nan_or_infinity(page)
        clear_and_type_numeric(page, spec, "999999", verify_empty=False, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(100)
        assert_no_nan_or_infinity(page)

    # Confirm HUD canvas & displacement chart remain healthy and persisted values are finite
    assert_canvas_active(
        require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms),
        min_width=160,
        min_height=120,
        label="gym-hud-post-clamp",
    )
    require_visible(page, DISPLACEMENT_CHART, timeout_ms=ctx.timeout_ms)
    store = read_store(page)
    assert store is not None, "Expected localStorage['velokinetics_state_v1'] after calibration edits."
    rp = store.get("riderProfile")
    assert isinstance(rp, dict), f"Expected riderProfile dict in store, got {rp!r}."
    assert "heightCm" in rp and "bodyWeightKg" in rp, (
        f"Missing required calibration keys in riderProfile: keys={list(rp.keys())}."
    )
    persisted_h = float(rp["heightCm"])
    persisted_w = float(rp["bodyWeightKg"])
    assert math.isfinite(persisted_h) and 100.0 <= persisted_h <= 230.0, (
        f"Persisted heightCm non-finite or out of [100, 230] cm: {persisted_h!r}."
    )
    assert math.isfinite(persisted_w) and 25.0 <= persisted_w <= 180.0, (
        f"Persisted bodyWeightKg non-finite or out of [25, 180] kg: {persisted_w!r}."
    )


@e2e_test(
    test_id="T2-02",
    tier=2,
    title="Bike Fit TT/Tri + low mobility + 177.5 mm cranks triggers Crank-Length Insight",
    viewports=("desktop",),
    feature_ids=("BF-01", "BF-02", "BF-06"),
)
def test_t2_02_crank_length_insight(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)

    select_option_or_button(page, BF_BIKE_TYPE, r"tt|tri", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_FIT_GOAL, r"performance|aero", timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, BF_CRANK_LENGTH, r"177\.5", timeout_ms=2_500)
    except AssertionError:
        set_numeric_input(page, BF_CRANK_LENGTH, 177.5, timeout_ms=ctx.timeout_ms)

    # Capture high-mobility closed hip target floor first
    set_slider_value(page, BF_MOBILITY_SLIDER, 90, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_DEMO_PRESET, r"tt|aggressive|saddle\s*too\s*low", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)
    closed_hip_band_re = r"closed\s*hip[^\n]{0,40}(?:\n[^\n]{0,40})?(\d+(?:\.\d+)?)\s*(?:[–\-]|to)\s*(\d+(?:\.\d+)?)\s*°"
    hi_match = re.search(closed_hip_band_re, body_text(page), re.I)
    assert hi_match is not None, (
        "Expected Closed Hip target angle range (e.g. '42–52°') at high mobility (90)."
    )
    hi_min = float(hi_match.group(1))

    # Drop mobility low (20/100) with 177.5mm cranks -> triggers Crank-Length Insight
    set_slider_value(page, BF_MOBILITY_SLIDER, 20, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(400)
    txt_low = body_text(page)

    assert_text_contains(
        page,
        r"crank.?length\s*insight|shorter\s*crank|consider\s*(?:a\s*)?(?:shorter|165|167\.5|170)|reduce\s*crank|drop\s*to\s*(?:165|167\.5|170)\s*mm",
        description="Crank-Length Insight recommendation for TT + 177.5mm + low mobility",
    )

    low_match = re.search(closed_hip_band_re, txt_low, re.I)
    assert low_match is not None, (
        "Expected Closed Hip target angle range (e.g. '46–56°') at low mobility (20)."
    )
    low_min = float(low_match.group(1))
    assert low_min >= hi_min, (
        f"Expected low-mobility Closed Hip target min ({low_min}°) >= high-mobility min ({hi_min}°)."
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-03",
    tier=2,
    title="Bike Fit Saddle-Too-High scenario triggers vertical hip rocking warning & Lower Saddle guidance",
    viewports=("desktop",),
    feature_ids=("BF-07", "BF-10", "BF-11", "BF-12"),
)
def test_t2_03_saddle_too_high_hip_rocking(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)

    select_option_or_button(page, BF_BIKE_TYPE, r"road", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_FIT_GOAL, r"balanced", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, BF_DEMO_PRESET, r"saddle\s*too\s*high", timeout_ms=ctx.timeout_ms)
    wait_for_bikefit_analysis(page, timeout_ms=14_000)

    txt = body_text(page)
    # Elevated vertical hip rocking (> 15 mm) + instability warning
    hip_rock_mm = extract_regex_float(
        txt, r"hip\s*rock(?:ing)?[^\n0-9]{0,25}?(\d+(?:\.\d+)?)\s*mm", label="vertical hip rock (mm)"
    )
    assert hip_rock_mm > 15.0, (
        f"Expected elevated vertical hip rocking > 15 mm on Saddle Too High, got {hip_rock_mm} mm."
    )
    assert_text_contains(
        page,
        r"rocking|instability|warning|excessive|high",
        description="Hip rocking instability warning",
    )
    # Priority 1 Saddle Height recommends lowering saddle
    assert_text_contains(
        page,
        r"lower(?:\s*saddle)?|-\s*\d+\s*mm|drop\s*saddle",
        description="Downward Saddle Height adjustment guidance",
    )
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-04",
    tier=2,
    title="Aero Simulator aggressive low torso + long crank / low mobility triggers Hip-Angle Guardrail violation",
    viewports=("desktop",),
    feature_ids=("AE-06", "AE-08"),
)
def test_t2_04_aero_hip_guardrail_violation(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # Configure low mobility (20) & long cranks (177.5 mm) via Bike Fit tab
    navigate_tab(page, TAB_BIKEFIT, timeout_ms=ctx.timeout_ms)
    try:
        select_option_or_button(page, BF_CRANK_LENGTH, r"177\.5", timeout_ms=2_500)
    except AssertionError:
        set_numeric_input(page, BF_CRANK_LENGTH, 177.5, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, BF_MOBILITY_SLIDER, 20, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # Switch to Aero Digital-Twin Simulator
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)

    # Upright torso (45°) -> SAFE
    set_slider_value(page, AERO_SLIDER_TORSO, 45, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)
    guardrail = require_visible(page, AERO_HIP_GUARDRAIL, timeout_ms=ctx.timeout_ms)
    upright_text = guardrail.inner_text()
    assert re.search(r"safe|ok|clear", upright_text, re.I) and not re.search(
        r"violation", upright_text, re.I
    ), f"Expected SAFE guardrail at upright 45° torso, got: '{upright_text}'"

    # Aggressive low torso (6°) -> VIOLATION
    set_slider_value(page, AERO_SLIDER_TORSO, 6, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)
    low_text = guardrail.inner_text()
    assert re.search(r"violation|impingement|below\s*safe|unsafe|exceeds", low_text, re.I), (
        f"Expected Hip-Angle Guardrail VIOLATION at 6° torso + low mobility + 177.5mm cranks, got: '{low_text}'"
    )
    assert re.search(r"\d+(?:\.\d+)?\s*°", low_text), "Expected predicted closed hip angle (°) in guardrail alert."
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-05",
    tier=2,
    title="Aero Simulator custom speed bounds (20-60 km/h, clamping) & ΔCdA = 0 identity (B == A)",
    viewports=("desktop",),
    feature_ids=("AE-09", "AE-10", "AE-11"),
)
def test_t2_05_aero_speed_bounds_and_zero_delta(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_AERO, timeout_ms=ctx.timeout_ms)
    open_aero_submode(page, AERO_MODE_TWIN, timeout_ms=ctx.timeout_ms)

    # 1. Zero-delta identity (B === A)
    click_control(page, AERO_SET_BASELINE_BTN, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    delta_cda = read_testid_or_regex_float(
        page,
        AERO_DELTA_CDA,
        r"(?:Δ\s*cda|delta\s*cda)[^\n0-9+-]{0,20}?([+-]?\d+\.\d+)",
        label="ΔCdA at B==A",
    )
    assert abs(delta_cda) < 0.001, f"Expected ΔCdA == 0.000 when B == A, got {delta_cda}."

    watts_zero = read_testid_or_regex_float(
        page,
        AERO_WATTS_SAVED,
        r"watts\s*saved[^\n0-9+-]{0,25}?([+-]?\d+(?:\.\d+)?)\s*w",
        label="Watts Saved at B==A",
    )
    assert abs(watts_zero) < 0.2, f"Expected 0 W saved when B == A, got {watts_zero} W."

    t_zero = read_aero_time_saved_seconds(page, timeout_ms=2_000)
    assert abs(t_zero) < 1.0, f"Expected 00:00 time saved when B == A, got {t_zero} s."

    # 2. Optimize B so CdA_B < CdA_A
    set_slider_value(page, AERO_SLIDER_TORSO, 16, timeout_ms=ctx.timeout_ms)
    set_slider_value(page, AERO_SLIDER_WIDTH, 26, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    # 3. Test lower (20 km/h) and upper (60 km/h) custom speed bounds
    speed_ctrl = require_visible(page, AERO_CUSTOM_SPEED, timeout_ms=ctx.timeout_ms)
    speed_tag = speed_ctrl.evaluate("el => el.tagName.toLowerCase() + ':' + (el.type || '')")

    def _set_speed(val: float) -> None:
        if speed_tag == "input:range":
            set_slider_value(page, AERO_CUSTOM_SPEED, val, timeout_ms=ctx.timeout_ms)
        else:
            set_numeric_input(page, AERO_CUSTOM_SPEED, val, timeout_ms=ctx.timeout_ms)
        page.wait_for_timeout(150)

    _set_speed(20)
    w_20 = read_testid_or_regex_float(
        page,
        AERO_WATTS_SAVED,
        r"watts\s*saved[^\n0-9+-]{0,25}?([+-]?\d+(?:\.\d+)?)\s*w",
        label="Watts Saved @ 20 km/h",
    )
    _set_speed(60)
    w_60 = read_testid_or_regex_float(
        page,
        AERO_WATTS_SAVED,
        r"watts\s*saved[^\n0-9+-]{0,25}?([+-]?\d+(?:\.\d+)?)\s*w",
        label="Watts Saved @ 60 km/h",
    )
    assert w_20 > 0 and w_60 > 20.0 * w_20, (
        f"Expected v^3 scaling (W_60 > 20 * W_20), got W_20={w_20:.2f} W, W_60={w_60:.2f} W."
    )

    # Out-of-range numeric clamping if spinbutton/number input
    if speed_tag != "input:range":
        set_numeric_input(page, AERO_CUSTOM_SPEED, 5, timeout_ms=ctx.timeout_ms)
        assert float(speed_ctrl.input_value()) >= 20.0
        set_numeric_input(page, AERO_CUSTOM_SPEED, 150, timeout_ms=ctx.timeout_ms)
        assert float(speed_ctrl.input_value()) <= 60.0
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-06",
    tier=2,
    title="Malformed JSON import (syntax, wrong schemaVersion, missing fields) preserves existing localStorage",
    viewports=("desktop",),
    feature_ids=("CORE-04", "INT-01"),
)
def test_t2_06_malformed_json_import_guard(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)

    set_numeric_input(page, PROFILE_NAME, "Intact Sentinel", timeout_ms=ctx.timeout_ms)
    set_numeric_input(page, PROFILE_HEIGHT, 181, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(200)

    before_store = read_store(page)
    assert before_store is not None and before_store["riderProfile"]["name"] == "Intact Sentinel"

    bad_payloads = (
        ("bad_syntax.json", "{ broken: json, ]]]"),
        ("bad_version.json", json.dumps({"schemaVersion": 99, "riderProfile": {"name": "Evil"}})),
        ("missing_fields.json", json.dumps({"schemaVersion": 1, "app": "VeloKinetics", "unrelated": True})),
    )

    for fname, content in bad_payloads:
        bad_file = ctx.downloads_dir / fname
        bad_file.write_text(content, encoding="utf-8")
        file_input = locate_file_input(page, PROFILE_IMPORT_JSON_INPUT)
        file_input.set_input_files(str(bad_file))
        page.wait_for_timeout(300)

        # Expect user-facing error feedback with error-specific keywords (unrelated role="status" badges must not pass)
        err_kw = r"invalid|error|failed|unsupported|corrupt|schema|malformed|cannot\s*(?:parse|import)|unable\s*to\s*import|version"
        toast_loc = build_locator(page, APP_TOAST)
        toast_has_err = False
        for idx in range(min(toast_loc.count(), 10)):
            cand = toast_loc.nth(idx)
            try:
                if cand.is_visible() and re.search(err_kw, cand.inner_text(), re.I):
                    toast_has_err = True
                    break
            except Exception:
                pass
        err_visible = toast_has_err or bool(re.search(err_kw, body_text(page), re.I))
        assert err_visible, (
            f"Expected visible error feedback matching /{err_kw}/i after importing malformed '{fname}'."
        )

        # Store must remain intact
        after_store = read_store(page)
        assert after_store is not None, f"localStorage was wiped after malformed '{fname}'."
        assert after_store["riderProfile"]["name"] == "Intact Sentinel", (
            f"Rider name corrupted after malformed '{fname}': {after_store['riderProfile']['name']}"
        )
        assert abs(float(after_store["riderProfile"]["heightCm"]) - 181.0) < 0.1

    # Reload and verify persistence remained untouched
    page.reload(wait_until="domcontentloaded")
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    assert require_visible(page, PROFILE_NAME, timeout_ms=ctx.timeout_ms).input_value() == "Intact Sentinel"


@e2e_test(
    test_id="T2-07",
    tier=2,
    title="Empty / Reset set handling in Gym HUD (0 reps, chart & PDF safe)",
    viewports=("desktop",),
    feature_ids=("S1-HUD-02", "S1-KIN-02", "S1-KIN-03", "S1-PDF-01"),
)
def test_t2_07_empty_reset_set_handling(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    ensure_demo_mode(page)

    wait_for_rep_recorded(page, min_reps=1, timeout_ms=18_000)

    # Pause & Reset unconditionally so rep count stays at 0
    click_control(page, GYM_PAUSE_RESUME, timeout_ms=ctx.timeout_ms)
    click_control(page, GYM_RESET_SET, timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(250)

    # Verify 0 completed rep rows whether table stays mounted or unmounts on empty set (V-06)
    table_loc = resolve_visible(page, REP_BREAKDOWN_TABLE, timeout_ms=2_000)
    if table_loc is not None:
        rows = table_loc.locator("tbody tr")
        non_empty_rep_rows = 0
        for idx in range(rows.count()):
            row_txt = rows.nth(idx).inner_text().strip()
            if not row_txt:
                continue
            # Any row with a /100 score is ALWAYS an un-cleared rep (even if VL% cell is '—')
            if re.search(r"\b\d{1,3}\s*/\s*100\b", row_txt):
                non_empty_rep_rows += 1
            elif not re.search(r"^(?:no\s*reps.*|empty.*|complete\s*a\s*rep.*|—|-)$", row_txt, re.I):
                if re.search(r"\b\d+(?:\.\d+)?\s*(?:m/s|w\b)", row_txt, re.I):
                    non_empty_rep_rows += 1
        assert non_empty_rep_rows == 0, f"Expected 0 rep rows after Reset, found {non_empty_rep_rows}."
    else:
        post_reset_txt = body_text(page)
        rep_scores = re.findall(r"\b\d{1,3}\s*/\s*100\b", post_reset_txt)
        assert len(rep_scores) == 0, (
            f"REP_BREAKDOWN_TABLE unmounted after Reset, yet /100 rep scores remain visible: {rep_scores}."
        )
        assert re.search(
            r"(?:reps?\s*[:\n\r\t ]*0\b|\b0\s*reps?\b|no\s*reps|complete\s*a\s*rep)",
            post_reset_txt,
            re.I,
        ), "REP_BREAKDOWN_TABLE unmounted after Reset without visible '0 reps' / empty-set state."

    # Displacement chart still renders cleanly without NaN
    require_visible(page, DISPLACEMENT_CHART, timeout_ms=ctx.timeout_ms)
    assert_no_nan_or_infinity(page)

    # PDF button on empty set: either cleanly disabled OR click handles 0 reps without crash
    pdf_loc = resolve_visible(page, BTN_DOWNLOAD_PDF, timeout_ms=2_000)
    if pdf_loc is not None and pdf_loc.is_enabled():
        pdf_loc.click()
        page.wait_for_timeout(300)
        assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-08",
    tier=2,
    title="Mobile Portrait (390x844) & Landscape Gym-Stand (844x390) zero-overflow & usability across all 4 tabs",
    viewports=("mobile_portrait", "mobile_landscape"),
    feature_ids=("S1-HUD-01", "CORE-02"),
)
def test_t2_08_responsive_mobile_and_landscape_overflow(ctx: TestContext) -> None:
    page = ctx.page
    ctx.goto_app()

    # Visit all 4 top-level tabs + Gym sub-modes and enforce zero horizontal overflow
    for tab_spec in (TAB_GYM, TAB_BIKEFIT, TAB_AERO, TAB_PROFILE):
        tab_loc = navigate_tab(page, tab_spec, timeout_ms=ctx.timeout_ms)
        box = tab_loc.bounding_box()
        assert box and box["width"] >= 32 and box["height"] >= 32, (
            f"Tab '{tab_spec.name}' tap target too small on {ctx.viewport_name}: {box}"
        )
        ctx.check_invariants(check_nan=True, check_overflow=True)

    # Gym sub-modes: Strength, Mobility, Mirror
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    for sub_spec in (GYM_MODE_STRENGTH, GYM_MODE_MOBILITY, GYM_MODE_MIRROR):
        open_gym_submode(page, sub_spec, timeout_ms=ctx.timeout_ms)
        ctx.check_invariants(check_nan=True, check_overflow=True)

    # In landscape gym stand, ensure HUD canvas is visible and substantial
    open_gym_submode(page, GYM_MODE_STRENGTH, timeout_ms=ctx.timeout_ms)
    canvas = require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(canvas, min_width=160, min_height=120, label=f"gym-{ctx.viewport_name}")


@e2e_test(
    test_id="T2-09",
    tier=2,
    title="Camera permission denied & offline MediaPipe CDN graceful fallback to Demo Mode",
    viewports=("desktop",),
    feature_ids=("CORE-03", "S1-HUD-02"),
)
def test_t2_09_camera_denied_and_offline_cdn_fallback(ctx: TestContext) -> None:
    page = ctx.page

    # Block external MediaPipe / CDN hosts and reject getUserMedia with NotAllowedError
    page.route("**cdn.jsdelivr.net/**", lambda r: r.abort("failed"))
    page.route("**storage.googleapis.com/**", lambda r: r.abort("failed"))
    page.add_init_script(
        """() => {
            if (!navigator.mediaDevices) {
                Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
            }
            navigator.mediaDevices.getUserMedia = () =>
                Promise.reject(new DOMException('Permission denied by E2E test', 'NotAllowedError'));
        }"""
    )

    ctx.goto_app()
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)

    # Trigger Live Camera source (strictly excluding Front/Rear or Flip Camera HUD toggles)
    select_option_or_button(page, GYM_SOURCE_SELECT, r"live\s*camera|^camera$", timeout_ms=ctx.timeout_ms)
    page.wait_for_timeout(500)

    # Expect explicit fallback/denial notice (bare 'camera' or 'demo mode' buttons must NOT satisfy this)
    assert re.search(
        r"permission|denied|unavailable|fallback|camera\s*(?:error|blocked|access|failed|not\s*available|denied)|switched\s*to\s*demo|using\s*demo|offline\s*demo",
        body_text(page),
        re.I,
    ), "Expected user-friendly camera fallback/denial notice after NotAllowedError."

    # Verify seamless return/continuation in Demo Mode
    ensure_demo_mode(page)
    canvas = require_visible(page, GYM_HUD_CANVAS, timeout_ms=ctx.timeout_ms)
    assert_canvas_active(canvas, min_width=160, min_height=120, label="gym-post-camera-fallback")
    assert_no_nan_or_infinity(page)


@e2e_test(
    test_id="T2-10",
    tier=2,
    title="Corrupted localStorage['velokinetics_state_v1'] pre-seed clean boot recovery",
    viewports=("desktop",),
    feature_ids=("CORE-04",),
)
def test_t2_10_corrupted_localstorage_boot_recovery(ctx: TestContext) -> None:
    page = ctx.page
    seed_corrupt_store(page, "{CORRUPT_NOT_JSON!!!")

    ctx.goto_app()

    # Verify default Mirror profiles (Road / Gravel / TT) are recovered cleanly
    navigate_tab(page, TAB_GYM, timeout_ms=ctx.timeout_ms)
    open_gym_submode(page, GYM_MODE_MIRROR, timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"road", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"gravel", timeout_ms=ctx.timeout_ms)
    select_option_or_button(page, MIRROR_PROFILE_SELECT, r"tt|tri|aero", timeout_ms=ctx.timeout_ms)

    # Verify default rider biometrics recovered on Profile tab
    navigate_tab(page, TAB_PROFILE, timeout_ms=ctx.timeout_ms)
    h_val = float(require_visible(page, PROFILE_HEIGHT, timeout_ms=ctx.timeout_ms).input_value())
    assert 130.0 <= h_val <= 220.0, f"Expected recovered default rider height, got {h_val}"
    assert_no_nan_or_infinity(page)
