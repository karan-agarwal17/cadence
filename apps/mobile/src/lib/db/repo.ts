import type { SQLiteDatabase } from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import {
  addDays,
  diffDays,
  importDraftSchema,
  isoWeekday,
  workoutStructureSchema,
  type ConfirmedPlan,
  type IcsDetails,
  type ImportDraft,
  type StepOrigin,
  type WorkoutMatch,
  type IsoDate,
  type PlanGoal,
  type SourceRef,
  type WorkoutStructure,
  type WorkoutType,
} from '@cadence/core';
import type { ChangeBus } from './changes';

// ---------------------------------------------------------------------------
// Row types (as the UI sees them)
// ---------------------------------------------------------------------------

export interface Plan {
  id: string;
  title: string;
  goal: PlanGoal;
  distanceUnit: 'km' | 'mi';
  startDate: IsoDate;
  endDate: IsoDate;
  raceDate: IsoDate | null;
  weekCount: number;
  status: 'active' | 'completed' | 'archived';
  createdAt: string;
}

export interface Workout {
  id: string;
  planId: string;
  weekNumber: number;
  dayOfWeek: number;
  date: IsoDate;
  originalDate: IsoDate;
  type: WorkoutType;
  title: string;
  rawTitle: string;
  distanceM: number | null;
  distanceValue: number | null;
  distanceUnit: 'm' | 'km' | 'mi' | null;
  structure: WorkoutStructure;
  notes: string | null;
  status: 'planned' | 'completed' | 'skipped';
  completedAt: string | null;
  source: Partial<SourceRef>;
  runnaUid: string | null;
  structureOrigin: StepOrigin;
  /** Raw Runna calendar data and the match decision, when the workout came with calendar details. */
  details: { ics: IcsDetails | null; match: WorkoutMatch | null } | null;
}

export interface Profile {
  id: string;
  displayName: string | null;
  distanceUnit: 'km' | 'mi';
  voiceCues: boolean;
  haptics: boolean;
}

