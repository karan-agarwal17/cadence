import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Local database: the app's source of truth. The UI reads and writes only
 * here; the sync engine copies changes to and from Supabase.
 *
 * Synced tables mirror the Postgres schema and add `dirty` (1 = local change
 * not yet pushed). JSON columns are stored as TEXT; booleans as 0/1.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT,
    display_name TEXT,
    distance_unit TEXT NOT NULL DEFAULT 'mi',
    week_starts_on INTEGER NOT NULL DEFAULT 1,
    voice_cues INTEGER NOT NULL DEFAULT 1,
    haptics INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    server_updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE plans (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    import_id TEXT,
    title TEXT NOT NULL,
    goal TEXT NOT NULL,
    distance_unit TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    race_date TEXT,
    week_count INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    server_updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE workouts (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    week_number INTEGER NOT NULL,
    day_of_week INTEGER NOT NULL,
    scheduled_date TEXT NOT NULL,
    original_date TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    raw_title TEXT NOT NULL,
    distance_m REAL,
    distance_value REAL,
    distance_unit TEXT,
    structure TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'planned',
    completed_at TEXT,
    source TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    server_updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX workouts_plan_date ON workouts (plan_id, scheduled_date);
  CREATE INDEX workouts_date ON workouts (scheduled_date);

  CREATE TABLE activities (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    workout_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    moving_seconds INTEGER NOT NULL,
    distance_m REAL NOT NULL,
    source TEXT NOT NULL,
    step_results TEXT NOT NULL DEFAULT '[]',
    splits TEXT NOT NULL DEFAULT '[]',
    route_polyline TEXT,
    perceived_effort INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    server_updated_at TEXT,
    deleted_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 0
  );

  -- Local only: imports in review. Never synced.
  CREATE TABLE import_drafts (
    id TEXT PRIMARY KEY NOT NULL,
    file_name TEXT NOT NULL,
    draft TEXT NOT NULL,
    verified TEXT NOT NULL DEFAULT '[]',
    plan_title TEXT,
    previous_import_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE sync_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
  `,
  // v2: Runna calendar details (mirrors supabase migration 20261125000000).
  `
  ALTER TABLE workouts ADD COLUMN runna_uid TEXT;
  ALTER TABLE workouts ADD COLUMN structure_origin TEXT NOT NULL DEFAULT 'runna-pdf';
  ALTER TABLE workouts ADD COLUMN details TEXT;
  `,
  // v3: Strava imports and run details (mirrors supabase migration 20261126000000).
  `
  ALTER TABLE activities ADD COLUMN external_id TEXT;
  ALTER TABLE activities ADD COLUMN name TEXT;
  ALTER TABLE activities ADD COLUMN sport TEXT;
  ALTER TABLE activities ADD COLUMN local_date TEXT;
  ALTER TABLE activities ADD COLUMN elevation_gain_m REAL;
  ALTER TABLE activities ADD COLUMN average_heartrate REAL;
  ALTER TABLE activities ADD COLUMN max_heartrate REAL;
  ALTER TABLE activities ADD COLUMN laps TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE activities ADD COLUMN match_checked_at TEXT;
  CREATE INDEX activities_workout ON activities (workout_id);
  CREATE INDEX activities_date ON activities (local_date);
  `,
];

export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if (!row) throw new Error('Could not read the database schema version');
  const current = row.user_version;
  if (current > MIGRATIONS.length) throw new Error('Database schema is newer than this app version');
  if (current === MIGRATIONS.length) return;
  await db.withTransactionAsync(async () => {
    for (let v = current; v < MIGRATIONS.length; v++) {
      await db.execAsync(MIGRATIONS[v]!);
    }
    await db.execAsync(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
}
