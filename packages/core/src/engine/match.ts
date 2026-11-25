import { diffDays, type IsoDate } from '../dates.ts';

/**
 * Links recorded runs (from Strava or the app) to planned sessions.
 *
 * Deterministic and conservative:
 *  - each activity is considered once (`checked`), so a link the user removes
 *    is never put back;
 *  - only runs count;
 *  - same-day sessions first, closest distance wins;
 *  - otherwise a session one day either side, still planned, and within 25%
 *    of the planned distance (a run done a day late);
 *  - a skipped session is never matched, and no session gets two runs.
 */

export interface MatchActivity {
  id: string;
  localDate: IsoDate;
  startedAt: string;
  distanceM: number;
  sport: string | null;
  workoutId: string | null;
  checked: boolean;
}

export interface MatchWorkout {
  id: string;
  date: IsoDate;
  status: 'planned' | 'completed' | 'skipped';
  distanceM: number | null;
}

export interface MatchResult {
  activityId: string;
  workoutId: string | null;
}

const RUN_SPORTS = new Set(['Run', 'TrailRun', 'VirtualRun', 'run']);

export function isRun(sport: string | null): boolean {
  return sport === null || RUN_SPORTS.has(sport);
}

function closeness(a: MatchActivity, w: MatchWorkout): number {
  if (w.distanceM === null || w.distanceM <= 0) return 1;
  return Math.abs(a.distanceM - w.distanceM) / w.distanceM;
}

export function matchActivities(activities: MatchActivity[], workouts: MatchWorkout[]): MatchResult[] {
  const taken = new Set(activities.filter((a) => a.workoutId).map((a) => a.workoutId!));
  const out: MatchResult[] = [];
  const pending = activities.filter((a) => !a.checked && !a.workoutId).sort((x, y) => x.startedAt.localeCompare(y.startedAt));
  for (const a of pending) {
    if (!isRun(a.sport) || a.distanceM < 200) {
      out.push({ activityId: a.id, workoutId: null });
      continue;
    }
    const free = workouts.filter((w) => w.status !== 'skipped' && !taken.has(w.id));
    const sameDay = free.filter((w) => w.date === a.localDate).sort((x, y) => closeness(a, x) - closeness(a, y));
    let pick = sameDay[0] ?? null;
    if (!pick) {
      const near = free
        .filter((w) => w.status === 'planned' && Math.abs(diffDays(w.date, a.localDate)) === 1 && w.distanceM !== null && closeness(a, w) <= 0.25)
        .sort((x, y) => closeness(a, x) - closeness(a, y));
      pick = near[0] ?? null;
    }
    if (pick) taken.add(pick.id);
    out.push({ activityId: a.id, workoutId: pick?.id ?? null });
  }
  return out;
}
