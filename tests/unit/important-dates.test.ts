import { describe, it, expect } from 'vitest';
import {
  buildWhatsAppShareText,
  countdownLabel,
  dateKey,
  describeEvent,
  groupEvents,
  nextOccurrence,
  parseDate,
  type ImportantDate,
} from '@/app/(tools)/dates/lib/dates';

const row = (over: Partial<ImportantDate> = {}): ImportantDate => ({
  id: 'r1',
  user_id: 'u1',
  title: 'Test event',
  category: 'money',
  event_date: '2027-01-05',
  recurrence: 'once',
  notes: null,
  last_done_on: null,
  created_at: '2026-12-31T00:00:00Z',
  ...over,
});

const next = (r: ImportantDate, today: string) => dateKey(nextOccurrence(r, parseDate(today)));
const desc = (r: ImportantDate, today: string) => describeEvent(r, parseDate(today));

describe('nextOccurrence — once', () => {
  it('returns the anchor itself, past, present or future', () => {
    const r = row({ event_date: '2027-01-22', recurrence: 'once' });
    expect(next(r, '2026-12-31')).toBe('2027-01-22');
    expect(next(r, '2027-01-22')).toBe('2027-01-22');
    expect(next(r, '2027-02-01')).toBe('2027-01-22');
  });
});

describe('nextOccurrence — monthly', () => {
  const r = row({ event_date: '2027-01-05', recurrence: 'monthly' });

  it('shows the anchor before it arrives and on the day itself', () => {
    expect(next(r, '2026-12-31')).toBe('2027-01-05');
    expect(next(r, '2027-01-05')).toBe('2027-01-05');
  });

  it('rolls to next month the day after', () => {
    expect(next(r, '2027-01-06')).toBe('2027-02-05');
    expect(next(r, '2027-04-30')).toBe('2027-05-05');
  });

  it('clamps a month-end anchor into a short month instead of spilling', () => {
    const end = row({ event_date: '2027-01-31', recurrence: 'monthly' });
    expect(next(end, '2027-02-10')).toBe('2027-02-28');
    expect(next(end, '2027-02-28')).toBe('2027-02-28');
    // …and recovers the 31st the month after — clamping is per-occurrence,
    // computed from the anchor, not cumulative.
    expect(next(end, '2027-03-01')).toBe('2027-03-31');
  });

  it('an anchor in the future is its own first occurrence', () => {
    const future = row({ event_date: '2027-03-15', recurrence: 'monthly' });
    expect(next(future, '2027-01-20')).toBe('2027-03-15');
  });
});

describe('nextOccurrence — quarterly', () => {
  const r = row({ event_date: '2027-03-08', recurrence: 'quarterly' });

  it('steps every 3 months from the anchor', () => {
    expect(next(r, '2026-12-31')).toBe('2027-03-08');
    expect(next(r, '2027-03-08')).toBe('2027-03-08');
    expect(next(r, '2027-03-09')).toBe('2027-06-08');
    expect(next(r, '2027-11-20')).toBe('2027-12-08');
  });

  it('clamps a month-end anchor per occurrence', () => {
    const end = row({ event_date: '2026-11-30', recurrence: 'quarterly' });
    expect(next(end, '2027-01-15')).toBe('2027-02-28');
    expect(next(end, '2027-03-01')).toBe('2027-05-30');
  });
});

describe('nextOccurrence — yearly', () => {
  const birthday = row({ event_date: '1990-06-01', recurrence: 'yearly' });

  it('rolls a birthday that already passed this year to next year', () => {
    expect(next(birthday, '2026-12-31')).toBe('2027-06-01');
    expect(next(birthday, '2027-06-02')).toBe('2028-06-01');
  });

  it('shows the anniversary on the day itself', () => {
    expect(next(birthday, '2027-06-01')).toBe('2027-06-01');
  });

  it('lands a Feb 29 anchor on Feb 28 in non-leap years and recovers the 29th', () => {
    const leap = row({ event_date: '2024-02-29', recurrence: 'yearly' });
    expect(next(leap, '2026-12-31')).toBe('2027-02-28');
    expect(next(leap, '2027-02-28')).toBe('2027-02-28');
    expect(next(leap, '2027-03-01')).toBe('2028-02-29');
  });
});

