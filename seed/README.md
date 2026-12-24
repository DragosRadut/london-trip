# seed/

Drop the Google Calendar export here as **`trip.ics`** (exact name).

    london-trip/seed/trip.ics

- The app seeds automatically on first start when the DB is empty.
- Re-seed any time without a rebuild:
  `docker compose exec app npm run seed -- --file seed/trip.ics`
- Upsert is keyed on the VEVENT `UID` (stored as `source_uid`), so re-running
  never creates duplicates; it applies updates instead.
- A missing or malformed file never stops the app from starting.

`trip.ics` is committed to the repo on purpose, so that `git clone` followed by
`docker compose up -d --build` seeds the calendar with no extra steps.

This particular export carries no `ORGANIZER` or `ATTENDEE` lines, so there are
no email addresses in it. If you ever replace it with an export that does have
them — one made from a calendar with invited guests — either strip those lines
or gitignore the file and copy it to the server by hand.
