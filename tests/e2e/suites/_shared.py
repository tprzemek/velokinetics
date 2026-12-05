"""Shared opaque-box LocatorSpecs and domain helpers aligned with TEST_INFRA.md §6."""

from __future__ import annotations

import math
import re
from typing import Any

from playwright.sync_api import Locator, Page

from tests.e2e.harness.browser_helpers import assert_canvas_active, assert_svg_non_empty
from tests.e2e.harness.locators import (
    LocatorSpec,
    click_control,
    compile_pw_regex,
    resolve_visible,
    select_option_or_button,
)

# ---------------------------------------------------------------------------
# Global Navigation & Shell
# ---------------------------------------------------------------------------

TAB_GYM = LocatorSpec(
    name="Nav Tab: Gym",
    roles=(("tab", r"^(?:gym|strength)"), ("button", r"^(?:gym|strength)")),
    test_ids=("nav-tab-gym",),
)
TAB_BIKEFIT = LocatorSpec(
    name="Nav Tab: Bike Fit",
    roles=(("tab", r"bike\s*fit"), ("button", r"bike\s*fit")),
    test_ids=("nav-tab-bikefit",),
)
TAB_AERO = LocatorSpec(
    name="Nav Tab: Aero",
    roles=(("tab", r"^(?:aero|aerodynamic)"), ("button", r"^(?:aero|aerodynamic)")),
    test_ids=("nav-tab-aero",),
)
TAB_PROFILE = LocatorSpec(
    name="Nav Tab: Profile",
    roles=(("tab", r"^(?:profile|settings|backup)"), ("button", r"^(?:profile|settings|backup)")),
    test_ids=("nav-tab-profile",),
)
APP_TOAST = LocatorSpec(
    name="App Toast / Notification",
    roles=(("status", r""), ("alert", r"")),
    test_ids=("app-toast",),
)

# ---------------------------------------------------------------------------
# Section 1: Gym Strength, Mobility, Mirror, Kinematics, Video & PDF
# ---------------------------------------------------------------------------

