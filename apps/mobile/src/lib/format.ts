import { diffDays, todayLocal, type IsoDate } from '@cadence/core';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(date: IsoDate) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { y, m, d, weekday: wd === 0 ? 6 : wd - 1 };
}

export function weekdayShort(date: IsoDate): string {
  return WEEKDAYS[parts(date).weekday]!;
}

export function weekdayLong(date: IsoDate): string {
  return WEEKDAYS_LONG[parts(date).weekday]!;
}

export function shortDate(date: IsoDate): string {
  const p = parts(date);
  return `${MONTHS[p.m - 1]} ${p.d}`;
}

export function fullDate(date: IsoDate, withYear = false): string {
  const p = parts(date);
  return `${WEEKDAYS[p.weekday]}, ${MONTHS[p.m - 1]} ${p.d}${withYear ? `, ${p.y}` : ''}`;
}

export function relativeDay(date: IsoDate, today: IsoDate = todayLocal()): string {
  const d = diffDays(today, date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return weekdayLong(date);
  return fullDate(date);
}

export function dayOfMonth(date: IsoDate): number {
  return parts(date).d;
}

/**
 * Up to two decimals, trailing zeros dropped: 1.25 -> "1.25", 0.12 -> "0.12",
 * 13.1 -> "13.1", 12 -> "12". Runna's stated distances are never rounded away.
 */
export function formatValue(value: number): string {
  return String(Number(value.toFixed(2)));
}

export function unitLabel(unit: 'm' | 'km' | 'mi' | null, value?: number): string {
  if (unit === 'mi') return value === 1 ? 'mile' : 'miles';
  if (unit === 'km') return 'km';
  if (unit === 'm') return 'm';
  return '';
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Monday, November 23" */
export function longDate(date: IsoDate): string {
  const p = parts(date);
  return `${WEEKDAYS_LONG[p.weekday]}, ${MONTHS_LONG[p.m - 1]} ${p.d}`;
}
