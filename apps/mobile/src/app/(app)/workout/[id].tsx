import { addDays, buildTimeline, formatDistance, goalMeters, type TimelineStep } from '@cadence/core';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChangeBus, useDb, useLiveQuery } from '@/lib/db/provider';
import { getPlan, getWorkout, rescheduleWorkout, setWorkoutStatus } from '@/lib/db/repo';
import { formatValue, fullDate, relativeDay } from '@/lib/format';
import { Button, Card, Icon, Section, Touchable, TypeBadge } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

function stepGoalText(step: TimelineStep): string {
  const g = step.step.goal;
  if (g.type === 'distance') return `${formatValue(g.value)} ${g.unit}`;
  if (g.type === 'time') return `${Math.floor(g.seconds / 60)}:${String(g.seconds % 60).padStart(2, '0')}`;
  return 'Open';
}

export default function WorkoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const bus = useChangeBus();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [moveTo, setMoveTo] = useState<string | null>(null);

  const { data, loading } = useLiveQuery(
    async (d) => {
      const workout = await getWorkout(d, id);
      const plan = workout ? await getPlan(d, workout.planId) : null;
      return { workout, plan };
    },
    ['workouts', 'plans'],
    [id],
  );

  const workout = data?.workout;
  const plan = data?.plan;

  if (!workout || !plan) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.md, paddingHorizontal: space.lg }}>
        <BackButton />
        {!loading ? (
          <Text tone="muted" style={{ marginTop: space.xl }}>
            This session no longer exists.
          </Text>
        ) : null}
      </View>
    );
  }

  const timeline = buildTimeline(workout.structure);
  const accent = workoutColors[workout.type];
  const target = moveTo ?? workout.date;
  const moved = workout.date !== workout.originalDate;
  const sourceLines = workout.source.lines ?? [];

  const toggleDone = async () => {
    await setWorkoutStatus(db, bus, workout.id, workout.status === 'completed' ? 'planned' : 'completed');
    if (workout.status !== 'completed') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + space.md, paddingBottom: insets.bottom + 140, paddingHorizontal: space.lg }}>
        <View style={styles.topBar}>
          <BackButton />
          <TypeBadge type={workout.type} />
        </View>

        <Animated.View entering={FadeIn.duration(300)} style={{ marginTop: space.xl, gap: space.sm }}>
          <Text variant="overline" tone="subtle">
            {relativeDay(workout.date)} · Week {workout.weekNumber}
          </Text>
          <Text variant="display">{workout.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: space.sm }}>
            <Text variant="metric" style={{ fontSize: 56, lineHeight: 60 }}>
              {workout.distanceValue !== null ? formatValue(workout.distanceValue) : '—'}
            </Text>
            <Text variant="heading" tone="muted">
              {workout.distanceUnit ?? 'open run'}
            </Text>
          </View>
          {workout.status !== 'planned' ? (
            <View style={[styles.statusRow, { backgroundColor: workout.status === 'completed' ? c.successBg : c.surfaceRaised }]}>
              <Icon
                name={workout.status === 'completed' ? 'checkmark.circle.fill' : 'forward.end'}
                size={14}
                color={workout.status === 'completed' ? c.success : c.textMuted}
              />
              <Text variant="label" tone={workout.status === 'completed' ? 'success' : 'muted'}>
                {workout.status === 'completed' ? 'Completed' : 'Skipped'}
              </Text>
            </View>
          ) : null}
        </Animated.View>

        <Section title="Session">
          <Card padded={false}>
            {timeline.map((step, i) => {
              const meters = goalMeters(step.step.goal);
              return (
                <View key={i} style={[styles.step, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
                  <View style={[styles.stepBar, { backgroundColor: step.phase === 'recovery' ? c.borderStrong : accent }]} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="bodyMedium">{step.label}</Text>
                    {meters && workout.distanceUnit !== 'km' && step.step.goal.type === 'distance' && step.step.goal.unit === 'mi' ? (
                      <Text variant="caption" tone="subtle">
                        {formatDistance(meters, 'km', 2)}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="mono">{stepGoalText(step)}</Text>
                </View>
              );
            })}
          </Card>
          {workout.structure.kind === 'goal' ? (
            <Text variant="caption" tone="subtle" style={{ marginTop: space.sm, lineHeight: 17 }}>
              {"The plan overview only gives this session's type and total distance. Warm-up, intervals and target paces aren't in the PDF, so none are shown."}
            </Text>
          ) : null}
        </Section>

        <Section title="Schedule">
          <Card padded={false}>
            <View style={styles.moveRow}>
              <Touchable haptic="selection" onPress={() => setMoveTo(addDays(target, -1))} style={[styles.stepper, { borderColor: c.border }]} accessibilityLabel="Previous day">
                <Icon name="chevron.left" size={13} color={c.text} weight="semibold" />
              </Touchable>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text variant="bodyMedium">{fullDate(target, true)}</Text>
                {moved && !moveTo ? (
                  <Text variant="caption" tone="subtle">
                    Moved from {fullDate(workout.originalDate)}
                  </Text>
                ) : null}
              </View>
              <Touchable haptic="selection" onPress={() => setMoveTo(addDays(target, 1))} style={[styles.stepper, { borderColor: c.border }]} accessibilityLabel="Next day">
                <Icon name="chevron.right" size={13} color={c.text} weight="semibold" />
              </Touchable>
            </View>
            {moveTo && moveTo !== workout.date ? (
              <View style={[styles.moveActions, { borderTopColor: c.border }]}>
                <Button title="Cancel" variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setMoveTo(null)} />
                <Button
                  title="Move session"
                  size="md"
                  style={{ flex: 1 }}
                  onPress={async () => {
                    await rescheduleWorkout(db, bus, workout, plan, moveTo);
                    setMoveTo(null);
                  }}
                />
              </View>
            ) : moved ? (
              <View style={[styles.moveActions, { borderTopColor: c.border }]}>
                <Button title="Restore original date" variant="ghost" size="md" style={{ flex: 1 }} onPress={() => rescheduleWorkout(db, bus, workout, plan, workout.originalDate)} />
              </View>
            ) : null}
          </Card>
        </Section>

        {sourceLines.length > 0 ? (
          <Section title="From your PDF">
            <View style={[styles.source, { borderColor: c.border, backgroundColor: c.surface }]}>
              <View style={[styles.sourceBar, { backgroundColor: workout.source.color ?? c.borderStrong }]} />
              <View style={{ flex: 1, gap: 2 }}>
                {sourceLines.map((line, i) => (
                  <Text key={i} variant="mono" tone={i === 0 ? 'default' : 'muted'}>
                    {line}
                  </Text>
                ))}
              </View>
              {workout.source.page ? (
                <Text variant="caption" tone="subtle">
                  p.{workout.source.page}
                </Text>
              ) : null}
            </View>
          </Section>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: c.bg, borderTopColor: c.border }]}>
        <Button
          title={workout.status === 'skipped' ? 'Unskip' : 'Skip'}
          variant="secondary"
          style={{ flex: 1 }}
          onPress={() => setWorkoutStatus(db, bus, workout.id, workout.status === 'skipped' ? 'planned' : 'skipped')}
        />
        <Button
          title={workout.status === 'completed' ? 'Mark not done' : 'Mark as done'}
          icon={workout.status === 'completed' ? undefined : 'checkmark'}
          variant={workout.status === 'completed' ? 'secondary' : 'primary'}
          style={{ flex: 2 }}
          onPress={toggleDone}
        />
      </View>
    </View>
  );
}

function BackButton() {
  const c = useColors();
  return (
    <Touchable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      style={[styles.back, { borderColor: c.border, backgroundColor: c.surface }]}
      accessibilityLabel="Back"
    >
      <Icon name="chevron.left" size={14} color={c.text} weight="semibold" />
    </Touchable>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, marginTop: space.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  stepBar: { width: 3, height: 28, borderRadius: 2 },
  moveRow: { flexDirection: 'row', alignItems: 'center', padding: space.md, gap: space.md },
  stepper: { width: 34, height: 34, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  moveActions: { flexDirection: 'row', gap: space.sm, padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  source: { flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
  sourceBar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
