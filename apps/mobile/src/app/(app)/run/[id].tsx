import { sessionProfile, stepProgress, type TimelineStep } from '@cadence/core';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ZoomIn, ZoomOut, useAnimatedStyle, useSharedValue, withTiming, Easing } from 'react-native-reanimated';
import { RunRecorder, type Cue, type RunSummary } from '@/features/run/recorder';
import { fmtSeconds, goalText, paceText } from '@/features/steps';
import { SessionShape } from '@/features/shape';
import { RouteLine } from '@/features/run-card';
import { useUserId } from '@/lib/auth';
import { saveRecordedRun } from '@/lib/db/activities';
import { useChangeBus, useDb, useLiveQuery } from '@/lib/db/provider';
import { getProfile, getWorkout, type Workout } from '@/lib/db/repo';
import { keepAwake } from '@/lib/platform/keep-awake';
import { requestLocation, watchLocation } from '@/lib/platform/location';
import { primeSpeech, speak, stopSpeaking } from '@/lib/platform/speech';
import { haptics } from '@/ui/haptics';
import { useInsets } from '@/ui/insets';
import { Button, Icon, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

export default function RunRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useUserId();
  const c = useColors();
  const { data } = useLiveQuery(
    async (d) => ({ workout: await getWorkout(d, id), profile: await getProfile(d, userId) }),
    [],
    [id, userId],
  );
  if (!data) return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  if (!data.workout) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <Text tone="muted">This session no longer exists.</Text>
        <Button title="Close" variant="secondary" onPress={() => router.back()} style={{ marginTop: space.lg }} />
      </View>
    );
  }
  return <RunSession workout={data.workout} unit={data.profile.distanceUnit} voiceDefault={data.profile.voiceCues} />;
}

// ---------------------------------------------------------------------------

type Gps = 'off' | 'searching' | 'weak' | 'good';

interface Snap {
  status: RunRecorder['status'];
  index: number;
  total: number;
  step: TimelineStep | null;
  next: TimelineStep | null;
  remaining: { meters?: number; seconds?: number } | null;
  progress: number | null;
  stepElapsed: number;
  elapsed: number;
  distance: number;
  pace: number;
  avgPace: number;
  paceState: ReturnType<RunRecorder['paceState']>;
  gps: Gps;
}

function snapshot(r: RunRecorder, gpsDenied: boolean): Snap {
  const f = r.lastFix;
  const age = f ? Date.now() - f.t : Infinity;
  const gps: Gps = gpsDenied ? 'off' : !f || age > 15_000 ? 'searching' : (f.accuracy ?? 99) > 25 ? 'weak' : 'good';
  return {
    status: r.status,
    index: r.session.current,
    total: r.session.timeline.length,
    step: r.current,
    next: r.next,
    remaining: r.remaining(),
    progress: stepProgress(r.session),
    stepElapsed: r.stepElapsed(),
    elapsed: r.elapsedSeconds(),
    distance: r.distanceMeters(),
    pace: r.currentPace(),
    avgPace: r.averagePace(),
    paceState: r.paceState(),
    gps,
  };
}

const UNIT_M = { km: 1000, mi: 1609.344 } as const;

