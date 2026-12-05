# VeloKinetics E2E Test Infrastructure (`TEST_INFRA.md`)

Opaque-box, requirement-driven Python 3 + Playwright E2E test infrastructure for **VeloKinetics**, derived strictly from `ORIGINAL_REQUEST.md` and `PROJECT.md § Feature Inventory`.

---

## 1. Runtime Environment & Canonical Entrypoint

- **Python**: Python 3.12 (`/opt/pyenv/shims/python3`) — stdlib + `playwright.sync_api` + `PIL` (Pillow). **Zero `pytest` dependency.**
- **Browser**: Pre-installed Playwright Chromium (`PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright`, headless).
- **App Under Test**: Production bundle (`dist/`) served automatically on an ephemeral local port via:
  ```bash
  npx vite preview --port <free_port> --host 127.0.0.1 --strictPort
  ```
  Managed with POSIX process-group isolation (`start_new_session=True`) and clean `SIGTERM` → `SIGKILL` teardown in `finally` + signal handlers.
- **Canonical Command** (`PROJECT.md`):
  ```bash
  npm run qa
  # executes:
  python3 tests/e2e/run_e2e.py
  ```

---

## 2. Directory Layout (`tests/e2e/*`)

```text
tests/e2e/
├── __init__.py
├── run_e2e.py                   # Canonical CLI entrypoint
├── harness/
│   ├── __init__.py
│   ├── config.py                # CLI config, 3 viewport presets, timeouts, screenshot-path repo guard
│   ├── server.py                # Free-port discovery, dist/ preflight, VitePreviewServer (process-group lifecycle)
│   ├── invariants.py            # Per-test InvariantMonitor (console, pageerror, HTTP>=400, img, overflow, PWA manifest)
│   ├── locators.py              # Resilient opaque-box ARIA/label/text/:visible data-testid locator engine
│   ├── visual_qa.py             # Automated layout/visual health assertions (V1–V8) + safe screenshot capture
│   ├── browser_helpers.py       # Canvas active/animation checks, SVG geometry checks, download/print spy, Pillow PNG gen
│   ├── registry.py              # TestCase metadata, @e2e_test decorator, tier/substring filtering, --list-tests
│   ├── runner.py                # Fresh BrowserContext per test, execution loop, JSON/CLI reporter
│   └── self_test.py             # Isolated mock HTTP server + real Chromium anti-tautology --self-test
└── suites/
    ├── __init__.py              # Deterministic registration of Tiers 1–4
    ├── _shared.py               # Shared opaque-box LocatorSpec catalog & domain helpers
    ├── tier1_core.py            # Tier 1: Core Feature Coverage (T1-01..T1-10)
    ├── tier2_boundaries.py      # Tier 2: Boundary, Corner Cases & Negative Tests (T2-01..T2-10)
    ├── tier3_pairwise.py        # Tier 3: Cross-Feature Combinations / Pairwise (T3-01..T3-06)
    └── tier4_workflows.py       # Tier 4: Real-World Athlete Workflows & Visual QA (T4-01..T4-03)
```

---

## 3. CLI Contract (`python3 tests/e2e/run_e2e.py`)

| Flag | Values | Default | Behavior |
|---|---|---|---|
| `--tier` | `1 \| 2 \| 3 \| 4 \| all` | `all` | Run (or list) a single tier or all 4 tiers in order (`1 → 2 → 3 → 4`). |
| `--list-tests` | flag | `False` | Dry-run inventory table (`test_id`, `tier`, `viewports`, `feature_ids`, `title`). Never checks `dist/` or launches Vite/Chromium. Exits `0`. |
| `--self-test` | flag | `False` | Spins up an isolated mock HTTP server in `tempfile.TemporaryDirectory` and runs real headless Chromium to prove all invariant monitors, locator helpers, and visual QA checks PASS on clean fixtures AND genuinely FAIL on injected faults. Exits `0` only if every check matches its expected outcome. |
| `--base-url` | URL | `None` | Target an already-running server URL instead of launching `vite preview`. |
| `--screenshots-dir` | path | auto `/tmp/...` | Directory for visual QA and failure screenshots. **Hard guard:** refuses any path inside the git repository working tree (exits `2`) so screenshots never pollute `git status`. |
| `--json-report` | path | `None` | Write structured UTF-8 JSON report (`schema_version: 1`, summary, per-test status, violations, screenshots). |
| `--timeout` | int (ms) | `10000` | Default Playwright action timeout (`>= 1000`). |
| `--filter` | substring | `None` | Case-insensitive filter on `test_id` or `feature_ids`. Exits `2` if 0 tests match (except with `--list-tests`). |

