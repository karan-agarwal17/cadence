import {
  addDays,
  WORKOUT_TYPES,
  WORKOUT_TYPE_LABELS,
  type ImportedWorkout,
  type MatchStatus,
  type StepPatch,
  type StepPath,
  type WorkoutPatch,
  type WorkoutType,
} from '@cadence/core';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { formatValue, fullDate } from '@/lib/format';
import { Button, Field, Icon, Pill, Segmented, Touchable, TypeDot } from '@/ui/primitives';
import { StepList } from './steps';
import { Text } from '@/ui/text';
import { radius, space, useColors, workoutColors } from '@/ui/theme';

/**
 * One imported workout in review. Collapsed: a check circle and summary.
 * Expanded: every field the user can correct, plus the raw PDF text.
 */
const MATCH_LABEL: Record<MatchStatus, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'default' }> = {
  matched: { label: 'Steps from Runna', tone: 'success' },
  'user-resolved': { label: 'Matched by you', tone: 'success' },
  probable: { label: 'Check match', tone: 'warning' },
  ambiguous: { label: 'Choose match', tone: 'danger' },
  'pdf-only': { label: 'Summary only', tone: 'default' },
  'ics-only': { label: 'Calendar only', tone: 'info' },
};

export interface ReviewRowActions {
  onToggleVerified: () => void;
  onToggleExpanded: () => void;
  onChange: (patch: WorkoutPatch) => void;
  onEditStep: (path: StepPath, patch: StepPatch) => void;
  onIterations: (block: number, iterations: number) => void;
  onResolve: (candidate: number | null) => void;
  onRemove: () => void;
}

export function ReviewRow({
  workout,
  verified,
  needsCheck,
  problems,
  expanded,
  onToggleVerified,
  onToggleExpanded,
  onChange,
  onEditStep,
  onIterations,
  onResolve,
  onRemove,
}: {
  workout: ImportedWorkout;
  verified: boolean;
  /** Whether this session has to be ticked before saving (it was flagged). */
  needsCheck: boolean;
  problems: string[];
  expanded: boolean;
} & ReviewRowActions) {
  const c = useColors();
  const blocking = problems.filter((p) => !p.endsWith('not verified yet.'));
  const canVerify = blocking.length === 0;

  return (
    <Animated.View
      layout={LinearTransition.duration(200)}
      style={[
        styles.card,
        {
          backgroundColor: c.surface,
          borderColor: blocking.length ? c.danger : expanded ? c.borderStrong : c.border,
        },
      ]}
    >
      <View style={styles.summary}>
        {needsCheck || verified ? (
          <Touchable
            haptic="selection"
            scaleTo={0.85}
            disabled={!canVerify}
            onPress={onToggleVerified}
            style={styles.checkHit}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: verified, disabled: !canVerify }}
            accessibilityLabel={`Mark ${workout.title} as checked`}
          >
            <View
              style={[
                styles.check,
                verified ? { backgroundColor: c.fg, borderColor: c.fg } : { borderColor: canVerify ? c.textSubtle : c.danger },
              ]}
            >
              {verified ? <Icon name="checkmark" size={11} color={c.onFg} weight="bold" /> : null}
            </View>
          </Touchable>
        ) : (
          <View style={styles.checkHit} accessibilityLabel="Imported cleanly">
            <View style={styles.cleanMark}>
              <Icon name="checkmark" size={12} color={c.success} weight="semibold" />
            </View>
          </View>
        )}

        <Touchable haptic="none" scaleTo={0.99} onPress={onToggleExpanded} style={styles.summaryBody} accessibilityHint="Shows details and editing">
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TypeDot type={workout.type} />
              <Text variant="bodyMedium" numberOfLines={1} style={{ flex: 1 }}>
                {workout.title || 'Untitled'}
              </Text>
            </View>
            <Text variant="caption" tone="subtle">
              {workout.date ? fullDate(workout.date) : 'No date'} · {workout.type ? WORKOUT_TYPE_LABELS[workout.type] : 'Type unknown'}
            </Text>
            {workout.match ? <Pill label={MATCH_LABEL[workout.match.status].label} tone={MATCH_LABEL[workout.match.status].tone} /> : null}
          </View>
          <Text variant="mono" tone={workout.distance ? 'default' : 'danger'}>
            {workout.distance ? `${formatValue(workout.distance.value)} ${workout.distance.unit}` : workout.structure ? 'Open' : '—'}
          </Text>
          <Icon name={expanded ? 'chevron.up' : 'chevron.down'} size={11} color={c.textSubtle} weight="semibold" />
        </Touchable>
      </View>

      {blocking.length > 0 ? (
        <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm, gap: 2 }}>
          {blocking.map((p) => (
            <Text key={p} variant="caption" tone="danger">
              {p.replace(/^Week \d+: /, '')}
            </Text>
          ))}
        </View>
      ) : null}

      {expanded ? (
        <Editor
          workout={workout}
          onChange={onChange}
          onEditStep={onEditStep}
          onIterations={onIterations}
          onResolve={onResolve}
          onRemove={onRemove}
        />
      ) : null}
    </Animated.View>
  );
}

