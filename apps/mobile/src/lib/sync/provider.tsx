import * as Network from 'expo-network';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useChangeBus, useDb } from '../db/provider';
import { supabase } from '../supabase';
import { SyncEngine, type SyncSnapshot } from './engine';

interface SyncContextValue extends SyncSnapshot {
  syncNow(): Promise<void>;
}

const SyncContext = createContext<SyncContextValue | null>(null);

const LOCAL_WRITE_DEBOUNCE_MS = 1500;

/**
 * Syncs on launch, when the app returns to the foreground, when the network
 * comes back, and shortly after any local change.
 */
export function SyncProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const db = useDb();
  const bus = useChangeBus();
  const [engine] = useState(() => new SyncEngine(db, supabase, bus, userId));
  const [snapshot, setSnapshot] = useState<SyncSnapshot>(engine.snapshot);

  useEffect(() => engine.subscribe(setSnapshot), [engine]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let online = true;

    const attempt = () => {
      if (!online) {
        engine.markOffline();
        return;
      }
      void engine.sync();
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
      timer = setTimeout(attempt, LOCAL_WRITE_DEBOUNCE_MS);
    });

    return () => {
      clearTimeout(timer);
      net.remove();
      app.remove();
      local();
    };
  }, [engine, bus]);

  return <SyncContext.Provider value={{ ...snapshot, syncNow: () => engine.sync() }}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync must be used inside SyncProvider');
  return ctx;
}