describe('nextOccurrence — marked-done occurrences are skipped', () => {
  it('monthly: the done occurrence never shows as upcoming again', () => {
    const r = row({ event_date: '2027-01-05', recurrence: 'monthly', last_done_on: '2027-01-05' });
    expect(next(r, '2027-01-05')).toBe('2027-02-05');
    expect(desc(r, '2027-01-05').status).toBe('upcoming');
  });

  it('monthly: an old done stamp does not skip occurrences after it', () => {
    const r = row({ event_date: '2027-01-05', recurrence: 'monthly', last_done_on: '2027-01-05' });
    expect(next(r, '2027-03-20')).toBe('2027-04-05');
  });

  it('quarterly: marking the shown occurrence done advances a full quarter', () => {
    const r = row({ event_date: '2027-03-08', recurrence: 'quarterly', last_done_on: '2027-03-08' });
    expect(next(r, '2027-03-08')).toBe('2027-06-08');
  });

  it('yearly: done on the day rolls to next year; last year’s done changes nothing', () => {
    const doneToday = row({ event_date: '1990-06-01', recurrence: 'yearly', last_done_on: '2027-06-01' });
    expect(next(doneToday, '2027-06-01')).toBe('2028-06-01');
    const doneLastYear = row({ event_date: '1990-06-01', recurrence: 'yearly', last_done_on: '2026-06-01' });
    expect(next(doneLastYear, '2026-12-31')).toBe('2027-06-01');
  });
});

describe('describeEvent — status', () => {
  it('one-off: future is upcoming, today is upcoming, past is passed', () => {
    expect(desc(row({ event_date: '2027-01-22' }), '2026-12-31')).toMatchObject({ status: 'upcoming', daysUntil: 22 });
    expect(desc(row({ event_date: '2026-12-31' }), '2026-12-31')).toMatchObject({ status: 'upcoming', daysUntil: 0 });
    expect(desc(row({ event_date: '2026-12-25' }), '2026-12-31')).toMatchObject({ status: 'passed', daysUntil: -6 });
  });

  it('one-off: marked done is done, whether its date is past or still ahead', () => {
    expect(desc(row({ event_date: '2026-12-25', last_done_on: '2026-12-24' }), '2026-12-31').status).toBe('done');
    expect(desc(row({ event_date: '2027-01-22', last_done_on: '2026-12-31' }), '2026-12-31').status).toBe('done');
  });

  it('countdown labels read Today / Tomorrow / in N d / N d ago / Done', () => {
    expect(countdownLabel(desc(row({ event_date: '2026-12-31' }), '2026-12-31'))).toBe('Today');
    expect(countdownLabel(desc(row({ event_date: '2027-01-01' }), '2026-12-31'))).toBe('Tomorrow');
    expect(countdownLabel(desc(row({ event_date: '2027-01-22' }), '2026-12-31'))).toBe('in 22 d');
    expect(countdownLabel(desc(row({ event_date: '2026-12-25' }), '2026-12-31'))).toBe('6 d ago');
    expect(countdownLabel(desc(row({ event_date: '2026-12-25', last_done_on: '2026-12-24' }), '2026-12-31'))).toBe('Done');
  });
});

