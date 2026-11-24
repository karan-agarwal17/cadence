import { useInsets, useModalTopInset } from '@/ui/insets';
import {
  addDays,
  calendarCoverage,
  confirmDraft,
  needsAttention,
  mergeCalendar,
  removeCalendar,
  removeWorkout,
  resolveMatch,
  setBlockIterations,
  updateStep,
  type ImportedWorkout,
  type ParsedCalendar,
  PLAN_GOAL_LABELS,
  reviewProblems,
  setPlanStart,
  todayLocal,
  updateWorkout,
  isoWeekday,
  type ImportDraft,
  type WorkoutPatch,
} from '@cadence/core';
import { haptics } from '@/ui/haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { confirm, notify } from '@/ui/dialog';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useUserId } from '@/lib/auth';
import { useChangeBus, useDb } from '@/lib/db/provider';
import { discardDraft, getDraft, savePlan, updateDraftReview } from '@/lib/db/repo';
import { fullDate, shortDate } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { CalendarError, canRememberCalendarLink, fetchCalendar, forgetCalendarUrl, getSavedCalendarUrl, pickCalendarFile, redactUrl, saveCalendarUrl } from '@/lib/import/calendar';
import { ReviewRow, type ReviewRowActions } from '@/features/review-row';
import { Banner, Button, Card, Field, Icon, Section, Toggle, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors } from '@/ui/theme';

/** Monday on or after `date`. */
function nextMonday(date: string): string {
  const wd = isoWeekday(date);
  return wd === 1 ? date : addDays(date, 8 - wd);
}

