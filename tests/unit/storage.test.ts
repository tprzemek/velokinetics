import { describe, expect, it } from 'vitest';
import type {
  AeroBaselineSession,
  BikeFitSession,
  GymBikeAngleProfile,
  SavedGymWorkout,
} from '../../src/types/biomechanics';
import {
  APP_IDENTIFIER,
  PRUNE_PASS1_MAX_SERIES_POINTS,
  PRUNE_PASS1_MAX_WORKOUTS,
  SCHEMA_VERSION,
  STORAGE_KEY,
  createDefaultGymBikeTargets,
  createDefaultStore,
  ensureDefaultGymBikeTargets,
  exportStoreJson,
  importStoreJson,
  isValidAngleBand,
  isValidGymBikeAngleProfile,
  isValidIdRecord,
  loadStore,
  saveStore,
  setManualMobility,
  updateMobilityDrill,
  upsertGymBikeTarget,
  type StorageLike,
} from '../../src/engine/storage';

class MockStorage implements StorageLike {
  private map = new Map<string, string>();
  private readonly maxBytes?: number;

  constructor(maxBytes?: number) {
    this.maxBytes = maxBytes;
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.maxBytes !== undefined && value.length > this.maxBytes) {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function makeWorkout(id: string, seriesLen = 10): SavedGymWorkout {
  return {
    id,
    recordedAt: '2026-12-05T12:00:00.000Z',
    exerciseId: 'rdl',
    exerciseName: 'Romanian Deadlift',
    source: 'demo',
    calibration: { heightCm: 178, bodyWeightKg: 72, externalLoadKg: 60, cmPerPx: 0.22 },
    summary: {
      overallScore: 88,
      verdict: 'Strong hinge mechanics',
      verdictStatus: 'green',
      totalReps: 3,
      avgRepTimeSec: 2.8,
      meanConcentricVelocityMs: 0.65,
      peakConcentricVelocityMs: 0.88,
      peakPowerW: 520,
      meanPowerW: 385,
      velocityLossPct: 6.2,
      avgEccentricSec: 1.7,
      avgConcentricSec: 1.1,
      avgRomCm: 48,
      topHeightCm: 88,
      bottomHeightCm: 40,
      baselineHeightCm: 88,
      whatYouDoWell: ['Neutral spine'],
      whatToImprove: ['Keep bar closer to shins'],
    },
    reps: [],
    series: Array.from({ length: seriesLen }, (_, i) => ({
      t: i * 0.1,
      hCm: 60 + Math.sin(i * 0.2) * 20,
      vMs: 0.4,
      hipDeg: 140,
      kneeDeg: 162,
      torsoDeg: 35,
      shinDeg: 8,
      phase: 'concentric',
    })),
  };
}

function makeCustomTarget(id: string, label: string): GymBikeAngleProfile {
  const road = createDefaultGymBikeTargets()[0];
  return {
    ...road,
    id,
    label,
    sourceSessionId: id,
  };
}

describe('storage: createDefaultStore defaults & isolation', () => {
  it('seeds all canonical default values and default discipline mirror profiles without aliasing', () => {
    const a = createDefaultStore('2026-12-05T00:00:00.000Z');
    const b = createDefaultStore('2026-12-05T00:00:00.000Z');

    expect(a.schemaVersion).toBe(SCHEMA_VERSION);
    expect(a.riderProfile.heightCm).toBe(178);
    expect(a.riderProfile.bodyWeightKg).toBe(72);
    expect(a.riderProfile.bikeWeightKg).toBe(8);
    expect(a.riderProfile.inseamCm).toBe(83);
    expect(a.riderProfile.shoulderWidthCm).toBe(42);
    expect(a.riderProfile.crankLengthMm).toBe(170);
    expect(a.riderProfile.preferredBikeType).toBe('road');
    expect(a.riderProfile.fitGoal).toBe('balanced');
    expect(a.riderProfile.mobility.overallScore).toBe(60);
    expect(a.riderProfile.mobility.tier).toBe('moderate');
    expect(a.riderProfile.mobility.source).toBe('manual');

    expect(a.gymBikeTargets.map((t) => t.id)).toEqual([
      'default_road',
      'default_gravel',
      'default_tt',
    ]);
    expect(a.activeMirrorTargetId).toBe('default_road');

    // Verify zero object aliasing
    a.riderProfile.name = 'Changed';
    a.gymBikeTargets[0].targets.hipClosedDeg.ideal = 99;
    expect(b.riderProfile.name).toBe('Rider');
    expect(b.gymBikeTargets[0].targets.hipClosedDeg.ideal).toBe(58);
  });
});

describe('storage: loadStore & saveStore round-trip + corruption fallback', () => {
  it('returns defaults on empty storage and round-trips mutated state losslessly', () => {
    const mock = new MockStorage();
    const initial = loadStore(mock);
    expect(initial.riderProfile.name).toBe('Rider');

    const updated = {
      ...initial,
      riderProfile: { ...initial.riderProfile, name: 'Alex', heightCm: 184 },
      gymWorkouts: [makeWorkout('wk_1')],
    };
    const saveRes = saveStore(updated, mock);
    expect(saveRes).toEqual({ ok: true, pruned: false });

    const reloaded = loadStore(mock);
    expect(reloaded.riderProfile.name).toBe('Alex');
    expect(reloaded.riderProfile.heightCm).toBe(184);
    expect(reloaded.gymWorkouts).toHaveLength(1);
    expect(reloaded.gymWorkouts[0].id).toBe('wk_1');
  });

  it('recovers cleanly from invalid JSON, missing targets, invalid activeMirrorTargetId, and null storage', () => {
    const mock = new MockStorage();
    mock.setItem(STORAGE_KEY, '{corrupt json');
    expect(loadStore(mock).riderProfile.heightCm).toBe(178);

    // Missing gymBikeTargets & invalid activeMirrorTargetId auto-heal
    const partial = {
      ...createDefaultStore(),
      gymBikeTargets: [],
      activeMirrorTargetId: 'nonexistent_id',
    };
    mock.setItem(STORAGE_KEY, JSON.stringify(partial));
    const healed = loadStore(mock);
    expect(healed.gymBikeTargets.map((t) => t.id)).toEqual([
      'default_road',
      'default_gravel',
      'default_tt',
    ]);
    expect(healed.activeMirrorTargetId).toBe('default_road');

    // Explicit null storage
    expect(loadStore(null).schemaVersion).toBe(1);
    expect(saveStore(createDefaultStore(), null)).toEqual({
      ok: false,
      pruned: false,
      error: 'Storage unavailable',
    });
  });
});

describe('storage: saveStore QuotaExceededError pruning guard', () => {
  it('prunes workouts & series on QuotaExceededError while preserving riderProfile and default targets', () => {
    const base = createDefaultStore();
    base.riderProfile.name = 'Endurance Pro';
    base.gymWorkouts = Array.from({ length: 40 }, (_, i) => makeWorkout(`wk_${i}`, 120));

    const fullSize = JSON.stringify(base).length;
    // Set tight quota below full payload but enough for Pass 1 pruned payload
    const tightQuota = Math.floor(fullSize * 0.45);
    const mock = new MockStorage(tightQuota);

    const res = saveStore(base, mock);
    expect(res.ok).toBe(true);
    expect(res.pruned).toBe(true);

    const reloaded = loadStore(mock);
    expect(reloaded.riderProfile.name).toBe('Endurance Pro');
    expect(reloaded.gymBikeTargets.map((t) => t.id)).toEqual([
      'default_road',
      'default_gravel',
      'default_tt',
    ]);
    expect(reloaded.gymWorkouts.length).toBeLessThanOrEqual(PRUNE_PASS1_MAX_WORKOUTS);
    for (const w of reloaded.gymWorkouts) {
      expect(w.series.length).toBeLessThanOrEqual(PRUNE_PASS1_MAX_SERIES_POINTS);
    }
  });

  it('returns { ok: false, pruned: true } without throwing on impossible quota', () => {
    const mock = new MockStorage(10);
    const res = saveStore(createDefaultStore(), mock);
    expect(res.ok).toBe(false);
    expect(res.pruned).toBe(true);
  });
});

describe('storage: updateMobilityDrill & setManualMobility', () => {
  it('computes weighted mobility composite (0.30/0.30/0.20/0.20), tier boundaries, and preserves immutability', () => {
    const start = createDefaultStore('2026-12-05T10:00:00.000Z');
    let next = updateMobilityDrill(start, 'hamstring', 82.4, 80, '2026-12-05T10:01:00.000Z');
    next = updateMobilityDrill(next, 'hipFlexion', 48.2, 90, '2026-12-05T10:02:00.000Z');
    next = updateMobilityDrill(next, 'ankleDorsiflexion', 38.0, 70, '2026-12-05T10:03:00.000Z');
    next = updateMobilityDrill(next, 'thoracicShoulder', 165.0, 60, '2026-12-05T10:04:00.000Z');

    // 0.30*80 + 0.30*90 + 0.20*70 + 0.20*60 = 24 + 27 + 14 + 12 = 77
    expect(next.riderProfile.mobility.overallScore).toBe(77);
    expect(next.riderProfile.mobility.tier).toBe('high');
    expect(next.riderProfile.mobility.source).toBe('gym_assessment');
    expect(next.riderProfile.mobility.measuredClosedHipDeg).toBe(48.2);
    expect(next.mobilityAssessments).toHaveLength(4);
    expect(start.riderProfile.mobility.overallScore).toBe(60); // unmutated

    // Clamp out-of-range scores
    const clamped = updateMobilityDrill(start, 'hamstring', 95, 140);
    expect(clamped.riderProfile.mobility.hamstringScore).toBe(100);
  });

  it('supports manual mobility overall slider and domain overrides with boundary tiers', () => {
    const start = createDefaultStore();
    const low = setManualMobility(start, 42);
    expect(low.riderProfile.mobility.overallScore).toBe(42);
    expect(low.riderProfile.mobility.tier).toBe('limited');
    expect(low.riderProfile.mobility.source).toBe('manual');
    expect(low.riderProfile.mobility.hamstringScore).toBe(42);
    expect(low.riderProfile.mobility.hipFlexionScore).toBe(42);
    expect(low.riderProfile.mobility.ankleDorsiScore).toBe(42);
    expect(low.riderProfile.mobility.thoracicShoulderScore).toBe(42);

    expect(setManualMobility(start, 50).riderProfile.mobility.tier).toBe('moderate');
    expect(setManualMobility(start, 74).riderProfile.mobility.tier).toBe('moderate');
    expect(setManualMobility(start, 75).riderProfile.mobility.tier).toBe('high');
    expect(setManualMobility(start, -20).riderProfile.mobility.overallScore).toBe(0);
    expect(setManualMobility(start, 150).riderProfile.mobility.overallScore).toBe(100);

    const domainOverride = setManualMobility(start, 60, {
      hamstringScore: 90,
      hipFlexionScore: 80,
      ankleDorsiScore: 70,
      thoracicShoulderScore: 60,
    });
    // 0.3*90 + 0.3*80 + 0.2*70 + 0.2*60 = 27 + 24 + 14 + 12 = 77
    expect(domainOverride.riderProfile.mobility.overallScore).toBe(77);
    expect(domainOverride.riderProfile.mobility.tier).toBe('high');
  });
});

describe('storage: upsertGymBikeTarget', () => {
  it('adds, updates without duplicates, preserves defaults, and respects activate flag', () => {
    const start = createDefaultStore();
    const custom = makeCustomTarget('fit_race_1', 'Race Fit 2026');
    const added = upsertGymBikeTarget(start, custom, true);
    expect(added.gymBikeTargets.map((t) => t.id)).toEqual([
      'default_road',
      'default_gravel',
      'default_tt',
      'fit_race_1',
    ]);
    expect(added.activeMirrorTargetId).toBe('fit_race_1');

    const updatedCustom = { ...custom, label: 'Race Fit 2026 v2' };
    const replaced = upsertGymBikeTarget(added, updatedCustom, true);
    expect(replaced.gymBikeTargets).toHaveLength(4);
    expect(replaced.gymBikeTargets[3].label).toBe('Race Fit 2026 v2');

    const inactiveAdd = upsertGymBikeTarget(
      start,
      makeCustomTarget('fit_gravel_2', 'Gravel Fit'),
      false
    );
    expect(inactiveAdd.activeMirrorTargetId).toBe('default_road');
  });
});

describe('storage: exportStoreJson & importStoreJson (replace, merge & strict validation)', () => {
  it('round-trips JSON backup in replace mode and re-seeds missing default targets', () => {
    const store = createDefaultStore();
    store.riderProfile.name = 'Tadej';
    store.gymWorkouts = [makeWorkout('wk_a')];
    store.gymBikeTargets = [makeCustomTarget('fit_custom', 'Custom Road')];

    const json = exportStoreJson(store, '2026-12-05T15:00:00.000Z');
    const parsed = JSON.parse(json) as { app: string; exportedAt: string; schemaVersion: number };
    expect(parsed.app).toBe(APP_IDENTIFIER);
    expect(parsed.exportedAt).toBe('2026-12-05T15:00:00.000Z');
    expect(parsed.schemaVersion).toBe(1);

    const current = createDefaultStore();
    const res = importStoreJson(json, current, 'replace');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.store.riderProfile.name).toBe('Tadej');
      expect(res.store.gymWorkouts).toHaveLength(1);
      expect(res.store.gymBikeTargets.map((t) => t.id)).toEqual([
        'default_road',
        'default_gravel',
        'default_tt',
        'fit_custom',
      ]);
      expect(res.stats.gymWorkouts).toBe(1);
    }
  });

  it('merges collections by ID without duplicating existing records or mutating currentStore', () => {
    const current = createDefaultStore();
    current.riderProfile.name = 'Local Rider';
    current.gymWorkouts = [makeWorkout('wk_1'), makeWorkout('wk_2')];
    current.bikeFitSessions = [{ id: 'fit_1' } as BikeFitSession];
    current.aeroBaselines = [{ id: 'aero_1' } as AeroBaselineSession];

    const incoming = createDefaultStore();
    incoming.riderProfile.name = 'Incoming Rider';
    incoming.gymWorkouts = [makeWorkout('wk_2'), makeWorkout('wk_3')];
    incoming.bikeFitSessions = [{ id: 'fit_1' } as BikeFitSession, { id: 'fit_2' } as BikeFitSession];
    incoming.aeroBaselines = [{ id: 'aero_2' } as AeroBaselineSession];
    incoming.gymBikeTargets = [
      ...createDefaultGymBikeTargets(),
      makeCustomTarget('fit_2', 'Merged Fit'),
    ];

    const json = exportStoreJson(incoming);
    const res = importStoreJson(json, current, 'merge');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.store.riderProfile.name).toBe('Local Rider');
      expect(res.store.gymWorkouts.map((w) => w.id)).toEqual(['wk_1', 'wk_2', 'wk_3']);
      expect(res.store.bikeFitSessions.map((s) => s.id)).toEqual(['fit_1', 'fit_2']);
      expect(res.store.aeroBaselines.map((a) => a.id)).toEqual(['aero_1', 'aero_2']);
      expect(res.store.gymBikeTargets.map((t) => t.id)).toContain('fit_2');
    }
    expect(current.gymWorkouts).toHaveLength(2);
  });

  it('rejects malformed or invalid payloads without wiping or mutating currentStore', () => {
    const current = createDefaultStore();
    current.riderProfile.name = 'Protected Rider';
    const validBase = JSON.parse(exportStoreJson(current)) as Record<string, unknown>;

    const invalidCases: string[] = [
      '',
      'not json',
      '[]',
      JSON.stringify({ ...validBase, app: 'OtherApp' }),
      JSON.stringify({ ...validBase, schemaVersion: undefined }),
      JSON.stringify({ ...validBase, schemaVersion: 0 }),
      JSON.stringify({ ...validBase, schemaVersion: 2 }),
      JSON.stringify({ ...validBase, schemaVersion: '1' }),
      JSON.stringify({ ...validBase, riderProfile: null }),
      JSON.stringify({
        ...validBase,
        riderProfile: { ...(validBase.riderProfile as object), heightCm: 'tall' },
      }),
      JSON.stringify({
        ...validBase,
        riderProfile: { ...(validBase.riderProfile as object), preferredBikeType: 'bmx' },
      }),
      JSON.stringify({
        ...validBase,
        riderProfile: { ...(validBase.riderProfile as object), fitGoal: 'sprint' },
      }),
      JSON.stringify({
        ...validBase,
        riderProfile: { ...(validBase.riderProfile as object), mobility: null },
      }),
      JSON.stringify({ ...validBase, gymWorkouts: {} }),
    ];

    for (const bad of invalidCases) {
      const res = importStoreJson(bad, current, 'replace');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.length).toBeGreaterThan(0);
      }
    }
    expect(current.riderProfile.name).toBe('Protected Rider');
  });

  it('rejects malformed mobilityAssessments in both replace and merge modes without throwing or mutating currentStore', () => {
    const current = createDefaultStore();
    current.riderProfile.name = 'Immutable Rider';
    const validBase = JSON.parse(exportStoreJson(current)) as Record<string, unknown>;

    const badMobilityPayloads = [
      JSON.stringify({ ...validBase, mobilityAssessments: [null, 123, 'corrupt'] }),
      JSON.stringify({ ...validBase, mobilityAssessments: [null] }),
      JSON.stringify({
        ...validBase,
        mobilityAssessments: [
          {
            source: 'invalid_source',
            hamstringScore: 60,
            hipFlexionScore: 60,
            ankleDorsiScore: 60,
            thoracicShoulderScore: 60,
          },
        ],
      }),
      JSON.stringify({
        ...validBase,
        mobilityAssessments: [
          {
            source: 'manual',
            hamstringScore: 150,
            hipFlexionScore: 60,
            ankleDorsiScore: 60,
            thoracicShoulderScore: 60,
          },
        ],
      }),
      JSON.stringify({
        ...validBase,
        mobilityAssessments: [
          {
            source: 'gym_assessment',
            overallScore: -5,
            hamstringScore: 60,
            hipFlexionScore: 60,
            ankleDorsiScore: 60,
            thoracicShoulderScore: 60,
          },
        ],
      }),
    ];

    for (const payload of badMobilityPayloads) {
      for (const mode of ['replace', 'merge'] as const) {
        const res = importStoreJson(payload, current, mode);
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error).toContain('mobilityAssessments');
        }
      }
    }
    expect(current.riderProfile.name).toBe('Immutable Rider');
    expect(current.mobilityAssessments).toEqual([]);
  });

  it('filters and normalizes corrupt mobilityAssessments entries on loadStore', () => {
    const mock = new MockStorage();
    const corrupt = {
      ...createDefaultStore(),
      mobilityAssessments: [
        null,
        123,
        'corrupt',
        {
          id: 'mob_valid_1',
          source: 'gym_assessment',
          hamstringScore: 80,
          hipFlexionScore: 70,
          ankleDorsiScore: 60,
          thoracicShoulderScore: 50,
          updatedAt: '2026-12-05T12:00:00.000Z',
        },
      ],
    };
    mock.setItem(STORAGE_KEY, JSON.stringify(corrupt));
    const loaded = loadStore(mock);
    expect(loaded.mobilityAssessments).toHaveLength(1);
    expect(loaded.mobilityAssessments[0].id).toBe('mob_valid_1');
    expect(loaded.mobilityAssessments[0].overallScore).toBe(67);
    expect(loaded.mobilityAssessments[0].tier).toBe('moderate');
  });

  it('validates full GymBikeAngleProfile structure and protects built-in defaults from malformed payloads', () => {
    const road = createDefaultGymBikeTargets()[0];
    expect(isValidAngleBand({ min: 30, max: 40, ideal: 35 })).toBe(true);
    expect(isValidAngleBand({ min: 45, max: 40, ideal: 42 })).toBe(false);
    expect(isValidAngleBand({ min: Number.NaN, max: 40, ideal: 35 })).toBe(false);
    expect(isValidGymBikeAngleProfile(road)).toBe(true);
    expect(isValidGymBikeAngleProfile({ id: 'default_road' })).toBe(false);

    const missingBandTargets = { ...road.targets } as Record<string, unknown>;
    delete missingBandTargets.torsoBackAngleDeg;
    expect(isValidGymBikeAngleProfile({ ...road, targets: missingBandTargets })).toBe(false);

    const current = createDefaultStore();
    const validBase = JSON.parse(exportStoreJson(current)) as Record<string, unknown>;

    const badTargetPayloads = [
      JSON.stringify({ ...validBase, gymBikeTargets: [{ id: 'default_road' }] }),
      JSON.stringify({
        ...validBase,
        gymBikeTargets: [{ ...road, label: '   ' }],
      }),
      JSON.stringify({
        ...validBase,
        gymBikeTargets: [{ ...road, bikeType: 'bmx' }],
      }),
      JSON.stringify({
        ...validBase,
        gymBikeTargets: [{ ...road, targets: missingBandTargets }],
      }),
      JSON.stringify({
        ...validBase,
        gymBikeTargets: [
          {
            ...road,
            targets: { ...road.targets, hipClosedDeg: { min: 70, max: 50, ideal: 60 } },
          },
        ],
      }),
    ];

    for (const payload of badTargetPayloads) {
      for (const mode of ['replace', 'merge'] as const) {
        const res = importStoreJson(payload, current, mode);
        expect(res.ok).toBe(false);
      }
    }

    // Corrupt localStorage attempting to overwrite default_road restores valid defaults
    const mock = new MockStorage();
    mock.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createDefaultStore(),
        gymBikeTargets: [{ id: 'default_road' }, { id: 'default_tt', targets: {} }],
      })
    );
    const healed = loadStore(mock);
    const healedRoad = healed.gymBikeTargets.find((t) => t.id === 'default_road');
    expect(healedRoad).toBeDefined();
    expect(isValidGymBikeAngleProfile(healedRoad)).toBe(true);
    expect(healedRoad?.targets.torsoBackAngleDeg.ideal).toBe(42);

    // Direct ensureDefaultGymBikeTargets also ignores malformed entries
    const safeTargets = ensureDefaultGymBikeTargets([
      { id: 'default_road' } as unknown as GymBikeAngleProfile,
    ]);
    expect(isValidGymBikeAngleProfile(safeTargets[0])).toBe(true);
  });

  it('recursively strips __proto__, constructor, and prototype keys across importStoreJson and loadStore', () => {
    const current = createDefaultStore();
    const baseObj = JSON.parse(exportStoreJson(current)) as Record<string, unknown>;
    const workout = makeWorkout('wk_proto');
    const customTarget = makeCustomTarget('fit_proto', 'Proto Safe');

    // Construct raw JSON containing nested own-property __proto__, constructor, and prototype keys
    const rawJson = JSON.stringify({
      ...baseObj,
      gymWorkouts: [workout],
      bikeFitSessions: [{ id: 'fit_1' }],
      aeroBaselines: [{ id: 'aero_1' }],
      gymBikeTargets: [...createDefaultGymBikeTargets(), customTarget],
    })
      .replace('"schemaVersion":1', '"__proto__":{"polluted":true},"constructor":{"bad":1},"schemaVersion":1')
      .replace('"name":"Rider"', '"__proto__":{"pollutedRider":true},"name":"Rider"')
      .replace('"drills":{}', '"drills":{"__proto__":{"pollutedDrill":true},"prototype":{"bad":true}}')
      .replace('"id":"wk_proto"', '"__proto__":{"pollutedWk":true},"id":"wk_proto"')
      .replace('"id":"fit_1"', '"__proto__":{"pollutedFit":true},"id":"fit_1"')
      .replace('"id":"aero_1"', '"__proto__":{"pollutedAero":true},"id":"aero_1"')
      .replace('"id":"fit_proto"', '"__proto__":{"pollutedTarget":true},"id":"fit_proto"');

    const hasOwn = (obj: unknown, key: string) =>
      typeof obj === 'object' && obj !== null && Object.prototype.hasOwnProperty.call(obj, key);

    for (const mode of ['replace', 'merge'] as const) {
      const res = importStoreJson(rawJson, current, mode);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(hasOwn(res.store, '__proto__')).toBe(false);
        expect(hasOwn(res.store, 'constructor')).toBe(false);
        expect(hasOwn(res.store.riderProfile, '__proto__')).toBe(false);
        expect(hasOwn(res.store.riderProfile.mobility.drills, '__proto__')).toBe(false);
        expect(hasOwn(res.store.riderProfile.mobility.drills, 'prototype')).toBe(false);
        expect(hasOwn(res.store.gymWorkouts[0], '__proto__')).toBe(false);
        expect(hasOwn(res.store.bikeFitSessions[0], '__proto__')).toBe(false);
        expect(hasOwn(res.store.aeroBaselines[0], '__proto__')).toBe(false);
        const importedTarget = res.store.gymBikeTargets.find((t) => t.id === 'fit_proto');
        expect(hasOwn(importedTarget, '__proto__')).toBe(false);
      }
    }

    const mock = new MockStorage();
    mock.setItem(STORAGE_KEY, rawJson);
    const loaded = loadStore(mock);
    expect(hasOwn(loaded.riderProfile.mobility.drills, '__proto__')).toBe(false);
    expect(hasOwn(loaded.gymWorkouts[0], '__proto__')).toBe(false);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('guards setManualMobility against NaN and Infinity partial domain overrides', () => {
    const start = createDefaultStore();
    const updated = setManualMobility(start, 60, {
      hamstringScore: Number.NaN,
      hipFlexionScore: Number.POSITIVE_INFINITY,
      ankleDorsiScore: 80,
      thoracicShoulderScore: Number.NEGATIVE_INFINITY,
    });
    expect(updated.riderProfile.mobility.hamstringScore).toBe(60);
    expect(updated.riderProfile.mobility.hipFlexionScore).toBe(60);
    expect(updated.riderProfile.mobility.ankleDorsiScore).toBe(80);
    expect(updated.riderProfile.mobility.thoracicShoulderScore).toBe(60);
    expect(Number.isFinite(updated.riderProfile.mobility.overallScore)).toBe(true);
    expect(updated.riderProfile.mobility.overallScore).toBe(64);
  });

  it('filters corrupt gymWorkouts/bikeFitSessions/aeroBaselines in loadStore and survives merge & QuotaExceededError pruning', () => {
    expect(isValidIdRecord({ id: 'w1' })).toBe(true);
    expect(isValidIdRecord(null)).toBe(false);
    expect(isValidIdRecord(123)).toBe(false);
    expect(isValidIdRecord('corrupt')).toBe(false);
    expect(isValidIdRecord([])).toBe(false);
    expect(isValidIdRecord({})).toBe(false);
    expect(isValidIdRecord({ id: '' })).toBe(false);
    expect(isValidIdRecord({ id: '   ' })).toBe(false);
    expect(isValidIdRecord({ id: 42 })).toBe(false);

    // 1. Corrupt localStorage collections are cleanly filtered in loadStore
    const mock = new MockStorage();
    mock.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createDefaultStore(),
        gymWorkouts: [null, 123, 'corrupt', { id: 'w1', series: [] }],
        bikeFitSessions: [null, { id: 'bf1' }],
        aeroBaselines: [null, { id: 'ab1' }],
      })
    );
    const loaded = loadStore(mock);
    expect(loaded.gymWorkouts.map((w) => w.id)).toEqual(['w1']);
    expect(loaded.bikeFitSessions.map((s) => s.id)).toEqual(['bf1']);
    expect(loaded.aeroBaselines.map((a) => a.id)).toEqual(['ab1']);

    // 2. Valid backup merge after corrupt loadStore succeeds without throwing
    const backupStore = createDefaultStore();
    backupStore.gymWorkouts = [makeWorkout('w2')];
    backupStore.bikeFitSessions = [{ id: 'bf2' } as BikeFitSession];
    backupStore.aeroBaselines = [{ id: 'ab2' } as AeroBaselineSession];
    const validBackup = exportStoreJson(backupStore);

    const mergeLoadedRes = importStoreJson(validBackup, loaded, 'merge');
    expect(mergeLoadedRes.ok).toBe(true);
    if (mergeLoadedRes.ok) {
      expect(mergeLoadedRes.store.gymWorkouts.map((w) => w.id)).toEqual(['w1', 'w2']);
      expect(mergeLoadedRes.store.bikeFitSessions.map((s) => s.id)).toEqual(['bf1', 'bf2']);
      expect(mergeLoadedRes.store.aeroBaselines.map((a) => a.id)).toEqual(['ab1', 'ab2']);
    }

    // 3. Externally poisoned in-memory currentStore survives importStoreJson(..., 'merge')
    const poisonedCurrent = {
      ...createDefaultStore(),
      gymWorkouts: [
        null,
        123,
        'corrupt',
        { id: '   ' },
        { id: 'w1', series: [] },
      ] as unknown as SavedGymWorkout[],
      bikeFitSessions: [null, { id: '' }, { id: 'bf1' }] as unknown as BikeFitSession[],
      aeroBaselines: [undefined, 99, { id: 'ab1' }] as unknown as AeroBaselineSession[],
    };
    const mergePoisonedRes = importStoreJson(validBackup, poisonedCurrent, 'merge');
    expect(mergePoisonedRes.ok).toBe(true);
    if (mergePoisonedRes.ok) {
      expect(mergePoisonedRes.store.gymWorkouts.map((w) => w.id)).toEqual(['w1', 'w2']);
      expect(mergePoisonedRes.store.bikeFitSessions.map((s) => s.id)).toEqual(['bf1', 'bf2']);
      expect(mergePoisonedRes.store.aeroBaselines.map((a) => a.id)).toEqual(['ab1', 'ab2']);
    }

    // 4. saveStore under QuotaExceededError survives both loaded and poisoned in-memory stores
    const loadedQuotaMock = new MockStorage(10);
    const loadedQuotaRes = saveStore(loaded, loadedQuotaMock);
    expect(loadedQuotaRes.ok).toBe(false);
    expect(loadedQuotaRes.pruned).toBe(true);
    expect(loadedQuotaRes.error).toMatch(/quota/i);

    const poisonedQuotaStore = {
      ...createDefaultStore(),
      gymWorkouts: [
        null,
        123,
        'corrupt',
        { id: 'w_bad_series', series: 'not-an-array' },
        ...Array.from({ length: 15 }, (_, i) => makeWorkout(`wk_${i}`, 100)),
      ] as unknown as SavedGymWorkout[],
      bikeFitSessions: [null, { id: 'bf1' }] as unknown as BikeFitSession[],
      aeroBaselines: [null, { id: 'ab1' }] as unknown as AeroBaselineSession[],
    };
    const fullSize = JSON.stringify(poisonedQuotaStore).length;
    const pruningStorage = new MockStorage(Math.floor(fullSize * 0.55));
    const prunedRes = saveStore(poisonedQuotaStore, pruningStorage);
    expect(prunedRes.ok).toBe(true);
    expect(prunedRes.pruned).toBe(true);
    const reloadedAfterPrune = loadStore(pruningStorage);
    expect(reloadedAfterPrune.gymWorkouts.every((w) => isValidIdRecord(w))).toBe(true);
    expect(reloadedAfterPrune.gymWorkouts.every((w) => Array.isArray(w.series))).toBe(true);
    expect(reloadedAfterPrune.bikeFitSessions.map((s) => s.id)).toEqual(['bf1']);
    expect(reloadedAfterPrune.aeroBaselines.map((a) => a.id)).toEqual(['ab1']);
  });
});
