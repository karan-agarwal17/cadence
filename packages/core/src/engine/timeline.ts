import type { Goal, Step, WorkoutStructure } from '../schema/workout.ts';
import { toMeters } from '../units.ts';

export type StepPhase = 'warmup' | 'work' | 'recovery' | 'cooldown' | 'goal';

/** One step of a workout, flattened in run order (repeats expanded). */
export interface TimelineStep {
  index: number;
  phase: StepPhase;
  step: Step;
  /** Index of the interval block, if inside one. */
  blockIndex: number | null;
  /** 1-based repeat number within the block. */
  iteration: number | null;
  iterations: number | null;
  /** Label for UI and voice cues, e.g. "Rep 3 of 6". */
  label: string;
}

function defaultName(phase: StepPhase): string {
  switch (phase) {
    case 'warmup':
      return 'Warm up';
    case 'cooldown':
      return 'Cool down';
    case 'recovery':
      return 'Recover';
    case 'work':
      return 'Run';
    case 'goal':
      return 'Run';
  }
}

/** Flattens a structured workout into the ordered steps the runner will do. */
export function buildTimeline(structure: WorkoutStructure): TimelineStep[] {
  const out: TimelineStep[] = [];
  const push = (phase: StepPhase, step: Step, blockIndex: number | null, iteration: number | null, iterations: number | null) => {
    const base = step.displayName ?? defaultName(phase);
    const label = iteration !== null && iterations !== null && iterations > 1 ? `${base} · ${iteration} of ${iterations}` : base;
    out.push({ index: out.length, phase, step, blockIndex, iteration, iterations, label });
  };

  if (structure.kind === 'goal') {
    push('goal', { goal: structure.goal }, null, null, null);
    return out;
  }

  if (structure.warmup) push('warmup', structure.warmup, null, null, null);
  structure.blocks.forEach((block, blockIndex) => {
    for (let it = 1; it <= block.iterations; it++) {
      for (const s of block.steps) push(s.purpose, s.step, blockIndex, it, block.iterations);
    }
  });
  if (structure.cooldown) push('cooldown', structure.cooldown, null, null, null);
  return out;
}

export function goalMeters(goal: Goal): number | null {
  return goal.type === 'distance' ? toMeters(goal.value, goal.unit) : null;
}

/** Planned total distance, or null if any step is time-based or open. */
export function plannedDistanceMeters(structure: WorkoutStructure): number | null {
  let total = 0;
  for (const t of buildTimeline(structure)) {
    const m = goalMeters(t.step.goal);
    if (m === null) return null;
    total += m;
  }
  return total;
}
