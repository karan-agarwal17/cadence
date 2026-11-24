/**
 * Minimal, strict iCalendar (RFC 5545) reader for VEVENTs.
 *
 * It does only what a calendar feed needs: unfold continuation lines, split
 * properties into name, parameters and value, unescape TEXT values, and keep
 * each event's raw text so the original can always be shown and re-parsed.
 */

export interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

export interface IcsEvent {
  /** Every property, in order (repeated names are kept). */
  properties: IcsProperty[];
  /** Unfolded source text from BEGIN:VEVENT to END:VEVENT. */
  raw: string;
  get(name: string): IcsProperty | undefined;
}

export class IcsFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IcsFormatError';
  }
}

/** Joins folded lines: a CRLF/LF followed by a space or tab continues the previous line. */
export function unfold(text: string): string[] {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  return normalized.replace(/\n[ \t]/g, '').split('\n');
}

/** Unescapes a TEXT value: \\n or \\N -> newline, \\, -> comma, \\; -> semicolon, \\\\ -> backslash. */
export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

function splitProperty(line: string): IcsProperty | null {
  // The value starts at the first colon not inside a quoted parameter value.
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon <= 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [name, ...rawParams] = head.split(';');
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name!.toUpperCase(), params, value };
}

export function parseIcs(text: string): { events: IcsEvent[]; calendar: IcsProperty[] } {
  const lines = unfold(text);
  if (!lines.some((l) => l.trim().toUpperCase() === 'BEGIN:VCALENDAR')) {
    throw new IcsFormatError('Not an iCalendar file (no BEGIN:VCALENDAR).');
  }
  const events: IcsEvent[] = [];
  const calendar: IcsProperty[] = [];
  let current: { properties: IcsProperty[]; raw: string[] } | null = null;
  let depth = 0; // nesting inside a VEVENT (e.g. VALARM)

  for (const line of lines) {
    if (line.trim() === '') continue;
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = { properties: [], raw: [line] };
      depth = 0;
      continue;
    }
    if (current) {
      current.raw.push(line);
      if (upper.startsWith('BEGIN:')) depth++;
      else if (upper.startsWith('END:') && upper !== 'END:VEVENT') depth--;
      else if (upper === 'END:VEVENT') {
        const props = current.properties;
        events.push({ properties: props, raw: current.raw.join('\n'), get: (n) => props.find((p) => p.name === n.toUpperCase()) });
        current = null;
      } else if (depth === 0) {
        const prop = splitProperty(line);
        if (prop) current.properties.push(prop);
      }
      continue;
    }
    const prop = splitProperty(line);
    if (prop && !prop.name.startsWith('BEGIN') && !prop.name.startsWith('END')) calendar.push(prop);
  }
  return { events, calendar };
}

/**
 * The calendar date of a DTSTART, as written (no time-zone conversion).
 * All-day events (VALUE=DATE) and floating or TZID times keep their local
 * date. UTC times ("…Z") also keep their written date; a workout is a day,
 * not an instant.
 */
export function icsDate(prop: IcsProperty | undefined): string | null {
  if (!prop) return null;
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(prop.value.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function icsText(prop: IcsProperty | undefined): string | null {
  return prop ? unescapeText(prop.value) : null;
}
