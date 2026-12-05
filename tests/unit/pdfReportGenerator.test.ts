import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { SavedGymWorkout } from '../../src/types/biomechanics';
import {
  buildPdfFilename,
  generateGymPdfBytes,
  generateGymPdfDocument,
  sanitizePdfText,
} from '../../src/report/pdfReportGenerator';
import {
  isCanvas2DAvailable,
  renderDisplacementChartPng,
  renderHipKneeAngleChartPng,
  renderTorsoShinStabilityChartPng,
  renderVelocityPowerChartPng,
} from '../../src/report/chartCanvasRenderer';
import { generateDemoAnalyzedSession } from '../../src/engine/gymDemoEngine';
import { analyzedSessionToSavedWorkout } from '../../src/vision/videoAnalyzer';
import { createDefaultGymBikeTargets, createDefaultStore } from '../../src/engine/storage';

describe('pdfReportGenerator & chartCanvasRenderer', () => {
  const defaultStore = createDefaultStore('2026-12-05T17:45:00.000Z');
  const roadTarget = createDefaultGymBikeTargets('2026-12-05T17:45:00.000Z')[0];

  const demoSession = generateDemoAnalyzedSession('rdl', {
    totalReps: 5,
    injectFault: false,
    sampleFps: 20,
  });
  const demoWorkout = analyzedSessionToSavedWorkout(demoSession, {
    source: 'demo',
    recordedAt: '2026-12-05T17:45:00.000Z',
    mirrorTargetLabel: roadTarget.label,
  });

  it('generates a genuine 3-page A4 %PDF- document with > 4000 bytes in Node', () => {
    const doc = generateGymPdfDocument({
      workout: demoWorkout,
      riderProfile: defaultStore.riderProfile,
      mirrorTarget: roadTarget,
      generatedAtIso: '2026-12-05T17:45:00.000Z',
    });

    expect(doc.getNumberOfPages()).toBe(3);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(297, 0);

    const bytes = generateGymPdfBytes({
      workout: demoWorkout,
      riderProfile: defaultStore.riderProfile,
      mirrorTarget: roadTarget,
      generatedAtIso: '2026-12-05T17:45:00.000Z',
    });

    expect(bytes.byteLength).toBeGreaterThan(4000);
    const header = new TextDecoder('ascii').decode(bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
  });

  it('contains all required report sections, KPIs, coaching bullets, mirror label, and 3 page footers inside compressed streams', () => {
    const bytes = generateGymPdfBytes({
      workout: demoWorkout,
      riderProfile: defaultStore.riderProfile,
      mirrorTarget: roadTarget,
      generatedAtIso: '2026-12-05T17:45:00.000Z',
    });
    const rawText = new TextDecoder('latin1').decode(bytes);
    expect(rawText).toContain('/Filter /FlateDecode');
    expect(bytes.byteLength).toBeLessThan(60_000);

    // Inflate all FlateDecode content streams to verify genuine rendered PDF text
    const buf = Buffer.from(bytes);
    const streamMarker = Buffer.from('stream\n');
    const endStreamMarker = Buffer.from('\nendstream');
    const chunks: string[] = [rawText];
    let pos = 0;
    while (pos < buf.length) {
      const start = buf.indexOf(streamMarker, pos);
      if (start === -1) break;
      const dataStart = start + streamMarker.length;
      const end = buf.indexOf(endStreamMarker, dataStart);
      if (end === -1) break;
      try {
        const inflated = inflateSync(buf.subarray(dataStart, end));
        chunks.push(inflated.toString('latin1'));
      } catch {
        // Non-deflated stream
      }
      pos = end + endStreamMarker.length;
    }
    const text = chunks.join('\n');

    expect(text).toContain('VELOKINETICS');
    expect(text).toContain('Romanian Deadlift');
    expect(text).toContain('What You Do Well');
    expect(text).toContain('What to Improve');
    expect(text).toContain('Road - Balanced');
    expect(text).toContain('Page 1 of 3');
    expect(text).toContain('Page 2 of 3');
    expect(text).toContain('Page 3 of 3');
  });

  it('formats and sanitizes PDF filenames & WinAnsi glyphs cleanly', () => {
    expect(buildPdfFilename(demoWorkout)).toBe('velokinetics-rdl-2026-12-05.pdf');
    expect(buildPdfFilename('squat_back!!', '2026-12-05T17:45:00.000Z')).toBe(
      'velokinetics-squat-back-2026-12-05.pdf'
    );
    expect(sanitizePdfText('↓2.1s / ↑0.9s — Δ3° ≥160°')).toBe('Ecc 2.1s / Con 0.9s - d3° >=160°');
  });

  it('handles edge cases: 0-rep empty set, 12-rep set, missing mirrorTarget/keyframe, and fault-injected red set', () => {
    const emptyWorkout: SavedGymWorkout = {
      ...demoWorkout,
      mirrorTargetLabel: undefined,
      keyFrameSnapshot: undefined,
      reps: [],
      series: [],
      summary: {
        ...demoWorkout.summary,
        totalReps: 0,
        overallScore: 0,
      },
    };
    const emptyDoc = generateGymPdfDocument(emptyWorkout);
    expect(emptyDoc.getNumberOfPages()).toBe(3);

    const twelveReps = Array.from({ length: 14 }, (_, i) => ({
      ...demoWorkout.reps[i % demoWorkout.reps.length],
      repNumber: i + 1,
    }));
    const longWorkout: SavedGymWorkout = {
      ...demoWorkout,
      reps: twelveReps,
      summary: { ...demoWorkout.summary, totalReps: 14 },
    };
    const longBytes = generateGymPdfBytes(longWorkout);
    expect(new TextDecoder('ascii').decode(longBytes.slice(0, 5))).toBe('%PDF-');
    expect(generateGymPdfDocument(longWorkout).getNumberOfPages()).toBe(3);

    const faultySession = generateDemoAnalyzedSession('leg_press', {
      totalReps: 5,
      injectFault: true,
    });
    const faultyWorkout = analyzedSessionToSavedWorkout(faultySession, { source: 'demo' });
    const faultDoc = generateGymPdfDocument(faultyWorkout);
    expect(faultDoc.getNumberOfPages()).toBe(3);
  });

  it('guards chartCanvasRenderer gracefully in headless Node environment without throwing', () => {
    expect(isCanvas2DAvailable()).toBe(false);
    expect(
      renderDisplacementChartPng({
        series: demoWorkout.series,
        reps: demoWorkout.reps,
        topHeightCm: demoWorkout.summary.topHeightCm,
        bottomHeightCm: demoWorkout.summary.bottomHeightCm,
        baselineHeightCm: demoWorkout.summary.baselineHeightCm,
        avgRepTimeSec: demoWorkout.summary.avgRepTimeSec,
        avgRomCm: demoWorkout.summary.avgRomCm,
      })
    ).toBeNull();
    expect(
      renderVelocityPowerChartPng({
        reps: demoWorkout.reps,
        velocityLossPct: demoWorkout.summary.velocityLossPct,
      })
    ).toBeNull();
    expect(renderHipKneeAngleChartPng({ series: demoWorkout.series })).toBeNull();
    expect(renderTorsoShinStabilityChartPng({ series: demoWorkout.series })).toBeNull();
  });
});
