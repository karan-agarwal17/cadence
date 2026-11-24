import type { PaceAlert, WorkoutStructure, WorkoutType } from '../schema/workout.ts';
import { toMeters } from '../units.ts';
import { buildTimeline, type StepPhase } from './timeline.ts';

/**
 * Session "shape" for visualisation: one segment per step in run order (repeats
 * expanded), sized by roughly how long it takes and raised by how hard it is.
 *
 * This is drawing guidance, not data: nothing here is shown as a number. It
 * uses only what the structure states (distances, times, paces). Where a pace
 * is missing it falls back to the step's role, never to an invented target.
 */

export interface ProfileSegment {
  phase: StepPhase;
  /** Relative width (any unit; the renderer normalises). */
  weight: number;
  /** Effort from 0 (rest) to 1 (hardest in this session). */
  level: number;
}

/** Nominal effort when a session is a single distance with no steps. */
const TYPE_LEVEL: Record<WorkoutType, number> = {
  recovery: 0.3,
  easy: 0.4,
  long_run: 0.48,
  other: 0.5,
  tempo: 0.72,
  hills: 0.8,
  intervals: 0.86,
  time_trial: 0.95,
  race: 1,
};

/** Nominal speed used only to size distance steps that have no pace. */
const NOMINAL_SECONDS_PER_METER = 0.36; // 6:00/km

function paceSecondsPerMeter(alert: PaceAlert): number | null {
  const per = alert.unit === 'mi' ? 1609.344 : 1000;
  const p = alert.target ?? (alert.fastest !== undefined && alert.slowest !== undefined ? (alert.fastest + alert.slowest) / 2 : undefined);
  return p === undefined ? null : p / per;
}

export function sessionProfile(structure: WorkoutStructure, type: WorkoutType): ProfileSegment[] {
  const timeline = buildTimeline(structure);
  if (structure.kind === 'goal' || timeline.length === 1) {
    return [{ phase: timeline[0]?.phase ?? 'goal', weight: 1, level: TYPE_LEVEL[type] }];
  }

  const paces = timeline.map((t) => (t.step.alert?.type === 'pace' ? paceSecondsPerMeter(t.step.alert) : null));
  const stated = paces.filter((p): p is number => p !== null);
  const fastest = stated.length ? Math.min(...stated) : null;
  const slowest = stated.length ? Math.max(...stated) : null;

  return timeline.map((t, i) => {
    const g = t.step.goal;
    const pace = paces[i] ?? null;
    const weight =
      g.type === 'time' ? g.seconds : g.type === 'distance' ? toMeters(g.value, g.unit) * (pace ?? NOMINAL_SECONDS_PER_METER) : 60;

    let level: number;
    if (t.phase === 'recovery') level = 0.14;
    else if (pace !== null && fastest !== null && slowest !== null) {
      // Faster stated pace -> taller, spread across the upper band.
      level = slowest === fastest ? 0.82 : 0.55 + (0.45 * (slowest - pace)) / (slowest - fastest);
    } else if (t.phase === 'warmup' || t.phase === 'cooldown' || t.step.effort) level = 0.36;
    else level = 0.6; // a work step described only by effort ("hard", "uphill")
    return { phase: t.phase, weight: Math.max(weight, 1), level };
  });
}

/**
 * The pace that best summarises the session: the first work step's stated
 * target (or range); otherwise an easy-run limit. Null when Runna gave none.
 */
export function keyPace(structure: WorkoutStructure): { alert: PaceAlert; kind: 'target' | 'limit' } | null {
  const timeline = buildTimeline(structure);
  let limit: PaceAlert | null = null;
  for (const t of timeline) {
    const a = t.step.alert;
    if (a?.type !== 'pace') continue;
    if (t.phase === 'work' || t.phase === 'goal') {
      if (a.target !== undefined || (a.fastest !== undefined && a.slowest !== undefined)) return { alert: a, kind: 'target' };
      limit ??= a;
    } else limit ??= a;
  }
  return limit ? { alert: limit, kind: 'limit' } : null;
}
