import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StravaError, STRAVA_ORANGE } from '@/lib/strava';
import { useSync } from '@/lib/sync/provider';
import { confirm, notify } from '@/ui/dialog';
import { Divider, Icon, ListRow, Touchable } from '@/ui/primitives';
import { Text } from '@/ui/text';
import { radius, space, useColors } from '@/ui/theme';

function ago(iso: string | null): string {
  if (!iso) return 'not yet';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Strava's orange "Connect with Strava" button. */
export function ConnectStravaButton({ compact }: { compact?: boolean }) {
  const sync = useSync();
  const [busy, setBusy] = useState(false);
  return (
    <Touchable
      scaleTo={0.97}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await sync.connectStrava();
        } catch (e) {
          notify('Couldn’t connect Strava', e instanceof StravaError ? e.message : 'Try again in a moment.');
        } finally {
          setBusy(false);
        }
      }}
      style={[styles.connect, { height: compact ? 40 : 48 }]}
      accessibilityLabel="Connect with Strava"
    >
      {busy ? (
        <ActivityIndicator color="#fff" />
      ) : (
        <Text variant="bodyMedium" color="#fff" style={{ fontWeight: '700', letterSpacing: -0.2 }}>
          Connect with Strava
        </Text>
      )}
    </Touchable>
  );
}

/** You tab: the Strava connection and its controls. */
export function StravaCard() {
  const c = useColors();
  const sync = useSync();
  const s = sync.strava;
  const [syncing, setSyncing] = useState(false);

  if (!s?.connected) {
    return (
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={styles.row}>
          <View style={[styles.logo, { backgroundColor: STRAVA_ORANGE }]}>
            <Icon name="figure.run" size={18} color="#fff" weight="semibold" />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyMedium">Strava</Text>
            <Text variant="caption" tone="subtle">
              Runs from your watch tick off sessions by themselves, with splits, heart rate and route.
            </Text>
          </View>
        </View>
        <ConnectStravaButton />
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border, padding: 0, gap: 0 }]}>
      <View style={[styles.row, { padding: space.lg }]}>
        <View style={[styles.logo, { backgroundColor: STRAVA_ORANGE }]}>
          <Icon name="figure.run" size={18} color="#fff" weight="semibold" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyMedium">Strava{s.athleteName ? ` · ${s.athleteName}` : ''}</Text>
          <Text variant="caption" tone="subtle">
            {sync.stravaSyncing || syncing ? 'Checking for new runs…' : `Connected · checked ${ago(s.lastSyncedAt)}`}
          </Text>
        </View>
        <View style={[styles.dot, { backgroundColor: c.success }]} />
      </View>
      <Divider inset={space.lg} />
      <ListRow
        icon="arrow.triangle.2.circlepath"
        title="Check for new runs"
        chevron={false}
        onPress={async () => {
          setSyncing(true);
          try {
            const n = await sync.syncStravaNow();
            notify(n > 0 ? `${n} session${n === 1 ? '' : 's'} marked done` : 'You’re up to date', n > 0 ? 'Matched from your Strava runs.' : undefined);
          } catch (e) {
            notify('Couldn’t reach Strava', e instanceof StravaError ? e.message : undefined);
          } finally {
            setSyncing(false);
          }
        }}
      />
      <Divider inset={space.lg} />
      <ListRow
        icon="xmark"
        title="Disconnect Strava"
        destructive
        chevron={false}
        onPress={async () => {
          const ok = await confirm({
            title: 'Disconnect Strava?',
            message: 'Runs already imported stay in Cadence. New runs stop arriving.',
            confirmLabel: 'Disconnect',
            destructive: true,
          });
          if (!ok) return;
          try {
            await sync.disconnectStrava();
          } catch (e) {
            notify('Couldn’t disconnect', e instanceof StravaError ? e.message : undefined);
          }
        }}
      />
    </View>
  );
}

/** Today: a one-tap prompt while Strava isn't connected. */
export function StravaNudge({ onDismiss }: { onDismiss: () => void }) {
  const c = useColors();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.row}>
        <View style={[styles.logo, { backgroundColor: STRAVA_ORANGE }]}>
          <Icon name="figure.run" size={18} color="#fff" weight="semibold" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyMedium">Track with your watch?</Text>
          <Text variant="caption" tone="subtle">
            Connect Strava and finished runs tick off sessions here automatically.
          </Text>
        </View>
        <Touchable onPress={onDismiss} haptic="selection" accessibilityLabel="Dismiss" style={{ padding: 4 }}>
          <Icon name="xmark" size={14} color={c.textSubtle} />
        </Touchable>
      </View>
      <ConnectStravaButton compact />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md, borderCurve: 'continuous' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  logo: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  connect: { backgroundColor: STRAVA_ORANGE, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderCurve: 'continuous' },
});
