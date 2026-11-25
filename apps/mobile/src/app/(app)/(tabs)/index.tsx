import { diffDays, PLAN_GOAL_LABELS, todayLocal } from '@cadence/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useUserId } from '@/lib/auth';
import { useChangeBus, useDb, useLiveQuery } from '@/lib/db/provider';
import { StravaNudge } from '@/features/strava-card';
import { currentWeek, getActivePlan, getProfile, listDrafts, listWorkouts, weekStart } from '@/lib/db/repo';
import { formatValue, longDate, shortDate } from '@/lib/format';
import { useSync } from '@/lib/sync/provider';
import { WeekStrip } from '@/features/week-strip';
import { WorkoutHero, WorkoutRow } from '@/features/workout-row';
import { Banner, Button, Card, EmptyState, Icon, Screen, Section, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { ScreenSkeleton } from '@/ui/collapsing';
import { space, useColors } from '@/ui/theme';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function Today() {
  const userId = useUserId();
  const c = useColors();
  const sync = useSync();
  const db = useDb();
  const bus = useChangeBus();
  const [refreshing, setRefreshing] = useState(false);
  const today = todayLocal();

  const { data } = useLiveQuery(
    async (db) => {
      const [plan, profile, drafts] = await Promise.all([getActivePlan(db), getProfile(db, userId), listDrafts(db)]);
      const workouts = plan ? await listWorkouts(db, plan.id) : [];
      const nudge = await db.getFirstAsync<{ value: string }>(`SELECT value FROM sync_state WHERE key = 'strava_nudge_dismissed'`);
      return { plan, profile, drafts, workouts, nudgeDismissed: !!nudge };
    },
    ['plans', 'workouts', 'profiles', 'import_drafts'],
    [userId],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    if (sync.strava?.connected) await sync.syncStravaNow().catch(() => 0);
    else await sync.syncNow();
    setRefreshing(false);
  };

  const name = data?.profile.displayName?.split(' ')[0];
  const title = name ? `${greeting()}, ${name}` : greeting();

  if (!data) return <ScreenSkeleton />;

  const { plan, workouts, drafts } = data;
  const draftBanner =
    drafts.length > 0 ? (
      <Touchable haptic="selection" onPress={() => router.push({ pathname: '/import/review/[id]', params: { id: drafts[0]!.id } })} style={{ marginBottom: space.lg }}>
        <Banner tone="info" icon="doc.text.magnifyingglass" title="An import is waiting for review" message={`${drafts[0]!.draft.plan.title} · ${drafts[0]!.verified.length}/${drafts[0]!.draft.workouts.length} sessions checked`} />
      </Touchable>
    ) : null;

  if (!plan) {
    return (
      <Screen title={title} subtitle={longDate(today)}>
        {draftBanner}
        <EmptyState
          icon="doc.badge.plus"
          title="No plan yet"
          message="Export a plan overview PDF from Runna, then import it here. You'll check each session before it's saved."
          action={<Button title="Import a plan" icon="plus" onPress={() => router.push('/import')} />}
        />
      </Screen>
    );
  }

  const week = currentWeek(plan, today);
  const wkStart = weekStart(plan, week);
  const inWeek = workouts.filter((w) => diffDays(wkStart, w.date) >= 0 && diffDays(wkStart, w.date) < 7);
  const todays = workouts.filter((w) => w.date === today);
  const upcoming = workouts.filter((w) => w.date > today && w.status === 'planned');
  const hero = todays.find((w) => w.status === 'planned') ?? todays[0] ?? upcoming[0] ?? null;
  const later = upcoming.filter((w) => w.id !== hero?.id).slice(0, 3);

  const plannedM = inWeek.reduce((s, w) => s + (w.distanceM ?? 0), 0);
  const doneM = inWeek.filter((w) => w.status === 'completed').reduce((s, w) => s + (w.distanceM ?? 0), 0);
  const unitM = plan.distanceUnit === 'km' ? 1000 : 1609.344;
  const completed = workouts.filter((w) => w.status === 'completed').length;
  const beforeStart = today < plan.startDate;
  const raceIn = plan.raceDate ? diffDays(today, plan.raceDate) : null;

  const weekPct = plannedM > 0 ? Math.min(1, doneM / plannedM) : 0;

  return (
    <Screen title={title} subtitle={longDate(today)} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.textMuted} />}>
      {draftBanner}

      <Animated.View entering={FadeInDown.duration(450)}>
        {hero ? (
          <WorkoutHero workout={hero} />
        ) : (
          <Card>
            <Text variant="heading">{today > plan.endDate ? 'Plan complete' : 'Nothing scheduled'}</Text>
            <Text tone="muted" style={{ marginTop: space.xs }}>
              {today > plan.endDate ? 'Every week of this plan is behind you. Import your next block when you are ready.' : 'No sessions left in this plan.'}
            </Text>
          </Card>
        )}
      </Animated.View>

      {sync.strava && !sync.strava.connected && !data.nudgeDismissed ? (
        <Animated.View entering={FadeInDown.delay(40).duration(450)} style={{ marginTop: space.lg }}>
          <StravaNudge
            onDismiss={async () => {
              await db.runAsync(`INSERT OR REPLACE INTO sync_state (key, value) VALUES ('strava_nudge_dismissed', ?)`, new Date().toISOString());
              bus.emit(['profiles']);
            }}
          />
        </Animated.View>
      ) : null}

      <Animated.View entering={FadeInDown.delay(60).duration(450)} style={{ marginTop: space.xxl, gap: space.md }}>
        <View style={styles.sectionHead}>
          <Text variant="heading">{beforeStart ? 'First week' : 'This week'}</Text>
          <Text variant="label" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            <Text variant="label">{formatValue(doneM / unitM)}</Text> / {formatValue(plannedM / unitM)} {plan.distanceUnit}
          </Text>
        </View>
        <WeekStrip start={wkStart} workouts={inWeek} />
        <View style={[styles.track, { backgroundColor: c.surfaceRaised }]}>
          <View style={[styles.fill, { width: `${weekPct * 100}%`, backgroundColor: c.fg }]} />
        </View>
      </Animated.View>

      <Animated.View entering={FadeInDown.delay(120).duration(450)}>
        <PlanProgress
          week={beforeStart ? 0 : week}
          weekCount={plan.weekCount}
          completed={completed}
          total={workouts.length}
          raceIn={raceIn}
          startsIn={beforeStart ? diffDays(today, plan.startDate) : null}
          goal={PLAN_GOAL_LABELS[plan.goal]}
          raceDate={plan.raceDate}
          onPress={() => router.navigate('/plan')}
        />
      </Animated.View>

      {later.length > 0 ? (
        <Section
          title="Up next"
          action={
            <Touchable haptic="selection" onPress={() => router.navigate('/plan')} style={styles.link}>
              <Text variant="label" tone="muted">
                Full plan
              </Text>
              <Icon name="chevron.right" size={10} weight="semibold" />
            </Touchable>
          }
        >
          <View style={{ gap: space.sm }}>
            {later.map((w, i) => (
              <Animated.View key={w.id} entering={FadeInDown.delay(160 + i * 50).duration(400)}>
                <WorkoutRow workout={w} />
              </Animated.View>
            ))}
          </View>
        </Section>
      ) : null}

      {sync.phase === 'offline' ? (
        <View style={{ marginTop: space.xl }}>
          <Banner tone="info" icon="wifi.slash" title="Offline" message="Changes are saved on this iPhone and will sync when you're back online." />
        </View>
      ) : null}
    </Screen>
  );
}

