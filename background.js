// Runs the parts that must outlive the popup: OAuth and the Calendar API calls.

const CAL_API = 'https://www.googleapis.com/calendar/v3';

// Stamped on every event we create. APP_TAG says "we made this"; KEY_TAG says
// which event it is, so a later paste can find it again after it has moved.
const APP_TAG = 'ptcApp';
const KEY_TAG = 'ptcKey';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'paste-to-calendar',
    title: 'Add selected text to Calendar',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== 'paste-to-calendar' || !info.selectionText) return;
  await chrome.storage.session.set({ pendingSelection: info.selectionText });
  try {
    await chrome.action.openPopup();
  } catch {
    // Older Chrome can't open the popup for us; the text is queued for next open.
  }
});

function getToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, token => {
      const err = chrome.runtime.lastError;
      if (err || !token) reject(new Error(err ? err.message : 'No token returned'));
      else resolve(token);
    });
  });
}

function dropToken(token) {
  return new Promise(resolve => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

/** Stable id from the event's own content, so re-adding updates instead of duplicating. */
async function stableEventId(ev) {
  const seed = `${ev.title}|${ev.start || ''}|${ev.end || ''}|${ev.year}-${ev.monthIndex}-${ev.day}`;
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(seed));
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  let out = 'ptc';
  for (const b of new Uint8Array(digest)) {
    out += alphabet[b >> 4] + alphabet[b & 15];
  }
  return out;
}

/** Identity that survives a reschedule: the title alone, normalised. */
async function seriesKey(ev) {
  const seed = String(ev.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(seed));
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  let out = '';
  for (const b of new Uint8Array(digest)) {
    out += alphabet[b >> 4] + alphabet[b & 15];
  }
  return out.slice(0, 24);
}

function calPath(calendarId, tail = '') {
  return `${CAL_API}/calendars/${encodeURIComponent(calendarId)}/events${tail}`;
}

async function apiJson(token, url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    }
  });
  if (!res.ok) {
    const error = new Error(`${res.status}: ${(await res.text()).slice(0, 300)}`);
    error.httpStatus = res.status;
    throw error;
  }
  return res.status === 204 ? null : res.json();
}

const DAY_MS = 86400000;
const draftDay = ev => Date.UTC(ev.year, ev.monthIndex, ev.day);

