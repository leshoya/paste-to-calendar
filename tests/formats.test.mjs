// The shapes real pastes arrive in: calendar invites, listings, notes apps,
// and things typed on a phone. Run from the repo root:
//   node tests/formats.test.mjs
import { parseSchedule } from '../parser.js';

const NOW = new Date('2026-09-04T12:00:00Z');
const ET = { targetZone: 'America/New_York', sourceZone: 'America/New_York', now: NOW };

let pass = 0, fail = 0;

function check(name, input, expect, opts = ET) {
  const r = parseSchedule(input, opts);
  const got = r.events.map(e =>
    e.allDay ? `${e.startIso} ALLDAY ${e.title}` : `${e.start} ${e.end} ${e.title}`
  );
  const ok = got.length === expect.length && got.every((g, i) => g === expect[i]);
  if (ok) { pass++; console.log(`  ok    ${name}`); }
  else {
    fail++;
    console.log(`  FAIL  ${name}`);
    console.log(`        input:    ${JSON.stringify(input)}`);
    console.log(`        expected: ${JSON.stringify(expect, null, 0)}`);
    console.log(`        got:      ${JSON.stringify(got, null, 0)}`);
  }
}

function checkNone(name, input, opts = ET) {
  const r = parseSchedule(input, opts);
  if (r.events.length === 0) { pass++; console.log(`  ok    ${name}`); }
  else {
    fail++;
    console.log(`  FAIL  ${name} -- expected no events, got ${r.events.length}`);
    console.log(`        input: ${JSON.stringify(input)}`);
    console.log(`        got:   ${JSON.stringify(r.events.map(e => `${e.startIso} ${e.title}`))}`);
  }
}

console.log('\npasted from a calendar or a listing');
check('eventbrite: name above, date below',
  'Intro to Woodworking\nMon, Sep 8 · 6:00 PM – 8:00 PM\nMaker Space, 12 Main St',
  ['2026-09-08T22:00:00.000Z 2026-09-09T00:00:00.000Z Intro to Woodworking']);
check('google calendar dot separator',
  'Dentist appointment\nSaturday, September 12 ⋅ 10:00 – 11:00am',
  ['2026-09-12T14:00:00.000Z 2026-09-12T15:00:00.000Z Dentist appointment']);
