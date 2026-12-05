import type {
  AnalyzedGymFrame,
  AnalyzedGymSession,
  ExerciseOrMobilityId,
  FacingDir,
  GymBikeAngleProfile,
  GymCalibration,
  GymSeriesPoint,
  Landmark2D,
  MobilityDrillId,
  PoseFrame,
  RepSummary,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  clamp,
  detectActiveSide,
  detectFacingDir,
  lerp,
} from './geometry';
import {
  EXERCISE_CONFIGS,
  RepStateMachine,
  computeGymFrameAngles,
  evaluateFrameHealth,
  generateCoachingFeedback,
  isExerciseId,
} from './exerciseRules';
import {
  calibrateCmPerPxFromLandmarks,
  computeGymSetSummary,
  computeKinematicDerivatives,
  computeLoadHeightCm,
  computeVelocityLossPct,
  enrichRepKinematics,
  extractLoadPointNorm,
} from './kinematicsEngine';
import {
  MOBILITY_DRILL_CONFIGS,
  evaluateMobilityFrame,
  isMobilityDrillId,
} from './mobilityEngine';

const DEG = Math.PI / 180;

export interface DemoOptions {
  heightCm?: number;
  bodyWeightKg?: number;
  externalLoadKg?: number;
  frameWidth?: number;
  frameHeight?: number;
  facingDir?: FacingDir;
  injectFault?: boolean;
  totalReps?: number;
  loop?: boolean;
  mirrorTarget?: GymBikeAngleProfile;
  mirrorPosturePhase?: 'tdc' | 'bdc';
}

export interface DemoRepScheduleEntry {
  repIndex: number;
  startSec: number;
  move1EndSec: number;
  holdEndSec: number;
  move2EndSec: number;
  endSec: number;
  eccentricSec: number;
  concentricSec: number;
}

export function minimumJerk(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * c * (10 + c * (-15 + 6 * c));
}

export function buildDemoRepSchedule(
  totalReps = 5,
  concentricFirst = false
): {
  reps: DemoRepScheduleEntry[];
  totalDurationSec: number;
} {
  const count = Math.max(1, Math.min(20, Math.round(totalReps)));
  const reps: DemoRepScheduleEntry[] = [];
  let cursor = 0;

  for (let r = 0; r < count; r += 1) {
    const tPauseStart = 0.45;
    const tEcc = 2.1 + 0.05 * r;
    const tPauseMid = 0.25;
    const tCon = 0.85 * (1 + 0.045 * r);

    const startSec = cursor + tPauseStart;
    const move1Dur = concentricFirst ? tCon : tEcc;
    const move2Dur = concentricFirst ? tEcc : tCon;
    const move1EndSec = startSec + move1Dur;
    const holdEndSec = move1EndSec + tPauseMid;
    const move2EndSec = holdEndSec + move2Dur;
    const endSec = move2EndSec;

    reps.push({
      repIndex: r,
      startSec,
      move1EndSec,
      holdEndSec,
      move2EndSec,
      endSec,
      eccentricSec: tEcc,
      concentricSec: tCon,
    });
    cursor = endSec;
  }

  const totalDurationSec = cursor + 0.55;
  return { reps, totalDurationSec };
}

interface CmPoint {
  x: number;
  y: number;
  z?: number;
}

interface AnthropoCm {
  ankleH: number;
  shin: number;
  thigh: number;
  torso: number;
  upperArm: number;
  forearm: number;
  neck: number;
  foot: number;
  shoulderW: number;
  hipW: number;
}

function getAnthropoCm(heightCm: number): AnthropoCm {
  const h = Number.isFinite(heightCm) && heightCm > 100 ? heightCm : 178;
  return {
    ankleH: 0.039 * h,
    shin: 0.246 * h,
    thigh: 0.245 * h,
    torso: 0.288 * h,
    upperArm: 0.186 * h,
    forearm: 0.146 * h,
    neck: 0.115 * h,
    foot: 0.152 * h,
    shoulderW: 0.236 * h,
    hipW: 0.175 * h,
  };
}

interface SideBodyCm {
  ankle: CmPoint;
  heel: CmPoint;
  footIndex: CmPoint;
  knee: CmPoint;
  hip: CmPoint;
  shoulder: CmPoint;
  ear: CmPoint;
  nose: CmPoint;
  elbow: CmPoint;
  wrist: CmPoint;
  farKnee?: CmPoint;
  farAnkle?: CmPoint;
  farHeel?: CmPoint;
  farFootIndex?: CmPoint;
}

function solveTwoLinkCm(
  shoulder: CmPoint,
  wrist: CmPoint,
  l1: number,
  l2: number,
  bendSignX: number,
  bendSignY = -0.35
): CmPoint {
  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const rawDist = Math.hypot(dx, dy);
  const minD = Math.abs(l1 - l2) + 0.05;
  const maxD = Math.max(minD + 0.05, l1 + l2 - 0.05);
  const dist = clamp(rawDist, minD, maxD);

  if (rawDist < 1e-4) {
    return { x: shoulder.x + bendSignX * l1 * 0.5, y: shoulder.y - l1 * 0.86 };
  }

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const midX = shoulder.x + a * ux;
  const midY = shoulder.y + a * uy;

  const c1: CmPoint = { x: midX - h * uy, y: midY + h * ux };
  const c2: CmPoint = { x: midX + h * uy, y: midY - h * ux };

  const s1 = (c1.x - midX) * bendSignX + (c1.y - midY) * bendSignY;
  const s2 = (c2.x - midX) * bendSignX + (c2.y - midY) * bendSignY;
  return s1 >= s2 ? c1 : c2;
}

