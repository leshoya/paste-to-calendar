// Regression suite for parseSchedule. Run from the repo root:  node tests/parser.test.mjs
// Each case is a paste shape that a real email or web page actually uses.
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
  }
}

console.log('\nseparator shapes');
check('colon separator',
  'August 3: Engineering info session 3:00 pm ET',
  ['2026-08-03T19:00:00.000Z 2026-08-03T20:00:00.000Z Engineering info session']);
check('"at" instead of a separator',
  'August 3 at 3:00 pm — Engineering info session',
  ['2026-08-03T19:00:00.000Z 2026-08-03T20:00:00.000Z Engineering info session']);
check('no separator at all',
  'Tuesday, August 12, 2026 3:00 PM Engineering info session',
  ['2026-08-12T19:00:00.000Z 2026-08-12T20:00:00.000Z Engineering info session']);

console.log('\ndate shapes');
check('ISO date',
  '2026-08-03: Engineering info session 3:00 pm',
  ['2026-08-03T19:00:00.000Z 2026-08-03T20:00:00.000Z Engineering info session']);
check('dotted date, day first',
  '03.08.2026: Engineering info session 3pm',
  ['2026-08-03T19:00:00.000Z 2026-08-03T20:00:00.000Z Engineering info session']);
check('slashed date',
  '8/3/2026: Standup 9:00 am',
  ['2026-08-03T13:00:00.000Z 2026-08-03T14:00:00.000Z Standup']);
check('day range expands',
  'August 3-5: Orientation 10:00 am',
  ['2026-08-03T14:00:00.000Z 2026-08-03T15:00:00.000Z Orientation',
   '2026-08-04T14:00:00.000Z 2026-08-04T15:00:00.000Z Orientation',
   '2026-08-05T14:00:00.000Z 2026-08-05T15:00:00.000Z Orientation']);

console.log('\ntime shapes');
check('range where only the end has am/pm',
  'August 3: Dinner 7:00 to 8:30 pm',
  ['2026-08-03T23:00:00.000Z 2026-08-04T00:30:00.000Z Dinner']);
check('range crossing noon',
  'August 3: Workshop 11:00 to 1:30 pm',
  ['2026-08-03T15:00:00.000Z 2026-08-03T17:30:00.000Z Workshop']);
check('24-hour clock',
  'August 3: Standup 14:00-15:30',
  ['2026-08-03T18:00:00.000Z 2026-08-03T19:30:00.000Z Standup']);
check('dotted time',
  'August 3: Tea 3.30pm',
  ['2026-08-03T19:30:00.000Z 2026-08-03T20:30:00.000Z Tea']);
check('bare hour after "at"',
  'August 3: Standup at 9',
  ['2026-08-03T13:00:00.000Z 2026-08-03T14:00:00.000Z Standup']);
check('bare hour range',
  'August 3: Studio 3-5',
  ['2026-08-03T19:00:00.000Z 2026-08-03T21:00:00.000Z Studio']);
check('zone chain keeps one time and leaves no residue in the title',
  'August 3: All hands 12 pm ET/11 am CT/9 am PT',
  ['2026-08-03T16:00:00.000Z 2026-08-03T17:00:00.000Z All hands']);

console.log('\nprose must not become events');
checkNone('"August 3 weeks"', 'We spent August 3 weeks on this project.');
checkNone('"May 2026 revenue"', 'Our May 2026 revenue was up.');
checkNone('"March 4 memo"', 'See the March 4 memo for background.');
checkNone('version number', 'Version 3.10.2 shipped last week.');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
