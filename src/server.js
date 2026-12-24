import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';

import { trip, specialDays, participants, stays, gallery, tripDays } from '../config.js';
import { openDb } from './db.js';
import { createHub } from './sse.js';
import { seedIfEmpty, resolveSeedFile } from './seed.js';
import { londonDayKey, londonWallToUtc } from './time.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DAYS = tripDays();

/**
 * The gallery link is typed by hand into config.js, so a typo should not be
 * able to put a `javascript:` URL into an anchor on every phone. Anything
 * that is not plain http(s) is treated as "no album configured".
 */
const GALLERY = (() => {
  const g = gallery || {};
  let url = null;
  try {
    const u = new URL(String(g.url || ''));
    if (u.protocol === 'http:' || u.protocol === 'https:') url = u.href;
  } catch { /* not a URL — leave it null */ }
  if (!url && g.url) {
    // Set but unusable — almost always a missing https:// on the front.
    console.warn(`[config] gallery.url is not a http(s) link: ${g.url} — the Photos button stays hidden`);
  }
  return url
    ? { url, label: g.label || 'Shared album', note: g.note || null }
    : null;
})();

const BUILD = JSON.parse(
  fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')
).version;

/**
 * index.html is read once and the build number stamped into it, so the
 * stylesheet and script are fetched as /styles.css?v=1.1.0. A deploy changes
 * those URLs, which is the only reliable way to get a phone that already has
 * the page to pick up new CSS. The page itself is never cached.
 */
const INDEX_HTML = fs
  .readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'index.html'), 'utf8')
  .replaceAll('__BUILD__', BUILD);

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  bodyLimit: 256 * 1024,
});

const db = openDb();
const hub = createHub();

/* ------------------------------------------------------------ error shapes */

app.setErrorHandler((err, req, reply) => {
  const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
  if (status >= 500) app.log.error({ err }, 'unhandled error');
  reply.code(status).send({
    error: status < 500 ? err.message : 'Something went wrong on the server.',
  });
});

app.setNotFoundHandler((req, reply) => {
  if (req.raw.url?.startsWith('/api/')) {
    reply.code(404).send({ error: 'Not found.' });
    return;
  }
  reply.code(302).header('location', '/').send();
});

/* ------------------------------------------------------------------ state */

const qActivities = db.prepare(
  'SELECT * FROM activities ORDER BY day, all_day DESC, start_utc, title'
);
const qRsvps = db.prepare('SELECT activity_id, user_id, status FROM rsvps');

function readState() {
  return {
    activities: qActivities.all(),
    rsvps: qRsvps.all(),
    now: new Date().toISOString(),
  };
}

function publish() {
  return hub.broadcast(readState());
}

/* -------------------------------------------------------------- validation */

const MAX = { title: 200, text: 2000, url: 500, name: 200 };
const USER_IDS = new Set(participants.map((p) => p.id));

class BadInput extends Error {
  constructor(message) { super(message); this.statusCode = 400; }
}

