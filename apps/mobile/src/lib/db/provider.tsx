import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChangeBus, type TableName } from './changes';
import { migrate } from './schema';

const BusContext = createContext<ChangeBus | null>(null);

/**
 * One database file per account, so accounts never share local data and a
 * user's unsynced changes survive signing out and back in.
 */
export function DatabaseProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [bus] = useState(() => new ChangeBus());
  return (
    <SQLiteProvider databaseName={`cadence-${userId}.db`} onInit={migrate}>
      <BusContext.Provider value={bus}>{children}</BusContext.Provider>
    </SQLiteProvider>
  );
}

export function useDb(): SQLiteDatabase {
  return useSQLiteContext();
}

export function useChangeBus(): ChangeBus {
  const bus = useContext(BusContext);
  if (!bus) throw new Error('useChangeBus must be used inside DatabaseProvider');
  return bus;
}

/**
 * Runs `load` now and again whenever one of `tables` changes.
 * `deps` should list the inputs `load` closes over.
 */
export function useLiveQuery<T>(load: (db: SQLiteDatabase) => Promise<T>, tables: TableName[], deps: unknown[]): { data: T | undefined; error: Error | null; loading: boolean } {
  const db = useDb();
  const bus = useChangeBus();
  const [state, setState] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  const loadRef = useRef(load);
  useLayoutEffect(() => {
    loadRef.current = load;
  });
  const key = tables.join(',');

  useEffect(() => {
    let active = true;
    let seq = 0;
    const run = () => {
      const mine = ++seq;
      loadRef
        .current(db)
        .then((data) => {
          if (active && mine === seq) setState({ data, error: null, loading: false });
        })
        .catch((error: Error) => {
          if (active && mine === seq) setState((s) => ({ data: s.data, error, loading: false }));
        });
    };
    run();
    const watched = new Set(key.split(',') as TableName[]);
    const unsubscribe = bus.subscribe((changed) => {
      for (const t of changed) {
        if (watched.has(t)) {
          run();
          return;
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, bus, key, ...deps]);

  return state;
}
