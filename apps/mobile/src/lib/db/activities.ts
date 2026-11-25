import type { SQLiteDatabase } from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { addDays, matchActivities, type IsoDate, type Lap, type Split, type StepResult } from '@cadence/core';
import type { ChangeBus } from './changes';

/** A recorded run: from Strava, or recorded in Cadence. */
export interface Activity {
  id: string;
  workoutId: string | null;
  startedAt: string;
  endedAt: string;
  movingSeconds: number;
  distanceM: number;
  source: 'app' | 'strava' | 'watch' | 'healthkit' | 'manual';
  externalId: string | null;
  name: string | null;
  sport: string | null;
  localDate: IsoDate;
  elevationGainM: number | null;
  averageHeartrate: number | null;
  maxHeartrate: number | null;
  splits: Split[];
  laps: Lap[];
  stepResults: StepResult[];
  routePolyline: string | null;
  matchCheckedAt: string | null;
}

type Record_ = {
  id: string;
  workout_id: string | null;
  started_at: string;
  ended_at: string;
  moving_seconds: number;
  distance_m: number;
  source: string;
  external_id: string | null;
  name: string | null;
  sport: string | null;
  local_date: string | null;
  elevation_gain_m: number | null;
  average_heartrate: number | null;
  max_heartrate: number | null;
  splits: string;
  laps: string | null;
  step_results: string;
  route_polyline: string | null;
  match_checked_at: string | null;
};

const json = <T,>(t: string | null, fallback: T): T => {
  if (!t) return fallback;
  try {
    return JSON.parse(t) as T;
  } catch {
    return fallback;
  }
};

function localDateOf(iso: string): IsoDate {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toActivity(r: Record_): Activity {
  return {
    id: r.id,
    workoutId: r.workout_id,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    movingSeconds: r.moving_seconds,
    distanceM: r.distance_m,
    source: r.source as Activity['source'],
    externalId: r.external_id,
    name: r.name,
    sport: r.sport,
    localDate: r.local_date ?? localDateOf(r.started_at),
    elevationGainM: r.elevation_gain_m,
    averageHeartrate: r.average_heartrate,
    maxHeartrate: r.max_heartrate,
    splits: json<Split[]>(r.splits, []),
    laps: json<Lap[]>(r.laps, []),
    stepResults: json<StepResult[]>(r.step_results, []),
    routePolyline: r.route_polyline,
    matchCheckedAt: r.match_checked_at,
  };
}

const now = () => new Date().toISOString();

export async function activitiesForWorkout(db: SQLiteDatabase, workoutId: string): Promise<Activity[]> {
  const rows = await db.getAllAsync<Record_>(
    `SELECT * FROM activities WHERE workout_id = ? AND deleted_at IS NULL ORDER BY started_at DESC`,
    workoutId,
  );
  return rows.map(toActivity);
}

/** Runs not linked to any session, within `days` of a date. */
export async function unlinkedRunsNear(db: SQLiteDatabase, date: IsoDate, days = 2): Promise<Activity[]> {
  const rows = await db.getAllAsync<Record_>(
    `SELECT * FROM activities WHERE workout_id IS NULL AND deleted_at IS NULL
       AND COALESCE(local_date, substr(started_at, 1, 10)) BETWEEN ? AND ?
       AND (sport IS NULL OR sport IN ('Run', 'TrailRun', 'VirtualRun'))
     ORDER BY started_at DESC LIMIT 10`,
    addDays(date, -days),
    addDays(date, days),
  );
  return rows.map(toActivity);
}

export async function recentActivities(db: SQLiteDatabase, limit = 20): Promise<Activity[]> {
  const rows = await db.getAllAsync<Record_>(`SELECT * FROM activities WHERE deleted_at IS NULL ORDER BY started_at DESC LIMIT ?`, limit);
  return rows.map(toActivity);
}

/** Links a run to a session and marks the session done. */
export async function linkActivity(db: SQLiteDatabase, bus: ChangeBus, activityId: string, workoutId: string): Promise<void> {
  const ts = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE activities SET workout_id = ?, match_checked_at = COALESCE(match_checked_at, ?), updated_at = ?, dirty = 1 WHERE id = ?`,
      workoutId,
      ts,
      ts,
      activityId,
    );
    await db.runAsync(
      `UPDATE workouts SET status = 'completed', completed_at = COALESCE(completed_at, ?), updated_at = ?, dirty = 1 WHERE id = ? AND status != 'completed'`,
      ts,
      ts,
      workoutId,
    );
  });
  bus.emit(['activities', 'workouts'], { local: true });
}

/** Unlinks a run. The session goes back to planned if no other run is linked to it. */
export async function unlinkActivity(db: SQLiteDatabase, bus: ChangeBus, activity: Activity): Promise<void> {
  if (!activity.workoutId) return;
  const ts = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`UPDATE activities SET workout_id = NULL, match_checked_at = ?, updated_at = ?, dirty = 1 WHERE id = ?`, ts, ts, activity.id);
    const other = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM activities WHERE workout_id = ? AND deleted_at IS NULL`,
      activity.workoutId,
    );
    if (!other?.n) {
      await db.runAsync(`UPDATE workouts SET status = 'planned', completed_at = NULL, updated_at = ?, dirty = 1 WHERE id = ?`, ts, activity.workoutId);
    }
  });
  bus.emit(['activities', 'workouts'], { local: true });
}

