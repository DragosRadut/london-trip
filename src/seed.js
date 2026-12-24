/**
 * Seed activities from seed/trip.ics.
 *
 * Runs automatically on first start when the activities table is empty, and
 * manually any time:
 *   docker compose exec app npm run seed -- --file seed/trip.ics
 *
 * Upserts on source_uid, so re-running never duplicates; it applies updates.
 * A missing or invalid file is logged and ignored — the app still starts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseIcs } from './ics.js';
import { londonTime } from './time.js';

const DEFAULT_FILE = process.env.SEED_FILE || 'seed/trip.ics';

export function resolveSeedFile(argv = []) {
  const i = argv.indexOf('--file');
  const given = i !== -1 ? argv[i + 1] : DEFAULT_FILE;
  return path.resolve(process.cwd(), given);
}

export function runSeed(db, filePath, log = console) {
  if (!fs.existsSync(filePath)) {
    log.warn?.(`[seed] no file at ${filePath} — skipping (the app runs fine without it)`);
    return { imported: 0, updated: 0, skipped: 0, failed: 0, ok: false };
  }

  let parsed;
  try {
    parsed = parseIcs(filePath);
  } catch (err) {
    log.error?.(`[seed] could not parse ${filePath}: ${err.message} — skipping`);
    return { imported: 0, updated: 0, skipped: 0, failed: 0, ok: false };
  }

  const findByUid = db.prepare('SELECT id FROM activities WHERE source_uid = ?');
  const insert = db.prepare(`
    INSERT INTO activities (
      id, title, day, start_utc, end_utc, all_day, location_name, location_address,
      lat, lng, booking_url, cost, currency, notes, created_by, source_uid,
      created_at, updated_at
    ) VALUES (
      @id, @title, @day, @start_utc, @end_utc, @all_day, @location_name, @location_address,
      @lat, @lng, @booking_url, @cost, @currency, @notes, @created_by, @source_uid,
      @now, @now
    )
  `);
  // An update keeps whatever the group has since edited in cost and RSVPs,
  // but re-applies the calendar's own fields.
  const update = db.prepare(`
    UPDATE activities SET
      title = @title, day = @day, start_utc = @start_utc, end_utc = @end_utc,
      all_day = @all_day, location_name = @location_name,
      location_address = @location_address,
      lat = COALESCE(@lat, lat), lng = COALESCE(@lng, lng),
      booking_url = COALESCE(@booking_url, booking_url),
      notes = @notes, updated_at = @now
    WHERE id = @id
  `);

  let imported = 0;
  let updated = 0;
  let failed = parsed.stats.failed;

  db.transaction(() => {
    for (const row of parsed.activities) {
      try {
        const existing = findByUid.get(row.source_uid);
        const now = new Date().toISOString();
        if (existing) {
          update.run({ ...row, id: existing.id, now });
          updated++;
        } else {
          insert.run({ ...row, id: randomUUID(), now });
          imported++;
        }
      } catch (err) {
        failed++;
        parsed.problems.push(`${row.source_uid}: ${err.message}`);
      }
    }
  })();

  log.info?.(
    `[seed] ${path.basename(filePath)}: ${imported} imported, ${updated} updated, ` +
    `${parsed.stats.skipped} skipped (outside trip dates or cancelled), ${failed} failed`
  );
  for (const p of parsed.problems) log.warn?.(`[seed] problem — ${p}`);

  return { imported, updated, skipped: parsed.stats.skipped, failed, ok: true };
}

export function seedIfEmpty(db, filePath, log = console) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM activities').get();
  if (n > 0) {
    log.info?.(`[seed] database already holds ${n} activities — not auto-seeding`);
    return null;
  }
  log.info?.('[seed] empty database — seeding from the .ics');
  return runSeed(db, filePath, log);
}

// CLI entry point
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('seed.js')) {
  const { openDb } = await import('./db.js');
  const file = resolveSeedFile(process.argv.slice(2));
  const db = openDb();
  const res = runSeed(db, file, console);
  if (res.ok) {
    const rows = db.prepare(
      'SELECT day, start_utc, all_day, title FROM activities ORDER BY day, all_day DESC, start_utc'
    ).all();
    console.info(`[seed] database now holds ${rows.length} activities:`);
    for (const r of rows) {
      const when = r.all_day ? 'all-day' : londonTime(new Date(r.start_utc));
      console.info(`  ${r.day}  ${when.padEnd(7)}  ${r.title}`);
    }
  }
  db.close();
  process.exit(res.ok ? 0 : 0);
}
