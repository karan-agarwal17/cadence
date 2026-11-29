import type { SupabaseClient } from '@supabase/supabase-js';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { ChangeBus, TableName } from '../db/changes';

/**
 * Two-way sync between the local SQLite store and Supabase.
 *
 *  push: rows with dirty = 1 are upserted (parents before children). The
 *        server keeps whichever version has the newer `updated_at`.
 *  pull: rows changed on the server since the last cursor are merged. A local
 *        row with unpushed, newer changes is kept.
 *
 * Runs are serialised; a request during a run schedules one more run.
 */

interface TableSpec {
  name: Extract<TableName, 'profiles' | 'plans' | 'workouts' | 'activities'>;
  columns: string[];
  json: string[];
  bool: string[];
  /** Columns the server computes and must not receive. */
  serverOnly: string[];
}

const COMMON = ['created_at', 'updated_at', 'server_updated_at', 'deleted_at'];

export const TABLES: TableSpec[] = [
  {
    name: 'profiles',
    columns: ['id', 'user_id', 'display_name', 'distance_unit', 'week_starts_on', 'voice_cues', 'haptics', ...COMMON],
    json: [],
    bool: ['voice_cues', 'haptics'],
    serverOnly: ['user_id', 'server_updated_at'],
  },
  {
    name: 'plans',
    columns: ['id', 'user_id', 'import_id', 'title', 'goal', 'distance_unit', 'start_date', 'end_date', 'race_date', 'week_count', 'status', 'source', ...COMMON],
    json: [],
    bool: [],
    serverOnly: ['server_updated_at'],
  },
  {
    name: 'workouts',
    columns: [
      'id', 'user_id', 'plan_id', 'week_number', 'day_of_week', 'scheduled_date', 'original_date', 'type', 'title', 'raw_title',
      'distance_m', 'distance_value', 'distance_unit', 'structure', 'notes', 'status', 'completed_at', 'source',
      'runna_uid', 'structure_origin', 'details', ...COMMON,
    ],
    json: ['structure', 'source', 'details'],
    bool: [],
    serverOnly: ['server_updated_at'],
  },
  {
    name: 'activities',
    columns: [
      'id', 'user_id', 'workout_id', 'started_at', 'ended_at', 'moving_seconds', 'distance_m', 'source', 'step_results', 'splits',
      'route_polyline', 'perceived_effort', 'notes', 'external_id', 'name', 'sport', 'local_date', 'elevation_gain_m',
      'average_heartrate', 'max_heartrate', 'laps', 'match_checked_at', ...COMMON,
    ],
    json: ['step_results', 'splits', 'laps'],
    bool: [],
    serverOnly: ['server_updated_at'],
  },
];

const PAGE = 500;
const PUSH_BATCH = 200;
/** Re-read a small window behind the cursor in case of concurrent commits. */
const CURSOR_OVERLAP_MS = 5_000;

type Row = Record<string, unknown>;

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncSnapshot {
  phase: SyncPhase;
  lastSyncedAt: string | null;
  error: string | null;
}

function toRemote(spec: TableSpec, local: Row): Row {
  const out: Row = {};
  for (const col of spec.columns) {
    if (spec.serverOnly.includes(col)) continue;
    let v = local[col];
    if (spec.json.includes(col) && typeof v === 'string') v = JSON.parse(v);
    if (spec.bool.includes(col)) v = v === 1 || v === true;
    out[col] = v ?? null;
  }
  return out;
}

function toLocal(spec: TableSpec, remote: Row): (string | number | null)[] {
  return spec.columns.map((col) => {
    const v = remote[col];
    if (v === undefined || v === null) return null;
    if (spec.json.includes(col)) return JSON.stringify(v);
    if (spec.bool.includes(col)) return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'string') return v;
    return String(v);
  });
}

export class SyncEngine {
  private running: Promise<void> | null = null;
  private again = false;
  private listeners = new Set<(s: SyncSnapshot) => void>();
  snapshot: SyncSnapshot = { phase: 'idle', lastSyncedAt: null, error: null };

  constructor(
    private db: SQLiteDatabase,
    private supabase: SupabaseClient,
    private bus: ChangeBus,
    private userId: string,
  ) {}

  subscribe(listener: (s: SyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l(this.snapshot));
  }

