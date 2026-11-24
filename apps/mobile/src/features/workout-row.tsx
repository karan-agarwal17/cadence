import { WORKOUT_TYPE_LABELS } from '@cadence/core';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Workout } from '@/lib/db/repo';
import { formatValue, relativeDay } from '@/lib/format';
import { Icon, Touchable, TypeDot } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

export function distanceText(w: Pick<Workout, 'distanceValue' | 'distanceUnit'>): string {
  return w.distanceValue !== null && w.distanceUnit ? `${formatValue(w.distanceValue)} ${w.distanceUnit}` : 'Open';
}

/** Large card for the next session. */
export function WorkoutHero({ workout, label }: { workout: Workout; label?: string }) {
  const c = useColors();
  const accent = workoutColors[workout.type];
  const done = workout.status === 'completed';
  return (
    <Touchable
      scaleTo={0.985}
      onPress={() => router.push({ pathname: '/workout/[id]', params: { id: workout.id } })}
      style={[styles.hero, { backgroundColor: c.surface, borderColor: c.border }]}
      accessibilityRole="button"
      accessibilityLabel={`${workout.title}, ${distanceText(workout)}`}
    >
      <View style={[styles.heroAccent, { backgroundColor: accent }]} />
      <View style={{ padding: space.xl, gap: space.lg }}>
        <View style={styles.rowBetween}>
          <Text variant="overline" tone="subtle">
            {label ?? relativeDay(workout.date)}
          </Text>
          <View style={styles.row}>
            <TypeDot type={workout.type} />
            <Text variant="caption" tone="muted">
              {WORKOUT_TYPE_LABELS[workout.type]}
            </Text>
          </View>
        </View>
        <View style={{ gap: space.xs }}>
          <Text variant="title">{workout.title}</Text>
          <View style={[styles.row, { alignItems: 'baseline', gap: 6 }]}>
            <Text variant="metric">{workout.distanceValue !== null ? formatValue(workout.distanceValue) : '—'}</Text>
            <Text variant="bodyMedium" tone="muted">
              {workout.distanceUnit ?? 'open run'}
            </Text>
          </View>
        </View>
        <View style={[styles.rowBetween, { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
          <Text variant="label" tone={done ? 'success' : 'muted'}>
            {done ? 'Completed' : workout.status === 'skipped' ? 'Skipped' : `Week ${workout.weekNumber}`}
          </Text>
          <View style={styles.row}>
            <Text variant="label">View session</Text>
            <Icon name="arrow.right" size={12} color={c.text} weight="semibold" />
          </View>
        </View>
      </View>
    </Touchable>
  );
}

/** Compact row used in lists. */
export function WorkoutRow({ workout, showDate = true }: { workout: Workout; showDate?: boolean }) {
  const c = useColors();
  const done = workout.status === 'completed';
  const skipped = workout.status === 'skipped';
  return (
    <Touchable
      scaleTo={0.985}
      haptic="selection"
      onPress={() => router.push({ pathname: '/workout/[id]', params: { id: workout.id } })}
      style={[styles.rowCard, { backgroundColor: c.surface, borderColor: c.border, opacity: skipped ? 0.55 : 1 }]}
    >
      <View style={[styles.rowAccent, { backgroundColor: workoutColors[workout.type] }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyMedium" numberOfLines={1} style={skipped ? { textDecorationLine: 'line-through' } : undefined}>
          {workout.title}
        </Text>
        <Text variant="caption" tone="subtle">
          {showDate ? `${relativeDay(workout.date)} · ` : ''}
          {WORKOUT_TYPE_LABELS[workout.type]}
        </Text>
      </View>
      <Text variant="mono" tone="muted">
        {distanceText(workout)}
      </Text>
      {done ? <Icon name="checkmark.circle.fill" size={18} color={c.success} /> : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', borderCurve: 'continuous' },
  heroAccent: { height: 3, width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingRight: space.lg,
    paddingLeft: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderCurve: 'continuous',
  },
  rowAccent: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
});
