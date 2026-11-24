import { z } from 'zod';
import { isIsoDate } from '../dates.ts';
import { distanceUnitSchema, planGoalSchema, stepOriginSchema, workoutStructureSchema, workoutTypeSchema } from './workout.ts';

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

/** What Runna's calendar feed said about one workout, kept verbatim. */
export const icsDetailsSchema = z.object({
  uid: z.string().nullable(),
  date: isoDateSchema.nullable(),
  rawSummary: z.string(),
  title: z.string(),
  rawDescription: z.string(),
  rawEvent: z.string(),
  header: z
    .object({
      label: z.string(),
      type: workoutTypeSchema.nullable(),
      distance: z.object({ value: z.number().positive(), unit: distanceUnitSchema }).nullable(),
      durationText: z.string().nullable(),
      durationRange: z.object({ minSeconds: z.number(), maxSeconds: z.number() }).nullable(),
    })
    .nullable(),
  estimatedDurationSeconds: z.number().nullable(),
  instructions: z.array(z.string()),
  unparsed: z.array(z.string()),
  parserVersion: z.number().int(),
});
export type IcsDetails = z.infer<typeof icsDetailsSchema>;

export const matchCandidateSchema = z.object({
  details: icsDetailsSchema,
  structure: workoutStructureSchema.nullable(),
});
export type MatchCandidate = z.infer<typeof matchCandidateSchema>;

export const matchStatusSchema = z.enum(['matched', 'probable', 'ambiguous', 'pdf-only', 'ics-only', 'user-resolved']);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const workoutMatchSchema = z.object({
  status: matchStatusSchema,
  /** Why this status was chosen, e.g. "same date, title and distance". */
  reasons: z.array(z.string()),
  /** For ambiguous matches: the events the user must choose between. */
  candidates: z.array(matchCandidateSchema),
});
export type WorkoutMatch = z.infer<typeof workoutMatchSchema>;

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
  /** Where `structure` came from: the PDF summary, the calendar feed, or the user. */
  structureOrigin: stepOriginSchema.default('runna-pdf'),
  /** PDF card. Absent for workouts that exist only in the calendar feed. */
  source: sourceRefSchema,
  /** Calendar-feed details, when matched. */
  details: icsDetailsSchema.nullable().default(null),
  match: workoutMatchSchema.nullable().default(null),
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
  /** Summary of the calendar feed merged into this draft, if any. */
  calendar: z
    .object({
      label: z.string(),
      importedAt: z.string(),
      eventCount: z.number().int(),
      eventsInPlanRange: z.number().int(),
      eventsOutsideRange: z.array(z.object({ date: z.string().nullable(), title: z.string() })),
      firstDate: z.string().nullable(),
      lastDate: z.string().nullable(),
      issues: z.array(importIssueSchema),
    })
    .nullable()
    .default(null),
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
