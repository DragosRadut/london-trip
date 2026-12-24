# London Trip

A shared vacation calendar for twelve people in London, **28 Dec 2026 – 3 Jan 2027**.
Open a link, tap your name, see the plan. No install, no password, no account.

- Everything is shown in **London time**, with a tap to add your own device's time.
- Changes appear on everyone's phone within about a second.
- Anyone can add, edit, move or delete anything. Your name is a label, not a lock.

---

## Run it on the server

The app is published through a **Cloudflare Tunnel**: the server makes an
outbound connection to Cloudflare, so no inbound port is opened and there is no
certificate to install or renew.

In the Cloudflare dashboard, the tunnel's public hostname points at the app
over the compose network:

| Field | Value |
|---|---|
| Subdomain / Domain | `trip` / your domain |
| URL (service) | `http://app:3000` |

`app` is the compose service name, so cloudflared resolves it on the shared
network. `localhost:3000` would be the cloudflared container itself and gives a
Cloudflare 502. The scheme is required by the dashboard, and it is `http://`:
TLS ends at Cloudflare's edge, and this hop never leaves the Docker network.

```bash
ssh root@main-wolf-srv
git clone https://github.com/<you>/london-trip.git
cd london-trip
cp .env.example .env
nano .env                      # paste TUNNEL_TOKEN
docker compose --profile tunnel up -d --build
```

Then open `https://trip.<your-domain>`.

To update after a change:

```bash
cd london-trip && git pull && docker compose --profile tunnel up -d --build
```

The SQLite database lives in a named Docker volume (`trip-data`), so rebuilds
never touch your data.

### Which build is a phone running?

The version shows in small type at the bottom of the home page, and in
`/healthz` as `build`. If someone reports odd behaviour, that number tells you
in one glance whether their browser is on the current build or a cached one.

`index.html` is served `no-store` and references `/styles.css?v=<version>`, so
bumping `version` in [package.json](package.json) on a release changes the
asset URLs and every device picks up the new CSS on its next load. That matters
on phones, where there is no hard-reload shortcut.

### Health check

```bash
curl http://127.0.0.1:8080/healthz
# {"ok":true,"now_utc":"...","london_day":"2026-12-30","activities":21,"listeners":3}
```

`BIND_ADDR=127.0.0.1` keeps that port off the internet. The tunnel reaches the
app over the compose network, not through the published port.

### Without the tunnel

Two fallbacks, in order of preference:

1. **Plain HTTP on a port.** Set `BIND_ADDR=0.0.0.0` in `.env`, open the port in
   the firewall, run `docker compose up -d --build` (no `--profile`), and use
   `http://<server-ip>:8080`. Fine for nine days; no HTTPS.
2. **A domain straight at the server.** Uncomment the `caddy` service in
   [docker-compose.yml](docker-compose.yml), set `DOMAIN` and `EMAIL` in `.env`,
   open 80 and 443. [Caddyfile](Caddyfile) already tells Caddy not to buffer the
   real-time stream.

---

## The one file you edit

[config.js](config.js) holds the trip dates, the twelve participants, the two
stays and the photo album link. It is bind-mounted into the container, so an
edit on the server needs only a restart — no rebuild, no recompiling
better-sqlite3:

```bash
nano config.js
docker compose restart app
```

(If you edit it locally instead, `git push`, then `git pull` on the server
before restarting.)

Three things to know:

- **Participant `id`s are permanent.** Rename a person freely; change their `id`
  and their RSVPs detach from them.
- **The stays need no coordinates.** `lat`/`lng` are `null` on purpose: the
  Maps buttons then search on the address text, which lands on the building.
  Set them only if you have exact ones — a rough coordinate drops the pin near
  the building rather than on it, which is worse.
- **Dates are fixed to the seven trip days.** No month navigation anywhere.
  Change `startDate` / `endDate` and the day strip, the agenda and the add form
  all follow.

---

## The shared photo album

Photos live in a Google Photos shared album, not in this app. Paste the link
into `gallery.url` in [config.js](config.js) and a **Photos** button appears in
the bottom nav plus a card on the home page. Leave it `null` and both stay
hidden — safe to deploy before the album exists.

```js
export const gallery = {
  url: 'https://photos.app.goo.gl/xxxxxxxxxxxx',
  ...
};
```

The link must start with `https://`. Anything else is ignored and the button
stays hidden; the container logs a warning at startup saying so.

**Tell everyone to set Original quality before the trip.** Google Photos
defaults to "Storage saver", which re-encodes to 16 MP and 1080p, and
switching afterwards does not restore anything already uploaded:

> Google Photos → Settings → Backup → Backup quality → **Original quality**

Each person's uploads count against their own 15 GB, so the album costs the
organiser nothing.

### Why not upload inside this app

Two reasons, both load-bearing:

- **Cloudflare caps proxied request bodies at 100 MB on the free plan**, and
  tunnel traffic is proxied by definition. Photos fit; a minute of 4K video
  does not, and would fail with a `413`. Raising the cap is Enterprise-only.
- **Browsers cannot upload in the background.** A phone app keeps uploading
  while locked and resumes after a dropped connection. A browser tab has to
  stay open and awake, which is exactly what will not happen at 1am on hotel
  wifi.

Self-hosting the gallery later (Immich is the obvious target) is a reasonable
project, but it inherits the same 100 MB video problem through the tunnel.

---

## The seed

[seed/trip.ics](seed/trip.ics) is the Google Calendar export. It is read:

- **automatically**, the first time the app starts with an empty database;
- **manually**, whenever you want:

```bash
docker compose exec app npm run seed -- --file seed/trip.ics
```

Both paths upsert on the VEVENT `UID`, stored as `source_uid`. Running the seed
twice creates nothing new — it updates the rows it already made. It prints a
count when it finishes:

