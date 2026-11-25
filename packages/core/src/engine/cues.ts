import type { Goal, PaceAlert, Step } from '../schema/workout.ts';
import { METERS_PER_KM, METERS_PER_MILE } from '../units.ts';
import type { TimelineStep } from './timeline.ts';

/**
 * Spoken and on-screen cues for a guided run. Everything said comes from the
 * plan: if Runna didn't give a pace, no pace is announced.
 */

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function spokenDuration(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m === 0) return plural(sec, 'second', 'seconds');
  if (sec === 0) return plural(m, 'minute', 'minutes');
  return `${plural(m, 'minute', 'minutes')} ${plural(sec, 'second', 'seconds')}`;
}

export function spokenGoal(goal: Goal): string {
  switch (goal.type) {
    case 'open':
      return 'until you tap next';
    case 'time':
      return spokenDuration(goal.seconds);
    case 'distance': {
      const v = Number(goal.value.toFixed(2));
      if (goal.unit === 'm') return `${v} meters`;
      if (goal.unit === 'km') return `${v} ${v === 1 ? 'kilometer' : 'kilometers'}`;
      return `${v} ${v === 1 ? 'mile' : 'miles'}`;
    }
  }
}

/** "6 55" reads naturally as "six fifty-five" in every TTS voice we tried. */
export function spokenPace(seconds: number, unit: 'km' | 'mi'): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  const tail = sec === 0 ? "o'clock" : sec < 10 ? `oh ${sec}` : String(sec);
  return `${m} ${tail} per ${unit === 'km' ? 'kilometer' : 'mile'}`;
}

export function spokenAlert(alert: Step['alert']): string | null {
  if (!alert || alert.type !== 'pace') return null;
  if (alert.target !== undefined) return `at ${spokenPace(alert.target, alert.unit)}`;
  if (alert.fastest !== undefined && alert.slowest !== undefined) {
    return `between ${spokenPace(alert.fastest, alert.unit)} and ${spokenPace(alert.slowest, alert.unit)}`;
  }
  if (alert.fastest !== undefined) return `no faster than ${spokenPace(alert.fastest, alert.unit)}`;
  if (alert.slowest !== undefined) return `no slower than ${spokenPace(alert.slowest, alert.unit)}`;
  return null;
}

const RECOVERY_VERB = { walk: 'Walk', jog: 'Jog', stand: 'Rest', unspecified: 'Recover' } as const;

/** What to say when a step starts. */
export function stepCue(t: TimelineStep): string {
  const step = t.step;
  const parts: string[] = [];
  if (t.phase === 'recovery') {
    parts.push(`${RECOVERY_VERB[step.recovery ?? 'unspecified']} for ${spokenGoal(step.goal)}.`);
  } else {
    const name = t.phase === 'warmup' ? 'Warm up' : t.phase === 'cooldown' ? 'Cool down' : (step.displayName ?? 'Run');
    const rep = t.iteration !== null && t.iterations !== null && t.iterations > 1 ? `Rep ${t.iteration} of ${t.iterations}. ` : '';
    const pace = spokenAlert(step.alert);
    parts.push(`${rep}${name}. ${spokenGoal(step.goal)}${pace ? ` ${pace}` : ''}.`);
  }
  if (step.effort) parts.push(`${step.effort}.`);
  return parts.join(' ').replace(/\.\./g, '.');
}

export type PaceStatus = 'fast' | 'slow' | 'on';

/** How far either side of a single stated target still counts as on pace. */
export const TARGET_TOLERANCE_SECONDS = 10;

/**
 * Compares a current pace (seconds per alert unit) with the plan's pace.
 * Limits are one-sided: "no faster than 8:40" never says "too slow".
 */
export function paceStatus(alert: PaceAlert, current: number): PaceStatus | null {
  if (!Number.isFinite(current) || current <= 0) return null;
  const fastest = alert.fastest ?? (alert.target !== undefined ? alert.target - TARGET_TOLERANCE_SECONDS : undefined);
  const slowest = alert.slowest ?? (alert.target !== undefined ? alert.target + TARGET_TOLERANCE_SECONDS : undefined);
  if (fastest !== undefined && current < fastest) return 'fast';
  if (slowest !== undefined && current > slowest) return 'slow';
  return 'on';
}

export function paceFeedback(status: PaceStatus): string | null {
  if (status === 'fast') return 'Ease off a little.';
  if (status === 'slow') return 'Pick it up a little.';
  return null;
}

/** Converts meters/second to seconds per km or mile. */
export function paceFromSpeed(metersPerSecond: number, unit: 'km' | 'mi'): number {
  if (!(metersPerSecond > 0)) return Number.POSITIVE_INFINITY;
  return (unit === 'km' ? METERS_PER_KM : METERS_PER_MILE) / metersPerSecond;
}

/** "Mile 3. 7 oh 2 per mile." */
export function splitCue(index: number, unit: 'km' | 'mi', seconds: number): string {
  return `${unit === 'km' ? 'Kilometer' : 'Mile'} ${index}. ${spokenPace(seconds, unit)}.`;
}
