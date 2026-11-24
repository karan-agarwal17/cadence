import { IcsFormatError, parseRunnaCalendar, type ParsedCalendar } from '@cadence/core';
import * as DocumentPicker from 'expo-document-picker';
import { readText } from '../platform/files';
import * as SecureStore from 'expo-secure-store';
import { CalendarError, normaliseCalendarUrl, redactUrl, scrubSecret } from './calendar-url';

/**
 * Runna calendar input: an .ics file, or the private calendar link.
 *
 * The private link is a secret (anyone with it can read the plan):
 *   - stored only in the iOS Keychain, on this device, if the user asks;
 *   - fetched directly from the iPhone; never sent to Supabase or saved in the
 *     database, drafts or sync payloads;
 *   - never included in error messages or logs; the UI shows only a redacted form.
 * Parsing happens on the device, with no server involved.
 */

const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;

export { CalendarError };

export { normaliseCalendarUrl, redactUrl, scrubSecret } from './calendar-url';

/** iOS keeps the link in the Keychain. */
export const canRememberCalendarLink = true;

const keyFor = (userId: string) => `runna_calendar_url.${userId}`;

export async function getSavedCalendarUrl(userId: string): Promise<string | null> {
  return SecureStore.getItemAsync(keyFor(userId));
}

export async function saveCalendarUrl(userId: string, url: string): Promise<void> {
  await SecureStore.setItemAsync(keyFor(userId), url, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function forgetCalendarUrl(userId: string): Promise<void> {
  await SecureStore.deleteItemAsync(keyFor(userId));
}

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

/** Downloads the feed from the user's private link, on the device. */
export async function fetchCalendar(url: string): Promise<{ parsed: ParsedCalendar; label: string; fetchedAt: string }> {
  const target = normaliseCalendarUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let text: string;
  try {
    const res = await fetch(target, { signal: controller.signal, headers: { Accept: 'text/calendar, text/plain;q=0.9' } });
    if (!res.ok) {
      throw new CalendarError(
        res.status === 404 || res.status === 403
          ? 'Runna refused the link. It may have been reset, or your subscription may have ended.'
          : `Runna returned an error (${res.status}).`,
      );
    }
    text = await res.text();
  } catch (e) {
    if (e instanceof CalendarError) throw e;
    // Deliberately generic: underlying errors can echo the URL.
    throw new CalendarError("Couldn't download the calendar. Check your connection and the link.");
  } finally {
    clearTimeout(timer);
  }
  if (text.length > MAX_BYTES) throw new CalendarError('The calendar is unexpectedly large.');
  // Unfold first so a link split across folded lines is still found.
  text = scrubSecret(text.replace(/\r?\n[ \t]/g, ''), target);
  const fetchedAt = new Date().toISOString();
  return { ...parse(text, `Calendar link (${redactUrl(target)}), downloaded ${fetchedAt.slice(0, 10)}`), fetchedAt };
}

export async function pickCalendarFile(): Promise<{ parsed: ParsedCalendar; label: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: ['text/calendar', 'text/plain', 'application/octet-stream'], copyToCacheDirectory: true });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  if ((asset.size ?? 0) > MAX_BYTES) throw new CalendarError('The file is unexpectedly large.');
  const text = await readText({ uri: asset.uri, name: asset.name, size: asset.size ?? null, webFile: asset.file });
  return parse(text, asset.name);
}