GYM_MODE_STRENGTH = LocatorSpec(
    name="Gym Sub-Mode: Strength",
    roles=(("tab", r"strength"), ("button", r"strength")),
    test_ids=("gym-mode-strength",),
)
GYM_MODE_MOBILITY = LocatorSpec(
    name="Gym Sub-Mode: Mobility",
    roles=(("tab", r"mobility"), ("button", r"mobility")),
    test_ids=("gym-mode-mobility",),
)
GYM_MODE_MIRROR = LocatorSpec(
    name="Gym Sub-Mode: Bike-Angle Mirror",
    roles=(
        ("tab", r"bike.?angle|angle\s*mirror|mirror\s*mode|^mirror$"),
        ("button", r"bike.?angle|angle\s*mirror|mirror\s*mode"),
    ),
    test_ids=("gym-mode-mirror",),
)
GYM_MODE_VIDEO = LocatorSpec(
    name="Gym Sub-Mode: Video / Review",
    roles=(("tab", r"video|recorded|review"), ("button", r"video|recorded|review")),
    test_ids=("gym-mode-video",),
)
GYM_SOURCE_SELECT = LocatorSpec(
    name="Gym Source Selector",
    roles=(("combobox", r"source|camera|demo"),),
    labels=(r"source|input\s*source",),
    test_ids=("gym-source-select",),
)
GYM_EXERCISE_SELECT = LocatorSpec(
    name="Gym Exercise Selector",
    roles=(("combobox", r"exercise|drill|movement"),),
    labels=(r"exercise|drill|movement",),
    test_ids=("gym-exercise-select",),
)
GYM_HUD_CANVAS = LocatorSpec(
    name="Gym Pose HUD Canvas",
    roles=(("img", r"pose|gym\s*hud|skeleton"),),
    test_ids=("gym-hud-canvas",),
    css=("canvas",),
)
GYM_TOGGLE_GHOST = LocatorSpec(
    name="Toggle Ghost Silhouette",
    roles=(("switch", r"ghost"), ("checkbox", r"ghost"), ("button", r"ghost")),
    labels=(r"ghost",),
    test_ids=("toggle-ghost",),
)
GYM_TOGGLE_PLUMB = LocatorSpec(
    name="Toggle Plumb Line",
    roles=(("switch", r"plumb"), ("checkbox", r"plumb"), ("button", r"plumb")),
    labels=(r"plumb",),
    test_ids=("toggle-plumb",),
)
GYM_TOGGLE_MIRROR = LocatorSpec(
    name="Toggle Mirror Flip",
    roles=(
        ("switch", r"^(?!.*bike.?angle)(?!.*angle\s*mirror).*(?:mirror|flip)"),
        ("checkbox", r"^(?!.*bike.?angle)(?!.*angle\s*mirror).*(?:mirror|flip)"),
        (
            "button",
            r"^(?!.*bike.?angle)(?!.*angle\s*mirror)(?!.*mirror\s*mode)"
            r".*(?:mirror\s*(?:flip|camera|view|video|horizontal)|flip\s*(?:camera|view|horizontal|video)|^flip$)",
        ),
        ("button", r"^mirror$"),
    ),
    labels=(r"^(?!.*bike.?angle)(?!.*angle\s*mirror).*(?:mirror|flip)",),
    test_ids=("toggle-mirror",),
)
GYM_PAUSE_RESUME = LocatorSpec(
    name="Pause / Resume Playback",
    roles=(("button", r"pause|resume|play"),),
    test_ids=("gym-pause-btn", "btn-pause-resume"),
)
GYM_RESET_SET = LocatorSpec(
    name="Reset Set",
    roles=(("button", r"reset"),),
    test_ids=("gym-reset-btn", "btn-reset-set"),
)
INPUT_HEIGHT_CM = LocatorSpec(
    name="Calibration Height (cm)",
    roles=(("spinbutton", r"height"),),
    labels=(r"height",),
    test_ids=("input-height-cm",),
)
INPUT_WEIGHT_KG = LocatorSpec(
    name="Calibration Body Weight (kg)",
    roles=(("spinbutton", r"body\s*weight|weight"),),
    labels=(r"body\s*weight|weight",),
    test_ids=("input-weight-kg",),
)
INPUT_LOAD_KG = LocatorSpec(
    name="Calibration External Load (kg)",
    roles=(("spinbutton", r"external\s*load|load|barbell"),),
    labels=(r"external\s*load|load|barbell",),
    test_ids=("input-load-kg",),
)
DISPLACEMENT_CHART = LocatorSpec(
    name="Vertical Displacement Chart",
    roles=(("img", r"displacement|height\s*vs\s*time"), ("region", r"displacement|height\s*vs\s*time")),
    test_ids=("displacement-chart",),
)
REP_BREAKDOWN_TABLE = LocatorSpec(
    name="Per-Rep Breakdown Table",
    roles=(("table", r"rep"), ("table", r"")),
    test_ids=("rep-breakdown-table",),
)
MOBILITY_CAPTURE_BTN = LocatorSpec(
    name="Mobility Capture / Complete Drill",
    roles=(("button", r"capture|complete\s*drill|save.*(drill|mobility|result)|record"),),
    test_ids=("mobility-capture-btn",),
)
MIRROR_PROFILE_SELECT = LocatorSpec(
    name="Mirror Profile Selector",
    roles=(("combobox", r"profile|target|bike"),),
    labels=(r"profile|target\s*profile|bike\s*profile",),
    test_ids=("mirror-profile-select",),
)
MIRROR_GAUGES = LocatorSpec(
    name="Mirror Match Gauges",
    roles=(("region", r"bike\s*match|mirror|target\s*angles"),),
    test_ids=("mirror-gauges",),
)
VIDEO_SCRUBBER = LocatorSpec(
    name="Video / Demo Timeline Scrubber",
    roles=(("slider", r"scrub|timeline|playback|frame|time"),),
    labels=(r"scrub|timeline|playback|time",),
    test_ids=("video-scrubber",),
    css=('input[type="range"]',),
)
BTN_DOWNLOAD_PDF = LocatorSpec(
    name="Download PDF Report",
    roles=(("button", r"download\s*pdf|export\s*pdf|pdf\s*report"),),
    test_ids=("btn-download-pdf",),
)
BTN_PRINT_PREVIEW = LocatorSpec(
    name="Print Preview / Report Modal",
    roles=(("button", r"print\s*(?:pre)?view|preview\s*report|print\s*report|report\s*preview"),),
    test_ids=("btn-print-preview",),
)
PDF_PREVIEW_MODAL = LocatorSpec(
    name="PDF / Print Report Preview Dialog",
    roles=(("dialog", r""),),
    test_ids=("pdf-preview-modal",),
)

# ---------------------------------------------------------------------------
# Section 2A: Dynamic Bike Fit
# ---------------------------------------------------------------------------