**Exit Codes**: `0` = all checks passed; `1` = test or self-test failure; `2` = CLI / preflight / config error (e.g., missing `dist/index.html`, invalid `--screenshots-dir` inside git tree, zero matched tests).

---

## 4. Viewport Matrix & Global Invariants

### Viewport Presets
| Preset | Dimensions | DPR | Mobile / Touch | Purpose |
|---|---|---|---|---|
| `mobile_portrait` | `390 × 844` | `2` | `True` / `True` | Primary iPhone/Android PWA portrait UX |
| `mobile_landscape` | `844 × 390` | `2` | `True` / `True` | Landscape gym-stand split HUD check |
| `desktop` | `1280 × 800` | `1` | `False` / `False` | Desktop fitter lab, side-by-side compare & twin |

### Global Invariants (Enforced on Every Test)
1. **Zero `console.error`**: Every same-origin `console.error` is a hard failure. Scoped offline grace applies ONLY to network `"Failed to load resource"` errors originating from allowlisted third-party CDNs (`fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`, `storage.googleapis.com`), which are logged as `external_warnings`.
2. **Zero `pageerror`**: Unconditional zero tolerance for uncaught exceptions or unhandled Promise rejections.
3. **Zero Failed Same-Origin Requests**: Same-origin HTTP `status >= 400` or `requestfailed` (excluding benign `<video>` range-seek `net::ERR_ABORTED`) fails immediately.
4. **Zero Broken `<img>`**: Any rendered `<img>` with `naturalWidth === 0` fails.
5. **Zero Unintended Horizontal Overflow**: `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2` (with offending element diagnostics on failure).
6. **Valid PWA Metadata & `base: './'` Discipline**: `manifest.webmanifest` returns HTTP `200`, valid JSON, `orientation: "any"`, relative `start_url`/`scope` (`./`, never `/`), `display: "standalone"`, `192×192` + `512×512` icons resolving HTTP `200` with valid PNG signatures, and zero root-absolute same-origin asset paths in `index.html`.
7. **Zero `NaN` / `Infinity` / `undefined` UI Leakage**: Visible DOM text and SVG path geometry checked against `NaN`/`Infinity`.

---

## 5. 4-Tier Test Organization