function Editor({
  workout,
  onChange,
  onEditStep,
  onIterations,
  onResolve,
  onRemove,
}: { workout: ImportedWorkout } & Pick<ReviewRowActions, 'onChange' | 'onEditStep' | 'onIterations' | 'onResolve' | 'onRemove'>) {
  const c = useColors();
  const [showRaw, setShowRaw] = useState(false);
  const [title, setTitle] = useState(workout.title);
  const [distanceText, setDistanceText] = useState(workout.distance ? String(workout.distance.value) : '');
  const unit = workout.distance?.unit === 'km' ? 'km' : workout.distance?.unit === 'm' ? 'm' : 'mi';
  const isOpen = workout.structure?.kind === 'goal' && workout.structure.goal.type === 'open';

  const commitDistance = (text: string, u: 'mi' | 'km' | 'm') => {
    const value = Number(text.replace(',', '.'));
    if (text.trim() === '') return;
    if (Number.isFinite(value) && value > 0) onChange({ distance: { value, unit: u } });
  };

  return (
    <Animated.View entering={FadeIn.duration(180)} style={[styles.editor, { borderTopColor: c.border }]}>
      {workout.match?.status === 'ambiguous' ? (
        <View style={{ gap: space.sm }}>
          <Text variant="label" tone="danger">
            {workout.match.reasons[0]}. Which one is this workout?
          </Text>
          {workout.match.candidates.map((cand, i) => (
            <Touchable key={i} haptic="selection" onPress={() => onResolve(i)} style={[styles.candidate, { borderColor: c.borderStrong }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyMedium">{cand.details.title}</Text>
                <Text variant="caption" tone="subtle" numberOfLines={3}>
                  {cand.details.rawDescription.split('\n').filter((l) => l.trim() && !l.startsWith('📲')).slice(0, 3).join(' · ')}
                </Text>
              </View>
              <Icon name="checkmark.circle" size={18} color={c.text} />
            </Touchable>
          ))}
          <Button title="None of these. Keep the PDF summary" variant="ghost" size="md" onPress={() => onResolve(null)} />
        </View>
      ) : null}

      {workout.structure ? (
        <View style={{ gap: space.xs }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text variant="label" tone="muted">
              {workout.structureOrigin === 'runna-pdf' ? 'Session (PDF gives total distance only)' : 'Steps'}
            </Text>
            {workout.details?.estimatedDurationSeconds ? (
              <Text variant="caption" tone="subtle">
                Runna estimate {Math.round(workout.details.estimatedDurationSeconds / 60)} min
              </Text>
            ) : workout.details?.header?.durationText ? (
              <Text variant="caption" tone="subtle">
                {workout.details.header.durationText}
              </Text>
            ) : null}
          </View>
          <StepList
            structure={workout.structure}
            accent={workout.type ? workoutColors[workout.type] : c.text}
            editable={workout.structure.kind === 'custom'}
            onEditStep={onEditStep}
            onIterations={onIterations}
          />
        </View>
      ) : null}

      {workout.details && (workout.details.instructions.length > 0 || workout.details.unparsed.length > 0) ? (
        <View style={{ gap: space.xs }}>
          {workout.details.instructions.map((t, i) => (
            <Text key={`i${i}`} variant="caption" tone="muted">
              {t}
            </Text>
          ))}
          {workout.details.unparsed.map((t, i) => (
            <Text key={`u${i}`} variant="caption" tone="warning">
              Not converted to a step: “{t}”
            </Text>
          ))}
        </View>
      ) : null}

      {workout.match && workout.match.status !== 'ambiguous' ? (
        <Text variant="caption" tone="subtle">
          Match: {workout.match.reasons.join(' · ')}
        </Text>
      ) : null}

      <View style={{ gap: space.xs }}>
        <Text variant="label" tone="muted">
          Type
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {(WORKOUT_TYPES as readonly WorkoutType[]).map((t) => {
            const active = workout.type === t;
            return (
              <Touchable
                key={t}
                haptic="selection"
                onPress={() => onChange({ type: t })}
                style={[styles.chip, { borderColor: active ? workoutColors[t] : c.border, backgroundColor: active ? c.surfaceRaised : 'transparent' }]}
              >
                <TypeDot type={t} size={6} />
                <Text variant="caption" tone={active ? 'default' : 'muted'}>
                  {WORKOUT_TYPE_LABELS[t]}
                </Text>
              </Touchable>
            );
          })}
        </ScrollView>
      </View>

      <Field label="Title" value={title} onChangeText={setTitle} onEndEditing={() => title.trim() !== workout.title && onChange({ title })} returnKeyType="done" />

      <View style={{ gap: space.xs }}>
        <Text variant="label" tone="muted">
          Distance
        </Text>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Field
              value={isOpen ? '' : distanceText}
              placeholder={isOpen ? 'Open run' : 'e.g. 6.5'}
              keyboardType="decimal-pad"
              onChangeText={setDistanceText}
              onEndEditing={() => commitDistance(distanceText, unit)}
            />
          </View>
          <View style={{ width: 132 }}>
            <Segmented
              value={unit}
              options={[
                { value: 'mi', label: 'mi' },
                { value: 'km', label: 'km' },
              ]}
              onChange={(u) => commitDistance(distanceText, u)}
            />
          </View>
        </View>
        <Touchable haptic="selection" onPress={() => onChange({ distance: null })} style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
          <Text variant="caption" tone={isOpen ? 'default' : 'subtle'}>
            {isOpen ? '✓ Open run (no distance goal)' : 'No distance? Make it an open run'}
          </Text>
        </Touchable>
      </View>

      {workout.date ? (
        <View style={{ gap: space.xs }}>
          <Text variant="label" tone="muted">
            Date
          </Text>
          <View style={[styles.dateRow, { borderColor: c.borderStrong, backgroundColor: c.surface }]}>
            <Touchable haptic="selection" onPress={() => onChange({ date: addDays(workout.date!, -1) })} style={styles.dateBtn} accessibilityLabel="Previous day">
              <Icon name="chevron.left" size={12} color={c.text} weight="semibold" />
            </Touchable>
            <Text variant="bodyMedium" style={{ flex: 1 }} align="center">
              {fullDate(workout.date, true)}
            </Text>
            <Touchable haptic="selection" onPress={() => onChange({ date: addDays(workout.date!, 1) })} style={styles.dateBtn} accessibilityLabel="Next day">
              <Icon name="chevron.right" size={12} color={c.text} weight="semibold" />
            </Touchable>
          </View>
        </View>
      ) : null}

      {workout.details ? (
        <View style={{ gap: space.xs }}>
          <Touchable haptic="selection" onPress={() => setShowRaw(!showRaw)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text variant="label" tone="muted">
              Runna calendar text
            </Text>
            <Icon name={showRaw ? 'chevron.up' : 'chevron.down'} size={10} />
          </Touchable>
          {showRaw ? (
            <View style={[styles.source, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text variant="code" tone="muted" selectable>
                {workout.details.rawSummary}
                {'\n\n'}
                {workout.details.rawDescription}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {workout.source.lines.length > 0 ? (
      <View style={{ gap: space.xs }}>
        <Text variant="label" tone="muted">
          Printed in the PDF · page {workout.source.page}
        </Text>
        <View style={[styles.source, { backgroundColor: c.bg, borderColor: c.border }]}>
          <View style={[styles.sourceBar, { backgroundColor: workout.source.color ?? c.borderStrong }]} />
          <View style={{ flex: 1 }}>
            {workout.source.lines.map((l, i) => (
              <Text key={i} variant="code" tone={i === 0 ? 'default' : 'muted'}>
                {l}
              </Text>
            ))}
          </View>
        </View>
      </View>
      ) : null}

      {workout.match?.status === 'ics-only' ? (
        <Button title="Remove from plan" variant="danger" size="md" onPress={onRemove} />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', borderCurve: 'continuous' },
  summary: { flexDirection: 'row', alignItems: 'center' },
  checkHit: { paddingLeft: space.md, paddingRight: space.sm, paddingVertical: space.md },
  cleanMark: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  summaryBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingRight: space.md },
  editor: { padding: space.md, gap: space.lg, borderTopWidth: StyleSheet.hairlineWidth },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, borderWidth: 1 },
  dateRow: { flexDirection: 'row', alignItems: 'center', height: 44, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  dateBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  source: { flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  sourceBar: { width: 3, borderRadius: 2 },
  candidate: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
});
