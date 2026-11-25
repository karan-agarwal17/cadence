import * as Network from 'expo-network';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { autoMatchActivities } from '../db/activities';
import { useChangeBus, useDb } from '../db/provider';
import { cachedStatus, connectStrava, disconnectStrava, fetchStatus, syncStrava, takeStravaReturn, type StravaStatus } from '../strava';
import { supabase } from '../supabase';
import { SyncEngine, type SyncSnapshot } from './engine';

interface SyncContextValue extends SyncSnapshot {
  syncNow(): Promise<void>;
  strava: StravaStatus | null;
  stravaSyncing: boolean;
  /** Imports new Strava runs now (ignores the throttle). Returns sessions marked done. */
  syncStravaNow(): Promise<number>;
  connectStrava(): Promise<void>;
  disconnectStrava(): Promise<void>;
}

const SyncContext = createContext<SyncContextValue | null>(null);

const LOCAL_WRITE_DEBOUNCE_MS = 1500;
/** How often opening the app re-checks Strava. The webhook usually gets there first. */
const STRAVA_SYNC_EVERY_MS = 5 * 60_000;
const STRAVA_STATUS_EVERY_MS = 2 * 60_000;

/**
 * Syncs on launch, when the app returns to the foreground, when the network
 * comes back, and shortly after any local change.
 */
export function SyncProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const db = useDb();
  const bus = useChangeBus();
  const [engine] = useState(() => new SyncEngine(db, supabase, bus, userId));
  const [snapshot, setSnapshot] = useState<SyncSnapshot>(engine.snapshot);
  const [strava, setStrava] = useState<StravaStatus | null>(null);
  const [stravaSyncing, setStravaSyncing] = useState(false);
  const [runner] = useState(() => {
    let lastStravaSync = 0;
    let inFlight: Promise<number> | null = null;
    /** Pulls Supabase, then links any new runs to sessions (which pushes on the next debounce). */
    const syncAll = async () => {
      await engine.sync();
      if (engine.snapshot.phase === 'idle') await autoMatchActivities(db, bus).catch(() => 0);
    };
    const stravaThenSync = (force: boolean): Promise<number> => {
      if (inFlight) return inFlight;
      inFlight = (async () => {
        let status = await cachedStatus(db);
        setStrava(status);
        if (force || !status || Date.now() - Date.parse(status.checkedAt) > STRAVA_STATUS_EVERY_MS) {
          // Unreachable (offline, or Strava not set up on the server): keep what we knew.
          status = await fetchStatus(db).catch(() => status ?? { connected: false, athleteName: null, lastSyncedAt: null, checkedAt: new Date().toISOString() });
          setStrava(status);
        }
        let matched = 0;
        if (status?.connected && (force || Date.now() - lastStravaSync > STRAVA_SYNC_EVERY_MS)) {
          lastStravaSync = Date.now();
          setStravaSyncing(true);
          try {
            await syncStrava(db);
          } catch (e) {
            if (force) throw e;
          } finally {
            setStravaSyncing(false);
            setStrava(await cachedStatus(db));
          }
        }
        const before = await countDone();
        await syncAll();
        matched = (await countDone()) - before;
        return Math.max(0, matched);
      })().finally(() => {
        inFlight = null;
      });
      return inFlight;
    };
    const countDone = async () => (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM workouts WHERE status = 'completed' AND deleted_at IS NULL`))?.n ?? 0;
    return { syncAll, stravaThenSync };
  });

  useEffect(() => engine.subscribe(setSnapshot), [engine]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let online = true;

    const attempt = () => {
      if (!online) {
        engine.markOffline();
        return;
      }
      void runner.stravaThenSync(takeStravaReturn()).catch(() => undefined);
    };

    void engine.loadState().then(async () => {
      const state = await Network.getNetworkStateAsync();
      online = state.isConnected !== false && state.isInternetReachable !== false;
      attempt();
    });

    const net = Network.addNetworkStateListener((state) => {
      const next = state.isConnected !== false && state.isInternetReachable !== false;
      const cameBack = next && !online;
      online = next;
      if (cameBack) attempt();
      else if (!next) engine.markOffline();
    });
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') attempt();
    });
    const local = bus.onLocalWrite(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (online) void engine.sync();
        else engine.markOffline();
      }, LOCAL_WRITE_DEBOUNCE_MS);
    });

    return () => {
      clearTimeout(timer);
      net.remove();
      app.remove();
      local();
    };
  }, [engine, bus, runner]);

  const value: SyncContextValue = {
    ...snapshot,
    syncNow: () => runner.syncAll(),
    strava,
    stravaSyncing,
    syncStravaNow: () => runner.stravaThenSync(true),
    connectStrava: async () => {
      const ok = await connectStrava();
      if (ok) await runner.stravaThenSync(true);
    },
    disconnectStrava: async () => {
      await disconnectStrava(db);
      setStrava(await cachedStatus(db));
    },
  };

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync must be used inside SyncProvider');
  return ctx;
}