- **Tier 1 — Core Feature Coverage (`T1-01`..`T1-10`)**:
  - `T1-01`: App shell, dark sports-lab contrast, PWA `manifest.webmanifest`, PNG icons, relative `./` assets, iOS/Android meta tags (`CORE-01`, `CORE-02`).
  - `T1-02`: Top-level 4-tab navigation (`Gym`, `Bike Fit`, `Aero`, `Profile`) (`CORE-04`, `INT-01`).
  - `T1-03`: Section 1 Gym HUD Demo playback, active animated canvas, controls, and all 7 exercises (`RDL`, `Squat`, `Split Squat`, `Step-Up`, `Leg Press`, `OHP Front`, `OHP Side`), live angles & `/100` rep score (`S1-HUD-01..06`, `S1-EX-01..06`, `S1-DEMO-01`).
  - `T1-04`: Section 1 Mobility Assessment — all 4 drills (`Hamstring`, `Hip Flexion`, `Ankle Dorsiflexion`, `Thoracic/Shoulder`), ROM gauge & composite score (`0–100`) (`S1-MOB-01..02`).
  - `T1-05`: Section 1 Bike-Angle Mirror — `Road`, `Gravel`, `TT/Aero` profiles, live color-coded gauges, Match `%`, `Δ°` (`S1-MIR-01..02`).
  - `T1-06`: Section 1 Load Kinematics — Height/Weight/Load calibration, vertical displacement chart (`Height` vs `Time` + landmarks + rep bands), velocity (`m/s`), power (`W` monotonicity `W_100 > W_40`), VL `%`, tempo (`↓/↑`), per-rep breakdown table (`S1-KIN-01..03`).
  - `T1-07`: Section 1 Recorded Video / Demo Scrubber seek + downloadable `.pdf` report (`%PDF-`, `> 2 KB`) & print preview (`S1-VID-01..02`, `S1-PDF-01`).
  - `T1-08`: Section 2A Dynamic Bike Fit — demo presets, multi-rev 4-phase analysis (TDC, BDC displaying both `30–40°` flex & `140–150°` internal, 3 o'clock KOPS, Overall + Stability/CoM), Priority 1–4 adjustments ordered starting with Saddle Height, target-range sliders, history, compare, and `Send Angles to Gym Mode` (`BF-01..15`).
  - `T1-09`: Section 2B Aerodynamic Fit — Front Silhouette ($A$ in `m²`, $A_{\text{tt}} < A_{\text{road}}$, zonal exposure, 3 calibration modes), Side Aero Posture, and 7-slider Digital-Twin Simulator updating $C_d A$, $\Delta C_d A$, Watts Saved (`35/40/45 km/h`), and Time Saved (`20/40/90/180 km`) (`AE-01..11`).
  - `T1-10`: Profile biometrics, `localStorage['velokinetics_state_v1']` reload persistence, and JSON export/import (`CORE-04`).

- **Tier 2 — Boundary, Corner Cases & Negative Tests (`T2-01`..`T2-10`)**:
  - `T2-01`: Extreme low/high & invalid Load Kinematics calibration inputs clamping cleanly on blur without `NaN`/`Infinity`.
  - `T2-02`: Bike Fit TT/Tri + low mobility + `177.5 mm` cranks triggering **Crank-Length Insight**.
  - `T2-03`: Bike Fit Saddle-Too-High scenario triggering **vertical hip rocking warning** and downward Priority 1 Saddle Height guidance.
  - `T2-04`: Aero Simulator aggressive low torso + long crank / low mobility triggering **Bike-Fit Hip-Angle Guardrail violation**.
  - `T2-05`: Aero custom speed bounds (`20–60 km/h`, clamping) and `ΔCdA = 0` identity (`B == A` → `0 W`, `00:00`).
  - `T2-06`: Malformed JSON import (broken syntax, wrong `schemaVersion`, missing fields) → graceful error UI without wiping existing `localStorage`.
  - `T2-07`: Empty / Reset set handling in Gym HUD (0 reps, chart & PDF safe).
  - `T2-08`: Narrow mobile portrait (`390×844`) & landscape gym-stand (`844×390`) zero-overflow & usability checks across all 4 tabs.
  - `T2-09`: Camera permission denied & offline MediaPipe CDN graceful fallback to Demo Mode.
  - `T2-10`: Corrupted `localStorage['velokinetics_state_v1']` pre-seed clean boot recovery.

- **Tier 3 — Cross-Feature Combinations / Pairwise (`T3-01`..`T3-06`)**:
  - `T3-01`: S1 Mobility Assessment drill completion → auto-syncs into S2A Bike Fit score/ranges (`Synced` badge) AND S2B Aero Hip-Angle Guardrail floor.
  - `T3-02`: S2A Bike Fit `"Send Angles to Gym Mode"` → loads saved target angles into S1 Bike-Angle Mirror with live gauges.
  - `T3-03`: S2A Save 2 Fit Sessions → Before/After Compare (`Δ°` table + interactive Opacity Fader + Split Wipe).
  - `T3-04`: S1 Demo Set → Recorded Video / Demo Scrubber seek → PDF Biomechanics Report download (`%PDF-`) & print preview.
  - `T3-05`: S2B Front Silhouette measured $A$ + Side Aero Posture + Digital-Twin A/B Baseline compare, Swap A/B & Save Baseline.
  - `T3-06`: Full `localStorage` reload persistence + JSON Export → Wipe/Clear → JSON Import lossless restoration across all 4 tabs.

- **Tier 4 — Real-World Athlete Workflows & Visual QA (`T4-01`..`T4-03`)**:
  - `T4-01`: Mobile Portrait (`390×844`) complete 4-tab athlete journey + automated Visual/Layout QA (`V1`–`V8`) + screenshots saved to temp/output dir.
  - `T4-02`: Desktop (`1280×800`) bike fitter lab, compare, digital twin & PDF modal journey + Visual/Layout QA (`V1`–`V8`) + screenshots.
  - `T4-03`: Mobile Landscape Gym Stand (`844×390`) tripod HUD ergonomics, legibility (`>= 16px`), hit-test non-occlusion & screenshot.

---

## 6. Opaque-Box Accessibility & Locator Contract

Tests locate controls strictly via semantic ARIA roles (`tab`, `button`, `slider`, `spinbutton`, `combobox`, `switch`, `dialog`, `alert`, `region`), accessible labels, and visible domain text, with optional `:visible [data-testid]` fallbacks. Required lookups **never silently pass** when missing.

| Domain | Control / Region | Accessible Role & Name Pattern | Optional `data-testid` |
|---|---|---|---|
| **Global Nav** | Bottom/Primary Nav Tabs | `tab`/`button`: `/^gym\|strength/i`, `/bike\s*fit/i`, `/^aero\|aerodynamic/i`, `/profile\|settings/i` | `bottom-nav`, `nav-tab-gym`, `nav-tab-bikefit`, `nav-tab-aero`, `nav-tab-profile` |
| **Global** | Toast / Notification | `status` or `alert` | `app-toast` |
| **Section 1 Gym** | Sub-modes | `tab`/`button`: `/strength/i`, `/mobility/i`, `/mirror\|bike.?angle/i`, `/video\|recorded\|review/i` | `gym-mode-strength`, `gym-mode-mobility`, `gym-mode-mirror`, `gym-mode-video` |
| **Section 1 Gym** | Source & Exercise | `button`/`combobox`: `/demo/i`, `/camera/i`, `/rdl\|hip\s*hinge/i`, `/squat/i`, `/split\s*squat/i`, `/step.?up/i`, `/leg\s*press/i`, `/overhead\s*press\|ohp/i` | `gym-source-select`, `gym-exercise-select`, `gym-hud-canvas` |
| **Section 1 Gym** | Calibration & Kinematics | `spinbutton`: `/height/i`, `/body\s*weight\|weight/i`, `/load\|barbell/i`; chart & rep `table` | `input-height-cm`, `input-weight-kg`, `input-load-kg`, `displacement-chart`, `rep-breakdown-table` |
| **Section 1 Gym** | Mobility, Mirror, Scrubber, PDF | `button`: `/capture\|complete\s*drill\|save/i`, `/download\s*pdf\|pdf\s*report/i`, `/print\s*view\|preview/i`; `slider`: `/scrub\|timeline\|time/i` | `mobility-capture-btn`, `mirror-profile-select`, `mirror-gauges`, `video-scrubber`, `btn-download-pdf`, `btn-print-preview` |
| **Section 2A Bike Fit** | Profile, Presets, Actions | `combobox`/`button`: `/road\|gravel\|tt/i`, `/comfort\|balanced\|performance/i`, `/crank/i`, `/saddle\s*too\s*(low\|high)/i`; `button`: `/save.*(fit\|session)/i`, `/compare\|before.*after/i`, `/send\s*angles\s*to\s*gym/i` | `bf-bike-type`, `bf-fit-goal`, `bf-crank-length`, `bf-mobility-synced-badge`, `bf-mobility-slider`, `bf-demo-preset`, `bf-send-to-gym-btn`, `bf-fader-slider`, `bf-split-slider` |
| **Section 2B Aero** | Views, Guardrail, Twin, 7 Controls, A/B | `tab`/`button`: `/front\|silhouette/i`, `/side/i`, `/digital.?twin\|simulator/i`; `slider`/`combobox`: `/torso\|stack/i`, `/reach\|stem/i`, `/bar.*width\|pad.*width/i`, `/forearm\s*tilt/i`, `/head\s*tuck\|shrug/i`, `/helmet/i`, `/skinsuit\|kit/i`; `button`: `/set.*baseline/i`, `/swap\s*a.?b/i`, `/save.*baseline/i` | `aero-mode-front`, `aero-mode-side`, `aero-mode-twin`, `aero-front-canvas`, `aero-hip-guardrail`, `aero-twin-front`, `aero-twin-side`, `aero-slider-torso`, `aero-slider-reach`, `aero-slider-width`, `aero-slider-forearm`, `aero-slider-tuck`, `aero-select-helmet`, `aero-select-kit`, `aero-set-baseline-btn`, `aero-swap-ab-btn`, `aero-save-baseline-btn` |
| **Profile** | Biometrics & JSON Backup | `textbox`/`spinbutton`: `/name/i`, `/height/i`, `/weight/i`, `/inseam/i`, `/crank/i`; `button`: `/export\s*json/i`, `/import\s*json/i` | `profile-name`, `profile-height`, `profile-weight`, `profile-crank`, `profile-export-json`, `profile-import-json-input` |
