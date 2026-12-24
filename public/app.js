/* London Trip — client. Vanilla ES modules, no build step. */

/* ------------------------------------------------------------------ utils */

const $ = (sel, root = document) => root.querySelector(sel);
const LONDON = 'Europe/London';
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || LONDON;
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;          // user content goes here
    else if (k === 'html') node.innerHTML = v;            // static markup only
    else if (k === 'style') node.setAttribute('style', v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

const partsCache = new Map();
function zoned(iso, tz) {
  if (!partsCache.has(tz)) {
    partsCache.set(tz, new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }));
  }
  const out = {};
  for (const p of partsCache.get(tz).formatToParts(new Date(iso))) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  if (out.hour === '24') out.hour = '00';
  return out;
}

const dayKeyIn = (iso, tz = LONDON) => { const p = zoned(iso, tz); return `${p.year}-${p.month}-${p.day}`; };
const hhmmIn = (iso, tz = LONDON) => { const p = zoned(iso, tz); return `${p.hour}:${p.minute}`; };
const minutesIn = (iso, tz = LONDON) => { const p = zoned(iso, tz); return (+p.hour) * 60 + (+p.minute); };

function dayLabel(dayKey, long = false) {
  const d = new Date(`${dayKey}T12:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', weekday: long ? 'long' : 'short',
    day: 'numeric', month: long ? 'long' : 'short',
  }).format(d);
}

const money = (n, cur) => {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur || 'GBP' }).format(n);
  } catch { return `${n} ${cur || ''}`.trim(); }
};

/* ------------------------------------------------------------- persistence */

const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
  },
};

function readCookie(name) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}
function writeCookie(name, value) {
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
  } catch { /* ignore */ }
}

function loadMe() { return store.get('ldn.who', null) || readCookie('ldn_who'); }
function saveMe(id) { store.set('ldn.who', id); writeCookie('ldn_who', id); }

/* ------------------------------------------------------------------- state */

const S = {
  trip: null, days: [], specialDays: {}, participants: [], stays: [], gallery: null,
  activities: [], rsvps: [], rev: 0,
  me: loadMe(),
  view: store.get('ldn.view', 'day'),
  mineOnly: store.get('ldn.mineOnly', false),
  showLocal: store.get('ldn.showLocal', LOCAL_TZ !== LONDON),
  selectedDay: null,
  route: 'home',
  editing: null,
  formDay: null,
};

const userById = (id) => S.participants.find((p) => p.id === id) || null;
const rsvpsFor = (actId) => S.rsvps.filter((r) => r.activity_id === actId);
const myStatus = (actId) => (S.me ? (rsvpsFor(actId).find((r) => r.user_id === S.me)?.status || null) : null);
const isMine = (a) => myStatus(a.id) === 'in' || (!!S.me && a.created_by === S.me);

function dayActivities(dayKey) {
  let list = S.activities.filter((a) => a.day === dayKey);
  if (S.mineOnly && S.me) list = list.filter(isMine);
  return list;
}

/* -------------------------------------------------------------------- api */

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error('No connection. Check your signal and try again.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error((data && data.error) || 'That did not work. Try again.');
  return data;
}

function applyState(data) {
  if (typeof data.rev === 'number') S.rev = data.rev;
  if (data.activities) S.activities = data.activities;
  if (data.rsvps) S.rsvps = data.rsvps;
  render();
}

/* -------------------------------------------------------------------- toast */

let toastTimer = null;
function toast(message, tone = 'bad') {
  let node = $('#toast');
  if (!node) {
    node = el('div', { id: 'toast', style: 'position:fixed;left:12px;right:12px;bottom:calc(var(--nav-h) + 14px + env(safe-area-inset-bottom));z-index:1600;padding:11px 14px;border-radius:12px;font-size:.9rem;font-weight:600;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.4)' });
    document.body.appendChild(node);
  }
  node.style.background = tone === 'good' ? 'var(--pine)' : 'var(--red)';
  node.style.color = 'var(--ink)';
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
}

/* ------------------------------------------------------------------ avatars */

function avatarNode(user, status = 'in', small = false) {
  if (!user) return null;
  return el('span', {
    class: `avatar${small ? ' avatar-sm' : ''}${status === 'maybe' ? ' maybe' : ''}`,
    style: `--c:${user.color}`,
    title: `${user.name}${status === 'maybe' ? ' (maybe)' : ''}`,
    text: user.initials,
  });
}

function attendeeRow(activity, limit = 0) {
  const rs = rsvpsFor(activity.id);
  const ins = rs.filter((r) => r.status === 'in');
  const maybes = rs.filter((r) => r.status === 'maybe');
  const ordered = [...ins, ...maybes];
  const shown = limit ? ordered.slice(0, limit) : ordered;
  const row = el('div', { class: 'avatar-row' },
    shown.map((r) => avatarNode(userById(r.user_id), r.status)).filter(Boolean));
  if (limit && ordered.length > limit) {
    row.appendChild(el('span', { class: 'ev-more', text: `+${ordered.length - limit}` }));
  }
  return { row, ins: ins.length, maybes: maybes.length, empty: ordered.length === 0 };
}

function countLine(activity) {
  const rs = rsvpsFor(activity.id);
  const ins = rs.filter((r) => r.status === 'in').length;
  const maybes = rs.filter((r) => r.status === 'maybe').length;
  if (!ins && !maybes) return el('p', { class: 'count-line', text: 'Nobody has said yet' });
  const p = el('p', { class: 'count-line' });
  p.appendChild(el('b', { text: `${ins} in` }));
  if (maybes) {
    p.appendChild(document.createTextNode(' · '));
    p.appendChild(el('i', { text: `${maybes} maybe` }));
  }
  return p;
}

/* --------------------------------------------------------------- map links */

function mapLinks(a) {
  const hasCoords = Number.isFinite(a.lat) && Number.isFinite(a.lng);
  const query = a.location_address || a.location_name || '';
  if (!hasCoords && !query) return null;

  const gmaps = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${a.lat},${a.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  const amaps = hasCoords
    ? `https://maps.apple.com/?q=${encodeURIComponent(a.location_name || query || 'Here')}&ll=${a.lat},${a.lng}`
    : `https://maps.apple.com/?q=${encodeURIComponent(query)}`;

  return el('div', { class: 'link-row' }, [
    el('a', { class: 'link-btn', href: gmaps, target: '_blank', rel: 'noopener noreferrer', text: 'Google Maps' }),
    el('a', { class: 'link-btn', href: amaps, target: '_blank', rel: 'noopener noreferrer', text: 'Apple Maps' }),
  ]);
}

async function copyText(text, label = 'Address copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label, 'good');
  } catch {
    const ta = el('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(label, 'good'); }
    catch { toast('Could not copy — long-press the address instead'); }
    ta.remove();
  }
}

/* ------------------------------------------------------------------- clock */

function tripPosition(nowIso) {
  const today = dayKeyIn(nowIso);
  const idx = S.days.indexOf(today);
  if (idx >= 0) return `Day ${idx + 1} of ${S.days.length}`;
  const first = S.days[0];
  const last = S.days[S.days.length - 1];
  const dayMs = 86400000;
  const toStart = Math.round((Date.parse(`${first}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / dayMs);
  if (toStart > 0) return toStart === 1 ? 'Starts tomorrow' : `Starts in ${toStart} days`;
  const after = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${last}T12:00:00Z`)) / dayMs);
  return after === 1 ? 'Ended yesterday' : `Ended ${after} days ago`;
}

function tickClock() {
  const now = new Date().toISOString();
  $('#clockLondon').textContent = hhmmIn(now);
  const localNode = $('#clockLocal');
  if (LOCAL_TZ === LONDON) {
    localNode.hidden = true;
  } else if (S.showLocal) {
    localNode.textContent = `${hhmmIn(now, LOCAL_TZ)} your time`;
    localNode.hidden = false;
  } else {
    localNode.textContent = 'tap to add your time';
    localNode.hidden = false;
  }
  if (S.days.length) $('#countdown').textContent = tripPosition(now);
}

/* ------------------------------------------------------- who are you screen */

function renderWho() {
  const grid = $('#whoGrid');
  grid.textContent = '';
  for (const p of S.participants) {
    grid.appendChild(el('button', {
      class: 'who-btn', type: 'button', style: `--who:${p.color}`,
      onclick: () => { saveMe(p.id); S.me = p.id; showWho(false); render(); },
    }, [avatarNode(p, 'in'), el('span', { text: p.name })]));
  }
}

function showWho(show) {
  $('#whoScreen').hidden = !show;
  $('#app').hidden = show;
  if (show) renderWho();
}

/* ----------------------------------------------------------------- upcoming */

function pickUpcoming(nowMs) {
  const timed = S.activities
    .filter((a) => !a.all_day)
    .map((a) => ({
      a,
      start: Date.parse(a.start_utc),
      end: a.end_utc ? Date.parse(a.end_utc) : Date.parse(a.start_utc) + 3600000,
    }))
    .sort((x, y) => x.start - y.start);
  const live = timed.find((t) => t.start <= nowMs && nowMs < t.end);
  if (live) return { ...live, live: true };
  const next = timed.find((t) => t.start > nowMs);
  return next ? { ...next, live: false } : null;
}

function renderUpcoming() {
  const box = $('#upcoming');
  box.textContent = '';
  const nowMs = Date.now();
  const hit = pickUpcoming(nowMs);

  if (!hit) {
    box.appendChild(el('p', {
      class: 'empty',
      text: S.activities.length
        ? 'No upcoming activities — everything on the calendar has already happened.'
        : 'No activities yet. Tap + to add the first one.',
    }));
    box.appendChild(el('a', { class: 'link-btn gold', href: '#/add', text: 'Add an activity', style: 'margin-top:12px' }));
    return;
  }

  const { a, live, start } = hit;
  const sameDay = a.day === dayKeyIn(new Date().toISOString());
  const mins = Math.round((start - nowMs) / 60000);
  let when;
  if (live) when = 'Happening now';
  else if (mins < 60) when = `In ${Math.max(1, mins)} min`;
  else if (sameDay) when = `Today · ${hhmmIn(a.start_utc)}`;
  else when = `${dayLabel(a.day)} · ${hhmmIn(a.start_utc)}`;

  box.appendChild(el('span', { class: 'when', text: when }));
  box.appendChild(el('h3', { text: a.title }));

  const timeStr = a.end_utc ? `${hhmmIn(a.start_utc)}–${hhmmIn(a.end_utc)}` : hhmmIn(a.start_utc);
  box.appendChild(el('p', {
    class: 'sub',
    text: `${timeStr} London${a.location_name ? ` · ${a.location_name}` : ''}`,
  }));
  if (S.showLocal && LOCAL_TZ !== LONDON) {
    box.appendChild(el('p', { class: 'sheet-local', text: `${hhmmIn(a.start_utc, LOCAL_TZ)} your time` }));
  }

  const links = mapLinks(a);
  if (links) { links.style.marginTop = '10px'; box.appendChild(links); }
  if (a.booking_url) {
    box.appendChild(el('a', {
      class: 'link-btn gold', href: a.booking_url, target: '_blank', rel: 'noopener noreferrer',
      text: 'Booking link', style: 'margin-top:8px',
    }));
  }

  box.appendChild(countLine(a));
  box.appendChild(attendeeRow(a).row);
  box.appendChild(rsvpRow(a));
}

/* --------------------------------------------------------------------- RSVP */

function rsvpRow(a) {
  const current = myStatus(a.id);
  const row = el('div', { class: 'rsvp' });
  for (const [status, label] of [['in', "I'm in"], ['maybe', 'Maybe'], ['out', 'Out']]) {
    row.appendChild(el('button', {
      class: `rsvp-btn ${status}`, type: 'button',
      'aria-pressed': String(current === status),
      onclick: async (e) => {
        e.stopPropagation();
        if (!S.me) { showWho(true); return; }
        const next = current === status ? 'none' : status;
        try {
          await api(`/api/activities/${a.id}/rsvp`, { method: 'PUT', body: { user_id: S.me, status: next } });
        } catch (err) { toast(err.message); }
      },
      text: label,
    }));
  }
  return row;
}

/* -------------------------------------------------------------------- stays */

function renderStays() {
  const wrap = $('#stays');
  if (wrap.dataset.done === '1') return;   // the stays never change at runtime
  wrap.textContent = '';

  for (const stay of S.stays) {
    const card = el('div', { class: 'card stay' });
    card.appendChild(el('h3', { text: stay.name }));
    card.appendChild(el('p', { class: 'addr', text: stay.address }));
    if (stay.notes) card.appendChild(el('p', { class: 'notes', text: stay.notes }));

    const hasCoords = Number.isFinite(stay.lat) && Number.isFinite(stay.lng);
    const q = stay.address || stay.name;
    const gmaps = hasCoords
      ? `https://www.google.com/maps/search/?api=1&query=${stay.lat},${stay.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
    const amaps = hasCoords
      ? `https://maps.apple.com/?q=${encodeURIComponent(stay.name)}&ll=${stay.lat},${stay.lng}`
      : `https://maps.apple.com/?q=${encodeURIComponent(q)}`;

    card.appendChild(el('div', { class: 'link-row' }, [
      el('a', { class: 'link-btn', href: gmaps, target: '_blank', rel: 'noopener noreferrer', text: 'Google Maps' }),
      el('a', { class: 'link-btn', href: amaps, target: '_blank', rel: 'noopener noreferrer', text: 'Apple Maps' }),
      el('button', { class: 'link-btn gold', type: 'button', text: 'Copy address', onclick: () => copyText(stay.address) }),
    ]));

    wrap.appendChild(card);
  }
  wrap.dataset.done = '1';
}

/* ------------------------------------------------------------------ gallery */

/**
 * The shared photo album. The server hands over a null gallery when no link
 * is configured, in which case the nav button and the home card stay hidden
 * and nothing else on the page moves.
 */
function renderGallery() {
  const wrap = $('#gallery');
  const nav = $('#navGallery');
  const title = $('#galleryTitle');
  const g = S.gallery;

  if (!g || !g.url) {
    wrap.textContent = '';
    wrap.hidden = true;
    title.hidden = true;
    nav.hidden = true;
    nav.removeAttribute('href');
    return;
  }

  nav.href = g.url;
  nav.hidden = false;
  title.hidden = false;
  wrap.hidden = false;

  if (wrap.dataset.done === '1') return;   // the link never changes at runtime
  wrap.textContent = '';

  const card = el('div', { class: 'card stay' });
  card.appendChild(el('h3', { text: g.label || 'Shared album' }));
  if (g.note) card.appendChild(el('p', { class: 'notes', text: g.note }));

  card.appendChild(el('div', { class: 'link-row' }, [
    el('a', {
      class: 'link-btn gold', href: g.url,
      target: '_blank', rel: 'noopener noreferrer', text: 'Open album',
    }),
    el('button', {
      class: 'link-btn', type: 'button', text: 'Copy link',
      onclick: () => copyText(g.url),
    }),
  ]));

  wrap.appendChild(card);
  wrap.dataset.done = '1';
}

/* ---------------------------------------------------------------- day strip */

function renderDayStrip() {
  const strip = $('#dayStrip');
  strip.textContent = '';
  const today = dayKeyIn(new Date().toISOString());

  for (const day of S.days) {
    const d = new Date(`${day}T12:00:00Z`);
    const dow = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(d);
    const dom = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric' }).format(d);
    const count = S.activities.filter((a) => a.day === day).length;
    const special = S.specialDays[day];

    const dots = el('div', { class: 'dots' });
    for (let i = 0; i < Math.min(count, 4); i++) dots.appendChild(el('span', { class: 'dot' }));

    const pill = el('button', {
      class: `day-pill${day === today ? ' today' : ''}`,
      type: 'button', role: 'tab',
      'aria-selected': String(day === S.selectedDay),
      'aria-label': `${dayLabel(day, true)}, ${count} ${count === 1 ? 'activity' : 'activities'}`,
      onclick: () => { S.selectedDay = day; render(); },
    }, [
      el('span', { class: 'dow', text: dow }),
      el('span', { class: 'dom', text: dom }),
      dots,
    ]);
    if (special) {
      pill.appendChild(el('span', {
        class: 'star', title: special.label,
        text: special.kind === 'nye' ? '★' : '•',
      }));
    }
    strip.appendChild(pill);
  }

  const active = strip.querySelector('[aria-selected="true"]');
  if (active) active.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

/* ------------------------------------------------------------------ day view */

const PX_PER_MIN = 1.3;
const MIN_EV_PX = 44;

function layoutColumns(items) {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const clusters = [];
  let cluster = [];
  let clusterEnd = -1;
  for (const item of sorted) {
    if (cluster.length && item.startMin >= clusterEnd) { clusters.push(cluster); cluster = []; clusterEnd = -1; }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  if (cluster.length) clusters.push(cluster);

  for (const group of clusters) {
    const cols = [];
    for (const item of group) {
      let placed = false;
      for (let c = 0; c < cols.length; c++) {
        if (cols[c] <= item.startMin) { item.col = c; cols[c] = item.endMin; placed = true; break; }
      }
      if (!placed) { item.col = cols.length; cols.push(item.endMin); }
    }
    for (const item of group) item.cols = cols.length;
  }
  return sorted;
}

function renderDayView() {
  const day = S.selectedDay;
  const idx = S.days.indexOf(day);
  const special = S.specialDays[day];

  const title = $('#dayTitle');
  title.textContent = dayLabel(day, true);
  if (special) title.appendChild(el('span', { class: `badge ${special.kind}`, text: special.label }));

  const all = S.activities.filter((a) => a.day === day);
  const list = dayActivities(day);
  const costs = list.filter((a) => Number.isFinite(a.cost) && a.cost > 0);
  const total = costs.reduce((sum, a) => sum + a.cost, 0);
  const meta = [`${list.length} ${list.length === 1 ? 'activity' : 'activities'}`];
  if (S.mineOnly && S.me && all.length !== list.length) meta.push(`${all.length - list.length} hidden`);
  if (total > 0) meta.push(`${money(total, costs[0].currency)} each`);
  $('#dayMeta').textContent = meta.join(' · ');

  $('#prevDay').disabled = idx <= 0;
  $('#nextDay').disabled = idx >= S.days.length - 1;

  // All-day strip
  const strip = $('#allDayStrip');
  strip.textContent = '';
  for (const a of list.filter((x) => x.all_day)) {
    strip.appendChild(el('button', {
      class: 'allday-item', type: 'button', onclick: () => openSheet(a),
    }, [
      el('span', { class: 'tag', text: 'All day' }),
      el('span', { class: 't', text: a.title }),
      attendeeRow(a, 3).row,
    ]));
  }

  // Timed events
  const timeline = $('#timeline');
  timeline.textContent = '';
  timeline.style.height = '';
  const timed = list.filter((a) => !a.all_day);

  if (timed.length === 0) {
    timeline.appendChild(el('p', {
      class: 'tl-empty',
      text: list.length ? 'Nothing else with a set time.' : 'Nothing planned yet.',
    }));
    return;
  }

  const items = timed.map((a) => {
    const startMin = minutesIn(a.start_utc);
    let endMin = a.end_utc ? minutesIn(a.end_utc) : startMin + 60;
    if (endMin <= startMin) endMin = 1440;                   // runs past midnight
    return { a, startMin, endMin, col: 0, cols: 1 };
  });

  const minStart = Math.min(...items.map((i) => i.startMin));
  const maxEnd = Math.max(...items.map((i) => i.endMin));
  const winStart = Math.max(0, Math.floor(minStart / 60) * 60 - 60);
  const winEnd = Math.min(1440, Math.ceil(maxEnd / 60) * 60 + 60);
  const height = (winEnd - winStart) * PX_PER_MIN;
  timeline.style.height = `${height}px`;

  const hours = el('div', { class: 'tl-hours' });
  for (let m = winStart; m <= winEnd; m += 60) {
    const top = (m - winStart) * PX_PER_MIN;
    const hh = String(Math.floor(m / 60) % 24).padStart(2, '0');
    hours.appendChild(el('div', { class: 'tl-hour', style: `top:${top}px` }, [el('span', { text: `${hh}:00` })]));
    if (m + 30 < winEnd) hours.appendChild(el('div', { class: 'tl-half', style: `top:${top + 30 * PX_PER_MIN}px` }));
  }
  timeline.appendChild(hours);

  const events = el('div', { class: 'tl-events', style: `height:${height}px` });
  for (const item of layoutColumns(items)) {
    const { a } = item;
    const top = (item.startMin - winStart) * PX_PER_MIN;
    const rawHeight = (item.endMin - item.startMin) * PX_PER_MIN;
    const h = Math.max(MIN_EV_PX, rawHeight - 3);
    const widthPct = 100 / item.cols;
    const compact = item.cols > 2 || h < 56;
    const foot = attendeeRow(a, item.cols > 1 ? 3 : 6);

    // Avatars only where there is genuinely room for them. Below this the
    // count on the time line carries the same information in one line, so a
    // short event can never have its title crowded.
    const showFaces = !compact && !foot.empty && h >= 104;

    let when = a.end_utc ? `${hhmmIn(a.start_utc)}–${hhmmIn(a.end_utc)}` : hhmmIn(a.start_utc);
    if (foot.ins) when += ` · ${foot.ins} in`;
    // Only in a full-width box; in a split column it just ellipsises away.
    if (foot.maybes && !compact && item.cols === 1) when += ` · ${foot.maybes} maybe`;

    events.appendChild(el('button', {
      class: `ev${isMine(a) ? ' mine' : ''}${compact ? ' compact' : ''}`,
      type: 'button',
      style: `top:${top}px;height:${h}px;left:calc(${item.col * widthPct}% + 1px);`
           + `width:calc(${widthPct}% - 4px);border-left-color:${rsvpColor(a)}`,
      onclick: () => openSheet(a),
    }, [
      el('span', { class: 'ev-time', text: when }),
      el('span', { class: 'ev-title', text: a.title }),
      showFaces ? foot.row : null,
    ]));
  }
  timeline.appendChild(events);

  // Current-time marker
  const nowIso = new Date().toISOString();
  if (dayKeyIn(nowIso) === day) {
    const nowMin = minutesIn(nowIso);
    if (nowMin >= winStart && nowMin <= winEnd) {
      timeline.appendChild(el('div', {
        class: 'tl-now',
        style: `top:${(nowMin - winStart) * PX_PER_MIN}px`,
        'aria-label': `Now, ${hhmmIn(nowIso)} London time`,
      }));
    }
  }
}

function rsvpColor(a) {
  const st = myStatus(a.id);
  if (st === 'in') return 'var(--pine-bright)';
  if (st === 'maybe') return 'var(--maybe)';
  if (st === 'out') return 'var(--line)';
  return 'var(--gold)';
}

/* --------------------------------------------------------------- agenda view */

function renderAgenda() {
  const wrap = $('#agendaView');
  wrap.textContent = '';
  const today = dayKeyIn(new Date().toISOString());

  for (const day of S.days) {
    const list = dayActivities(day).sort((a, b) =>
      (b.all_day - a.all_day)
      || a.start_utc.localeCompare(b.start_utc)
      || a.title.localeCompare(b.title));
    const special = S.specialDays[day];
    const costs = list.filter((a) => Number.isFinite(a.cost) && a.cost > 0);
    const total = costs.reduce((s, a) => s + a.cost, 0);

    const section = el('section', { class: 'agenda-day' }, [
      el('div', { class: 'agenda-head' }, [
        el('h3', { text: dayLabel(day, true) + (day === today ? ' · today' : '') }),
        special ? el('span', { class: `badge ${special.kind}`, text: special.label }) : null,
        total > 0 ? el('span', { class: 'cost', text: `${money(total, costs[0].currency)} each` }) : null,
      ]),
    ]);

    if (list.length === 0) {
      section.appendChild(el('p', { class: 'agenda-empty', text: 'Nothing planned yet' }));
    } else {
      const ul = el('div', { class: 'agenda-list' });
      for (const a of list) {
        const when = a.all_day
          ? el('span', { class: 'at', text: 'All day' })
          : el('span', { class: 'at' }, [
            document.createTextNode(hhmmIn(a.start_utc)),
            a.end_utc ? el('small', { text: `– ${hhmmIn(a.end_utc)}` }) : null,
          ]);

        const bits = [];
        // The time column is London. Anything else would be two unlabelled
        // numbers stacked on top of each other, so the local time reads here.
        if (!a.all_day && S.showLocal && LOCAL_TZ !== LONDON) {
          bits.push(`${hhmmIn(a.start_utc, LOCAL_TZ)} your time`);
        }
        if (a.location_name) bits.push(a.location_name);
        if (Number.isFinite(a.cost) && a.cost > 0) bits.push(money(a.cost, a.currency));
        const rs = rsvpsFor(a.id);
        const ins = rs.filter((r) => r.status === 'in').length;
        const maybes = rs.filter((r) => r.status === 'maybe').length;
        if (ins || maybes) bits.push(`${ins} in${maybes ? ` · ${maybes} maybe` : ''}`);

        ul.appendChild(el('button', {
          class: `agenda-item${isMine(a) ? ' mine' : ''}`, type: 'button',
          style: `border-left-color:${rsvpColor(a)}`,
          onclick: () => openSheet(a),
        }, [
          when,
          el('span', {}, [
            el('span', { class: 'ttl', text: a.title }),
            bits.length ? el('span', { class: 'meta', text: bits.join(' · ') }) : null,
            attendeeRow(a, 8).row,
          ]),
        ]));
      }
      section.appendChild(ul);
    }
    wrap.appendChild(section);
  }
}

/* --------------------------------------------------------------- detail sheet */

let sheetNode = null;

function closeSheet() {
  if (sheetNode) { sheetNode.remove(); sheetNode = null; }
  document.body.style.overflow = '';
}

function openSheet(activity) {
  closeSheet();
  const a = S.activities.find((x) => x.id === activity.id) || activity;

  const when = a.all_day
    ? 'All day'
    : (a.end_utc ? `${hhmmIn(a.start_utc)} – ${hhmmIn(a.end_utc)}` : hhmmIn(a.start_utc));

  const sheet = el('div', { class: 'sheet' }, [
    el('div', { class: 'sheet-grab' }),
    el('h2', { text: a.title }),
    el('p', {
      class: 'sheet-when',
      text: `${dayLabel(a.day, true)} · ${when}${a.all_day ? '' : ' London'}`,
    }),
    (!a.all_day && LOCAL_TZ !== LONDON)
      ? el('p', {
        class: 'sheet-local',
        text: `${hhmmIn(a.start_utc, LOCAL_TZ)}${a.end_utc ? ` – ${hhmmIn(a.end_utc, LOCAL_TZ)}` : ''} your time`,
      })
      : null,
    countLine(a),
    attendeeRow(a).row,
    rsvpRow(a),
  ]);

  if (a.location_name || a.location_address) {
    const parts = [el('b', { text: 'Where: ' }), document.createTextNode(a.location_name || '')];
    if (a.location_address && a.location_address !== a.location_name) {
      parts.push(document.createTextNode(`${a.location_name ? ' — ' : ''}${a.location_address}`));
    }
    sheet.appendChild(el('p', { class: 'sheet-row' }, parts));
  }
  const links = mapLinks(a);
  if (links) sheet.appendChild(links);

  if (a.booking_url) {
    sheet.appendChild(el('a', {
      class: 'link-btn gold', href: a.booking_url, target: '_blank', rel: 'noopener noreferrer',
      text: 'Open booking link', style: 'margin-top:8px',
    }));
  }
  if (Number.isFinite(a.cost) && a.cost > 0) {
    sheet.appendChild(el('p', { class: 'sheet-row' }, [
      el('b', { text: 'Cost: ' }),
      document.createTextNode(`${money(a.cost, a.currency)} each`),
    ]));
  }
  if (a.notes) sheet.appendChild(el('div', { class: 'sheet-notes', text: a.notes }));
  if (a.created_by) {
    const u = userById(a.created_by);
    if (u) sheet.appendChild(el('p', { class: 'sheet-row', text: `Added by ${u.name}` }));
  } else if (a.source_uid) {
    sheet.appendChild(el('p', { class: 'sheet-row', text: 'From the Google Calendar import' }));
  }

  sheet.appendChild(el('div', { class: 'sheet-actions' }, [
    el('button', {
      class: 'link-btn', type: 'button', text: 'Edit',
      onclick: () => { closeSheet(); location.hash = `#/edit/${a.id}`; },
    }),
    el('button', { class: 'link-btn', type: 'button', text: 'Close', onclick: closeSheet }),
  ]));

  const backdrop = el('div', {
    class: 'sheet-backdrop',
    onclick: (e) => { if (e.target === backdrop) closeSheet(); },
  }, [sheet]);

  sheetNode = backdrop;
  document.body.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
}

/* ----------------------------------------------------------------- edit form */

function renderFormDays() {
  const wrap = $('#formDays');
  wrap.textContent = '';
  for (const day of S.days) {
    const d = new Date(`${day}T12:00:00Z`);
    wrap.appendChild(el('button', {
      class: 'form-day', type: 'button',
      'aria-pressed': String(day === S.formDay),
      onclick: () => { S.formDay = day; renderFormDays(); },
    }, [
      el('span', { text: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(d) }),
      el('strong', { text: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(d) }),
    ]));
  }
}

function defaultDay() {
  const today = dayKeyIn(new Date().toISOString());
  return S.days.includes(today) ? today : S.days[0];
}

function fillForm(a) {
  const f = $('#activityForm');
  f.reset();
  $('#formError').hidden = true;
  S.editing = a ? a.id : null;
  S.formDay = a ? a.day : (S.selectedDay || defaultDay());

  $('#formTitle').textContent = a ? 'Edit activity' : 'Add an activity';
  $('#saveBtn').textContent = a ? 'Save changes' : 'Add to the calendar';
  $('#deleteBtn').hidden = !a;

  if (a) {
    f.title.value = a.title || '';
    f.all_day.checked = !!a.all_day;
    f.start_time.value = a.all_day ? '' : hhmmIn(a.start_utc);
    f.end_time.value = (a.end_utc && !a.all_day) ? hhmmIn(a.end_utc) : '';
    f.location_name.value = a.location_name || '';
    f.location_address.value = a.location_address || '';
    f.booking_url.value = a.booking_url || '';
    f.cost.value = Number.isFinite(a.cost) ? a.cost : '';
    f.currency.value = a.currency || S.trip.currency;
    f.notes.value = a.notes || '';
  } else {
    f.currency.value = S.trip.currency;
    const hour = Number(hhmmIn(new Date().toISOString()).slice(0, 2));
    f.start_time.value = `${String((hour + 1) % 24).padStart(2, '0')}:00`;
  }

  renderFormDays();
  syncTimeFields();
}

function syncTimeFields() {
  const f = $('#activityForm');
  const allDay = f.all_day.checked;
  $('#timeFields').hidden = allDay;
  f.start_time.required = !allDay;
}

async function submitForm(e) {
  e.preventDefault();
  const f = e.target;
  const err = $('#formError');
  err.hidden = true;

  const body = {
    title: f.title.value,
    day: S.formDay,
    all_day: f.all_day.checked,
    start_time: f.start_time.value,
    end_time: f.end_time.value,
    location_name: f.location_name.value,
    location_address: f.location_address.value,
    booking_url: f.booking_url.value,
    cost: f.cost.value,
    currency: f.currency.value,
    notes: f.notes.value,
    created_by: S.me,
  };

  const btn = $('#saveBtn');
  btn.disabled = true;
  try {
    if (S.editing) await api(`/api/activities/${S.editing}`, { method: 'PATCH', body });
    else await api('/api/activities', { method: 'POST', body });
    toast(S.editing ? 'Saved' : 'Added to the calendar', 'good');
    S.selectedDay = body.day;
    location.hash = '#/calendar';
  } catch (e2) {
    err.textContent = e2.message;
    err.hidden = false;
    err.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } finally {
    btn.disabled = false;
  }
}

async function deleteActivity() {
  if (!S.editing) return;
  const a = S.activities.find((x) => x.id === S.editing);
  if (!confirm(`Delete "${a ? a.title : 'this activity'}"? It disappears for everyone.`)) return;
  try {
    await api(`/api/activities/${S.editing}`, { method: 'DELETE' });
    toast('Deleted', 'good');
    location.hash = '#/calendar';
  } catch (e) { toast(e.message); }
}

/* -------------------------------------------------------------------- router */

function parseRoute() {
  const raw = (location.hash || '#/home').replace(/^#\/?/, '');
  const [head, id] = raw.split('/');
  if (head === 'calendar') return { route: 'calendar' };
  if (head === 'add') return { route: 'edit', id: null };
  if (head === 'edit') return { route: 'edit', id };
  return { route: 'home' };
}

function applyRoute() {
  const { route, id } = parseRoute();
  S.route = route;
  closeSheet();

  $('#view-home').hidden = route !== 'home';
  $('#view-calendar').hidden = route !== 'calendar';
  $('#view-edit').hidden = route !== 'edit';

  $('#navHome').setAttribute('aria-current', route === 'home' ? 'page' : 'false');
  $('#navCal').setAttribute('aria-current', route === 'calendar' ? 'page' : 'false');
  $('#navAdd').setAttribute('aria-current', route === 'edit' ? 'page' : 'false');

  if (route === 'edit') {
    const a = id ? S.activities.find((x) => x.id === id) : null;
    if (id && !a) { toast('That activity is gone.'); location.hash = '#/calendar'; return; }
    fillForm(a);
  }
  window.scrollTo({ top: 0 });
  render();
}

/* -------------------------------------------------------------------- render */

let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; doRender(); });
}

function doRender() {
  if (!S.trip) return;
  $('#tripName').textContent = S.trip.name;
  tickClock();

  const me = userById(S.me);
  const slot = $('#meAvatar');
  slot.className = `avatar avatar-sm${me ? '' : ' maybe'}`;
  slot.style.setProperty('--c', me ? me.color : 'var(--line)');
  slot.textContent = me ? me.initials : '?';
  $('#switchBtn').setAttribute('aria-label', me ? `You are ${me.name}. Switch person.` : 'Choose who you are');

  if (S.route === 'home') {
    renderUpcoming();
    renderStays();
    renderGallery();
  } else if (S.route === 'calendar') {
    if (!S.selectedDay || !S.days.includes(S.selectedDay)) S.selectedDay = defaultDay();
    $('#tabDay').setAttribute('aria-selected', String(S.view === 'day'));
    $('#tabAgenda').setAttribute('aria-selected', String(S.view === 'agenda'));
    $('#mineOnly').checked = S.mineOnly;
    $('#dayView').hidden = S.view !== 'day';
    $('#agendaView').hidden = S.view !== 'agenda';
    renderDayStrip();
    if (S.view === 'day') renderDayView(); else renderAgenda();
  }
}

/* ---------------------------------------------------------------- real-time */

let es = null;
let connected = true;

function setConnected(ok) {
  if (ok === connected) return;
  connected = ok;
  $('#conn').hidden = ok;
}

function connect() {
  try { if (es) es.close(); } catch { /* ignore */ }
  es = new EventSource('/api/stream');

  es.addEventListener('open', () => setConnected(true));
  es.addEventListener('state', (e) => {
    setConnected(true);
    try { applyState(JSON.parse(e.data)); } catch { /* ignore a bad frame */ }
  });
  es.addEventListener('error', () => {
    setConnected(false);
    // EventSource retries on its own; this is the belt-and-braces path for
    // browsers that give up (iOS Safari after a long spell in the background).
    if (es && es.readyState === EventSource.CLOSED) setTimeout(connect, 2500);
  });
}

// Coming back from the background: refetch everything, then reconnect if needed.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  try {
    applyState(await api('/api/state'));
    setConnected(true);
  } catch { setConnected(false); }
  if (!es || es.readyState === EventSource.CLOSED) connect();
});

