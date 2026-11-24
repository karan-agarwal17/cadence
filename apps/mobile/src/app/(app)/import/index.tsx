import { useInsets, useModalTopInset } from '@/ui/insets';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useUserId } from '@/lib/auth';
import { useChangeBus, useDb } from '@/lib/db/provider';
import { saveDraft } from '@/lib/db/repo';
import { ImportError, pickPdf, uploadAndParse, type PickedPdf } from '@/lib/import/upload';
import { Banner, Button, Icon, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors } from '@/ui/theme';

type Stage = { kind: 'idle' } | { kind: 'working'; step: 'uploading' | 'parsing'; file: PickedPdf } | { kind: 'error'; message: string; detail?: string };

const STEPS = [
  { icon: 'iphone', title: 'Export from Runna', body: 'Open your plan in Runna and download the plan overview PDF.' },
  { icon: 'doc.viewfinder', title: 'Import it here', body: 'The PDF is read exactly as printed. Nothing is guessed or filled in.' },
  { icon: 'calendar.badge.clock', title: 'Add workout details', body: 'Optionally add Runna’s calendar to bring in steps, repeats and pace targets.' },
  { icon: 'checklist', title: 'Check every session', body: 'Review each workout and its steps, fix anything unclear, then save.' },
] as const;

export default function ImportStart() {
  const c = useColors();
  const insets = useInsets();
  const modalTop = useModalTopInset();
  const userId = useUserId();
  const db = useDb();
  const bus = useChangeBus();
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });

  const start = async () => {
    const file = await pickPdf();
    if (!file) return;
    setStage({ kind: 'working', step: 'uploading', file });
    try {
      const result = await uploadAndParse(file, userId, (step) => setStage({ kind: 'working', step, file }));
      await saveDraft(db, bus, { id: result.importId, fileName: file.name, draft: result.draft, previousImportAt: result.previousImport?.created_at ?? null });
      router.replace({ pathname: '/import/review/[id]', params: { id: result.importId } });
    } catch (e) {
      if (e instanceof ImportError) setStage({ kind: 'error', message: e.message, detail: e.detail });
      else setStage({ kind: 'error', message: e instanceof Error ? e.message : 'Import failed.' });
    }
  };

  const working = stage.kind === 'working';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: modalTop + space.xl, paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.lg }}>
      <View style={styles.header}>
        <Text variant="title">Import a plan</Text>
        <Touchable onPress={() => router.back()} disabled={working} style={[styles.close, { backgroundColor: c.surfaceRaised }]} accessibilityLabel="Close">
          <Icon name="xmark" size={12} color={c.textMuted} weight="bold" />
        </Touchable>
      </View>

      <View style={{ gap: space.lg, marginTop: space.xxl }}>
        {STEPS.map((s, i) => (
          <Animated.View key={s.title} entering={FadeInDown.delay(i * 60).duration(350)} style={styles.step}>
            <View style={[styles.stepIcon, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Icon name={s.icon} size={18} color={c.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyMedium">{s.title}</Text>
              <Text variant="caption" tone="muted" style={{ fontSize: 13, lineHeight: 18 }}>
                {s.body}
              </Text>
            </View>
          </Animated.View>
        ))}
      </View>

      <View style={{ flex: 1 }} />

      {stage.kind === 'error' ? (
        <Animated.View entering={FadeIn} style={{ marginBottom: space.md }}>
          <Banner tone="danger" title={stage.message} message={stage.detail} />
        </Animated.View>
      ) : null}

      {working ? (
        <Animated.View entering={FadeIn} style={[styles.progress, { backgroundColor: c.surface, borderColor: c.border }]}>
          <ActivityIndicator color={c.text} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyMedium" numberOfLines={1}>
              {stage.file.name}
            </Text>
            <Text variant="caption" tone="muted">
              {stage.step === 'uploading' ? 'Uploading…' : 'Reading every week and session…'}
            </Text>
          </View>
        </Animated.View>
      ) : (
        <Button title={stage.kind === 'error' ? 'Choose another PDF' : 'Choose PDF'} icon="doc" onPress={start} />
      )}
      <Text variant="caption" tone="subtle" align="center" style={{ marginTop: space.md }}>
        Importing needs a connection. Everything after that works offline.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  close: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  step: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  stepIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  progress: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
});
