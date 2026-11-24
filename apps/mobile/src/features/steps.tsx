import type { Alert, Goal, Step, StepPatch, StepPath, WorkoutStructure } from '@cadence/core';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { formatValue } from '@/lib/format';
import { Button, Field, Icon, Segmented, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors } from '@/ui/theme';

export function fmtSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = Math.round(total % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function goalText(goal: Goal): string {
  if (goal.type === 'distance') return `${formatValue(goal.value)}${goal.unit}`;
  if (goal.type === 'time') return goal.seconds < 120 ? `${goal.seconds}s` : `${fmtSeconds(goal.seconds)} min`;
  return 'Open';
}

/** Exactly what the source stated: target, range, or one-sided limit. */
export function paceText(alert: Alert | undefined): string | null {
  if (!alert || alert.type !== 'pace') return null;
  const u = `/${alert.unit}`;
  const parts: string[] = [];
  if (alert.target !== undefined) parts.push(`${fmtSeconds(alert.target)}${u}`);
  if (alert.fastest !== undefined && alert.slowest !== undefined) parts.push(`range ${fmtSeconds(alert.fastest)}–${fmtSeconds(alert.slowest)}${u}`);
  else if (alert.fastest !== undefined) parts.push(`no faster than ${fmtSeconds(alert.fastest)}${u}`);
  else if (alert.slowest !== undefined) parts.push(`no slower than ${fmtSeconds(alert.slowest)}${u}`);
  return parts.join(' · ');
}

function stepTitle(step: Step, purpose: 'work' | 'recovery' | 'warmup' | 'cooldown'): string {
  if (step.displayName) return step.displayName;
  if (purpose === 'recovery') return 'Rest';
  if (purpose === 'warmup') return 'Warm up';
  if (purpose === 'cooldown') return 'Cool down';
  return 'Run';
}

const RECOVERY_LABEL = { walk: 'walk', jog: 'jog', stand: 'stand', unspecified: '' } as const;

/** Renders a structure as Runna presents it: warm-up, repeat blocks, cool-down. */
export function StepList({
  structure,
  accent,
  editable = false,
  onEditStep,
  onIterations,
}: {
  structure: WorkoutStructure;
  accent: string;
  editable?: boolean;
  onEditStep?: (path: StepPath, patch: StepPatch) => void;
  onIterations?: (block: number, iterations: number) => void;
}) {
  const c = useColors();
  if (structure.kind === 'goal') {
    return (
      <StepRow
        step={{ goal: structure.goal }}
        purpose="work"
        accent={accent}
        editable={false}
        path={{ section: 'warmup' }}
      />
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      {structure.warmup ? <StepRow step={structure.warmup} purpose="warmup" accent={c.textSubtle} editable={editable} path={{ section: 'warmup' }} onEdit={onEditStep} /> : null}
      {structure.blocks.map((block, bi) => (
        <View key={bi} style={block.iterations > 1 ? [styles.block, { borderColor: c.border }] : undefined}>
          {block.iterations > 1 ? (
            <View style={styles.blockHeader}>
              <Text variant="overline" tone="muted">
                Repeat {block.iterations}×
              </Text>
              {editable && onIterations ? (
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  <Touchable haptic="selection" onPress={() => onIterations(bi, block.iterations - 1)} style={[styles.mini, { borderColor: c.border }]} accessibilityLabel="One fewer repeat">
                    <Icon name="minus" size={10} color={c.text} weight="bold" />
                  </Touchable>
                  <Touchable haptic="selection" onPress={() => onIterations(bi, block.iterations + 1)} style={[styles.mini, { borderColor: c.border }]} accessibilityLabel="One more repeat">
                    <Icon name="plus" size={10} color={c.text} weight="bold" />
                  </Touchable>
                </View>
              ) : null}
            </View>
          ) : null}
          <View style={{ gap: space.sm }}>
            {block.steps.map((s, si) => (
              <StepRow
                key={si}
                step={s.step}
                purpose={s.purpose}
                accent={s.purpose === 'recovery' ? c.borderStrong : accent}
                editable={editable}
                path={{ section: 'block', block: bi, step: si }}
                onEdit={onEditStep}
              />
            ))}
          </View>
        </View>
      ))}
      {structure.cooldown ? <StepRow step={structure.cooldown} purpose="cooldown" accent={c.textSubtle} editable={editable} path={{ section: 'cooldown' }} onEdit={onEditStep} /> : null}
    </View>
  );
}

function StepRow({
  step,
  purpose,
  accent,
  editable,
  path,
  onEdit,
}: {
  step: Step;
  purpose: 'work' | 'recovery' | 'warmup' | 'cooldown';
  accent: string;
  editable: boolean;
  path: StepPath;
  onEdit?: (path: StepPath, patch: StepPatch) => void;
}) {
  const c = useColors();
  const [editing, setEditing] = useState(false);
  const pace = paceText(step.alert);
  const recovery = step.recovery && step.recovery !== 'unspecified' ? RECOVERY_LABEL[step.recovery] : null;
  const edited = step.source?.origin === 'user';

  const body = (
    <View style={[styles.step, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={[styles.bar, { backgroundColor: accent }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text variant="bodyMedium">{stepTitle(step, purpose)}</Text>
          {recovery ? (
            <Text variant="caption" tone="subtle">
              {recovery}
            </Text>
          ) : null}
          {edited ? (
            <View style={[styles.tag, { backgroundColor: c.infoBg }]}>
              <Text variant="caption" tone="info" style={{ fontSize: 10 }}>
                EDITED
              </Text>
            </View>
          ) : null}
        </View>
        {pace ? (
          <Text variant="mono" tone="muted">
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
      <Text variant="mono">{goalText(step.goal)}</Text>
      {editable ? <Icon name={editing ? 'chevron.up' : 'pencil'} size={11} color={c.textSubtle} /> : null}
    </View>
  );

  if (!editable || !onEdit) return body;
  return (
    <View>
      <Touchable haptic="selection" scaleTo={0.99} onPress={() => setEditing(!editing)}>
        {body}
      </Touchable>
      {editing ? (
        <StepEditor
          step={step}
          onCancel={() => setEditing(false)}
          onSave={(patch) => {
            onEdit(path, patch);
            setEditing(false);
          }}
        />
      ) : null}
    </View>
  );
}

function parseMss(text: string): number | undefined | 'invalid' {
  const t = text.trim();
  if (!t) return undefined;
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (!m) return 'invalid';
  return Number(m[1]) * 60 + Number(m[2]);
}

function StepEditor({ step, onSave, onCancel }: { step: Step; onSave: (patch: StepPatch) => void; onCancel: () => void }) {
  const c = useColors();
  const pace = step.alert?.type === 'pace' ? step.alert : undefined;
  const [kind, setKind] = useState<'distance' | 'time'>(step.goal.type === 'time' ? 'time' : 'distance');
  const [value, setValue] = useState(step.goal.type === 'distance' ? String(step.goal.value) : step.goal.type === 'time' ? String(step.goal.seconds) : '');
  const [unit, setUnit] = useState<'mi' | 'km' | 'm'>(step.goal.type === 'distance' ? step.goal.unit : 'mi');
  const [paceUnit, setPaceUnit] = useState<'mi' | 'km'>(pace?.unit ?? 'mi');
  const [target, setTarget] = useState(pace?.target ? fmtSeconds(pace.target) : '');
  const [fastest, setFastest] = useState(pace?.fastest ? fmtSeconds(pace.fastest) : '');
  const [slowest, setSlowest] = useState(pace?.slowest ? fmtSeconds(pace.slowest) : '');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const n = Number(value.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return setError(kind === 'time' ? 'Enter the duration in seconds.' : 'Enter a distance.');
    const goal: Goal = kind === 'time' ? { type: 'time', seconds: Math.round(n) } : { type: 'distance', value: n, unit };
    const t = parseMss(target);
    const f = parseMss(fastest);
    const s = parseMss(slowest);
    if (t === 'invalid' || f === 'invalid' || s === 'invalid') return setError('Paces use m:ss, e.g. 6:45.');
    let alert: Alert | null = null;
    if (t !== undefined || f !== undefined || s !== undefined) {
      alert = { type: 'pace', unit: paceUnit, ...(t !== undefined ? { target: t } : {}), ...(f !== undefined ? { fastest: f } : {}), ...(s !== undefined ? { slowest: s } : {}) };
    }
    onSave({ goal, alert });
  };

  return (
    <Animated.View entering={FadeIn.duration(150)} style={[styles.editor, { borderColor: c.borderStrong, backgroundColor: c.bg }]}>
      {step.source?.text ? (
        <Text variant="caption" tone="subtle">
          Runna: <Text variant="mono" tone="muted" style={{ fontSize: 12 }}>{step.source.text}</Text>
        </Text>
      ) : null}
      <Segmented
        value={kind}
        options={[
          { value: 'distance', label: 'Distance' },
          { value: 'time', label: 'Time (s)' },
        ]}
        onChange={setKind}
      />
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Field value={value} onChangeText={setValue} keyboardType="decimal-pad" placeholder={kind === 'time' ? 'seconds' : 'distance'} />
        </View>
        {kind === 'distance' ? (
          <View style={{ width: 150 }}>
            <Segmented
              value={unit}
              options={[
                { value: 'mi', label: 'mi' },
                { value: 'km', label: 'km' },
                { value: 'm', label: 'm' },
              ]}
              onChange={setUnit}
            />
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="label" tone="muted">
          Pace (leave blank if not stated)
        </Text>
        <View style={{ width: 110 }}>
          <Segmented
            value={paceUnit}
            options={[
              { value: 'mi', label: '/mi' },
              { value: 'km', label: '/km' },
            ]}
            onChange={setPaceUnit}
          />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Field label="Target" value={target} onChangeText={setTarget} placeholder="m:ss" keyboardType="numbers-and-punctuation" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Fastest" value={fastest} onChangeText={setFastest} placeholder="m:ss" keyboardType="numbers-and-punctuation" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Slowest" value={slowest} onChangeText={setSlowest} placeholder="m:ss" keyboardType="numbers-and-punctuation" />
        </View>
      </View>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Remove step" variant="danger" size="md" style={{ flex: 1 }} onPress={() => onSave({ remove: true })} />
        <Button title="Cancel" variant="ghost" size="md" style={{ flex: 1 }} onPress={onCancel} />
        <Button title="Save" size="md" style={{ flex: 1 }} onPress={save} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  block: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space.sm, gap: space.sm, borderStyle: 'dashed' },
  blockHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs },
  mini: { width: 26, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
  bar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  tag: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
  editor: { marginTop: space.xs, padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
});
