import { describe, expect, it } from 'vitest';
import { buildTimeline, createSession, plannedDistanceMeters, reduceSession, stepProgress, toWorkoutKit, type SessionAction, type SessionState } from '../src/engine/index.ts';
import type { WorkoutStructure } from '../src/schema/workout.ts';

const intervals: WorkoutStructure = {
  kind: 'custom',
  activity: 'running',
  location: 'outdoor',
  displayName: '800m Repeats',
  warmup: { goal: { type: 'distance', value: 1, unit: 'mi' } },
  blocks: [
    {
      iterations: 3,
      steps: [
        { purpose: 'work', step: { goal: { type: 'distance', value: 800, unit: 'm' }, alert: { type: 'pace', unit: 'km', fastest: 250, slowest: 260 } } },
        { purpose: 'recovery', step: { goal: { type: 'time', seconds: 90 } } },
      ],
    },
  ],
  cooldown: { goal: { type: 'open' } },
};

function run(state: SessionState, actions: SessionAction[]) {
  const events: string[] = [];
  for (const a of actions) {
    const r = reduceSession(state, a);
    state = r.state;
    events.push(...r.events.map((e) => (e.type === 'workoutCompleted' ? 'done' : `${e.type}:${e.step.index}`)));
  }
  return { state, events };
}

describe('timeline', () => {
  it('expands repeats in order', () => {
    const t = buildTimeline(intervals);
    expect(t.map((s) => s.phase)).toEqual(['warmup', 'work', 'recovery', 'work', 'recovery', 'work', 'recovery', 'cooldown']);
    expect(t[3]!.label).toBe('Run · 2 of 3');
    expect(plannedDistanceMeters(intervals)).toBeNull();
    expect(plannedDistanceMeters({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 5, unit: 'km' } })).toBe(5000);
  });
});

describe('session', () => {
  it('advances on distance and time goals and carries overshoot forward', () => {
    let { state, events } = run(createSession(intervals), [{ type: 'start' }]);
    expect(events).toEqual(['stepStarted:0']);
    // Warm-up is 1609.344 m; this sample overshoots by ~90 m into rep 1.
    ({ state, events } = run(state, [{ type: 'sample', sample: { elapsedSeconds: 600, distanceMeters: 1700 } }]));
    expect(events).toEqual(['stepCompleted:0', 'stepStarted:1']);
    expect(state.stepStart.distanceMeters).toBeCloseTo(1609.344);
    expect(stepProgress(state)).toBeCloseTo((1700 - 1609.344) / 800);
    ({ state, events } = run(state, [{ type: 'sample', sample: { elapsedSeconds: 800, distanceMeters: 2409.344 } }]));
    expect(events).toEqual(['stepCompleted:1', 'stepStarted:2']);
    ({ state, events } = run(state, [{ type: 'sample', sample: { elapsedSeconds: 891, distanceMeters: 2600 } }]));
    expect(events).toEqual(['stepCompleted:2', 'stepStarted:3']);
    expect(state.stepStart.elapsedSeconds).toBe(890);
  });

  it('ignores samples while paused and finishes open steps on advance', () => {
    let { state } = run(createSession(intervals), [{ type: 'start' }, { type: 'pause' }, { type: 'sample', sample: { elapsedSeconds: 10, distanceMeters: 5000 } }]);
    expect(state.current).toBe(0);
    const r = run(state, [{ type: 'resume' }, { type: 'finish' }]);
    expect(r.state.status).toBe('completed');
    expect(r.state.results).toHaveLength(8);
    expect(r.state.results.slice(1).every((x) => x.skipped)).toBe(true);
  });
});

describe('WorkoutKit payload', () => {
  it('maps goal workouts to SingleGoalWorkout', () => {
    expect(toWorkoutKit({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 4.5, unit: 'mi' } }, 'Easy Run').workout).toEqual({
      type: 'singleGoal', activity: 'running', location: 'outdoor', displayName: 'Easy Run', goal: { kind: 'distance', value: 4.5, unit: 'miles' },
    });
  });
  it('converts pace ranges to speed ranges', () => {
    const wk = toWorkoutKit(intervals, 'x').workout;
    if (wk.type !== 'custom') throw new Error();
    expect(wk.blocks[0]!.steps[0]!.step.alert).toEqual({ kind: 'speedRange', minMetersPerSecond: 1000 / 260, maxMetersPerSecond: 1000 / 250 });
  });
});