function projectSideBodyToPoseFrame(
  body: SideBodyCm,
  heightCm: number,
  frameWidth: number,
  frameHeight: number,
  facingDir: FacingDir,
  timestampMs: number
): PoseFrame {
  const pxPerCm = (frameHeight * 0.64) / heightCm;
  const floorYNorm = 0.9;
  const originXNorm = 0.5;

  const toNorm = (pt: CmPoint, vis: number, zMeters: number): Landmark2D => ({
    x: originXNorm + (pt.x * pxPerCm) / frameWidth,
    y: floorYNorm - (pt.y * pxPerCm) / frameHeight,
    z: zMeters,
    visibility: vis,
  });

  const farOffset = (pt: CmPoint, dxCm = -1.6, dyCm = 0.8): CmPoint => ({
    x: pt.x + dxCm * facingDir,
    y: pt.y + dyCm,
  });

  const lms: Landmark2D[] = new Array(33);
  const activeVis = 0.97;
  const farVis = 0.86;

  // Active side is right when facingDir === 1, left when facingDir === -1?
  // Always keep RIGHT side as the primary high-vis side (0.97) and LEFT as far side (0.86)
  // so detectActiveSide deterministically selects 'right' across both facingDir +1 and -1!
  const headCenter = body.nose;
  const earNear = body.ear;
  const earFar = farOffset(body.ear, -1.2, 0.4);
  const eyeNear: CmPoint = { x: lerp(body.ear.x, body.nose.x, 0.55), y: body.ear.y + 1.5 };
  const eyeFar = farOffset(eyeNear, -0.8, 0.3);
  const mouthNear: CmPoint = { x: lerp(body.ear.x, body.nose.x, 0.65), y: body.nose.y - 3.5 };
  const mouthFar = farOffset(mouthNear, -0.8, 0.2);

  const rSh = body.shoulder;
  const lSh = farOffset(body.shoulder, -2.0, 0.6);
  const rEl = body.elbow;
  const lEl = farOffset(body.elbow, -2.0, 0.6);
  const rWr = body.wrist;
  const lWr = farOffset(body.wrist, -2.0, 0.6);
  const rHip = body.hip;
  const lHip = farOffset(body.hip, -2.0, 0.5);
  const rKn = body.knee;
  const lKn = body.farKnee ?? farOffset(body.knee, -2.0, 0.6);
  const rAnk = body.ankle;
  const lAnk = body.farAnkle ?? farOffset(body.ankle, -2.0, 0.5);
  const rHeel = body.heel;
  const lHeel = body.farHeel ?? farOffset(body.heel, -2.0, 0.4);
  const rFoot = body.footIndex;
  const lFoot = body.farFootIndex ?? farOffset(body.footIndex, -2.0, 0.4);

  const handTip = (wr: CmPoint, el: CmPoint): CmPoint => {
    const dx = wr.x - el.x;
    const dy = wr.y - el.y;
    const mag = Math.max(Math.hypot(dx, dy), 1e-3);
    return { x: wr.x + (dx / mag) * 6, y: wr.y + (dy / mag) * 6 };
  };
  const rTip = handTip(rWr, rEl);
  const lTip = handTip(lWr, lEl);

  lms[POSE_LANDMARKS.NOSE] = toNorm(headCenter, activeVis, -0.04);
  lms[POSE_LANDMARKS.LEFT_EYE_INNER] = toNorm(eyeFar, farVis, 0.03);
  lms[POSE_LANDMARKS.LEFT_EYE] = toNorm(eyeFar, farVis, 0.04);
  lms[POSE_LANDMARKS.LEFT_EYE_OUTER] = toNorm(eyeFar, farVis, 0.05);
  lms[POSE_LANDMARKS.RIGHT_EYE_INNER] = toNorm(eyeNear, activeVis, -0.05);
  lms[POSE_LANDMARKS.RIGHT_EYE] = toNorm(eyeNear, activeVis, -0.06);
  lms[POSE_LANDMARKS.RIGHT_EYE_OUTER] = toNorm(eyeNear, activeVis, -0.07);
  lms[POSE_LANDMARKS.LEFT_EAR] = toNorm(earFar, farVis, 0.08);
  lms[POSE_LANDMARKS.RIGHT_EAR] = toNorm(earNear, activeVis, -0.08);
  lms[POSE_LANDMARKS.MOUTH_LEFT] = toNorm(mouthFar, farVis, 0.03);
  lms[POSE_LANDMARKS.MOUTH_RIGHT] = toNorm(mouthNear, activeVis, -0.04);

  lms[POSE_LANDMARKS.LEFT_SHOULDER] = toNorm(lSh, farVis, 0.14);
  lms[POSE_LANDMARKS.RIGHT_SHOULDER] = toNorm(rSh, activeVis, -0.14);
  lms[POSE_LANDMARKS.LEFT_ELBOW] = toNorm(lEl, farVis, 0.16);
  lms[POSE_LANDMARKS.RIGHT_ELBOW] = toNorm(rEl, activeVis, -0.16);
  lms[POSE_LANDMARKS.LEFT_WRIST] = toNorm(lWr, farVis, 0.16);
  lms[POSE_LANDMARKS.RIGHT_WRIST] = toNorm(rWr, activeVis, -0.16);
  lms[POSE_LANDMARKS.LEFT_PINKY] = toNorm(lTip, farVis, 0.17);
  lms[POSE_LANDMARKS.RIGHT_PINKY] = toNorm(rTip, activeVis, -0.17);
  lms[POSE_LANDMARKS.LEFT_INDEX] = toNorm(lTip, farVis, 0.16);
  lms[POSE_LANDMARKS.RIGHT_INDEX] = toNorm(rTip, activeVis, -0.16);
  lms[POSE_LANDMARKS.LEFT_THUMB] = toNorm(lTip, farVis, 0.15);
  lms[POSE_LANDMARKS.RIGHT_THUMB] = toNorm(rTip, activeVis, -0.15);

  lms[POSE_LANDMARKS.LEFT_HIP] = toNorm(lHip, farVis, 0.11);
  lms[POSE_LANDMARKS.RIGHT_HIP] = toNorm(rHip, activeVis, -0.11);
  lms[POSE_LANDMARKS.LEFT_KNEE] = toNorm(lKn, farVis, 0.11);
  lms[POSE_LANDMARKS.RIGHT_KNEE] = toNorm(rKn, activeVis, -0.11);
  lms[POSE_LANDMARKS.LEFT_ANKLE] = toNorm(lAnk, farVis, 0.11);
  lms[POSE_LANDMARKS.RIGHT_ANKLE] = toNorm(rAnk, activeVis, -0.11);
  lms[POSE_LANDMARKS.LEFT_HEEL] = toNorm(lHeel, farVis, 0.11);
  lms[POSE_LANDMARKS.RIGHT_HEEL] = toNorm(rHeel, activeVis, -0.11);
  lms[POSE_LANDMARKS.LEFT_FOOT_INDEX] = toNorm(lFoot, farVis, 0.11);
  lms[POSE_LANDMARKS.RIGHT_FOOT_INDEX] = toNorm(rFoot, activeVis, -0.11);

  const hipMidX = 0.5 * (rHip.x + lHip.x);
  const hipMidY = 0.5 * (rHip.y + lHip.y);
  const worldLandmarks: Landmark2D[] = lms.map((lm) => {
    const xCm = ((lm.x - originXNorm) * frameWidth) / pxPerCm;
    const yCm = ((floorYNorm - lm.y) * frameHeight) / pxPerCm;
    return {
      x: (xCm - hipMidX) / 100,
      y: -(yCm - hipMidY) / 100,
      z: lm.z ?? 0,
      visibility: lm.visibility,
    };
  });

  return {
    timestampMs,
    frameWidth,
    frameHeight,
    landmarks: lms,
    worldLandmarks,
    source: 'demo',
  };
}

