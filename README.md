# VeloKinetics — Mobile Cycling Biomechanics, Gym Kinematics, Bike Fit & Aero PWA

A standalone, mobile-first cycling biomechanics Progressive Web App (PWA) running on-device MediaPipe computer vision (`PoseLandmarker` + `ImageSegmenter`) with zero server dependency and full offline-capable UI.

## Features

### 1. Gym Strength, Mobility & Bike-Angle Mirror
- **Gym Stand Live HUD**: High-contrast dark sports-lab telemetry legible from 2–3 m on a phone stand, with portrait phone and landscape stand split layouts, front/rear camera switching, mirror toggle, and optional audio/visual in-zone cues.
- **Color-Coded Skeleton & Blue Reference Ghost**: 33-landmark MediaPipe skeleton with green/yellow/red coaching segments, moving anthropometrically scaled blue reference ghost (`Track My Phase` & `Tempo Pacer`), vertical midfoot plumb line, and load-path trail.
- **Exercise & Cycling Mobility Library**:
  - Romanian Deadlift (RDL) / Hip Hinge
  - Back & Goblet Squat
  - Split Squat & Bulgarian Split Squat
  - Step-Up & Leg Press (with anti-hyperextension guard)
  - Standing Overhead Press (Front + Side views)
  - 4 Cycling Mobility Drills (Hamstring/Toe-Touch, Hip Flexion, Ankle Dorsiflexion, Thoracic/Shoulder) that compute a composite `0–100` mobility score synced directly into Bike Fit and Aero Fit.
- **Bike-Angle Mirror Mode**: Imports saved Road, Gravel, or TT/Tri Bike Fit targets into the gym HUD so you can recreate exact cycling hip, knee, shin, torso, shoulder, and elbow angles under load.
- **Load Kinematics & Rep Analytics**: Calibrated from Height (`cm`), Body Weight (`kg`), and External Load (`kg`) (plus optional 2-point manual calibration) to compute vertical displacement (`Height` vs. `Time` with shaded green rep-drive bands), mean/peak concentric velocity (`m/s`), estimated power (`W`), velocity loss (`%`), eccentric/concentric tempo (`↓ / ↑ s`), and rep-by-rep scores (`/100`).
- **Recorded Video Analysis & 3-Page PDF Report**: Upload or record clips, scrub frame-by-frame with live telemetry sync, and export a 3-page A4 biomechanics PDF report (KPI summary, verdict, strengths, improvements, rep breakdown table, and time-series angle/displacement charts).

### 2. Dynamic Bike Fit (4-Phase Pedal Stroke)
- **Rider Profile & Mobility Integration**: Tailors target ranges by discipline (Road, Gravel, TT/Tri), fit goal (Comfort, Balanced, Performance/Aero), crank length, and synced or manual mobility profile.
- **Automated 4-Phase Pedal Analysis**:
  - **Top of Pedal Stroke (TDC)**: Closed hip angle, max knee flexion, and crank-length insight.
  - **Bottom of Pedal Stroke (BDC)**: Knee extension (flexion & internal angles), open hip angle, and ankle angle.
  - **Front of Pedal Stroke (3 o'clock)**: Fore-aft / KOPS plumb alignment (`±mm`).
  - **Overall Positioning**: Torso/back, shoulder, and elbow angles, hip/knee/shoulder trajectory stability (vertical hip rocking), Center of Mass weight distribution, plus optional Front-View lateral knee tracking.
- **Priority Adjustments, Compare & Gym Sync**: Ordered adjustments (Saddle Height → Fore-Aft → Handlebar Stack → Handlebar Reach) with visual target-range sliders and `mm` guidance, Before/After session compare (Opacity Fader & Split Wipe + `Δ°` table), and one-tap **Send Angles to Gym Mode**.

### 3. Aerodynamic Fit & Digital-Twin Simulator
- **Front-View Silhouette Segmentation ($A$ in $\text{m}^2$)**: On-device `ImageSegmenter` with 3-mode calibration (700c wheel caliper, shoulder width, or height) computing projected frontal area ($A$), shoulder shrug, arm/elbow width, and head/helmet exposure.
- **Side-View Aero Posture & Hip Guardrail**: Evaluates torso angle, back flatness index, helmet gap, and forearm tilt while enforcing a Bike-Fit hip-impingement guardrail (`SAFE` / `CAUTION` / `VIOLATION`) coupled to mobility and crank length.
- **Interactive Digital-Twin Simulator**: Live front + side parametric rider visual with 7 posture & kit sliders computing real-time $C_d A$, $\Delta C_d A$, watts saved at `35 / 40 / 45 km/h` (or custom speed), race-distance time saved (`20 km`, `40 km TT`, `90 km 70.3`, `180 km Ironman`), and A/B baseline comparison.

## Install on Your Phone

Open the live GitHub Pages URL (`https://tprzemek.github.io/velokinetics/`):
- **iPhone (Safari):** Tap **Share → Add to Home Screen**
- **Android (Chrome):** Tap **Menu → Install App / Add to Home screen**

## Development

```bash
npm install
npm run dev        # Start local dev server
npm run typecheck  # TypeScript check
npm run lint       # ESLint check
npm test           # Vitest unit tests
npm run build      # Production build (dist/)
npm run qa         # Playwright E2E QA suite (mobile + desktop)
```
