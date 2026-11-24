import { IcsFormatError, parseRunnaCalendar, type ParsedCalendar } from '@cadence/core';
import * as DocumentPicker from 'expo-document-picker';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { readText } from '../platform/files';
import { supabase } from '../supabase';
import { CalendarError, normaliseCalendarUrl, redactUrl, scrubSecret } from './calendar-url';

/**
 * Web version of the calendar input.
 *
 * Browsers can't download Runna's feed directly (it doesn't allow cross-origin
 * requests), so the link goes over HTTPS to the `fetch-calendar` function. That
 * function downloads the feed and returns it, and never logs or stores the link.
 * Browsers have no Keychain, so the link is never remembered here.
 */

export { CalendarError, normaliseCalendarUrl, redactUrl, scrubSecret };

export const canRememberCalendarLink = false;

const MAX_BYTES = 5 * 1024 * 1024;

export async function getSavedCalendarUrl(_userId: string): Promise<string | null> {
  return null;
}

export async function saveCalendarUrl(_userId: string, _url: string): Promise<void> {
  // Deliberately not stored in the browser.
}

export async function forgetCalendarUrl(_userId: string): Promise<void> {}

function parse(text: string, label: string): { parsed: ParsedCalendar; label: string } {
  try {
    const parsed = parseRunnaCalendar(text);
    if (parsed.workouts.length === 0) throw new CalendarError('The calendar has no workouts in it.');
    return { parsed, label };
  } catch (e) {
    if (e instanceof IcsFormatError) throw new CalendarError("That file isn't a calendar (.ics) file.");
    throw e;
  }
}

export async function fetchCalendar(url: string): Promise<{ parsed: ParsedCalendar; label: string; fetchedAt: string }> {
  const target = normaliseCalendarUrl(url);
  const { data, error } = await supabase.functions.invoke('fetch-calendar', { body: { url: target } });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = (await error.context.json().catch(() => null)) as { message?: string } | null;
      throw new CalendarError(body?.message ?? "Couldn't download the calendar.");
    }
    throw new CalendarError("Couldn't reach the server. Check your connection.");
  }
  const text = typeof data === 'string' ? data : String((data as { ics?: string })?.ics ?? '');
  if (text.length > MAX_BYTES) throw new CalendarError('The calendar is unexpectedly large.');
  const fetchedAt = new Date().toISOString();
  return { ...parse(scrubSecret(text.replace(/\r?\n[ \t]/g, ''), target), `Calendar link (${redactUrl(target)}), downloaded ${fetchedAt.slice(0, 10)}`), fetchedAt };
}

export async function pickCalendarFile(): Promise<{ parsed: ParsedCalendar; label: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: ['text/calendar', '.ics', 'text/plain'], copyToCacheDirectory: false });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  if ((asset.size ?? 0) > MAX_BYTES) throw new CalendarError('The file is unexpectedly large.');
  const text = await readText({ uri: asset.uri, name: asset.name, size: asset.size ?? null, webFile: asset.file });
  return parse(text, asset.name);
}
