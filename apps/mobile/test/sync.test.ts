import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ChangeBus } from '../src/lib/db/changes';
import { migrateSql } from './migrate-sql';
import { SyncEngine } from '../src/lib/sync/engine';

/** expo-sqlite's async API over node:sqlite, enough for the sync engine. */
function asyncDb(raw: DatabaseSync) {
  return {
    async getAllAsync<T>(sql: string, ...params: unknown[]) {
      return raw.prepare(sql).all(...(params as never[])) as T[];
    },
    async getFirstAsync<T>(sql: string, ...params: unknown[]) {
      return (raw.prepare(sql).get(...(params as never[])) as T | undefined) ?? null;
    },
    async runAsync(sql: string, ...params: unknown[]) {
      return raw.prepare(sql).run(...(params as never[]));
    },
  };
}

type Row = Record<string, unknown>;

/** In-memory stand-in for PostgREST + the sync_guard trigger. */
function fakeServer() {
  const tables = new Map<string, Map<string, Row>>();
  let clock = Date.parse('2026-11-24T00:00:00Z');
  const tick = () => new Date((clock += 1000)).toISOString();
  const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;

  const client = {
    from(name: string) {
      const t = table(name);
      return {
        async upsert(rows: Row[]) {
          for (const r of rows) {
            const old = t.get(r.id as string);
            if (old && Date.parse(r.updated_at as string) < Date.parse(old.updated_at as string)) continue; // LWW
            t.set(r.id as string, { ...old, ...r, server_updated_at: tick() });
          }
          return { error: null };
        },
        select() {
          const filters: ((r: Row) => boolean)[] = [];
          let limit = Infinity;
          const q = {
            eq(col: string, v: unknown) {
              filters.push((r) => r[col] === v);
              return q;
            },
            gt(col: string, v: string) {
              filters.push((r) => Date.parse(r[col] as string) > Date.parse(v));
              return q;
            },
            order() {
              return q;
            },
            limit(n: number) {
              limit = n;
              return q;
            },
            then(resolve: (v: { data: Row[]; error: null }) => void) {
              const data = [...t.values()]
                .filter((r) => filters.every((f) => f(r)))
                .sort((a, b) => Date.parse(a.server_updated_at as string) - Date.parse(b.server_updated_at as string))
                .slice(0, limit);
              resolve({ data: structuredClone(data), error: null });
            },
          };
          return q;
        },
      };
    },
  };
  return { client, table, tick };
}

const USER = 'u1';
const PLAN = { id: 'p1', user_id: USER, import_id: null, title: 'Half', goal: 'half_marathon', distance_unit: 'mi', start_date: '2026-12-14', end_date: '2027-04-04', race_date: '2027-04-03', week_count: 16, status: 'active', source: 'runna-plan-overview', created_at: '2026-11-24T10:00:00.000Z', deleted_at: null };

function insertLocalWorkout(raw: DatabaseSync, id: string, updatedAt: string, title = 'Easy Run') {
  raw.prepare(
    `INSERT INTO workouts (id, user_id, plan_id, week_number, day_of_week, scheduled_date, original_date, type, title, raw_title, distance_m, distance_value, distance_unit, structure, status, source, created_at, updated_at, dirty)
     VALUES (?, ?, 'p1', 1, 1, '2026-12-14', '2026-12-14', 'easy', ?, ?, 7242.048, 4.5, 'mi', ?, 'planned', '{"page":1}', ?, ?, 1)`,
  ).run(id, USER, title, title, JSON.stringify({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 4.5, unit: 'mi' } }), updatedAt, updatedAt);
}