/* --------------------------------------------------------------------- snow */

function startSnow() {
  if (REDUCED) return;
  const canvas = $('#snow');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let flakes = [];
  let raf = null;

  function size() {
    const r = canvas.getBoundingClientRect();
    if (r.width === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(r.width / 14);
    flakes = Array.from({ length: n }, () => ({
      x: Math.random() * r.width,
      y: Math.random() * r.height,
      r: 0.7 + Math.random() * 1.5,
      vy: 0.14 + Math.random() * 0.4,
      vx: -0.12 + Math.random() * 0.24,
      a: 0.3 + Math.random() * 0.45,
    }));
  }

  function frame() {
    const r = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, r.width, r.height);
    for (const f of flakes) {
      f.y += f.vy; f.x += f.vx;
      if (f.y > r.height) { f.y = -2; f.x = Math.random() * r.width; }
      if (f.x < -2) f.x = r.width; else if (f.x > r.width + 2) f.x = 0;
      ctx.globalAlpha = f.a;
      ctx.fillStyle = f.r > 1.7 ? '#D4AF37' : '#F8F4E9';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }

  size();
  frame();
  window.addEventListener('resize', size, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (raf) { cancelAnimationFrame(raf); raf = null; }
    } else if (!raf) { frame(); }
  });
}

