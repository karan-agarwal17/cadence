import type { Alert, Goal, Step, WorkoutStructure } from '../schema/workout.ts';

/**
 * Serialises a workout into the payload a native WorkoutKit bridge will read.
 * The Swift side maps it one-to-one:
 *
 *   goal      -> WorkoutGoal.distance(value, UnitLength) | .time(value, .seconds) | .open
 *   alert     -> SpeedRangeAlert (pace -> m/s) | HeartRateZoneAlert | HeartRateRangeAlert | CadenceRangeAlert
 *   'goal'    -> SingleGoalWorkout(activity: .running, location:, goal:)
 *   'custom'  -> CustomWorkout(activity:, location:, displayName:, warmup:, blocks:, cooldown:)
 *
 * Speeds are sent in m/s because WorkoutKit takes speed, not pace. A slower
 * pace limit becomes a lower speed limit.
 *
 * Pace alerts map only when WorkoutKit can say the same thing:
 *   stated range (fastest + slowest)  -> SpeedRangeAlert
 *   single target                     -> SpeedThresholdAlert
 *   one-sided limit ("no faster than") -> left out and listed in `omitted`
 */
export interface WKGoal {
  kind: 'open' | 'distance' | 'time';
  value?: number;
  unit?: 'meters' | 'kilometers' | 'miles' | 'seconds';
}
export type WKAlert =
  | { kind: 'speedRange'; minMetersPerSecond: number; maxMetersPerSecond: number }
  | { kind: 'speedThreshold'; metersPerSecond: number }
  | { kind: 'heartRateZone'; zone: number }
  | { kind: 'heartRateRange'; min: number; max: number }
  | { kind: 'cadenceRange'; min: number; max: number };
export interface WKStep {
  goal: WKGoal;
  alert?: WKAlert;
  displayName?: string;
}
export type WKWorkout =
  | { type: 'singleGoal'; activity: 'running'; location: 'outdoor' | 'indoor' | 'unknown'; goal: WKGoal; displayName: string }
  | {
      type: 'custom';
      activity: 'running';
      location: 'outdoor' | 'indoor' | 'unknown';
      displayName: string;
      warmup?: WKStep;
      blocks: { iterations: number; steps: { purpose: 'work' | 'recovery'; step: WKStep }[] }[];
      cooldown?: WKStep;
    };

const UNIT: Record<'m' | 'km' | 'mi', WKGoal['unit']> = { m: 'meters', km: 'kilometers', mi: 'miles' };

function goal(g: Goal): WKGoal {
  if (g.type === 'distance') return { kind: 'distance', value: g.value, unit: UNIT[g.unit] };
  if (g.type === 'time') return { kind: 'time', value: g.seconds, unit: 'seconds' };
  return { kind: 'open' };
}

const METERS: Record<'km' | 'mi', number> = { km: 1000, mi: 1609.344 };

function alert(a: Alert | undefined, omitted: string[], where: string): WKAlert | undefined {
  if (!a) return undefined;
  switch (a.type) {
    case 'pace': {
      const m = METERS[a.unit];
      if (a.fastest !== undefined && a.slowest !== undefined) {
        return { kind: 'speedRange', minMetersPerSecond: m / a.slowest, maxMetersPerSecond: m / a.fastest };
      }
      if (a.target !== undefined) return { kind: 'speedThreshold', metersPerSecond: m / a.target };
      omitted.push(`${where}: one-sided pace limit has no WorkoutKit equivalent`);
      return undefined;
    }
    case 'heartRateZone':
      return { kind: 'heartRateZone', zone: a.zone };
    case 'heartRateRange':
      return { kind: 'heartRateRange', min: a.minBpm, max: a.maxBpm };
    case 'cadence':
      return { kind: 'cadenceRange', min: a.minSpm, max: a.maxSpm };
  }
}

export interface WKResult {
  workout: WKWorkout;
  /** Details that could not be expressed in WorkoutKit (shown to the user, never silently lost). */
  omitted: string[];
}

export function toWorkoutKit(structure: WorkoutStructure, displayName: string): WKResult {
  const omitted: string[] = [];
  const step = (s: Step, where: string): WKStep => {
    const out: WKStep = { goal: goal(s.goal) };
    const a = alert(s.alert, omitted, where);
    if (a) out.alert = a;
    if (s.displayName) out.displayName = s.displayName;
    return out;
  };
  if (structure.kind === 'goal') {
    return { workout: { type: 'singleGoal', activity: 'running', location: structure.location, goal: goal(structure.goal), displayName }, omitted };
  }
  const workout: WKWorkout = {
    type: 'custom',
    activity: 'running',
    location: structure.location,
    displayName: structure.displayName || displayName,
    blocks: structure.blocks.map((b, bi) => ({
      iterations: b.iterations,
      steps: b.steps.map((s, si) => ({ purpose: s.purpose, step: step(s.step, `block ${bi + 1} step ${si + 1}`) })),
    })),
  };
  if (structure.warmup) workout.warmup = step(structure.warmup, 'warm-up');
  if (structure.cooldown) workout.cooldown = step(structure.cooldown, 'cool-down');
  return { workout, omitted };
}
