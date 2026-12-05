# Project: VeloKinetics

Standalone mobile-first cycling biomechanics Progressive Web App (PWA) built with React 19, TypeScript 5.9, Vite 8 (`base: './'`), Tailwind CSS v4, on-device MediaPipe (`@mediapipe/tasks-vision`), `jsPDF`, Vitest, and Playwright E2E QA, deployed to GitHub Pages (`https://github.com/tprzemek/velokinetics`, branch `main`).

---

## Architecture

### High-Level Module Boundaries & Data Flow

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                         App Shell & PWA Layer (M1)                        │
│  index.html · manifest.webmanifest · sw.js · App.tsx · BottomNav · Theme  │
└───────────────┬──────────────────────┬────────────────────┬───────────────┘
                │                      │                    │
       ┌────────▼────────┐    ┌────────▼────────┐  ┌────────▼────────┐
       │  Section 1 (M2) │    │ Section 2A (M3) │  │ Section 2B (M4) │
       │  Gym Strength,  │    │  Dynamic Bike   │  │ Aerodynamic Fit │
       │  Mobility HUD,  │    │  Fit (4-Phase,  │  │  (Silhouette A, │
       │  Mirror & PDF   │    │  Adjustments &  │  │  Side Posture & │
       │                 │    │    Compare)     │  │  Digital Twin)  │
       └────────┬────────┘    └────────┬────────┘  └────────┬────────┘
                │                      │                    │
                │  MobilityProfile ────┼──▶ Target Ranges ──┼──▶ Hip Guardrail
                │  ◀── GymBikeAngleProfile ("Send Angles to Gym Mode")
                │                      │                    │
       ┌────────▼──────────────────────▼────────────────────▼───────────────┐
       │             Shared Core Infrastructure (M1)                        │
       │  src/types/biomechanics.ts · src/engine/geometry.ts                │
       │  src/vision/oneEuroFilter.ts · src/vision/mediapipeLoader.ts       │
       │  src/vision/cameraStream.ts · src/engine/storage.ts                │
       └────────────────────────────────────────────────────────────────────┘
