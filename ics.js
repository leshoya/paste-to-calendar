// Two zero-setup ways out: an .ics file, or a prefilled Google Calendar link.

import { toCompactUtc } from './tz.js';

function escapeIcs(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** RFC 5545 wants lines folded at 75 octets. */
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let current = '';
  let width = 0;
  for (const ch of line) {
    const size = new TextEncoder().encode(ch).length;
    if (width + size > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = '';
      width = 0;
    }
    current += ch;
    width += size;
  }
  if (current) out.push(current);
  return out.join('\r\n ');
}

function dateOnly(event) {
  return `${event.year}${String(event.monthIndex + 1).padStart(2, '0')}${String(event.day).padStart(2, '0')}`;
}

function nextDayOnly(event) {
  const d = new Date(Date.UTC(event.year, event.monthIndex, event.day + 1));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function buildIcs(events, { calendarName = 'Paste to Calendar' } = {}) {
  const stamp = toCompactUtc(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Paste to Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(calendarName)}`
  ];

  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.uid || ev.id}@paste-to-calendar`);
    lines.push(`DTSTAMP:${stamp}`);
    if (ev.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${dateOnly(ev)}`);
      lines.push(`DTEND;VALUE=DATE:${nextDayOnly(ev)}`);
    } else {
      lines.push(`DTSTART:${toCompactUtc(new Date(ev.start))}`);
      lines.push(`DTEND:${toCompactUtc(new Date(ev.end))}`);
    }
    lines.push(fold(`SUMMARY:${escapeIcs(ev.title)}`));
    if (ev.description) lines.push(fold(`DESCRIPTION:${escapeIcs(ev.description)}`));
    if (ev.location) lines.push(fold(`LOCATION:${escapeIcs(ev.location)}`));
    if (ev.url) lines.push(fold(`URL:${escapeIcs(ev.url)}`));
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function googleTemplateUrl(ev, targetZone) {
  const dates = ev.allDay
    ? `${dateOnly(ev)}/${nextDayOnly(ev)}`
    : `${toCompactUtc(new Date(ev.start))}/${toCompactUtc(new Date(ev.end))}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title || '',
    dates,
    details: ev.description || '',
    location: ev.location || '',
    ctz: targetZone
  });
  const query = params.toString().replace(/([?&]|^)dates=([^&]+)/, (_, lead, value) =>
    `${lead}dates=${value.replace(/%2F/gi, '/')}`
  );
  return `https://calendar.google.com/calendar/render?${query}`;
}