export interface DraftRow {
  id: string;
  fileName: string;
  draft: ImportDraft;
  verified: string[];
  planTitle: string | null;
  previousImportAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const now = () => new Date().toISOString();

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

type PlanRecord = {
  id: string;
  title: string;
  goal: string;
  distance_unit: string;
  start_date: string;
  end_date: string;
  race_date: string | null;
  week_count: number;
  status: string;
  created_at: string;
};

function toPlan(r: PlanRecord): Plan {
  return {
    id: r.id,
    title: r.title,
    goal: r.goal as PlanGoal,
    distanceUnit: r.distance_unit === 'km' ? 'km' : 'mi',
    startDate: r.start_date,
    endDate: r.end_date,
    raceDate: r.race_date,
    weekCount: r.week_count,
    status: r.status as Plan['status'],
    createdAt: r.created_at,
  };
}

type WorkoutRecord = {
  id: string;
  plan_id: string;
  week_number: number;
  day_of_week: number;
  scheduled_date: string;
  original_date: string;
  type: string;
  title: string;
  raw_title: string;
  distance_m: number | null;
  distance_value: number | null;
  distance_unit: string | null;
  structure: string;
  notes: string | null;
  status: string;
  completed_at: string | null;
  source: string;
  runna_uid: string | null;
  structure_origin: string | null;
  details: string | null;
};

function toWorkout(r: WorkoutRecord): Workout {
  const parsed = workoutStructureSchema.safeParse(parseJson(r.structure, null));
  return {
    id: r.id,
    planId: r.plan_id,
    weekNumber: r.week_number,
    dayOfWeek: r.day_of_week,
    date: r.scheduled_date,
    originalDate: r.original_date,
    type: r.type as WorkoutType,
    title: r.title,
    rawTitle: r.raw_title,
    distanceM: r.distance_m,
    distanceValue: r.distance_value,
    distanceUnit: r.distance_unit as Workout['distanceUnit'],
    structure: parsed.success ? parsed.data : { kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'open' } },
    notes: r.notes,
    status: r.status as Workout['status'],
    completedAt: r.completed_at,
    source: parseJson<Partial<SourceRef>>(r.source, {}),
    runnaUid: r.runna_uid,
    structureOrigin: (r.structure_origin as StepOrigin | null) ?? 'runna-pdf',
    details: parseJson<Workout['details']>(r.details, null),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getActivePlan(db: SQLiteDatabase): Promise<Plan | null> {
  const r = await db.getFirstAsync<PlanRecord>(
    `SELECT * FROM plans WHERE deleted_at IS NULL AND status = 'active' ORDER BY start_date DESC LIMIT 1`,
  );
  return r ? toPlan(r) : null;
}

export async function listPlans(db: SQLiteDatabase): Promise<Plan[]> {
  const rows = await db.getAllAsync<PlanRecord>(`SELECT * FROM plans WHERE deleted_at IS NULL ORDER BY start_date DESC`);
  return rows.map(toPlan);
}

export async function getPlan(db: SQLiteDatabase, id: string): Promise<Plan | null> {
  const r = await db.getFirstAsync<PlanRecord>(`SELECT * FROM plans WHERE id = ? AND deleted_at IS NULL`, id);
  return r ? toPlan(r) : null;
}

export async function listWorkouts(db: SQLiteDatabase, planId: string): Promise<Workout[]> {
  const rows = await db.getAllAsync<WorkoutRecord>(
    `SELECT * FROM workouts WHERE plan_id = ? AND deleted_at IS NULL ORDER BY scheduled_date, week_number, day_of_week`,
    planId,
  );
  return rows.map(toWorkout);
}

export async function getWorkout(db: SQLiteDatabase, id: string): Promise<Workout | null> {
  const r = await db.getFirstAsync<WorkoutRecord>(`SELECT * FROM workouts WHERE id = ? AND deleted_at IS NULL`, id);
  return r ? toWorkout(r) : null;
}

export async function getProfile(db: SQLiteDatabase, userId: string): Promise<Profile> {
  const r = await db.getFirstAsync<{ id: string; display_name: string | null; distance_unit: string; voice_cues: number; haptics: number }>(
    `SELECT * FROM profiles WHERE id = ?`,
    userId,
  );
  return {
    id: userId,
    displayName: r?.display_name ?? null,
    distanceUnit: r?.distance_unit === 'km' ? 'km' : 'mi',
    voiceCues: r ? r.voice_cues === 1 : true,
    haptics: r ? r.haptics === 1 : true,
  };
}

export async function countPendingChanges(db: SQLiteDatabase): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM profiles WHERE dirty = 1) + (SELECT COUNT(*) FROM plans WHERE dirty = 1)
          + (SELECT COUNT(*) FROM workouts WHERE dirty = 1) + (SELECT COUNT(*) FROM activities WHERE dirty = 1) AS n`,
  );
  return r?.n ?? 0;
}

// ---------------------------------------------------------------------------
// Writes (always mark dirty and notify)
// ---------------------------------------------------------------------------

export async function setWorkoutStatus(db: SQLiteDatabase, bus: ChangeBus, id: string, status: Workout['status']): Promise<void> {
  const ts = now();
  await db.runAsync(
    `UPDATE workouts SET status = ?, completed_at = ?, updated_at = ?, dirty = 1 WHERE id = ?`,
    status,
    status === 'completed' ? ts : null,
    ts,
    id,
  );
  bus.emit(['workouts'], { local: true });
}

/** Moves a workout to another date, keeping its week/day position in sync with the plan. */
export async function rescheduleWorkout(db: SQLiteDatabase, bus: ChangeBus, workout: Workout, plan: Plan, date: IsoDate): Promise<void> {
  const offset = diffDays(plan.startDate, date);
  const weekNumber = offset >= 0 ? Math.floor(offset / 7) + 1 : 1;
  const dayOfWeek = isoWeekday(date);
  await db.runAsync(
    `UPDATE workouts SET scheduled_date = ?, week_number = ?, day_of_week = ?, updated_at = ?, dirty = 1 WHERE id = ?`,
    date,
    weekNumber,
    dayOfWeek,
    now(),
    workout.id,
  );
  bus.emit(['workouts'], { local: true });
}

export async function updateProfile(
  db: SQLiteDatabase,
  bus: ChangeBus,
  userId: string,
  patch: Partial<Pick<Profile, 'displayName' | 'distanceUnit' | 'voiceCues' | 'haptics'>>,
): Promise<void> {
  const current = await getProfile(db, userId);
  const next = { ...current, ...patch };
  const ts = now();
  await db.runAsync(
    `INSERT INTO profiles (id, user_id, display_name, distance_unit, voice_cues, haptics, created_at, updated_at, dirty)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, distance_unit = excluded.distance_unit,
       voice_cues = excluded.voice_cues, haptics = excluded.haptics, updated_at = excluded.updated_at, dirty = 1`,
    userId,
    userId,
    next.displayName,
    next.distanceUnit,
    next.voiceCues ? 1 : 0,
    next.haptics ? 1 : 0,
    ts,
    ts,
  );
  bus.emit(['profiles'], { local: true });
}

export async function setPlanStatus(db: SQLiteDatabase, bus: ChangeBus, planId: string, status: Plan['status']): Promise<void> {
  const ts = now();
  await db.withTransactionAsync(async () => {
    if (status === 'active') {
      await db.runAsync(`UPDATE plans SET status = 'archived', updated_at = ?, dirty = 1 WHERE status = 'active' AND id != ? AND deleted_at IS NULL`, ts, planId);
    }
    await db.runAsync(`UPDATE plans SET status = ?, updated_at = ?, dirty = 1 WHERE id = ?`, status, ts, planId);
  });
  bus.emit(['plans'], { local: true });
}

export async function deletePlan(db: SQLiteDatabase, bus: ChangeBus, planId: string): Promise<void> {
  const ts = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`UPDATE workouts SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE plan_id = ? AND deleted_at IS NULL`, ts, ts, planId);
    await db.runAsync(`UPDATE plans SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE id = ?`, ts, ts, planId);
  });
  bus.emit(['plans', 'workouts'], { local: true });
}

/**
 * Saves a reviewed plan as its own, independent plan. Plans may overlap in
 * time. With `activate`, it becomes the plan shown on Today and the previous
 * active plan is archived (still stored, and can be re-activated).
 */
export async function savePlan(
  db: SQLiteDatabase,
  bus: ChangeBus,
  userId: string,
  importId: string,
  plan: ConfirmedPlan,
  options: { activate: boolean } = { activate: true },
): Promise<string> {
  const planId = Crypto.randomUUID();
  const ts = now();
  await db.withTransactionAsync(async () => {
    if (options.activate) {
      await db.runAsync(
        `UPDATE plans SET status = 'archived', updated_at = ?, dirty = 1 WHERE status = 'active' AND deleted_at IS NULL`,
        ts,
      );
    }
    await db.runAsync(
      `INSERT INTO plans (id, user_id, import_id, title, goal, distance_unit, start_date, end_date, race_date, week_count, status, source, created_at, updated_at, dirty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      planId,
      userId,
      importId,
      plan.title,
      plan.goal,
      plan.distanceUnit,
      plan.startDate,
      plan.endDate,
      plan.raceDate,
      plan.weekCount,
      options.activate ? 'active' : 'archived',
      plan.workouts.some((w) => w.details) ? 'runna-plan-overview+calendar' : 'runna-plan-overview',
      ts,
      ts,
    );
    for (const w of plan.workouts) {
      await db.runAsync(
        `INSERT INTO workouts (id, user_id, plan_id, week_number, day_of_week, scheduled_date, original_date, type, title, raw_title,
           distance_m, distance_value, distance_unit, structure, status, source, runna_uid, structure_origin, details, created_at, updated_at, dirty)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?, 1)`,
        Crypto.randomUUID(),
        userId,
        planId,
        w.weekNumber,
        w.dayOfWeek,
        w.date,
        w.date,
        w.type,
        w.title,
        w.rawTitle || w.title,
        w.distance?.meters ?? null,
        w.distance?.value ?? null,
        w.distance?.unit ?? null,
        JSON.stringify(w.structure),
        JSON.stringify(w.match?.status === 'ics-only' ? {} : w.source),
        w.details?.uid ?? null,
        w.structureOrigin,
        w.details || w.match ? JSON.stringify({ ics: w.details, match: w.match ? { ...w.match, candidates: [] } : null }) : null,
        ts,
        ts,
      );
    }
    await db.runAsync(`DELETE FROM import_drafts WHERE id = ?`, importId);
  });
  bus.emit(['plans', 'workouts', 'import_drafts'], { local: true });
  return planId;
}

