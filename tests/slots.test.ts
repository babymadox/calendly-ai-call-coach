import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeSlots, groupSlotsByDate, zonedTimeToUtc, type SlotEngineInput } from '../lib/scheduling/slots';
import { evaluateRouting, missingRequired, sanitizeAnswers } from '../lib/scheduling/routing';
import { matchFileToBooking } from '../lib/google/drive-sync';
import type { CustomQuestion } from '../lib/types';

const weekdays = [1, 2, 3, 4, 5].map((day_of_week) => ({
  day_of_week,
  start_time: '09:00:00',
  end_time: '17:00:00',
  is_enabled: true,
}));

const base: SlotEngineInput = {
  hostTimezone: 'America/New_York',
  durationMinutes: 30,
  bufferBefore: 0,
  bufferAfter: 0,
  minNoticeMinutes: 0,
  maxBookingsPerDay: null,
  rules: weekdays,
  overrides: [],
  busy: [],
  sameTypeBookingStarts: [],
  rangeStart: new Date('2026-03-02T00:00:00Z'),
  rangeEnd: new Date('2026-03-03T05:00:00Z'), // Monday 2 March, New York
  now: new Date('2026-03-01T00:00:00Z'),
};

test('zonedTimeToUtc handles standard and daylight time', () => {
  assert.equal(zonedTimeToUtc('2026-01-15', '09:00', 'America/New_York').toISOString(), '2026-01-15T14:00:00.000Z');
  assert.equal(zonedTimeToUtc('2026-07-15', '09:00', 'America/New_York').toISOString(), '2026-07-15T13:00:00.000Z');
  assert.equal(zonedTimeToUtc('2026-07-15', '09:00', 'Asia/Kolkata').toISOString(), '2026-07-15T03:30:00.000Z');
});

test('a 9-5 day yields 16 half-hour slots at the right UTC instants', () => {
  const slots = computeSlots(base);
  assert.equal(slots.length, 16);
  assert.equal(slots[0], '2026-03-02T14:00:00.000Z');
  assert.equal(slots.at(-1), '2026-03-02T21:30:00.000Z');
});

test('slots follow the wall clock across the DST change', () => {
  const slots = computeSlots({
    ...base,
    rangeStart: new Date('2026-03-06T00:00:00Z'),
    rangeEnd: new Date('2026-03-10T04:00:00Z'),
    now: new Date('2026-03-05T00:00:00Z'),
  });
  assert.ok(slots.includes('2026-03-06T14:00:00.000Z')); // Fri, EST
  assert.ok(slots.includes('2026-03-09T13:00:00.000Z')); // Mon, EDT
  assert.ok(!slots.some((s) => s.startsWith('2026-03-07') || s.startsWith('2026-03-08'))); // weekend
});

test('busy intervals and buffers remove slots', () => {
  const busy = [{ start: Date.parse('2026-03-02T15:00:00Z'), end: Date.parse('2026-03-02T16:00:00Z') }];
  const plain = computeSlots({ ...base, busy });
  assert.ok(!plain.includes('2026-03-02T15:00:00.000Z'));
  assert.ok(!plain.includes('2026-03-02T15:30:00.000Z'));
  assert.ok(plain.includes('2026-03-02T14:30:00.000Z'));
  assert.ok(plain.includes('2026-03-02T16:00:00.000Z'));

  const buffered = computeSlots({ ...base, busy, bufferBefore: 15, bufferAfter: 15 });
  assert.ok(!buffered.includes('2026-03-02T14:30:00.000Z'));
  assert.ok(!buffered.includes('2026-03-02T16:00:00.000Z'));
  assert.ok(buffered.includes('2026-03-02T14:00:00.000Z'));
  assert.ok(buffered.includes('2026-03-02T16:30:00.000Z'));
});

test('minimum notice, overrides and the daily cap are enforced', () => {
  const notice = computeSlots({ ...base, now: new Date('2026-03-02T14:10:00Z'), minNoticeMinutes: 120 });
  assert.equal(notice[0], '2026-03-02T16:30:00.000Z');

  const off = computeSlots({
    ...base,
    overrides: [{ override_date: '2026-03-02', is_unavailable: true, custom_start_time: null, custom_end_time: null }],
  });
  assert.equal(off.length, 0);

  const custom = computeSlots({
    ...base,
    overrides: [{ override_date: '2026-03-02', is_unavailable: false, custom_start_time: '10:00', custom_end_time: '11:00' }],
  });
  assert.deepEqual(custom, ['2026-03-02T15:00:00.000Z', '2026-03-02T15:30:00.000Z']);

  const capped = computeSlots({
    ...base,
    maxBookingsPerDay: 1,
    sameTypeBookingStarts: [Date.parse('2026-03-02T19:00:00Z')],
  });
  assert.equal(capped.length, 0);
});

test('slots group by the viewer timezone date', () => {
  const grouped = groupSlotsByDate(['2026-03-02T21:30:00.000Z'], 'Asia/Tokyo');
  assert.deepEqual(Object.keys(grouped), ['2026-03-03']);
});

test('intake routing: conditional questions, required checks, disqualification', () => {
  const questions: CustomQuestion[] = [
    {
      id: 'budget',
      label: 'Budget',
      type: 'select',
      required: true,
      options: ['< $1k', '$1k+'],
      routing: [{ equals: '< $1k', action: 'disqualify', message: 'Too small' }],
    },
    { id: 'team', label: 'Team size', type: 'text', required: true, show_if: { question_id: 'budget', equals: '$1k+' } },
  ];
  assert.deepEqual(missingRequired(questions, { budget: '$1k+' }), ['Team size']);
  assert.deepEqual(missingRequired(questions, { budget: '< $1k' }), []);
  assert.equal(evaluateRouting(questions, { budget: '< $1k' }).action, 'disqualify');
  assert.equal(evaluateRouting(questions, { budget: '$1k+', team: '5' }).action, 'proceed');
  assert.deepEqual(sanitizeAnswers(questions, { budget: '< $1k', team: 'hidden', extra: 'x' }), { budget: '< $1k' });
});

test('drive files match bookings by tag, then by name inside the ±2h window', () => {
  const bookings = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      invitee_name: 'Dana Whitfield',
      invitee_email: 'dana@example.com',
      start_time_utc: '2026-03-02T15:00:00Z',
      end_time_utc: '2026-03-02T15:30:00Z',
      event_title: 'Discovery Call',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      invitee_name: 'Omar Reyes',
      invitee_email: 'omar@example.com',
      start_time_utc: '2026-03-02T16:00:00Z',
      end_time_utc: '2026-03-02T16:30:00Z',
      event_title: 'Discovery Call',
    },
  ];
  const tagged = matchFileToBooking(
    { name: 'booking_22222222-2222-4222-8222-222222222222_omar_20260302.webm', createdTime: '2026-01-01T00:00:00Z' },
    bookings,
  );
  assert.equal(tagged?.id, bookings[1].id);

  const named = matchFileToBooking({ name: 'Call with Dana Whitfield - Transcript', createdTime: '2026-03-02T16:40:00Z' }, bookings);
  assert.equal(named?.id, bookings[0].id);

  const ambiguous = matchFileToBooking({ name: 'abc-defg-hij (2026-03-02)', createdTime: '2026-03-02T16:40:00Z' }, bookings);
  assert.equal(ambiguous, null);

  const outside = matchFileToBooking({ name: 'Dana Whitfield', createdTime: '2026-03-03T16:40:00Z' }, bookings);
  assert.equal(outside, null);
});
