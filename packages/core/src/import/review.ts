import { addDays, diffDays, isIsoDate, isoWeekday, type IsoDate } from '../dates.ts';
import { confirmedWorkoutSchema, type ConfirmedWorkout, type ImportDraft, type ImportedWorkout } from '../schema/import.ts';
import type { DistanceUnit } from '../units.ts';
import { toMeters } from '../units.ts';
import type { PlanGoal, WorkoutStructure, WorkoutType } from '../schema/workout.ts';

/**
 * Review: the user checks every imported workout and fixes anything the
 * parser could not read. These functions are pure; the app stores the draft
 * and the set of verified keys and calls them on each edit.
 */

export interface ReviewProblem {
  workoutKey?: string;
  message: string;
}

export interface WorkoutPatch {
  type?: WorkoutType;
  title?: string;
  /** `null` makes the workout an open run with no distance goal. */
  distance?: { value: number; unit: DistanceUnit } | null;
  date?: IsoDate;
}

function goalStructure(distance: ImportedWorkout['distance']): WorkoutStructure {
  return distance
    ? { kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: distance.value, unit: distance.unit } }
    : { kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'open' } };
}

function weekFor(start: IsoDate | null, date: IsoDate): { weekNumber: number; dayOfWeek: number } | null {
  if (!start) return null;
  const offset = diffDays(start, date);
  if (offset < 0) return null;
  return { weekNumber: Math.floor(offset / 7) + 1, dayOfWeek: (offset % 7) + 1 };
}

export function updateWorkout(draft: ImportDraft, key: string, patch: WorkoutPatch): ImportDraft {
  return {
    ...draft,
    workouts: draft.workouts.map((w) => {
      if (w.key !== key) return w;
      const next: ImportedWorkout = { ...w };
      if (patch.type !== undefined) next.type = patch.type;
      if (patch.title !== undefined) next.title = patch.title.trim();
      if (patch.distance !== undefined) {
        next.distance = patch.distance
          ? { value: patch.distance.value, unit: patch.distance.unit, meters: toMeters(patch.distance.value, patch.distance.unit) }
          : null;
        next.structure = goalStructure(next.distance);
      }
      if (patch.date !== undefined) {
        next.date = patch.date;
        const pos = weekFor(draft.plan.startDate, patch.date);
        if (pos) {
          next.weekNumber = pos.weekNumber;
          next.dayOfWeek = pos.dayOfWeek;
        }
      }
      return next;
    }),
  };
}

/**
 * Sets the Monday on which week 1 starts and moves every week and workout to
 * match, keeping each one's week and weekday.
 */
export function setPlanStart(draft: ImportDraft, start: IsoDate): ImportDraft {
  if (!isIsoDate(start)) throw new Error('Invalid date');
  if (isoWeekday(start) !== 1) throw new Error('Plans start on a Monday');
  const weeks = draft.weeks.map((w) => ({ ...w, startDate: addDays(start, (w.number - 1) * 7) }));
  const workouts = draft.workouts.map((w) => ({ ...w, date: addDays(start, (w.weekNumber - 1) * 7 + (w.dayOfWeek - 1)) }));
  const race = workouts.filter((w) => w.type === 'race');
  return {
    ...draft,
    plan: {
      ...draft.plan,
      startDate: start,
      endDate: addDays(start, draft.weeks.length * 7 - 1),
      raceDate: race.length === 1 ? race[0]!.date : draft.plan.raceDate,
    },
    weeks,
    workouts,
    // Date issues no longer apply once the user has set the start.
    issues: draft.issues.filter((i) => !i.code.startsWith('dates.')),
  };
}

export function removeWorkout(draft: ImportDraft, key: string): ImportDraft {
  return { ...draft, workouts: draft.workouts.filter((w) => w.key !== key) };
}

/** What still blocks saving. Empty means the plan can be saved. */
export function reviewProblems(draft: ImportDraft, verified: ReadonlySet<string>): ReviewProblem[] {
  const problems: ReviewProblem[] = [];
  if (!draft.plan.startDate) problems.push({ message: 'Set the date the plan starts.' });
  if (draft.workouts.length === 0) problems.push({ message: 'The plan has no workouts.' });
  for (const w of draft.workouts) {
    const where = `Week ${w.weekNumber}`;
    if (!w.date) problems.push({ workoutKey: w.key, message: `${where}: date missing.` });
    if (!w.type) problems.push({ workoutKey: w.key, message: `${where}: choose a workout type.` });
    if (!w.title.trim()) problems.push({ workoutKey: w.key, message: `${where}: title missing.` });
    if (!w.structure) problems.push({ workoutKey: w.key, message: `${where}: enter a distance or mark it as an open run.` });
    if (!verified.has(w.key)) problems.push({ workoutKey: w.key, message: `${where}: not verified yet.` });
  }
  return problems;
}

export interface ConfirmedPlan {
  title: string;
  goal: PlanGoal;
  distanceUnit: 'km' | 'mi';
  startDate: IsoDate;
  endDate: IsoDate;
  raceDate: IsoDate | null;
  weekCount: number;
  workouts: ConfirmedWorkout[];
}

export function confirmDraft(
  draft: ImportDraft,
  verified: ReadonlySet<string>,
  overrides: { title?: string; distanceUnit?: 'km' | 'mi' } = {},
): { ok: true; plan: ConfirmedPlan } | { ok: false; problems: ReviewProblem[] } {
  const problems = reviewProblems(draft, verified);
  if (problems.length > 0) return { ok: false, problems };
  const workouts = draft.workouts.map((w) => confirmedWorkoutSchema.parse(w));
  const dates = workouts.map((w) => w.date).sort();
  const startDate = draft.plan.startDate!;
  const lastWeekEnd = draft.plan.endDate ?? addDays(startDate, draft.weeks.length * 7 - 1);
  const endDate = dates[dates.length - 1]! > lastWeekEnd ? dates[dates.length - 1]! : lastWeekEnd;
  const unit = overrides.distanceUnit ?? (draft.plan.distanceUnit === 'km' ? 'km' : 'mi');
  const races = workouts.filter((w) => w.type === 'race');
  return {
    ok: true,
    plan: {
      title: (overrides.title ?? draft.plan.title).trim() || draft.plan.title,
      goal: draft.plan.goal,
      distanceUnit: unit,
      startDate,
      endDate,
      raceDate: races.length === 1 ? races[0]!.date : draft.plan.raceDate,
      weekCount: Math.max(draft.weeks.length, Math.ceil((diffDays(startDate, endDate) + 1) / 7)),
      workouts,
    },
  };
}
