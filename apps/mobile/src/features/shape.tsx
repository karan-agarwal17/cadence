import { keyPace, sessionProfile, type WorkoutStructure, type WorkoutType } from '@cadence/core';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useEffect } from 'react';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import type { Workout } from '@/lib/db/repo';
import { fmtSeconds } from './steps';
import { Glyph } from '@/ui/icon';
import { radius, useColors, useIsDark, workoutColors, workoutIcons } from '@/ui/theme';

/**
 * The session's shape: one bar per step, width ~ time, height ~ effort.
 * Work is drawn in the workout's colour, warm-up/cool-down softer, recoveries low and grey.
 */
export function SessionShape({
  structure,
  type,
  height = 48,
  gap = 2,
  style,
}: {
  structure: WorkoutStructure;
  type: WorkoutType;
  height?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const segments = sessionProfile(structure, type);
  const total = segments.reduce((s, x) => s + x.weight, 0);
  const accent = workoutColors[type];
  const tight = segments.length > 24;
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(1, { duration: 750, easing: Easing.out(Easing.cubic) }));
  }, [progress]);
  if (segments.length === 1) {
    // One continuous effort (an easy run, a race): a slim line reads better than a slab.
    const color = accent;
    return (
      <Animated.View entering={FadeIn.duration(400)} style={[{ height: Math.min(6, height), justifyContent: 'center' }, style]} accessibilityLabel="Session shape, one continuous run">
        <View style={{ height: Math.min(6, height), borderRadius: 3, backgroundColor: color, opacity: 0.5 + segments[0]!.level * 0.5 }} />
      </Animated.View>
    );
  }
  return (
    <View
      style={[{ height, flexDirection: 'row', alignItems: 'flex-end', gap: tight ? 1 : gap }, style]}
      accessibilityLabel={`Session shape, ${segments.length} step${segments.length === 1 ? '' : 's'}`}
    >
      {segments.map((seg, i) => {
        const color = seg.phase === 'recovery' ? c.borderStrong : seg.phase === 'warmup' || seg.phase === 'cooldown' ? `${accent}66` : accent;
        return (
          <GrowBar
            key={i}
            index={i}
            count={segments.length}
            progress={progress}
            flex={seg.weight / total}
            height={Math.max(4, Math.round(seg.level * height))}
            radius={Math.min(4, height / 8)}
            color={color}
          />
        );
      })}
    </View>
  );
}

/** One bar that rises from the baseline, staggered left to right. */
function GrowBar({
  index,
  count,
  progress,
  flex,
  height,
  radius: r,
  color,
}: {
  index: number;
  count: number;
  progress: SharedValue<number>;
  flex: number;
  height: number;
  radius: number;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    const stagger = 0.55;
    const start = (index / Math.max(1, count)) * stagger;
    const t = Math.min(1, Math.max(0, (progress.value - start) / (1 - stagger)));
    return { height: Math.max(2, height * t), opacity: 0.25 + 0.75 * t };
  });
  return <Animated.View style={[{ flexGrow: flex, flexBasis: 0, minWidth: 2, borderRadius: r, backgroundColor: color }, style]} />;
}

/** The headline pace: a work target ("6:55/mi"), or an easy limit ("8:40+/mi"). Null if Runna gave none. */
export function headlinePace(structure: WorkoutStructure): { value: string; label: string } | null {
  const k = keyPace(structure);
  if (!k) return null;
  const a = k.alert;
  if (k.kind === 'target') {
    const v = a.target ?? Math.round(((a.fastest ?? 0) + (a.slowest ?? 0)) / 2);
    return { value: `${fmtSeconds(v)}/${a.unit}`, label: 'target pace' };
  }
  const v = a.fastest ?? a.slowest!;
  return { value: `${fmtSeconds(v)}+/${a.unit}`, label: 'easy, no faster' };
}

/** Runna's own time estimate for the session, if the calendar gave one. Never computed by us. */
export function runnaEstimate(w: Pick<Workout, 'details'>): string | null {
  const ics = w.details?.ics;
  if (!ics) return null;
  if (ics.estimatedDurationSeconds) {
    const m = Math.round(ics.estimatedDurationSeconds / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
  }
  const r = ics.header?.durationRange;
  if (r) {
    const fmt = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h${Math.round((sec % 3600) / 60)}` : `${Math.round(sec / 60)}`);
    return r.minSeconds === r.maxSeconds ? `${fmt(r.minSeconds)} min` : `${fmt(r.minSeconds)}–${fmt(r.maxSeconds)} min`;
  }
  return null;
}

/** A card tinted with the workout's colour: a soft glow from the top-left corner and an oversized, faint type icon. */
export function TintedSurface({ type, children, style, watermark = true }: { type: WorkoutType; children: ReactNode; style?: StyleProp<ViewStyle>; watermark?: boolean }) {
  const c = useColors();
  const dark = useIsDark();
  const accent = workoutColors[type];
  return (
    <View style={[styles.surface, { backgroundColor: c.surface, borderColor: c.border }, style]}>
      <LinearGradient
        colors={[`${accent}${dark ? '38' : '26'}`, `${accent}0d`, 'transparent']}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {watermark ? (
        <View pointerEvents="none" style={styles.watermark}>
          <Glyph name={workoutIcons[type]} size={170} color={accent} weight="bold" />
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  watermark: { position: 'absolute', right: -34, top: -26, opacity: 0.09, transform: [{ rotate: '-8deg' }] },
  surface: { borderRadius: radius.xl + 4, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', borderCurve: 'continuous' },
});