describe('buildWhatsAppShareText', () => {
  const share = (r: ImportantDate, today: string) => buildWhatsAppShareText(desc(r, today));

  it('upcoming with notes: title, shown occurrence with countdown, then the notes', () => {
    const r = row({
      title: 'Vijayawada electricity',
      event_date: '2027-01-05',
      recurrence: 'monthly',
      notes: 'Pay from the payments app',
    });
    expect(share(r, '2026-12-31')).toBe(
      'Vijayawada electricity\nTue, Jan 5, 2027 · in 5 days\nPay from the payments app',
    );
  });

  it('without notes the text is exactly two lines', () => {
    const r = row({ title: 'Fisher v. Upgrade claim deadline', event_date: '2027-01-22', recurrence: 'once' });
    expect(share(r, '2026-12-31')).toBe(
      'Fisher v. Upgrade claim deadline\nFri, Jan 22, 2027 · in 22 days',
    );
  });

  it('blank notes count as no notes', () => {
    const r = row({ title: 'Tesla insurance renewal', event_date: '2027-02-13', notes: '   ' });
    expect(share(r, '2026-12-31').split('\n')).toHaveLength(2);
  });

  it('a passed one-off counts back in full words', () => {
    const r = row({ title: 'RO filters delivery', event_date: '2026-12-28', recurrence: 'once' });
    expect(share(r, '2026-12-31')).toBe('RO filters delivery\nMon, Dec 28, 2026 · 3 days ago');
    const yesterday = row({ title: 'Yesterday thing', event_date: '2026-12-30', recurrence: 'once' });
    expect(share(yesterday, '2026-12-31')).toContain('· 1 day ago');
  });

  it('today reads Today, tomorrow reads Tomorrow', () => {
    expect(share(row({ event_date: '2026-12-31' }), '2026-12-31')).toContain('· Today');
    expect(share(row({ event_date: '2027-01-01' }), '2026-12-31')).toContain('· Tomorrow');
  });

  it('a done event appends Done after the countdown', () => {
    const r = row({
      title: 'Fisher v. Upgrade claim deadline',
      event_date: '2027-01-22',
      recurrence: 'once',
      last_done_on: '2026-12-30',
    });
    expect(share(r, '2026-12-31')).toBe(
      'Fisher v. Upgrade claim deadline\nFri, Jan 22, 2027 · in 22 days · Done',
    );
  });
});

describe('groupEvents', () => {
  const today = '2026-12-31';

  it('sorts upcoming ascending and groups This month before named months', () => {
    const { upcoming, past } = groupEvents([
      row({ id: 'a', title: 'Tata AIA premium', event_date: '2027-02-09', recurrence: 'yearly' }),
      row({ id: 'b', title: 'Vijayawada electricity', event_date: '2027-01-05', recurrence: 'monthly' }),
      row({ id: 'c', title: 'New year thing', event_date: '2026-12-31', recurrence: 'once' }),
      row({ id: 'd', title: 'Fisher deadline', event_date: '2027-01-22', recurrence: 'once' }),
    ], parseDate(today));

    expect(past).toEqual([]);
    expect(upcoming.map((g) => g.heading)).toEqual(['This month', 'January 2027', 'February 2027']);
    expect(upcoming[0].items.map((e) => e.row.id)).toEqual(['c']);
    expect(upcoming[1].items.map((e) => e.row.id)).toEqual(['b', 'd']);
    expect(upcoming[2].items.map((e) => e.row.id)).toEqual(['a']);
  });

  it('separates passed and done one-offs into the past group, most recent first', () => {
    const { upcoming, past } = groupEvents([
      row({ id: 'up', title: 'Upcoming', event_date: '2027-01-05', recurrence: 'once' }),
      row({ id: 'passed', title: 'Just passed', event_date: '2026-12-25', recurrence: 'once' }),
      row({ id: 'done', title: 'Finished early', event_date: '2027-01-22', recurrence: 'once', last_done_on: '2026-12-30' }),
      row({ id: 'doneOld', title: 'Done long ago', event_date: '2026-11-01', recurrence: 'once', last_done_on: '2026-11-01' }),
    ], parseDate(today));

    expect(upcoming.flatMap((g) => g.items.map((e) => e.row.id))).toEqual(['up']);
    expect(past.map((e) => e.row.id)).toEqual(['done', 'passed', 'doneOld']);
    expect(past.map((e) => e.status)).toEqual(['done', 'passed', 'done']);
  });

  it('a recurring event whose occurrence was marked done stays upcoming at its next occurrence', () => {
    const { upcoming, past } = groupEvents([
      row({ id: 'bill', title: 'Vijayawada electricity', event_date: '2027-01-05', recurrence: 'monthly', last_done_on: '2027-01-05' }),
    ], parseDate('2027-01-05'));

    expect(past).toEqual([]);
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0].items[0].occurrenceKey).toBe('2027-02-05');
  });
});
