import { buildTimeline, decodePolyline, splitPace, thinPoints, type WorkoutStructure, type WorkoutType } from '@cadence/core';
import * as Linking from 'expo-linking';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import type { Activity } from '@/lib/db/activities';
import { STRAVA_ORANGE, stravaActivityUrl } from '@/lib/strava';
import { Icon, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';
import { fmtSeconds, goalText, paceText } from './steps';

const UNIT_M = { km: 1000, mi: 1609.344 } as const;

function clock(s: number): string {
  const t = Math.round(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** The route drawn as a single line: no map tiles, just its shape. */
export function RouteLine({ polyline, color, height = 150 }: { polyline: string; color: string; height?: number }) {
  const c = useColors();
  const pts = thinPoints(decodePolyline(polyline), 400);
  if (pts.length < 2) return null;
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p.lon * k);
  const ys = pts.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const W = 320;
  const H = height;
  const pad = 14;
  const scale = Math.min((W - pad * 2) / Math.max(maxX - minX, 1e-9), (H - pad * 2) / Math.max(maxY - minY, 1e-9));
  const ox = (W - (maxX - minX) * scale) / 2;
  const oy = (H - (maxY - minY) * scale) / 2;
  const P = pts.map((_, i) => [ox + (xs[i]! - minX) * scale, oy + (ys[i]! - minY) * scale] as const);
  const d = P.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [sx, sy] = P[0]!;
  const [ex, ey] = P[P.length - 1]!;
  return (
    <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityLabel="Route">
      <Path d={d} stroke={color} strokeOpacity={0.18} strokeWidth={9} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Path d={d} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={sx} cy={sy} r={5} fill={c.bg} stroke={color} strokeWidth={2.5} />
      <Circle cx={ex} cy={ey} r={5} fill={color} />
    </Svg>
  );
}

/**
 * Per-step actuals: from the run's own step results (recorded in Cadence), or
 * from watch laps when there is exactly one lap per step. Otherwise none —
 * we don't guess which part of a run was which rep.
 */
function stepActuals(a: Activity, structure: WorkoutStructure): { label: string; goal: string; target: string | null; meters: number; seconds: number; skipped: boolean }[] | null {
  const timeline = buildTimeline(structure);
  if (timeline.length < 2) return null;
  if (a.stepResults.length === timeline.length) {
    return a.stepResults.map((r, i) => ({
      label: timeline[i]!.label,
      goal: goalText(timeline[i]!.step.goal),
      target: paceText(timeline[i]!.step.alert)?.split(' · ')[0] ?? null,
      meters: r.endMeters - r.startMeters,
      seconds: r.endSeconds - r.startSeconds,
      skipped: r.skipped,
    }));
  }
  if (a.laps.length === timeline.length) {
    return a.laps.map((l, i) => ({
      label: timeline[i]!.label,
      goal: goalText(timeline[i]!.step.goal),
      target: paceText(timeline[i]!.step.alert)?.split(' · ')[0] ?? null,
      meters: l.distanceM,
      seconds: l.movingSeconds,
      skipped: false,
    }));
  }
  return null;
}

export function RunCard({
  activity: a,
  structure,
  type,
  unit,
  onUnlink,
}: {
  activity: Activity;
  structure: WorkoutStructure;
  type: WorkoutType;
  unit: 'km' | 'mi';
  onUnlink?: () => void;
}) {
  const c = useColors();
  const accent = workoutColors[type];
  const avg = a.distanceM > 10 ? (a.movingSeconds / a.distanceM) * UNIT_M[unit] : null;
  const splits = a.splits.filter((s) => s.unit === unit && s.distanceM >= UNIT_M[unit] * 0.1);
  const paces = splits.map(splitPace);
  const fastest = Math.min(...paces);
  const slowest = Math.max(...paces);
  const steps = stepActuals(a, structure);
  const strava = a.source === 'strava';

  return (
    <Animated.View entering={FadeInDown.duration(380)} style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyMedium" numberOfLines={1}>
            {a.name ?? (a.source === 'app' ? 'Guided run' : 'Run')}
          </Text>
          <Text variant="caption" tone="subtle">
            {timeOfDay(a.startedAt)} · {strava ? 'from Strava' : 'recorded in Cadence'}
          </Text>
        </View>
        {strava ? (
          <View style={[styles.brand, { backgroundColor: `${STRAVA_ORANGE}1a` }]}>
            <Text variant="caption" color={STRAVA_ORANGE} style={{ fontWeight: '700' }}>
              STRAVA
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.stats}>
        <Big value={(a.distanceM / UNIT_M[unit]).toFixed(2)} unit={unit} label="distance" />
        <Big value={clock(a.movingSeconds)} label="moving time" />
        <Big value={avg ? fmtSeconds(avg) : '—'} unit={`/${unit}`} label="avg pace" />
      </View>
      {a.averageHeartrate || a.elevationGainM ? (
        <View style={[styles.stats, { marginTop: -space.xs }]}>
          {a.averageHeartrate ? <Big small value={String(Math.round(a.averageHeartrate))} unit="bpm" label="avg heart rate" icon /> : null}
          {a.elevationGainM ? (
            <Big small value={String(Math.round(unit === 'mi' ? a.elevationGainM * 3.28084 : a.elevationGainM))} unit={unit === 'mi' ? 'ft' : 'm'} label="elevation gain" />
          ) : null}
        </View>
      ) : null}

      {a.routePolyline ? (
        <View style={[styles.route, { backgroundColor: c.bg, borderColor: c.border }]}>
          <RouteLine polyline={a.routePolyline} color={accent} />
        </View>
      ) : null}

      {steps ? (
        <View style={{ gap: space.xs }}>
          <Text variant="overline" tone="subtle">
            Plan vs run
          </Text>
          {steps.map((s, i) => (
            <View key={i} style={[styles.stepRow, { borderTopColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text variant="label" numberOfLines={1}>
                  {s.label}
                </Text>
                <Text variant="caption" tone="subtle">
                  {s.goal}
                  {s.target ? ` · ${s.target}` : ''}
                </Text>
              </View>
              <Text variant="mono" tone={s.skipped ? 'subtle' : 'default'}>
                {s.skipped ? 'skipped' : s.meters > 20 ? `${fmtSeconds((s.seconds / s.meters) * UNIT_M[unit])}/${unit}` : clock(s.seconds)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {splits.length > 1 ? (
        <View style={{ gap: 6 }}>
          <Text variant="overline" tone="subtle">
            Splits
          </Text>
          {splits.map((s, i) => {
            const p = paces[i]!;
            // Faster splits draw longer bars.
            const w = slowest === fastest ? 1 : 0.45 + (0.55 * (slowest - p)) / (slowest - fastest);
            return (
              <View key={s.index} style={styles.splitRow}>
                <Text variant="mono" tone="subtle" style={{ width: 22 }}>
                  {s.index}
                </Text>
                <View style={{ flex: 1, height: 18, justifyContent: 'center' }}>
                  <View style={{ width: `${Math.round(w * 100)}%`, height: 18, borderRadius: 5, backgroundColor: p === fastest ? accent : `${accent}55` }} />
                </View>
                <Text variant="mono" style={{ width: 48, textAlign: 'right' }}>
                  {fmtSeconds(p)}
                </Text>
                <Text variant="caption" tone="subtle" style={{ width: 42, textAlign: 'right' }}>
                  {s.avgHr ? `${s.avgHr}` : ''}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={styles.actions}>
        {strava && a.externalId ? (
          <Touchable onPress={() => void Linking.openURL(stravaActivityUrl(a.externalId!))} style={styles.link} accessibilityRole="link">
            <Text variant="label" color={STRAVA_ORANGE}>
              View on Strava
            </Text>
            <Icon name="arrow.up.right" size={12} color={STRAVA_ORANGE} weight="semibold" />
          </Touchable>
        ) : (
          <View />
        )}
        {onUnlink ? (
          <Touchable onPress={onUnlink} style={styles.link}>
            <Text variant="label" tone="subtle">
              Not this run? Unlink
            </Text>
          </Touchable>
        ) : null}
      </View>
    </Animated.View>
  );
}

function Big({ value, unit, label, small, icon }: { value: string; unit?: string; label: string; small?: boolean; icon?: boolean }) {
  const c = useColors();
  return (
    <View style={{ gap: 2, flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        {icon ? <Icon name="heart.fill" size={12} color={c.danger} /> : null}
        <Text variant="metricSm" style={{ fontSize: small ? 18 : 22, lineHeight: small ? 22 : 26 }} numberOfLines={1}>
          {value}
        </Text>
        {unit ? (
          <Text variant="caption" tone="muted">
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

/** A run near this session's date that isn't linked to anything: one tap to link. */
export function NearbyRun({ activity: a, unit, onLink }: { activity: Activity; unit: 'km' | 'mi'; onLink: () => void }) {
  const c = useColors();
  return (
    <Touchable onPress={onLink} style={[styles.nearby, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityLabel={`Link ${a.name ?? 'run'}`}>
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium" numberOfLines={1}>
          {a.name ?? 'Run'}
        </Text>
        <Text variant="caption" tone="subtle">
          {new Date(a.startedAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · {(a.distanceM / UNIT_M[unit]).toFixed(2)} {unit} ·{' '}
          {clock(a.movingSeconds)}
        </Text>
      </View>
      <View style={[styles.linkPill, { borderColor: c.borderStrong }]}>
        <Icon name="link" size={12} color={c.text} />
        <Text variant="label">Link</Text>
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.lg, borderCurve: 'continuous' },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  brand: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm },
  stats: { flexDirection: 'row', gap: space.md },
  route: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  nearby: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  linkPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
});
