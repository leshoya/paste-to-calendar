// Time zone helpers. No dependencies, no network -- everything rides on Intl.

export const TZ_ALIASES = {
  et: 'America/New_York', est: 'America/New_York', edt: 'America/New_York',
  eastern: 'America/New_York',
  ct: 'America/Chicago', cst: 'America/Chicago', cdt: 'America/Chicago',
  central: 'America/Chicago',
  mt: 'America/Denver', mst: 'America/Denver', mdt: 'America/Denver',
  mountain: 'America/Denver',
  pt: 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles',
  pacific: 'America/Los_Angeles',
  akt: 'America/Anchorage', akst: 'America/Anchorage', akdt: 'America/Anchorage',
  alaska: 'America/Anchorage',
  hst: 'Pacific/Honolulu', hast: 'Pacific/Honolulu', hadt: 'Pacific/Honolulu',
  hawaii: 'Pacific/Honolulu',
  ast: 'America/Halifax', adt: 'America/Halifax',
  utc: 'UTC', gmt: 'UTC', z: 'UTC',
  bst: 'Europe/London', wet: 'Europe/Lisbon', west: 'Europe/Lisbon',
  cet: 'Europe/Paris', cest: 'Europe/Paris',
  eet: 'Europe/Athens', eest: 'Europe/Athens',
  ist: 'Asia/Kolkata', pkt: 'Asia/Karachi',
  jst: 'Asia/Tokyo', kst: 'Asia/Seoul',
  sgt: 'Asia/Singapore', hkt: 'Asia/Hong_Kong',
  aest: 'Australia/Sydney', aedt: 'Australia/Sydney',
  acst: 'Australia/Adelaide', acdt: 'Australia/Adelaide',
  awst: 'Australia/Perth',
  nzst: 'Pacific/Auckland', nzdt: 'Pacific/Auckland'
};

/** Every abbreviation the parser will recognise, longest first so `EST` wins over `ES`. */
export const TZ_TOKEN_PATTERN = Object.keys(TZ_ALIASES)
  .sort((a, b) => b.length - a.length)
  .join('|');

export function toIana(abbrev) {
  if (!abbrev) return null;
  const key = String(abbrev).trim().toLowerCase().replace(/[^a-z]/g, '');
  return TZ_ALIASES[key] || null;
}

export function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidZone(zone) {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Offset of `zone` from UTC, in milliseconds, at the given instant. */
export function zoneOffsetMs(zone, date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const parts = {};
  for (const p of dtf.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  let hour = parseInt(parts.hour, 10);
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(
    +parts.year, +parts.month - 1, +parts.day,
    hour, +parts.minute, +parts.second
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Turn a wall-clock reading in `zone` into a real instant.
 * e.g. wallToInstant(2026, 7, 3, 12, 0, 'America/New_York') -> 16:00 UTC
 */
export function wallToInstant(year, monthIndex, day, hour, minute, zone) {
  const naive = Date.UTC(year, monthIndex, day, hour, minute, 0);
  let ts = naive;
  for (let i = 0; i < 3; i++) {
    ts = naive - zoneOffsetMs(zone, new Date(ts));
  }
  return new Date(ts);
}

/** Wall-clock fields of an instant as seen in `zone`. */
export function instantToWall(date, zone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
  const p = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  let hour = parseInt(p.hour, 10);
  if (hour === 24) hour = 0;
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour, minute: +p.minute
  };
}

/** "2026-08-03" as read in `zone`. Feeds an <input type="date">. */
export function isoDateIn(date, zone) {
  const w = instantToWall(date, zone);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

/** "14:30" as read in `zone`. Feeds an <input type="time">. */
export function isoTimeIn(date, zone) {
  const w = instantToWall(date, zone);
  return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
}

export function formatDayLabel(date, zone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone, weekday: 'short', month: 'short', day: 'numeric'
  }).format(date);
}

export function formatTimeLabel(date, zone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true
  }).format(date).replace(/\s/g, ' ');
}

/** Short zone name for a given instant, e.g. "EDT". */
export function zoneAbbrev(date, zone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, timeZoneName: 'short'
    }).formatToParts(date);
    const found = parts.find(p => p.type === 'timeZoneName');
    return found ? found.value : zone;
  } catch {
    return zone;
  }
}

/** Compact UTC stamp for .ics and Google template links: 20260803T160000Z */
export function toCompactUtc(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** A short, sensible list for the settings dropdown. */
export const COMMON_ZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
  'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu',
  'America/Toronto', 'America/Vancouver', 'America/Mexico_City',
  'America/Sao_Paulo', 'UTC', 'Europe/London', 'Europe/Dublin', 'Europe/Paris',
  'Europe/Berlin', 'Europe/Madrid', 'Europe/Athens', 'Africa/Lagos',
  'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata',
  'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Tokyo',
  'Asia/Seoul', 'Australia/Perth', 'Australia/Sydney', 'Pacific/Auckland'
];
