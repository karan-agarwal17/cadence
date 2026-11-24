import { describe, expect, it } from 'vitest';
import { keyPace, sessionProfile } from '../src/engine/profile.ts';
import type { WorkoutStructure } from '../src/schema/workout.ts';

const tempo: WorkoutStructure = {
  kind: 'custom',
  activity: 'running',
  location: 'outdoor',
  displayName: 'Tempo',
  warmup: { goal: { type: 'distance', value: 1.25, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', fastest: 520 }, effort: 'Conversational pace' },
  blocks: [
    {
      iterations: 2,
      steps: [
        { purpose: 'work', step: { goal: { type: 'distance', value: 1, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', target: 415, fastest: 405, slowest: 425 } } },
        { purpose: 'recovery', step: { goal: { type: 'time', seconds: 90 }, recovery: 'walk' } },
      ],
    },
  ],
  cooldown: { goal: { type: 'distance', value: 1.25, unit: 'mi' }, effort: 'Conversational pace' },
};

describe('session profile', () => {
  it('has one segment per step, efforts above warm-up and recoveries lowest', () => {
    const p = sessionProfile(tempo, 'tempo');
    expect(p.map((s) => s.phase)).toEqual(['warmup', 'work', 'recovery', 'work', 'recovery', 'cooldown']);
    expect(p[1]!.level).toBeGreaterThan(p[0]!.level);
    expect(p[2]!.level).toBeLessThan(p[0]!.level);
    // 1 mi at 6:55/mi (415 s) is wider than a 90 s walk.
    expect(p[1]!.weight).toBeCloseTo(415, 0);
    expect(p[2]!.weight).toBe(90);
  });

  it('ranks faster stated paces taller', () => {
    const prog: WorkoutStructure = {
      kind: 'custom', activity: 'running', location: 'outdoor', displayName: 'P',
      blocks: [{ iterations: 1, steps: [
        { purpose: 'work', step: { goal: { type: 'distance', value: 2, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', target: 470 } } },
        { purpose: 'work', step: { goal: { type: 'distance', value: 1, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', target: 450 } } },
      ] }],
    };
    const p = sessionProfile(prog, 'long_run');
    expect(p[1]!.level).toBeGreaterThan(p[0]!.level);
    expect(p[1]!.level).toBe(1);
  });

  it('uses a single bar for distance-only sessions, by type', () => {
    const easy = sessionProfile({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 4.5, unit: 'mi' } }, 'easy');
    const race = sessionProfile({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 13.1, unit: 'mi' } }, 'race');
    expect(easy).toHaveLength(1);
    expect(race[0]!.level).toBeGreaterThan(easy[0]!.level);
  });

  it('key pace prefers a work target over an easy limit', () => {
    expect(keyPace(tempo)).toEqual({ kind: 'target', alert: { type: 'pace', unit: 'mi', target: 415, fastest: 405, slowest: 425 } });
    const easy: WorkoutStructure = { kind: 'custom', activity: 'running', location: 'outdoor', displayName: 'E', blocks: [{ iterations: 1, steps: [{ purpose: 'work', step: { goal: { type: 'distance', value: 4, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', fastest: 520 } } }] }] };
    expect(keyPace(easy)).toEqual({ kind: 'limit', alert: { type: 'pace', unit: 'mi', fastest: 520 } });
    expect(keyPace({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 4, unit: 'mi' } })).toBeNull();
  });
});
