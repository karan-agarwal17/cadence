import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import type { WorkoutStructure } from '@cadence/core';
import { RunRecorder, type Cue } from '../src/features/run/recorder';
import { ChangeBus } from '../src/lib/db/changes';
import { migrateSql } from './migrate-sql';

vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
const { autoMatchActivities, linkActivity, saveRecordedRun, unlinkActivity, activitiesForWorkout } = await import('../src/lib/db/activities');

const M = 1 / 111_195; // ~1 m of latitude

const structure: WorkoutStructure = {
  kind: 'custom',
  activity: 'running',
  location: 'outdoor',
  displayName: 'Intervals',
  warmup: { goal: { type: 'distance', value: 400, unit: 'm' } },
  blocks: [
    {
      iterations: 2,
      steps: [
        { purpose: 'work', step: { goal: { type: 'distance', value: 400, unit: 'm' }, alert: { type: 'pace', unit: 'km', target: 240 } } },
        { purpose: 'recovery', step: { goal: { type: 'time', seconds: 60 }, recovery: 'walk' } },
      ],
    },
  ],
  cooldown: { goal: { type: 'open' } },
};

/** Drives a recorder through simulated time at a steady speed, 4 ticks a second. */
function simulate(r: RunRecorder, clock: { t: number }, seconds: number, speed: number, pos: { m: number }) {
  const cues: Cue[] = [];
  for (let i = 0; i < seconds * 4; i++) {
    clock.t += 250;
    if (r.status === 'running') pos.m += speed / 4;
    if (i % 4 === 0) r.fix({ lat: 51 + pos.m * M, lon: 0, accuracy: 5, t: clock.t });
    cues.push(...r.tick());
  }
  return cues;
}

