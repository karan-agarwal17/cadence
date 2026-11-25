import type { Step, WorkoutStructure, WorkoutType } from '@cadence/core';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';
import { goalText, paceText } from './steps';

type Role = 'warmup' | 'work' | 'recovery' | 'cooldown';

const RECOVERY_VERB = { walk: 'Walk', jog: 'Jog', stand: 'Stand', unspecified: 'Rest' } as const;

function title(step: Step, role: Role): string {
  if (role === 'recovery') return RECOVERY_VERB[step.recovery ?? 'unspecified'];
  if (step.displayName && step.displayName !== 'Rest') return step.displayName;
  if (role === 'warmup') return 'Warm up';
  if (role === 'cooldown') return 'Cool down';
  return 'Run';
}

/**
 * The session as a vertical timeline: each step a node on one continuous line,
 * repeat blocks grouped in a tinted bracket with their count.
 */
export function StepTimeline({ structure, type }: { structure: WorkoutStructure; type: WorkoutType }) {
  const c = useColors();
  const accent = workoutColors[type];

  if (structure.kind === 'goal') {
    return (
      <View>
        <Node step={{ goal: structure.goal }} role="work" accent={accent} first last index={0} />
      </View>
    );
  }

  const parts: React.ReactNode[] = [];
  let i = 0;
  const total = (structure.warmup ? 1 : 0) + structure.blocks.length + (structure.cooldown ? 1 : 0);
  let n = 0;
  if (structure.warmup) parts.push(<Node key="w" step={structure.warmup} role="warmup" accent={accent} first={n === 0} last={++n === total} index={i++} />);
  structure.blocks.forEach((b, bi) => {
    const isFirst = n === 0;
    const isLast = ++n === total;
    if (b.iterations > 1) {
      parts.push(
        <Animated.View key={`b${bi}`} entering={FadeInDown.delay(60 + i * 40).duration(380)} style={styles.blockRow}>
          <Rail first={isFirst} last={isLast} color={c.border}>
            <View style={[styles.repeatBadge, { backgroundColor: accent }]}>
              <Text variant="caption" color="#000" style={{ fontSize: 11, fontWeight: '700' }}>
                ×{b.iterations}
              </Text>
            </View>
          </Rail>
          <View style={[styles.block, { backgroundColor: `${accent}12`, borderColor: `${accent}40` }]}>
            <Text variant="overline" color={accent} style={{ marginBottom: space.xs }}>
              Repeat {b.iterations} times
            </Text>
            {b.steps.map((s, si) => (
              <Inner key={si} step={s.step} role={s.purpose} accent={accent} />
            ))}
          </View>
        </Animated.View>,
      );
      i++;
    } else {
      b.steps.forEach((s, si) => {
        parts.push(
          <Node
            key={`b${bi}s${si}`}
            step={s.step}
            role={s.purpose}
            accent={accent}
            first={isFirst && si === 0}
            last={isLast && si === b.steps.length - 1}
            index={i++}
          />,
        );
      });
    }
  });
  if (structure.cooldown) parts.push(<Node key="c" step={structure.cooldown} role="cooldown" accent={accent} first={n === 0} last index={i++} />);
  return <View>{parts}</View>;
}

function Rail({ first, last, color, children }: { first: boolean; last: boolean; color: string; children: React.ReactNode }) {
  return (
    <View style={styles.rail}>
      <View style={[styles.line, { backgroundColor: first ? 'transparent' : color }]} />
      {children}
      <View style={[styles.lineFlex, { backgroundColor: last ? 'transparent' : color }]} />
    </View>
  );
}

function dotStyle(role: Role, accent: string, border: string) {
  if (role === 'recovery') return { borderWidth: 2, borderColor: border, backgroundColor: 'transparent' };
  if (role === 'warmup' || role === 'cooldown') return { backgroundColor: `${accent}80` };
  return { backgroundColor: accent };
}

function Node({ step, role, accent, first, last, index }: { step: Step; role: Role; accent: string; first: boolean; last: boolean; index: number }) {
  const c = useColors();
  return (
    <Animated.View entering={FadeInDown.delay(60 + index * 40).duration(380)} style={styles.nodeRow}>
      <Rail first={first} last={last} color={c.border}>
        <View style={[styles.dot, dotStyle(role, accent, c.textSubtle)]} />
      </Rail>
      <View style={styles.nodeBody}>
        <StepContent step={step} role={role} />
      </View>
    </Animated.View>
  );
}

function Inner({ step, role, accent }: { step: Step; role: Role; accent: string }) {
  const c = useColors();
  return (
    <View style={styles.innerRow}>
      <View style={[styles.innerDot, dotStyle(role, accent, c.textSubtle)]} />
      <View style={{ flex: 1 }}>
        <StepContent step={step} role={role} compact />
      </View>
    </View>
  );
}

function StepContent({ step, role, compact }: { step: Step; role: Role; compact?: boolean }) {
  const pace = paceText(step.alert);
  const edited = step.source?.origin === 'user';
  return (
    <View style={{ gap: 3, paddingVertical: compact ? space.xs : 0 }}>
      <View style={styles.titleRow}>
        <Text variant={role === 'recovery' ? 'body' : 'bodyMedium'} tone={role === 'recovery' ? 'muted' : 'default'} style={{ flex: 1 }}>
          {title(step, role)}
          {edited ? <Text variant="caption" tone="info">  · edited</Text> : null}
        </Text>
        <Text variant="metricSm" tone={role === 'recovery' ? 'muted' : 'default'} style={{ fontSize: compact ? 17 : 19 }}>
          {goalText(step.goal)}
        </Text>
      </View>
      {pace ? (
        <Text variant="body" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
          {pace}
        </Text>
      ) : null}
      {step.effort ? (
        <Text variant="caption" tone="subtle">
          {step.effort}
        </Text>
      ) : null}
      {step.notes ? (
        <Text variant="caption" tone="subtle" style={{ fontStyle: 'italic' }}>
          {step.notes}
        </Text>
      ) : null}
    </View>
  );
}

const RAIL = 28;
const styles = StyleSheet.create({
  nodeRow: { flexDirection: 'row', gap: space.md },
  blockRow: { flexDirection: 'row', gap: space.md },
  rail: { width: RAIL, alignItems: 'center' },
  line: { width: 2, height: 10, borderRadius: 1 },
  lineFlex: { width: 2, flex: 1, minHeight: 10, borderRadius: 1 },
  dot: { width: 12, height: 12, borderRadius: 6, marginVertical: 4 },
  nodeBody: { flex: 1, paddingTop: 4, paddingBottom: space.xl },
  repeatBadge: { minWidth: 28, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, marginVertical: 2 },
  block: { flex: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, marginBottom: space.xl, gap: space.xs, borderCurve: 'continuous' },
  innerRow: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  innerDot: { width: 8, height: 8, borderRadius: 4, marginTop: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
});
