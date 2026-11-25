import { describe, expect, it } from 'vitest';
import {
  addFix,
  breakTrack,
  buildTimeline,
  computeSplits,
  decodePolyline,
  emptyTrack,
  encodePolyline,
  fromStravaActivity,
  haversine,
  isStravaRun,
  matchActivities,
  paceStatus,
  spokenGoal,
  spokenPace,
  splitPace,
  stepCue,
  thinPoints,
  type MatchActivity,
  type MatchWorkout,
  type WorkoutStructure,
} from '../src/index.ts';

// ~1 m of latitude in degrees.
const M = 1 / 111_195;

describe('GPS track', () => {
  it('measures distance along accepted fixes', () => {
    let s = emptyTrack();
    for (let i = 0; i <= 100; i++) s = addFix(s, { lat: 51 + i * 10 * M, lon: 0, accuracy: 5, t: i * 3000 });
    expect(s.distanceMeters).toBeGreaterThan(995);
    expect(s.distanceMeters).toBeLessThan(1005);
    expect(s.points).toHaveLength(101);
  });

  it('ignores inaccurate fixes and impossible jumps', () => {
    let s = emptyTrack();
    s = addFix(s, { lat: 51, lon: 0, accuracy: 5, t: 0 });
    s = addFix(s, { lat: 51 + 50 * M, lon: 0, accuracy: 80, t: 10_000 });
    expect(s.points).toHaveLength(1);
    s = addFix(s, { lat: 51 + 500 * M, lon: 0, accuracy: 5, t: 10_000 }); // 50 m/s
    expect(s.distanceMeters).toBe(0);
    s = addFix(s, { lat: 51 + 30 * M, lon: 0, accuracy: 5, t: 10_000 });
    expect(s.distanceMeters).toBeCloseTo(30, 0);
  });

  it('does not count jitter while standing still', () => {
    let s = emptyTrack();
    for (let i = 0; i < 60; i++) s = addFix(s, { lat: 51 + (i % 2) * 1.5 * M, lon: 0, accuracy: 8, t: i * 1000 });
    expect(s.distanceMeters).toBe(0);
  });

  it('does not count the gap across a pause', () => {
    let s = emptyTrack();
    s = addFix(s, { lat: 51, lon: 0, accuracy: 5, t: 0 });
    s = addFix(s, { lat: 51 + 20 * M, lon: 0, accuracy: 5, t: 5000 });
    s = breakTrack(s);
    s = addFix(s, { lat: 51 + 400 * M, lon: 0, accuracy: 5, t: 60_000 });
    s = addFix(s, { lat: 51 + 420 * M, lon: 0, accuracy: 5, t: 65_000 });
    expect(s.distanceMeters).toBeCloseTo(40, 0);
  });

  it('haversine is right for a known distance', () => {
    // London -> Paris, ~343.5 km
    expect(haversine({ lat: 51.5074, lon: -0.1278 }, { lat: 48.8566, lon: 2.3522 }) / 1000).toBeCloseTo(343.5, 0);
  });

  it('round-trips the Google polyline format', () => {
    // Google's documented example
    const pts = [
      { lat: 38.5, lon: -120.2 },
      { lat: 40.7, lon: -120.95 },
      { lat: 43.252, lon: -126.453 },
    ];
    expect(encodePolyline(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts);
  });

  it('thins long tracks evenly, keeping both ends', () => {
    const pts = Array.from({ length: 1000 }, (_, i) => i);
    const t = thinPoints(pts, 100);
    expect(t).toHaveLength(100);
    expect(t[0]).toBe(0);
    expect(t[99]).toBe(999);
  });
});

describe('splits', () => {
  it('interpolates each kilometre and keeps a partial last split', () => {
    // Steady 5:00/km for 2.5 km, sampled every 10 s.
    const samples = Array.from({ length: 76 }, (_, i) => ({ elapsedSeconds: i * 10, distanceMeters: (i * 10 * 1000) / 300 }));
    const s = computeSplits(samples, 'km');
    expect(s.map((x) => x.movingSeconds)).toEqual([300, 300, 150]);
    expect(s[2]!.distanceM).toBe(500);
    expect(splitPace(s[2]!)).toBe(300);
  });

  it('works in miles', () => {
    const samples = [
      { elapsedSeconds: 0, distanceMeters: 0 },
      { elapsedSeconds: 840, distanceMeters: 3218.688 },
    ];
    expect(computeSplits(samples, 'mi').map((x) => x.movingSeconds)).toEqual([420, 420]);
  });
});

const intervals: WorkoutStructure = {
  kind: 'custom',
  activity: 'running',
  location: 'outdoor',
  displayName: '6 x 400m',
  warmup: { goal: { type: 'distance', value: 1, unit: 'mi' }, alert: { type: 'pace', unit: 'mi', fastest: 520 }, effort: 'Conversational pace' },
  blocks: [
    {
      iterations: 6,
      steps: [
        { purpose: 'work', step: { goal: { type: 'distance', value: 400, unit: 'm' }, alert: { type: 'pace', unit: 'mi', target: 415 } } },
        { purpose: 'recovery', step: { goal: { type: 'time', seconds: 90 }, recovery: 'walk' } },
      ],
    },
  ],
};

describe('voice cues', () => {
  const t = buildTimeline(intervals);
  it('announces reps with the stated pace', () => {
    expect(stepCue(t[1]!)).toBe('Rep 1 of 6. Run. 400 meters at 6 55 per mile.');
  });
  it('announces recoveries by how to recover', () => {
    expect(stepCue(t[2]!)).toBe('Walk for 1 minute 30 seconds.');
  });
  it('announces limits as limits, and effort notes', () => {
    expect(stepCue(t[0]!)).toBe('Warm up. 1 mile no faster than 8 40 per mile. Conversational pace.');
  });
  it('never invents a pace', () => {
    expect(stepCue(buildTimeline({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 5, unit: 'km' } })[0]!)).toBe(
      'Run. 5 kilometers.',
    );
  });
  it('speaks paces naturally', () => {
    expect(spokenPace(420, 'mi')).toBe("7 o'clock per mile");
    expect(spokenPace(305, 'km')).toBe('5 oh 5 per kilometer');
    expect(spokenGoal({ type: 'time', seconds: 600 })).toBe('10 minutes');
  });
});