BF_BIKE_TYPE = LocatorSpec(
    name="Bike Fit: Bike Type",
    roles=(("combobox", r"bike\s*type"),),
    labels=(r"bike\s*type",),
    test_ids=("bf-bike-type",),
)
BF_FIT_GOAL = LocatorSpec(
    name="Bike Fit: Fit Goal",
    roles=(("combobox", r"fit\s*goal|goal"),),
    labels=(r"fit\s*goal|goal",),
    test_ids=("bf-fit-goal",),
)
BF_CRANK_LENGTH = LocatorSpec(
    name="Bike Fit: Crank Length",
    roles=(("combobox", r"crank"), ("spinbutton", r"crank")),
    labels=(r"crank",),
    test_ids=("bf-crank-length",),
)
BF_MOBILITY_SYNCED_BADGE = LocatorSpec(
    name="Bike Fit: Mobility Synced Badge",
    roles=(("status", r"synced|mobility\s*assessment"),),
    texts=(r"synced",),
    test_ids=("bf-mobility-synced-badge",),
)
BF_MOBILITY_SLIDER = LocatorSpec(
    name="Bike Fit: Manual Mobility Slider",
    roles=(("slider", r"mobility"), ("spinbutton", r"mobility")),
    labels=(r"mobility",),
    test_ids=("bf-mobility-slider",),
)
BF_DEMO_PRESET = LocatorSpec(
    name="Bike Fit: Demo Preset Selector",
    roles=(("combobox", r"preset|scenario|demo"),),
    labels=(r"preset|scenario|demo\s*preset",),
    test_ids=("bf-demo-preset",),
)
BF_CAPTURE_CANVAS = LocatorSpec(
    name="Bike Fit: Capture Canvas",
    roles=(("img", r"bike\s*fit|pedal"),),
    test_ids=("bf-capture-canvas",),
    css=("canvas",),
)
BF_SAVE_SESSION_BTN = LocatorSpec(
    name="Bike Fit: Save Fit Session",
    roles=(("button", r"save.*(fit|session)"),),
    test_ids=("bf-save-session-btn",),
)
BF_SESSION_NAME_INPUT = LocatorSpec(
    name="Bike Fit: Session Name Input",
    roles=(("textbox", r"session\s*name|fit\s*name|name"),),
    labels=(r"session\s*name|fit\s*name",),
    test_ids=("bf-session-name-input",),
)
BF_COMPARE_TAB = LocatorSpec(
    name="Bike Fit: Compare / Before-After",
    roles=(("tab", r"compare|before.*after"), ("button", r"compare|before.*after")),
    test_ids=("bf-compare-tab", "bf-compare-panel"),
)
BF_COMPARE_A = LocatorSpec(
    name="Bike Fit: Compare Session A",
    roles=(("combobox", r"session\s*a|before"),),
    labels=(r"session\s*a|before",),
    test_ids=("bf-compare-a",),
)
BF_COMPARE_B = LocatorSpec(
    name="Bike Fit: Compare Session B",
    roles=(("combobox", r"session\s*b|after"),),
    labels=(r"session\s*b|after",),
    test_ids=("bf-compare-b",),
)
BF_FADER_SLIDER = LocatorSpec(
    name="Bike Fit: Opacity Fader Slider",
    roles=(("slider", r"fader|opacity|blend"),),
    labels=(r"fader|opacity|blend",),
    test_ids=("bf-fader-slider",),
)
BF_SPLIT_SLIDER = LocatorSpec(
    name="Bike Fit: Split Wipe Slider",
    roles=(("slider", r"split|wipe"),),
    labels=(r"split|wipe",),
    test_ids=("bf-split-slider",),
)
BF_COMPARE_CANVAS = LocatorSpec(
    name="Bike Fit: Compare Overlay Canvas",
    test_ids=("bf-compare-canvas",),
    css=("canvas",),
)
BF_SEND_TO_GYM_BTN = LocatorSpec(
    name="Bike Fit: Send Angles to Gym Mode",
    roles=(("button", r"send\s*angles\s*to\s*gym"),),
    test_ids=("bf-send-to-gym-btn",),
)

# ---------------------------------------------------------------------------
# Section 2B: Aerodynamic Fit & Digital-Twin Simulator
# ---------------------------------------------------------------------------