function buildStandingSideBody(
  anth: AnthropoCm,
  facingDir: FacingDir,
  params: {
    shinDeg: number;
    kneeDeg: number;
    torsoSignedDeg: number;
    neckOffsetDeg?: number;
    ankleLiftCm?: number;
    heelLiftCm?: number;
    ankleShiftXCm?: number;
  }
): SideBodyCm {
  const d = facingDir;
  const ankleShiftX = params.ankleShiftXCm ?? 0;
  const ankleY = anth.ankleH + (params.ankleLiftCm ?? 0);
  const heelY = Math.max(0, params.heelLiftCm ?? 0);
  const footY = params.ankleLiftCm ?? 0;

  const ankle: CmPoint = { x: ankleShiftX, y: ankleY };
  const heel: CmPoint = { x: ankleShiftX - 0.35 * anth.foot * d, y: heelY };
  const footIndex: CmPoint = { x: ankleShiftX + 0.65 * anth.foot * d, y: footY };

  const shinRad = params.shinDeg * DEG;
  const thighBackDeg = clamp(180 - params.kneeDeg - params.shinDeg, -20, 120);
  const thighRad = thighBackDeg * DEG;
  const torsoRad = params.torsoSignedDeg * DEG;
  const neckRad = (params.torsoSignedDeg + (params.neckOffsetDeg ?? 0)) * DEG;

  const knee: CmPoint = {
    x: ankle.x + d * anth.shin * Math.sin(shinRad),
    y: ankle.y + anth.shin * Math.cos(shinRad),
  };
  const hip: CmPoint = {
    x: knee.x - d * anth.thigh * Math.sin(thighRad),
    y: knee.y + anth.thigh * Math.cos(thighRad),
  };
  const shoulder: CmPoint = {
    x: hip.x + d * anth.torso * Math.sin(torsoRad),
    y: hip.y + anth.torso * Math.cos(torsoRad),
  };
  const ear: CmPoint = {
    x: shoulder.x + d * anth.neck * Math.sin(neckRad),
    y: shoulder.y + anth.neck * Math.cos(neckRad),
  };
  const nose: CmPoint = {
    x: ear.x + d * 9 * Math.cos(neckRad),
    y: ear.y - 9 * Math.sin(neckRad) - 1,
  };

  // Default hanging arm
  const wrist: CmPoint = {
    x: shoulder.x,
    y: shoulder.y - 0.96 * (anth.upperArm + anth.forearm),
  };
  const elbow: CmPoint = {
    x: shoulder.x - d * 1.5,
    y: shoulder.y - 0.52 * (anth.upperArm + anth.forearm),
  };

  return { ankle, heel, footIndex, knee, hip, shoulder, ear, nose, elbow, wrist };
}

function evaluateRepSchedulePhase(
  timeSec: number,
  totalReps: number,
  concentricFirst: boolean,
  loop: boolean
): { phi: number; repIndex: number } {
  const { reps, totalDurationSec } = buildDemoRepSchedule(totalReps, concentricFirst);
  const t = loop ? ((timeSec % totalDurationSec) + totalDurationSec) % totalDurationSec : clamp(timeSec, 0, totalDurationSec);

  for (let i = 0; i < reps.length; i += 1) {
    const rep = reps[i];
    if (t < rep.startSec) {
      return { phi: 0, repIndex: i };
    }
    if (t <= rep.move1EndSec) {
      const u = (t - rep.startSec) / Math.max(rep.move1EndSec - rep.startSec, 1e-4);
      return { phi: minimumJerk(u), repIndex: i };
    }
    if (t <= rep.holdEndSec) {
      return { phi: 1, repIndex: i };
    }
    if (t <= rep.move2EndSec) {
      const u = (t - rep.holdEndSec) / Math.max(rep.move2EndSec - rep.holdEndSec, 1e-4);
      return { phi: 1 - minimumJerk(u), repIndex: i };
    }
  }
  return { phi: 0, repIndex: Math.max(0, reps.length - 1) };
}

function evaluateMobilityPhase(timeSec: number, loop: boolean): number {
  const cycle = 7.0;
  const t = loop ? ((timeSec % cycle) + cycle) % cycle : clamp(timeSec, 0, cycle);
  if (t < 1.5) return minimumJerk(t / 1.5);
  if (t <= 5.5) return 1;
  return 1 - minimumJerk((t - 5.5) / 1.5);
}

// ============================================================================
// Front-View Standing OHP Synthetic Generator
// ============================================================================