describe('pace feedback', () => {
  it('uses a stated range as is', () => {
    const a = { type: 'pace' as const, unit: 'mi' as const, target: 415, fastest: 405, slowest: 425 };
    expect(paceStatus(a, 400)).toBe('fast');
    expect(paceStatus(a, 420)).toBe('on');
    expect(paceStatus(a, 430)).toBe('slow');
  });
  it('treats "no faster than" as one-sided', () => {
    const a = { type: 'pace' as const, unit: 'mi' as const, fastest: 520 };
    expect(paceStatus(a, 500)).toBe('fast');
    expect(paceStatus(a, 700)).toBe('on');
  });
  it('allows a small window around a single target', () => {
    const a = { type: 'pace' as const, unit: 'km' as const, target: 300 };
    expect(paceStatus(a, 295)).toBe('on');
    expect(paceStatus(a, 285)).toBe('fast');
    expect(paceStatus(a, Infinity)).toBeNull();
  });
});

describe('activity matching', () => {
  const act = (o: Partial<MatchActivity>): MatchActivity => ({
    id: 'a',
    localDate: '2026-11-24',
    startedAt: '2026-11-24T07:00:00Z',
    distanceM: 8000,
    sport: 'Run',
    workoutId: null,
    checked: false,
    ...o,
  });
  const wo = (o: Partial<MatchWorkout>): MatchWorkout => ({ id: 'w', date: '2026-11-24', status: 'planned', distanceM: 8000, ...o });

  it('matches the same-day session with the closest distance', () => {
    const r = matchActivities([act({})], [wo({ id: 'short', distanceM: 3000 }), wo({ id: 'right', distanceM: 8200 })]);
    expect(r).toEqual([{ activityId: 'a', workoutId: 'right' }]);
  });

  it('matches a run done a day late only if the distance is close', () => {
    expect(matchActivities([act({ localDate: '2026-11-25' })], [wo({})])[0]!.workoutId).toBe('w');
    expect(matchActivities([act({ localDate: '2026-11-25', distanceM: 3000 })], [wo({})])[0]!.workoutId).toBeNull();
    expect(matchActivities([act({ localDate: '2026-11-27' })], [wo({})])[0]!.workoutId).toBeNull();
  });

  it('never re-matches a checked activity, a skipped session, or a non-run', () => {
    expect(matchActivities([act({ checked: true })], [wo({})])).toEqual([]);
    expect(matchActivities([act({})], [wo({ status: 'skipped' })])[0]!.workoutId).toBeNull();
    expect(matchActivities([act({ sport: 'Ride' })], [wo({})])[0]!.workoutId).toBeNull();
  });

  it('gives each session at most one run', () => {
    const r = matchActivities(
      [act({ id: 'a1', startedAt: '2026-11-24T07:00:00Z' }), act({ id: 'a2', startedAt: '2026-11-24T18:00:00Z', distanceM: 2000 })],
      [wo({})],
    );
    expect(r).toEqual([
      { activityId: 'a1', workoutId: 'w' },
      { activityId: 'a2', workoutId: null },
    ]);
    expect(matchActivities([act({ id: 'new' }), act({ id: 'old', workoutId: 'w', checked: true })], [wo({})])[0]!.workoutId).toBeNull();
  });
});

describe('Strava mapping', () => {
  it('maps a detailed activity, using the local date for the day', () => {
    const row = fromStravaActivity(
      {
        id: 123456789,
        name: 'Morning Run',
        sport_type: 'Run',
        start_date: '2026-11-25T04:30:00Z',
        start_date_local: '2026-11-24T23:30:00Z',
        elapsed_time: 1900,
        moving_time: 1800,
        distance: 5012.3,
        total_elevation_gain: 21,
        average_heartrate: 151.4,
        map: { summary_polyline: 'abc', polyline: 'full' },
        splits_metric: [{ distance: 1000, moving_time: 355, split: 1, elevation_difference: 2.04, average_heartrate: 148.6 }],
        splits_standard: [{ distance: 1609.3, moving_time: 571, split: 1 }],
        laps: [{ lap_index: 1, distance: 5012.3, moving_time: 1800, elapsed_time: 1900 }],
      },
      { id: 'uuid', userId: 'u1' },
      new Date('2026-11-25T05:00:00Z'),
    );
    expect(row.local_date).toBe('2026-11-24');
    expect(row.ended_at).toBe('2026-11-25T05:01:40.000Z');
    expect(row.external_id).toBe('123456789');
    expect(row.route_polyline).toBe('full');
    expect(row.splits).toEqual([
      { unit: 'km', index: 1, distanceM: 1000, movingSeconds: 355, elevationM: 2, avgHr: 149 },
      { unit: 'mi', index: 1, distanceM: 1609, movingSeconds: 571 },
    ]);
    expect(row.laps[0]).toEqual({ index: 1, distanceM: 5012, movingSeconds: 1800, elapsedSeconds: 1900 });
  });

  it('knows which sports are runs', () => {
    expect(isStravaRun({ sport_type: 'TrailRun' })).toBe(true);
    expect(isStravaRun({ sport_type: 'Ride' })).toBe(false);
    expect(isStravaRun({ type: 'Run' })).toBe(true);
  });
});