/** Where you are in the plan: one segment per week, plus the race countdown. */
function PlanProgress({
  week,
  weekCount,
  completed,
  total,
  raceIn,
  startsIn,
  goal,
  raceDate,
  onPress,
}: {
  week: number;
  weekCount: number;
  completed: number;
  total: number;
  raceIn: number | null;
  startsIn: number | null;
  goal: string;
  raceDate: string | null;
  onPress: () => void;
}) {
  const c = useColors();
  const countdown = startsIn !== null ? { n: startsIn, label: 'days to start' } : raceIn !== null && raceIn >= 0 ? { n: raceIn, label: 'days to race' } : null;
  return (
    <Touchable haptic="selection" scaleTo={0.985} onPress={onPress} style={[styles.progress, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.sectionHead}>
        <View style={{ gap: 2 }}>
          <Text variant="overline" tone="subtle">
            {goal}
          </Text>
          <Text variant="heading">{week === 0 ? `${weekCount} weeks` : `Week ${week} of ${weekCount}`}</Text>
        </View>
        {countdown ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="metricSm" style={{ fontSize: 26, lineHeight: 30 }}>
              {countdown.n}
            </Text>
            <Text variant="caption" tone="subtle">
              {countdown.label}
              {raceDate && countdown.label === 'days to race' ? ` · ${shortDate(raceDate)}` : ''}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.segments}>
        {Array.from({ length: weekCount }, (_, i) => {
          const n = i + 1;
          const bg = n < week ? c.textMuted : n === week ? c.fg : c.borderStrong;
          return <View key={n} style={[styles.segment, { backgroundColor: bg }]} />;
        })}
      </View>
      <Text variant="caption" tone="subtle">
        {completed} of {total} sessions done
      </Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  sectionHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  track: { height: 3, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2 },
  progress: { marginTop: space.xxl, padding: space.lg, gap: space.md, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
  segments: { flexDirection: 'row', gap: 3 },
  segment: { flex: 1, height: 6, borderRadius: 3 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
});