AERO_MODE_FRONT = LocatorSpec(
    name="Aero Sub-View: Front Silhouette",
    roles=(("tab", r"front|silhouette"), ("button", r"front|silhouette")),
    test_ids=("aero-mode-front",),
)
AERO_MODE_SIDE = LocatorSpec(
    name="Aero Sub-View: Side Posture",
    roles=(("tab", r"side.*posture|side\s*aero|^side$"), ("button", r"side.*posture|side\s*aero|^side$")),
    test_ids=("aero-mode-side",),
)
AERO_MODE_TWIN = LocatorSpec(
    name="Aero Sub-View: Digital Twin",
    roles=(("tab", r"digital.?twin|simulator|what.?if"), ("button", r"digital.?twin|simulator|what.?if")),
    test_ids=("aero-mode-twin",),
)
AERO_FRONT_CANVAS = LocatorSpec(
    name="Aero Front Silhouette Canvas",
    test_ids=("aero-front-canvas",),
    css=("canvas",),
)
AERO_CALIBRATION_MODE = LocatorSpec(
    name="Aero Calibration Mode",
    roles=(("combobox", r"calibration"),),
    labels=(r"calibration",),
    test_ids=("aero-calibration-mode",),
)
AERO_FRONT_AREA = LocatorSpec(
    name="Aero Frontal Area Readout",
    test_ids=("aero-front-area",),
    texts=(r"\d+\.\d{2,3}\s*m²|\d+\.\d{2,3}\s*m2",),
)
AERO_HIP_GUARDRAIL = LocatorSpec(
    name="Aero Bike-Fit Hip-Angle Guardrail",
    roles=(("alert", r"hip|guardrail|impingement"), ("region", r"guardrail|hip.*(limit|floor|angle)")),
    test_ids=("aero-hip-guardrail",),
)
AERO_TWIN_FRONT = LocatorSpec(
    name="Aero Digital-Twin Front Visual",
    roles=(("img", r"front\s*silhouette|front\s*twin"),),
    test_ids=("aero-twin-front",),
)
AERO_TWIN_SIDE = LocatorSpec(
    name="Aero Digital-Twin Side Visual",
    roles=(("img", r"side\s*profile|side\s*twin"),),
    test_ids=("aero-twin-side",),
)
AERO_SLIDER_TORSO = LocatorSpec(
    name="Aero Slider: Torso Angle / Stack Drop",
    roles=(("slider", r"torso|stack"),),
    labels=(r"torso|stack",),
    test_ids=("aero-slider-torso",),
)
AERO_SLIDER_REACH = LocatorSpec(
    name="Aero Slider: Reach / Stem",
    roles=(("slider", r"reach|stem"),),
    labels=(r"reach|stem",),
    test_ids=("aero-slider-reach",),
)
AERO_SLIDER_WIDTH = LocatorSpec(
    name="Aero Slider: Bar / Pad Width",
    roles=(("slider", r"bar.*width|pad.*width|width"),),
    labels=(r"bar.*width|pad.*width|width",),
    test_ids=("aero-slider-width",),
)
AERO_SLIDER_FOREARM = LocatorSpec(
    name="Aero Slider: Forearm Tilt",
    roles=(("slider", r"forearm"),),
    labels=(r"forearm",),
    test_ids=("aero-slider-forearm",),
)
AERO_SLIDER_TUCK = LocatorSpec(
    name="Aero Slider: Head Tuck & Shrug",
    roles=(("slider", r"head\s*tuck|tuck|shrug"),),
    labels=(r"head\s*tuck|tuck|shrug",),
    test_ids=("aero-slider-tuck",),
)
AERO_SELECT_HELMET = LocatorSpec(
    name="Aero Control: Helmet Profile",
    roles=(("combobox", r"helmet"),),
    labels=(r"helmet",),
    test_ids=("aero-select-helmet",),
)
AERO_SELECT_KIT = LocatorSpec(
    name="Aero Control: Skinsuit / Kit Drag Tier",
    roles=(("combobox", r"skinsuit|kit|clothing"),),
    labels=(r"skinsuit|kit|clothing",),
    test_ids=("aero-select-kit",),
)
AERO_SET_BASELINE_BTN = LocatorSpec(
    name="Aero: Set Current as Baseline A",
    roles=(("button", r"set.*baseline\s*a|set\s*as\s*baseline"),),
    test_ids=("aero-set-baseline-btn",),
)
AERO_SWAP_AB_BTN = LocatorSpec(
    name="Aero: Swap A/B",
    roles=(("button", r"swap\s*a.?b|swap"),),
    test_ids=("aero-swap-ab-btn",),
)
AERO_SAVE_BASELINE_BTN = LocatorSpec(
    name="Aero: Save Aero Baseline",
    roles=(("button", r"save.*baseline"),),
    test_ids=("aero-save-baseline-btn",),
)
AERO_CDA_VALUE = LocatorSpec(
    name="Aero CdA Readout",
    test_ids=("aero-cda-value",),
)
AERO_DELTA_CDA = LocatorSpec(
    name="Aero Delta CdA Readout",
    test_ids=("aero-delta-cda",),
)
AERO_WATTS_SAVED = LocatorSpec(
    name="Aero Watts Saved Readout",
    test_ids=("aero-watts-saved",),
)
AERO_TIME_SAVED = LocatorSpec(
    name="Aero Time Saved Readout",
    roles=(("region", r"time\s*saved"), ("status", r"time\s*saved")),
    test_ids=("aero-time-saved",),
)
AERO_CUSTOM_SPEED = LocatorSpec(
    name="Aero Custom Speed Control",
    roles=(("slider", r"speed|km/h"), ("spinbutton", r"speed|km/h")),
    labels=(r"speed|km/h",),
    test_ids=("aero-speed-slider", "aero-speed-input", "aero-custom-speed"),
)

