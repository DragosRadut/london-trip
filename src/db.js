import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { participants } from '../config.js';

const DATA_DIR = process.env.DATA_DIR || '/data';

export function openDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(path.join(DATA_DIR, 'app.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  syncUsers(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id       TEXT PRIMARY KEY,
      name     TEXT NOT NULL,
      color    TEXT NOT NULL,
      initials TEXT NOT NULL,
      sort     INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS activities (
      id               TEXT PRIMARY KEY,
      title            TEXT NOT NULL,
      day              TEXT NOT NULL,            -- London 'YYYY-MM-DD'
      start_utc        TEXT NOT NULL,            -- ISO 8601 UTC
      end_utc          TEXT,                     -- ISO 8601 UTC, nullable
      all_day          INTEGER NOT NULL DEFAULT 0,
      location_name    TEXT,
      location_address TEXT,
      lat              REAL,
      lng              REAL,
      booking_url      TEXT,
      cost             REAL,
      currency         TEXT,
      notes            TEXT,
      created_by       TEXT,                     -- user id; a label, not a permission
      source_uid       TEXT,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_source_uid
      ON activities(source_uid) WHERE source_uid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_activities_day ON activities(day, start_utc);

    CREATE TABLE IF NOT EXISTS rsvps (
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL,
      status      TEXT NOT NULL CHECK (status IN ('in','out','maybe')),
      updated_at  TEXT NOT NULL,
      PRIMARY KEY (activity_id, user_id)
    );
  `);
}

/** Idempotent roster sync from config. No sign-up endpoint exists. */
function syncUsers(db) {
  const up = db.prepare(`
    INSERT INTO users (id, name, color, initials, sort)
    VALUES (@id, @name, @color, @initials, @sort)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, color = excluded.color,
      initials = excluded.initials, sort = excluded.sort
  `);
  db.transaction(() => {
    participants.forEach((p, i) => up.run({ ...p, sort: i }));
  })();
}

export { DATA_DIR };
