// Turns pasted prose into event drafts. Pure functions, no DOM, no network.

import { TZ_TOKEN_PATTERN, toIana, wallToInstant } from './tz.js';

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
// Bullets, list numbers, and the field labels invites put in front of a date.
const LEAD = '(?:[-*\u2022\u00b7>]+\\s*)?(?:\\[\\s*[x ]?\\s*\\]\\s*)?(?:\\d{1,2}[.)]\\s+)?' +
  '(?:\\b(?:when|date|dates|day|time|starts?|on|due(?:\\s+date)?|deadline)\\b\\s*[:\\-\u2013\u2014]\\s*)?';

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
// "8 October 2026" -- the same date the way most of the world writes it.
const dayFirst = tail => new RegExp(
  `^\\s*${LEAD}(?:${DOW_RE})?(${DAYNUM})\\s+(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?${tail}`, 'i');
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

function normalizeText(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    // "3.30pm" and "3h30pm" are clock times. Only rewrite them when a meridiem
    // follows, so version numbers and decimals are left alone.
    .replace(/(\d{1,2})[.h](\d{2})(\s*(?:a\.?m\.?|p\.?m\.?))/gi, '$1:$2$3');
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
function matchDateLine(line, today) {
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

  // Last and least certain: the date buried mid-line. A note jotted down is
  // short and unpunctuated ("dinner fri oct 9 7pm"); a full sentence that ends
  // in a full stop is prose recounting a date, not an event being made.
  const jotted = line.length <= 40 || !/[.!?]\s*$/.test(line);
  if (jotted) {
    const m = line.match(DATE_LINE_TRAILING);
    const hit = m && fromTrailing(m);
    if (hit && hasStrongTime(hit.title)) return hit;
  }

  const dateOnly = [
    [DATE_ONLY_ISO, fromIso],
    [DATE_ONLY_SPANNED, fromSpanned],
    [DATE_ONLY_NAMED, fromNamed],
    [DATE_ONLY_DAY_FIRST, fromDayFirst]
  ];
  for (const [re, make] of dateOnly) {
    const m = line.match(re);
    const hit = m && make(m);
    if (hit) return hit;
  }
  return null;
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

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const loc = trimmed.match(LOCATION_LINE_RE);
    if (loc && !locationHint) locationHint = clean(loc[1]);

    const hit = matchDateLine(trimmed, today);
    if (!hit) {
      contextLines.push(trimmed);
      // Listings put the name on its own line above the date: keep the last
      // short line around in case the date line turns out to have no title.
      if (!loc && !/https?:\/\//i.test(trimmed) && trimmed.length <= 80) {
        headingAbove = clean(trimmed.replace(HEADING_LABEL_RE, ''));
      }
      continue;
    }

    const { dates, explicitYear, title } = hit;
    if (hit.ambiguous) ambiguousNumeric = true;

    const { spans, masked } = buildSpans(title);
    const inline = collapseZoneChains(spans, masked, targetZone);
    const cleanTitle = inline.length ? stripSpansFromTitle(title, inline) : clean(title);
    // A line that is nothing but a date and a time ("Mon, Sep 8 - 6 PM") leaves
    // no title behind, so borrow the heading it sat under.
    const usable = /[\p{L}\p{N}]/u.test(cleanTitle) && !NOISE_TITLE_RE.test(cleanTitle)
      ? cleanTitle
      : '';

    entries.push({
      dates,
      explicitYear,
      title: usable || headingAbove || 'Event',
      inlineSpans: inline,
      raw: trimmed
    });
    headingAbove = '';
  }

  const contextText = contextLines.join('\n');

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

    for (const { monthIndex, day } of entry.dates) {
      const year = resolveYear(monthIndex, day, entry.explicitYear, docYear, today);

      if (!slots.length) {
        events.push(makeEvent({
          title: entry.title,
          year, monthIndex, day,
          allDay: true,
          targetZone,
          sourceZone: null,
          contextText, meetingUrl, locationHint,
          sourceLine: entry.raw
        }));
        continue;
      }

      for (const slot of slots) {
        const sourceZone = slot.zone || opts.sourceZone || targetZone;
        zonesSeen.add(sourceZone);
        const start = wallToInstant(year, monthIndex, day, slot.startHour, slot.startMinute, sourceZone);
        let end = slot.endHour !== null
          ? wallToInstant(year, monthIndex, day, slot.endHour, slot.endMinute, sourceZone)
          : new Date(start.getTime() + defaultMinutes * 60000);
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
          contextText, meetingUrl, locationHint,
          sourceLine: entry.raw
        }));
      }
    }
  }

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
  const stale = events.find(e => e.start && new Date(e.start) < new Date(today.getTime() - 60 * 86400000));
  if (stale) warnings.push('Some dates land more than two months in the past. Check the year.');
  if (!opts.sourceZone && zonesSeen.size && ![...zonesSeen].some(z => z !== targetZone)) {
    // all source zones matched target; nothing to flag
  }

  return { events, warnings, context: contextText, urls };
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