# ---------------------------------------------------------------------------
# Profile & JSON Backup
# ---------------------------------------------------------------------------

PROFILE_NAME = LocatorSpec(
    name="Profile: Rider Name",
    roles=(("textbox", r"rider\s*name|name"),),
    labels=(r"rider\s*name|name",),
    test_ids=("profile-name",),
)
PROFILE_HEIGHT = LocatorSpec(
    name="Profile: Height (cm)",
    roles=(("spinbutton", r"height"),),
    labels=(r"height",),
    test_ids=("profile-height",),
)
PROFILE_WEIGHT = LocatorSpec(
    name="Profile: Body Weight (kg)",
    roles=(("spinbutton", r"body\s*weight|weight"),),
    labels=(r"body\s*weight|weight",),
    test_ids=("profile-weight",),
)
PROFILE_INSEAM = LocatorSpec(
    name="Profile: Inseam (cm)",
    roles=(("spinbutton", r"inseam"),),
    labels=(r"inseam",),
    test_ids=("profile-inseam",),
)
PROFILE_SHOULDER = LocatorSpec(
    name="Profile: Shoulder Width (cm)",
    roles=(("spinbutton", r"shoulder"),),
    labels=(r"shoulder",),
    test_ids=("profile-shoulder",),
)
PROFILE_CRANK = LocatorSpec(
    name="Profile: Crank Length (mm)",
    roles=(("combobox", r"crank"), ("spinbutton", r"crank")),
    labels=(r"crank",),
    test_ids=("profile-crank",),
)
PROFILE_EXPORT_JSON = LocatorSpec(
    name="Profile: Export JSON Backup",
    roles=(("button", r"export\s*json|download\s*backup|export\s*backup"),),
    test_ids=("profile-export-json",),
)
PROFILE_IMPORT_JSON_INPUT = LocatorSpec(
    name="Profile: Import JSON File Input",
    test_ids=("profile-import-json-input",),
    css=('input[type="file"][accept*="json"]', 'input[type="file"]'),
)


# ---------------------------------------------------------------------------
# Navigation & Domain Helpers
# ---------------------------------------------------------------------------

def _primary_nav_root(page: Page) -> Page | Locator:
    """Resolve the primary visible navigation container so top-level tabs never collide with <main>."""
    bottom = page.locator('[data-testid="bottom-nav"]:visible').first
    try:
        if bottom.count() > 0 and bottom.is_visible():
            return bottom
    except Exception:
        pass

    navs = page.locator("nav:visible")
    try:
        nav_count = navs.count()
        for idx in range(nav_count):
            cand = navs.nth(idx)
            if cand.locator('button, a, [role="tab"]').count() >= 3:
                return cand
        if nav_count > 0:
            return navs.first
    except Exception:
        pass
    return page


def navigate_tab(page: Page, tab_spec: LocatorSpec, timeout_ms: int = 8_000) -> Locator:
    """Click a top-level tab scoped to primary navigation and wait briefly for panel mount."""
    nav_root = _primary_nav_root(page)
    loc = click_control(nav_root, tab_spec, timeout_ms=timeout_ms)
    page.wait_for_timeout(150)
    return loc


def open_gym_submode(page: Page, mode_spec: LocatorSpec, timeout_ms: int = 8_000) -> Locator:
    """Switch to a Section 1 Gym sub-mode (Strength / Mobility / Mirror / Video)."""
    loc = click_control(page, mode_spec, timeout_ms=timeout_ms)
    page.wait_for_timeout(150)
    return loc


def open_aero_submode(page: Page, mode_spec: LocatorSpec, timeout_ms: int = 8_000) -> Locator:
    """Switch to a Section 2B Aero sub-view (Front / Side / Digital Twin)."""
    loc = click_control(page, mode_spec, timeout_ms=timeout_ms)
    page.wait_for_timeout(150)
    return loc


def ensure_demo_mode(page: Page, timeout_ms: int = 6_000) -> None:
    """Ensure Demo Mode source is selected if a source switcher is visible."""
    try:
        select_option_or_button(page, GYM_SOURCE_SELECT, r"demo", timeout_ms=min(3_000, timeout_ms))
    except AssertionError:
        # Demo Mode may already be active by default without a separate source button
        pass