```
[seed] trip.ics: 20 imported, 0 updated, 0 skipped (outside trip dates or cancelled), 0 failed
```

A broken event is skipped and counted, never fatal. A missing or unparseable
file is logged and ignored — the app still starts.

### Dropping in a newer export

`./seed` is bind-mounted into the container, so you do not need to rebuild:

```bash
scp trip.ics server:~/london-trip/seed/trip.ics
ssh server 'cd london-trip && docker compose exec app npm run seed -- --file seed/trip.ics'
```

Re-seeding re-applies each event's title, date, time, location and notes. It
keeps the cost you entered in the app, and it never touches RSVPs.

### What the seed does and does not carry

| .ics field | becomes |
|---|---|
| `SUMMARY` | title |
| `DTSTART` / `DTEND` | start and end, stored UTC, shown in Europe/London |
| `DTSTART;VALUE=DATE` | an all-day activity in the strip above the timeline |
| `LOCATION` | location name and address; coordinates only if it matches a stay |
| `DESCRIPTION` | notes, with HTML stripped; the first URL also becomes the booking link |
| `UID` | `source_uid` |

Events outside the trip dates and `STATUS:CANCELLED` events are skipped.
Recurring events are expanded to their occurrences inside the trip window only.

**After the seed, this app is the source of truth.** Editing the Google Calendar
changes nothing here unless you export and re-seed.

### The two-hour shift

`seedTimeShiftMinutes` in [config.js](config.js) is set to **120**, and every
timed event from the .ics gets two hours added on import.

The export stores UTC (`DTSTART:20261228T200000Z`) and London in winter is GMT,
so those numbers look like London clock times already — but they are not. The
events were typed while Google Calendar was displaying Europe/Bucharest, so
Google stored them two hours earlier than the numbers that were typed, and the
typed numbers are the London times we want. The landing at Stansted reads 22:00
in the app, matching what Google shows.

Set it to `0` if you ever re-export from a calendar whose display timezone is
Europe/London, then re-run the seed. All-day events are never shifted.

### Per-event tweaks

`seedOverrides` at the bottom of [config.js](config.js) adjusts individual events
by UID on import. It currently holds one entry: the "Extra" event — your
shortlist of sights — is imported as an all-day item rather than a 10:30 slot on
arrival day, because it is a list, not a plan. Delete the entry to import it
exactly as Google exported it.

---

## Backup

The whole trip is one SQLite file.

```bash
# one command, writes a timestamped copy next to the compose file
docker compose exec app sh -c 'cp /data/app.db /data/backup.db' \
  && docker compose cp app:/data/backup.db ./trip-backup-$(date +%F-%H%M).db
```

To restore, stop the app, copy the file back to `/data/app.db`, start it again.

Worth running once after everyone has RSVP'd, and once mid-trip.

---

## Structure

```
config.js              trip dates, people, stays, seed overrides  ← edit this
seed/trip.ics          the Google Calendar export                 ← drop a new one here
src/
  server.js            Fastify: API, SSE stream, static files, validation
  db.js                SQLite schema; syncs the roster from config on boot
  ics.js               .ics → activity rows
  seed.js              auto-seed on first start, and the CLI
  sse.js               the real-time hub
  time.js              every Europe/London calculation lives here
public/
  index.html           one page, three views
  app.js               the whole client, no build step
  styles.css           the theme
Dockerfile             multi-stage, non-root
docker-compose.yml     app + cloudflared (profile: tunnel), /data volume, seed mount
Caddyfile              fallback HTTPS if you ever drop the tunnel
```

### Endpoints

| Method | Path | What |
|---|---|---|
| GET | `/healthz` | liveness, activity count, connected listeners |
| GET | `/api/bootstrap` | config + roster + stays + full state, for first paint |
| GET | `/api/state` | full state, used for the refetch on reconnect |
| GET | `/api/stream` | Server-Sent Events; pushes the whole state on every change |
| POST | `/api/activities` | create |
| PATCH | `/api/activities/:id` | edit, including moving the date or time |
| DELETE | `/api/activities/:id` | delete |
| PUT | `/api/activities/:id/rsvp` | set `in` / `out` / `maybe`, or `none` to clear |

There are no auth endpoints, no sessions and no rate limiting. That is on
purpose: anyone with the link is in, and nothing can lock a friend out mid-trip.
Keep the URL among yourselves.

### How the real-time bit works

Server-Sent Events, not WebSockets — one-way is all this needs, it survives
proxies, and the browser reconnects on its own. Every change broadcasts the
whole state, so there is no reconciliation logic to get wrong. Last write wins;
there are no locks and no conflict dialogs.

When the connection drops, a red "Reconnecting…" bar appears and the app keeps
working with the data it already has. On reconnect, and whenever you bring the
app back to the foreground, it refetches everything.

---

## Local development

```bash
npm install
DATA_DIR=./data PORT=3000 npm run dev
```

Open `http://localhost:3000`. `--watch` restarts on a file change; the browser
needs a refresh.

To try the seed against a throwaway database:

```bash
rm -rf ./data && DATA_DIR=./data npm run seed -- --file seed/trip.ics
```

---

## Known gaps

- The stays show an address and map buttons, no embedded map. The buttons
  search on the address text, so they land on the right building without any
  coordinates. Add a `notes` line in [config.js](config.js) once you have the
  check-in time, door code or wifi.
- None of the imported events carry a `LOCATION`, so none of them have map
  buttons yet. Add a place or an address to an activity in the app and the
  Google and Apple Maps buttons appear on it.
- The Docker image was never built on the machine this was written on (no Docker
  daemon available there). The app itself was run and tested directly on Node.
  If `docker compose up -d --build` trips on something, it will be in the build
  stage, and the error will say so.
