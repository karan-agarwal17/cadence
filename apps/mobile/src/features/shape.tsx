import { keyPace, sessionProfile, type WorkoutStructure, type WorkoutType } from '@cadence/core';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { Workout } from '@/lib/db/repo';
import { fmtSeconds } from './steps';
import { radius, useColors, useIsDark, workoutColors } from '@/ui/theme';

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
    <Animated.View
      entering={FadeIn.duration(400)}
      style={[{ height, flexDirection: 'row', alignItems: 'flex-end', gap: tight ? 1 : gap }, style]}
      accessibilityLabel={`Session shape, ${segments.length} step${segments.length === 1 ? '' : 's'}`}
    >
      {segments.map((s, i) => {
        const color = s.phase === 'recovery' ? c.borderStrong : s.phase === 'warmup' || s.phase === 'cooldown' ? `${accent}66` : accent;
        return (
          <View
            key={i}
            style={{
              flexGrow: s.weight / total,
              flexBasis: 0,
              minWidth: 2,
              height: Math.max(4, Math.round(s.level * height)),
              borderRadius: Math.min(4, height / 8),
              backgroundColor: color,
            }}
          />
        );
      })}
    </Animated.View>
  );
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

/** A card tinted with the workout's colour: a soft glow from the top-left corner. */
export function TintedSurface({ type, children, style }: { type: WorkoutType; children: ReactNode; style?: StyleProp<ViewStyle> }) {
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
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: { borderRadius: radius.xl + 4, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', borderCurve: 'continuous' },
});