def wait_for_rep_recorded(
    page: Page,
    *,
    min_reps: int = 1,
    timeout_ms: int = 18_000,
) -> None:
    """Wait deterministically until at least min_reps completed reps appear in the Gym UI."""
    page.wait_for_function(
        """(minReps) => {
            const tables = document.querySelectorAll('table');
            for (const t of tables) {
                const bodyRows = t.querySelectorAll('tbody tr');
                let validRows = 0;
                for (const r of bodyRows) {
                    const txt = (r.innerText || '').trim();
                    if (txt && /\\d/.test(txt) && !/no reps|empty/i.test(txt)) {
                        validRows += 1;
                    }
                }
                if (validRows >= minReps) return true;
            }
            const text = document.body ? (document.body.innerText || '') : '';
            const repScores = text.match(/\\b\\d{1,3}\\s*\\/\\s*100\\b/g) || [];
            return repScores.length >= minReps;
        }""",
        arg=min_reps,
        timeout=timeout_ms,
    )


def wait_for_bikefit_analysis(page: Page, timeout_ms: int = 12_000) -> None:
    """Wait deterministically until Section 2A multi-rev 4-phase analysis populates."""
    page.wait_for_function(
        """() => {
            const text = document.body ? (document.body.innerText || '') : '';
            const hasAngles = (text.match(/\\d+(?:\\.\\d+)?\\s*°/g) || []).length >= 4;
            const hasSaddle = /saddle\\s*height/i.test(text);
            const hasPhases = /(tdc|top\\s*of)/i.test(text) && /(bdc|bottom\\s*of)/i.test(text);
            return hasAngles && hasSaddle && hasPhases;
        }""",
        timeout=timeout_ms,
    )


def body_text(page: Page) -> str:
    """Return current visible innerText of document.body."""
    return str(page.evaluate("() => (document.body ? document.body.innerText : '')") or "")


def parse_time_to_seconds(text: str) -> float:
    """Parse signed or unsigned time strings (mm:ss, h:mm:ss, Xm Ys, Xs) into seconds."""
    cleaned = text.strip()
    sign = -1.0 if cleaned.startswith("-") else 1.0

    hms = re.search(r"([+-]?)(\d+):(\d{2}):(\d{2})", cleaned)
    if hms:
        s = -1.0 if hms.group(1) == "-" else sign
        return s * (int(hms.group(2)) * 3600 + int(hms.group(3)) * 60 + int(hms.group(4)))

    ms = re.search(r"([+-]?)(\d+):(\d{2})", cleaned)
    if ms:
        s = -1.0 if ms.group(1) == "-" else sign
        return s * (int(ms.group(2)) * 60 + int(ms.group(3)))

    min_sec = re.search(r"([+-]?)(\d+)\s*m(?:in)?\s*(\d+(?:\.\d+)?)\s*s", cleaned, re.I)
    if min_sec:
        s = -1.0 if min_sec.group(1) == "-" else sign
        return s * (int(min_sec.group(2)) * 60 + float(min_sec.group(3)))

    sec_only = re.search(r"([+-]?\d+(?:\.\d+)?)\s*s(?:ec)?\b", cleaned, re.I)
    if sec_only:
        return float(sec_only.group(1))

    raise AssertionError(f"Could not parse time duration from '{text[:120]}'.")


def extract_regex_float(
    text: str,
    pattern: str,
    *,
    label: str = "metric",
) -> float:
    """Extract a finite float from text using regex pattern with capture group 1."""
    match = re.search(pattern, text, re.I | re.S)
    if not match:
        raise AssertionError(
            f"Could not find '{label}' matching /{pattern}/i in page text."
        )
    raw = match.group(1) if match.lastindex else match.group(0)
    val = float(raw)
    if not math.isfinite(val):
        raise AssertionError(f"Non-finite '{label}': {raw}")
    return val


def assert_chart_rendered(
    chart_loc: Locator,
    *,
    min_width: int = 140,
    min_height: int = 80,
    label: str = "chart",
) -> None:
    """Assert chart_loc itself IS or CONTAINS a valid rendered <svg> or <canvas>; never skip."""
    tag = str(chart_loc.evaluate("el => el.tagName.toLowerCase()") or "")
    if tag == "svg":
        assert_svg_non_empty(chart_loc, min_width=min_width, min_height=min_height, label=label)
        return
    if tag == "canvas":
        assert_canvas_active(chart_loc, min_width=min_width, min_height=min_height, label=label)
        return

    desc_svg = chart_loc.locator("svg:visible").first
    if desc_svg.count() > 0:
        assert_svg_non_empty(desc_svg, min_width=min_width, min_height=min_height, label=label)
        return

    desc_canvas = chart_loc.locator("canvas:visible").first
    if desc_canvas.count() > 0:
        assert_canvas_active(desc_canvas, min_width=min_width, min_height=min_height, label=label)
        return

    raise AssertionError(
        f"Chart element '{label}' (<{tag}>) is neither an <svg>/<canvas> nor contains a visible <svg>/<canvas>."
    )