check('outlook invite with a When: label',
  'Subject: Sprint review\nWhen: Tuesday, September 8, 2026 3:00 PM-4:00 PM (UTC-05:00) Eastern Time\nWhere: Teams',
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Sprint review']);
check('weekday spelled out in full',
  'Wednesday October 8 | Yoga 7 pm',
  ['2026-10-08T23:00:00.000Z 2026-10-09T00:00:00.000Z Yoga']);
check('saturday spelled out in full',
  'Saturday, Oct 10: Farmers market 9am',
  ['2026-10-10T13:00:00.000Z 2026-10-10T14:00:00.000Z Farmers market']);

console.log('\ndate shapes');
check('day before month',
  '8 October: Call 3pm',
  ['2026-10-08T19:00:00.000Z 2026-10-08T20:00:00.000Z Call']);
check('range across a month boundary, over the DST change',
  'Oct 30 - Nov 2: Conference 9am',
  ['2026-10-30T13:00:00.000Z 2026-10-30T14:00:00.000Z Conference',
   '2026-10-31T13:00:00.000Z 2026-10-31T14:00:00.000Z Conference',
   '2026-11-01T14:00:00.000Z 2026-11-01T15:00:00.000Z Conference',
   '2026-11-02T14:00:00.000Z 2026-11-02T15:00:00.000Z Conference']);
check('ISO timestamp',
  '2026-09-08T15:00 Standup',
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Standup']);
check('numbered list',
  '1. Sep 8: Standup 9am\n2. Sep 9: Retro 4pm',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup',
   '2026-09-09T20:00:00.000Z 2026-09-09T21:00:00.000Z Retro']);
check('checkbox bullet',
  '- [ ] Oct 5: Ship the thing 9am',
  ['2026-10-05T13:00:00.000Z 2026-10-05T14:00:00.000Z Ship the thing']);
check('a line holding nothing but a date, named by the line above',
  'Team offsite\nOctober 5',
  ['2026-10-05 ALLDAY Team offsite']);

console.log('\ntime shapes');
check('range running past midnight',
  'August 3: Party 10 pm - 1 am',
  ['2026-08-04T02:00:00.000Z 2026-08-04T05:00:00.000Z Party']);
check('overnight shift without spaces',
  'August 3: Shift 11pm-7am',
  ['2026-08-04T03:00:00.000Z 2026-08-04T11:00:00.000Z Shift']);
check('two separate times on one line',
  'August 3: Office hours at 9 am and 2 pm',
  ['2026-08-03T13:00:00.000Z 2026-08-03T14:00:00.000Z Office hours',
   '2026-08-03T18:00:00.000Z 2026-08-03T19:00:00.000Z Office hours']);
check('bracketed weekday is not a title',
  'Oct 9 (Fri) 3:30-4pm — design sync',
  ['2026-10-09T19:30:00.000Z 2026-10-09T20:00:00.000Z design sync']);
check('noon',
  'Sept. 8: Info session at noon',
  ['2026-09-08T16:00:00.000Z 2026-09-08T17:00:00.000Z Info session']);
check('a stated zone wins over the source zone',
  'Team call\nWednesday 8 October 2026, 15:00 - 16:00 (GMT)',
  ['2026-10-08T15:00:00.000Z 2026-10-08T16:00:00.000Z Team call']);

console.log('\ntyped in a hurry, on a phone');
check('lowercase, no punctuation, date in the middle',
  'dinner fri oct 9 7pm',
  ['2026-10-09T23:00:00.000Z 2026-10-10T00:00:00.000Z dinner']);
check('title before the date',
  'The report is due March 4 at 5pm',
  ['2027-03-04T22:00:00.000Z 2027-03-04T23:00:00.000Z The report is due']);
check('time before the date',
  '9:00 am Sep 8: Standup',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup']);
check('no space after the colon',
  'Sep 8:Standup 9am',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup']);

console.log('\nprose that mentions a date and a time must stay quiet');
checkNone('counted weeks', 'We spent August 3 weeks preparing for the 5pm launch.');
checkNone('past tense recap', 'The March 4 memo was circulated at 5pm yesterday.');
checkNone('revenue', 'Our May 2026 revenue was up 12% by 3pm.');
checkNone('hours of prep', 'It took 12 people and 3 hours on October 5 hours of prep.');
checkNone('version number', 'Version 3.10.2 shipped last week at 4pm.');
checkNone('memorial', 'The 9/11 memorial is open until 5pm.');
checkNone('invoice', 'Invoice 8/3 for 1200.00 paid at 5pm.');
checkNone('url', 'https://example.com/august-3-webinar-at-5pm');
checkNone('sign off', 'Thanks!\nBest,\nSophia');

console.log('\nthe email the extension was built against still parses');
const readme = `August 3: Engineering Related Majors
* August 4: Finance & Business Operations Related Majors
* August 5: Computer Science Related Majors
* August 6: Engineering Related Majors

The first session of the day will be at 12 pm ET/11 am CT/10 am MT/9 am PT.
Evening sessions are at 8 pm ET/7 pm CT/6 pm MT/5 pm PT. We look forward to
seeing you online August 3-6, 2026. Please note the participation link will
be sent with a reminder on July 30th.`;
const r = parseSchedule(readme, { targetZone: 'America/New_York', now: new Date('2026-07-01T12:00:00Z') });
const firsts = r.events.filter(e => e.start.endsWith('T16:00:00.000Z')).length;
const evenings = r.events.filter(e => e.start.endsWith('T00:00:00.000Z')).length;
if (r.events.length === 8 && firsts === 4 && evenings === 4 && r.warnings.length === 0) {
  pass++; console.log('  ok    four dates x two sessions, noon and 8 PM ET, no warnings');
} else {
  fail++;
  console.log('  FAIL  four dates x two sessions, noon and 8 PM ET, no warnings');
  console.log(`        got ${r.events.length} events, ${firsts} at noon, ${evenings} at 8 PM, warnings: ${JSON.stringify(r.warnings)}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
