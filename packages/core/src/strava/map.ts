import type { Split } from '../engine/splits.ts';

/**
 * Strava API shapes (the parts we read) and their mapping to Cadence's
 * `activities` rows. Pure, so the edge function and tests share it.
 */

export interface StravaSplit {
  distance: number;
  moving_time: number;
  elapsed_time?: number;
  elevation_difference?: number | null;
  split: number;
  average_heartrate?: number | null;
}

export interface StravaLap {
  lap_index: number;
  distance: number;
  moving_time: number;
  elapsed_time: number;
  average_speed?: number;
  average_heartrate?: number | null;
}

export interface StravaActivity {
  id: number;
  name?: string;
  sport_type?: string;
  type?: string;
  start_date: string;
  start_date_local: string;
  elapsed_time: number;
  moving_time: number;
  distance: number;
  total_elevation_gain?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  map?: { summary_polyline?: string | null; polyline?: string | null } | null;
  splits_metric?: StravaSplit[] | null;
  splits_standard?: StravaSplit[] | null;
  laps?: StravaLap[] | null;
  manual?: boolean;
}

export interface Lap {
  index: number;
  distanceM: number;
  movingSeconds: number;
  elapsedSeconds: number;
  avgHr?: number;
}

/** Strava sport types that count as runs. */
export const STRAVA_RUN_TYPES = ['Run', 'TrailRun', 'VirtualRun'] as const;

export function stravaSport(a: Pick<StravaActivity, 'sport_type' | 'type'>): string {
  return a.sport_type ?? a.type ?? 'Workout';
}

export function isStravaRun(a: Pick<StravaActivity, 'sport_type' | 'type'>): boolean {
  return (STRAVA_RUN_TYPES as readonly string[]).includes(stravaSport(a));
}

function mapSplits(list: StravaSplit[] | null | undefined, unit: 'km' | 'mi'): Split[] {
  return (list ?? [])
    .filter((s) => s.distance > 0)
    .map((s) => ({
      unit,
      index: s.split,
      distanceM: Math.round(s.distance),
      movingSeconds: s.moving_time,
      ...(s.elevation_difference != null ? { elevationM: Math.round(s.elevation_difference * 10) / 10 } : {}),
      ...(s.average_heartrate != null ? { avgHr: Math.round(s.average_heartrate) } : {}),
    }));
}

export interface ActivityRow {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string;
  moving_seconds: number;
  distance_m: number;
  source: 'strava';
  external_id: string;
  name: string | null;
  sport: string;
  local_date: string;
  elevation_gain_m: number | null;
  average_heartrate: number | null;
  max_heartrate: number | null;
  splits: Split[];
  laps: Lap[];
  route_polyline: string | null;
  updated_at: string;
}

/** Maps a Strava activity (summary or detailed) to an activities row. */
export function fromStravaActivity(a: StravaActivity, ids: { id: string; userId: string }, now = new Date()): ActivityRow {
  const start = new Date(a.start_date);
  const end = new Date(start.getTime() + Math.max(0, a.elapsed_time) * 1000);
  const polyline = a.map?.polyline || a.map?.summary_polyline || null;
  return {
    id: ids.id,
    user_id: ids.userId,
    started_at: start.toISOString(),
    ended_at: end.toISOString(),
    moving_seconds: Math.max(0, Math.round(a.moving_time)),
    distance_m: Math.max(0, a.distance),
    source: 'strava',
    external_id: String(a.id),
    name: a.name ? a.name.slice(0, 200) : null,
    sport: stravaSport(a),
    // start_date_local is local wall-clock time written with a "Z"; its date part is the runner's day.
    local_date: a.start_date_local.slice(0, 10),
    elevation_gain_m: a.total_elevation_gain ?? null,
    average_heartrate: a.average_heartrate ?? null,
    max_heartrate: a.max_heartrate ?? null,
    splits: [...mapSplits(a.splits_metric, 'km'), ...mapSplits(a.splits_standard, 'mi')],
    laps: (a.laps ?? []).map((l) => ({
      index: l.lap_index,
      distanceM: Math.round(l.distance),
      movingSeconds: l.moving_time,
      elapsedSeconds: l.elapsed_time,
      ...(l.average_heartrate != null ? { avgHr: Math.round(l.average_heartrate) } : {}),
    })),
    route_polyline: polyline,
    updated_at: now.toISOString(),
  };
}