def resolve_svg_locator(container: Locator, *, label: str = "svg") -> Locator:
    """Return container if it is an <svg>, else its first visible descendant <svg>, else fail."""
    tag = str(container.evaluate("el => el.tagName.toLowerCase()") or "")
    if tag == "svg":
        return container
    desc_svg = container.locator("svg:visible").first
    if desc_svg.count() > 0:
        return desc_svg
    raise AssertionError(f"Expected '{label}' (<{tag}>) to be or contain a visible <svg>.")


_TIME_TOKEN_RE = (
    r"([+-]?\d+:\d{2}(?::\d{2})?"
    r"|[+-]?\d+\s*m(?:in)?\s*\d+(?:\.\d+)?\s*s"
    r"|[+-]?\d+(?:\.\d+)?\s*s(?:ec)?\b)"
)


def read_aero_time_saved_seconds(
    page: Page,
    *,
    distance_km: int | None = None,
    timeout_ms: int = 1_500,
) -> float:
    """Read Aero Time Saved strictly from AERO_TIME_SAVED or a scoped 'Time Saved' / distance window."""
    loc = resolve_visible(page, AERO_TIME_SAVED, timeout_ms=timeout_ms)
    if loc is not None:
        return parse_time_to_seconds(loc.inner_text())

    txt = body_text(page)
    labeled = re.search(
        rf"time\s*saved(?:\s*\([^)\n]{{1,30}}\))?[\s:•–—-]{{1,16}}{_TIME_TOKEN_RE}",
        txt,
        re.I,
    )
    if labeled:
        return parse_time_to_seconds(labeled.group(1))

    if distance_km is not None:
        alias = {90: r"|70\.3", 180: r"|ironman"}.get(distance_km, "")
        dist_match = re.search(
            rf"(?:^|\n)[^\n]*\b(?:{distance_km}\s*km{alias})\b[^\n]{{0,35}}?{_TIME_TOKEN_RE}",
            txt,
            re.I,
        )
        if dist_match:
            return parse_time_to_seconds(dist_match.group(1))

    raise AssertionError(
        f"Could not locate Aero Time Saved readout (distance_km={distance_km}) "
        "via [data-testid='aero-time-saved'] or a scoped 'Time Saved' label."
    )


def read_playhead_seconds(page: Page, scrubber: Locator) -> float:
    """Extract current playhead timestamp strictly from scrubber aria-valuetext, local container, or labeled playhead."""
    val_text = scrubber.get_attribute("aria-valuetext") or ""
    if val_text.strip():
        try:
            return parse_time_to_seconds(val_text)
        except AssertionError:
            pass

    for tid in ("video-timestamp", "playhead-time", "scrubber-time"):
        cand = page.locator(f'[data-testid="{tid}"]:visible').first
        if cand.count() > 0:
            return parse_time_to_seconds(cand.inner_text())

    local_txt: str = scrubber.evaluate(
        """el => {
            const timeRe = /\\b\\d+:\\d{2}(?:\\.\\d+)?|\\b\\d+(?:\\.\\d+)?\\s*s\\b/i;
            const stopTags = new Set(['MAIN', 'BODY', 'HTML']);
            let cur = el.parentElement;
            for (let depth = 0; depth < 4 && cur && !stopTags.has(cur.tagName); depth++) {
                const t = (cur.innerText || '').trim();
                if (t.length > 200) break;
                if (timeRe.test(t) && !/\\btempo\\b/i.test(t)) return t;
                cur = cur.parentElement;
            }
            return '';
        }"""
    )
    if local_txt:
        m = re.search(r"(\d+):(\d{2}(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*s\b", local_txt, re.I)
        if m:
            if m.group(1) is not None:
                return int(m.group(1)) * 60.0 + float(m.group(2))
            return float(m.group(3))

    txt = body_text(page)
    pair = re.search(
        r"(?:(\d+):(\d{2}(?:\.\d+)?)\s*/\s*\d+:\d{2}|(\d+(?:\.\d+)?)\s*s\s*/\s*\d+(?:\.\d+)?\s*s)",
        txt,
        re.I,
    )
    if pair:
        if pair.group(1) is not None:
            return int(pair.group(1)) * 60.0 + float(pair.group(2))
        return float(pair.group(3))

    labeled = re.search(
        r"(?:playhead|current\s*time|timestamp|elapsed|position)[^\n0-9]{0,16}"
        r"(?:(\d+):(\d{2}(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*s\b)",
        txt,
        re.I,
    )
    if labeled:
        if labeled.group(1) is not None:
            return int(labeled.group(1)) * 60.0 + float(labeled.group(2))
        return float(labeled.group(3))

    raise AssertionError("Could not extract playhead timestamp from scrubber container or labeled playhead readout.")


