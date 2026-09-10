// Turns pasted prose into event drafts. Pure functions, no DOM, no network.

import {
  TZ_TOKEN_PATTERN, toIana, wallToInstant, instantToWall, offsetZoneName, isValidZone
} from './tz.js';

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
  dec: 11, december: 11
};

const MONTH_RE = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// Written out in full as often as abbreviated: Wednesday and Saturday are not
// their own prefixes plus "day", so each name needs spelling out here.
const DOW_BARE = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nes(?:day)?)?|thu(?:r|rs(?:day)?)?|fri(?:day)?|sat(?:ur(?:day)?)?|sun(?:day)?)';
const DOW_RE = `${DOW_BARE}\\.?,?\\s+`;
// Every spelling DOW_BARE accepts, so a weekday can be turned into a number.
const DOW_INDEX = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednes: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, satur: 6, saturday: 6
};
const DAYNUM = '\\d{1,2}(?!\\d)(?:st|nd|rd|th)?';
const DAYLIST = `${DAYNUM}(?:\\s*(?:-|\u2013|\u2014|&|,|and|to|through)\\s*${DAYNUM})*`;
const SEP = '[:\\-\u2013\u2014|\u2022\u00b7\u22c5]';
const RANGE_JOIN = '\\s*(?:-|\u2013|\u2014|to|through|thru|until)\\s*';
// "August 3 weeks from now" counts weeks, it does not name the third of August.
const NOT_A_COUNT = '(?!\\s*(?:weeks?|days?|months?|years?|hours?|hrs?|minutes?|mins?|people|persons?|guests?|items?|times?|percent)\\b)';
// The date and its title are usually parted by a separator, but plenty of
// emails just run them together: "August 3 at 3:00 pm", "Aug 12, 2026 3 PM".
const STRICT = `\\s*${SEP}\\s*`;
const GAP = `(?:\\s*${SEP}\\s*|\\s*,?\\s+(?:at\\s+|@\\s*)?)`;
// Field labels invites, confirmations and itineraries put in front of a date.
// Kept in one list so LEAD can skip them and FIELD_LABEL_RE can read them back.
const FIELD_LABELS = '(?:when|date|dates|day|time|times|start(?:s|ing)?(?:\\s+time)?|' +
  'end(?:s|ing)?(?:\\s+time)?|finish(?:es)?|begins?|on|due(?:\\s+date)?|deadline|' +
  'departs?|departure|arrives?|arrival|check[-\\s]?in|check[-\\s]?out|boarding|' +
  'meeting|appointment|session|event|renewal|expires?)';
// Bullets, list numbers, and those labels.
const LEAD = '(?:[-*\u2022\u00b7>]+\\s*)?(?:\\[\\s*[x ]?\\s*\\]\\s*)?(?:\\d{1,2}[.)]\\s+)?' +
  `(?:\\b${FIELD_LABELS}\\b\\s*[:\\-\u2013\u2014]\\s*)?`;
const FIELD_LABEL_RE = new RegExp(
  `^\\s*(?:[-*\u2022\u00b7>]+\\s*)?(?:\\[\\s*[x ]?\\s*\\]\\s*)?(?:\\d{1,2}[.)]\\s+)?\\b(${FIELD_LABELS})\\b\\s*[:\\-\u2013\u2014]\\s*`,
  'i');
// "Departs: ... / Arrives: ..." and "Starts: ... / Ends: ..." are two halves of
// one event, not two events.
const START_LABEL_RE = /^(?:start(?:s|ing)?(?:\s+time)?|begins?|departs?|departure|boarding|check[-\s]?in)$/i;
const END_LABEL_RE = /^(?:end(?:s|ing)?(?:\s+time)?|finish(?:es)?|arrives?|arrival|check[-\s]?out)$/i;
// Labels worth keeping as a title when the line leaves none behind. "Time:" and
// "When:" name a field; "Deadline:" names the thing on the calendar.
const TITLE_LABEL_RE = /^(?:due(?:\s+date)?|deadline|renewal|expires?|departs?|departure|arrives?|arrival|check[-\s]?in|check[-\s]?out|boarding)$/i;

// How the date is parted from its title. TAIL_NONE is the line that is only a
// date -- "October 5" under a heading -- and captures an empty title.
const TAIL_STRICT = `${STRICT}(.+)$`;
const TAIL_GAP = `${GAP}(.+)$`;
const TAIL_NONE = '\\s*()$';
// An ISO date may be joined to its time by a bare "T".
const TAIL_ISO_STRICT = `(?:T(?=\\d)|${STRICT})(.+)$`;
const TAIL_ISO_GAP = `(?:T(?=\\d)|${GAP})(.+)$`;

