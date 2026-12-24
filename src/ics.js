/**
 * Google Calendar .ics -> activity rows.
 *
 * node-ical handles line unfolding, \, \; \n escapes, VTIMEZONE/TZID and
 * RRULE expansion. Everything below is the mapping on top of that, plus the
 * rule that one bad VEVENT must never sink the rest of the file.
 */
import ical from 'node-ical';
import { trip, stays, tripDays, seedOverrides, seedTimeShiftMinutes } from '../config.js';
import { londonDayKey, londonWallToUtc, addDays } from './time.js';

const TAG = /<[^>]*>/g;
const URL_RE = /https?:\/\/[^\s<>"')\]]+/;

function stripHtml(s) {
  if (!s) return '';
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(TAG, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function firstUrl(s) {
  const m = (s || '').match(URL_RE);
  return m ? m[0].replace(/[.,;:]+$/, '') : null;
}

/** Match a LOCATION string to a configured stay so the pin gets coordinates. */
function matchStay(location) {
  if (!location) return null;
  const hay = location.toLowerCase();
  for (const s of stays) {
    const name = (s.name || '').toLowerCase();
    const addr = (s.address || '').toLowerCase();
    if (name && hay.includes(name)) return s;
    if (addr && !addr.startsWith('todo') && hay.includes(addr.split(',')[0])) return s;
  }
  return null;
}

function isDateOnly(value, ev, which) {
  if (ev[`datetype`] === 'date' && which === 'start') return true;
  return Boolean(value && value.dateOnly);
}

/**
 * @returns {{activities: object[], stats: {imported:number, skipped:number, failed:number}, problems: string[]}}
 */
export function parseIcs(filePath) {
  const days = tripDays();
  const windowStart = londonWallToUtc(days[0], 0, 0);
  const windowEnd = londonWallToUtc(addDays(days[days.length - 1], 1), 0, 0);

  const data = ical.sync.parseFile(filePath);
  const activities = [];
  const problems = [];
  let skipped = 0;
  let failed = 0;

  for (const key of Object.keys(data)) {
    const ev = data[key];
    if (!ev || ev.type !== 'VEVENT') continue;

    try {
      if (String(ev.status || '').toUpperCase() === 'CANCELLED') { skipped++; continue; }

      const occurrences = expand(ev, windowStart, windowEnd);
      if (occurrences.length === 0) { skipped++; continue; }

      let kept = 0;
      for (const occ of occurrences) {
        const row = toActivity(ev, occ, days);
        if (!row) { skipped++; continue; }
        activities.push(row);
        kept++;
      }
      if (kept === 0) continue;
    } catch (err) {
      failed++;
      problems.push(`${ev.uid || key}: ${err.message}`);
    }
  }

  return { activities, stats: { imported: activities.length, skipped, failed }, problems };
}

/** One VEVENT -> the occurrences that land inside the trip window. */
function expand(ev, windowStart, windowEnd) {
  const start = ev.start;
  if (!start) throw new Error('missing DTSTART');
  const durationMs = ev.end ? ev.end.getTime() - start.getTime() : 0;

  if (!ev.rrule) {
    return [{ start, end: ev.end || null, durationMs }];
  }

  const exdates = new Set(Object.keys(ev.exdate || {}).map((k) => k.slice(0, 10)));
  const out = [];
  for (const d of ev.rrule.between(windowStart, windowEnd, true)) {
    const dayKey = londonDayKey(d);
    if (exdates.has(d.toISOString().slice(0, 10))) continue;

    // A RECURRENCE-ID override replaces that occurrence outright.
    const override = Object.values(ev.recurrences || {}).find(
      (r) => r.start && londonDayKey(r.start) === dayKey
    );
    if (override) {
      if (String(override.status || '').toUpperCase() === 'CANCELLED') continue;
      out.push({
        start: override.start,
        end: override.end || null,
        durationMs: override.end ? override.end - override.start : durationMs,
        override,
      });
      continue;
    }
    out.push({ start: d, end: durationMs ? new Date(d.getTime() + durationMs) : null, durationMs });
  }
  return out;
}

function toActivity(ev, occ, days) {
  const src = occ.override || ev;
  const allDayRaw = isDateOnly(occ.start, ev, 'start') || ev.datetype === 'date';

  let day;
  let startUtc;
  let endUtc = null;

  if (allDayRaw) {
    // DATE values carry no time. Read the calendar date off the raw value and
    // anchor it to London midnight so it cannot drift a day either way.
    // Never shifted: an all-day event has no clock time to correct.
    day = occ.start.toISOString().slice(0, 10);
    startUtc = londonWallToUtc(day, 0, 0).toISOString();
  } else {
    const shift = (Number(seedTimeShiftMinutes) || 0) * 60000;
    const start = new Date(occ.start.getTime() + shift);
    startUtc = start.toISOString();
    // The day comes off the SHIFTED start, so an event pushed past midnight
    // lands on the day it actually happens, not the one Google exported.
    day = londonDayKey(start);
    if (occ.end) endUtc = new Date(occ.end.getTime() + shift).toISOString();
  }

  if (!days.includes(day)) return null;

  const notes = stripHtml(src.description || '');
  const location = (src.location || '').trim();
  const stay = matchStay(location);
  const title = String(src.summary || '').trim() || '(untitled)';

  const row = {
    title,
    day,
    start_utc: startUtc,
    end_utc: endUtc,
    all_day: allDayRaw ? 1 : 0,
    location_name: location || null,
    location_address: location || null,
    lat: stay ? stay.lat : null,
    lng: stay ? stay.lng : null,
    booking_url: firstUrl(notes) || firstUrl(src.description || '') || src.url || null,
    cost: null,
    currency: trip.currency,
    notes: notes || null,
    created_by: null,
    source_uid: ev.rrule ? `${ev.uid}:${day}` : String(ev.uid),
  };

  const ov = (seedOverrides || {})[row.source_uid] || (seedOverrides || {})[String(ev.uid)];
  if (ov) Object.assign(row, applyOverride(row, ov));
  return row;
}

function applyOverride(row, ov) {
  const patch = { ...ov };
  if (ov.all_day === true || ov.all_day === 1) {
    patch.all_day = 1;
    patch.start_utc = londonWallToUtc(row.day, 0, 0).toISOString();
    patch.end_utc = null;
  }
  return patch;
}

export { stripHtml, firstUrl };
