import { addDays, PLAN_GOAL_LABELS, todayLocal } from '@cadence/core';
import { router } from 'expo-router';
import { useRef } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLiveQuery } from '@/lib/db/provider';
import { currentWeek, getActivePlan, listWorkouts, weekStart, type Workout } from '@/lib/db/repo';
import { formatValue, fullDate, shortDate } from '@/lib/format';
import { WorkoutRow } from '@/features/workout-row';
import { Button, EmptyState, Icon, Screen, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors } from '@/ui/theme';

export default function PlanScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolled = useRef(false);
  const today = todayLocal();

  const { data } = useLiveQuery(
    async (db) => {
      const plan = await getActivePlan(db);
      return { plan, workouts: plan ? await listWorkouts(db, plan.id) : [] };
    },
    ['plans', 'workouts'],
    [],
  );

  if (!data) return <Screen title=" ">{null}</Screen>;
  const { plan, workouts } = data;

  if (!plan) {
    return (
      <Screen title="Plan">
        <EmptyState
          icon="calendar.badge.plus"
          title="No active plan"
          message="Import a Runna plan overview PDF to see your weeks here."
          action={<Button title="Import a plan" icon="plus" onPress={() => router.push('/import')} />}
        />
      </Screen>
    );
  }

  const week = today < plan.startDate ? 0 : currentWeek(plan, today);
  const unitM = plan.distanceUnit === 'km' ? 1000 : 1609.344;
  const byWeek = new Map<number, Workout[]>();
  for (const w of workouts) byWeek.set(w.weekNumber, [...(byWeek.get(w.weekNumber) ?? []), w]);
  const weekNumbers = Array.from({ length: Math.max(plan.weekCount, ...workouts.map((w) => w.weekNumber)) }, (_, i) => i + 1);
  const completed = workouts.filter((w) => w.status === 'completed').length;
  const progress = workouts.length ? completed / workouts.length : 0;
  const totalM = workouts.reduce((s, w) => s + (w.distanceM ?? 0), 0);

  return (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ paddingTop: insets.top + space.md, paddingBottom: insets.bottom + 120, paddingHorizontal: space.lg }}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text variant="overline" tone="subtle" style={{ marginBottom: space.xs }}>
            {PLAN_GOAL_LABELS[plan.goal]} · {plan.weekCount} weeks
          </Text>
          <Text variant="display" numberOfLines={2}>
            {plan.title}
          </Text>
        </View>
        <Touchable onPress={() => router.push('/import')} style={[styles.iconButton, { borderColor: c.border, backgroundColor: c.surface }]} accessibilityLabel="Import a plan">
          <Icon name="plus" size={16} color={c.text} weight="semibold" />
        </Touchable>
      </View>

      <View style={[styles.summary, { borderColor: c.border, backgroundColor: c.surface }]}>
        <View style={styles.summaryRow}>
          <Meta label="Start" value={shortDate(plan.startDate)} />
          <Meta label={plan.raceDate ? 'Race' : 'End'} value={shortDate(plan.raceDate ?? plan.endDate)} />
          <Meta label="Total" value={`${formatValue(Math.round(totalM / unitM))} ${plan.distanceUnit}`} />
        </View>
        <View style={[styles.track, { backgroundColor: c.surfaceRaised }]}>
          <View style={[styles.fill, { backgroundColor: c.fg, width: `${Math.max(progress * 100, progress > 0 ? 2 : 0)}%` }]} />
        </View>
        <Text variant="caption" tone="subtle">
          {completed} of {workouts.length} sessions done
        </Text>
      </View>

      {weekNumbers.map((n) => {
        const items = byWeek.get(n) ?? [];
        const start = weekStart(plan, n);
        const distance = items.reduce((s, w) => s + (w.distanceM ?? 0), 0);
        const isCurrent = n === week;
        const isPast = week > n;
        return (
          <View
            key={n}
            style={{ marginTop: space.xxl, opacity: isPast ? 0.6 : 1 }}
            onLayout={(e) => {
              if (!scrolled.current && n === week && week > 1) {
                scrolled.current = true;
                requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 80), animated: false }));
              }
            }}
          >
            <View style={styles.weekHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Text variant="heading">Week {n}</Text>
                {isCurrent ? (
                  <View style={[styles.nowPill, { backgroundColor: c.fg }]}>
                    <Text variant="caption" color={c.onFg} style={{ fontSize: 10, letterSpacing: 0.4 }}>
                      NOW
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text variant="mono" tone="subtle">
                {shortDate(start)} – {shortDate(addDays(start, 6))} · {formatValue(distance / unitM)} {plan.distanceUnit}
              </Text>
            </View>
            {items.length === 0 ? (
              <Text variant="caption" tone="subtle" style={{ marginTop: space.sm }}>
                Rest week
              </Text>
            ) : (
              <View style={{ gap: space.sm, marginTop: space.sm }}>
                {items.map((w) => (
                  <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                    <View style={{ width: 34, alignItems: 'center' }}>
                      <Text variant="caption" tone={w.date === today ? 'default' : 'subtle'}>
                        {fullDate(w.date).split(',')[0]}
                      </Text>
                      <Text variant="bodyMedium" tone={w.date === today ? 'default' : 'muted'} style={{ fontVariant: ['tabular-nums'] }}>
                        {Number(w.date.slice(8))}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <WorkoutRow workout={w} showDate={false} />
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="overline" tone="subtle">
        {label}
      </Text>
      <Text variant="bodyMedium">{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md, marginBottom: space.lg },
  iconButton: { width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  summary: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space.lg, gap: space.md, borderCurve: 'continuous' },
  summaryRow: { flexDirection: 'row' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  weekHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  nowPill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 },
});
