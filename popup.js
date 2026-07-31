import { parseSchedule } from './parser.js';
import { buildIcs, googleTemplateUrl } from './ics.js';
import {
  localZone, wallToInstant, isoDateIn, isoTimeIn,
  formatTimeLabel, zoneAbbrev, isValidZone
} from './tz.js';

const DEFAULTS = {
  targetZone: localZone(),
  sourceZone: '',
  defaultMinutes: 60,
  calendarId: 'primary',
  model: 'claude-sonnet-5'
};

const el = id => document.getElementById(id);
const ledger = el('ledger');

let settings = { ...DEFAULTS };
let apiKey = '';
let events = [];
let expanded = new Set();

// ------------------------------------------------------------------ startup

init();

async function init() {
  const sync = await chrome.storage.sync.get(DEFAULTS);
  settings = { ...DEFAULTS, ...sync };
  if (!isValidZone(settings.targetZone)) settings.targetZone = localZone();

  const local = await chrome.storage.local.get(['anthropicKey', 'lastInput']);
  apiKey = local.anthropicKey || '';
  if (apiKey) el('aiToggleWrap').hidden = false;

  el('zoneChip').textContent = `Times in ${zoneAbbrev(new Date(), settings.targetZone)} \u00b7 ${settings.targetZone}`;

  renderEmpty('Paste a schedule above, then choose Read events.');
  wire();

  const session = await chrome.storage.session.get(['pendingSelection', 'lastAddResult']);
  if (session.lastAddResult) {
    showResults(session.lastAddResult);
    await chrome.storage.session.remove('lastAddResult');
  }
  if (session.pendingSelection) {
    el('input').value = session.pendingSelection;
    await chrome.storage.session.remove('pendingSelection');
    await read();
  } else if (local.lastInput) {
    el('input').value = local.lastInput;
  }
}

function wire() {
  el('readBtn').addEventListener('click', read);
  el('clearBtn').addEventListener('click', () => {
    el('input').value = '';
    events = [];
    el('notices').innerHTML = '';
    el('footer').hidden = true;
    setStatus('');
    renderEmpty('Paste a schedule above, then choose Read events.');
    chrome.storage.local.remove('lastInput');
  });
  el('settingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
  el('input').addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') read();
  });
  el('toggleAll').addEventListener('click', () => {
    const turningOff = events.some(e => e.include);
    events.forEach(e => { e.include = !turningOff; });
    render();
  });
  el('icsBtn').addEventListener('click', downloadIcs);
  el('linkBtn').addEventListener('click', openGoogleLinks);
  el('addBtn').addEventListener('click', addToCalendar);
}

function setStatus(text, isError = false) {
  const node = el('status');
  node.textContent = text;
  node.classList.toggle('error', isError);
}

// ------------------------------------------------------------------ reading

async function read() {
  const text = el('input').value.trim();
  el('notices').innerHTML = '';
  if (!text) {
    setStatus('Nothing to read yet.', true);
    return;
  }
  chrome.storage.local.set({ lastInput: text });

  const useAi = apiKey && el('aiToggle').checked;
  setStatus(useAi ? 'Asking Claude\u2026' : 'Reading\u2026');

  let result;
  if (useAi) {
    try {
      result = await readWithClaude(text);
    } catch (e) {
      setStatus(`Claude could not read it (${e.message}). Fell back to the built-in reader.`, true);
      result = parseSchedule(text, parseOpts());
    }
  } else {
    result = parseSchedule(text, parseOpts());
  }

  events = result.events;
  expanded = new Set();
  for (const w of result.warnings || []) addNotice(w);
  setStatus(events.length ? `Found ${events.length} event${events.length === 1 ? '' : 's'}.` : '');
  render();
}

function parseOpts() {
  return {
    targetZone: settings.targetZone,
    sourceZone: settings.sourceZone || '',
    defaultMinutes: Number(settings.defaultMinutes) || 60
  };
}

async function readWithClaude(text) {
  const res = await chrome.runtime.sendMessage({
    type: 'aiParse',
    payload: {
      text,
      apiKey,
      model: settings.model,
      todayIso: new Date().toISOString().slice(0, 10),
      targetZone: settings.targetZone
    }
  });
  if (!res || !res.ok) throw new Error(res ? res.error : 'no response');
  return { events: fromClaude(res.events), warnings: [] };
}