// ---------------------------------------------------------------------------
// Import drafts (local only)
// ---------------------------------------------------------------------------

export async function saveDraft(
  db: SQLiteDatabase,
  bus: ChangeBus,
  row: { id: string; fileName: string; draft: ImportDraft; previousImportAt?: string | null },
): Promise<void> {
  const ts = now();
  await db.runAsync(
    `INSERT INTO import_drafts (id, file_name, draft, verified, plan_title, previous_import_at, created_at, updated_at)
     VALUES (?, ?, ?, '[]', ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET draft = excluded.draft, updated_at = excluded.updated_at`,
    row.id,
    row.fileName,
    JSON.stringify(row.draft),
    row.draft.plan.title,
    row.previousImportAt ?? null,
    ts,
    ts,
  );
  bus.emit(['import_drafts']);
}

export async function updateDraftReview(
  db: SQLiteDatabase,
  bus: ChangeBus,
  id: string,
  patch: { draft?: ImportDraft; verified?: string[]; planTitle?: string },
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const params: (string | null)[] = [now()];
  if (patch.draft) {
    sets.push('draft = ?');
    params.push(JSON.stringify(patch.draft));
  }
  if (patch.verified) {
    sets.push('verified = ?');
    params.push(JSON.stringify(patch.verified));
  }
  if (patch.planTitle !== undefined) {
    sets.push('plan_title = ?');
    params.push(patch.planTitle);
  }
  params.push(id);
  await db.runAsync(`UPDATE import_drafts SET ${sets.join(', ')} WHERE id = ?`, ...params);
  bus.emit(['import_drafts']);
}

