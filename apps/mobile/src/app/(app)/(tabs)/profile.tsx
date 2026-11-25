import { PLAN_GOAL_LABELS } from '@cadence/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { confirm } from '@/ui/dialog';
import { useAuth, useUserId } from '@/lib/auth';
import { useChangeBus, useDb, useLiveQuery } from '@/lib/db/provider';
import { countPendingChanges, deletePlan, getProfile, listDrafts, listPlans, setPlanStatus, type Plan } from '@/lib/db/repo';
import { shortDate } from '@/lib/format';
import { useSync } from '@/lib/sync/provider';
import { Button, Card, Divider, ListRow, Pill, Screen, Section } from '@/ui/primitives';
import { StravaCard } from '@/features/strava-card';
import { Text } from '@/ui/text';
import { space, useColors } from '@/ui/theme';

function ago(iso: string | null): string {
  if (!iso) return 'Never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function Profile() {
  const { session, signOut } = useAuth();
  const userId = useUserId();
  const db = useDb();
  const bus = useChangeBus();
  const sync = useSync();
  const c = useColors();

  const { data } = useLiveQuery(
    async (d) => {
      const [profile, plans, pending, drafts] = await Promise.all([getProfile(d, userId), listPlans(d), countPendingChanges(d), listDrafts(d)]);
      return { profile, plans, pending, drafts };
    },
    ['profiles', 'plans', 'workouts', 'activities', 'import_drafts'],
    [userId],
  );

  const email = session?.user.email ?? null;
  const name = data?.profile.displayName ?? email ?? 'Runner';

  const [openPlan, setOpenPlan] = useState<string | null>(null);

  const removePlan = async (plan: Plan) => {
    const ok = await confirm({ title: `Delete "${plan.title}"?`, message: 'This removes the plan and its sessions from all your devices.', confirmLabel: 'Delete', destructive: true });
    if (ok) {
      await deletePlan(db, bus, plan.id);
      setOpenPlan(null);
    }
  };

  const confirmSignOut = async () => {
    const pending = data?.pending ?? 0;
    const ok = await confirm({
      title: 'Sign out?',
      message:
        pending > 0
          ? `${pending} change${pending === 1 ? '' : 's'} haven't synced yet. They stay on this device and sync next time you sign in.`
          : 'Your data stays in your account.',
      confirmLabel: 'Sign out',
      destructive: true,
    });
    if (ok) await signOut();
  };

  const syncLabel =
    sync.phase === 'syncing' ? 'Syncing…' : sync.phase === 'offline' ? 'Offline' : sync.phase === 'error' ? 'Sync failed' : 'Up to date';
  const syncTone = sync.phase === 'error' ? 'danger' : sync.phase === 'offline' ? 'warning' : sync.phase === 'syncing' ? 'info' : 'success';

  return (
    <Screen title="You">
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={[styles.avatar, { backgroundColor: c.fg }]}>
          <Text variant="heading" color={c.onFg}>
            {name.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading" numberOfLines={1}>
            {name}
          </Text>
          {email && email !== name ? (
            <Text variant="caption" tone="subtle" numberOfLines={1}>
              {email}
            </Text>
          ) : null}
        </View>
      </Card>

      <Section title="Plans">
        <Card padded={false}>
          {data?.plans.length ? (
            data.plans.map((p, i) => (
              <View key={p.id}>
                {i > 0 ? <Divider inset={space.lg} /> : null}
                <ListRow
                  title={p.title}
                  detail={`${PLAN_GOAL_LABELS[p.goal]} · ${shortDate(p.startDate)} – ${shortDate(p.raceDate ?? p.endDate)}`}
                  value={p.status === 'active' ? 'Active' : p.status === 'archived' ? 'Archived' : 'Done'}
                  onPress={() => setOpenPlan(openPlan === p.id ? null : p.id)}
                />
                {openPlan === p.id ? (
                  <View style={styles.planActions}>
                    <Button
                      title={p.status === 'active' ? 'Archive' : 'Make active'}
                      variant="secondary"
                      size="md"
                      style={{ flex: 1 }}
                      onPress={async () => {
                        await setPlanStatus(db, bus, p.id, p.status === 'active' ? 'archived' : 'active');
                        setOpenPlan(null);
                      }}
                    />
                    <Button title="Delete" variant="danger" size="md" style={{ flex: 1 }} onPress={() => removePlan(p)} />
                  </View>
                ) : null}
              </View>
            ))
          ) : (
            <ListRow title="No plans yet" detail="Imported plans appear here." />
          )}
          {data?.drafts.map((d) => (
            <View key={d.id}>
              <Divider inset={space.lg} />
              <ListRow
                icon="doc.text.magnifyingglass"
                title={d.planTitle ?? d.draft.plan.title}
                detail={`In review · ${d.verified.length}/${d.draft.workouts.length} checked`}
                onPress={() => router.push({ pathname: '/import/review/[id]', params: { id: d.id } })}
              />
            </View>
          ))}
          <Divider inset={space.lg} />
          <ListRow icon="plus" title="Import a plan" onPress={() => router.push('/import')} />
        </Card>
      </Section>

      <Section title="Connections">
        <StravaCard />
      </Section>

      <Section title="Sync">
        <Card padded={false}>
          <View style={styles.syncRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyMedium">Cloud sync</Text>
              <Text variant="caption" tone="subtle">
                Last synced {ago(sync.lastSyncedAt)}
                {data?.pending ? ` · ${data.pending} pending` : ''}
              </Text>
            </View>
            <Pill label={syncLabel} tone={syncTone} />
          </View>
          {sync.error ? (
            <Text variant="caption" tone="danger" style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
              {sync.error}
            </Text>
          ) : null}
          <Divider inset={space.lg} />
          <ListRow icon="arrow.triangle.2.circlepath" title="Sync now" onPress={() => void sync.syncNow()} chevron={false} />
        </Card>
      </Section>

      <Section>
        <Card padded={false}>
          <ListRow icon="rectangle.portrait.and.arrow.right" title="Sign out" destructive onPress={confirmSignOut} chevron={false} />
        </Card>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  planActions: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.md },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
});