export default function ReviewImport() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useUserId();
  const db = useDb();
  const bus = useChangeBus();
  const c = useColors();
  const insets = useInsets();
  const modalTop = useModalTopInset();

  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [verified, setVerified] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [fileName, setFileName] = useState('');
  const [previousImportAt, setPreviousImportAt] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [activate, setActivate] = useState(true);

  // Load once; after that local state is the source and every change is written through.
  useEffect(() => {
    void getDraft(db, id).then((row) => {
      if (!row) {
        setMissing(true);
        return;
      }
      setDraft(row.draft);
      setVerified(new Set(row.verified));
      setTitle(row.planTitle ?? row.draft.plan.title);
      setFileName(row.fileName);
      setPreviousImportAt(row.previousImportAt);
    });
  }, [db, id]);

  const problems = useMemo(() => (draft ? reviewProblems(draft, verified) : []), [draft, verified]);
  const problemsByKey = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of problems) if (p.workoutKey) m.set(p.workoutKey, [...(m.get(p.workoutKey) ?? []), p.message]);
    return m;
  }, [problems]);

  if (missing) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, padding: space.xl, gap: space.lg }}>
        <Text variant="title">Import not found</Text>
        <Text tone="muted">This draft was saved or discarded.</Text>
        <Button title="Close" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }
  if (!draft) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={c.text} />
      </View>
    );
  }

  const persist = (next: { draft?: ImportDraft; verified?: Set<string>; title?: string }) => {
    void updateDraftReview(db, bus, id, {
      draft: next.draft,
      verified: next.verified ? [...next.verified] : undefined,
      planTitle: next.title,
    });
  };

  const editWorkout = (key: string, patch: WorkoutPatch) => {
    const nextDraft = updateWorkout(draft, key, patch);
    // An edited session must be checked again.
    const nextVerified = new Set(verified);
    nextVerified.delete(key);
    setDraft(nextDraft);
    setVerified(nextVerified);
    persist({ draft: nextDraft, verified: nextVerified });
  };

  const toggleVerified = (key: string) => {
    const next = new Set(verified);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setVerified(next);
    persist({ verified: next });
  };

  const verifyWeek = (week: number) => {
    const keys = draft.workouts
      .filter((w) => w.weekNumber === week && needsAttention(draft, w) && !(problemsByKey.get(w.key) ?? []).some((p) => !p.endsWith('not verified yet.')))
      .map((w) => w.key);
    const allChecked = keys.every((k) => verified.has(k));
    const next = new Set(verified);
    keys.forEach((k) => (allChecked ? next.delete(k) : next.add(k)));
    haptics.select();
    setVerified(next);
    persist({ verified: next });
  };

  const changeStart = (start: string) => {
    const nextDraft = setPlanStart(draft, start);
    // Every date changed, so every session needs checking again.
    const nextVerified = new Set<string>();
    setDraft(nextDraft);
    setVerified(nextVerified);
    persist({ draft: nextDraft, verified: nextVerified });
  };

  const save = async () => {
    const result = confirmDraft(draft, verified, { title });
    if (!result.ok) return;
    setSaving(true);
    try {
      await savePlan(db, bus, userId, id, result.plan, { activate });
      // Best effort: record on the server that this import was confirmed.
      void supabase.from('plan_imports').update({ status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', id);
      haptics.success();
      router.dismissAll();
      router.navigate(activate ? '/plan' : '/profile');
    } catch (e) {
      setSaving(false);
      notify('Could not save the plan', e instanceof Error ? e.message : String(e));
    }
  };

  const discard = async () => {
    const ok = await confirm({ title: 'Discard this import?', message: 'Nothing from this PDF will be saved.', confirmLabel: 'Discard', cancelLabel: 'Keep reviewing', destructive: true });
    if (!ok) return;
    await discardDraft(db, bus, id);
    void supabase.from('plan_imports').update({ status: 'discarded', updated_at: new Date().toISOString() }).eq('id', id);
    router.back();
  };

  const applyCalendar = (parsed: ParsedCalendar, label: string) => {
    const nextDraft = mergeCalendar(draft, parsed, { label });
    // Structures changed, so every session needs checking again.
    const nextVerified = new Set<string>();
    setDraft(nextDraft);
    setVerified(nextVerified);
    persist({ draft: nextDraft, verified: nextVerified });
    haptics.success();
  };

  const dropCalendar = () => {
    const nextDraft = removeCalendar(draft);
    const nextVerified = new Set<string>();
    setDraft(nextDraft);
    setVerified(nextVerified);
    persist({ draft: nextDraft, verified: nextVerified });
  };

  const mutate = (key: string, next: ImportDraft) => {
    const nextVerified = new Set(verified);
    nextVerified.delete(key);
    setDraft(next);
    setVerified(nextVerified);
    persist({ draft: next, verified: nextVerified });
  };

  const actionsFor = (x: ImportedWorkout): ReviewRowActions => ({
    onToggleExpanded: () => setExpanded(expanded === x.key ? null : x.key),
    onToggleVerified: () => toggleVerified(x.key),
    onChange: (patch) => editWorkout(x.key, patch),
    onEditStep: (path, patch) => mutate(x.key, updateStep(draft, x.key, path, patch)),
    onIterations: (block, n) => mutate(x.key, setBlockIterations(draft, x.key, block, n)),
    onResolve: (candidate) => mutate(x.key, resolveMatch(draft, x.key, candidate)),
    onRemove: () => mutate(x.key, removeWorkout(draft, x.key)),
  });

  const total = draft.workouts.length;
  const flagged = draft.workouts.filter((w) => needsAttention(draft, w));
  const flaggedChecked = flagged.filter((w) => verified.has(w.key)).length;
  const toReview = flagged.length - flaggedChecked;
  // Flagged, unticked sessions that can be ticked (nothing missing on them).
  const checkable = flagged.filter(
    (w) => !verified.has(w.key) && !(problemsByKey.get(w.key) ?? []).some((p) => !p.endsWith('not verified yet.')),
  );
  const checkAll = () => {
    const next = new Set(verified);
    checkable.forEach((w) => next.add(w.key));
    haptics.select();
    setVerified(next);
    persist({ verified: next });
  };
  const blocking = problems.filter((p) => !p.message.endsWith('not verified yet.'));
  const planProblems = problems.filter((p) => !p.workoutKey);
  const notes = draft.issues.filter((i) => i.severity !== 'error' || !i.workoutKey);
  const needsStart = !draft.plan.startDate || draft.plan.yearSource !== 'race-date';
  const startValue = draft.plan.startDate ?? nextMonday(todayLocal());
  const weeks = draft.weeks.map((w) => ({ ...w, workouts: draft.workouts.filter((x) => x.weekNumber === w.number) }));
  const extraWeeks = [...new Set(draft.workouts.map((w) => w.weekNumber))].filter((n) => !draft.weeks.some((w) => w.number === n));

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.topBar, { borderBottomColor: c.border, paddingTop: modalTop + space.md }]}>
        <Touchable haptic="selection" onPress={discard} style={{ padding: space.xs }}>
          <Text variant="label" tone="danger">
            Discard
          </Text>
        </Touchable>
        <Text variant="heading">Review import</Text>
        <Touchable haptic="selection" onPress={() => router.back()} style={{ padding: space.xs }}>
          <Text variant="label" tone="muted">
            Later
          </Text>
        </Touchable>
      </View>

      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 160 }} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: space.md }}>
          <Field label="Plan name" value={title} onChangeText={setTitle} onEndEditing={() => persist({ title })} returnKeyType="done" />
          <View style={styles.metaRow}>
            <Meta label="Goal" value={PLAN_GOAL_LABELS[draft.plan.goal]} />
            <Meta label="Weeks" value={String(draft.plan.weekCount)} />
            <Meta label="Sessions" value={String(total)} />
          </View>
          <View style={styles.metaRow}>
            <Meta label="Starts" value={draft.plan.startDate ? fullDate(draft.plan.startDate, true) : '—'} />
            <Meta label={draft.plan.raceDate ? 'Race day' : 'Ends'} value={draft.plan.raceDate ? fullDate(draft.plan.raceDate, true) : draft.plan.endDate ? fullDate(draft.plan.endDate, true) : '—'} />
          </View>
          <Text variant="caption" tone="subtle" numberOfLines={1}>
            {fileName}
          </Text>
        </Card>

        {previousImportAt ? (
          <View style={{ marginTop: space.md }}>
            <Banner tone="info" title="You've imported this file before" message={`First imported ${new Date(previousImportAt).toLocaleDateString()}. Saving creates a separate plan.`} />
          </View>
        ) : null}

        {needsStart ? (
          <Section title="Start date">
            <Card style={{ gap: space.md }}>
              <Text variant="body" tone="muted">
                {draft.plan.startDate
                  ? `The PDF prints no year, so week 1 (${draft.weeks[0]?.label}) was placed on the only nearby Monday that matches. Confirm or change it.`
                  : `The PDF doesn't say which year week 1 (${draft.weeks[0]?.label || 'unlabelled'}) is in. Choose the Monday the plan starts.`}
              </Text>
              <View style={[styles.dateRow, { borderColor: c.borderStrong }]}>
                <Touchable haptic="selection" onPress={() => changeStart(addDays(startValue, -7))} style={styles.dateBtn} accessibilityLabel="One week earlier">
                  <Icon name="chevron.left" size={12} color={c.text} weight="semibold" />
                </Touchable>
                <Text variant="bodyMedium" style={{ flex: 1 }} align="center">
                  {fullDate(startValue, true)}
                </Text>
                <Touchable haptic="selection" onPress={() => changeStart(addDays(startValue, 7))} style={styles.dateBtn} accessibilityLabel="One week later">
                  <Icon name="chevron.right" size={12} color={c.text} weight="semibold" />
                </Touchable>
              </View>
              {!draft.plan.startDate ? <Button title={`Start on ${shortDate(startValue)}`} variant="secondary" size="md" onPress={() => changeStart(startValue)} /> : null}
            </Card>
          </Section>
        ) : null}

        <CalendarSection
          draft={draft}
          userId={userId}
          disabled={!draft.plan.startDate}
          onApply={applyCalendar}
          onRemove={dropCalendar}
        />

        {notes.length > 0 ? (
          <Section
            title={`Import notes · ${notes.length}`}
            action={
              <Touchable haptic="selection" onPress={() => setShowNotes(!showNotes)}>
                <Text variant="label" tone="muted">
                  {showNotes ? 'Hide' : 'Show'}
                </Text>
              </Touchable>
            }
          >
            {showNotes ? (
              <View style={{ gap: space.sm }}>
                {notes.map((n, i) => (
                  <Banner key={i} tone={n.severity === 'error' ? 'danger' : n.severity === 'warning' ? 'warning' : 'info'} title={n.message} />
                ))}
              </View>
            ) : null}
          </Section>
        ) : null}

        {weeks.map((w) => (
          <Section
            key={w.number}
            title={`Week ${w.number}${w.startDate ? ` · ${shortDate(w.startDate)}` : ''}${w.label ? ` · PDF: ${w.label}` : ''}`}
            action={
              w.workouts.some((x) => needsAttention(draft, x)) ? (
                <Touchable haptic="none" onPress={() => verifyWeek(w.number)} style={{ paddingVertical: 2 }}>
                  <Text variant="label" tone="muted">
                    {w.workouts.filter((x) => needsAttention(draft, x)).every((x) => verified.has(x.key)) ? 'Uncheck week' : 'Check week'}
                  </Text>
                </Touchable>
              ) : undefined
            }
          >
            <View style={{ gap: space.sm }}>
              {w.workouts.map((x) => (
                <ReviewRow
                  key={x.key}
                  workout={x}
                  verified={verified.has(x.key)}
                  needsCheck={needsAttention(draft, x)}
                  problems={problemsByKey.get(x.key) ?? []}
                  expanded={expanded === x.key}
                  {...actionsFor(x)}
                />
              ))}
              {w.workouts.length === 0 ? (
                <Text variant="caption" tone="subtle">
                  No sessions
                </Text>
              ) : null}
              {w.restDays.length > 0 && w.workouts.length > 0 ? (
                <Text variant="caption" tone="subtle">
                  {w.restDays.length} rest day{w.restDays.length === 1 ? '' : 's'}
                </Text>
              ) : null}
            </View>
          </Section>
        ))}
        {extraWeeks.length > 0 ? (
          <Section title="Moved outside the plan's weeks">
            <View style={{ gap: space.sm }}>
              {draft.workouts
                .filter((x) => extraWeeks.includes(x.weekNumber))
                .map((x) => (
                  <ReviewRow
                    key={x.key}
                    workout={x}
                    verified={verified.has(x.key)}
                    needsCheck={needsAttention(draft, x)}
                    problems={problemsByKey.get(x.key) ?? []}
                    expanded={expanded === x.key}
                    {...actionsFor(x)}
                  />
                ))}
            </View>
          </Section>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: c.bg, borderTopColor: c.border }]}>
        {flagged.length > 0 ? <ProgressBar value={flaggedChecked / flagged.length} /> : null}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text variant="label" tone={flagged.length === 0 ? 'success' : 'muted'}>
            {flagged.length === 0
              ? `All ${total} sessions imported cleanly`
              : `${flaggedChecked} of ${flagged.length} flagged session${flagged.length === 1 ? '' : 's'} checked`}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            {blocking.length > 0 || planProblems.length > 0 ? (
              <Text variant="label" tone="danger">
                {blocking.length + planProblems.length} to fix
              </Text>
            ) : null}
            {checkable.length > 0 ? (
              <Touchable haptic="none" onPress={checkAll} style={{ paddingVertical: 2 }} accessibilityLabel={`Check all ${checkable.length} flagged sessions`}>
                <Text variant="label">Check all</Text>
              </Touchable>
            ) : null}
          </View>
        </View>
        <View style={styles.activateRow}>
          <Text variant="label" tone="muted">
            Show on Today (make active)
          </Text>
          <Toggle value={activate} onValueChange={setActivate} />
        </View>
        <Button
          title={
            problems.length === 0
              ? 'Save plan'
              : toReview > 0
                ? `Check ${toReview} flagged session${toReview === 1 ? '' : 's'} to save`
                : `Fix ${blocking.length + planProblems.length} issue${blocking.length + planProblems.length === 1 ? '' : 's'} to save`
          }
          disabled={problems.length > 0}
          loading={saving}
          onPress={save}
        />
      </View>
    </View>
  );
}

