import { useInsets } from '@/ui/insets';
import { addDays, hasUserEdits, toWorkoutKit } from '@cadence/core';
import { haptics } from '@/ui/haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { useChangeBus, useDb, useLiveQuery } from '@/lib/db/provider';
import { getPlan, getProfile, getWorkout, rescheduleWorkout, setWorkoutStatus } from '@/lib/db/repo';
import { activitiesForWorkout, linkActivity, unlinkActivity, unlinkedRunsNear } from '@/lib/db/activities';
import { useUserId } from '@/lib/auth';
import { NearbyRun, RunCard } from '@/features/run-card';
import { formatValue, fullDate, relativeDay } from '@/lib/format';
import { headlinePace, runnaEstimate, SessionShape, TintedSurface } from '@/features/shape';
import { StepTimeline } from '@/features/timeline';
import { Button, Card, Icon, Pill, Section, Touchable, TypeBadge } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

export default function WorkoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const bus = useChangeBus();
  const c = useColors();
  const insets = useInsets();
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const userId = useUserId();

  const { data, loading } = useLiveQuery(
    async (d) => {
      const workout = await getWorkout(d, id);
      const plan = workout ? await getPlan(d, workout.planId) : null;
      const runs = workout ? await activitiesForWorkout(d, workout.id) : [];
      const nearby = workout && runs.length === 0 && workout.status !== 'skipped' ? await unlinkedRunsNear(d, workout.date) : [];
      const profile = await getProfile(d, userId);
      return { workout, plan, runs, nearby, unit: profile.distanceUnit };
    },
    ['workouts', 'plans', 'activities', 'profiles'],
    [id, userId],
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

  const target = moveTo ?? workout.date;
  const moved = workout.date !== workout.originalDate;
  const sourceLines = workout.source.lines ?? [];
  const ics = workout.details?.ics ?? null;
  const watch = toWorkoutKit(workout.structure, workout.title);
  const pace = headlinePace(workout.structure);
  const estimate = runnaEstimate(workout);

  const toggleDone = async () => {
    await setWorkoutStatus(db, bus, workout.id, workout.status === 'completed' ? 'planned' : 'completed');
    if (workout.status !== 'completed') haptics.success();
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + space.md, paddingBottom: insets.bottom + 140, paddingHorizontal: space.lg }}>
        <View style={styles.topBar}>
          <BackButton />
          <TypeBadge type={workout.type} />
        </View>

        <Animated.View entering={FadeIn.duration(350)} style={{ marginTop: space.xl }}>
          <TintedSurface type={workout.type}>
            <View style={{ padding: space.xl, gap: space.lg }}>
              <View style={{ gap: space.xs }}>
                <Text variant="label" tone="muted">
                  {relativeDay(workout.date)} · Week {workout.weekNumber}
                </Text>
                <Text variant="display">{workout.title}</Text>
              </View>
              <SessionShape structure={workout.structure} type={workout.type} height={88} gap={3} />
              <View style={styles.heroStats}>
                <HeroStat value={workout.distanceValue !== null ? formatValue(workout.distanceValue) : '—'} unit={workout.distanceUnit ?? ''} label="distance" />
                {estimate ? <HeroStat value={estimate} label="Runna estimate" /> : null}
                {pace ? <HeroStat value={pace.value} label={pace.label} /> : null}
              </View>
              {workout.status !== 'planned' ? (
                <Animated.View
                  key={workout.status}
                  entering={ZoomIn.springify().damping(14)}
                  style={[styles.statusRow, { backgroundColor: workout.status === 'completed' ? c.successBg : c.surfaceRaised }]}
                >
                  <Icon
                    name={workout.status === 'completed' ? 'checkmark.circle.fill' : 'forward.end'}
                    size={14}
                    color={workout.status === 'completed' ? c.success : c.textMuted}
                  />
                  <Text variant="label" tone={workout.status === 'completed' ? 'success' : 'muted'}>
                    {workout.status === 'completed' ? 'Completed' : 'Skipped'}
                  </Text>
                </Animated.View>
              ) : null}
            </View>
          </TintedSurface>
        </Animated.View>

        {data.runs.length > 0 ? (
          <Section title={data.runs.length > 1 ? 'Your runs' : 'Your run'}>
            <View style={{ gap: space.md }}>
              {data.runs.map((a) => (
                <RunCard key={a.id} activity={a} structure={workout.structure} type={workout.type} unit={data.unit} onUnlink={() => unlinkActivity(db, bus, a)} />
              ))}
            </View>
          </Section>
        ) : data.nearby.length > 0 ? (
          <Section title="Did you do this one?">
            <View style={{ gap: space.sm }}>
              {data.nearby.map((a) => (
                <NearbyRun
                  key={a.id}
                  activity={a}
                  unit={data.unit}
                  onLink={async () => {
                    await linkActivity(db, bus, a.id, workout.id);
                    haptics.success();
                  }}
                />
              ))}
            </View>
          </Section>
        ) : null}

        <Section
          title="Session"
          action={
            <Pill
              label={workout.structureOrigin === 'runna-ics' ? 'From Runna calendar' : workout.structureOrigin === 'user' ? 'Entered by you' : 'From PDF'}
              tone={workout.structureOrigin === 'runna-ics' ? 'success' : 'default'}
            />
          }
        >
          <StepTimeline structure={workout.structure} type={workout.type} />
          {workout.structure.kind === 'goal' ? (
            <Text variant="caption" tone="subtle" style={{ marginTop: space.sm, lineHeight: 17 }}>
              {"The plan overview only gives this session's type and total distance. Import Runna's calendar with this plan to get its steps and paces. None are made up."}
            </Text>
          ) : null}
          {hasUserEdits(workout.structure) ? (
            <Text variant="caption" tone="info" style={{ marginTop: space.sm }}>
              Steps marked EDITED were changed by you; the rest are exactly as Runna wrote them.
            </Text>
          ) : null}
          {ics && (ics.instructions.length > 0 || ics.unparsed.length > 0) ? (
            <View style={{ marginTop: space.md, gap: space.xs }}>
              {ics.instructions.map((t, i) => (
                <Text key={`i${i}`} variant="body" tone="muted">
                  {t}
                </Text>
              ))}
              {ics.unparsed.map((t, i) => (
                <Text key={`u${i}`} variant="caption" tone="warning">
                  Also in Runna’s description: “{t}”
                </Text>
              ))}
            </View>
          ) : null}
          {watch.omitted.length > 0 ? (
            <Text variant="caption" tone="subtle" style={{ marginTop: space.sm }}>
              Apple Watch: {watch.omitted.length} pace limit{watch.omitted.length === 1 ? '' : 's'} can’t be sent as a Watch alert and will show as text only.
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

        {ics ? (
          <Section
            title="Runna calendar text"
            action={
              <Touchable haptic="selection" onPress={() => setShowRaw(!showRaw)}>
                <Text variant="label" tone="muted">
                  {showRaw ? 'Hide' : 'Show'}
                </Text>
              </Touchable>
            }
          >
            {showRaw ? (
              <View style={[styles.source, { borderColor: c.border, backgroundColor: c.surface }]}>
                <Text variant="code" tone="muted" selectable style={{ flex: 1 }}>
                  {ics.rawSummary}
                  {'\n\n'}
                  {ics.rawDescription}
                </Text>
              </View>
            ) : (
              <Text variant="caption" tone="subtle">
                {ics.uid ? `Runna ID ${ics.uid}` : 'Stored exactly as received.'}
                {workout.details?.match ? ` · matched: ${workout.details.match.reasons.join(', ')}` : ''}
              </Text>
            )}
          </Section>
        ) : null}

        {sourceLines.length > 0 ? (
          <Section title="From your PDF">
            <View style={[styles.source, { borderColor: c.border, backgroundColor: c.surface }]}>
              <View style={[styles.sourceBar, { backgroundColor: workout.source.color ?? c.borderStrong }]} />
              <View style={{ flex: 1, gap: 2 }}>
                {sourceLines.map((line, i) => (
                  <Text key={i} variant="code" tone={i === 0 ? 'default' : 'muted'}>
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
        {workout.status === 'planned' ? (
          <>
            <Touchable
              onPress={() => setWorkoutStatus(db, bus, workout.id, 'skipped')}
              style={[styles.iconBtn, { borderColor: c.borderStrong, backgroundColor: c.surfaceRaised }]}
              accessibilityLabel="Skip session"
            >
              <Icon name="forward.end" size={16} color={c.text} />
            </Touchable>
            <Button title="Done" icon="checkmark" variant="secondary" style={{ flex: 1 }} onPress={toggleDone} />
            <Button
              title="Start run"
              icon="play.fill"
              style={{ flex: 1.6, backgroundColor: workoutColors[workout.type] }}
              onPress={() => router.push({ pathname: '/run/[id]', params: { id: workout.id } })}
            />
          </>
        ) : workout.status === 'skipped' ? (
          <Button title="Unskip" variant="secondary" style={{ flex: 1 }} onPress={() => setWorkoutStatus(db, bus, workout.id, 'planned')} />
        ) : (
          <Button title="Mark not done" variant="secondary" style={{ flex: 1 }} onPress={toggleDone} />
        )}
      </View>
    </View>
  );
}

function HeroStat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
        <Text variant="metricSm" style={{ fontSize: 26, lineHeight: 30 }}>
          {value}
        </Text>
        {unit ? (
          <Text variant="bodyMedium" tone="muted">
            {unit}
          </Text>
        ) : null}
      </View>
      <Text variant="caption" tone="subtle">
        {label}
      </Text>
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
  heroStats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xl },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, marginTop: space.sm },
  moveRow: { flexDirection: 'row', alignItems: 'center', padding: space.md, gap: space.md },
  stepper: { width: 34, height: 34, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  moveActions: { flexDirection: 'row', gap: space.sm, padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  source: { flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
  sourceBar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  iconBtn: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