type DraftRecord = {
  id: string;
  file_name: string;
  draft: string;
  verified: string;
  plan_title: string | null;
  previous_import_at: string | null;
  created_at: string;
  updated_at: string;
};

function toDraft(r: DraftRecord): DraftRow | null {
  const parsed = importDraftSchema.safeParse(parseJson(r.draft, null));
  if (!parsed.success) return null;
  return {
    id: r.id,
    fileName: r.file_name,
    draft: parsed.data,
    verified: parseJson<string[]>(r.verified, []),
    planTitle: r.plan_title,
    previousImportAt: r.previous_import_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function getDraft(db: SQLiteDatabase, id: string): Promise<DraftRow | null> {
  const r = await db.getFirstAsync<DraftRecord>(`SELECT * FROM import_drafts WHERE id = ?`, id);
  return r ? toDraft(r) : null;
}

export async function listDrafts(db: SQLiteDatabase): Promise<DraftRow[]> {
  const rows = await db.getAllAsync<DraftRecord>(`SELECT * FROM import_drafts ORDER BY updated_at DESC`);
  return rows.map(toDraft).filter((d): d is DraftRow => d !== null);
}

export async function discardDraft(db: SQLiteDatabase, bus: ChangeBus, id: string): Promise<void> {
  await db.runAsync(`DELETE FROM import_drafts WHERE id = ?`, id);
  bus.emit(['import_drafts']);
}

// ---------------------------------------------------------------------------
// Derived
// ---------------------------------------------------------------------------

export function weekStart(plan: Plan, weekNumber: number): IsoDate {
  return addDays(plan.startDate, (weekNumber - 1) * 7);
}

/** 1-based week of the plan containing `date`, clamped to the plan. */
export function currentWeek(plan: Plan, date: IsoDate): number {
  const offset = diffDays(plan.startDate, date);
  if (offset < 0) return 1;
  return Math.min(plan.weekCount, Math.floor(offset / 7) + 1);
}
