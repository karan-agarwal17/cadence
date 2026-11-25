import { createClient } from '@supabase/supabase-js';
import type { ActivityRow } from '../_shared/core/strava/map.ts';
import { handleStrava, type Connection, type Store } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CLIENT_ID = Deno.env.get('STRAVA_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('STRAVA_CLIENT_SECRET') ?? '';

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const store: Store = {
  async getByUser(userId) {
    const { data, error } = await admin.from('strava_connections').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data as Connection | null;
  },
  async getByAthlete(athleteId) {
    const { data, error } = await admin.from('strava_connections').select('*').eq('athlete_id', athleteId).maybeSingle();
    if (error) throw error;
    return data as Connection | null;
  },
  async save(conn) {
    // A Strava athlete belongs to one Cadence account at a time.
    await admin.from('strava_connections').delete().eq('athlete_id', conn.athlete_id).neq('user_id', conn.user_id);
    const { error } = await admin.from('strava_connections').upsert({ ...conn, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) throw error;
  },
  async remove(userId) {
    const { error } = await admin.from('strava_connections').delete().eq('user_id', userId);
    if (error) throw error;
  },
  async existingExternalIds(userId, ids) {
    const out = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await admin
        .from('activities')
        .select('external_id')
        .eq('user_id', userId)
        .eq('source', 'strava')
        .in('external_id', ids.slice(i, i + 200));
      if (error) throw error;
      for (const r of data ?? []) out.add(r.external_id as string);
    }
    return out;
  },
  async insertActivities(rows: ActivityRow[]) {
    const { data, error } = await admin
      .from('activities')
      .upsert(rows, { onConflict: 'user_id,source,external_id', ignoreDuplicates: true })
      .select('id');
    if (error) throw error;
    return data?.length ?? 0;
  },
  async markSynced(userId, at) {
    const { error } = await admin.from('strava_connections').update({ last_synced_at: at, updated_at: at }).eq('user_id', userId);
    if (error) throw error;
  },
};

Deno.serve((req) => {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    return new Response(JSON.stringify({ error: 'not_configured', message: 'Strava isn’t set up on the server yet.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' },
    });
  }
  return handleStrava(req, {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    functionUrl: `${SUPABASE_URL}/functions/v1/strava`,
    async getUserId(r) {
      const token = (r.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!token) return null;
      const { data, error } = await admin.auth.getUser(token);
      return error ? null : (data.user?.id ?? null);
    },
    store,
    fetch: (url, init) => fetch(url, init),
    now: () => new Date(),
    // deno-lint-ignore no-explicit-any
    background: (p) => (globalThis as any).EdgeRuntime?.waitUntil?.(p) ?? p,
  });
});
