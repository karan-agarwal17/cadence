import { z } from 'zod';
import { isIsoDate } from '../dates.ts';
import { distanceUnitSchema, planGoalSchema, workoutStructureSchema, workoutTypeSchema } from './workout.ts';

/**
 * Import draft: the exact output of a PDF parser, before the user reviews it.
 *
 * Rules:
 *  - Nothing is invented. A value the document doesn't state is `null`, and an
 *    issue explains why.
 *  - Every workout keeps its raw source text and position so the review
 *    screen can show exactly what was read.
 *  - `error` issues block saving until the user resolves them.
 */

export const isoDateSchema = z.string().refine(isIsoDate, 'Expected YYYY-MM-DD');

export const issueSeveritySchema = z.enum(['error', 'warning', 'info']);
export type IssueSeverity = z.infer<typeof issueSeveritySchema>;

export const importIssueSchema = z.object({
  severity: issueSeveritySchema,
  code: z.string(),
  message: z.string(),
  /** Key of the workout this issue concerns, if any. */
  workoutKey: z.string().optional(),
  weekNumber: z.number().int().optional(),
});
export type ImportIssue = z.infer<typeof importIssueSchema>;

export const sourceRefSchema = z.object({
  page: z.number().int().min(1),
  /** Top-left origin, PDF points. */
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** Raw text lines read from the card, in reading order. */
  lines: z.array(z.string()),
  /** Card accent colour as drawn in the PDF. */
  color: z.string().nullable(),
});
export type SourceRef = z.infer<typeof sourceRefSchema>;

export const importedDistanceSchema = z.object({
  value: z.number().positive(),
  unit: distanceUnitSchema,
  meters: z.number().positive(),
});

export const importedWorkoutSchema = z.object({
  /** Stable key within the draft, e.g. "w03-d6". */
  key: z.string(),
  weekNumber: z.number().int().min(1),
  /** ISO weekday, 1 = Monday. */
  dayOfWeek: z.number().int().min(1).max(7),
  date: isoDateSchema.nullable(),
  type: workoutTypeSchema.nullable(),
  /** Card title exactly as printed, e.g. "4.5mi Easy Run". */
  rawTitle: z.string(),
  /** Title for display, with a duplicated distance prefix removed ("Easy Run"). */
  title: z.string(),
  distance: importedDistanceSchema.nullable(),
  /** Race date printed on race cards, if any. */
  printedDate: isoDateSchema.nullable(),
  structure: workoutStructureSchema.nullable(),
  source: sourceRefSchema,
});
export type ImportedWorkout = z.infer<typeof importedWorkoutSchema>;

export const importedWeekSchema = z.object({
  number: z.number().int().min(1),
  /** Label exactly as printed, e.g. "DEC 14TH". */
  label: z.string(),
  startDate: isoDateSchema.nullable(),
  restDays: z.array(z.number().int().min(1).max(7)),
});
export type ImportedWeek = z.infer<typeof importedWeekSchema>;

export const parserIdSchema = z.enum(['runna-plan-overview', 'ai-extraction']);
export type ParserId = z.infer<typeof parserIdSchema>;

export const importDraftSchema = z.object({
  schemaVersion: z.literal(1),
  parser: z.object({ id: parserIdSchema, version: z.number().int() }),
  source: z.object({
    fileName: z.string(),
    sha256: z.string().nullable(),
    pageCount: z.number().int(),
  }),
  plan: z.object({
    /** Header exactly as printed, e.g. "KARAN: YOUR HALF MARATHON PLAN". */
    rawHeading: z.string(),
    athleteName: z.string().nullable(),
    title: z.string(),
    goal: planGoalSchema,
    distanceUnit: distanceUnitSchema.nullable(),
    startDate: isoDateSchema.nullable(),
    endDate: isoDateSchema.nullable(),
    raceDate: isoDateSchema.nullable(),
    weekCount: z.number().int(),
    /** How the calendar year was determined. */
    yearSource: z.enum(['race-date', 'weekday-alignment', 'unresolved']),
  }),
  weeks: z.array(importedWeekSchema),
  workouts: z.array(importedWorkoutSchema),
  /** Workout types shown in the PDF's legend. */
  legend: z.array(z.string()),
  issues: z.array(importIssueSchema),
});
export type ImportDraft = z.infer<typeof importDraftSchema>;

/**
 * The reviewed plan, ready to save. Stricter than the draft: every workout
 * must have a date, type and structure.
 */
export const confirmedWorkoutSchema = importedWorkoutSchema.extend({
  date: isoDateSchema,
  type: workoutTypeSchema,
  structure: workoutStructureSchema,
});
export type ConfirmedWorkout = z.infer<typeof confirmedWorkoutSchema>;

export function hasBlockingIssues(draft: Pick<ImportDraft, 'issues'>): boolean {
  return draft.issues.some((i) => i.severity === 'error');
}
