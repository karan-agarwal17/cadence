import type { WorkoutStructure } from '../schema/workout.ts';
import { buildTimeline, goalMeters, type TimelineStep } from './timeline.ts';

/**
 * Guided-run state machine. Pure and deterministic: the platform layer (GPS,
 * HealthKit, or the Watch) feeds it samples and acts on the events it returns.
 * The same reducer can run on the phone today and be ported to the Watch, since
 * it is a straight mapping of WorkoutKit's step semantics.
 */

export interface Sample {
  /** Seconds of moving (unpaused) time since the start. */
  elapsedSeconds: number;
  /** Meters covered since the start. */
  distanceMeters: number;
}

export type SessionStatus = 'ready' | 'running' | 'paused' | 'completed';

export interface StepResult {
  index: number;
  startSeconds: number;
  endSeconds: number;
  startMeters: number;
  endMeters: number;
  skipped: boolean;
}

export interface SessionState {
  status: SessionStatus;
  timeline: TimelineStep[];
  current: number;
  stepStart: Sample;
  last: Sample;
  results: StepResult[];
}

export type SessionEvent =
  | { type: 'stepStarted'; step: TimelineStep }
  | { type: 'stepCompleted'; step: TimelineStep; result: StepResult }
  | { type: 'workoutCompleted'; results: StepResult[] };

export type SessionAction =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'sample'; sample: Sample }
  /** Ends the current step now: a lap press for open goals, or a manual skip. */
  | { type: 'advance'; skipped?: boolean }
  | { type: 'finish' };

const ZERO: Sample = { elapsedSeconds: 0, distanceMeters: 0 };

export function createSession(structure: WorkoutStructure): SessionState {
  const timeline = buildTimeline(structure);
  if (timeline.length === 0) throw new Error('Workout has no steps');
  return { status: 'ready', timeline, current: 0, stepStart: ZERO, last: ZERO, results: [] };
}

/** How far through the current step the runner is, from 0 to 1, or null for open goals. */
export function stepProgress(state: SessionState): number | null {
  const step = state.timeline[state.current];
  if (!step) return 1;
  const goal = step.step.goal;
  if (goal.type === 'distance') {
    const target = goalMeters(goal)!;
    return Math.min(1, (state.last.distanceMeters - state.stepStart.distanceMeters) / target);
  }
  if (goal.type === 'time') {
    return Math.min(1, (state.last.elapsedSeconds - state.stepStart.elapsedSeconds) / goal.seconds);
  }
  return null;
}

/** What is left of the current step, in the goal's own terms. */
export function stepRemaining(state: SessionState): { meters?: number; seconds?: number } | null {
  const step = state.timeline[state.current];
  if (!step) return null;
  const goal = step.step.goal;
  if (goal.type === 'distance') {
    return { meters: Math.max(0, goalMeters(goal)! - (state.last.distanceMeters - state.stepStart.distanceMeters)) };
  }
  if (goal.type === 'time') {
    return { seconds: Math.max(0, goal.seconds - (state.last.elapsedSeconds - state.stepStart.elapsedSeconds)) };
  }
  return null;
}

function completeCurrent(state: SessionState, at: Sample, skipped: boolean, events: SessionEvent[]): SessionState {
  const step = state.timeline[state.current]!;
  const result: StepResult = {
    index: step.index,
    startSeconds: state.stepStart.elapsedSeconds,
    endSeconds: at.elapsedSeconds,
    startMeters: state.stepStart.distanceMeters,
    endMeters: at.distanceMeters,
    skipped,
  };
  events.push({ type: 'stepCompleted', step, result });
  const results = [...state.results, result];
  const next = state.current + 1;
  if (next >= state.timeline.length) {
    events.push({ type: 'workoutCompleted', results });
    return { ...state, status: 'completed', current: next, results, stepStart: at, last: at };
  }
  events.push({ type: 'stepStarted', step: state.timeline[next]! });
  return { ...state, current: next, results, stepStart: at, last: at };
}

function goalReached(step: TimelineStep, start: Sample, now: Sample): boolean {
  const goal = step.step.goal;
  if (goal.type === 'distance') return now.distanceMeters - start.distanceMeters >= goalMeters(goal)!;
  if (goal.type === 'time') return now.elapsedSeconds - start.elapsedSeconds >= goal.seconds;
  return false;
}

export function reduceSession(state: SessionState, action: SessionAction): { state: SessionState; events: SessionEvent[] } {
  const events: SessionEvent[] = [];
  switch (action.type) {
    case 'start': {
      if (state.status !== 'ready') return { state, events };
      events.push({ type: 'stepStarted', step: state.timeline[0]! });
      return { state: { ...state, status: 'running' }, events };
    }
    case 'pause':
      return { state: state.status === 'running' ? { ...state, status: 'paused' } : state, events };
    case 'resume':
      return { state: state.status === 'paused' ? { ...state, status: 'running' } : state, events };
    case 'sample': {
      if (state.status !== 'running') return { state, events };
      let s: SessionState = { ...state, last: action.sample };
      // A single sample can finish several short steps (e.g. after a GPS gap).
      // Excess distance carries into the next step.
      while (s.status === 'running') {
        const step = s.timeline[s.current]!;
        if (!goalReached(step, s.stepStart, action.sample)) break;
        const goal = step.step.goal;
        const boundary: Sample =
          goal.type === 'distance'
            ? { elapsedSeconds: action.sample.elapsedSeconds, distanceMeters: s.stepStart.distanceMeters + goalMeters(goal)! }
            : goal.type === 'time'
              ? { elapsedSeconds: s.stepStart.elapsedSeconds + goal.seconds, distanceMeters: action.sample.distanceMeters }
              : action.sample;
        s = completeCurrent(s, boundary, false, events);
        if (s.status === 'running') s = { ...s, last: action.sample };
      }
      return { state: s, events };
    }
    case 'advance': {
      if (state.status !== 'running' && state.status !== 'paused') return { state, events };
      return { state: completeCurrent(state, state.last, action.skipped ?? false, events), events };
    }
    case 'finish': {
      if (state.status === 'completed' || state.status === 'ready') return { state, events };
      let s = state;
      // The current step ends where the runner stopped; any steps not reached are marked skipped.
      s = completeCurrent(s, s.last, false, events);
      while (s.status !== 'completed') s = completeCurrent(s, s.last, true, events);
      return { state: s, events };
    }
  }
}