function CalendarSection({
  draft,
  userId,
  disabled,
  onApply,
  onRemove,
}: {
  draft: ImportDraft;
  userId: string;
  disabled: boolean;
  onApply: (parsed: ParsedCalendar, label: string) => void;
  onRemove: () => void;
}) {
  const [mode, setMode] = useState<'idle' | 'link'>('idle');
  const [link, setLink] = useState('');
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getSavedCalendarUrl(userId).then(setSaved);
  }, [userId]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof CalendarError ? e.message : 'The calendar could not be read.');
    } finally {
      setBusy(false);
    }
  };

  const fromFile = () =>
    run(async () => {
      const r = await pickCalendarFile();
      if (r) onApply(r.parsed, r.label);
    });

  const fromLink = (url: string, store: boolean) =>
    run(async () => {
      const r = await fetchCalendar(url);
      if (store) {
        await saveCalendarUrl(userId, url.trim());
        setSaved(url.trim());
      }
      onApply(r.parsed, r.label);
      setLink('');
      setMode('idle');
    });

  const cov = draft.calendar ? calendarCoverage(draft) : null;

  return (
    <Section title="Workout details · Runna calendar">
      <Card style={{ gap: space.md }}>
        {draft.calendar && cov ? (
          <>
            <Text variant="bodyMedium" numberOfLines={2}>
              {draft.calendar.label}
            </Text>
            <View style={styles.metaRow}>
              <Meta label="With steps" value={`${cov.withSteps}/${draft.workouts.length}`} />
              <Meta label="To check" value={String(cov.probable + cov.ambiguous)} />
              <Meta label="Extra events" value={String(cov.icsOnly)} />
            </View>
            <Text variant="caption" tone="subtle">
              Feed covers {draft.calendar.firstDate ? shortDate(draft.calendar.firstDate) : '—'} – {draft.calendar.lastDate ? shortDate(draft.calendar.lastDate) : '—'} · {draft.calendar.eventCount} events
              {draft.calendar.eventsOutsideRange.length ? `, ${draft.calendar.eventsOutsideRange.length} outside this plan's dates (ignored)` : ''}
            </Text>
            {cov.weeksWithoutDetails.length > 0 ? (
              <Banner
                tone="warning"
                title={`No calendar details for ${cov.weeksWithoutDetails.length} week${cov.weeksWithoutDetails.length === 1 ? '' : 's'}`}
                message={`Weeks ${compactRanges(cov.weeksWithoutDetails)} keep the PDF's distance-only summary. The feed may only include upcoming weeks.`}
              />
            ) : (
              <Banner tone="success" title="Every week has calendar details" />
            )}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="Remove" variant="ghost" size="md" style={{ flex: 1 }} onPress={onRemove} />
              <Button title="Replace" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setMode(mode === 'link' ? 'idle' : 'link')} />
            </View>
          </>
        ) : (
          <Text variant="body" tone="muted">
            The PDF gives each session’s distance only. Add Runna’s calendar to bring in warm-ups, intervals, repeats, recoveries and pace targets. Each workout is matched by date, title and distance.
          </Text>
        )}

        {!draft.calendar || mode === 'link' ? (
          <View style={{ gap: space.sm }}>
            <Button title="Choose .ics file" icon="doc" variant="secondary" size="md" disabled={disabled || busy} onPress={fromFile} />
            {saved ? (
              <Button title={`Use saved link · ${redactUrl(saved)}`} icon="link" variant="secondary" size="md" disabled={disabled || busy} loading={busy} onPress={() => fromLink(saved, false)} />
            ) : null}
            <Field
              value={link}
              onChangeText={setLink}
              placeholder="Paste private calendar link"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="none"
            />
            {canRememberCalendarLink ? (
              <View style={styles.activateRow}>
                <Text variant="caption" tone="muted">
                  Remember on this iPhone (Keychain)
                </Text>
                <Toggle value={remember} onValueChange={setRemember} />
              </View>
            ) : null}
            <Button title="Download from link" size="md" disabled={disabled || busy || link.trim().length < 10} loading={busy} onPress={() => fromLink(link, canRememberCalendarLink && remember)} />
            {saved ? (
              <Button
                title="Forget saved link"
                variant="ghost"
                size="md"
                onPress={async () => {
                  await forgetCalendarUrl(userId);
                  setSaved(null);
                }}
              />
            ) : null}
            <Text variant="caption" tone="subtle">
              {canRememberCalendarLink
                ? 'In Runna: Profile → Connected Apps & Devices → Connect Calendar → Other Calendar. The link is private: it’s downloaded straight from this iPhone and never sent to the Cadence server.'
                : 'In Runna: Profile → Connected Apps & Devices → Connect Calendar → Other Calendar. The link is private: it’s passed once over HTTPS to your own Supabase function to download the feed, and is never saved or logged.'}
            </Text>
            {disabled ? (
              <Text variant="caption" tone="warning">
                Set the plan’s start date first.
              </Text>
            ) : null}
          </View>
        ) : null}
        {error ? <Banner tone="danger" title={error} /> : null}
      </Card>
    </Section>
  );
}

/** [4,5,6,9] -> "4–6, 9" */
function compactRanges(nums: number[]): string {
  const out: string[] = [];
  let start = nums[0]!;
  let prev = start;
  for (const n of [...nums.slice(1), Infinity]) {
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    out.push(start === prev ? String(start) : `${start}–${prev}`);
    start = n;
    prev = n;
  }
  return out.join(', ');
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="overline" tone="subtle">
        {label}
      </Text>
      <Text variant="bodyMedium" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function ProgressBar({ value }: { value: number }) {
  const c = useColors();
  return (
    <View style={{ height: 3, borderRadius: 2, backgroundColor: c.surfaceRaised, overflow: 'hidden' }}>
      <Animated.View
        layout={LinearTransition.duration(250)}
        style={{ height: 3, borderRadius: 2, width: `${Math.round(value * 100)}%`, backgroundColor: value === 1 ? c.success : c.fg }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  metaRow: { flexDirection: 'row', gap: space.md },
  dateRow: { flexDirection: 'row', alignItems: 'center', height: 44, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  dateBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  activateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