def extract_bdc_knee_extension_window(page: Page) -> str:
    """Return the tightly scoped text of the BDC Knee Extension metric card/row (never whole page)."""
    card_txt: str = page.evaluate(
        """() => {
            const labelRe = /knee\\s*extension/i;
            const degRe = /\\d+(?:\\.\\d+)?\\s*°/;
            const root = document.querySelector('main') || document.body;
            let best = '';
            for (const el of root.querySelectorAll('*')) {
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) continue;
                const t = (el.innerText || '').trim();
                if (!t || t.length > 280) continue;
                if (labelRe.test(t) && degRe.test(t)) {
                    if (!best || t.length < best.length) {
                        best = t;
                    }
                }
            }
            return best;
        }"""
    )
    if card_txt:
        return card_txt

    txt = body_text(page)
    m = re.search(r"knee\s*extension.{0,160}", txt, re.I | re.S)
    if m:
        return m.group(0)
    raise AssertionError("Could not locate 'Knee Extension' (BDC) metric section in Bike Fit UI.")


def read_testid_or_regex_float(
    page: Page,
    spec: LocatorSpec,
    fallback_regex: str,
    *,
    label: str,
    timeout_ms: int = 2_000,
) -> float:
    """Try reading a number from a specific LocatorSpec first, falling back to page text regex."""
    loc = resolve_visible(page, spec, timeout_ms=timeout_ms)
    if loc is not None:
        try:
            txt = loc.inner_text()
            m = re.search(r"([+-]?\d+(?:\.\d+)?)", txt)
            if m:
                val = float(m.group(1))
                if math.isfinite(val):
                    return val
        except Exception:
            pass
    return extract_regex_float(body_text(page), fallback_regex, label=label)


def locate_file_input(page: Page, spec: LocatorSpec) -> Locator:
    """Locate an <input type='file'> (may be visually hidden behind a styled button)."""
    for tid in spec.test_ids:
        cand = page.locator(f'[data-testid="{tid}"]').first
        if cand.count() > 0:
            return cand
    for sel in spec.css:
        cand = page.locator(sel).first
        if cand.count() > 0:
            return cand
    raise AssertionError(f"Required file input '{spec.name}' not found in DOM.")


def try_click_if_visible(page: Page, spec: LocatorSpec, timeout_ms: int = 1_500) -> bool:
    """Click an optional UI step (e.g. 'Load Demo Clip' or 'Replace' confirmation) if shown."""
    loc = resolve_visible(page, spec, timeout_ms=timeout_ms)
    if loc is None:
        return False
    try:
        loc.scroll_into_view_if_needed(timeout=timeout_ms)
        loc.click(timeout=timeout_ms)
        return True
    except Exception:
        return False


def assert_text_contains(page: Page, pattern: str, *, description: str) -> str:
    """Assert visible body text matches regex pattern and return the matched snippet."""
    txt = body_text(page)
    match = re.search(pattern, txt, re.I)
    if not match:
        raise AssertionError(
            f"Expected visible UI text matching /{pattern}/i ({description}), but not found."
        )
    return match.group(0)


def check_element_dom_order_y(page: Page, patterns: list[str], *, label: str) -> list[dict[str, Any]]:
    """Verify headings/cards matching patterns appear in strict ascending vertical/DOM order."""
    positions: list[dict[str, Any]] = []
    for pat in patterns:
        loc = page.get_by_text(compile_pw_regex(pat)).and_(page.locator(":visible")).first
        loc.wait_for(state="visible", timeout=5_000)
        box = loc.bounding_box()
        if not box:
            raise AssertionError(f"Missing bounding box for '{pat}' in {label}.")
        positions.append({"pattern": pat, "y": box["y"], "x": box["x"]})

    for idx in range(len(positions) - 1):
        curr = positions[idx]
        nxt = positions[idx + 1]
        # Allow grid rows side-by-side (same Y within 10px, left-to-right X) OR top-to-bottom Y
        same_row = abs(nxt["y"] - curr["y"]) <= 12 and nxt["x"] >= curr["x"]
        below = nxt["y"] > curr["y"] - 4
        if not (same_row or below):
            raise AssertionError(
                f"{label} out of priority order: '{curr['pattern']}' at ({curr['x']:.0f},{curr['y']:.0f}) "
                f"appeared after '{nxt['pattern']}' at ({nxt['x']:.0f},{nxt['y']:.0f})."
            )
    return positions
