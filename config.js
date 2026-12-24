/**
 * London Trip — the ONE file to edit.
 *
 * Dates, participants and stays all live here. Change them, restart the
 * container (`docker compose restart app`), and the app picks them up.
 * Nothing else needs touching.
 */

export const trip = {
  name: 'London Trip',
  // Inclusive. The calendar is fixed to these days — no month navigation.
  startDate: '2026-12-28',
  endDate: '2027-01-03',
  timezone: 'Europe/London',
  currency: 'GBP',
};

/**
 * Badges on the day strip. Keys are London dates inside the trip window.
 */
export const specialDays = {
  '2026-12-28': { label: 'Arrival', kind: 'arrival' },
  '2026-12-31': { label: "New Year's Eve", kind: 'nye' },
  '2027-01-01': { label: "New Year's Day", kind: 'nyd' },
  '2027-01-03': { label: 'Departure', kind: 'departure' },
};

/**
 * The roster. `id` is used in the database — once the trip has started,
 * rename freely but DO NOT change an id, or that person's RSVPs detach.
 * `initials` are shown on avatars; colour is the real identifier.
 */
export const participants = [
  { id: 'andreea', name: 'Andreea', initials: 'AN', color: '#F2A3B3' },
  { id: 'bogdan',  name: 'Bogdan',  initials: 'BO', color: '#7FD1C1' },
  { id: 'daria',   name: 'Daria',   initials: 'DA', color: '#F6C453' },
  { id: 'stefy',   name: 'Stefy',   initials: 'ST', color: '#A8C8FF' },
  { id: 'andra',   name: 'Andra',   initials: 'AD', color: '#C3A3F2' },
  { id: 'mario',   name: 'Mario',   initials: 'MO', color: '#8FD17A' },
  { id: 'costi',   name: 'Costi',   initials: 'CO', color: '#F29D52' },
  { id: 'matei',   name: 'Matei',   initials: 'MT', color: '#6FC3E8' },
  { id: 'dragos',  name: 'Dragos',  initials: 'DR', color: '#E8798F' },
  { id: 'visan',   name: 'Visan',   initials: 'VI', color: '#B9D44C' },
  { id: 'catalin', name: 'Catalin', initials: 'CA', color: '#D9A6E8' },
  { id: 'briana',  name: 'Briana',  initials: 'BR', color: '#5FD3A6' },
];

/**
 * The two stays. Shown on the home page with an address and map buttons.
 *
 * lat/lng are deliberately null: with no coordinates the Google and Apple Maps
 * buttons search on the address text, which lands on the right building. A
 * rough coordinate would drop the pin near it instead, which is worse. Set
 * them only if you have exact ones.
 *
 * `notes` appears as a highlighted line under the address — use it for the
 * check-in time, door code, floor or wifi. Leave it null to show nothing.
 */
export const stays = [
  {
    id: 'stay1',
    name: "Mara's Home",
    address: 'Flat 19, Bronwen Court, Grove End Road, London NW8 9HH',
    lat: null,
    lng: null,
    notes: null,
  },
  {
    id: 'stay2',
    name: "Andreea's Home",
    address: 'Ambassador Building, Embassy Gardens, Nine Elms, London SW11 7BN',
    lat: null,
    lng: null,
    notes: null,
  },
];

/**
 * Minutes added to every timed event when seeding from the .ics.
 *
 * The export carries UTC values (`DTSTART:20261228T200000Z`), and London in
 * winter is GMT, so those numbers look like London clock times already. They
 * are not: the events were entered while Google Calendar was displaying
 * Europe/Bucharest, so Google stored them two hours earlier than the numbers
 * that were typed — and the typed numbers are the London times we want.
 *
 * Set this to 0 if you ever re-export from a calendar whose display timezone
 * is Europe/London. All-day events are never shifted.
 */
export const seedTimeShiftMinutes = 120;

/**
 * Per-event tweaks applied when seeding from the .ics, keyed by the VEVENT
 * UID. Delete an entry to import that event exactly as Google exported it.
 */
export const seedOverrides = {
  // "Extra" is a shortlist of sights, not a 10:30 slot on arrival day.
  // Imported as an all-day item so it sits in the top strip instead.
  '596vijsgn4883qmqd7e87hore9@google.com': {
    title: 'Extra — shortlist',
    all_day: true,
  },
};

/**
 * The shared photo album.
 *
 * Paste the share link below and a Gallery button appears in the bottom nav
 * and on the home page. Leave `url` as null and both vanish — the app is
 * otherwise unchanged, so it is safe to ship before the album exists.
 *
 * Google Photos: open the album, Share, "Create link", and make sure
 * collaboration is on so everyone can add their own photos.
 *
 * QUALITY: tell everyone to set Google Photos -> Settings -> Backup ->
 * Backup quality -> "Original quality" BEFORE the trip. The default
 * ("Storage saver") re-encodes to 16 MP and 1080p, and switching afterwards
 * does not restore anything already uploaded. Each person's uploads count
 * against their own 15 GB, not yours.
 */
export const gallery = {
  url: null,   // e.g. 'https://photos.app.goo.gl/xxxxxxxxxxxx'
  label: 'Shared album',
  note: 'Everyone drops their photos here. Set your Google Photos backup quality to "Original" so nothing gets squashed.',
};

/** Derived: every London date of the trip, in order. */
export function tripDays() {
  const days = [];
  const d = new Date(`${trip.startDate}T12:00:00Z`);
  const last = `${trip.endDate}`;
  for (let i = 0; i < 60; i++) {
    const key = d.toISOString().slice(0, 10);
    days.push(key);
    if (key === last) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return days;
}

export default {
  trip, specialDays, participants, stays, gallery,
  seedOverrides, seedTimeShiftMinutes, tripDays,
};