const named = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(${MONTH_RE})\\.?\\s+(${DAYLIST})${NOT_A_COUNT}(?:\\s*,?\\s*(\\d{4}))?${tail}`, 'i');
// "8 October 2026" -- the same date the way most of the world writes it, and
// "the 8th of October", the way it is said out loud.
const dayFirst = tail => new RegExp(
  `^\\s*${LEAD}(?:the\\s+)?(?:${DOW_RE})?(${DAYNUM})\\s+(?:of\\s+)?(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?${tail}`, 'i');
const numeric = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?${tail}`, 'i');
// 2026-08-03 is unambiguous: always year, month, day.
const iso = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(\\d{4})-(\\d{1,2})-(\\d{1,2})${tail}`, 'i');
// 03.08.2026 is day-first by the convention of everywhere that writes it.
const dotted = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(\\d{1,2})\\.(\\d{1,2})\\.(\\d{2,4})${tail}`, 'i');
// "Oct 30 - Nov 2", a range that walks off the end of its month.
const spanned = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(${MONTH_RE})\\.?\\s+(${DAYNUM})${RANGE_JOIN}(?:${DOW_RE})?(${MONTH_RE})\\.?\\s+(${DAYNUM})(?:\\s*,?\\s*(\\d{4}))?${tail}`, 'i');
// "dinner fri oct 9 7pm" -- the date sits in the middle, title either side of
// it. Only ever accepted when what is left holds a real time.
const DATE_LINE_TRAILING = new RegExp(
  `^\\s*${LEAD}(.{0,70}?\\S)\\s+(?:${DOW_RE})?(${MONTH_RE})\\.?\\s+(${DAYLIST})${NOT_A_COUNT}(?:\\s*,?\\s*(\\d{4}))?\\s*(.*)$`, 'i');

const DATE_LINE_SPANNED = spanned(TAIL_STRICT);
const DATE_LINE_NAMED = named(TAIL_STRICT);
const DATE_LINE_DAY_FIRST = dayFirst(TAIL_STRICT);
const DATE_LINE_NUMERIC = numeric(TAIL_STRICT);
const DATE_LINE_ISO = iso(TAIL_ISO_STRICT);
const DATE_LINE_DOTTED = dotted(TAIL_STRICT);
const DATE_LINE_SPANNED_LOOSE = spanned(TAIL_GAP);
const DATE_LINE_NAMED_LOOSE = named(TAIL_GAP);
const DATE_LINE_DAY_FIRST_LOOSE = dayFirst(TAIL_GAP);
const DATE_LINE_NUMERIC_LOOSE = numeric(TAIL_GAP);
const DATE_LINE_ISO_LOOSE = iso(TAIL_ISO_GAP);
const DATE_LINE_DOTTED_LOOSE = dotted(TAIL_GAP);
// A month name or an ISO date is date enough to stand alone on its line; a
// bare "9/11" is not, so the slashed and dotted shapes keep needing a title.
const DATE_ONLY_SPANNED = spanned(TAIL_NONE);
const DATE_ONLY_NAMED = named(TAIL_NONE);
const DATE_ONLY_DAY_FIRST = dayFirst(TAIL_NONE);
const DATE_ONLY_ISO = iso(TAIL_NONE);

// "Tomorrow at 9", "this Friday", "Monday: standup" -- a date said relative to
// the day the text is being read on.
const REL_DAY_WORD = '(?:(?:the\\s+)?day\\s+after\\s+tomorrow|tomorrow(?:\\s+(?:morning|afternoon|evening|night))?|' +
  'tmrw|tmr|tonight|today|this\\s+(?:morning|afternoon|evening))';
const relDay = tail => new RegExp(`^\\s*${LEAD}(${REL_DAY_WORD})${tail}`, 'i');
const relDow = tail => new RegExp(
  `^\\s*${LEAD}(?:(this|next|upcoming|coming)\\s+)?(${DOW_BARE})\\.?${tail}`, 'i');

const REL_DAY_STRICT = relDay(TAIL_STRICT);
const REL_DAY_GAP = relDay(TAIL_GAP);
const REL_DAY_NONE = relDay(TAIL_NONE);
const REL_DOW_STRICT = relDow(TAIL_STRICT);
const REL_DOW_GAP = relDow(TAIL_GAP);
const relDowRange = tail => new RegExp(
  `^\\s*${LEAD}(?:(this|next|upcoming|coming)\\s+)?(${DOW_BARE})\\.?${RANGE_JOIN}(${DOW_BARE})\\.?${tail}`, 'i');
const REL_DOW_RANGE_STRICT = relDowRange(TAIL_STRICT);
const REL_DOW_RANGE_GAP = relDowRange(TAIL_GAP);
// "dinner w/ mum tomorrow 7pm" -- the same note-shaped line as
// DATE_LINE_TRAILING, with a relative day in place of a written date.
const REL_DAY_TRAILING = new RegExp(
  `^\\s*${LEAD}(.{0,70}?\\S)\\s+(${REL_DAY_WORD})(?![\\w'])\\s*(.*)$`, 'i');
const REL_DOW_TRAILING = new RegExp(
  `^\\s*${LEAD}(.{0,70}?\\S)\\s+(?:(this|next|upcoming|coming)\\s+)?(${DOW_BARE})(?!\\w)\\.?\\s*(.*)$`, 'i');

// A mail header carries the date the message moved, not a date to keep. The
// line above a quoted reply says the same thing in prose.
const MAIL_HEADER_RE = /^\s*(?:>+\s*)?(?:from|sent|to|cc|bcc|reply-?to|received|sender|x-[\w-]+)\s*:/i;
const QUOTE_HEADER_RE = /^\s*(?:>+\s*)?on\b.*\bwrote\s*:\s*$/i;
const FORWARD_RE = /^\s*[-_]{2,}\s*(?:forwarded|original)\s+message\s*[-_]{2,}/i;

// "every Tuesday", "weekly on Mondays", "Mondays and Wednesdays", "each weekday".
const DOW_LIST = `${DOW_BARE}s?(?:\\s*(?:,|&|and|/|or)\\s*${DOW_BARE}s?)*`;
const EVERY_RE = new RegExp(
  `\\b(?:every|each)\\s+(other\\s+|2nd\\s+|second\\s+)?(days?|weekdays?|weeks?|${DOW_LIST})\\b`, 'i');
const WEEKLY_RE = new RegExp(
  `\\b(daily|weekly|bi-?weekly|fortnightly)\\b(?:\\s+on\\s+(${DOW_LIST}))?`, 'i');
const PLURAL_DOW_RE = new RegExp(`\\b(?:on\\s+)?(${DOW_BARE}s(?:\\s*(?:,|&|and|/)\\s*${DOW_BARE}s)*)\\b`, 'i');
const DOW_SCAN_RE = new RegExp(DOW_BARE, 'gi');

const START_BOUND_RE = /\b(?:starting|starts|start|beginning|begins|from|as\s+of)\s+(?:on\s+)?(.+)$/i;
const END_BOUND_RE = /\b(?:through|thru|until|till|ending|ends|to)\s+(?:on\s+)?(.+)$/i;
const COUNT_BOUND_RE = /\bfor\s+(\d{1,2})\s+(weeks?|sessions?|occurrences?|times|meetings?)\b/i;
const DATE_RANGE_TAIL_RE = new RegExp(
  `(?:,|\\bfrom\\b|\\bbetween\\b)?\\s*((?:${MONTH_RE})\\.?\\s+${DAYNUM}(?:\\s*,?\\s*\\d{4})?)` +
  `${RANGE_JOIN}((?:${MONTH_RE})\\.?\\s+${DAYNUM}(?:\\s*,?\\s*\\d{4})?)\\s*$`, 'i');
// Unanchored date finders, for reading the bounds out of a recurrence clause.
const ANY_NAMED_DATE = new RegExp(
  `(?:${DOW_RE})?(${MONTH_RE})\\.?\\s+(${DAYNUM})(?:\\s*,?\\s*(\\d{4}))?`, 'i');
const ANY_DAY_FIRST_DATE = new RegExp(
  `\\b(${DAYNUM})\\s+(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?`, 'i');
const ANY_ISO_DATE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/;
const ANY_NUMERIC_DATE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/;
// Recurrence with no stated end still has to stop somewhere.
const UNBOUNDED_OCCURRENCES = 8;
const MAX_OCCURRENCES = 60;

// How long a thing runs, when the text says so instead of giving an end time.
const DUR_UNITS = '(hours?|hrs?|h|minutes?|mins?|m)';
const DURATION_CUED_RE = new RegExp(
  '(?:\\bfor\\s+|\\blasts?\\s+(?:for\\s+)?|\\bruns?\\s+(?:for\\s+)?|' +
  '\\bduration\\s*[:\\-–]?\\s*|\\blength\\s*[:\\-–]?\\s*)' +
  `(\\d{1,3}(?:\\.\\d+)?)\\s*${DUR_UNITS}\\b(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:minutes?|mins?|m)\\b)?`, 'i');
const DURATION_PAREN_RE = new RegExp(
  `[(\\[]\\s*(\\d{1,3}(?:\\.\\d+)?)\\s*${DUR_UNITS}\\b(?:\\s*(\\d{1,2})\\s*(?:minutes?|mins?|m)\\b)?\\s*[)\\]]`, 'i');
// "a 45-minute call" names its own length without stopping being a title.
const DURATION_ADJ_RE = new RegExp(`\\b(\\d{1,3})[-–]\\s?${DUR_UNITS}\\b`, 'i');

// A zone written as a plain offset rather than a name. It has to say UTC or
// GMT: written bare, "09:00-10:00" is a range, not nine o'clock ten hours
// behind UTC. Normalisation turns an ISO suffix into this same shape.
const UTC_OFFSET_RE = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i;

// Prose that is announcing an event rather than recalling one. Only ever
// trusted alongside a date and a real clock time.
const SCHEDULE_CUE_RE = /\b(?:is\s+scheduled\s+for|are\s+scheduled\s+for|scheduled\s+for|is\s+set\s+for|will\s+be\s+held|will\s+take\s+place|takes\s+place|is\s+booked\s+for|is\s+confirmed\s+for|has\s+been\s+(?:scheduled|moved|rescheduled)\s+(?:for|to)|your\s+appointment|the\s+(?:meeting|call|interview|party|ceremony|class|session|webinar)\s+is)\b/i;
// What the cue leaves dangling once the date and time are taken out of it.
const TRAILING_CUE_RE = new RegExp(
  '\\s*\\b(?:is|are|was|were|has\\s+been|have\\s+been|will\\s+be)\\s*(?:being\\s+)?' +
  '(?:scheduled|rescheduled|booked|reserved|set|planned|confirmed|held)?\\s*(?:for|on|at|to)?\\s*$' +
  '|\\s*\\b(?:scheduled|rescheduled|booked|reserved|planned|confirmed|held)\\s+(?:for|on|at|to)\\s*$', 'i');

// Anything that looks like a written date, so the time scanner never sees it.
const DATE_MASK_RES = [
  new RegExp(`${MONTH_RE}\\.?\\s+${DAYLIST}(?:\\s*,?\\s*\\d{4})?`, 'gi'),
  new RegExp(`\\b${DAYNUM}\\s+${MONTH_RE}\\.?(?:\\s*,?\\s*\\d{4})?`, 'gi'),
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g,
  // "(UTC-05:00)" is a label on the zone, not a time anyone is meeting at.
  /\(?\b(?:UTC|GMT)\s*[+-]\s*\d{1,2}(?::\d{2})?\)?/gi,
  /\b(?:19|20)\d{2}\b/g
];

const TIME_TOKEN_RE = new RegExp(
  `(\\d{1,2})(?!\\d)(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?\\s*(?:\\(?\\s*\\b(${TZ_TOKEN_PATTERN})\\b\\s*\\)?)?`,
  'gi'
);

// "Oct 2 (Fri): Lunch" -- the bracketed weekday restates the date, it is no title.
const PAREN_DOW_RE = new RegExp(`^\\s*\\(\\s*${DOW_BARE}\\.?\\s*\\)\\s*${SEP}?\\s*`, 'i');

const RANGE_GAP_RE = /^\s*(?:-|\u2013|\u2014|to|until|till|through|thru)\s*$/i;
const CHAIN_GAP_RE = /^\s*[/|]\s*$/;

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const MEETING_HOSTS = /(zoom\.us|zoomgov\.com|teams\.microsoft|teams\.live|meet\.google|webex\.com|gotomeeting|bluejeans|whereby\.com|chime\.aws|hopin\.com|handshake\.com|brazenconnect|vfairs)/i;
const LOCATION_LINE_RE = /^\s*(?:location|where|venue|room|address|building)\s*[:\-\u2013]\s*(.+)$/i;
// What an invite leaves behind once the clock times come out: "(UTC-05:00)
// Eastern Time" strips down to "Time", which is no name for an event.
const NOISE_TITLE_RE = /^(?:standard|daylight|summer|prevailing|local)?\s*time$/i;
// "Subject: Sprint review" is a heading with a label on it.
const HEADING_LABEL_RE = /^\s*(?:subject|title|event|topic|re|fwd)\s*[:\-–—]\s*/i;
const SESSION_LABEL_RE = /\b(first|second|third|fourth|morning|afternoon|evening|night|early|late|final|last|lunch|kickoff|opening|closing)\s+sessions?\b/i;
const SESSION_NUM_RE = /\bsessions?\s*#?\s*(\d)\b/i;

const clean = s => s.replace(/\s+/g, ' ').trim();

function maskDates(text) {
  const chars = text.split('');
  for (const re of DATE_MASK_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      for (let i = m.index; i < m.index + m[0].length; i++) chars[i] = ' ';
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return chars.join('');
}

// Text copied out of an HTML email arrives with its entities intact often
// enough to be worth undoing before anything else looks at it.
const HTML_ENTITIES = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '',
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '\u2013', mdash: '\u2014', minus: '-', hellip: '\u2026',
  bull: '\u2022', middot: '\u00b7', sdot: '\u22c5', deg: '\u00b0',
  lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  laquo: '\u00ab', raquo: '\u00bb', times: '\u00d7',
  reg: '\u00ae', copy: '\u00a9', trade: '\u2122',
  euro: '\u20ac', pound: '\u00a3', yen: '\u00a5'
};

function fromCodePoint(code, original) {
  if (!Number.isFinite(code) || code < 9 || code > 0x10ffff) return original;
  try { return String.fromCodePoint(code); } catch { return original; }
}

function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, hex) => fromCodePoint(parseInt(hex, 16), m))
    .replace(/&#(\d{1,7});/g, (m, dec) => fromCodePoint(parseInt(dec, 10), m))
    .replace(/&([a-z]{2,8});/gi, (m, name) => {
      const value = HTML_ENTITIES[name.toLowerCase()];
      return value === undefined ? m : value;
    });
}

