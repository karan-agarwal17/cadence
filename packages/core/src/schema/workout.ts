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
 * Quantities keep the unit they were written in (e.g. 4.5 mi). The Watch then
 * shows the same unit the plan used.
 */

export const distanceUnitSchema = z.enum(['m', 'km', 'mi']);

export const goalSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open') }),
  z.object({ type: z.literal('distance'), value: z.number().positive(), unit: distanceUnitSchema }),
  z.object({ type: z.literal('time'), seconds: z.number().int().positive() }),
]);
export type Goal = z.infer<typeof goalSchema>;

/** Pace is stored as seconds per km (canonical); the UI converts for display. */
export const alertSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pace'),
    minSecondsPerKm: z.number().positive(),
    maxSecondsPerKm: z.number().positive(),
  }),
  z.object({ type: z.literal('heartRateZone'), zone: z.number().int().min(1).max(5) }),
  z.object({ type: z.literal('heartRateRange'), minBpm: z.number().int().positive(), maxBpm: z.number().int().positive() }),
  z.object({ type: z.literal('cadence'), minSpm: z.number().int().positive(), maxSpm: z.number().int().positive() }),
]);
export type Alert = z.infer<typeof alertSchema>;

export const stepSchema = z.object({
  goal: goalSchema,
  alert: alertSchema.optional(),
  displayName: z.string().max(80).optional(),
  notes: z.string().max(500).optional(),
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