/* -------------------------------------------------------------------- swipe */

function wireSwipe(node) {
  let x0 = null;
  let y0 = null;
  node.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  node.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0;
    const dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 45) return;
    stepDay(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function stepDay(delta) {
  const idx = S.days.indexOf(S.selectedDay);
  const next = idx + delta;
  if (next < 0 || next >= S.days.length) return;
  S.selectedDay = S.days[next];
  render();
}

/* --------------------------------------------------------------------- boot */

function wire() {
  $('#switchBtn').addEventListener('click', () => showWho(true));
  $('#clockBtn').addEventListener('click', () => {
    S.showLocal = !S.showLocal;
    store.set('ldn.showLocal', S.showLocal);
    render();
  });

  $('#tabDay').addEventListener('click', () => { S.view = 'day'; store.set('ldn.view', 'day'); render(); });
  $('#tabAgenda').addEventListener('click', () => { S.view = 'agenda'; store.set('ldn.view', 'agenda'); render(); });
  $('#mineOnly').addEventListener('change', (e) => {
    if (e.target.checked && !S.me) { e.target.checked = false; showWho(true); return; }
    S.mineOnly = e.target.checked;
    store.set('ldn.mineOnly', S.mineOnly);
    render();
  });

  $('#prevDay').addEventListener('click', () => stepDay(-1));
  $('#nextDay').addEventListener('click', () => stepDay(1));
  wireSwipe($('#dayView'));

  const form = $('#activityForm');
  form.addEventListener('submit', submitForm);
  form.all_day.addEventListener('change', syncTimeFields);
  $('#cancelBtn').addEventListener('click', () => { location.hash = S.editing ? '#/calendar' : '#/home'; });
  $('#deleteBtn').addEventListener('click', deleteActivity);

  window.addEventListener('hashchange', applyRoute);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
}

async function boot() {
  try {
    const data = await api('/api/bootstrap');
    S.trip = data.trip;
    S.days = data.days;
    S.specialDays = data.specialDays || {};
    S.participants = data.participants || [];
    S.stays = data.stays || [];
    S.gallery = data.gallery || null;
    S.activities = data.activities || [];
    S.rsvps = data.rsvps || [];
    S.rev = data.rev || 0;
    S.selectedDay = defaultDay();
  } catch (err) {
    $('#fatalMsg').textContent = err.message;
    $('#fatal').hidden = false;
    return;
  }

  // A stored identity that is no longer in the roster is dropped quietly.
  if (S.me && !userById(S.me)) S.me = null;

  wire();
  showWho(!S.me);
  applyRoute();
  startSnow();
  connect();

  setInterval(tickClock, 15000);
  // Re-render every minute so the now-marker and "in X min" stay honest.
  setInterval(() => { if (!document.hidden) render(); }, 60000);
}

boot();