// "Eastern Time (US and Canada)" is Zoom's way of writing ET. The zone name
// itself is a token the parser knows; the region tag after it is noise.
const ZONE_REGION_RE = /\s*\((?:US(?:A)?|United\s+States)\s*(?:(?:and|&|\/)\s*Canada)?\)/gi;

function normalizeText(raw) {
  return decodeEntities(String(raw || ''))
    .replace(/\r\n?/g, '\n')
    // Every space a word processor or an HTML mail might use in place of one.
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(ZONE_REGION_RE, '')
    // An ISO timestamp carries its zone as a suffix. Said out loud it is the
    // same as "UTC+02:00", which everything downstream already reads.
    .replace(/(T\d{1,2}:\d{2}(?::\d{2})?)\s*([+-])(\d{2}):?(\d{2})\b/g, '$1 UTC$2$3:$4')
    .replace(/(T\d{1,2}:\d{2}(?::\d{2})?)Z\b/g, '$1 UTC')
    // "4 o'clock" is a bare hour wearing a flourish.
    .replace(/(\d{1,2})\s*o'?\s*clock\b/gi, '$1')
    // "3.30pm" and "3h30pm" are clock times. Only rewrite them when a meridiem
    // follows, so version numbers and decimals are left alone.
    .replace(/(\d{1,2})[.h](\d{2})(\s*(?:a\.?m\.?|p\.?m\.?))/gi, '$1:$2$3');
}

/** The offset a fixed-offset zone spells out: "UTC+2", "(GMT-04:00)", "+05:30". */
function readOffsetMinutes(text) {
  const m = text.match(UTC_OFFSET_RE);
  if (!m) return null;
  const hours = parseInt(m[2], 10);
  const minutes = m[3] ? parseInt(m[3], 10) : 0;
  if (hours > 14 || minutes > 59) return null;
  return (m[1] === '-' ? -1 : 1) * (hours * 60 + minutes);
}

function durationToMinutes(value, unit, extraMinutes) {
  const total = /^h/i.test(unit)
    ? Math.round(parseFloat(value) * 60) + (extraMinutes ? parseInt(extraMinutes, 10) : 0)
    : Math.round(parseFloat(value));
  return total > 0 && total <= 24 * 60 ? total : null;
}

/**
 * Read "for 45 minutes", "(1.5 hours)" or "Duration: 90 min" out of a fragment.
 * Returns the length and the fragment with the phrase taken out -- except for
 * the adjective form, where "a 45-minute call" is the title and stays whole.
 */
function extractDuration(text) {
  for (const re of [DURATION_PAREN_RE, DURATION_CUED_RE, DURATION_ADJ_RE]) {
    const m = text.match(re);
    if (!m) continue;
    const minutes = durationToMinutes(m[1], m[2], m[3]);
    if (!minutes) continue;
    const cleaned = re === DURATION_ADJ_RE
      ? text
      : `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    return { minutes, text: cleaned };
  }
  return { minutes: null, text };
}

// ---------------------------------------------------------------- time tokens

function tokenizeTimes(sentence) {
  const masked = maskDates(sentence)
    .replace(/\bnoon\b/gi, '12:00 pm')
    .replace(/\bmidnight\b/gi, '12:00 am');
  const tokens = [];
  TIME_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TIME_TOKEN_RE.exec(masked)) !== null) {
    if (!m[0].trim()) { TIME_TOKEN_RE.lastIndex++; continue; }
    const hour = parseInt(m[1], 10);
    if (Number.isNaN(hour) || hour > 24) continue;
    const meridiem = m[3] ? m[3][0].toLowerCase() : null;
    const minute = m[2] ? parseInt(m[2], 10) : 0;
    if (minute > 59) continue;
    const zone = toIana(m[4]);
    // Only a token carrying am/pm, ":mm" or a zone is trustworthy on its own.
    const strong = Boolean(meridiem || m[2] || zone);
    if (!strong && (hour > 24 || hour === 0)) continue;
    tokens.push({
      hour, minute, meridiem, zone,
      strong,
      start: m.index,
      end: m.index + m[0].replace(/\s+$/, '').length
    });
  }
  return { tokens, masked };
}

function applyMeridiem(hour, meridiem) {
  if (!meridiem) return hour;
  if (meridiem === 'a') return hour === 12 ? 0 : hour;
  return hour === 12 ? 12 : hour + 12;
}

/** A bare hour, read as working hours: 9 -> 09:00, 3 -> 15:00, 12 -> 12:00. */
function guessHour(hour) {
  if (hour >= 13) return hour;
  if (hour >= 7) return hour;
  return hour + 12;
}

/** Collapse tokens into spans, resolving `12-1 pm` ranges. */
function buildSpans(sentence) {
  const { tokens, masked } = tokenizeTimes(sentence);
  const spans = [];
  const used = new Set();

  for (let i = 0; i < tokens.length; i++) {
    if (used.has(i) || !tokens[i].strong) continue;
    const tok = tokens[i];
    let span = {
      startHour: applyMeridiem(tok.hour, tok.meridiem),
      startMinute: tok.minute,
      endHour: null,
      endMinute: null,
      zone: tok.zone,
      textStart: tok.start,
      textEnd: tok.end,
      hadMeridiem: Boolean(tok.meridiem)
    };

    // Case A: a bare number just before us, e.g. "12" in "12-1 pm"
    const prev = tokens[i - 1];
    if (prev && !prev.strong && !used.has(i - 1) &&
        RANGE_GAP_RE.test(masked.slice(prev.end, tok.start))) {
      let startHour = applyMeridiem(prev.hour, tok.meridiem);
      const endHour = span.startHour;
      if (startHour >= endHour && tok.meridiem) {
        startHour = applyMeridiem(prev.hour, tok.meridiem === 'a' ? 'p' : 'a');
      }
      span = {
        ...span,
        startHour, startMinute: prev.minute,
        endHour, endMinute: tok.minute,
        textStart: prev.start
      };
      used.add(i - 1);
    } else {
      // Case B: a following token that closes a range, e.g. "9:00 to 10:30 am"
      const next = tokens[i + 1];
      if (next && !used.has(i + 1) &&
          RANGE_GAP_RE.test(masked.slice(tok.end, next.start))) {
        let endHour = applyMeridiem(next.hour, next.meridiem || tok.meridiem);
        // "7:00 to 8:30 pm" is an evening, not 7 AM to 8:30 PM: a start with no
        // am/pm of its own takes the end's, unless that would overshoot it.
        if (!tok.meridiem && next.meridiem) {
          const inherited = applyMeridiem(tok.hour, next.meridiem);
          if (inherited <= endHour) {
            span.startHour = inherited;
          } else if (next.meridiem === 'p') {
            // "11:00 to 1:30 pm" crosses noon, so the start is the AM reading.
            const asAm = applyMeridiem(tok.hour, 'a');
            if (asAm <= endHour) span.startHour = asAm;
          }
        }
        if (endHour < span.startHour && !next.meridiem) endHour += 12;
        span.endHour = endHour;
        span.endMinute = next.minute;
        span.textEnd = next.end;
        span.zone = span.zone || next.zone;
        used.add(i + 1);
      }
    }
    used.add(i);
    spans.push(span);
  }

  // Nothing trustworthy anywhere, so "Standup at 9" and "Studio 3-5" would fall
  // through to all-day. Let one weak token start a span when the wording asks
  // for it -- either a cue word ahead of it, or a bare range around it.
  if (!spans.length) {
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (used.has(i) || tok.strong || tok.hour < 1 || tok.hour > 23) continue;
      const next = tokens[i + 1];
      const isRange = Boolean(next && !next.strong && next.hour >= 1 && next.hour <= 23 &&
        RANGE_GAP_RE.test(masked.slice(tok.end, next.start)));
      const cued = /(?:\b(?:at|from|starts?|starting|begins?|beginning)\s+|@\s*)$/i
        .test(masked.slice(Math.max(0, tok.start - 14), tok.start));
      if (!cued && !isRange) continue;

      const span = {
        startHour: guessHour(tok.hour),
        startMinute: tok.minute,
        endHour: null,
        endMinute: null,
        zone: tok.zone,
        textStart: tok.start,
        textEnd: tok.end,
        hadMeridiem: false,
        guessed: true
      };
      if (isRange) {
        let endHour = guessHour(next.hour);
        if (endHour <= span.startHour) endHour = Math.min(endHour + 12, 23);
        span.endHour = endHour;
        span.endMinute = next.minute;
        span.textEnd = next.end;
        used.add(i + 1);
      }
      used.add(i);
      spans.push(span);
      break;
    }
  }

  // A zone written as an offset -- "15:00 UTC+2" -- names no place to look up,
  // but "+02:00" is a zone `Intl` understands, so it stands in for one.
  const offsetMinutes = readOffsetMinutes(sentence);
  if (offsetMinutes !== null) {
    const zone = offsetZoneName(offsetMinutes);
    if (isValidZone(zone)) {
      for (const span of spans) {
        if (!span.zone) span.zone = zone;
      }
    }
  }
  return { spans, masked, tokens };
}

/**
 * "12 pm ET/11 am CT/10 am MT/9 am PT" is one time written four ways.
 * Keep the one already in the target zone, else the first with a zone.
 */
function collapseZoneChains(spans, masked, targetZone) {
  if (spans.length < 2) return spans;
  const out = [];
  let i = 0;
  while (i < spans.length) {
    const chain = [spans[i]];
    let j = i + 1;
    while (j < spans.length &&
           CHAIN_GAP_RE.test(masked.slice(spans[j - 1].textEnd, spans[j].textStart))) {
      chain.push(spans[j]);
      j++;
    }
    if (chain.length === 1) {
      out.push(chain[0]);
    } else {
      const picked =
        chain.find(s => s.zone === targetZone) ||
        chain.find(s => s.zone) ||
        chain[0];
      // The whole chain has to come out of the title, not just the one we kept,
      // or the alternatives stay glued on: "All hands /11 am CT/9 am PT".
      out.push({
        ...picked,
        textStart: Math.min(...chain.map(s => s.textStart)),
        textEnd: Math.max(...chain.map(s => s.textEnd))
      });
    }
    i = j;
  }
  return out;
}

function splitSentences(text) {
  return text
    .split(/\n+|(?<=[.!?;])\s{1,}(?=[A-Z(])/)
    .map(s => s.trim())
    .filter(Boolean);
}

function sessionLabel(sentence, indexInSentence, totalInSentence) {
  const named = sentence.match(SESSION_LABEL_RE);
  if (named && totalInSentence === 1) {
    const w = named[1];
    return w[0].toUpperCase() + w.slice(1).toLowerCase() + ' session';
  }
  const numbered = sentence.match(SESSION_NUM_RE);
  if (numbered && totalInSentence === 1) return `Session ${numbered[1]}`;
  if (totalInSentence > 1) return `Session ${indexInSentence + 1}`;
  return null;
}

// ------------------------------------------------------------------ date lines

function expandDays(raw) {
  const stripped = raw.replace(/(\d)\s*(?:st|nd|rd|th)/gi, '$1');
  const out = [];
  for (const part of stripped.split(/\s*(?:,|&|\band\b)\s*/i)) {
    const nums = (part.match(/\d{1,2}/g) || []).map(Number).filter(n => n >= 1 && n <= 31);
    if (!nums.length) continue;
    if (/-|\u2013|\u2014|\bto\b|through|thru/i.test(part) && nums.length >= 2) {
      const [from, to] = [nums[0], nums[nums.length - 1]];
      if (to >= from && to - from < 62) {
        for (let d = from; d <= to; d++) out.push(d);
        continue;
      }
    }
    out.push(...nums);
  }
  return [...new Set(out)];
}

/** Today's calendar date, as read in the zone the events will be shown in. */
function todayInZone(today, zone) {
  const w = instantToWall(today, zone);
  return {
    year: w.year,
    monthIndex: w.month - 1,
    day: w.day,
    dow: new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay()
  };
}

function shiftDays(fields, n) {
  const d = new Date(Date.UTC(fields.year, fields.monthIndex, fields.day + n));
  return {
    year: d.getUTCFullYear(), monthIndex: d.getUTCMonth(),
    day: d.getUTCDate(), dow: d.getUTCDay()
  };
}

function relDayOffset(word) {
  const w = word.toLowerCase();
  if (/day\s+after\s+tomorrow/.test(w)) return 2;
  if (/^(?:tomorrow|tmrw|tmr)/.test(w)) return 1;
  return 0;
}

function weekdayIndex(word) {
  const key = word.toLowerCase().replace(/\.$/, '').replace(/s$/, '');
  return DOW_INDEX[word.toLowerCase().replace(/\.$/, '')] ?? DOW_INDEX[key];
}

/**
 * How many days forward to the weekday named. A bare or "this" weekday is the
 * next one, today included; "next Friday" said on a Wednesday is the Friday of
 * the following week, not the one two days off.
 */
function daysToWeekday(qualifier, dowWord, todayFields) {
  const target = weekdayIndex(dowWord);
  if (target === undefined) return null;
  let delta = (target - todayFields.dow + 7) % 7;
  if (/^next$/i.test(qualifier || '')) {
    if (delta === 0) delta = 7;
    if (todayFields.dow + delta <= 6) delta += 7;
  }
  return delta;
}

function documentYear(text) {
  const years = (text.match(/\b(?:20\d{2})\b/g) || []).map(Number);
  return years.length ? years[0] : null;
}

function resolveYear(monthIndex, day, explicit, docYear, today) {
  if (explicit) return explicit < 100 ? 2000 + explicit : explicit;
  if (docYear) return docYear;
  const thisYear = today.getFullYear();
  for (const y of [thisYear, thisYear + 1, thisYear - 1]) {
    const candidate = new Date(Date.UTC(y, monthIndex, day));
    const days = (candidate - today) / 86400000;
    if (days > -45 && days < 320) return y;
  }
  return thisYear;
}

/** Pull inline times out of a title: "Engineering (12-1 pm ET)" -> "Engineering". */
function stripSpansFromTitle(title, spans) {
  let out = title;
  for (const s of [...spans].sort((a, b) => b.textStart - a.textStart)) {
    out = out.slice(0, s.textStart) + ' ' + out.slice(s.textEnd);
  }
  out = out
    // The offset a zone was written as sits outside the time token, because
    // the time scanner is made to look straight past it.
    .replace(/\(?\s*\b(?:UTC|GMT)\s*[+-]\s*\d{1,2}(?::\d{2})?\s*\)?/gi, ' ')
    .replace(/[([{]\s*[,;\-\u2013\u2014]*\s*[)\]}]/g, ' ')
    .replace(/\s*[([{]\s*$/, ' ')
    .replace(/^\s*[)\]}]\s*/, ' ');
  // Drop a bracket left without its partner anywhere in the string.
  if ((out.match(/\(/g) || []).length !== (out.match(/\)/g) || []).length) {
    out = out.replace(/[()]/g, ' ');
  }
  // Removing the times can stand two joining words next to each other:
  // "Office hours at 9 am and 2 pm" leaves "Office hours at   and".
  for (let i = 0; i < 2; i++) {
    out = out.replace(/\s+\b(?:at|from|and|to|until|till|@)\b(?=\s*(?:\b(?:at|from|and|to|until|till)\b|[,;|\-\u2013\u2014@]|$))/gi, '');
  }
  return clean(
    out
      .replace(/\s*[,;|\-\u2013\u2014]\s*$/g, '')
      .replace(/^\s*[:,;|\-\u2013\u2014@\u00b7\u22c5]\s*/g, '')
      .replace(/\b(?:at|from|starting|beginning)\s*$/i, '')
      .replace(/\s*[,;|\-\u2013\u2014]\s*$/g, '')
  );
}

/** True when a fragment carries a real clock time: am/pm, ":mm", or a zone. */
function hasStrongTime(str) {
  return tokenizeTimes(str).tokens.some(t => t.strong);
}

/**
 * Read one line as a date plus a title, whatever shape the date is written in.
 * Separated forms win. A line that only runs the two together is accepted just
 * when the title actually holds a time, which is what keeps prose like
 * "We spent August 3 weeks on this" from becoming an event.
 */
function matchDateLine(line, today, todayFields) {
  // A weekday in brackets after the date is a restatement, not a title.
  const trimTitle = t => t.replace(PAREN_DOW_RE, '');

  const build = (monthIndex, days, explicitYear, title, ambiguous) => {
    if (monthIndex === null || monthIndex === undefined) return null;
    if (!days || !days.length) return null;
    return {
      dates: days.map(day => ({ monthIndex, day })),
      explicitYear,
      title: trimTitle(title),
      ambiguous: Boolean(ambiguous)
    };
  };

  const monthOf = word => MONTHS[word.toLowerCase().replace(/\.$/, '')];
  const dayOf = word => parseInt(word, 10);

  const fromNamed = m => build(
    monthOf(m[1]),
    expandDays(m[2]),
    m[3] ? parseInt(m[3], 10) : null,
    m[4]
  );
  // "dinner fri oct 9 7pm": whatever sits either side of the date is the title.
  const fromTrailing = m => build(
    monthOf(m[2]),
    expandDays(m[3]),
    m[4] ? parseInt(m[4], 10) : null,
    `${m[1]} ${m[5] || ''}`
  );
  const fromDayFirst = m => build(
    monthOf(m[2]),
    expandDays(m[1]),
    m[3] ? parseInt(m[3], 10) : null,
    m[4]
  );
  // "Oct 30 - Nov 2": walk the calendar from one end to the other.
  const fromSpanned = m => {
    const from = { monthIndex: monthOf(m[1]), day: dayOf(m[2]) };
    const to = { monthIndex: monthOf(m[3]), day: dayOf(m[4]) };
    const explicitYear = m[5] ? parseInt(m[5], 10) : null;
    if (from.monthIndex === undefined || to.monthIndex === undefined) return null;
    if (!from.day || !to.day) return null;

    const year = explicitYear || today.getFullYear();
    const cursor = new Date(Date.UTC(year, from.monthIndex, from.day));
    const dates = [];
    for (let guard = 0; guard < 62; guard++) {
      const monthIndex = cursor.getUTCMonth();
      const day = cursor.getUTCDate();
      dates.push({ monthIndex, day });
      if (monthIndex === to.monthIndex && day === to.day) {
        return { dates, explicitYear, title: trimTitle(m[6]), ambiguous: false };
      }
      cursor.setUTCDate(day + 1);
    }
    return null;
  };
  const fromNumeric = m => {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    const year = m[3] ? parseInt(m[3], 10) : null;
    // 13/8 can only be day/month. When either reading works, keep US
    // month-first and flag it, since the source might not be US.
    if (a > 12 && a <= 31 && b >= 1 && b <= 12) return build(b - 1, [a], year, m[4]);
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) return build(a - 1, [b], year, m[4], b <= 12);
    return null;
  };
  const fromIso = m => {
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return build(month - 1, [day], parseInt(m[1], 10), m[4]);
  };
  const fromDotted = m => {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return build(month - 1, [day], parseInt(m[3], 10), m[4]);
  };

  // Dates said relative to the day the text is read. These already know their
  // own year, so they hand back whole dates rather than a month and a day.
  const relative = (dates, title) => ({
    dates, explicitYear: dates[0].year, title: trimTitle(title),
    ambiguous: false, relative: true
  });
  const fromRelDay = m => relative([shiftDays(todayFields, relDayOffset(m[1]))], m[2]);
  const fromRelDow = m => {
    const delta = daysToWeekday(m[1], m[2], todayFields);
    return delta === null ? null : relative([shiftDays(todayFields, delta)], m[3]);
  };
  // "Wed - Fri: Travel" -- a run of weekdays with no dates on them at all.
  const fromRelDowRange = m => {
    const first = daysToWeekday(m[1], m[2], todayFields);
    const last = weekdayIndex(m[3]);
    if (first === null || last === undefined) return null;
    const dates = [];
    for (let step = 0; step < 7; step++) {
      const at = shiftDays(todayFields, first + step);
      dates.push(at);
      if (at.dow === last) return relative(dates, m[4]);
    }
    return null;
  };

  const shapes = [
    [DATE_LINE_ISO, fromIso],
    [DATE_LINE_DOTTED, fromDotted],
    [DATE_LINE_SPANNED, fromSpanned],
    [DATE_LINE_NAMED, fromNamed],
    [DATE_LINE_DAY_FIRST, fromDayFirst],
    [DATE_LINE_NUMERIC, fromNumeric]
  ];
  for (const [re, make] of shapes) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit) return hit;
  }

  const loose = [
    [DATE_LINE_ISO_LOOSE, fromIso],
    [DATE_LINE_DOTTED_LOOSE, fromDotted],
    [DATE_LINE_SPANNED_LOOSE, fromSpanned],
    [DATE_LINE_NAMED_LOOSE, fromNamed],
    [DATE_LINE_DAY_FIRST_LOOSE, fromDayFirst],
    [DATE_LINE_NUMERIC_LOOSE, fromNumeric]
  ];
  for (const [re, make] of loose) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit && hasStrongTime(hit.title)) return hit;
  }

  // Only once no written date has matched: "Tomorrow at 9", "Monday: standup".
  const relStrict = [
    [REL_DAY_STRICT, fromRelDay],
    [REL_DOW_RANGE_STRICT, fromRelDowRange],
    [REL_DOW_STRICT, fromRelDow]
  ];
  for (const [re, make] of relStrict) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit) return hit;
  }
  const relLoose = [
    [REL_DAY_GAP, fromRelDay],
    [REL_DOW_RANGE_GAP, fromRelDowRange],
    // Without a separator, a bare weekday needs "this" or "next" in front of
    // it. "Sunday brunch was lovely and ran to 3pm" is a weekend, not a plan.
    [REL_DOW_GAP, m => (m[1] ? fromRelDow(m) : null)]
  ];
  for (const [re, make] of relLoose) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit && hasStrongTime(hit.title)) return hit;
  }

  // Last and least certain: the date buried mid-line. A note jotted down is
  // unpunctuated ("dinner fri oct 9 7pm"); a sentence that ends in a full stop
  // is prose recounting a date, not an event being made. Prose that really is
  // announcing something reaches here through matchProseSentence, which takes
  // the full stop off first.
  const jotted = !/[.!?]\s*$/.test(line);
  if (jotted) {
    const trailing = [
      [DATE_LINE_TRAILING, fromTrailing],
      [REL_DAY_TRAILING, m =>
        relative([shiftDays(todayFields, relDayOffset(m[2]))], `${m[1]} ${m[3] || ''}`)],
      [REL_DOW_TRAILING, m => {
        const delta = daysToWeekday(m[2], m[3], todayFields);
        return delta === null ? null : relative([shiftDays(todayFields, delta)], `${m[1]} ${m[4] || ''}`);
      }]
    ];
    for (const [re, make] of trailing) {
      const m = line.match(re);
      const hit = m && make(m);
      if (hit && hasStrongTime(hit.title)) return hit;
    }
  }

  const dateOnly = [
    [DATE_ONLY_ISO, fromIso],
    [DATE_ONLY_SPANNED, fromSpanned],
    [DATE_ONLY_NAMED, fromNamed],
    [DATE_ONLY_DAY_FIRST, fromDayFirst],
    [REL_DAY_NONE, fromRelDay]
  ];
  for (const [re, make] of dateOnly) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit) return hit;
  }
  return null;
}

// ------------------------------------------------------------------ recurrence

/** The first date written anywhere in a fragment, whatever shape it is in. */
function findDateIn(text, todayFields, docYear) {
  const asOf = new Date(Date.UTC(todayFields.year, todayFields.monthIndex, todayFields.day));
  const whole = (monthIndex, day, explicit) => {
    if (monthIndex === undefined || monthIndex < 0 || monthIndex > 11) return null;
    if (!day || day < 1 || day > 31) return null;
    const year = explicit
      ? (explicit < 100 ? 2000 + explicit : explicit)
      : resolveYear(monthIndex, day, null, docYear, asOf);
    const d = new Date(Date.UTC(year, monthIndex, day));
    return { year, monthIndex, day, dow: d.getUTCDay() };
  };
  const monthOf = word => MONTHS[word.toLowerCase().replace(/\.$/, '')];

  const iso = text.match(ANY_ISO_DATE);
  if (iso) {
    const hit = whole(parseInt(iso[2], 10) - 1, parseInt(iso[3], 10), parseInt(iso[1], 10));
    if (hit) return hit;
  }
  const named = text.match(ANY_NAMED_DATE);
  if (named) {
    const hit = whole(monthOf(named[1]), parseInt(named[2], 10), named[3] && parseInt(named[3], 10));
    if (hit) return hit;
  }
  const dayFirst = text.match(ANY_DAY_FIRST_DATE);
  if (dayFirst) {
    const hit = whole(monthOf(dayFirst[2]), parseInt(dayFirst[1], 10), dayFirst[3] && parseInt(dayFirst[3], 10));
    if (hit) return hit;
  }
  const numeric = text.match(ANY_NUMERIC_DATE);
  if (numeric) {
    const a = parseInt(numeric[1], 10);
    const b = parseInt(numeric[2], 10);
    const year = numeric[3] && parseInt(numeric[3], 10);
    const hit = a > 12 ? whole(b - 1, a, year) : whole(a - 1, b, year);
    if (hit) return hit;
  }
  return null;
}

function daysBetween(from, to) {
  return Math.round(
    (Date.UTC(to.year, to.monthIndex, to.day) - Date.UTC(from.year, from.monthIndex, from.day)) / 86400000
  );
}

/**
 * "Team sync every Tuesday at 10am starting Sep 8 through Sep 29" -- one line
 * standing for a run of events. The repeat is expanded into real dates rather
 * than carried as a rule, so every route out of here keeps working unchanged.
 * A repeat with no stated end stops after UNBOUNDED_OCCURRENCES, and says so.
 */
function matchRecurringLine(line, todayFields, docYear) {
  const every = line.match(EVERY_RE);
  const weekly = line.match(WEEKLY_RE);
  const plural = (every || weekly) ? null : line.match(PLURAL_DOW_RE);
  if (!every && !weekly && !plural) return null;

  let interval = 1;
  let listText = null;
  let kind = 'weekly';
  if (every) {
    const what = every[2].toLowerCase();
    if (every[1]) interval = 2;
    if (/^days?$/.test(what)) kind = 'daily';
    else if (/^weekdays?$/.test(what)) kind = 'weekdays';
    else if (/^weeks?$/.test(what)) kind = 'sameday';
    else listText = every[2];
  } else if (weekly) {
    const word = weekly[1].toLowerCase();
    if (word === 'daily') kind = 'daily';
    else if (/^bi-?weekly$|^fortnightly$/.test(word)) interval = 2;
    listText = weekly[2] || null;
    if (!listText && kind !== 'daily') kind = 'sameday';
  } else {
    listText = plural[1];
  }

  // Where the run starts and stops. Whichever clause states a bound is also
  // the point the title stops at.
  let cutAt = line.length;
  const noteCut = i => { if (i >= 0 && i < cutAt) cutAt = i; };
  let startDate = null;
  let endDate = null;
  let maxCount = null;
  let limitDays = null;

  const range = line.match(DATE_RANGE_TAIL_RE);
  if (range) {
    const from = findDateIn(range[1], todayFields, docYear);
    const to = findDateIn(range[2], todayFields, docYear);
    if (from && to) { startDate = from; endDate = to; noteCut(range.index); }
  }
  if (!endDate) {
    const end = line.match(END_BOUND_RE);
    const at = end && findDateIn(end[1], todayFields, docYear);
    if (at) { endDate = at; noteCut(end.index); }
  }
  if (!startDate) {
    const head = line.slice(0, cutAt);
    const start = head.match(START_BOUND_RE);
    const at = start && findDateIn(start[1], todayFields, docYear);
    if (at) { startDate = at; noteCut(start.index); }
  }
  const count = line.match(COUNT_BOUND_RE);
  if (count) {
    const n = parseInt(count[1], 10);
    if (n > 0) {
      if (/^weeks?$/i.test(count[2])) limitDays = n * 7 - 1;
      else maxCount = n;
      noteCut(count.index);
    }
  }

  const from = startDate || todayFields;
  const days = new Set();
  if (kind === 'daily') for (let d = 0; d < 7; d++) days.add(d);
  else if (kind === 'weekdays') for (let d = 1; d <= 5; d++) days.add(d);
  else if (listText) {
    for (const m of listText.matchAll(DOW_SCAN_RE)) {
      const idx = weekdayIndex(m[0]);
      if (idx !== undefined) days.add(idx);
    }
  }
  if (kind === 'sameday' && !days.size) days.add(from.dow);
  if (!days.size) return null;

  let first = null;
  for (let step = 0; step < 7 && !first; step++) {
    const at = shiftDays(from, step);
    if (days.has(at.dow)) first = at;
  }
  if (!first) return null;
  if (endDate && daysBetween(first, endDate) < 0) return null;

  const bounded = Boolean(endDate) || limitDays !== null || maxCount !== null;
  const span = endDate ? daysBetween(first, endDate) : (limitDays !== null ? limitDays : 366);
  const cap = Math.min(maxCount || MAX_OCCURRENCES, bounded ? MAX_OCCURRENCES : UNBOUNDED_OCCURRENCES);
  const dates = [];
  for (let step = 0; step <= span && dates.length < cap; step++) {
    const at = shiftDays(first, step);
    if (!days.has(at.dow)) continue;
    if (interval > 1 && Math.floor(step / 7) % interval !== 0) continue;
    dates.push(at);
  }
  if (!dates.length) return null;

  // The title is what is left once the bounds and the repeat phrase are gone.
  let title = line.slice(0, cutAt);
  const cuts = [every, weekly, plural]
    .filter(m => m && m.index < title.length)
    .sort((a, b) => b.index - a.index);
  for (const m of cuts) {
    title = `${title.slice(0, m.index)} ${title.slice(Math.min(m.index + m[0].length, title.length))}`;
  }
  title = title
    .replace(FIELD_LABEL_RE, '')
    .replace(/^\s*[-*•·>]+\s*/, '')
    // "Sep 8 through Sep 29" reads as one range and takes its own "starting"
    // with it, leaving the word behind on the end of the title.
    .replace(/\b(?:starting|starts|start|beginning|begins|as\s+of|from|through|thru|until|till|ending|ends|to|on|every|each)\s*$/i, '');
  // A repeat is only believed when it carries a clock time, states its own
  // bounds, or is written as a list entry -- "Every Friday: deploy freeze".
  // Short of that, "we met every Tuesday last quarter" would fill a calendar.
  const phrase = every || weekly || plural;
  const listed = /^\s*(?:[-*•·>]+\s*)?$/.test(line.slice(0, phrase.index)) &&
    new RegExp(`^\\s*${SEP}\\s*\\S`).test(line.slice(phrase.index + phrase[0].length));
  if (!bounded && !listed && !hasStrongTime(title)) return null;

  return {
    dates,
    explicitYear: dates[0].year,
    title,
    ambiguous: false,
    recurring: true,
    explicitEvery: Boolean(every),
    bounded,
    unbounded: !bounded
  };
}

/**
 * A sentence announcing an event rather than a line listing one: "Your
 * appointment is scheduled for Monday, September 14 at 2:30 PM." Only ever
 * read when the wording says a thing is being scheduled, and only kept when
 * the caller finds a real clock time in what comes back.
 */
function matchProseSentence(sentence, today, todayFields) {
  if (!SCHEDULE_CUE_RE.test(sentence)) return null;
  const hit = matchDateLine(sentence.replace(/[.!?]+\s*$/, '').trim(), today, todayFields);
  return hit ? { ...hit, prose: true } : null;
}

// ---------------------------------------------------------------------- main

/**
 * @param {string} rawText
 * @param {object} opts  { targetZone, sourceZone, defaultMinutes, now }
 * @returns {{events: Array, warnings: string[], context: string}}
 */
export function parseSchedule(rawText, opts = {}) {
  const text = normalizeText(rawText);
  const targetZone = opts.targetZone || 'UTC';
  const defaultMinutes = opts.defaultMinutes || 60;
  const today = opts.now ? new Date(opts.now) : new Date();
  const warnings = [];

  const lines = text.split('\n').flatMap(l => l.split(/\s*;\s+(?=[A-Z\d])/));
  const docYear = documentYear(text);

  const entries = [];
  const contextLines = [];
  let locationHint = '';
  let ambiguousNumeric = false;
  let headingAbove = '';
  let usedRelative = false;
  let unboundedRepeat = false;
  const todayFields = todayInZone(today, targetZone);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Headers and quote markers are about the message, not about anything on a
    // calendar, and their dates would read as events. Drop them outright: they
    // have no place in an event's description either.
    if (MAIL_HEADER_RE.test(trimmed) || QUOTE_HEADER_RE.test(trimmed) || FORWARD_RE.test(trimmed)) continue;

    const loc = trimmed.match(LOCATION_LINE_RE);
    if (loc && !locationHint) locationHint = clean(loc[1]);

    const labelHit = trimmed.match(FIELD_LABEL_RE);
    const label = labelHit ? clean(labelHit[1]) : '';

    // A repeat only outranks a plain date line when it says "every" outright
    // or states its own bounds, so "Sep 8: weekly team sync" stays the single
    // event it looks like -- and never when that would trade dates the line
    // states for a guess at how many times the thing runs.
    const dated = matchDateLine(trimmed, today, todayFields);
    const repeat = matchRecurringLine(trimmed, todayFields, docYear);
    const preferRepeat = repeat && (!dated ||
      ((repeat.explicitEvery || repeat.bounded) &&
        !(repeat.unbounded && dated.dates.length > 1)));
    const hits = [];
    let unmatched = [];
    if (preferRepeat) hits.push(repeat);
    else if (dated) hits.push(dated);
    else {
      // Nothing listed, so read the line as prose and see if it is announcing
      // something. Sentences that are not keep their place as context.
      for (const sentence of splitSentences(trimmed)) {
        const prose = matchProseSentence(sentence, today, todayFields);
        if (prose) hits.push(prose);
        else unmatched.push(sentence);
      }
      if (!hits.length) unmatched = [trimmed];
    }

    if (!hits.length) {
      contextLines.push(trimmed);
      // Listings put the name on its own line above the date: keep the last
      // short line around in case the date line turns out to have no title.
      if (!loc && !/https?:\/\//i.test(trimmed) && trimmed.length <= 80) {
        headingAbove = clean(trimmed.replace(HEADING_LABEL_RE, ''));
      }
      continue;
    }
    if (unmatched.length) contextLines.push(...unmatched);

    for (const hit of hits) {
      const { dates, explicitYear } = hit;
      if (hit.ambiguous) ambiguousNumeric = true;
      if (hit.relative) usedRelative = true;
      if (hit.unbounded) unboundedRepeat = true;

      // "for 45 minutes" says how long, not when, and would otherwise sit in
      // the title and confuse the time scanner.
      const { minutes, text: title } = extractDuration(hit.title);
      const { spans, masked } = buildSpans(title);
      const inline = collapseZoneChains(spans, masked, targetZone);
      let cleanTitle = inline.length ? stripSpansFromTitle(title, inline) : clean(title);
      // Prose is only ever an event when it carries a real time, and it leaves
      // the tail of its own cue behind: "Your appointment is scheduled for".
      if (hit.prose) {
        if (!inline.length) continue;
        // What the sentence was about is what it says before the cue: "The
        // interview | will be held on | ... in Room 4". When the cue opens the
        // sentence there is nothing in front of it, so trim its tail instead.
        const cue = cleanTitle.match(SCHEDULE_CUE_RE);
        const head = cue ? clean(cleanTitle.slice(0, cue.index)) : '';
        cleanTitle = head || clean(cleanTitle.replace(TRAILING_CUE_RE, ''));
      }
      // A line that is nothing but a date and a time ("Mon, Sep 8 - 6 PM")
      // leaves no title behind, so borrow the heading it sat under, or the
      // label that introduced it.
      const usable = /[\p{L}\p{N}]/u.test(cleanTitle) && !NOISE_TITLE_RE.test(cleanTitle)
        ? cleanTitle
        : '';
      const fromLabel = TITLE_LABEL_RE.test(label)
        ? label.replace(/\b[a-z]/, c => c.toUpperCase())
        : '';
      // On "Departs: Sep 12, 8:15 AM  Newark (EWR)" the leftover text says
      // where, not what -- the heading above it is the name of the thing.
      const role = START_LABEL_RE.test(label) ? 'start' : END_LABEL_RE.test(label) ? 'end' : null;
      const asLocation = role && usable && headingAbove ? usable : '';

      entries.push({
        dates,
        explicitYear,
        title: (asLocation ? headingAbove : usable) || headingAbove || fromLabel || 'Event',
        location: asLocation,
        inlineSpans: inline,
        durationMinutes: minutes,
        role,
        raw: trimmed
      });
    }
    // A labelled line is one field of a block -- "Starts:" under "Kickoff" --
    // so the heading above it still belongs to whatever comes next.
    if (!label) headingAbove = '';
  }

  const contextText = contextLines.join('\n');
  // "Duration: 45 minutes" on its own line sets the length for the whole paste.
  let contextDuration = null;
  for (const line of contextLines) {
    if (!/^\s*(?:duration|length|runs?\s+for|lasts?)\b/i.test(line)) continue;
    const found = extractDuration(line).minutes;
    if (found) { contextDuration = found; break; }
  }

  // Session times stated once and meant for every date on the list.
  const globalSessions = [];
  for (const sentence of splitSentences(contextText)) {
    const { spans, masked } = buildSpans(sentence);
    const collapsed = collapseZoneChains(spans, masked, targetZone);
    collapsed.forEach((span, idx) => {
      globalSessions.push({
        ...span,
        label: sessionLabel(sentence, idx, collapsed.length)
      });
    });
  }

  const urls = [...new Set(text.match(URL_RE) || [])].map(u => u.replace(/[.,;)]+$/, ''));
  const meetingUrl = urls.find(u => MEETING_HOSTS.test(u)) || urls[0] || '';

  const events = [];
  const zonesSeen = new Set();

  for (const entry of entries) {
    const slots = entry.inlineSpans.length
      ? entry.inlineSpans.map(s => ({ ...s, label: null }))
      : globalSessions;

    const minutes = entry.durationMinutes || contextDuration || defaultMinutes;

    for (const at of entry.dates) {
      const { monthIndex, day } = at;
      // A relative or repeating date worked its own year out already.
      const year = at.year || resolveYear(monthIndex, day, entry.explicitYear, docYear, today);

      if (!slots.length) {
        events.push(makeEvent({
          title: entry.title,
          year, monthIndex, day,
          allDay: true,
          targetZone,
          sourceZone: null,
          contextText, meetingUrl, locationHint: entry.location || locationHint,
          sourceLine: entry.raw,
          role: entry.role
        }));
        continue;
      }

      for (const slot of slots) {
        const sourceZone = slot.zone || opts.sourceZone || targetZone;
        zonesSeen.add(sourceZone);
        const start = wallToInstant(year, monthIndex, day, slot.startHour, slot.startMinute, sourceZone);
        let end = slot.endHour !== null
          ? wallToInstant(year, monthIndex, day, slot.endHour, slot.endMinute, sourceZone)
          : new Date(start.getTime() + minutes * 60000);
        // "10 pm - 1 am" ends the following morning, not fifteen hours earlier.
        if (end <= start) end = new Date(end.getTime() + 86400000);
        events.push(makeEvent({
          title: slots.length > 1 && slot.label ? `${entry.title} \u2014 ${slot.label}` : entry.title,
          year, monthIndex, day,
          start, end,
          allDay: false,
          targetZone,
          sourceZone,
          sourceWall: { hour: slot.startHour, minute: slot.startMinute },
          contextText, meetingUrl, locationHint: entry.location || locationHint,
          sourceLine: entry.raw,
          role: entry.role
        }));
      }
    }
  }

  mergeStartEndPairs(events);
  events.sort((a, b) => (a.startIso || '').localeCompare(b.startIso || ''));

  if (!entries.length) {
    warnings.push('No dated lines found. Each event needs its own line, like "August 3: Engineering info session".');
  }
  if (entries.length && !globalSessions.length && !entries.some(e => e.inlineSpans.length)) {
    warnings.push('No times found, so these came through as all-day events. Set a time on any row to fix that.');
  }
  if (!docYear && entries.some(e => !e.explicitYear)) {
    warnings.push(`No year in the text \u2014 assumed ${events[0] ? events[0].year : today.getFullYear()}. Check the dates.`);
  }
  const guessed = entries.some(e => e.inlineSpans.some(s => s.guessed)) ||
    globalSessions.some(s => s.guessed);
  if (guessed) {
    warnings.push('Some times had no am/pm, so they were read as working hours — "3" became 3 PM. Check them.');
  }
  if (ambiguousNumeric) {
    warnings.push('Dates like 3/4 were read US-style, month first. Check them if the source is not US.');
  }
  if (usedRelative) {
    const label = `${todayFields.year}-${String(todayFields.monthIndex + 1).padStart(2, '0')}-${String(todayFields.day).padStart(2, '0')}`;
    warnings.push(`Words like "tomorrow" and "Friday" were read against today, ${label}.`);
  }
  if (unboundedRepeat) {
    warnings.push(`A repeat with no end date — the first ${UNBOUNDED_OCCURRENCES} were made. Untick any you don't want.`);
  }
  const stale = events.find(e => e.start && new Date(e.start) < new Date(today.getTime() - 60 * 86400000));
  if (stale) warnings.push('Some dates land more than two months in the past. Check the year.');
  if (!opts.sourceZone && zonesSeen.size && ![...zonesSeen].some(z => z !== targetZone)) {
    // all source zones matched target; nothing to flag
  }

  return { events, warnings, context: contextText, urls };
}

/**
 * "Departs: ... / Arrives: ..." and "Starts: ... / Ends: ..." are one event
 * written across two lines. Fold the second into the first as its end time.
 */
function mergeStartEndPairs(events) {
  for (let i = events.length - 2; i >= 0; i--) {
    const opening = events[i];
    const closing = events[i + 1];
    if (opening.role !== 'start' || closing.role !== 'end') continue;
    if (opening.allDay || closing.allDay) continue;
    const gap = new Date(closing.start) - new Date(opening.start);
    if (gap <= 0 || gap > 36 * 3600000) continue;
    opening.end = closing.start;
    events.splice(i + 1, 1);
  }
  for (const ev of events) delete ev.role;
}

function makeEvent(o) {
  const details = [];
  if (o.contextText) details.push(clean(o.contextText.replace(/\n+/g, ' ')));
  if (o.meetingUrl) details.push(`Link: ${o.meetingUrl}`);
  if (o.sourceZone && o.sourceWall) {
    const h12 = ((o.sourceWall.hour % 12) || 12);
    const ampm = o.sourceWall.hour < 12 ? 'AM' : 'PM';
    const mm = String(o.sourceWall.minute).padStart(2, '0');
    details.push(`Listed as ${h12}:${mm} ${ampm} ${shortZone(o.sourceZone)}; shown here in your time zone.`);
  }
  details.push(`From: ${clean(o.sourceLine)}`);

  return {
    id: cryptoId(),
    include: true,
    role: o.role || null,
    title: o.title,
    description: details.join('\n\n'),
    location: o.locationHint || (o.meetingUrl ? 'Online' : ''),
    url: o.meetingUrl || '',
    allDay: Boolean(o.allDay),
    year: o.year,
    monthIndex: o.monthIndex,
    day: o.day,
    start: o.start ? o.start.toISOString() : null,
    end: o.end ? o.end.toISOString() : null,
    startIso: o.start ? o.start.toISOString() : `${o.year}-${String(o.monthIndex + 1).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`,
    sourceZone: o.sourceZone,
    targetZone: o.targetZone
  };
}

function shortZone(zone) {
  const map = {
    'America/New_York': 'ET', 'America/Chicago': 'CT', 'America/Denver': 'MT',
    'America/Los_Angeles': 'PT', 'America/Anchorage': 'AKT', 'Pacific/Honolulu': 'HT',
    'Europe/London': 'UK time', 'UTC': 'UTC'
  };
  return map[zone] || zone;
}

let counter = 0;
function cryptoId() {
  counter += 1;
  return `ev${Date.now().toString(36)}${counter}`;
}