/**
 * Links new runs to planned sessions (see `matchActivities`). Each run is
 * considered once. Returns how many sessions were marked done.
 */
export async function autoMatchActivities(db: SQLiteDatabase, bus: ChangeBus): Promise<number> {
  const acts = await db.getAllAsync<Record_>(
    `SELECT * FROM activities WHERE deleted_at IS NULL AND match_checked_at IS NULL AND workout_id IS NULL`,
  );
  if (acts.length === 0) return 0;
  const activities = acts.map(toActivity);
  const dates = activities.map((a) => a.localDate).sort();
  const linked = await db.getAllAsync<{ workout_id: string }>(
    `SELECT DISTINCT workout_id FROM activities WHERE workout_id IS NOT NULL AND deleted_at IS NULL`,
  );
  const workouts = await db.getAllAsync<{ id: string; scheduled_date: string; status: string; distance_m: number | null }>(
    `SELECT w.id, w.scheduled_date, w.status, w.distance_m FROM workouts w JOIN plans p ON p.id = w.plan_id
     WHERE w.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status = 'active' AND w.scheduled_date BETWEEN ? AND ?`,
    addDays(dates[0]!, -1),
    addDays(dates[dates.length - 1]!, 1),
  );
  const results = matchActivities(
    [
      ...activities.map((a) => ({ id: a.id, localDate: a.localDate, startedAt: a.startedAt, distanceM: a.distanceM, sport: a.sport, workoutId: null, checked: false })),
      ...linked.map((l, i) => ({ id: `linked-${i}`, localDate: '1970-01-01', startedAt: '', distanceM: 0, sport: null, workoutId: l.workout_id, checked: true })),
    ],
    workouts.map((w) => ({ id: w.id, date: w.scheduled_date, status: w.status as 'planned' | 'completed' | 'skipped', distanceM: w.distance_m })),
  );
  const ts = now();
  let done = 0;
  await db.withTransactionAsync(async () => {
    for (const r of results) {
      await db.runAsync(
        `UPDATE activities SET workout_id = ?, match_checked_at = ?, updated_at = ?, dirty = 1 WHERE id = ?`,
        r.workoutId,
        ts,
        ts,
        r.activityId,
      );
      if (r.workoutId) {
        const res = await db.runAsync(
          `UPDATE workouts SET status = 'completed', completed_at = COALESCE(completed_at, ?), updated_at = ?, dirty = 1 WHERE id = ? AND status = 'planned'`,
          ts,
          ts,
          r.workoutId,
        );
        done += res.changes;
      }
    }
  });
  bus.emit(['activities', 'workouts'], { local: true });
  return done;
}

/** Saves a run recorded in Cadence, linked to its session, and marks the session done. */
export async function saveRecordedRun(
  db: SQLiteDatabase,
  bus: ChangeBus,
  userId: string,
  run: {
    workoutId: string;
    startedAt: string;
    endedAt: string;
    movingSeconds: number;
    distanceM: number;
    splits: Split[];
    stepResults: StepResult[];
    routePolyline: string | null;
  },
): Promise<string> {
  const id = Crypto.randomUUID();
  const ts = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO activities (id, user_id, workout_id, started_at, ended_at, moving_seconds, distance_m, source, step_results, splits,
         route_polyline, sport, local_date, laps, match_checked_at, created_at, updated_at, dirty)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'app', ?, ?, ?, 'Run', ?, '[]', ?, ?, ?, 1)`,
      id,
      userId,
      run.workoutId,
      run.startedAt,
      run.endedAt,
      Math.round(run.movingSeconds),
      run.distanceM,
      JSON.stringify(run.stepResults),
      JSON.stringify(run.splits),
      run.routePolyline,
      localDateOf(run.startedAt),
      ts,
      ts,
      ts,
    );
    await db.runAsync(
      `UPDATE workouts SET status = 'completed', completed_at = ?, updated_at = ?, dirty = 1 WHERE id = ?`,
      run.endedAt,
      ts,
      run.workoutId,
    );
  });
  bus.emit(['activities', 'workouts'], { local: true });
  return id;
}