describe('guided run recorder', () => {
  it('walks through every step with the right cues, then completes', () => {
    const clock = { t: 1_700_000_000_000 };
    const pos = { m: 0 };
    const r = new RunRecorder(structure, 'km', () => clock.t);
    const first = r.start();
    expect(first[0]!.text).toBe('Warm up. 400 meters.');
    // 4 m/s: 400 m warm-up in ~100 s
    const cues = simulate(r, clock, 110, 4, pos);
    expect(cues.map((c) => c.text)).toContain('Rep 1 of 2. Run. 400 meters at 4 o\'clock per kilometer.');
    expect(r.current?.phase).toBe('work');
    // Rest of rep 1 then recovery (60 s), standing still in recovery is fine.
    const more = simulate(r, clock, 100, 4, pos);
    expect(more.some((c) => c.text === 'Walk for 1 minute.')).toBe(true);
    const rest = simulate(r, clock, 300, 4, pos);
    // 1 km at 4 m/s = 250 s = "4 10 per kilometer".
    expect([...more, ...rest].find((c) => c.kind === 'split')?.text).toBe('Kilometer 1. 4 10 per kilometer.');
    expect(r.current?.phase).toBe('cooldown');
    // Open cool-down ends with the lap button.
    const end = r.advance();
    expect(end).toEqual([{ kind: 'done', text: 'Workout complete. Nice work.' }]);
    expect(r.status).toBe('completed');
    const s = r.summary();
    expect(s.distanceM).toBeGreaterThan(1500);
    expect(s.splits.some((x) => x.unit === 'km' && x.index === 1)).toBe(true);
    expect(s.routePolyline).toBeTruthy();
    expect(s.stepResults).toHaveLength(6);
    expect(s.stepResults.every((x) => !x.skipped)).toBe(true);
  });

  it('does not count time or distance while paused', () => {
    const clock = { t: 0 };
    const pos = { m: 0 };
    const r = new RunRecorder(structure, 'km', () => clock.t);
    r.start();
    simulate(r, clock, 20, 3, pos);
    r.pause();
    const t = r.elapsedSeconds();
    const d = r.distanceMeters();
    // Walk 200 m while paused: neither counts.
    for (let i = 0; i < 60; i++) {
      clock.t += 1000;
      pos.m += 3.3;
      r.fix({ lat: 51 + pos.m * M, lon: 0, accuracy: 5, t: clock.t });
    }
    expect(r.elapsedSeconds()).toBe(t);
    expect(r.distanceMeters()).toBe(d);
    r.resume();
    simulate(r, clock, 10, 3, pos);
    expect(r.elapsedSeconds()).toBeCloseTo(t + 10, 0);
    expect(r.distanceMeters() - d).toBeLessThan(40);
  });

  it('tells you to ease off when running faster than the stated pace', () => {
    const clock = { t: 0 };
    const pos = { m: 0 };
    const r = new RunRecorder(
      { kind: 'custom', activity: 'running', location: 'outdoor', displayName: 'Tempo', blocks: [{ iterations: 1, steps: [{ purpose: 'work', step: { goal: { type: 'time', seconds: 600 }, alert: { type: 'pace', unit: 'km', fastest: 290, slowest: 310 } } }] }] },
      'km',
      () => clock.t,
    );
    r.start();
    // 4.5 m/s = 3:42/km, much faster than 4:50-5:10.
    const cues = simulate(r, clock, 120, 4.5, pos);
    const pace = cues.filter((c) => c.kind === 'pace');
    expect(pace[0]?.text).toBe('Ease off a little.');
    // Not nagging: nothing in the first 40 s, then at most once every 40 s.
    expect(pace.length).toBeLessThanOrEqual(3);
    expect(r.paceState()).toBe('fast');
    expect(cues.some((c) => c.text === '30 seconds left.')).toBe(false);
  });

  it('ending early marks the remaining steps skipped', () => {
    const clock = { t: 0 };
    const pos = { m: 0 };
    const r = new RunRecorder(structure, 'km', () => clock.t);
    r.start();
    simulate(r, clock, 30, 3, pos);
    r.finish();
    expect(r.status).toBe('completed');
    const res = r.summary().stepResults;
    expect(res).toHaveLength(6);
    expect(res[0]!.skipped).toBe(false);
    expect(res.slice(1).every((x) => x.skipped)).toBe(true);
  });

  it('works without GPS (treadmill): time steps still advance', () => {
    const clock = { t: 0 };
    const r = new RunRecorder(
      { kind: 'custom', activity: 'running', location: 'outdoor', displayName: 'x', blocks: [{ iterations: 2, steps: [{ purpose: 'work', step: { goal: { type: 'time', seconds: 60 } } }, { purpose: 'recovery', step: { goal: { type: 'time', seconds: 30 }, recovery: 'jog' } }] }] },
      'mi',
      () => clock.t,
    );
    r.start();
    const cues: Cue[] = [];
    for (let i = 0; i < 4 * 200; i++) {
      clock.t += 250;
      cues.push(...r.tick());
    }
    expect(r.status).toBe('completed');
    expect(cues.filter((c) => c.kind === 'step')).toHaveLength(3);
    expect(r.currentPace()).toBe(Number.POSITIVE_INFINITY);
    expect(r.summary().routePolyline).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Linking runs to sessions against the real local schema
// ---------------------------------------------------------------------------

function db() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(migrateSql());
  const d = {
    async getAllAsync<T>(sql: string, ...p: unknown[]) {
      return raw.prepare(sql).all(...(p as never[])) as T[];
    },
    async getFirstAsync<T>(sql: string, ...p: unknown[]) {
      return (raw.prepare(sql).get(...(p as never[])) as T | undefined) ?? null;
    },
    async runAsync(sql: string, ...p: unknown[]) {
      const r = raw.prepare(sql).run(...(p as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    async withTransactionAsync(fn: () => Promise<void>) {
      raw.exec('BEGIN');
      try {
        await fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const ts = '2026-11-20T00:00:00Z';
  raw.exec(`INSERT INTO plans (id, user_id, title, goal, distance_unit, start_date, end_date, week_count, status, source, created_at, updated_at)
            VALUES ('p1', 'u1', 'Half', 'half_marathon', 'mi', '2026-11-16', '2027-03-01', 16, 'active', 'x', '${ts}', '${ts}')`);
  const workout = (id: string, date: string, meters: number, status = 'planned') =>
    raw.exec(`INSERT INTO workouts (id, user_id, plan_id, week_number, day_of_week, scheduled_date, original_date, type, title, raw_title, distance_m, structure, status, created_at, updated_at)
              VALUES ('${id}', 'u1', 'p1', 2, 2, '${date}', '${date}', 'easy', 'Easy', 'Easy', ${meters}, '{}', '${status}', '${ts}', '${ts}')`);
  const stravaRun = (id: string, date: string, meters: number, sport = 'Run') =>
    raw.exec(`INSERT INTO activities (id, user_id, started_at, ended_at, moving_seconds, distance_m, source, external_id, sport, local_date, created_at, updated_at, dirty)
              VALUES ('${id}', 'u1', '${date}T07:00:00Z', '${date}T07:40:00Z', 2400, ${meters}, 'strava', '${id}', '${sport}', '${date}', '${ts}', '${ts}', 0)`);
  return { raw, d: d as never, workout, stravaRun };
}

const status = (raw: DatabaseSync, id: string) => (raw.prepare('SELECT status FROM workouts WHERE id = ?').get(id) as { status: string }).status;

describe('linking runs to sessions', () => {
  it('marks the matching session done, once, and never re-links an unlinked run', async () => {
    const { raw, d, workout, stravaRun } = db();
    const bus = new ChangeBus();
    workout('w1', '2026-11-24', 8000);
    workout('w2', '2026-11-26', 5000);
    stravaRun('a1', '2026-11-24', 8100);
    stravaRun('a2', '2026-11-25', 20000, 'Ride');
    expect(await autoMatchActivities(d, bus)).toBe(1);
    expect(status(raw, 'w1')).toBe('completed');
    expect(status(raw, 'w2')).toBe('planned');
    const linked = await activitiesForWorkout(d, 'w1');
    expect(linked.map((a) => a.id)).toEqual(['a1']);
    // Pushed on the next sync.
    expect((raw.prepare('SELECT dirty FROM activities WHERE id = ?').get('a1') as { dirty: number }).dirty).toBe(1);

    await unlinkActivity(d, bus, linked[0]!);
    expect(status(raw, 'w1')).toBe('planned');
    expect(await autoMatchActivities(d, bus)).toBe(0);
    expect(status(raw, 'w1')).toBe('planned');

    await linkActivity(d, bus, 'a1', 'w1');
    expect(status(raw, 'w1')).toBe('completed');
  });

  it('a run recorded in Cadence completes its session and is never re-matched', async () => {
    const { raw, d, workout } = db();
    const bus = new ChangeBus();
    workout('w1', '2026-11-24', 8000);
    await saveRecordedRun(d, bus, 'u1', {
      workoutId: 'w1',
      startedAt: '2026-11-24T07:00:00.000Z',
      endedAt: '2026-11-24T07:45:00.000Z',
      movingSeconds: 2650,
      distanceM: 8040,
      splits: [],
      stepResults: [],
      routePolyline: null,
    });
    expect(status(raw, 'w1')).toBe('completed');
    expect(await autoMatchActivities(d, bus)).toBe(0);
    const a = await activitiesForWorkout(d, 'w1');
    expect(a[0]!.source).toBe('app');
  });
});
