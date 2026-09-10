// The rest of what lands in a mailbox: HTML mail, labelled invite blocks,
// itineraries, repeats, and dates said relative to the day you read them.
// Run from the repo root:  node tests/emails.test.mjs
import { parseSchedule } from '../parser.js';

// A Friday, so "next Monday" and "this Friday" both have something to prove.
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

function checkCount(name, input, count, opts = ET) {
  const r = parseSchedule(input, opts);
  if (r.events.length === count) { pass++; console.log(`  ok    ${name}`); }
  else {
    fail++;
    console.log(`  FAIL  ${name} -- expected ${count} events, got ${r.events.length}`);
    console.log(`        got:   ${JSON.stringify(r.events.map(e => `${e.startIso} ${e.title}`))}`);
  }
}

console.log('\ncopied out of an HTML email');
check('named entities survive the paste',
  'Sept&nbsp;8: Q&amp;A session 3&ndash;4pm',
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Q&A session']);
check('numeric entities too',
  'Sep 8: Retro 3pm &#8211; 4pm',
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Retro']);
check('zero-width joiners and thin spaces',
  'Sep​ 8: Standup  9am',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup']);

console.log('\nlabelled invite blocks');
check('Date / Time / Location on their own lines',
  'Sprint planning\nDate: Tuesday, September 8, 2026\nTime: 3:00 PM - 4:00 PM ET\nLocation: Room 2B',
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Sprint planning']);
check('zoom registration, zone written out in full',
  'You are registered!\nTopic: Scaling Postgres\nTime: Sep 15, 2026 01:00 PM Eastern Time (US and Canada)',
  ['2026-09-15T17:00:00.000Z 2026-09-15T18:00:00.000Z Scaling Postgres']);
check('a label is the title when the line leaves none',
  'Deadline: October 1, 2026 at 11:59 PM ET',
  ['2026-10-02T03:59:00.000Z 2026-10-02T04:59:00.000Z Deadline']);
check('Starts and Ends are one event, not two',
  'Kickoff\nStarts: Sep 8, 2026 9:00 AM\nEnds: Sep 8, 2026 10:30 AM',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:30:00.000Z Kickoff']);
check('a flight is the same shape',
  'Flight AA123 to Boston\nDeparts: Sep 12, 2026 8:15 AM\nArrives: Sep 12, 2026 11:40 AM',
  ['2026-09-12T12:15:00.000Z 2026-09-12T15:40:00.000Z Flight AA123 to Boston']);
check('an end with no start of its own stands alone',
  'Ends: Sep 8, 2026 10:00 AM',
  ['2026-09-08T14:00:00.000Z 2026-09-08T15:00:00.000Z Event']);

console.log('\nhow long it runs');
check('for N minutes',
  'Sep 10, 2026: Coffee chat 11am for 30 minutes',
  ['2026-09-10T15:00:00.000Z 2026-09-10T15:30:00.000Z Coffee chat']);
check('bracketed length',
  'Sep 10, 2026: Coffee chat 11am (45 min)',
  ['2026-09-10T15:00:00.000Z 2026-09-10T15:45:00.000Z Coffee chat']);
check('a fraction of an hour',
  'Sep 10, 2026: Workshop 1pm (1.5 hours)',
  ['2026-09-10T17:00:00.000Z 2026-09-10T18:30:00.000Z Workshop']);
check('hours and minutes together',
  'Sep 10, 2026: Drive 9am for 1 hour 20 minutes',
  ['2026-09-10T13:00:00.000Z 2026-09-10T14:20:00.000Z Drive']);
check('a Duration line sets the length for the block',
  'Interview with Dana\nDate: Sep 10, 2026\nTime: 11:00 AM\nDuration: 45 minutes',
  ['2026-09-10T15:00:00.000Z 2026-09-10T15:45:00.000Z Interview with Dana']);
check('a length in the name stays in the name',
  'Sep 10, 2026: 30-minute intro call at 2pm',
  ['2026-09-10T18:00:00.000Z 2026-09-10T18:30:00.000Z 30-minute intro call']);
check('a written end time still wins over a length',
  'Sep 10, 2026: Sync 1-3pm (30 min)',
  ['2026-09-10T17:00:00.000Z 2026-09-10T19:00:00.000Z Sync']);

console.log('\ndates said relative to today');
check('tomorrow',
  'Tomorrow at 9am: Standup',
  ['2026-09-05T13:00:00.000Z 2026-09-05T14:00:00.000Z Standup']);
check('today',
  'Today 4pm — Retro',
  ['2026-09-04T20:00:00.000Z 2026-09-04T21:00:00.000Z Retro']);
check('tonight',
  'Tonight: Dinner 7:30pm',
  ['2026-09-04T23:30:00.000Z 2026-09-05T00:30:00.000Z Dinner']);
check('the day after tomorrow',
  'The day after tomorrow: Flight 6am',
  ['2026-09-06T10:00:00.000Z 2026-09-06T11:00:00.000Z Flight']);
check('next Monday is the Monday coming',
  'Next Monday at 10am: 1:1 with Sam',
  ['2026-09-07T14:00:00.000Z 2026-09-07T15:00:00.000Z 1:1 with Sam']);
check('next Friday, said on a Friday, is a week out',
  'Next Friday 3pm: Demo',
  ['2026-09-11T19:00:00.000Z 2026-09-11T20:00:00.000Z Demo']);
check('this Friday, said on a Friday, is today',
  'This Friday 3pm: Demo',
  ['2026-09-04T19:00:00.000Z 2026-09-04T20:00:00.000Z Demo']);
check('a bare weekday is the next one',
  'Monday: Standup 9am',
  ['2026-09-07T13:00:00.000Z 2026-09-07T14:00:00.000Z Standup']);
check('a run of weekdays',
  'Wed - Fri: Offsite',
  ['2026-09-09 ALLDAY Offsite', '2026-09-10 ALLDAY Offsite', '2026-09-11 ALLDAY Offsite']);

console.log('\nrepeats');
check('every Tuesday, between two dates',
  'Team sync every Tuesday at 10am starting Sep 8 through Sep 29',
  ['2026-09-08T14:00:00.000Z 2026-09-08T15:00:00.000Z Team sync',
   '2026-09-15T14:00:00.000Z 2026-09-15T15:00:00.000Z Team sync',
   '2026-09-22T14:00:00.000Z 2026-09-22T15:00:00.000Z Team sync',
   '2026-09-29T14:00:00.000Z 2026-09-29T15:00:00.000Z Team sync']);
check('every weekday until a date, starting today for want of a stated start',
  'Standup every weekday at 9:15am until Sep 9',
  ['2026-09-04T13:15:00.000Z 2026-09-04T14:15:00.000Z Standup',
   '2026-09-07T13:15:00.000Z 2026-09-07T14:15:00.000Z Standup',
   '2026-09-08T13:15:00.000Z 2026-09-08T14:15:00.000Z Standup',
   '2026-09-09T13:15:00.000Z 2026-09-09T14:15:00.000Z Standup']);
check('two weekdays, bounded by a trailing range',
  'Yoga on Mondays and Wednesdays at 6pm, Sep 7 - Sep 16',
  ['2026-09-07T22:00:00.000Z 2026-09-07T23:00:00.000Z Yoga',
   '2026-09-09T22:00:00.000Z 2026-09-09T23:00:00.000Z Yoga',
   '2026-09-14T22:00:00.000Z 2026-09-14T23:00:00.000Z Yoga',
   '2026-09-16T22:00:00.000Z 2026-09-16T23:00:00.000Z Yoga']);
check('every other Friday, counted',
  'Retro every other Friday at 2pm starting Sep 11 for 3 occurrences',
  ['2026-09-11T18:00:00.000Z 2026-09-11T19:00:00.000Z Retro',
   '2026-09-25T18:00:00.000Z 2026-09-25T19:00:00.000Z Retro',
   '2026-10-09T18:00:00.000Z 2026-10-09T19:00:00.000Z Retro']);
checkCount('a repeat with no end stops after eight', 'Book club every Thursday at 7pm', 8);
checkCount('for N weeks counts weeks, not meetings',
  'Class every Monday at 6pm starting Sep 7 for 2 weeks', 2);

console.log('\nprose that is announcing something');
check('an appointment reminder',
  'Your appointment is scheduled for Monday, September 14, 2026 at 2:30 PM.',
  ['2026-09-14T18:30:00.000Z 2026-09-14T19:30:00.000Z Your appointment']);
check('two sentences, one of them an event',
  'Please RSVP by Sep 10. The party is Sep 12, 2026 at 7pm.',
  ['2026-09-12T23:00:00.000Z 2026-09-13T00:00:00.000Z The party']);
check('a room booking',
  'The interview will be held on October 6, 2026 at 11:00 AM in Room 4.',
  ['2026-10-06T15:00:00.000Z 2026-10-06T16:00:00.000Z The interview']);

console.log('\nzones written out, or as an offset');
check('a zone spelled out in full',
  'Sep 8, 2026: All hands 9:00 AM Pacific Time',
  ['2026-09-08T16:00:00.000Z 2026-09-08T17:00:00.000Z All hands']);
check('India Standard Time',
  'Sep 8, 2026: Handover 6:30 PM India Standard Time',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Handover']);
check('an offset instead of a name',
  'Sep 8, 2026: All hands 15:00 UTC+2',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z All hands']);
check('a bracketed offset',
  'Sep 8, 2026: All hands 09:00 (GMT-04:00)',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z All hands']);
check('an ISO timestamp carrying its own offset',
  '2026-09-08T15:00+02:00: Standup',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup']);

console.log('\nsaid out loud, or typed in a hurry');
check('the 8th of September',
  'The 8th of September 2026: Standup at 9am',
  ['2026-09-08T13:00:00.000Z 2026-09-08T14:00:00.000Z Standup']);
check("o'clock",
  "Sep 8, 2026: Tea at 4 o'clock",
  ['2026-09-08T20:00:00.000Z 2026-09-08T21:00:00.000Z Tea']);
check('from ... to ...',
  'Sep 8, 2026: Workshop from 9am to 5pm',
  ['2026-09-08T13:00:00.000Z 2026-09-08T21:00:00.000Z Workshop']);

console.log('\nand what must still stay quiet');
checkNone('a repeat recalled in the past tense', 'We met every Tuesday last quarter.');
checkNone('opening hours', 'Closed Mondays and Tuesdays.');
checkNone('a weekday in the middle of a sentence', 'See you Monday.');
checkNone('a weekday recalled', 'Sunday brunch was lovely and ran to 3pm.');
checkNone('tomorrow as a subject, not a date', "Tomorrow's numbers look good.");
checkNone('today as a subject', 'Today is a good day to ship at last.');
checkNone('a meeting recalled, not announced', 'The March 4 memo was circulated at 5pm.');
checkNone('an ordinary sentence about a duration', 'It took us 3 hours to fix.');
checkNone('a release note', 'Version 3.10.2 shipped last week at 4pm.');

console.log('\nwhole emails, headers and signatures and all');
check('a zoom registration, start to finish',
  `Hi Sophia,

You are registered for the webinar.

Topic: Scaling Postgres to 10TB
Time: Sep 15, 2026 01:00 PM Eastern Time (US and Canada)

Join from a PC, Mac, iPad, iPhone or Android device:
https://us02web.zoom.us/j/85512341234?pwd=abc

Thanks,
The team`,
  ['2026-09-15T17:00:00.000Z 2026-09-15T18:00:00.000Z Scaling Postgres to 10TB']);
check('a forwarded outlook invite, headers and all',
  `From: Dana Ruiz
Sent: Tuesday, September 1, 2026 9:14 AM
To: Sophia Lee
Subject: Sprint review

When: Tuesday, September 8, 2026 3:00 PM-4:00 PM (UTC-05:00) Eastern Time (US & Canada).
Where: Microsoft Teams Meeting

Agenda attached.`,
  ['2026-09-08T19:00:00.000Z 2026-09-08T20:00:00.000Z Sprint review']);
check('an itinerary, two flights',
  `Your trip to Boston

Flight AA123
Departs: Sep 12, 2026 8:15 AM  Newark (EWR)
Arrives: Sep 12, 2026 9:40 AM  Boston (BOS)

Flight AA456
Departs: Sep 15, 2026 6:05 PM  Boston (BOS)
Arrives: Sep 15, 2026 7:35 PM  Newark (EWR)`,
  ['2026-09-12T12:15:00.000Z 2026-09-12T13:40:00.000Z Flight AA123',
   '2026-09-15T22:05:00.000Z 2026-09-15T23:35:00.000Z Flight AA456']);
check('notes typed on a phone, relative dates in the middle',
  'dinner w/ mum tomorrow 7pm\ndentist next tuesday 9:15am',
  ['2026-09-05T23:00:00.000Z 2026-09-06T00:00:00.000Z dinner w/ mum',
   '2026-09-08T13:15:00.000Z 2026-09-08T14:15:00.000Z dentist']);
checkNone('a reply with nothing but a quote header',
  "Sounds good, I'll get that over to you.\n\nOn Tue, Sep 1, 2026 at 4:12 PM Dana Ruiz <dana@example.com> wrote:\n> Can you send the deck?");
checkNone('a signature',
  'Thanks so much!\n\nBest,\nSophia Lee\nProduct Manager\n+1 555 010 4477\nsophia@example.com');

console.log('\nan itinerary keeps the leftover text as its location');
const trip = parseSchedule(
  'Flight AA123\nDeparts: Sep 12, 2026 8:15 AM  Newark (EWR)\nArrives: Sep 12, 2026 9:40 AM  Boston (BOS)', ET);
if (trip.events.length === 1 && trip.events[0].location === 'Newark (EWR)') {
  pass++; console.log('  ok    departure airport becomes the location');
} else {
  fail++;
  console.log(`  FAIL  departure airport becomes the location -- got ${JSON.stringify(trip.events.map(e => e.location))}`);
}

console.log('\nwarnings');
const rel = parseSchedule('Tomorrow at 9am: Standup', ET);
if (rel.warnings.some(w => /read against today, 2026-09-04/.test(w))) {
  pass++; console.log('  ok    a relative date says what "today" was');
} else {
  fail++; console.log(`  FAIL  relative-date warning missing: ${JSON.stringify(rel.warnings)}`);
}
const open = parseSchedule('Book club every Thursday at 7pm', ET);
if (open.warnings.some(w => /repeat with no end date/.test(w))) {
  pass++; console.log('  ok    an open-ended repeat says how many it made');
} else {
  fail++; console.log(`  FAIL  open-repeat warning missing: ${JSON.stringify(open.warnings)}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
