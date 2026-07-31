import { COMMON_ZONES, localZone, isValidZone } from './tz.js';

const DEFAULTS = {
  targetZone: localZone(),
  sourceZone: '',
  defaultMinutes: 60,
  calendarId: 'primary',
  model: 'claude-sonnet-5'
};

const el = id => document.getElementById(id);

function zoneOptions(select, { includeAuto = false } = {}) {
  const zones = [...new Set([localZone(), ...COMMON_ZONES])].filter(isValidZone);
  if (includeAuto) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Assume it matches my zone';
    select.appendChild(opt);
  }
  for (const z of zones) {
    const opt = document.createElement('option');
    opt.value = z;
    opt.textContent = z === localZone() ? `${z} (this computer)` : z;
    select.appendChild(opt);
  }
}

function setStatus(text, isError = false) {
  el('status').textContent = text;
  el('status').classList.toggle('error', isError);
}

async function load() {
  zoneOptions(el('targetZone'));
  zoneOptions(el('sourceZone'), { includeAuto: true });

  const saved = await chrome.storage.sync.get(DEFAULTS);
  el('targetZone').value = isValidZone(saved.targetZone) ? saved.targetZone : localZone();
  el('sourceZone').value = saved.sourceZone || '';
  el('defaultMinutes').value = saved.defaultMinutes || 60;
  el('model').value = saved.model || DEFAULTS.model;

  const cached = await chrome.storage.local.get(['anthropicKey', 'calendarList']);
  el('anthropicKey').value = cached.anthropicKey || '';
  if (cached.calendarList) fillCalendars(cached.calendarList, saved.calendarId);
  else el('calendarId').value = saved.calendarId || 'primary';
}

function fillCalendars(items, selectedId) {
  const select = el('calendarId');
  select.innerHTML = '';
  for (const c of items) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.primary ? `${c.summary} (primary)` : c.summary;
    select.appendChild(opt);
  }
  select.value = selectedId && items.some(c => c.id === selectedId) ? selectedId : (items[0] ? items[0].id : 'primary');
}

el('loadCalendars').addEventListener('click', async () => {
  el('calStatus').textContent = 'Opening the Google sign-in window\u2026';
  const res = await chrome.runtime.sendMessage({ type: 'listCalendars' });
  if (!res || !res.ok) {
    el('calStatus').textContent =
      `Could not connect: ${res ? res.error : 'no response'}. Check the Google Cloud setup in README.md, or skip this and use Download .ics.`;
    return;
  }
  fillCalendars(res.items, (await chrome.storage.sync.get(DEFAULTS)).calendarId);
  await chrome.storage.local.set({ calendarList: res.items });
  el('calStatus').textContent = `Connected. ${res.items.length} calendar${res.items.length === 1 ? '' : 's'} you can write to.`;
});

el('signOut').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'signOut' });
  await chrome.storage.local.remove('calendarList');
  el('calStatus').textContent = 'Signed out.';
});

el('save').addEventListener('click', async () => {
  await chrome.storage.sync.set({
    targetZone: el('targetZone').value,
    sourceZone: el('sourceZone').value,
    defaultMinutes: Math.min(1440, Math.max(5, Number(el('defaultMinutes').value) || 60)),
    calendarId: el('calendarId').value || 'primary',
    model: el('model').value.trim() || DEFAULTS.model
  });
  const key = el('anthropicKey').value.trim();
  if (key) await chrome.storage.local.set({ anthropicKey: key });
  else await chrome.storage.local.remove('anthropicKey');
  setStatus('Saved.');
  setTimeout(() => setStatus(''), 2200);
});

load();