function generateFrontOhpFrame(
  phi: number,
  repIndex: number,
  anth: AnthropoCm,
  heightCm: number,
  frameWidth: number,
  frameHeight: number,
  injectFault: boolean,
  timestampMs: number
): PoseFrame {
  const pxPerCm = (frameHeight * 0.64) / heightCm;
  const floorYNorm = 0.9;
  const originXNorm = 0.5;

  const toNorm = (xCm: number, yCm: number, zM = 0): Landmark2D => ({
    x: originXNorm + (xCm * pxPerCm) / frameWidth,
    y: floorYNorm - (yCm * pxPerCm) / frameHeight,
    z: zM,
    visibility: 0.97,
  });

  const halfHip = anth.hipW * 0.5;
  const halfSh = anth.shoulderW * 0.5;
  const ankleY = anth.ankleH;
  const kneeY = ankleY + anth.shin;
  const hipY = kneeY + anth.thigh;
  const shY = hipY + anth.torso;
  const earY = shY + anth.neck;
  const noseY = earY - 1;

  const isFatigueRep = !injectFault && repIndex >= 3;
  // Use elbow angle targets to construct exact forearm/upper-arm kinematics!
  const targetElbR = lerp(72, isFatigueRep ? 174 : 175, phi);
  const targetElbL = injectFault
    ? lerp(72, 144, phi) // >20 deg lag on left elbow (>12 deg RED asymmetry!)
    : lerp(72, isFatigueRep ? 170 : 175, phi);

  const buildArm = (sideSign: -1 | 1, elbowDeg: number, flareExtraDeg: number, wristYOffsetCm: number) => {
    const sh: CmPoint = { x: sideSign * halfSh, y: shY };
    const l1 = anth.upperArm;
    const l2 = anth.forearm;
    // Reach distance from shoulder to wrist for exact elbowDeg via Law of Cosines
    const reach = Math.sqrt(
      Math.max(1, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(elbowDeg * DEG))
    );
    const gripHalfX = halfSh * 1.15;
    // Forearm angle from vertical = flareDeg outward
    const targetFlare = injectFault && sideSign === -1 ? 21 : isFatigueRep ? 6 : 2.5;
    const flareDeg = lerp(2.5, targetFlare, phi) + flareExtraDeg;
    const flareRad = flareDeg * DEG;
    // Place elbow so forearm goes up & outward at flareDeg, and upper arm connects shoulder->elbow
    // Solve directly: elbow = (sh.x + sideSign*dx1, sh.y + dy1), wrist = (elbow.x + sideSign*l2*sin(flare), elbow.y + l2*cos(flare))
    // Angle at elbow between (sh - el) and (wr - el) equals elbowDeg!
    const forearmDirX = sideSign * Math.sin(flareRad);
    const forearmDirY = Math.cos(flareRad);
    // Rotate forearmDir by (180 - elbowDeg) inward toward torso to get (el -> sh), wait:
    // vector u = (sh - el) / l1, vector v = (wr - el) / l2, dot(u, v) = cos(elbowDeg)
    // Angle of v from +y is sideSign * flareRad. Angle of u from +y is sideSign * (flareRad - elbowDeg)
    const uFromUpRad = sideSign * (flareRad - elbowDeg * DEG);
    const uX = Math.sin(uFromUpRad);
    const uY = Math.cos(uFromUpRad);
    // sh - el = l1 * u  =>  el = sh - l1 * u
    const el: CmPoint = {
      x: sh.x - l1 * uX,
      y: sh.y - l1 * uY,
    };
    const wr: CmPoint = {
      x: el.x + l2 * forearmDirX,
      y: el.y + l2 * forearmDirY + wristYOffsetCm,
    };
    void reach;
    void gripHalfX;
    return { sh, el, wr };
  };

  // In fault mode, add noticeable bar tilt (>8 deg) via vertical wrist offset on left
  const leftArm = buildArm(-1, targetElbL, 0, injectFault ? -8 * phi : 0);
  const rightArm = buildArm(1, targetElbR, 0, injectFault ? 4 * phi : 0);

  const lms: Landmark2D[] = new Array(33);
  lms[POSE_LANDMARKS.NOSE] = toNorm(0, noseY, -0.05);
  lms[POSE_LANDMARKS.LEFT_EYE_INNER] = toNorm(-2.2, noseY + 2, -0.04);
  lms[POSE_LANDMARKS.LEFT_EYE] = toNorm(-3.2, noseY + 2, -0.04);
  lms[POSE_LANDMARKS.LEFT_EYE_OUTER] = toNorm(-4.2, noseY + 2, -0.03);
  lms[POSE_LANDMARKS.RIGHT_EYE_INNER] = toNorm(2.2, noseY + 2, -0.04);
  lms[POSE_LANDMARKS.RIGHT_EYE] = toNorm(3.2, noseY + 2, -0.04);
  lms[POSE_LANDMARKS.RIGHT_EYE_OUTER] = toNorm(4.2, noseY + 2, -0.03);
  lms[POSE_LANDMARKS.LEFT_EAR] = toNorm(-7.5, earY, 0);
  lms[POSE_LANDMARKS.RIGHT_EAR] = toNorm(7.5, earY, 0);
  lms[POSE_LANDMARKS.MOUTH_LEFT] = toNorm(-2.5, noseY - 3, -0.04);
  lms[POSE_LANDMARKS.MOUTH_RIGHT] = toNorm(2.5, noseY - 3, -0.04);

  lms[POSE_LANDMARKS.LEFT_SHOULDER] = toNorm(leftArm.sh.x, leftArm.sh.y, 0);
  lms[POSE_LANDMARKS.RIGHT_SHOULDER] = toNorm(rightArm.sh.x, rightArm.sh.y, 0);
  lms[POSE_LANDMARKS.LEFT_ELBOW] = toNorm(leftArm.el.x, leftArm.el.y, -0.05);
  lms[POSE_LANDMARKS.RIGHT_ELBOW] = toNorm(rightArm.el.x, rightArm.el.y, -0.05);
  lms[POSE_LANDMARKS.LEFT_WRIST] = toNorm(leftArm.wr.x, leftArm.wr.y, -0.05);
  lms[POSE_LANDMARKS.RIGHT_WRIST] = toNorm(rightArm.wr.x, rightArm.wr.y, -0.05);

  lms[POSE_LANDMARKS.LEFT_PINKY] = toNorm(leftArm.wr.x - 2, leftArm.wr.y + 4, -0.05);
  lms[POSE_LANDMARKS.RIGHT_PINKY] = toNorm(rightArm.wr.x + 2, rightArm.wr.y + 4, -0.05);
  lms[POSE_LANDMARKS.LEFT_INDEX] = toNorm(leftArm.wr.x + 1, leftArm.wr.y + 5, -0.05);
  lms[POSE_LANDMARKS.RIGHT_INDEX] = toNorm(rightArm.wr.x - 1, rightArm.wr.y + 5, -0.05);
  lms[POSE_LANDMARKS.LEFT_THUMB] = toNorm(leftArm.wr.x + 2, leftArm.wr.y + 3, -0.05);
  lms[POSE_LANDMARKS.RIGHT_THUMB] = toNorm(rightArm.wr.x - 2, rightArm.wr.y + 3, -0.05);

  lms[POSE_LANDMARKS.LEFT_HIP] = toNorm(-halfHip, hipY, 0);
  lms[POSE_LANDMARKS.RIGHT_HIP] = toNorm(halfHip, hipY, 0);
  lms[POSE_LANDMARKS.LEFT_KNEE] = toNorm(-halfHip * 1.05, kneeY, 0);
  lms[POSE_LANDMARKS.RIGHT_KNEE] = toNorm(halfHip * 1.05, kneeY, 0);
  lms[POSE_LANDMARKS.LEFT_ANKLE] = toNorm(-halfHip * 1.1, ankleY, 0);
  lms[POSE_LANDMARKS.RIGHT_ANKLE] = toNorm(halfHip * 1.1, ankleY, 0);
  lms[POSE_LANDMARKS.LEFT_HEEL] = toNorm(-halfHip * 1.1, 0, 0.04);
  lms[POSE_LANDMARKS.RIGHT_HEEL] = toNorm(halfHip * 1.1, 0, 0.04);
  lms[POSE_LANDMARKS.LEFT_FOOT_INDEX] = toNorm(-halfHip * 1.25, 0, -0.08);
  lms[POSE_LANDMARKS.RIGHT_FOOT_INDEX] = toNorm(halfHip * 1.25, 0, -0.08);

  const worldLandmarks: Landmark2D[] = lms.map((lm) => {
    const xCm = ((lm.x - originXNorm) * frameWidth) / pxPerCm;
    const yCm = ((floorYNorm - lm.y) * frameHeight) / pxPerCm;
    return {
      x: xCm / 100,
      y: -(yCm - hipY) / 100,
      z: lm.z ?? 0,
      visibility: lm.visibility,
    };
  });

  return {
    timestampMs,
    frameWidth,
    frameHeight,
    landmarks: lms,
    worldLandmarks,
    source: 'demo',
  };
}

// ============================================================================
// Bike-Angle Mirror Synthetic Demo Generator
// ============================================================================

