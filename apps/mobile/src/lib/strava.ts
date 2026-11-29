import { FunctionsHttpError } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/**
 * Strava connection, through the `strava` edge function. The app never sees
 * Strava tokens: it asks the server to connect, sync, or disconnect, and new
 * runs arrive in `activities` through the normal sync.
 */

export interface StravaStatus {
  connected: boolean;
  athleteName: string | null;
  lastSyncedAt: string | null;
  /** When the app last asked the server for this. */
  checkedAt: string;
}

export class StravaError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const NATIVE_RETURN = 'cadence://strava-connected';

async function call<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`strava/${action}`, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const b = (await error.context.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (error.context.status === 404 && !b?.error) {
        throw new StravaError('Strava isn’t set up on the server yet. Deploy the strava function (pnpm functions:deploy).', 'not_deployed');
      }
      throw new StravaError(b?.message ?? 'Strava isn’t available right now.', b?.error ?? 'error');
    }
    throw new StravaError('You’re offline. Strava will sync when you’re back online.', 'offline');
  }
  return data as T;
}

const KEY = 'strava_status';

export async function cachedStatus(db: SQLiteDatabase): Promise<StravaStatus | null> {
  const r = await db.getFirstAsync<{ value: string }>(`SELECT value FROM sync_state WHERE key = ?`, KEY);
  if (!r) return null;
  try {
    return JSON.parse(r.value) as StravaStatus;
  } catch {
    return null;
  }
}

async function cache(db: SQLiteDatabase, s: StravaStatus): Promise<StravaStatus> {
  await db.runAsync(`INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)`, KEY, JSON.stringify(s));
  return s;
}

export async function fetchStatus(db: SQLiteDatabase): Promise<StravaStatus> {
  const s = await call<Omit<StravaStatus, 'checkedAt'>>('status');
  return cache(db, { ...s, checkedAt: new Date().toISOString() });
}

/** Imports new runs on the server. Returns how many were new. */
export async function syncStrava(db: SQLiteDatabase): Promise<number> {
  try {
    const r = await call<{ imported: number }>('sync');
    const prev = await cachedStatus(db);
    await cache(db, { connected: true, athleteName: prev?.athleteName ?? null, lastSyncedAt: new Date().toISOString(), checkedAt: new Date().toISOString() });
    return r.imported;
  } catch (e) {
    if (e instanceof StravaError && (e.code === 'not_connected' || e.code === 'reconnect')) {
      await cache(db, { connected: false, athleteName: null, lastSyncedAt: null, checkedAt: new Date().toISOString() });
    }
    throw e;
  }
}

/**
 * Sends the runner to Strava's consent page. On the web the page navigates
 * away and comes back to /strava-connected; on iPhone it opens a sheet.
 * Resolves true if (as far as this side can tell) the connection succeeded.
 */
export async function connectStrava(): Promise<boolean> {
  if (Platform.OS === 'web') {
    const { url } = await call<{ url: string }>('connect');
    window.location.assign(url);
    return new Promise(() => undefined);
  }
  const { url } = await call<{ url: string }>('connect', { returnTo: NATIVE_RETURN });
  const res = await WebBrowser.openAuthSessionAsync(url, NATIVE_RETURN);
  return res.type === 'success' && res.url.includes('strava=connected');
}

export async function disconnectStrava(db: SQLiteDatabase): Promise<void> {
  await call('disconnect');
  await cache(db, { connected: false, athleteName: null, lastSyncedAt: null, checkedAt: new Date().toISOString() });
}

/**
 * Set by the page Strava returns to, so the next sync re-checks the connection
 * at once instead of waiting for the cached status to expire.
 */
let returned = false;
const RETURN_KEY = 'cadence.strava.returned';

export function noteStravaReturn(): void {
  returned = true;
  try {
    globalThis.localStorage?.setItem(RETURN_KEY, '1');
  } catch {
    // storage unavailable; the in-memory flag still works in this tab
  }
}

export function takeStravaReturn(): boolean {
  let r = returned;
  returned = false;
  try {
    if (globalThis.localStorage?.getItem(RETURN_KEY)) {
      r = true;
      globalThis.localStorage.removeItem(RETURN_KEY);
    }
  } catch {
    // ignore
  }
  return r;
}

export function stravaActivityUrl(externalId: string): string {
  return `https://www.strava.com/activities/${externalId}`;
}

export const STRAVA_ORANGE = '#FC5200';