```

### Key Architectural Invariants
1. **Aspect-Corrected 2D Geometry**: All MediaPipe normalized landmarks `(x, y) ∈ [0,1]` MUST be multiplied by `(frameWidth, frameHeight)` before computing any 2D angle, length, or plumb distance (preventing up to `19°` distortion on `9:16` portrait and `16:9` landscape feeds).
2. **Facing-Direction Invariance**: All sagittal lean/drift/KOPS metrics multiply horizontal deltas by `facingDir ∈ {+1, -1}` so left-facing, right-facing, and mirrored front-camera videos produce identical results (`<0.5°` delta).
3. **3-Tier Vision Fallback**: `@mediapipe/tasks-vision` initializes with local `./wasm` (fallback jsDelivr CDN) and `GPU` delegate → automatic `CPU` fallback → graceful `Demo Mode` fallback when offline, camera-denied, or headless. Never throw unhandled rejections; always call `mask.close()` in `try/finally` and guard `detectForVideo` timestamps strictly monotonically.
4. **Identical Production Code Path for Demo Mode**: Synthetic/Demo engines emit the exact `PoseFrame` (33 landmarks + worldLandmarks) and `Float32Array` segmentation masks consumed by live camera/video analyzers so all angles, rep FSMs, velocity/power charts, pedal-phase detectors, silhouette area math, and PDF generation run identically without a camera.
5. **Single Schema-Versioned Persistence Store**: `localStorage` key `velokinetics_state_v1` with quota guard + full validated JSON backup export/import.
6. **PWA & Relative Subpath Discipline**: Vite `base: './'`, `public/manifest.webmanifest` (`start_url: "./"`, `scope: "./"`, `orientation: "any"`), `public/sw.js` (PROD-only registration, offline app shell + separate runtime cache bucket for MediaPipe WASM & `.task`/`.tflite` models), lossless PNG icons (`192`, `512`, `512-maskable`, `180` apple-touch-icon).
7. **Git Hygiene**: `.agents/` MUST be in `.gitignore` from the very first commit and NEVER staged or pushed.

---

## Feature Inventory

Every feature from `ORIGINAL_REQUEST.md` and Survey Explorers 1–3 is mapped to an explicit milestone below (0 unassigned features).

| # | Feature ID | Feature | Description | Milestone | Source |
|---|------------|---------|-------------|-----------|--------|
| 1 | `CORE-01` | Repo Hygiene & Toolchain | `.gitignore` (incl. `.agents/`), Vite 8 (`base: './'`), React 19, TypeScript `^5.9.3`, Tailwind v4, ESLint 10 + `typescript-eslint`, Vitest 5 | M1 | survey_1 |
| 2 | `CORE-02` | PWA Manifest, Icons & Service Worker | `manifest.webmanifest` (`orientation: "any"`), PNG icons (192/512/maskable/180), `favicon.svg`, iOS/Android meta tags, `sw.js` w/ MediaPipe model cache, `.github/workflows/deploy.yml` | M1 | survey_1 |
| 3 | `CORE-03` | Shared Vision & Math Core | `geometry.ts` (aspect-corrected 2D/3D angles, auto-side, plumb, CoM), `oneEuroFilter.ts`, `mediapipeLoader.ts` (`PoseLandmarker` + `ImageSegmenter`, local `./wasm` + CDN, GPU→CPU→Demo), `cameraStream.ts` | M1 | survey_1/2/3 |
| 4 | `CORE-04` | Unified `localStorage` & JSON Backup | `storage.ts` (`velokinetics_state_v1`), quota guard, validated JSON export/import (`Replace`/`Merge`), Rider Profile UI (`ProfileView`) | M1 | survey_2/3 |
| 5 | `S1-HUD-01` | Gym Stand Live HUD | High-contrast dark sports-lab telemetry UI legible at 2–3 m; responsive portrait phone + landscape stand split/stack layout | M2 | survey_2 |
| 6 | `S1-HUD-02` | Camera & Source Controls | Front/rear camera toggle, mirror toggle, pause/reset set, source switcher (`Live Camera` / `Recorded Video` / `Demo Mode`) | M2 | survey_2 |
| 7 | `S1-HUD-03` | Color-Coded Skeleton & Mask | 33-point MediaPipe skeleton with green/yellow/red coaching segments + optional foreground segmentation mask tint | M2 | survey_2 |
| 8 | `S1-HUD-04` | Moving Blue Reference Ghost | Anthropometrically scaled FK blue ghost silhouette (`Track My Phase` & `Tempo Pacer` modes) | M2 | survey_2 |
| 9 | `S1-HUD-05` | Plumb Line, Angle Pills & Load Trail | Live joint angle callout pills, vertical midfoot plumb line with drift (`cm`), velocity/drift-colored load path trail | M2 | survey_2 |
| 10 | `S1-HUD-06` | Audio/Visual In-Zone Cues | In-zone border glow + optional Web Audio API rep/lock-in chime | M2 | survey_2 |
| 11 | `S1-EX-01` | RDL / Hip Hinge | Hip, knee, torso-from-vertical, shin-from-vertical, head alignment, midfoot path, lockout check, tempo ↓/↑, rep score `/100` | M2 | survey_2 |
| 12 | `S1-EX-02` | Back / Goblet Squat | Variant selector, hip/knee depth, shin angle, torso lean, knee tracking, midfoot bar path, rep score `/100` | M2 | survey_2 |
| 13 | `S1-EX-03` | Split Squat / Bulgarian Split Squat | Lead knee/hip depth, lead shin verticality, torso lean, knee tracking, rep score `/100` | M2 | survey_2 |
| 14 | `S1-EX-04` | Step-Up | Concentric-first cycling lower-body ROM, hip/knee drive & lockout control, eccentric tempo, rep score `/100` | M2 | survey_2 |
| 15 | `S1-EX-05` | Leg Press | Seated hip/knee depth, lumbar/pelvic stability, anti-hyperextension lockout guard (`>175°` red fault), rep score `/100` | M2 | survey_2 |
| 16 | `S1-EX-06` | Standing Overhead Press (Front + Side) | Front: L/R elbow symmetry, forearm flare/verticality, bar tilt; Side: bar height above shoulders, torso lean, lumbar arch stability | M2 | survey_2 |
| 17 | `S1-MOB-01` | 4 Cycling Mobility Drills | Hamstring/Toe-Touch, Hip Flexion, Ankle Dorsiflexion, Thoracic/Shoulder Mobility with live ROM gauges & hold-peak capture | M2 | survey_2 |
| 18 | `S1-MOB-02` | Composite Mobility Score → Bike Fit | Weighted `0–100` mobility score & 4 domain sub-scores persisted and auto-fed into Section 2A Bike Fit & Section 2B Aero guardrail | M2, M5 | survey_2/3 |
| 19 | `S1-MIR-01` | Bike-Angle Mirror Profile Loader | Load Road / Gravel / TT-Aero defaults or saved Section 2A Bike Fit targets into live Section 1 HUD | M2, M5 | survey_2/3 |
| 20 | `S1-MIR-02` | Bike-Angle Mirror Live Gauges & Ghost | Color-coded match gauges (`Hip Closed/Open`, `Knee Flex/Ext`, `Torso/Back`, `Shin`, `Shoulder/Elbow`), `Δ°`, Bike Match %, ghost angle guide | M2 | survey_2 |
| 21 | `S1-KIN-01` | Load Calibration | Height (cm), Body Weight (kg), External Load (kg) → auto anthropometric `cmPerPx` + optional 2-point manual calibration override | M2 | survey_2 |
| 22 | `S1-KIN-02` | Vertical Displacement Chart | `@jeremyparkphd`-style `Height (cm)` vs `Time (s)` chart with horizontal landmark lines (`Top/Lockout`, `Bottom`, `Baseline`), shaded green rep drive bands `1, 2, 3`, total reps & avg time | M2 | survey_2 |
| 23 | `S1-KIN-03` | Velocity, Power, VL% & Rep Table | Live & per-rep MCV/PCV (`m/s`), estimated power (`W`), velocity loss (`%`), tempo (`↓/↑`), per-rep breakdown table w/ scores `/100` | M2 | survey_2 |
| 24 | `S1-VID-01` | Recorded Video Upload & Capture | Upload MP4/WebM/MOV or record live clip via `MediaRecorder` (with iOS/Chrome MIME probing) | M2 | survey_2 |
| 25 | `S1-VID-02` | Scrubbable Frame-by-Frame Analysis | Pose extraction with progress/cancel, scrubbable timeline with green rep bands, `0.25x/0.5x/1x` playback, frame step, live telemetry sync | M2 | survey_2 |
| 26 | `S1-PDF-01` | Multi-Page PDF Biomechanics Report | 3-page A4 `jsPDF` download + printable `@media print` modal: KPI cards, verdict, What You Do Well, What to Improve, keyframe snapshot, rep table, displacement + hip/knee/torso/shin charts | M2 | survey_2 |
| 27 | `S1-DEMO-01` | Section 1 Synthetic Demo Engine | Realistic deterministic 33-point minimum-jerk playback across all 7 exercises, 4 mobility drills, Mirror mode, pre-built video clip + `injectFault` toggle | M2 | survey_2 |
| 28 | `BF-01` | Bike Fit Rider Profile | Bike Type (Road/Gravel/TT-Tri), Fit Goal (Comfort/Balanced/Performance-Aero), Crank Length (`160–177.5 mm`), Height/Inseam dynamically adjusting targets | M3 | survey_3 |
| 29 | `BF-02` | Bike Fit Mobility Integration | Auto-import from Section 1 Mobility drills (with "Synced" badge) OR manual `0–100` / 4-domain sliders shifting target ranges | M3, M5 | survey_3 |
| 30 | `BF-03` | Bike Fit Capture Sources | Live camera, uploaded trainer video, or 5 realistic 2-link IK side demo presets + front-view demo preset | M3 | survey_3 |
| 31 | `BF-04` | Multi-Rev Pedal-Stroke Detection | Automated TDC / 3 o'clock / BDC / 9 o'clock phase detection across ≥3 revolutions, auto-side detection, median aggregation & cadence RPM | M3 | survey_3 |
| 32 | `BF-05` | Optional Front-View Knee Tracking | Front-view lateral knee excursion vs Hip→Ankle plumb line (`mm` & valgus/flare badge) | M3 | survey_3 |
| 33 | `BF-06` | Phase 1: TDC Analysis | Closed Hip Angle, Max Knee Flexion + Crank-Length Insight recommendation | M3 | survey_3 |
| 34 | `BF-07` | Phase 2: BDC Analysis | Knee Extension (displays both `30–40°` flex & `140–150°` internal), Open Hip Angle, Ankle Angle & ankling check | M3 | survey_3 |
| 35 | `BF-08` | Phase 3: 3 o'clock Fore-Aft / KOPS | Vertical plumb line from knee to pedal spindle with calibrated `±mm` offset & status | M3 | survey_3 |
| 36 | `BF-09` | Phase 4: Overall Positioning | Back/Torso Angle, Shoulder Angle, Elbow Angle against dynamic target ranges | M3 | survey_3 |
| 37 | `BF-10` | Joint Stability & Center of Mass | Hip/knee/shoulder trajectory loops, vertical hip rocking (`mm`), Winter 2D CoM fore-aft front/rear weight % | M3 | survey_3 |
| 38 | `BF-11` | Priority Adjustments Engine | Priority 1 Saddle Height → 2 Saddle Fore-Aft → 3 Handlebar Height (Stack) → 4 Handlebar Reach with direction & `mm` guidance | M3 | survey_3 |
| 39 | `BF-12` | Visual Target-Range Sliders | Calibrated horizontal gauge bars with green target zone, current pin, directional arrow & `mm` badge | M3 | survey_3 |
| 40 | `BF-13` | Fit Session History | Save named sessions (profile, angles, targets, recommendations, keyframe landmarks) in `localStorage` | M3 | survey_3 |
| 41 | `BF-14` | Before/After Session Compare | Select any 2 saved sessions: angle delta table (`Δ°`) + interactive Opacity Fader & vertical Split Wipe overlay | M3 | survey_3 |
| 42 | `BF-15` | Send Angles to Gym Mode | Exports active Bike Fit targets to `GymBikeAngleProfile` in store + deep-link action to Gym Mirror | M3, M5 | survey_3 |
| 43 | `AE-01` | Front-View Aero Capture Sources | Live front camera, front photo upload, or 3 realistic demo silhouette presets (Road Hoods / Aero Drops / TT Tuck) | M4 | survey_3 |
| 44 | `AE-02` | MediaPipe `ImageSegmenter` Mask | On-device `selfie_segmenter` silhouette segmentation (GPU→CPU fallback), neon cyan overlay, threshold slider & contour | M4 | survey_3 |
| 45 | `AE-03` | 3-Mode Pixel-to-Meter Calibration | Calibrate `m/px` via 700c wheel diameter caliper (`622/678 mm`), shoulder width, or athlete height | M4 | survey_3 |
| 46 | `AE-04` | Frontal Area ($A$) & Zonal Exposure | Calibrated Rider $A$ & Total $A$ ($m^2$, toggleable bike allowance), shoulder width/shrug exposure, arm/elbow width, head/helmet exposure | M4 | survey_3 |
| 47 | `AE-05` | Side-View Aero Posture Analysis | Back/torso angle, back flatness index (`0–100%`), head/helmet gap & tuck score, forearm tilt angle (`°`) + airflow overlay | M4 | survey_3 |
| 48 | `AE-06` | Bike-Fit Hip-Angle Guardrail | Couples Aero torso drop + crank length + Mobility score → `SAFE`/`CAUTION`/`VIOLATION` alert when closed hip drops below safe floor | M4, M5 | survey_3 |
| 49 | `AE-07` | Digital-Twin Front + Side Visual | Live parametric Front silhouette + Side rider SVG updating at 60 fps with Baseline A ghost vs Optimized B | M4 | survey_3 |
| 50 | `AE-08` | 7 "What-If" Aero Sliders | Torso Angle/Stack Drop, Reach/Stem, Bar/Pad Width, Forearm Tilt, Head Tuck & Shrug, Helmet Profile, Skinsuit/Kit Drag Tier | M4 | survey_3 |
| 51 | `AE-09` | Real-Time $C_d A$ & Watts Saved | Deterministic $A$, $C_d$, $C_d A$, $\Delta C_d A$, $P_{\text{aero}}+P_{\text{rr}}$, Watts Saved at `35 / 40 / 45 km/h` + custom speed, editable $\rho, m, C_{rr}$ | M4 | survey_3 |
| 52 | `AE-10` | Race-Distance Time Saved | Exact fixed-power depressed-cubic solver for `20 km / 40 km TT / 90 km 70.3 / 180 km Ironman` (`mm:ss` saved + new speed) | M4 | survey_3 |
| 53 | `AE-11` | A/B Compare & Aero Baselines | Set Current as Baseline A, Swap A/B, 6 quick presets, persist named Aero Baselines in `localStorage` + JSON export/import | M4, M5 | survey_3 |
| 54 | `INT-01` | Cross-Module Integration & Polish | End-to-end navigation, Mobility → Bike Fit → Aero Guardrail sync, Bike Fit → Gym Mirror sync, Profile dashboard & JSON round-trip | M5 | survey_2/3 |
| 55 | `QA-01` | Opaque-Box E2E Test Suite (Tiers 1–4) | Independent Playwright Python E2E suite covering all features on mobile (`390x844`) & desktop (`1280x800`), publishing `TEST_READY.md` | E2E | request |
| 56 | `QA-02` | Final E2E Pass, Tier 5 Adversarial & Push | 100% E2E Tiers 1–4 pass, Tier 5 adversarial hardening, mobile/desktop visual QA, Whole-Project Audit, clean commit & push to `origin/main` | M6 | request |

---

## Milestones

| # | Name | Scope | Dependencies | Exclusive Write Ownership | Status | Sub-Orch Conv ID |
|---|------|-------|--------------|---------------------------|--------|------------------|
| M1 | Foundation, PWA, Vision Core & Persistence | Toolchain, `.gitignore`, PWA manifest/SW/icons, GH Pages workflow, canonical types, `geometry.ts`, `oneEuroFilter.ts`, `mediapipeLoader.ts`, `cameraStream.ts`, `storage.ts`, App shell + common UI + `ProfileView`, unit tests | none | `.gitignore`, `package.json`, `tsconfig.json`, `eslint.config.js`, `vite.config.ts`, `index.html`, `.github/workflows/deploy.yml`, `public/*`, `src/main.tsx`, `src/index.css`, `src/App.tsx`, `src/types/biomechanics.ts`, `src/engine/geometry.ts`, `src/engine/storage.ts`, `src/vision/oneEuroFilter.ts`, `src/vision/mediapipeLoader.ts`, `src/vision/cameraStream.ts`, `src/components/common/*`, `src/components/profile/*`, `tests/unit/geometry.test.ts`, `tests/unit/oneEuroFilter.test.ts`, `tests/unit/storage.test.ts` | DONE (49/49 tests, 5/5 PASS) | `237e8f3da34e99bb3c2ba4ef27372575` |
| M2 | Section 1: Gym HUD, Mobility, Bike-Angle Mirror, Kinematics, Video & PDF | All 7 exercises, 4 mobility drills, Bike-Angle Mirror, Load Kinematics, `@jeremyparkphd` chart, video upload/record/scrubber, 3-page `jsPDF` report, Section 1 Demo Engine, unit tests | M1 | `src/engine/exerciseRules.ts`, `src/engine/mobilityEngine.ts`, `src/engine/kinematicsEngine.ts`, `src/engine/ghostSolver.ts`, `src/engine/gymDemoEngine.ts`, `src/vision/gymCanvasRenderer.ts`, `src/vision/videoAnalyzer.ts`, `src/report/*`, `src/components/gym/*`, `tests/unit/exerciseRules.test.ts`, `tests/unit/kinematicsEngine.test.ts`, `tests/unit/mobilityEngine.test.ts`, `tests/unit/pdfReportGenerator.test.ts` | IN_PROGRESS | `508100099dda79e3fa1de4e913a576b1` |
| M3 | Section 2A: Dynamic Bike Fit | Target-range model, multi-rev pedal-stroke phase detector, 4-phase analysis + KOPS + stability + CoM + front knee tracking, Priority 1–4 adjustments, session history, Before/After Fader & Split Wipe, Send to Gym Mode, 2-link IK Demo, unit tests | M1 | `src/engine/bikeFitTargets.ts`, `src/engine/bikeFitAnalyzer.ts`, `src/engine/bikeFitRecommendations.ts`, `src/engine/bikeFitDemo.ts`, `src/components/bikefit/*`, `tests/unit/bikeFitTargets.test.ts`, `tests/unit/bikeFitAnalyzer.test.ts`, `tests/unit/bikeFitRecommendations.test.ts` | IN_PROGRESS | `1f206a8b657b4d7ec1af628fb3b8e1fa` |
| M4 | Section 2B: Aerodynamic Fit & Digital-Twin Simulator | Front `ImageSegmenter` silhouette + 3-mode calibration + zonal $A$, Side aero posture + Bike Fit Hip Guardrail, Interactive 7-slider Front+Side Digital-Twin SVG + $C_d A$/Watts/Time Saved physics, Aero Demo, unit tests | M1 | `src/engine/aeroSegmentation.ts`, `src/engine/aeroSidePosture.ts`, `src/engine/aeroPhysics.ts`, `src/engine/aeroDemo.ts`, `src/components/aero/*`, `tests/unit/aeroSegmentation.test.ts`, `tests/unit/aeroSidePosture.test.ts`, `tests/unit/aeroPhysics.test.ts` | DONE (28/28 tests, 82/82 browser, 5/5 PASS) | `e187072a7aacc936d5eb5749a10a4134` |
| M5 | Cross-Module Integration & Polish | Wire M2/M3/M4 into `App.tsx` & `ProfileView.tsx`, cross-tab deep links (`Send Angles to Gym Mode`, Mobility sync across 2A & 2B), responsive polish, full unit/lint/build verification | M2, M3, M4 | `src/App.tsx`, `src/components/profile/ProfileView.tsx`, integration fixes as needed | PLANNED | — |
| E2E | E2E Testing Track (Parallel) | Opaque-box requirement-driven Playwright Python E2E harness (`TEST_INFRA.md`, `tests/e2e/*`, Tiers 1–4 across mobile `390x844` & desktop `1280x800`) → publishes `TEST_READY.md` | M1 (can start infra immediately in parallel!) | `TEST_INFRA.md`, `TEST_READY.md`, `tests/e2e/*` | DONE (29 tests/31 runs, 30/30 self-test, 5/5 PASS) | `eefe05de9a08688e517df7bb124b4493` |
| M6 | Final Milestone: E2E Pass, Tier 5 Adversarial & GitHub Push | Phase 1: Tiers 1→2→3→4 100% E2E pass; Phase 2: Tier 5 adversarial challenger hardening; Mobile/Desktop visual QA; Whole-Project Forensic Audit; clean git commit & push to `origin/main` | M5, E2E (`TEST_READY.md`) | Whole project (sequential final gate) | PLANNED | — |

---

## Interface Contracts

All shared types live in **`src/types/biomechanics.ts`** (owned by M1, imported read-only by M2, M3, M4, M5).

### 1. Canonical Pose & Geometry Types (`src/types/biomechanics.ts`)
```ts
export interface Landmark2D {
  x: number; // normalized [0, 1]
  y: number; // normalized [0, 1]
  z?: number;
  visibility: number; // [0, 1]
}

export interface PoseFrame {
  timestampMs: number;
  frameWidth: number;
  frameHeight: number;
  landmarks: Landmark2D[]; // length 33 (MediaPipe Pose indices 0..32)
  worldLandmarks?: Landmark2D[]; // optional 3D meters hip-centered
  source: 'camera' | 'video' | 'demo';
}

export interface AngleBand {
  min: number;
  max: number;
  ideal: number;
}

export type BikeType = 'road' | 'gravel' | 'tt_tri';
export type FitGoal = 'comfort' | 'balanced' | 'performance_aero';
export type HealthStatus = 'green' | 'yellow' | 'red';
```

### 2. Mobility Assessment ↔ Bike Fit & Aero Guardrail Contract
```ts
export interface MobilityDrillResult {
  angleDeg: number;
  score: number; // 0..100
  recordedAt: string; // ISO UTC
}

export interface MobilityProfile {
  source: 'gym_assessment' | 'manual';
  overallScore: number; // 0..100 = round(0.30*ham + 0.30*hip + 0.20*ank + 0.20*thor)
  tier: 'limited' | 'moderate' | 'high'; // <50 limited, 50-74 moderate, >=75 high
  hamstringScore: number; // 0..100
  hipFlexionScore: number; // 0..100
  ankleDorsiScore: number; // 0..100
  thoracicShoulderScore: number; // 0..100
  measuredClosedHipDeg?: number; // optional direct hip-flexion drill angle
  drills?: {
    hamstring?: MobilityDrillResult;
    hipFlexion?: MobilityDrillResult;
    ankleDorsiflexion?: MobilityDrillResult;
    thoracicShoulder?: MobilityDrillResult;
  };
  updatedAt: string;
}
```
- Section 1 (`M2`) saves completed mobility drills via `updateMobilityDrill(store, ...)` which recomputes `overallScore`, `tier`, sets `source = 'gym_assessment'`, and updates `store.riderProfile.mobility` + appends to `store.mobilityAssessments`.
- Section 2A (`M3`) reads `store.riderProfile.mobility` (and allows manual override toggling `source = 'manual'`).
- Section 2B (`M4`) reads `store.riderProfile.mobility.hipFlexionScore` (and active Bike Fit crank length / closed hip) to compute the Safe Closed Hip Floor guardrail.

### 3. Bike Fit (`M3`) → Gym Bike-Angle Mirror (`M2`) Contract
```ts
export interface GymBikeAngleProfile {
  id: string; // 'default_road' | 'default_gravel' | 'default_tt' | fitSession.id
  sourceSessionId?: string;
  label: string; // e.g. "Road — Balanced"
  bikeType: BikeType;
  updatedAt: string;
  targets: {
    hipClosedDeg: AngleBand;           // TDC closed hip angle
    hipOpenDeg: AngleBand;             // BDC open hip angle
    kneeFlexionTdcDeg: AngleBand;      // TDC cycling knee flexion (180 - internal)
    kneeExtensionBdcFlexDeg: AngleBand;// BDC cycling knee flexion (30-40 deg)
    kneeExtensionBdcIntDeg: AngleBand; // BDC internal knee angle (140-150 deg)
    torsoBackAngleDeg: AngleBand;      // Angle above horizontal (Road ~42, Gravel ~46, TT ~18)
    shinAngleDeg: AngleBand;           // Reference shin angle from vertical
    shoulderAngleDeg: AngleBand;       // Hip-Shoulder-Elbow
    elbowAngleDeg: AngleBand;          // Shoulder-Elbow-Wrist
  };
}
```
- Built-in defaults (`default_road`, `default_gravel`, `default_tt`) are always seeded by `storage.ts`.
- Clicking **"Send Angles to Gym Mode"** in Section 2A (`M3`) upserts a `GymBikeAngleProfile` into `store.gymBikeTargets`, sets `store.activeMirrorTargetId = profile.id`, and calls `onNavigateToGymMirror?.(profile.id)`.

### 4. Unified Persistence Store (`src/engine/storage.ts`, key `velokinetics_state_v1`)
```ts
export const STORAGE_KEY = 'velokinetics_state_v1';
export const SCHEMA_VERSION = 1;

export interface RiderProfile {
  name: string;
  heightCm: number;          // default 178
  bodyWeightKg: number;      // default 72
  bikeWeightKg: number;      // default 8
  inseamCm: number;          // default 83
  shoulderWidthCm: number;   // default 42
  crankLengthMm: number;     // default 170
  preferredBikeType: BikeType;
  fitGoal: FitGoal;
  mobility: MobilityProfile;
}

export interface VeloKineticsStore {
  schemaVersion: 1;
  updatedAt: string;
  riderProfile: RiderProfile;
  mobilityAssessments: MobilityProfile[];
  gymWorkouts: SavedGymWorkout[];
  bikeFitSessions: BikeFitSession[];
  gymBikeTargets: GymBikeAngleProfile[];
  activeMirrorTargetId: string;
  aeroBaselines: AeroBaselineSession[];
  preferences: UserPreferences;
}
```
- `exportStoreJson(store)` returns pretty JSON `{ app: 'VeloKinetics', exportedAt, ...store }`.
- `importStoreJson(rawJson, currentStore, mode: 'replace' | 'merge')` validates schema version & required fields, never mutates or wipes existing data on error, and returns `{ ok: true, store } | { ok: false, error: string }`.

### 5. Top-Level Tab Props Contract (`src/App.tsx` ↔ M2/M3/M4 Views)
Each tab component receives clean props so M2/M3/M4 can be built independently and wired seamlessly in M5:
```ts
export interface ModuleViewProps {
  store: VeloKineticsStore;
  onUpdateStore: (updater: (prev: VeloKineticsStore) => VeloKineticsStore) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onNavigateTab: (tab: AppTab, context?: { mirrorTargetId?: string; subMode?: string }) => void;
}
```
- `AppTab = 'gym' | 'bikefit' | 'aero' | 'profile'`
- Tab components exported at fixed paths:
  - `src/components/gym/GymView.tsx` (named export `GymView`)
  - `src/components/bikefit/BikeFitView.tsx` (named export `BikeFitView`)
  - `src/components/aero/AeroView.tsx` (named export `AeroView`)
  - `src/components/profile/ProfileView.tsx` (named export `ProfileView`)

---

## Code Layout

```text
velokinetics/
├── .github/workflows/deploy.yml
├── .gitignore                        # Excludes .agents/, node_modules/, dist/, *.local
├── index.html
├── package.json
├── tsconfig.json
├── eslint.config.js
├── vite.config.ts                    # base: './', react(), tailwindcss(), vitest
├── PROJECT.md
├── TEST_INFRA.md                     # Created by E2E Track
├── TEST_READY.md                     # Published by E2E Track
├── public/
│   ├── manifest.webmanifest
│   ├── sw.js
│   ├── favicon.svg
│   ├── icons/
│   │   ├── icon-192.png
│   │   ├── icon-512.png
│   │   ├── icon-512-maskable.png
│   │   └── apple-touch-icon.png
│   └── wasm/                         # Static copy of @mediapipe/tasks-vision/wasm/*
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css
│   ├── types/biomechanics.ts
│   ├── engine/
│   │   ├── geometry.ts               # M1
│   │   ├── storage.ts                # M1
│   │   ├── exerciseRules.ts          # M2
│   │   ├── mobilityEngine.ts         # M2
│   │   ├── kinematicsEngine.ts       # M2
│   │   ├── ghostSolver.ts            # M2
│   │   ├── gymDemoEngine.ts          # M2
│   │   ├── bikeFitTargets.ts         # M3
│   │   ├── bikeFitAnalyzer.ts        # M3
│   │   ├── bikeFitRecommendations.ts # M3
│   │   ├── bikeFitDemo.ts            # M3
│   │   ├── aeroSegmentation.ts       # M4
│   │   ├── aeroSidePosture.ts        # M4
│   │   ├── aeroPhysics.ts            # M4
│   │   └── aeroDemo.ts               # M4
│   ├── vision/
│   │   ├── oneEuroFilter.ts          # M1
│   │   ├── mediapipeLoader.ts        # M1
│   │   ├── cameraStream.ts           # M1
│   │   ├── gymCanvasRenderer.ts      # M2
│   │   └── videoAnalyzer.ts          # M2
│   ├── report/
│   │   ├── chartCanvasRenderer.ts    # M2
│   │   └── pdfReportGenerator.ts     # M2
│   └── components/
│       ├── common/                   # M1
│       ├── profile/                  # M1 / M5
│       ├── gym/                      # M2
│       ├── bikefit/                  # M3
│       └── aero/                     # M4
└── tests/
    ├── unit/                         # Vitest unit tests (M1–M4)
    └── e2e/                          # Python Playwright E2E suite (E2E Track)
```

## Canonical Commands
- Typecheck: `npm run typecheck` (`tsc --noEmit`)
- Lint: `npm run lint` (`eslint .`)
- Unit Tests: `npm test` (`vitest run`)
- Production Build: `npm run build` (`tsc --noEmit && vite build`)
- E2E QA: `npm run qa` (`python3 tests/e2e/run_e2e.py`)

## Survey Artifact References (Read-Only for Workers/Explorers)
- `/home/antigravity/tprzemek/velokinetics/.agents/teamwork/ORIGINAL_REQUEST.md`
- `/home/antigravity/tprzemek/velokinetics/.agents/teamwork/explorer_survey_1/handoff.md`
- `/home/antigravity/tprzemek/velokinetics/.agents/teamwork/explorer_survey_2/handoff.md`
- `/home/antigravity/tprzemek/velokinetics/.agents/teamwork/explorer_survey_3/handoff.md`