export function generateBikeMirrorDemoFrame(
  profile: GymBikeAngleProfile,
  timeSec: number,
  options?: Omit<DemoOptions, 'mirrorTarget'>
): PoseFrame {
  const heightCm = options?.heightCm ?? 178;
  const frameWidth = options?.frameWidth ?? 720;
  const frameHeight = options?.frameHeight ?? 1280;
  const facingDir: FacingDir = options?.facingDir === -1 ? -1 : 1;
  const injectFault = options?.injectFault ?? false;
  const loop = options?.loop ?? true;
  const posturePhase = options?.mirrorPosturePhase ?? 'bdc';
  const anth = getAnthropoCm(heightCm);
  const timestampMs = Math.round(Math.max(0, timeSec) * 1000);

  const cycle = 7.5;
  const t = loop ? ((timeSec % cycle) + cycle) % cycle : clamp(timeSec, 0, cycle);
  let phi: number;
  if (t < 1.2) {
    phi = minimumJerk(t / 1.2);
  } else if (t <= 6.5) {
    phi = 1;
  } else {
    phi = 1 - minimumJerk((t - 6.5) / 1.0);
  }

  const targets = profile.targets;
  const targetTorsoBack =
    targets.torsoBackAngleDeg.ideal + (injectFault ? 14 : 0);
  const targetTorsoFromVert = clamp(90 - targetTorsoBack, 4, 86);

  let targetShin: number;
  let targetKnee: number;
  if (posturePhase === 'tdc') {
    targetKnee = clamp(180 - targets.kneeFlexionTdcDeg.ideal, 55, 130);
    // Exact closed-chain TDC shin angle so hipClosedDeg, kneeFlexionTdcDeg, and torsoBackAngleDeg
    // all hit their profile ideals simultaneously across Road, Gravel, and TT-Aero profiles.
    targetShin = clamp(
      targets.hipClosedDeg.ideal + targetTorsoFromVert - targetKnee,
      0,
      70
    );
  } else {
    targetKnee = targets.kneeExtensionBdcIntDeg.ideal;
    targetShin = clamp(
      targets.hipOpenDeg.ideal + targetTorsoFromVert - targetKnee,
      targets.shinAngleDeg.min,
      targets.shinAngleDeg.max
    );
  }

  const shinDeg = lerp(4, targetShin, phi);
  const kneeDeg = lerp(172, targetKnee, phi);
  const torsoDeg = lerp(6, targetTorsoFromVert, phi);

  const body = buildStandingSideBody(anth, facingDir, {
    shinDeg,
    kneeDeg,
    torsoSignedDeg: torsoDeg,
    neckOffsetDeg: -Math.min(18, torsoDeg * 0.25),
  });

  // Exact arm FK matching shoulderAngleDeg.ideal & elbowAngleDeg.ideal
  const shoulderTarget = lerp(18, targets.shoulderAngleDeg.ideal, phi);
  const elbowTarget = lerp(170, targets.elbowAngleDeg.ideal, phi);

  // Vector hip->shoulder has angle torsoDeg from +y toward +x*d
  // Vector shoulder->hip has angle (180 + torsoDeg) from +y
  // Rotating forward by shoulderTarget gives angle from -y toward +x*d: gammaUa = shoulderTarget - torsoDeg
  const gammaUa = (shoulderTarget - torsoDeg) * DEG;
  const elbow: CmPoint = {
    x: body.shoulder.x + facingDir * anth.upperArm * Math.sin(gammaUa),
    y: body.shoulder.y - anth.upperArm * Math.cos(gammaUa),
  };
  const gammaFa = gammaUa + (180 - elbowTarget) * DEG;
  const wrist: CmPoint = {
    x: elbow.x + facingDir * anth.forearm * Math.sin(gammaFa),
    y: elbow.y - anth.forearm * Math.cos(gammaFa),
  };
  body.elbow = elbow;
  body.wrist = wrist;

  return projectSideBodyToPoseFrame(
    body,
    heightCm,
    frameWidth,
    frameHeight,
    facingDir,
    timestampMs
  );
}

// ============================================================================
// Unified Demo PoseFrame Generator (All 8 Exercises + 4 Mobility Drills)
// ============================================================================