  async loadState(): Promise<void> {
    const r = await this.db.getFirstAsync<{ value: string }>(`SELECT value FROM sync_state WHERE key = 'last_synced_at'`);
    this.set({ lastSyncedAt: r?.value ?? null });
  }

  markOffline(): void {
    if (this.snapshot.phase !== 'syncing') this.set({ phase: 'offline' });
  }

  /** Runs a sync now, or once more after the current run finishes. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.runOnce();
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(): Promise<void> {
    this.set({ phase: 'syncing', error: null });
    try {
      for (const spec of TABLES) await this.push(spec);
      const changed: TableName[] = [];
      for (const spec of TABLES) {
        if (await this.pull(spec)) changed.push(spec.name);
      }
      const ts = new Date().toISOString();
      await this.db.runAsync(`INSERT OR REPLACE INTO sync_state (key, value) VALUES ('last_synced_at', ?)`, ts);
      this.set({ phase: 'idle', lastSyncedAt: ts });
      // Pushed rows changed their dirty flag; pulled rows changed content.
      this.bus.emit([...new Set<TableName>([...changed, 'profiles', 'plans', 'workouts', 'activities'])]);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const offline = /network|fetch|timed out|offline/i.test(message);
      // The app was updated before the cloud database was: say so plainly.
      const outdated = /column .* does not exist|relation .* does not exist|schema cache/i.test(message);
      const shown = outdated ? 'The cloud database needs an update. Run `supabase db push`; your data is safe on this device until then.' : message;
      this.set({ phase: offline ? 'offline' : 'error', error: offline ? null : shown });
    }
  }

  private async push(spec: TableSpec): Promise<void> {
    const rows = await this.db.getAllAsync<Row>(`SELECT * FROM ${spec.name} WHERE dirty = 1`);
    for (let i = 0; i < rows.length; i += PUSH_BATCH) {
      const batch = rows.slice(i, i + PUSH_BATCH);
      const payload = batch.map((r) => toRemote(spec, r));
      const { error } = await this.supabase.from(spec.name).upsert(payload, { onConflict: 'id' });
      if (error) throw new Error(`${spec.name}: ${error.message}`);
      // Clear dirty only if the row wasn't edited again while we were pushing.
      for (const r of batch) {
        await this.db.runAsync(`UPDATE ${spec.name} SET dirty = 0 WHERE id = ? AND updated_at = ?`, r.id as string, r.updated_at as string);
      }
    }
  }

  private async pull(spec: TableSpec): Promise<boolean> {
    const key = `cursor:${spec.name}`;
    const stored = await this.db.getFirstAsync<{ value: string }>(`SELECT value FROM sync_state WHERE key = ?`, key);
    let cursor = stored?.value ?? '1970-01-01T00:00:00.000Z';
    let changed = false;
    // First page re-reads a small window behind the cursor; later pages continue strictly after the last row.
    let since = new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString();
    for (;;) {
      const ownerColumn = spec.name === 'profiles' ? 'id' : 'user_id';
      const { data, error } = await this.supabase
        .from(spec.name)
        .select(spec.columns.join(','))
        .eq(ownerColumn, this.userId)
        .gt('server_updated_at', since)
        .order('server_updated_at', { ascending: true })
        .limit(PAGE);
      if (error) throw new Error(`${spec.name}: ${error.message}`);
      const rows = (data ?? []) as unknown as Row[];
      let newest = cursor;
      for (const remote of rows) {
        const local = await this.db.getFirstAsync<{ dirty: number; updated_at: string }>(
          `SELECT dirty, updated_at FROM ${spec.name} WHERE id = ?`,
          remote.id as string,
        );
        const keepLocal = local && local.dirty === 1 && Date.parse(local.updated_at) > Date.parse(String(remote.updated_at));
        if (!keepLocal) {
          const cols = spec.columns;
          await this.db.runAsync(
            `INSERT OR REPLACE INTO ${spec.name} (${cols.join(', ')}, dirty) VALUES (${cols.map(() => '?').join(', ')}, 0)`,
            ...toLocal(spec, remote),
          );
          changed = true;
        }
        const s = String(remote.server_updated_at);
        if (Date.parse(s) > Date.parse(newest)) newest = s;
      }
      if (newest !== cursor) {
        cursor = newest;
        await this.db.runAsync(`INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)`, key, cursor);
      }
      if (rows.length < PAGE) break;
      since = String(rows[rows.length - 1]!.server_updated_at);
    }
    return changed;
  }
}
