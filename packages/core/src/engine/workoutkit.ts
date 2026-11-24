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
 */
export interface WKGoal {
  kind: 'open' | 'distance' | 'time';
  value?: number;
  unit?: 'meters' | 'kilometers' | 'miles' | 'seconds';
}
export type WKAlert =
  | { kind: 'speedRange'; minMetersPerSecond: number; maxMetersPerSecond: number }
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

function alert(a: Alert | undefined): WKAlert | undefined {
  if (!a) return undefined;
  switch (a.type) {
    case 'pace':
      return {
        kind: 'speedRange',
        minMetersPerSecond: 1000 / Math.max(a.minSecondsPerKm, a.maxSecondsPerKm),
        maxMetersPerSecond: 1000 / Math.min(a.minSecondsPerKm, a.maxSecondsPerKm),
      };
    case 'heartRateZone':
      return { kind: 'heartRateZone', zone: a.zone };
    case 'heartRateRange':
      return { kind: 'heartRateRange', min: a.minBpm, max: a.maxBpm };
    case 'cadence':
      return { kind: 'cadenceRange', min: a.minSpm, max: a.maxSpm };
  }
}

function step(s: Step): WKStep {
  return { goal: goal(s.goal), alert: alert(s.alert), displayName: s.displayName };
}

export function toWorkoutKit(structure: WorkoutStructure, displayName: string): WKWorkout {
  if (structure.kind === 'goal') {
    return { type: 'singleGoal', activity: 'running', location: structure.location, goal: goal(structure.goal), displayName };
  }
  return {
    type: 'custom',
    activity: 'running',
    location: structure.location,
    displayName: structure.displayName || displayName,
    warmup: structure.warmup ? step(structure.warmup) : undefined,
    blocks: structure.blocks.map((b) => ({
      iterations: b.iterations,
      steps: b.steps.map((s) => ({ purpose: s.purpose, step: step(s.step) })),
    })),
    cooldown: structure.cooldown ? step(structure.cooldown) : undefined,
  };
}