export function generateDemoPoseFrame(
  exerciseId: ExerciseOrMobilityId,
  timeSec: number,
  options?: DemoOptions
): PoseFrame {
  if (options?.mirrorTarget) {
    return generateBikeMirrorDemoFrame(options.mirrorTarget, timeSec, options);
  }

  const heightCm = options?.heightCm ?? 178;
  const frameWidth = options?.frameWidth ?? 720;
  const frameHeight = options?.frameHeight ?? 1280;
  const facingDir: FacingDir = options?.facingDir === -1 ? -1 : 1;
  const injectFault = options?.injectFault ?? false;
  const totalReps = options?.totalReps ?? 5;
  const loop = options?.loop ?? true;
  const anth = getAnthropoCm(heightCm);
  const timestampMs = Math.round(Math.max(0, timeSec) * 1000);

  // Mobility Drills
  if (isMobilityDrillId(exerciseId)) {
    const phi = evaluateMobilityPhase(timeSec, loop);

    if (exerciseId === 'mob_hamstring') {
      const kneeTarget = injectFault ? 145 : 170;
      const shinTarget = injectFault ? 12 : 4;
      // hipDeg = 180 - torsoDeg - thighBackDeg = 180 - torsoDeg - (180 - knee - shin) = knee + shin - torsoDeg
      // => torsoDeg = knee + shin - targetHipDeg (74 deg)
      const targetHip = 74;
      const torsoTarget = kneeTarget + shinTarget - targetHip;
      const body = buildStandingSideBody(anth, facingDir, {
        shinDeg: lerp(2, shinTarget, phi),
        kneeDeg: lerp(174, kneeTarget, phi),
        torsoSignedDeg: lerp(4, torsoTarget, phi),
      });
      body.wrist = {
        x: body.shoulder.x + facingDir * 2,
        y: Math.max(4, body.shoulder.y - 0.96 * (anth.upperArm + anth.forearm)),
      };
      body.elbow = {
        x: lerp(body.shoulder.x, body.wrist.x, 0.5),
        y: lerp(body.shoulder.y, body.wrist.y, 0.5),
      };
      return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
    }

    if (exerciseId === 'mob_hip_flexion') {
      const torsoDeg = lerp(3, injectFault ? 28 : 5, phi);
      const body = buildStandingSideBody(anth, facingDir, {
        shinDeg: 2,
        kneeDeg: 175,
        torsoSignedDeg: torsoDeg,
      });
      // Keep stance leg (far/left) straight on floor; raise active (right) leg high to chest!
      body.farKnee = { ...body.knee };
      body.farAnkle = { ...body.ankle };
      body.farHeel = { ...body.heel };
      body.farFootIndex = { ...body.footIndex };

      const raisedHipDeg = lerp(170, 54, phi);
      const thighFromUpRad = (torsoDeg + raisedHipDeg) * DEG;
      const raisedKnee: CmPoint = {
        x: body.hip.x + facingDir * anth.thigh * Math.sin(thighFromUpRad),
        y: body.hip.y + anth.thigh * Math.cos(thighFromUpRad),
      };
      const raisedAnkle: CmPoint = {
        x: raisedKnee.x - facingDir * anth.shin * Math.sin(10 * DEG),
        y: Math.max(anth.ankleH, raisedKnee.y - anth.shin * Math.cos(10 * DEG)),
      };
      body.knee = raisedKnee;
      body.ankle = raisedAnkle;
      body.heel = { x: raisedAnkle.x - 0.3 * anth.foot * facingDir, y: raisedAnkle.y - 3 };
      body.footIndex = { x: raisedAnkle.x + 0.6 * anth.foot * facingDir, y: raisedAnkle.y - 3 };
      body.elbow = {
        x: body.shoulder.x + facingDir * 0.4 * anth.upperArm,
        y: body.shoulder.y - 0.88 * anth.upperArm,
      };
      body.wrist = {
        x: lerp(body.elbow.x, raisedKnee.x, 0.8),
        y: lerp(body.elbow.y, raisedKnee.y, 0.8),
      };
      return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
    }

    if (exerciseId === 'mob_ankle') {
      const shinDeg = lerp(4, 35, phi);
      const kneeDeg = lerp(172, 118, phi);
      const torsoDeg = lerp(4, 14, phi);
      const heelLiftCm = injectFault ? lerp(0, 3.0, phi) : lerp(0, 0.2, phi);
      const body = buildStandingSideBody(anth, facingDir, {
        shinDeg,
        kneeDeg,
        torsoSignedDeg: torsoDeg,
        heelLiftCm,
        ankleLiftCm: heelLiftCm * 0.5,
      });
      return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
    }

    // mob_thoracic
    const torsoSigned = lerp(0, injectFault ? -13 : -2, phi);
    const body = buildStandingSideBody(anth, facingDir, {
      shinDeg: 2,
      kneeDeg: 174,
      torsoSignedDeg: torsoSigned,
    });
    const shoulderAngle = lerp(15, 168, phi);
    const elbowAngle = injectFault ? lerp(170, 140, phi) : 172;
    const gammaUa = (shoulderAngle - torsoSigned) * DEG;
    body.elbow = {
      x: body.shoulder.x + facingDir * anth.upperArm * Math.sin(gammaUa),
      y: body.shoulder.y - anth.upperArm * Math.cos(gammaUa),
    };
    const gammaFa = gammaUa + (180 - elbowAngle) * DEG;
    body.wrist = {
      x: body.elbow.x + facingDir * anth.forearm * Math.sin(gammaFa),
      y: body.elbow.y - anth.forearm * Math.cos(gammaFa),
    };
    return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
  }

  // Strength Exercises (all 8)
  const config = EXERCISE_CONFIGS[exerciseId];
  const { phi, repIndex } = evaluateRepSchedulePhase(
    timeSec,
    totalReps,
    config.concentricFirst,
    loop
  );
  const isFatigue = !injectFault && repIndex >= 3;

  // Front OHP
  if (exerciseId === 'ohp_front') {
    return generateFrontOhpFrame(
      phi,
      repIndex,
      anth,
      heightCm,
      frameWidth,
      frameHeight,
      injectFault,
      timestampMs
    );
  }

  // Seated 45-degree Leg Press
  if (exerciseId === 'leg_press') {
    const kneeTop = injectFault ? 178 : 165;
    const kneeBot = 88;
    const kneeDeg = lerp(kneeTop, kneeBot, phi);
    const hipLift = injectFault ? lerp(0, 5.8, phi) : isFatigue ? lerp(0, 1.2, phi) : lerp(0, 0.8, phi);

    const hipBase: CmPoint = { x: -24 * facingDir, y: 42 };
    const hip: CmPoint = { x: hipBase.x, y: hipBase.y + hipLift };
    const backRad = 65 * DEG;
    const shoulder: CmPoint = {
      x: hip.x - facingDir * anth.torso * Math.sin(backRad),
      y: hip.y + anth.torso * Math.cos(backRad),
    };
    const ear: CmPoint = {
      x: shoulder.x - facingDir * anth.neck * Math.sin(45 * DEG),
      y: shoulder.y + anth.neck * Math.cos(45 * DEG),
    };
    const nose: CmPoint = {
      x: ear.x + facingDir * 8,
      y: ear.y + 2,
    };

    const thetaRad = kneeDeg * DEG;
    const r = Math.sqrt(
      Math.max(
        1,
        anth.thigh * anth.thigh +
          anth.shin * anth.shin -
          2 * anth.thigh * anth.shin * Math.cos(thetaRad)
      )
    );
    const sledRad = 45 * DEG;
    const ankle: CmPoint = {
      x: hip.x + facingDir * r * Math.cos(sledRad),
      y: hip.y + r * Math.sin(sledRad),
    };
    const cosBeta = clamp(
      (anth.thigh * anth.thigh + r * r - anth.shin * anth.shin) /
        (2 * anth.thigh * Math.max(r, 1e-4)),
      -1,
      1
    );
    const thighElev = sledRad + Math.acos(cosBeta);
    const knee: CmPoint = {
      x: hip.x + facingDir * anth.thigh * Math.cos(thighElev),
      y: hip.y + anth.thigh * Math.sin(thighElev),
    };
    const heel: CmPoint = {
      x: ankle.x - facingDir * 3,
      y: ankle.y - 4,
    };
    const footIndex: CmPoint = {
      x: ankle.x + facingDir * 7,
      y: ankle.y + 10,
    };
    const elbow: CmPoint = {
      x: shoulder.x + facingDir * 0.35 * anth.upperArm,
      y: shoulder.y - 0.85 * anth.upperArm,
    };
    const wrist: CmPoint = {
      x: hip.x + facingDir * 0.25 * anth.forearm,
      y: hip.y - 0.1 * anth.forearm,
    };

    return projectSideBodyToPoseFrame(
      { ankle, heel, footIndex, knee, hip, shoulder, ear, nose, elbow, wrist },
      heightCm,
      frameWidth,
      frameHeight,
      facingDir,
      timestampMs
    );
  }

  // Side Standing Exercises
  const midfootXCm = 0.15 * anth.foot * facingDir;

  if (exerciseId === 'rdl') {
    const shinDeg = lerp(2, injectFault ? 22 : 4, phi);
    const kneeDeg = lerp(174, injectFault ? 130 : isFatigue ? 161 : 162, phi);
    const torsoDeg = lerp(3, injectFault ? 64 : isFatigue ? 75 : 78, phi);
    const driftCm = lerp(0, injectFault ? 11.5 : isFatigue ? 2.5 : 1.5, phi);
    const body = buildStandingSideBody(anth, facingDir, {
      shinDeg,
      kneeDeg,
      torsoSignedDeg: torsoDeg,
      neckOffsetDeg: injectFault ? 28 * phi : 4 * phi,
    });
    const wristX = midfootXCm + driftCm * facingDir;
    const armReach = 0.96 * (anth.upperArm + anth.forearm);
    const dx = wristX - body.shoulder.x;
    const dy = -Math.sqrt(Math.max(100, armReach * armReach - dx * dx));
    body.wrist = { x: wristX, y: Math.max(12, body.shoulder.y + dy) };
    body.elbow = {
      x: lerp(body.shoulder.x, body.wrist.x, 0.5) - facingDir * 1.5,
      y: lerp(body.shoulder.y, body.wrist.y, 0.5),
    };
    return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
  }

  if (exerciseId === 'squat_back' || exerciseId === 'squat_goblet') {
    const isGoblet = exerciseId === 'squat_goblet';
    const shinDeg = lerp(2, isGoblet ? 25 : 24, phi);
    const kneeDeg = lerp(175, isFatigue ? 86 : isGoblet ? 84 : 85, phi);
    const torsoTarget = injectFault
      ? isGoblet
        ? 44
        : 58
      : isFatigue
        ? isGoblet
          ? 24
          : 36
        : isGoblet
          ? 20
          : 32;
    const torsoDeg = lerp(3, torsoTarget, phi);
    const driftCm = lerp(0, injectFault ? 11.2 : isFatigue ? 3.8 : 2.0, phi);
    const body = buildStandingSideBody(anth, facingDir, {
      shinDeg,
      kneeDeg,
      torsoSignedDeg: torsoDeg,
    });
    const barX = midfootXCm + driftCm * facingDir;
    if (isGoblet) {
      body.wrist = {
        x: barX,
        y: body.shoulder.y - 0.16 * anth.torso,
      };
      body.elbow = solveTwoLinkCm(body.shoulder, body.wrist, anth.upperArm, anth.forearm, facingDir, -1);
    } else {
      body.wrist = {
        x: barX,
        y: body.shoulder.y + 3,
      };
      body.elbow = {
        x: body.shoulder.x - facingDir * 0.42 * anth.upperArm,
        y: body.shoulder.y - 0.72 * anth.upperArm,
      };
    }
    return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
  }

  if (exerciseId === 'split_squat') {
    const shinDeg = lerp(3, injectFault ? 32 : isFatigue ? 15 : 12, phi);
    const kneeDeg = lerp(170, 92, phi);
    const torsoDeg = lerp(6, injectFault ? 39 : isFatigue ? 17 : 14, phi);
    const driftCm = lerp(0, injectFault ? 10.5 : isFatigue ? 3.6 : 2.0, phi);
    const body = buildStandingSideBody(anth, facingDir, {
      shinDeg,
      kneeDeg,
      torsoSignedDeg: torsoDeg,
    });
    // Rear trail leg staggered behind hip
    body.farKnee = {
      x: body.hip.x - facingDir * 24,
      y: Math.max(8, body.hip.y - anth.thigh * 0.88),
    };
    body.farAnkle = {
      x: body.farKnee.x - facingDir * 32,
      y: anth.ankleH + 14,
    };
    body.farHeel = { x: body.farAnkle.x - facingDir * 6, y: body.farAnkle.y + 4 };
    body.farFootIndex = { x: body.farAnkle.x + facingDir * 4, y: body.farAnkle.y - 8 };
    body.wrist = {
      x: midfootXCm + driftCm * facingDir,
      y: Math.max(15, body.shoulder.y - 0.94 * (anth.upperArm + anth.forearm)),
    };
    body.elbow = {
      x: lerp(body.shoulder.x, body.wrist.x, 0.5),
      y: lerp(body.shoulder.y, body.wrist.y, 0.5),
    };
    return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
  }

  if (exerciseId === 'step_up') {
    // Concentric-first: phi=0 bottom on box, phi=1 top lockout
    const shinDeg = lerp(injectFault ? 31 : 14, 2, phi);
    const kneeDeg = lerp(92, isFatigue ? 170 : 172, phi);
    const torsoDeg = lerp(injectFault ? 42 : 18, 4, phi);
    const body = buildStandingSideBody(anth, facingDir, {
      shinDeg,
      kneeDeg,
      torsoSignedDeg: torsoDeg,
      ankleLiftCm: 32,
    });
    // Trail foot on ground at bottom, rises beside lead foot at top
    body.farAnkle = {
      x: body.ankle.x - facingDir * lerp(28, 3, phi),
      y: lerp(anth.ankleH, 32 + anth.ankleH, phi),
    };
    body.farKnee = {
      x: lerp(body.hip.x, body.farAnkle.x, 0.5) + facingDir * 6,
      y: lerp(body.hip.y, body.farAnkle.y, 0.5),
    };
    body.farHeel = { x: body.farAnkle.x - facingDir * 5, y: body.farAnkle.y - anth.ankleH };
    body.farFootIndex = { x: body.farAnkle.x + facingDir * 9, y: body.farAnkle.y - anth.ankleH };
    body.wrist = {
      x: midfootXCm + lerp(injectFault ? 9 : 2, 1, phi) * facingDir,
      y: body.shoulder.y - 0.95 * (anth.upperArm + anth.forearm),
    };
    body.elbow = {
      x: lerp(body.shoulder.x, body.wrist.x, 0.5),
      y: lerp(body.shoulder.y, body.wrist.y, 0.5),
    };
    return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
  }

  // ohp_side (concentric-first: phi=0 rack, phi=1 overhead lockout)
  const torsoSigned = injectFault
    ? lerp(0, -15, phi)
    : isFatigue
      ? lerp(1, -5, phi)
      : lerp(1, -1, phi);
  const hipSwayCm = injectFault ? lerp(0, 8.5, phi) : isFatigue ? lerp(0, 3.2, phi) : lerp(0, 1.0, phi);
  const driftCm = injectFault ? lerp(2, 10.5, phi) : isFatigue ? lerp(1, 3.5, phi) : lerp(1, 1.2, phi);

  const body = buildStandingSideBody(anth, facingDir, {
    shinDeg: 2,
    kneeDeg: 174,
    torsoSignedDeg: torsoSigned,
  });
  // Shift hip & upper body slightly forward for lumbar sway
  body.hip.x += hipSwayCm * facingDir;
  body.shoulder.x += hipSwayCm * facingDir;
  body.ear.x += hipSwayCm * facingDir;
  body.nose.x += hipSwayCm * facingDir;

  const targetElbowDeg = lerp(72, 174, phi);
  const l1 = anth.upperArm;
  const l2 = anth.forearm;
  const wristX = midfootXCm + driftCm * facingDir;
  // Reach from shoulder to wrist for exact targetElbowDeg
  const reach = Math.sqrt(
    Math.max(1, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(targetElbowDeg * DEG))
  );
  const dx = clamp(wristX - body.shoulder.x, -reach * 0.9, reach * 0.9);
  const dy = Math.sqrt(Math.max(1, reach * reach - dx * dx));
  // Preserve exact horizontal bar offset `dx` while matching distance `reach` so
  // angle2D(shoulder, elbow, wrist) === targetElbowDeg without inflating midfoot drift.
  body.wrist = {
    x: body.shoulder.x + dx,
    y: body.shoulder.y + dy,
  };
  body.elbow = solveTwoLinkCm(body.shoulder, body.wrist, l1, l2, facingDir, -1);

  return projectSideBodyToPoseFrame(body, heightCm, frameWidth, frameHeight, facingDir, timestampMs);
}