describe('SyncEngine', () => {
  let raw: DatabaseSync;
  let server: ReturnType<typeof fakeServer>;
  let engine: SyncEngine;

  beforeEach(() => {
    raw = new DatabaseSync(':memory:');
    raw.exec(migrateSql());
    server = fakeServer();
    engine = new SyncEngine(asyncDb(raw) as never, server.client as never, new ChangeBus(), USER);
    raw.prepare(
      `INSERT INTO plans (id, user_id, import_id, title, goal, distance_unit, start_date, end_date, race_date, week_count, status, source, created_at, updated_at, dirty)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(PLAN.id, USER, PLAN.title, PLAN.goal, PLAN.distance_unit, PLAN.start_date, PLAN.end_date, PLAN.race_date, PLAN.week_count, PLAN.status, PLAN.source, PLAN.created_at, '2026-11-24T10:00:00.000Z');
  });

  it('pushes dirty rows with parsed JSON and clears the dirty flag', async () => {
    insertLocalWorkout(raw, 'w1', '2026-11-24T10:00:00.000Z');
    await engine.sync();
    expect(engine.snapshot.phase).toBe('idle');
    const remote = server.table('workouts').get('w1')!;
    expect(remote.structure).toEqual({ kind: 'goal', activity: 'running', location: 'outdoor', goal: { type: 'distance', value: 4.5, unit: 'mi' } });
    expect(remote.source).toEqual({ page: 1 });
    expect(remote).not.toHaveProperty('dirty');
    expect(server.table('plans').get('p1')).toMatchObject({ title: 'Half' });
    expect(raw.prepare(`SELECT dirty FROM workouts WHERE id = 'w1'`).get()).toEqual({ dirty: 0 });
  });

  it('pulls rows changed on another device', async () => {
    insertLocalWorkout(raw, 'w1', '2026-11-24T10:00:00.000Z');
    await engine.sync();
    const r = server.table('workouts').get('w1')!;
    server.table('workouts').set('w1', { ...r, status: 'completed', updated_at: '2026-11-25T08:00:00.000Z', server_updated_at: server.tick() });
    await engine.sync();
    expect(raw.prepare(`SELECT status, dirty FROM workouts WHERE id = 'w1'`).get()).toEqual({ status: 'completed', dirty: 0 });
  });

  it('keeps a newer offline edit over an older server version, then pushes it', async () => {
    insertLocalWorkout(raw, 'w1', '2026-11-24T10:00:00.000Z');
    await engine.sync();
    // Server copy changed earlier (e.g. another device at 11:00)...
    const r = server.table('workouts').get('w1')!;
    server.table('workouts').set('w1', { ...r, title: 'Server title', updated_at: '2026-11-24T11:00:00.000Z', server_updated_at: server.tick() });
    // ...while this device, offline, edited at 12:00.
    raw.prepare(`UPDATE workouts SET title = 'Local title', updated_at = '2026-11-24T12:00:00.000Z', dirty = 1 WHERE id = 'w1'`).run();
    await engine.sync();
    expect(server.table('workouts').get('w1')!.title).toBe('Local title');
    expect(raw.prepare(`SELECT title, dirty FROM workouts WHERE id = 'w1'`).get()).toEqual({ title: 'Local title', dirty: 0 });
  });

  it('accepts a newer server version over an older local edit', async () => {
    insertLocalWorkout(raw, 'w1', '2026-11-24T10:00:00.000Z');
    await engine.sync();
    raw.prepare(`UPDATE workouts SET title = 'Old local', updated_at = '2026-11-24T11:00:00.000Z', dirty = 1 WHERE id = 'w1'`).run();
    const r = server.table('workouts').get('w1')!;
    server.table('workouts').set('w1', { ...r, title: 'Newer server', updated_at: '2026-11-24T13:00:00.000Z', server_updated_at: server.tick() });
    await engine.sync();
    expect(server.table('workouts').get('w1')!.title).toBe('Newer server');
    expect(raw.prepare(`SELECT title FROM workouts WHERE id = 'w1'`).get()).toEqual({ title: 'Newer server' });
  });

  it('pages through more rows than one request returns', async () => {
    for (let i = 0; i < 1203; i++) {
      server.table('workouts').set(`r${i}`, { ...JSON.parse(JSON.stringify({ id: `r${i}` })), user_id: USER, plan_id: 'p1', week_number: 1, day_of_week: 1, scheduled_date: '2026-12-14', original_date: '2026-12-14', type: 'easy', title: `W${i}`, raw_title: `W${i}`, structure: {}, source: {}, status: 'planned', created_at: '2026-11-24T00:00:00Z', updated_at: '2026-11-24T00:00:00Z', server_updated_at: server.tick() });
    }
    await engine.sync();
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM workouts`).get()).toEqual({ n: 1203 });
  });
});

import { normaliseCalendarUrl, redactUrl, scrubSecret } from '../src/lib/import/calendar-url';

describe('private calendar link handling', () => {
  const url = 'https://cal.example.com/feeds/abc123secret456/runna.ics';
  it('normalises webcal and rejects plain http', () => {
    expect(normaliseCalendarUrl(' webcal://cal.example.com/x.ics ')).toBe('https://cal.example.com/x.ics');
    expect(() => normaliseCalendarUrl('http://cal.example.com/x.ics')).toThrow(/https/);
    expect(() => normaliseCalendarUrl('not a link')).toThrow();
  });
  it('redacts the link for display', () => {
    expect(redactUrl(url)).toBe('cal.example.com/…a.ics');
    expect(redactUrl(url)).not.toContain('abc123secret456');
  });
  it('scrubs every copy of the link from feed text', () => {
    const text = `X-ORIGINAL-URL:${url}\nURL:webcal://cal.example.com/feeds/abc123secret456/runna.ics\nNOTE:cal.example.com/feeds/abc123secret456/runna.ics`;
    expect(scrubSecret(text, url)).not.toContain('abc123secret456');
  });
});

describe('workout details round-trip through sync', () => {
  it('pushes calendar details as JSON and keeps provenance columns', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(migrateSql());
    const server = fakeServer();
    const engine = new SyncEngine(asyncDb(raw) as never, server.client as never, new ChangeBus(), USER);
    raw.prepare(
      `INSERT INTO plans (id, user_id, title, goal, distance_unit, start_date, end_date, week_count, status, source, created_at, updated_at, dirty)
       VALUES ('p1', ?, 'Half', 'half_marathon', 'mi', '2026-12-14', '2027-04-04', 16, 'active', 'runna-plan-overview+calendar', ?, ?, 1)`,
    ).run(USER, '2026-11-24T10:00:00.000Z', '2026-11-24T10:00:00.000Z');
    insertLocalWorkout(raw, 'w1', '2026-11-24T10:00:00.000Z');
    const details = { ics: { uid: 'UPCOMING_PLAN_WORKOUT-1', rawDescription: 'Tempo • 5.5mi…' }, match: { status: 'matched', reasons: ['same date'], candidates: [] } };
    raw.prepare(`UPDATE workouts SET runna_uid = ?, structure_origin = 'runna-ics', details = ? WHERE id = 'w1'`).run('UPCOMING_PLAN_WORKOUT-1', JSON.stringify(details));
    await engine.sync();
    expect(server.table('workouts').get('w1')).toMatchObject({ runna_uid: 'UPCOMING_PLAN_WORKOUT-1', structure_origin: 'runna-ics', details });
  });
});