function fromClaude(list) {
  const minutes = Number(settings.defaultMinutes) || 60;
  const out = [];
  for (const item of list || []) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(item.date || ''));
    if (!m) continue;
    const [year, monthIndex, day] = [+m[1], +m[2] - 1, +m[3]];
    const zone = isValidZone(item.timeZone) ? item.timeZone : settings.targetZone;
    const allDay = !item.startTime;
    let start = null;
    let end = null;
    if (!allDay) {
      const [sh, sm] = String(item.startTime).split(':').map(Number);
      start = wallToInstant(year, monthIndex, day, sh || 0, sm || 0, zone);
      if (item.endTime) {
        const [eh, em] = String(item.endTime).split(':').map(Number);
        end = wallToInstant(year, monthIndex, day, eh || 0, em || 0, zone);
        if (end <= start) end = new Date(start.getTime() + minutes * 60000);
      } else {
        end = new Date(start.getTime() + minutes * 60000);
      }
    }
    out.push({
      id: `ai${out.length}`,
      include: true,
      title: item.title || 'Untitled event',
      description: item.notes || '',
      location: item.location || '',
      url: item.url || '',
      allDay,
      year, monthIndex, day,
      start: start ? start.toISOString() : null,
      end: end ? end.toISOString() : null,
      startIso: start ? start.toISOString() : item.date,
      sourceZone: zone,
      targetZone: settings.targetZone
    });
  }
  out.sort((a, b) => String(a.startIso).localeCompare(String(b.startIso)));
  return out;
}

// ---------------------------------------------------------------- rendering

function renderEmpty(message) {
  ledger.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = message;
  ledger.appendChild(p);
  el('footer').hidden = true;
}

function addNotice(text, kind = '') {
  const div = document.createElement('div');
  div.className = `notice ${kind}`.trim();
  div.textContent = text;
  el('notices').appendChild(div);
}

function render() {
  ledger.innerHTML = '';
  if (!events.length) {
    renderEmpty('No events found. Check that each date sits on its own line with a title after it.');
    return;
  }

  const zone = settings.targetZone;
  let lastDay = null;

  for (const ev of events) {
    const dayKey = ev.allDay
      ? `${ev.year}-${ev.monthIndex}-${ev.day}`
      : isoDateIn(new Date(ev.start), zone);

    if (dayKey !== lastDay) {
      lastDay = dayKey;
      const head = document.createElement('div');
      head.className = 'day-head';
      head.textContent = ev.allDay
        ? new Intl.DateTimeFormat('en-US', {
            timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
          }).format(new Date(Date.UTC(ev.year, ev.monthIndex, ev.day)))
        : new Intl.DateTimeFormat('en-US', {
            timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
          }).format(new Date(ev.start));
      ledger.appendChild(head);
    }
    ledger.appendChild(renderRow(ev, zone));
  }

  const chosen = events.filter(e => e.include).length;
  el('countText').textContent = `${chosen} of ${events.length} selected`;
  el('toggleAll').textContent = chosen ? 'Select none' : 'Select all';
  el('addBtn').disabled = chosen === 0;
  el('icsBtn').disabled = chosen === 0;
  el('linkBtn').disabled = chosen === 0;
  el('footer').hidden = false;
}

function renderRow(ev, zone) {
  const row = document.createElement('div');
  row.className = `row${ev.include ? '' : ' off'}`;

  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = ev.include;
  box.title = 'Include this event';
  box.addEventListener('change', () => { ev.include = box.checked; render(); });
  row.appendChild(box);

  // Time block: the converted time, with the original underneath it.
  const block = document.createElement('div');
  block.className = 'timeblock';
  const clock = document.createElement('div');
  if (ev.allDay) {
    clock.className = 'clock allday';
    clock.textContent = 'ALL DAY';
  } else {
    clock.className = 'clock';
    clock.textContent = formatTimeLabel(new Date(ev.start), zone);
  }
  block.appendChild(clock);

  if (!ev.allDay) {
    const origin = document.createElement('div');
    const shifted = ev.sourceZone && ev.sourceZone !== zone;
    origin.className = `origin${shifted ? ' shifted' : ''}`;
    origin.textContent = shifted
      ? `from ${formatTimeLabel(new Date(ev.start), ev.sourceZone)} ${zoneAbbrev(new Date(ev.start), ev.sourceZone)}`
      : `${zoneAbbrev(new Date(ev.start), zone)} \u00b7 ${minutesBetween(ev)} min`;
    origin.title = shifted
      ? `Written as ${formatTimeLabel(new Date(ev.start), ev.sourceZone)} in ${ev.sourceZone}`
      : '';
    block.appendChild(origin);
  }
  row.appendChild(block);

  const main = document.createElement('div');
  main.className = 'row-main';

  const title = document.createElement('input');
  title.className = 'row-title';
  title.value = ev.title;
  title.addEventListener('input', () => { ev.title = title.value; });
  main.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'row-meta';
  const bits = [];
  if (ev.location) bits.push(ev.location);
  if (ev.url) bits.push(shortenUrl(ev.url));
  if (!ev.allDay) bits.push(`ends ${formatTimeLabel(new Date(ev.end), zone)}`);
  meta.textContent = bits.join('  \u00b7  ');
  main.appendChild(meta);

  if (expanded.has(ev.id)) main.appendChild(renderDetail(ev, zone));
  row.appendChild(main);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'expand-btn';
  toggle.textContent = expanded.has(ev.id) ? 'Done' : 'Edit';
  toggle.addEventListener('click', () => {
    if (expanded.has(ev.id)) expanded.delete(ev.id);
    else expanded.add(ev.id);
    render();
  });
  row.appendChild(toggle);

  return row;
}