// ============================================================================
// Pre-Built 20 fps AnalyzedGymSession Generator (Same Production Pipeline!)
// ============================================================================

export function generateDemoAnalyzedSession(
  exerciseId: ExerciseOrMobilityId,
  options?: DemoOptions & { sampleFps?: number }
): AnalyzedGymSession {
  const heightCm = options?.heightCm ?? 178;
  const bodyWeightKg = options?.bodyWeightKg ?? 72;
  const externalLoadKg =
    options?.externalLoadKg ??
    (isExerciseId(exerciseId) ? EXERCISE_CONFIGS[exerciseId].defaultLoadKg : 0);
  const frameWidth = options?.frameWidth ?? 720;
  const frameHeight = options?.frameHeight ?? 1280;
  const sampleFps = options?.sampleFps ?? 20;
  const totalReps = options?.totalReps ?? 5;

  const isEx = isExerciseId(exerciseId);
  const durationSec = isEx
    ? buildDemoRepSchedule(totalReps, EXERCISE_CONFIGS[exerciseId].concentricFirst).totalDurationSec
    : 7.0;
  const frameCount = Math.max(2, Math.floor(durationSec * sampleFps) + 1);

  const poseFrames: PoseFrame[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const t = i === frameCount - 1 ? durationSec : i / sampleFps;
    poseFrames.push(
      generateDemoPoseFrame(exerciseId, t, {
        ...options,
        heightCm,
        bodyWeightKg,
        externalLoadKg,
        frameWidth,
        frameHeight,
        totalReps,
        loop: false,
      })
    );
  }

  const calEst = calibrateCmPerPxFromLandmarks(
    poseFrames.map((f) => f.landmarks),
    frameWidth,
    frameHeight,
    heightCm
  );
  const cmPerPx = calEst.cmPerPx;
  const calibration: GymCalibration = {
    heightCm,
    bodyWeightKg,
    externalLoadKg,
    cmPerPx,
    mode: 'auto',
  };

  const firstSide = detectActiveSide(poseFrames[0].landmarks);
  const baselinePoint = extractLoadPointNorm(poseFrames[0].landmarks, exerciseId, firstSide) ?? {
    x: 0.5,
    y: 0.9,
  };
  const floorBaseline =
    exerciseId === 'leg_press'
      ? baselinePoint
      : { x: baselinePoint.x, y: 0.9 };

  // Compute raw heights & kinematic derivatives
  const rawKinInputs = poseFrames.map((pf) => {
    const side = detectActiveSide(pf.landmarks, firstSide);
    const fDir = detectFacingDir(pf.landmarks, side);
    const loadPt = extractLoadPointNorm(pf.landmarks, exerciseId, side) ?? floorBaseline;
    const hCm = computeLoadHeightCm(
      loadPt,
      floorBaseline,
      frameWidth,
      frameHeight,
      cmPerPx,
      exerciseId,
      fDir
    );
    return { timeSec: pf.timestampMs / 1000, heightCm: hCm };
  });

  const kinematics = computeKinematicDerivatives(
    rawKinInputs,
    exerciseId,
    bodyWeightKg,
    externalLoadKg
  );

  const viewMode = isEx ? EXERCISE_CONFIGS[exerciseId].view : 'side';
  const fsm = isEx ? new RepStateMachine(exerciseId) : null;
  const analyzedFrames: AnalyzedGymFrame[] = [];

  for (let i = 0; i < poseFrames.length; i += 1) {
    const pf = poseFrames[i];
    const kin = kinematics[i];
    const side = detectActiveSide(pf.landmarks, firstSide);
    const fDir = detectFacingDir(pf.landmarks, side);

    const angles = computeGymFrameAngles(pf.landmarks, frameWidth, frameHeight, {
      side,
      facingDir: fDir,
      cmPerPx,
      view: viewMode,
      seatHipYNorm: fsm?.getSeatHipYNorm() ?? null,
      startHipXNorm: fsm?.getStartHipXNorm() ?? null,
    });

    if (isEx && fsm) {
      const step = fsm.update({
        timeSec: kin.timeSec,
        angles,
        heightCm: kin.smoothedHeightCm,
        velocityMs: kin.velocityMs,
        powerW: kin.powerW,
        landmarks: pf.landmarks,
        activeSide: side,
      });
      const health = evaluateFrameHealth(exerciseId, angles, step.phase);
      analyzedFrames.push({
        index: i,
        timestampMs: pf.timestampMs,
        timeSec: kin.timeSec,
        landmarks: pf.landmarks,
        angles,
        heightCm: Math.round(kin.smoothedHeightCm * 10) / 10,
        velocityMs: Math.round(kin.velocityMs * 100) / 100,
        powerW: Math.round(kin.powerW),
        phase: step.phase,
        segmentStatuses: health.segmentStatuses,
        activeSide: side,
        facingDir: fDir,
        faults: health.faults,
      });
    } else if (isMobilityDrillId(exerciseId)) {
      const mobEval = evaluateMobilityFrame(exerciseId, pf.landmarks, frameWidth, frameHeight, {
        side,
        facingDir: fDir,
        cmPerPx,
        baselineHeelYNorm: 0.9,
      });
      analyzedFrames.push({
        index: i,
        timestampMs: pf.timestampMs,
        timeSec: kin.timeSec,
        landmarks: pf.landmarks,
        angles,
        heightCm: Math.round(kin.smoothedHeightCm * 10) / 10,
        velocityMs: Math.round(kin.velocityMs * 100) / 100,
        powerW: 0,
        phase: mobEval.inActiveRange ? 'bottom' : 'top',
        segmentStatuses: mobEval.segmentStatuses,
        activeSide: side,
        facingDir: fDir,
        faults: mobEval.guardrailWarnings,
      });
    }
  }

  let reps: RepSummary[] = [];
  if (isEx && fsm) {
    fsm.flush();
    reps = fsm
      .getCompletedReps()
      .map((r) => enrichRepKinematics(r, kinematics, exerciseId, bodyWeightKg, externalLoadKg));
  }

  const series: GymSeriesPoint[] = analyzedFrames.map((f) => ({
    t: Math.round(f.timeSec * 100) / 100,
    hCm: f.heightCm,
    vMs: f.velocityMs,
    powerW: f.powerW,
    hipDeg: f.angles.hipDeg !== null ? Math.round(f.angles.hipDeg * 10) / 10 : null,
    kneeDeg: f.angles.kneeDeg !== null ? Math.round(f.angles.kneeDeg * 10) / 10 : null,
    torsoDeg:
      f.angles.torsoFromVerticalDeg !== null
        ? Math.round(f.angles.torsoFromVerticalDeg * 10) / 10
        : null,
    shinDeg:
      f.angles.shinFromVerticalDeg !== null
        ? Math.round(f.angles.shinFromVerticalDeg * 10) / 10
        : null,
    phase: f.phase,
  }));

  const vlPct = computeVelocityLossPct(reps);
  const coaching = isEx
    ? generateCoachingFeedback(exerciseId, reps, vlPct)
    : {
        verdict: 'MOBILITY DEMO — Peak ROM hold recorded.',
        verdictStatus: 'green' as const,
        whatYouDoWell: ['Steady mobility hold captured cleanly.'],
        whatToImprove: ['Repeat bilaterally to check left/right symmetry.'],
      };
  const summary = computeGymSetSummary(reps, series, coaching);

  let keyFrameIndex = Math.floor(analyzedFrames.length / 2);
  if (reps.length > 0 && isEx) {
    let bestRep = reps[0];
    for (let i = 1; i < reps.length; i += 1) {
      if (reps[i].score > bestRep.score) {
        bestRep = reps[i];
      }
    }
    const targetSec = EXERCISE_CONFIGS[exerciseId].concentricFirst
      ? bestRep.concentricStartSec + bestRep.concentricSec
      : bestRep.bottomTimeSec;
    let bestDist = Infinity;
    for (let i = 0; i < analyzedFrames.length; i += 1) {
      const dist = Math.abs(analyzedFrames[i].timeSec - targetSec);
      if (dist < bestDist) {
        bestDist = dist;
        keyFrameIndex = i;
      }
    }
  }

  const exerciseName = isEx
    ? EXERCISE_CONFIGS[exerciseId].name
    : MOBILITY_DRILL_CONFIGS[exerciseId as MobilityDrillId].name;

  return {
    exerciseId,
    exerciseName,
    frameWidth,
    frameHeight,
    durationSec: Math.round(durationSec * 100) / 100,
    sampleFps,
    calibration,
    frames: analyzedFrames,
    reps,
    summary,
    keyFrameIndex,
  };
}
