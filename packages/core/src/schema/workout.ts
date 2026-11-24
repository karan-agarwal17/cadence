import { z } from 'zod';

/**
 * Workout structure model.
 *
 * Deliberately mirrors Apple's WorkoutKit so a workout can be handed to the
 * Apple Watch without lossy conversion:
 *
 *   kind 'goal'    -> SingleGoalWorkout(activity, location, goal)
 *   kind 'custom'  -> CustomWorkout(activity, location, displayName,
 *                                   warmup, blocks[IntervalBlock], cooldown)
 *   Step           -> WorkoutStep(goal, alert)
 *   IntervalStep   -> IntervalStep(purpose: .work | .recovery, step)
 *   IntervalBlock  -> IntervalBlock(steps, iterations)
 *   Goal           -> WorkoutGoal (.open | .distance | .time)
 *   Alert          -> WorkoutAlert (speed/pace range, heart-rate zone/range, cadence)
 *
 * Quantities keep the unit they were written in (e.g. 4.5 mi, 6:45/mi). The
 * Watch then shows the same units the plan used.
 *
 * Provenance: each step records where it came from (`source.origin`) and the
 * exact text it was parsed from. Optional fields are left out when the source
 * doesn't state them, and are never filled with defaults.
 */

export const distanceUnitSchema = z.enum(['m', 'km', 'mi']);

export const goalSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open') }),
  z.object({ type: z.literal('distance'), value: z.number().positive(), unit: distanceUnitSchema }),
  z.object({ type: z.literal('time'), seconds: z.number().int().positive() }),
]);
export type Goal = z.infer<typeof goalSchema>;

/**
 * Pace targets are kept exactly as written: seconds per `unit` ("6:45/mi" ->
 * unit 'mi', 405). Each bound is present only if the source states it:
 *   "at 6:45/mi"                  -> target
 *   "at 6:45/mi (6:30-7:00/mi)"   -> target, fastest, slowest
 *   "no faster than 8:40/mi"      -> fastest only (a limit, not a target)
 */
export const paceAlertSchema = z
  .object({
    type: z.literal('pace'),
    unit: z.enum(['km', 'mi']),
    target: z.number().positive().optional(),
    fastest: z.number().positive().optional(),
    slowest: z.number().positive().optional(),
  })
  .refine((a) => a.target !== undefined || a.fastest !== undefined || a.slowest !== undefined, 'A pace alert needs at least one value');
export type PaceAlert = z.infer<typeof paceAlertSchema>;

export const alertSchema = z.union([
  paceAlertSchema,
  z.object({ type: z.literal('heartRateZone'), zone: z.number().int().min(1).max(5) }),
  z.object({ type: z.literal('heartRateRange'), minBpm: z.number().int().positive(), maxBpm: z.number().int().positive() }),
  z.object({ type: z.literal('cadence'), minSpm: z.number().int().positive(), maxSpm: z.number().int().positive() }),
]);
export type Alert = z.infer<typeof alertSchema>;

export const stepOriginSchema = z.enum(['runna-ics', 'runna-pdf', 'user']);
export type StepOrigin = z.infer<typeof stepOriginSchema>;

export const stepSchema = z.object({
  goal: goalSchema,
  alert: alertSchema.optional(),
  displayName: z.string().max(80).optional(),
  /** Qualitative instruction stated by the source, e.g. "conversational pace". */
  effort: z.string().max(120).optional(),
  /** For recoveries: how the source says to recover. */
  recovery: z.enum(['walk', 'jog', 'stand', 'unspecified']).optional(),
  /** Any other wording from the source, e.g. "your target Half Marathon pace". */
  notes: z.string().max(500).optional(),
  source: z
    .object({
      origin: stepOriginSchema,
      /** The exact line this step was parsed from. */
      text: z.string().max(1000).optional(),
    })
    .optional(),
});
export type Step = z.infer<typeof stepSchema>;

export const intervalStepSchema = z.object({
  purpose: z.enum(['work', 'recovery']),
  step: stepSchema,
});
export type IntervalStep = z.infer<typeof intervalStepSchema>;

export const intervalBlockSchema = z.object({
  iterations: z.number().int().min(1).max(99),
  steps: z.array(intervalStepSchema).min(1),
});
export type IntervalBlock = z.infer<typeof intervalBlockSchema>;

export const activitySchema = z.enum(['running']);
export const locationSchema = z.enum(['outdoor', 'indoor', 'unknown']);

export const workoutStructureSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('goal'),
    activity: activitySchema,
    location: locationSchema,
    goal: goalSchema,
  }),
  z.object({
    kind: z.literal('custom'),
    activity: activitySchema,
    location: locationSchema,
    displayName: z.string().max(80),
    warmup: stepSchema.optional(),
    blocks: z.array(intervalBlockSchema),
    cooldown: stepSchema.optional(),
  }),
]);
export type WorkoutStructure = z.infer<typeof workoutStructureSchema>;

export const WORKOUT_TYPES = [
  'easy',
  'intervals',
  'tempo',
  'hills',
  'long_run',
  'time_trial',
  'race',
  'recovery',
  'other',
] as const;
export const workoutTypeSchema = z.enum(WORKOUT_TYPES);
export type WorkoutType = z.infer<typeof workoutTypeSchema>;

export const WORKOUT_TYPE_LABELS: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  intervals: 'Intervals',
  tempo: 'Tempo',
  hills: 'Hills',
  long_run: 'Long Run',
  time_trial: 'Time Trial',
  race: 'Race',
  recovery: 'Recovery',
  other: 'Other',
};

export const PLAN_GOALS = ['5k', '10k', 'half_marathon', 'marathon', 'other'] as const;
export const planGoalSchema = z.enum(PLAN_GOALS);
export type PlanGoal = z.infer<typeof planGoalSchema>;

export const PLAN_GOAL_LABELS: Record<PlanGoal, string> = {
  '5k': '5K',
  '10k': '10K',
  half_marathon: 'Half Marathon',
  marathon: 'Marathon',
  other: 'Custom',
};