function renderDetail(ev, zone) {
  const wrap = document.createElement('div');
  wrap.className = 'detail';

  const dateValue = ev.allDay
    ? `${ev.year}-${pad(ev.monthIndex + 1)}-${pad(ev.day)}`
    : isoDateIn(new Date(ev.start), zone);

  wrap.appendChild(field('Date', 'date', dateValue, value => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return;
    const duration = minutesBetween(ev) * 60000;
    ev.year = +m[1]; ev.monthIndex = +m[2] - 1; ev.day = +m[3];
    if (!ev.allDay) {
      const t = isoTimeIn(new Date(ev.start), zone).split(':').map(Number);
      const start = wallToInstant(ev.year, ev.monthIndex, ev.day, t[0], t[1], zone);
      ev.start = start.toISOString();
      ev.end = new Date(start.getTime() + duration).toISOString();
      ev.sourceZone = zone;
      ev.startIso = ev.start;
    }
    render();
  }));

  if (!ev.allDay) {
    wrap.appendChild(field('Starts', 'time', isoTimeIn(new Date(ev.start), zone), value => {
      const [h, mi] = value.split(':').map(Number);
      if (Number.isNaN(h)) return;
      const duration = minutesBetween(ev) * 60000;
      const start = wallToInstant(ev.year, ev.monthIndex, ev.day, h, mi, zone);
      ev.start = start.toISOString();
      ev.end = new Date(start.getTime() + duration).toISOString();
      ev.sourceZone = zone;
      ev.startIso = ev.start;
      render();
    }));
    wrap.appendChild(field('Ends', 'time', isoTimeIn(new Date(ev.end), zone), value => {
      const [h, mi] = value.split(':').map(Number);
      if (Number.isNaN(h)) return;
      let end = wallToInstant(ev.year, ev.monthIndex, ev.day, h, mi, zone);
      if (end <= new Date(ev.start)) end = new Date(end.getTime() + 86400000);
      ev.end = end.toISOString();
      render();
    }));
  }

  wrap.appendChild(field('Location', 'text', ev.location, v => { ev.location = v; }, 'half'));
  wrap.appendChild(field('Link', 'text', ev.url, v => { ev.url = v; }, 'half'));

  const notes = document.createElement('label');
  notes.className = 'wide';
  notes.append('Details');
  const area = document.createElement('textarea');
  area.value = ev.description;
  area.addEventListener('input', () => { ev.description = area.value; });
  notes.appendChild(area);
  wrap.appendChild(notes);

  return wrap;
}

function field(label, type, value, onCommit, extraClass = '') {
  const wrap = document.createElement('label');
  if (extraClass) wrap.className = extraClass;
  wrap.append(label);
  const input = document.createElement('input');
  input.type = type;
  input.value = value || '';
  const handler = type === 'text' ? 'input' : 'change';
  input.addEventListener(handler, () => onCommit(input.value));
  wrap.appendChild(input);
  return wrap;
}

const pad = n => String(n).padStart(2, '0');

function minutesBetween(ev) {
  if (ev.allDay || !ev.start || !ev.end) return 0;
  return Math.max(1, Math.round((new Date(ev.end) - new Date(ev.start)) / 60000));
}

function shortenUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); }
  catch { return url.slice(0, 40); }
}

