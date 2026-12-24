/**
 * All time maths is explicit about Europe/London. Nothing here ever reads the
 * server's own timezone, so the app behaves identically with TZ=UTC,
 * TZ=Europe/Bucharest or TZ unset.
 */
import { trip } from '../config.js';

const TZ = trip.timezone;

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function zonedParts(date) {
  const out = {};
  for (const p of partsFmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  // Intl can emit hour "24" for midnight in hour12:false mode.
  if (out.hour === '24') out.hour = '00';
  return out;
}

/** Milliseconds that London is ahead of UTC at this instant (+0 or +1h). */
export function offsetMs(date) {
  const p = zonedParts(date);
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asIfUtc - date.getTime();
}

/** 'YYYY-MM-DD' for the London calendar day an instant falls on. */
export function londonDayKey(date) {
  const p = zonedParts(date instanceof Date ? date : new Date(date));
  return `${p.year}-${p.month}-${p.day}`;
}

/** 'HH:MM' London wall-clock time for an instant. */
export function londonTime(date) {
  const p = zonedParts(date instanceof Date ? date : new Date(date));
  return `${p.hour}:${p.minute}`;
}

/**
 * The UTC instant of a London wall-clock time.
 * dayKey 'YYYY-MM-DD', hour/minute default to midnight.
 */
export function londonWallToUtc(dayKey, hour = 0, minute = 0) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute, 0);
  // Two passes settle any DST boundary; London never shifts during this trip.
  let ms = guess - offsetMs(new Date(guess));
  ms = guess - offsetMs(new Date(ms));
  return new Date(ms);
}

/** Add n days to a 'YYYY-MM-DD' key, staying in calendar-day space. */
export function addDays(dayKey, n) {
  const d = new Date(`${dayKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export { TZ };
