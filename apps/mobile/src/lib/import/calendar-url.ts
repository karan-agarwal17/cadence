/** Pure helpers for the private calendar link (no native modules, unit-tested). */

export class CalendarError extends Error {}

/** "webcal://cal.example.com/abc123def.ics" -> "cal.example.com/…f.ics". Safe to display. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url.replace(/^webcal:/i, 'https:'));
    const tail = u.pathname.slice(-5);
    return `${u.host}/…${tail}`;
  } catch {
    return 'calendar link';
  }
}

/** Validates and normalises a pasted link. webcal:// is treated as https://. */
export function normaliseCalendarUrl(input: string): string {
  const trimmed = input.trim().replace(/^webcal:\/\//i, 'https://');
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new CalendarError("That doesn't look like a link.");
  }
  if (u.protocol !== 'https:') throw new CalendarError('The calendar link must start with https:// or webcal://.');
  return u.toString();
}

/** Removes any copy of the private link from the feed text before it is parsed or stored. */
export function scrubSecret(text: string, url: string): string {
  const u = new URL(url);
  const variants = [url, `webcal://${u.host}${u.pathname}${u.search}`, `${u.host}${u.pathname}${u.search}`, `${u.host}${u.pathname}`];
  let out = text;
  for (const v of variants) if (v.length > 12) out = out.split(v).join('[private calendar link]');
  return out;
}

