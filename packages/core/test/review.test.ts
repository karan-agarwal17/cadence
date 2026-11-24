import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { importPdf } from '../src/pdf/import-pdf.ts';
import { confirmDraft, needsAttention, reviewProblems, setPlanStart, updateWorkout } from '../src/import/review.ts';
import type { ImportDraft } from '../src/schema/import.ts';

let draft: ImportDraft;
beforeAll(async () => {
  const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL('../fixtures/half-marathon-16wk.pdf', import.meta.url))));
  draft = await importPdf(bytes, { fileName: 'h.pdf', sha256: null, referenceDate: new Date('2026-11-24T00:00:00Z') });
});

describe('review', () => {
  it('saves a cleanly read plan without ticking each session', () => {
    expect(draft.workouts.every((w) => !needsAttention(draft, w))).toBe(true);
    expect(reviewProblems(draft, new Set())).toEqual([]);
    expect(confirmDraft(draft, new Set()).ok).toBe(true);
  });

  it('requires a tick on sessions that need attention', () => {
    const flagged: ImportDraft = { ...draft, issues: [{ severity: 'warning', code: 'x', message: 'odd', workoutKey: 'w02-d3' }] };
    expect(needsAttention(flagged, flagged.workouts.find((w) => w.key === 'w02-d3')!)).toBe(true);
    expect(reviewProblems(flagged, new Set()).map((p) => p.workoutKey)).toEqual(['w02-d3']);
    expect(reviewProblems(flagged, new Set(['w02-d3']))).toEqual([]);
    const missing = updateWorkout(draft, 'w01-d1', { distance: null });
    expect(needsAttention(missing, missing.workouts[0]!)).toBe(false); // an open run is a valid, deliberate choice
  });

  it('confirms a fully verified plan', () => {
    const res = confirmDraft(draft, new Set(draft.workouts.map((w) => w.key)), { title: 'Spring Half' });
    if (!res.ok) throw new Error('expected ok');
    expect(res.plan).toMatchObject({ title: 'Spring Half', startDate: '2026-12-14', endDate: '2027-04-04', raceDate: '2027-04-03', weekCount: 16 });
    expect(res.plan.workouts).toHaveLength(32);
  });

  it('shifts every workout when the start date moves', () => {
    const moved = setPlanStart(draft, '2027-01-04');
    expect(moved.workouts[0]!.date).toBe('2027-01-04');
    expect(moved.plan.raceDate).toBe('2027-04-24');
    expect(moved.weeks[15]!.startDate).toBe('2027-04-19');
    expect(() => setPlanStart(draft, '2027-01-05')).toThrow();
  });

  it('updates distance and rebuilds the goal', () => {
    const d = updateWorkout(draft, 'w01-d1', { distance: { value: 8, unit: 'km' }, type: 'recovery', date: '2026-12-15' });
    const w = d.workouts.find((x) => x.key === 'w01-d1')!;
    expect(w.distance).toEqual({ value: 8, unit: 'km', meters: 8000 });
    expect(w.structure).toEqual({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 8, unit: 'km' } });
    expect(w.type).toBe('recovery');
    expect([w.weekNumber, w.dayOfWeek]).toEqual([1, 2]);
    const open = updateWorkout(draft, 'w01-d1', { distance: null }).workouts[0]!;
    expect(open.structure).toMatchObject({ goal: { type: 'open' } });
  });
});