function str(value, field, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new BadInput(`${field} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new BadInput(`${field} must be text`);
  const clean = value.replace(/\u0000/g, '').trim();
  if (!clean) {
    if (required) throw new BadInput(`${field} is required`);
    return null;
  }
  if (clean.length > max) throw new BadInput(`${field} is too long (max ${max})`);
  return clean;
}

function url(value, field) {
  const s = str(value, field, MAX.url);
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  let parsed;
  try { parsed = new URL(withScheme); } catch { throw new BadInput(`${field} is not a valid link`); }
  if (!/^https?:$/.test(parsed.protocol)) throw new BadInput(`${field} must be an http(s) link`);
  return parsed.toString();
}

function num(value, field, { min = -1e9, max = 1e9 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new BadInput(`${field} must be a number`);
  if (n < min || n > max) throw new BadInput(`${field} is out of range`);
  return n;
}

function hhmm(value, field, { required = false } = {}) {
  const s = str(value, field, 5, { required });
  if (!s) return null;
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) throw new BadInput(`${field} must look like 14:30`);
  return [Number(m[1]), Number(m[2])];
}

function dayKey(value, field) {
  const s = str(value, field, 10, { required: true });
  if (!DAYS.includes(s)) {
    throw new BadInput(`${field} must be one of the trip days (${DAYS[0]} to ${DAYS[DAYS.length - 1]})`);
  }
  return s;
}

/** Turn the form payload into a row. Times arrive as London wall-clock. */
function activityFromBody(body = {}) {
  const allDay = body.all_day === true || body.all_day === 1 || body.all_day === 'true';
  const day = dayKey(body.day, 'date');

  let startUtc;
  let endUtc = null;

  if (allDay) {
    startUtc = londonWallToUtc(day, 0, 0).toISOString();
  } else {
    const start = hhmm(body.start_time, 'start time', { required: true });
    startUtc = londonWallToUtc(day, start[0], start[1]).toISOString();
    const end = hhmm(body.end_time, 'end time');
    if (end) {
      let endDate = londonWallToUtc(day, end[0], end[1]);
      // An end before the start means it runs past midnight.
      if (endDate.getTime() <= new Date(startUtc).getTime()) {
        endDate = new Date(endDate.getTime() + 24 * 3600 * 1000);
      }
      endUtc = endDate.toISOString();
    }
  }

  const createdBy = str(body.created_by, 'created by', 60);

  return {
    title: str(body.title, 'title', MAX.title, { required: true }),
    day,
    start_utc: startUtc,
    end_utc: endUtc,
    all_day: allDay ? 1 : 0,
    location_name: str(body.location_name, 'location name', MAX.name),
    location_address: str(body.location_address, 'address', MAX.text),
    lat: num(body.lat, 'latitude', { min: -90, max: 90 }),
    lng: num(body.lng, 'longitude', { min: -180, max: 180 }),
    booking_url: url(body.booking_url, 'booking link'),
    cost: num(body.cost, 'cost', { min: 0, max: 1e6 }),
    currency: str(body.currency, 'currency', 8) || trip.currency,
    notes: str(body.notes, 'notes', MAX.text),
    created_by: createdBy && USER_IDS.has(createdBy) ? createdBy : null,
  };
}

/* ----------------------------------------------------------------- routes */

for (const route of ['/', '/index.html']) {
  app.get(route, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.type('text/html; charset=utf-8');
    return INDEX_HTML;
  });
}

app.get('/healthz', async () => {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM activities').get();
  return {
    ok: true,
    build: BUILD,
    now_utc: new Date().toISOString(),
    london_day: londonDayKey(new Date()),
    activities: n,
    listeners: hub.size,
  };
});

app.get('/api/bootstrap', async () => ({
  trip,
  days: DAYS,
  specialDays,
  participants,
  stays,
  gallery: GALLERY,
  rev: hub.rev,
  ...readState(),
}));

app.get('/api/state', async () => ({ rev: hub.rev, ...readState() }));

app.post('/api/activities', async (req, reply) => {
  const row = activityFromBody(req.body);
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(`
    INSERT INTO activities (
      id, title, day, start_utc, end_utc, all_day, location_name, location_address,
      lat, lng, booking_url, cost, currency, notes, created_by, source_uid,
      created_at, updated_at
    ) VALUES (
      @id, @title, @day, @start_utc, @end_utc, @all_day, @location_name, @location_address,
      @lat, @lng, @booking_url, @cost, @currency, @notes, @created_by, NULL, @now, @now
    )
  `).run({ ...row, id, now });
  publish();
  reply.code(201);
  return { id };
});

app.patch('/api/activities/:id', async (req, reply) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT id FROM activities WHERE id = ?').get(id);
  if (!existing) { reply.code(404); return { error: 'That activity is gone.' }; }

  const row = activityFromBody(req.body);
  db.prepare(`
    UPDATE activities SET
      title = @title, day = @day, start_utc = @start_utc, end_utc = @end_utc,
      all_day = @all_day, location_name = @location_name,
      location_address = @location_address, lat = @lat, lng = @lng,
      booking_url = @booking_url, cost = @cost, currency = @currency,
      notes = @notes, updated_at = @now
    WHERE id = @id
  `).run({ ...row, id, now: new Date().toISOString() });
  publish();
  return { id };
});

app.delete('/api/activities/:id', async (req, reply) => {
  const info = db.prepare('DELETE FROM activities WHERE id = ?').run(String(req.params.id));
  if (!info.changes) { reply.code(404); return { error: 'That activity is gone.' }; }
  publish();
  return { ok: true };
});

app.put('/api/activities/:id/rsvp', async (req, reply) => {
  const activityId = String(req.params.id);
  const userId = str(req.body?.user_id, 'who', 60, { required: true });
  const status = str(req.body?.status, 'status', 10);

  if (!USER_IDS.has(userId)) { reply.code(400); return { error: 'Unknown person.' }; }
  const exists = db.prepare('SELECT id FROM activities WHERE id = ?').get(activityId);
  if (!exists) { reply.code(404); return { error: 'That activity is gone.' }; }

  if (!status || status === 'none') {
    db.prepare('DELETE FROM rsvps WHERE activity_id = ? AND user_id = ?').run(activityId, userId);
  } else {
    if (!['in', 'out', 'maybe'].includes(status)) { reply.code(400); return { error: 'Unknown status.' }; }
    db.prepare(`
      INSERT INTO rsvps (activity_id, user_id, status, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(activity_id, user_id) DO UPDATE SET
        status = excluded.status, updated_at = excluded.updated_at
    `).run(activityId, userId, status, new Date().toISOString());
  }
  publish();
  return { ok: true };
});

/* -------------------------------------------------------------------- SSE */

app.get('/api/stream', (req, reply) => {
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.write('retry: 2000\n\n');

  const remove = hub.add(reply.raw);
  hub.send(reply.raw, 'state', { rev: hub.rev, ...readState() });

  req.raw.on('close', remove);
  req.raw.on('error', remove);
});

setInterval(() => hub.heartbeat(), 25_000).unref();

/* ----------------------------------------------------------------- static */

await app.register(fastifyStatic, {
  root: path.join(ROOT, 'public'),
  prefix: '/',
  index: false,
  // `public, max-age=0` is not enough: Chrome still serves it from memory
  // cache within a session without asking, and Cloudflare caches .css/.js by
  // extension. That means a deployed fix can sit unseen behind a stale
  // stylesheet on a phone that already has the page. `no-cache` forces a
  // revalidation every time; the ETag makes that a 304 of a few bytes, which
  // is nothing for twelve people and worth it mid-trip.
  cacheControl: false,
  setHeaders(res) {
    res.setHeader('Cache-Control', 'no-cache');
  },
});

/* ------------------------------------------------------------------ start */

try {
  seedIfEmpty(db, resolveSeedFile([]), app.log);
} catch (err) {
  app.log.error({ err }, '[seed] auto-seed failed — starting anyway');
}

await app.listen({ port: PORT, host: HOST });
app.log.info(`London Trip v${BUILD} ready — ${DAYS.length} days, ${participants.length} people`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    app.log.info('shutting down');
    try { await app.close(); db.close(); } catch {}
    process.exit(0);
  });
}