function existingDay(item) {
  const raw = (item.start && (item.start.dateTime || item.start.date)) || '';
  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? null
    : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Our events carrying `key`, wherever in the calendar they have since moved to. */
async function findByKey(token, calendarId, key) {
  const q = new URLSearchParams({
    privateExtendedProperty: `${KEY_TAG}=${key}`,
    showDeleted: 'false',
    maxResults: '250'
  });
  const json = await apiJson(token, calPath(calendarId, `?${q}`));
  return (json.items || []).filter(e => e.status !== 'cancelled');
}

/** Everything we created inside the span of dates the pasted text covers. */
async function findOursInRange(token, calendarId, timeMin, timeMax) {
  const q = new URLSearchParams({
    privateExtendedProperty: `${APP_TAG}=1`,
    timeMin, timeMax,
    showDeleted: 'false',
    maxResults: '250'
  });
  const json = await apiJson(token, calPath(calendarId, `?${q}`));
  return (json.items || []).filter(e => e.status !== 'cancelled');
}

/** An event from an older build, which carries no tags but has a known id. */
async function findLegacy(token, calendarId, ev) {
  try {
    const found = await apiJson(token, calPath(calendarId, `/${await stableEventId(ev)}`));
    return found && found.status !== 'cancelled' ? found : null;
  } catch {
    return null;
  }
}

/**
 * Pair each draft with the calendar event it should replace. Same-date matches
 * are claimed first, so two dates sharing a title can't steal each other's.
 */
function pairUp(drafts, byKey) {
  const taken = new Set();
  const paired = new Map();
  for (const pass of ['exact', 'nearest']) {
    for (const { ev, key } of drafts) {
      if (paired.has(ev.id)) continue;
      const pool = (byKey.get(key) || []).filter(i => !taken.has(i.id));
      if (!pool.length) continue;
      const want = draftDay(ev);
      let pick = null;
      if (pass === 'exact') {
        pick = pool.find(i => existingDay(i) === want) || null;
      } else {
        let best = null;
        for (const i of pool) {
          const day = existingDay(i);
          const gap = day === null ? Infinity : Math.abs(day - want);
          if (!best || gap < best.gap) best = { item: i, gap };
        }
        pick = best ? best.item : null;
      }
      if (pick) {
        paired.set(ev.id, pick);
        taken.add(pick.id);
      }
    }
  }
  return paired;
}

function toApiBody(ev, targetZone, key) {
  const body = {
    summary: ev.title,
    description: ev.description || undefined,
    location: ev.location || undefined,
    source: ev.url ? { title: 'Event link', url: ev.url } : undefined,
    reminders: { useDefault: true }
  };
  if (ev.allDay) {
    const pad = n => String(n).padStart(2, '0');
    const startDate = `${ev.year}-${pad(ev.monthIndex + 1)}-${pad(ev.day)}`;
    const next = new Date(Date.UTC(ev.year, ev.monthIndex, ev.day + 1));
    body.start = { date: startDate };
    body.end = {
      date: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
    };
  } else {
    body.start = { dateTime: new Date(ev.start).toISOString(), timeZone: targetZone };
    body.end = { dateTime: new Date(ev.end).toISOString(), timeZone: targetZone };
  }
  if (key) body.extendedProperties = { private: { [APP_TAG]: '1', [KEY_TAG]: key } };
  return body;
}

async function writeOne(token, calendarId, ev, targetZone, key, target) {
  const body = toApiBody(ev, targetZone, key);

  // Something already on the calendar is this event -- move it rather than clone it.
  if (target) {
    const json = await apiJson(token, calPath(calendarId, `/${target.id}`), {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
    return {
      status: 'updated',
      link: json.htmlLink,
      id: json.id,
      moved: existingDay(target) !== draftDay(ev)
    };
  }

  const id = await stableEventId(ev);
  const res = await fetch(calPath(calendarId), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, id })
  });

  if (res.status === 409) {
    // Same event id already on the calendar -- update it rather than complain.
    const json = await apiJson(token, calPath(calendarId, `/${id}`), {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
    return { status: 'updated', link: json.htmlLink, id: json.id, moved: false };
  }

  if (!res.ok) {
    const text = await res.text();
    const error = new Error(`${res.status}: ${text.slice(0, 300)}`);
    error.httpStatus = res.status;
    throw error;
  }
  const json = await res.json();
  return { status: 'added', link: json.htmlLink, id: json.id };
}

async function addEvents({ events, calendarId, targetZone }) {
  let token;
  try {
    token = await getToken(true);
  } catch (e) {
    return {
      ok: false,
      needsSetup: true,
      error: `Google sign-in failed: ${e.message}. If this says the client is not found, finish the Google Cloud setup in README.md, or use "Download .ics" instead.`
    };
  }

  const cal = calendarId || 'primary';
  const drafts = [];
  for (const ev of events) drafts.push({ ev, key: await seriesKey(ev) });

  // Look before writing: which of these are already on the calendar, and what
  // else did we put in this stretch of days that the new text no longer mentions.
  const byKey = new Map();
  let inRange = [];
  try {
    for (const key of new Set(drafts.map(d => d.key))) {
      byKey.set(key, await findByKey(token, cal, key));
    }
    const days = drafts.map(d => draftDay(d.ev));
    inRange = await findOursInRange(
      token, cal,
      new Date(Math.min(...days) - DAY_MS).toISOString(),
      new Date(Math.max(...days) + 2 * DAY_MS).toISOString()
    );
  } catch {
    // A failed lookup costs us the update path, not the ability to add.
  }

  const paired = pairUp(drafts, byKey);
  const results = [];
  const claimed = new Set();

  for (const { ev, key } of drafts) {
    const target = paired.get(ev.id) || await findLegacy(token, cal, ev);
    try {
      const r = await writeOne(token, cal, ev, targetZone, key, target);
      if (r.id) claimed.add(r.id);
      results.push({ title: ev.title, ...r });
    } catch (e) {
      if (e.httpStatus === 401 && token) {
        await dropToken(token);
        try {
          token = await getToken(true);
          const r = await writeOne(token, cal, ev, targetZone, key, target);
          if (r.id) claimed.add(r.id);
          results.push({ title: ev.title, ...r });
          continue;
        } catch (retryError) {
          results.push({ title: ev.title, status: 'failed', error: retryError.message });
          continue;
        }
      }
      results.push({ title: ev.title, status: 'failed', error: e.message });
    }
  }

  // Ours, in these days, but absent from the text just pasted -- a cancelled
  // session, most likely. Reported only; nothing is deleted without a click.
  const orphans = inRange
    .filter(i => !claimed.has(i.id))
    .map(i => ({
      id: i.id,
      title: i.summary || '(untitled)',
      when: (i.start && (i.start.dateTime || i.start.date)) || ''
    }));

  // If the popup closed while we worked, it can pick these up next time it opens.
  const payload = { results, orphans, calendarId: cal };
  await chrome.storage.session.set({ lastAddResult: payload });
  return { ok: true, ...payload };
}

async function removeEvents({ ids, calendarId }) {
  const token = await getToken(true);
  const cal = calendarId || 'primary';
  const removed = [];
  const failed = [];
  for (const id of ids || []) {
    const res = await fetch(calPath(cal, `/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    // Already gone counts as removed -- the caller wanted it off the calendar.
    if (res.ok || res.status === 404 || res.status === 410) removed.push(id);
    else failed.push({ id, error: `${res.status}` });
  }
  return { ok: true, removed, failed };
}

async function listCalendars() {
  const token = await getToken(true);
  const res = await fetch(`${CAL_API}/users/me/calendarList?minAccessRole=writer`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  const json = await res.json();
  return (json.items || []).map(c => ({
    id: c.id,
    summary: c.summary,
    primary: Boolean(c.primary)
  }));
}

async function signOut() {
  try {
    const token = await getToken(false);
    await fetch(`https://oauth2.googleapis.com/revoke?token=${token}`, { method: 'POST' });
    await dropToken(token);
  } catch {
    // Nothing cached; already signed out.
  }
  return { ok: true };
}

// ------------------------------------------------- optional: let Claude parse

const AI_SYSTEM = `You extract calendar events from pasted text.
Return ONLY a JSON array, no prose and no markdown fences. Each element:
{"title": string, "date": "YYYY-MM-DD", "startTime": "HH:MM" or null, "endTime": "HH:MM" or null,
 "timeZone": IANA zone the times are written in (e.g. "America/New_York"), "location": string, "url": string, "notes": string}
Rules: expand every date on a list into its own object; if one time is written in several zones
(e.g. "12 pm ET/9 am PT") that is ONE event, so emit it once; if a list of session times applies to
every date, emit one object per date per session and put the session name in the title;
use null for startTime when no time is given; never invent a date that is not in the text.`;

async function aiParse({ text, apiKey, model, todayIso, targetZone }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: model || 'claude-sonnet-5',
      max_tokens: 4000,
      system: AI_SYSTEM,
      messages: [{
        role: 'user',
        content: `Today is ${todayIso}. The reader's time zone is ${targetZone}.\n\n<text>\n${text}\n</text>`
      }]
    })
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const raw = (json.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const first = cleaned.indexOf('[');
  const last = cleaned.lastIndexOf(']');
  if (first === -1 || last === -1) throw new Error('The model did not return a JSON array.');
  return JSON.parse(cleaned.slice(first, last + 1));
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    addEvents: () => addEvents(msg.payload),
    removeEvents: () => removeEvents(msg.payload),
    listCalendars: () => listCalendars().then(items => ({ ok: true, items })),
    signOut: () => signOut(),
    aiParse: () => aiParse(msg.payload).then(events => ({ ok: true, events }))
  };
  const handler = handlers[msg.type];
  if (!handler) return false;
  handler()
    .then(sendResponse)
    .catch(e => sendResponse({ ok: false, error: e.message }));
  return true;
});
