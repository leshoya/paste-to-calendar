// Runs the parts that must outlive the popup: OAuth and the Calendar API calls.

const CAL_API = 'https://www.googleapis.com/calendar/v3';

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

function toApiBody(ev, targetZone) {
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
  return body;
}

async function insertOne(token, calendarId, ev, targetZone) {
  const id = await stableEventId(ev);
  const body = { ...toApiBody(ev, targetZone), id };
  const url = `${CAL_API}/calendars/${encodeURIComponent(calendarId)}/events`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (res.status === 409) {
    // Same event id already on the calendar -- update it rather than complain.
    const patch = await fetch(
      `${CAL_API}/calendars/${encodeURIComponent(calendarId)}/events/${id}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(toApiBody(ev, targetZone))
      }
    );
    if (patch.ok) return { status: 'updated', link: (await patch.json()).htmlLink };
    return { status: 'exists' };
  }

  if (!res.ok) {
    const text = await res.text();
    const error = new Error(`${res.status}: ${text.slice(0, 300)}`);
    error.httpStatus = res.status;
    throw error;
  }
  const json = await res.json();
  return { status: 'added', link: json.htmlLink };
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

  const results = [];
  for (const ev of events) {
    try {
      const r = await insertOne(token, calendarId || 'primary', ev, targetZone);
      results.push({ title: ev.title, ...r });
    } catch (e) {
      if (e.httpStatus === 401 && token) {
        await dropToken(token);
        try {
          token = await getToken(true);
          const r = await insertOne(token, calendarId || 'primary', ev, targetZone);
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
  // If the popup closed while we worked, it can pick these up next time it opens.
  await chrome.storage.session.set({ lastAddResult: results });
  return { ok: true, results };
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