// ----------------------------------------------------------------- outputs

function selected() {
  return events.filter(e => e.include);
}

function downloadIcs() {
  const chosen = selected();
  if (!chosen.length) return;
  const blob = new Blob([buildIcs(chosen)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `paste-to-calendar-${new Date().toISOString().slice(0, 10)}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setStatus(`Saved ${chosen.length} event${chosen.length === 1 ? '' : 's'} to an .ics file.`);
}

function openGoogleLinks() {
  const chosen = selected();
  if (!chosen.length) return;
  if (chosen.length > 6 &&
      !confirm(`This opens ${chosen.length} Google Calendar tabs, one per event. Continue?`)) {
    return;
  }
  for (const ev of chosen) {
    chrome.tabs.create({ url: googleTemplateUrl(ev, settings.targetZone), active: false });
  }
  setStatus(`Opened ${chosen.length} prefilled Google Calendar tab${chosen.length === 1 ? '' : 's'}.`);
}

async function addToCalendar() {
  const chosen = selected();
  if (!chosen.length) return;
  el('notices').innerHTML = '';
  el('addBtn').disabled = true;
  setStatus(`Adding ${chosen.length} event${chosen.length === 1 ? '' : 's'}\u2026`);

  const res = await chrome.runtime.sendMessage({
    type: 'addEvents',
    payload: {
      events: chosen,
      calendarId: settings.calendarId || 'primary',
      targetZone: settings.targetZone
    }
  });

  el('addBtn').disabled = false;
  if (!res) {
    setStatus('No response from the extension. Try again.', true);
    return;
  }
  if (!res.ok) {
    setStatus('');
    addNotice(res.error, 'result-bad');
    return;
  }
  showResults(res);
}

function showResults(payload) {
  const results = (payload && payload.results) || [];
  const orphans = (payload && payload.orphans) || [];
  const calendarId = (payload && payload.calendarId) || settings.calendarId || 'primary';

  const added = results.filter(r => r.status === 'added').length;
  const updated = results.filter(r => r.status === 'updated' || r.status === 'exists');
  const moved = updated.filter(r => r.moved).length;
  const failed = results.filter(r => r.status === 'failed');

  if (added || updated.length) {
    const parts = [];
    if (added) parts.push(`${added} added`);
    if (updated.length) {
      parts.push(moved
        ? `${updated.length} updated, ${moved} moved to a new date`
        : `${updated.length} already there, updated in place`);
    }
    addNotice(`${parts.join(' \u00b7 ')}. Open Google Calendar to see them.`, 'result-ok');
  }
  if (failed.length) {
    addNotice(`${failed.length} could not be added. ${failed[0].error}`, 'result-bad');
  }
  for (const orphan of orphans) addOrphanNotice(orphan, calendarId);
  setStatus('');
}

/** A date as it reads on the calendar, for an event we didn't parse ourselves. */
function orphanLabel(orphan) {
  const when = orphan.when || '';
  const date = when ? new Date(when) : null;
  if (!date || Number.isNaN(date.getTime())) return orphan.title;
  const shape = when.length === 10
    ? { timeZone: 'UTC', month: 'short', day: 'numeric' }
    : { timeZone: settings.targetZone, month: 'short', day: 'numeric' };
  return `${new Intl.DateTimeFormat('en-US', shape).format(date)} \u00b7 ${orphan.title}`;
}

/** Something we added before that this text no longer lists. Never auto-deleted. */
function addOrphanNotice(orphan, calendarId) {
  const div = document.createElement('div');
  div.className = 'notice';

  const text = document.createElement('span');
  text.textContent = `Added earlier, not in this text: ${orphanLabel(orphan)}.`;
  div.appendChild(text);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'link-btn';
  btn.textContent = 'Remove from calendar';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Removing\u2026';
    const res = await chrome.runtime.sendMessage({
      type: 'removeEvents',
      payload: { ids: [orphan.id], calendarId }
    });
    if (res && res.ok && res.removed.length) {
      text.textContent = `Removed ${orphanLabel(orphan)} from your calendar.`;
      btn.remove();
    } else {
      btn.disabled = false;
      btn.textContent = 'Remove from calendar';
      text.textContent = `Could not remove ${orphanLabel(orphan)}. ${res && res.failed && res.failed[0] ? res.failed[0].error : ''}`.trim();
    }
  });
  div.appendChild(btn);

  el('notices').appendChild(div);
}