function RunSession({ workout, unit, voiceDefault }: { workout: Workout; unit: 'km' | 'mi'; voiceDefault: boolean }) {
  const c = useColors();
  const insets = useInsets();
  const db = useDb();
  const bus = useChangeBus();
  const userId = useUserId();
  const accent = workoutColors[workout.type];
  const [rec] = useState(() => new RunRecorder(workout.structure, unit));
  const [gpsDenied, setGpsDenied] = useState(false);
  const [snap, setSnap] = useState<Snap>(() => snapshot(rec, false));
  const [phase, setPhase] = useState<'ready' | 'countdown' | 'live' | 'summary'>('ready');
  const [count, setCount] = useState(3);
  const [voice, setVoice] = useState(voiceDefault);
  const [menu, setMenu] = useState(false);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastCue, setLastCue] = useState<string | null>(null);

  const say = (cues: Cue[]) => {
    if (cues.length === 0) return;
    const text = cues.map((x) => x.text).join(' ');
    setLastCue(cues[cues.length - 1]!.text);
    if (voice) speak(text);
    if (cues.some((x) => x.kind === 'step' || x.kind === 'done')) haptics.success();
    else haptics.light();
    if (cues.some((x) => x.kind === 'done')) {
      setSummary(rec.summary());
      setPhase('summary');
    }
  };

  // GPS from the moment the screen opens, so it has a fix by the time you start.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const ok = await requestLocation();
      if (cancelled) return;
      if (!ok) {
        setGpsDenied(true);
        return;
      }
      stop = await watchLocation(
        (f) => rec.fix(f),
        () => undefined,
      );
      if (cancelled) stop();
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [rec]);

  useEffect(() => {
    let release: (() => void) | undefined;
    void keepAwake().then((r) => (release = r));
    return () => {
      release?.();
      stopSpeaking();
    };
  }, []);

  // Clock: 4 ticks a second while the screen is open.
  useEffect(() => {
    const t = setInterval(() => {
      const cues = rec.tick();
      setSnap(snapshot(rec, gpsDenied));
      say(cues);
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec, gpsDenied, voice]);

  // 3-2-1, then go. Timers are cleared if the screen closes mid-countdown.
  const countdown = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => countdown.current.forEach(clearTimeout), []);

  const begin = () => {
    primeSpeech();
    setCount(3);
    setPhase('countdown');
    haptics.light();
    countdown.current = [
      setTimeout(() => (setCount(2), haptics.light()), 900),
      setTimeout(() => (setCount(1), haptics.light()), 1800),
      setTimeout(() => setCount(0), 2700),
      setTimeout(() => {
        say(rec.start());
        setPhase('live');
      }, 3100),
    ];
  };

  const togglePause = () => {
    if (rec.status === 'running') {
      rec.pause();
      if (voice) speak('Paused.');
    } else if (rec.status === 'paused') {
      rec.resume();
      if (voice) speak('Resumed.');
    }
    haptics.select();
    setSnap(snapshot(rec, gpsDenied));
  };

  const finish = () => {
    setMenu(false);
    say(rec.finish());
    setSummary(rec.summary());
    setPhase('summary');
  };

  const save = async () => {
    if (!summary) return;
    setSaving(true);
    await saveRecordedRun(db, bus, userId, { workoutId: workout.id, ...summary });
    haptics.success();
    router.replace({ pathname: '/workout/[id]', params: { id: workout.id } });
  };

  const close = () => {
    if (phase === 'ready') return router.back();
    if (phase === 'live') {
      if (rec.status === 'running') togglePause();
      setMenu(true);
    }
  };

  if (phase === 'summary' && summary) {
    return <Summary workout={workout} summary={summary} unit={unit} saving={saving} onSave={save} onDiscard={() => router.back()} />;
  }

  const step = snap.step;
  const timelineAlert = step?.step.alert;
  const target = paceText(timelineAlert);
  const paceColor = snap.paceState === 'fast' || snap.paceState === 'slow' ? c.warning : snap.paceState === 'on' ? c.success : c.text;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <LinearGradient colors={[`${accent}40`, `${accent}10`, 'transparent']} locations={[0, 0.35, 0.7]} style={StyleSheet.absoluteFill} pointerEvents="none" />

      <View style={[styles.top, { paddingTop: insets.top + space.xs }]}>
        <Touchable onPress={close} style={[styles.round, { backgroundColor: c.surfaceRaised, borderColor: c.border }]} accessibilityLabel={phase === 'ready' ? 'Close' : 'End run'}>
          <Icon name="xmark" size={14} color={c.text} weight="semibold" />
        </Touchable>
        <GpsBadge gps={snap.gps} />
        <Touchable
          onPress={() => {
            setVoice(!voice);
            if (voice) stopSpeaking();
          }}
          style={[styles.round, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}
          accessibilityLabel={voice ? 'Mute voice' : 'Turn voice on'}
        >
          <Icon name={voice ? 'speaker.wave.2.fill' : 'speaker.slash.fill'} size={14} color={c.text} />
        </Touchable>
      </View>

      {phase === 'ready' || phase === 'countdown' ? (
        <View style={[styles.body, { paddingBottom: insets.bottom + space.xl }]}>
          <View style={{ flex: 1, justifyContent: 'center', gap: space.lg }}>
            <Animated.View entering={FadeInDown.duration(400)} style={{ gap: space.xs }}>
              <Text variant="overline" color={accent}>
                {snap.total} step{snap.total === 1 ? '' : 's'}
              </Text>
              <Text variant="display" style={{ fontSize: 40, lineHeight: 44 }}>
                {workout.title}
              </Text>
            </Animated.View>
            <SessionShape structure={workout.structure} type={workout.type} height={72} gap={3} />
            {step ? (
              <Text tone="muted">
                First: {step.label} · {goalText(step.step.goal)}
                {target ? ` · ${target}` : ''}
              </Text>
            ) : null}
            {gpsDenied ? (
              <View style={[styles.note, { backgroundColor: c.warningBg }]}>
                <Icon name="location.fill" size={14} color={c.warning} />
                <Text variant="caption" tone="warning" style={{ flex: 1 }}>
                  Location is off, so distance isn’t measured. Timed steps run on the clock; tap Next to end distance steps (treadmill mode).
                </Text>
              </View>
            ) : null}
          </View>
          <Button title={phase === 'countdown' ? 'Starting…' : 'Start'} icon="play.fill" onPress={begin} disabled={phase === 'countdown'} style={{ height: 60, backgroundColor: accent }} />
          {phase === 'countdown' ? (
            <Animated.View entering={FadeIn} exiting={FadeOut} style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: `${c.bg}e6` }]}>
              <Animated.View key={count} entering={ZoomIn.springify().damping(12)} exiting={ZoomOut.duration(150)}>
                <Text style={{ fontSize: 160, lineHeight: 170, color: accent, fontVariant: ['tabular-nums'] }} variant="metric">
                  {count || 'Go'}
                </Text>
              </Animated.View>
            </Animated.View>
          ) : null}
        </View>
      ) : (
        <View style={[styles.body, { paddingBottom: insets.bottom + space.lg }]}>
          <ProgressStrip workout={workout} index={snap.index} progress={snap.progress} />
          <Text variant="caption" tone={snap.status === 'paused' ? 'warning' : 'subtle'} style={{ marginTop: space.xs }}>
            {snap.status === 'paused' ? 'Paused · ' : ''}Step {Math.min(snap.index + 1, snap.total)} of {snap.total}
          </Text>

          <View style={styles.hero}>
            <Animated.View key={snap.index} entering={FadeInDown.duration(350)} style={{ alignItems: 'center', gap: space.xs }}>
              <Text variant="overline" color={step?.phase === 'recovery' ? c.textMuted : accent}>
                {stepKicker(step)}
              </Text>
              <Text variant="title" align="center">
                {stepName(step)} · {step ? goalText(step.step.goal) : ''}
              </Text>
            </Animated.View>
            <BigRemaining step={step} remaining={snap.remaining} stepElapsed={snap.stepElapsed} />
            {target ? (
              <View style={[styles.paceRow, { borderColor: c.border, backgroundColor: c.surface }]}>
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text variant="metricSm" color={paceColor} style={{ fontSize: 28, lineHeight: 32 }}>
                    {paceLabel(snap.pace, timelineAlert?.type === 'pace' ? timelineAlert.unit : unit)}
                  </Text>
                  <Text variant="caption" tone="subtle">
                    {snap.paceState === 'fast' ? 'too fast' : snap.paceState === 'slow' ? 'too slow' : snap.paceState === 'on' ? 'on pace' : 'current pace'}
                  </Text>
                </View>
                <View style={[styles.vr, { backgroundColor: c.border }]} />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text variant="bodyMedium" align="center" numberOfLines={2}>
                    {target}
                  </Text>
                  <Text variant="caption" tone="subtle">
                    Runna target
                  </Text>
                </View>
              </View>
            ) : step?.step.effort ? (
              <Text tone="muted" align="center">
                {step.step.effort}
              </Text>
            ) : null}
          </View>

          <View style={[styles.stats, { borderColor: c.border }]}>
            <Stat value={fmtClock(snap.elapsed)} label="time" />
            <Stat value={snap.gps === 'off' ? '—' : (snap.distance / UNIT_M[unit]).toFixed(2)} label={unit} />
            <Stat value={paceLabel(snap.avgPace, unit, false)} label={`avg /${unit}`} />
          </View>

          {snap.next ? (
            <View style={[styles.next, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text variant="caption" tone="subtle">
                Next
              </Text>
              <Text variant="bodyMedium" style={{ flex: 1 }} numberOfLines={1}>
                {stepName(snap.next)} · {goalText(snap.next.step.goal)}
              </Text>
              {snap.next.step.alert ? (
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {paceText(snap.next.step.alert)?.split(' · ')[0]}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.controls}>
            <Touchable onPress={() => say(rec.advance())} style={[styles.side, { backgroundColor: c.surfaceRaised, borderColor: c.border }]} accessibilityLabel="Next step">
              <Icon name="forward.end" size={20} color={c.text} />
              <Text variant="caption" tone="muted">
                {step?.step.goal.type === 'open' ? 'Lap' : 'Next'}
              </Text>
            </Touchable>
            <Touchable
              onPress={togglePause}
              scaleTo={0.92}
              style={[styles.main, { backgroundColor: snap.status === 'paused' ? accent : c.fg }]}
              accessibilityLabel={snap.status === 'paused' ? 'Resume' : 'Pause'}
            >
              <Icon name={snap.status === 'paused' ? 'play.fill' : 'pause.fill'} size={30} color={snap.status === 'paused' ? '#000' : c.onFg} weight="bold" />
            </Touchable>
            {snap.status === 'paused' ? (
              <HoldToEnd onDone={finish} />
            ) : (
              <View style={[styles.side, { opacity: 0 }]} />
            )}
          </View>
          {lastCue && voice ? (
            <Text variant="caption" tone="subtle" align="center" numberOfLines={1} style={{ marginTop: space.sm }}>
              “{lastCue}”
            </Text>
          ) : null}
        </View>
      )}

      {menu ? (
        <Animated.View entering={FadeIn.duration(150)} style={[StyleSheet.absoluteFill, styles.sheetWrap]}>
          <Animated.View entering={FadeInDown.springify().damping(18)} style={[styles.sheet, { backgroundColor: c.surfaceRaised, borderColor: c.border, paddingBottom: insets.bottom + space.lg }]}>
            <Text variant="heading">Paused</Text>
            <Text tone="muted">
              {fmtClock(snap.elapsed)}
              {snap.gps !== 'off' ? ` · ${(snap.distance / UNIT_M[unit]).toFixed(2)} ${unit}` : ''}
            </Text>
            <Button title="Resume" icon="play.fill" onPress={() => { setMenu(false); togglePause(); }} />
            <Button title="Finish and save" variant="secondary" onPress={finish} />
            <Button title="Discard run" variant="danger" onPress={() => router.back()} />
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------

function stepKicker(t: TimelineStep | null): string {
  if (!t) return '';
  if (t.phase === 'warmup') return 'Warm up';
  if (t.phase === 'cooldown') return 'Cool down';
  if (t.phase === 'recovery') return t.iteration && t.iterations && t.iterations > 1 ? `Recovery · ${t.iteration} of ${t.iterations}` : 'Recovery';
  if (t.iteration && t.iterations && t.iterations > 1) return `Rep ${t.iteration} of ${t.iterations}`;
  return 'Run';
}

function stepName(t: TimelineStep | null): string {
  if (!t) return '';
  if (t.phase === 'recovery') return { walk: 'Walk', jog: 'Jog', stand: 'Rest', unspecified: 'Recover' }[t.step.recovery ?? 'unspecified'];
  if (t.phase === 'warmup') return 'Warm up';
  if (t.phase === 'cooldown') return 'Cool down';
  return t.step.displayName ?? 'Run';
}

function fmtClock(s: number): string {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function paceLabel(p: number, unit: 'km' | 'mi', withUnit = true): string {
  if (!Number.isFinite(p) || p > 3600) return '–:––';
  return `${fmtSeconds(p)}${withUnit ? `/${unit}` : ''}`;
}

function BigRemaining({ step, remaining, stepElapsed }: { step: TimelineStep | null; remaining: Snap['remaining']; stepElapsed: number }) {
  if (!step) return null;
  const goal = step.step.goal;
  let value: string;
  let caption: string;
  if (goal.type === 'time' && remaining?.seconds !== undefined) {
    value = fmtClock(Math.ceil(remaining.seconds));
    caption = 'left';
  } else if (goal.type === 'distance' && remaining?.meters !== undefined) {
    if (goal.unit === 'm') {
      value = String(Math.ceil(remaining.meters));
      caption = 'meters left';
    } else {
      value = (remaining.meters / UNIT_M[goal.unit]).toFixed(2);
      caption = `${goal.unit} left`;
    }
  } else {
    value = fmtClock(stepElapsed);
    caption = 'tap Lap when done';
  }
  return (
    <View style={{ alignItems: 'center' }}>
      <Text variant="metric" style={{ fontSize: 96, lineHeight: 104, letterSpacing: -4 }} adjustsFontSizeToFit numberOfLines={1}>
        {value}
      </Text>
      <Text variant="label" tone="muted">
        {caption}
      </Text>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <Text variant="metricSm" style={{ fontSize: 22, lineHeight: 26 }}>
        {value}
      </Text>
      <Text variant="caption" tone="subtle">
        {label}
      </Text>
    </View>
  );
}

function GpsBadge({ gps }: { gps: Gps }) {
  const c = useColors();
  const color = gps === 'good' ? c.success : gps === 'weak' ? c.warning : c.textSubtle;
  const label = gps === 'good' ? 'GPS' : gps === 'weak' ? 'Weak GPS' : gps === 'off' ? 'No GPS' : 'Finding GPS…';
  return (
    <View style={[styles.gps, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
      <Text variant="caption" tone="muted">
        {label}
      </Text>
    </View>
  );
}

/** The whole session as a strip: done steps solid, the current one filling, the rest faint. */
function ProgressStrip({ workout, index, progress }: { workout: Workout; index: number; progress: number | null }) {
  const c = useColors();
  const accent = workoutColors[workout.type];
  const segs = sessionProfile(workout.structure, workout.type);
  const total = segs.reduce((s, x) => s + x.weight, 0);
  return (
    <View style={{ flexDirection: 'row', gap: 2, height: 8, marginTop: space.md }}>
      {segs.map((s, i) => {
        const base = s.phase === 'recovery' ? c.borderStrong : accent;
        return (
          <View key={i} style={{ flexGrow: s.weight / total, flexBasis: 0, minWidth: 3, borderRadius: 3, overflow: 'hidden', backgroundColor: i < index ? base : `${c.text}14` }}>
            {i === index ? <View style={{ width: `${Math.round((progress ?? 0.5) * 100)}%`, height: '100%', backgroundColor: base }} /> : null}
          </View>
        );
      })}
    </View>
  );
}

/** Press and hold to end, so a pocket tap can't stop a run. */
function HoldToEnd({ onDone }: { onDone: () => void }) {
  const c = useColors();
  const fill = useSharedValue(0);
  const [timer, setTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const style = useAnimatedStyle(() => ({ height: `${fill.get() * 100}%` }));
  return (
    <Touchable
      haptic="none"
      onPressIn={() => {
        haptics.light();
        fill.set(withTiming(1, { duration: 900, easing: Easing.linear }));
        setTimer(setTimeout(onDone, 900));
      }}
      onPressOut={() => {
        if (timer) clearTimeout(timer);
        setTimer(null);
        fill.set(withTiming(0, { duration: 150 }));
      }}
      style={[styles.side, { backgroundColor: c.dangerBg, borderColor: c.border, overflow: 'hidden' }]}
      accessibilityLabel="Hold to end run"
    >
      <Animated.View style={[styles.holdFill, { backgroundColor: `${c.danger}40` }, style]} />
      <Icon name="stop.fill" size={18} color={c.danger} />
      <Text variant="caption" tone="danger">
        Hold
      </Text>
    </Touchable>
  );
}

function Summary({
  workout,
  summary,
  unit,
  saving,
  onSave,
  onDiscard,
}: {
  workout: Workout;
  summary: RunSummary;
  unit: 'km' | 'mi';
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const c = useColors();
  const insets = useInsets();
  const accent = workoutColors[workout.type];
  const splits = summary.splits.filter((s) => s.unit === unit);
  const avg = summary.distanceM > 10 ? (summary.movingSeconds / summary.distanceM) * UNIT_M[unit] : Infinity;
  const skipped = summary.stepResults.filter((s) => s.skipped).length;
  const total = summary.stepResults.length;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.xl, paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.lg }}>
      <LinearGradient colors={[`${accent}40`, 'transparent']} locations={[0, 0.5]} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: space.xl, paddingBottom: space.xl }} showsVerticalScrollIndicator={false}>
        <Animated.View entering={ZoomIn.springify().damping(12)} style={[styles.doneBadge, { backgroundColor: accent }]}>
          <Icon name="checkmark" size={30} color="#000" weight="bold" />
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(120).duration(400)} style={{ gap: space.xs }}>
          <Text variant="display">{workout.title}</Text>
          <Text tone="muted">
            {skipped === 0 ? `All ${total} step${total === 1 ? '' : 's'} done` : `Ended early · ${total - skipped} of ${total} steps`}
          </Text>
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(220).duration(400)} style={[styles.stats, { borderColor: c.border }]}>
          <Stat value={(summary.distanceM / UNIT_M[unit]).toFixed(2)} label={unit} />
          <Stat value={fmtClock(summary.movingSeconds)} label="time" />
          <Stat value={paceLabel(avg, unit, false)} label={`avg /${unit}`} />
        </Animated.View>
        {summary.routePolyline ? (
          <Animated.View entering={FadeInDown.delay(300).duration(400)} style={[styles.routeBox, { borderColor: c.border, backgroundColor: c.surface }]}>
            <RouteLine polyline={summary.routePolyline} color={accent} height={180} />
          </Animated.View>
        ) : null}
        {splits.length ? (
          <Animated.View entering={FadeInDown.delay(360).duration(400)} style={{ gap: space.sm }}>
            <Text variant="overline" tone="subtle">
              Splits
            </Text>
            {splits.map((s) => (
              <View key={s.index} style={styles.splitRow}>
                <Text variant="mono" tone="muted" style={{ width: 28 }}>
                  {s.index}
                </Text>
                <Text variant="mono">{fmtSeconds((s.movingSeconds * UNIT_M[unit]) / Math.max(1, s.distanceM))}</Text>
              </View>
            ))}
          </Animated.View>
        ) : null}
      </ScrollView>
      <View style={{ gap: space.sm }}>
        <Button title="Save run" onPress={onSave} loading={saving} style={{ height: 56 }} />
        <Button title="Discard" variant="ghost" onPress={onDiscard} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  gps: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 28, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  body: { flex: 1, paddingHorizontal: space.lg, gap: space.md },
  note: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: space.lg },
  paceRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, paddingVertical: space.md, borderCurve: 'continuous' },
  vr: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
  stats: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: space.md },
  next: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, marginTop: space.sm },
  side: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  main: { width: 92, height: 92, borderRadius: 46, alignItems: 'center', justifyContent: 'center' },
  holdFill: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  sheetWrap: { backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: space.xl, gap: space.md, borderWidth: StyleSheet.hairlineWidth },
  doneBadge: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  splitRow: { flexDirection: 'row', alignItems: 'center' },
  routeBox: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
});
