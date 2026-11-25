import { diffDays, todayLocal, WORKOUT_TYPE_LABELS } from '@cadence/core';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Workout } from '@/lib/db/repo';
import { formatValue, fullDate, relativeDay } from '@/lib/format';
import { Glyph } from '@/ui/icon';
import { Icon, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors, workoutIcons } from '@/ui/theme';
import { headlinePace, runnaEstimate, SessionShape, TintedSurface } from './shape';

export function distanceText(w: Pick<Workout, 'distanceValue' | 'distanceUnit'>): string {
  return w.distanceValue !== null && w.distanceUnit ? `${formatValue(w.distanceValue)} ${w.distanceUnit}` : 'Open';
}

function whenLabel(date: string): string {
  const today = todayLocal();
  const d = diffDays(today, date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d > 1 && d < 7) return relativeDay(date);
  if (d >= 7) return `In ${d} days · ${fullDate(date)}`;
  return fullDate(date);
}

/** The featured session: tinted by type, with its shape and headline numbers. */
export function WorkoutHero({ workout }: { workout: Workout }) {
  const c = useColors();
  const pace = headlinePace(workout.structure);
  const estimate = runnaEstimate(workout);
  const done = workout.status === 'completed';
  return (
    <Touchable
      scaleTo={0.985}
      onPress={() => router.push({ pathname: '/workout/[id]', params: { id: workout.id } })}
      accessibilityLabel={`${workout.title}, ${distanceText(workout)}`}
    >
      <TintedSurface type={workout.type}>
        <View style={{ padding: space.xl, gap: space.lg }}>
          <View style={styles.rowBetween}>
            <View style={[styles.when, { backgroundColor: c.bg }]}>
              <Text variant="caption" style={{ fontSize: 12 }}>
                {whenLabel(workout.date)}
              </Text>
            </View>
            <View style={styles.row}>
              <Glyph name={workoutIcons[workout.type]} size={14} color={workoutColors[workout.type]} weight="semibold" />
              <Text variant="label" tone="muted">
                {WORKOUT_TYPE_LABELS[workout.type]}
              </Text>
            </View>
          </View>

          <Text variant="title" style={{ fontSize: 28, lineHeight: 32, letterSpacing: -0.9 }}>
            {workout.title}
          </Text>

          <SessionShape structure={workout.structure} type={workout.type} height={56} />

          <View style={styles.stats}>
            <Stat value={workout.distanceValue !== null ? formatValue(workout.distanceValue) : '—'} unit={workout.distanceUnit ?? ''} label="distance" />
            {estimate ? <Stat value={estimate} label="Runna estimate" /> : null}
            {pace ? <Stat value={pace.value} label={pace.label} /> : null}
          </View>

          <View style={[styles.rowBetween, styles.footer, { borderTopColor: c.border }]}>
            <Text variant="label" tone={done ? 'success' : 'muted'}>
              {done ? 'Completed' : workout.status === 'skipped' ? 'Skipped' : `Week ${workout.weekNumber}`}
            </Text>
            <View style={styles.row}>
              <Text variant="label">{done ? 'View run' : 'View session'}</Text>
              <Icon name="arrow.right" size={13} color={c.text} weight="semibold" />
            </View>
          </View>
        </View>
      </TintedSurface>
    </Touchable>
  );
}

function Stat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <View style={{ gap: 2, flexShrink: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text variant="metricSm" style={{ fontSize: 22, lineHeight: 26 }} numberOfLines={1}>
          {value}
        </Text>
        {unit ? (
          <Text variant="label" tone="muted">
            {unit}
          </Text>
        ) : null}
      </View>
      <Text variant="caption" tone="subtle" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Compact row: type accent, title, mini session shape, distance. */
export function WorkoutRow({ workout, showDate = true }: { workout: Workout; showDate?: boolean }) {
  const c = useColors();
  const done = workout.status === 'completed';
  const skipped = workout.status === 'skipped';
  return (
    <Touchable
      scaleTo={0.985}
      haptic="selection"
      onPress={() => router.push({ pathname: '/workout/[id]', params: { id: workout.id } })}
      style={[styles.rowCard, { backgroundColor: c.surface, borderColor: c.border, opacity: skipped ? 0.5 : 1 }]}
    >
      <View style={[styles.rowAccent, { backgroundColor: workoutColors[workout.type] }]} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="bodyMedium" numberOfLines={1} style={skipped ? { textDecorationLine: 'line-through' } : undefined}>
          {workout.title}
        </Text>
        <Text variant="caption" tone="subtle" numberOfLines={1}>
          {showDate ? `${relativeDay(workout.date)} · ` : ''}
          {WORKOUT_TYPE_LABELS[workout.type]}
        </Text>
      </View>
      <SessionShape structure={workout.structure} type={workout.type} height={20} gap={1.5} style={{ width: 52 }} />
      <View style={{ width: 58, alignItems: 'flex-end' }}>
        {done ? (
          <Icon name="checkmark.circle.fill" size={18} color={c.success} />
        ) : (
          <Text variant="mono" tone="muted">
            {distanceText(workout)}
          </Text>
        )}
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  when: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  stats: { flexDirection: 'row', gap: space.xl, flexWrap: 'wrap' },
  footer: { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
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
