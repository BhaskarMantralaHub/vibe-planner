import { describe, it, expect } from 'vitest';
import { slugifyIcsName } from '@/app/(tools)/cricket/components/MatchSchedule';

/**
 * The bulk calendar export filename is built from the season name. Two
 * regressions pinned here: characters like '/' or emoji used to pass
 * straight through (only spaces were replaced), and the no-season fallback
 * name 'League Schedule' produced "srm-league-schedule-schedule.ics"
 * because the export appends "-schedule" itself.
 */
describe('slugifyIcsName', () => {
  it('slugs a plain season name', () => {
    expect(slugifyIcsName('Fall 2026')).toBe('fall-2026');
  });

  it('does not double "schedule" for the League Schedule fallback', () => {
    expect(slugifyIcsName('League Schedule')).toBe('league');
  });

  it('strips slashes and emoji instead of passing them through', () => {
    expect(slugifyIcsName('Spring/Summer 2026')).toBe('spring-summer-2026');
    expect(slugifyIcsName('🏏 Fall 2026')).toBe('fall-2026');
  });

  it('collapses runs of separators and trims the ends', () => {
    expect(slugifyIcsName('  Fall — 2026! ')).toBe('fall-2026');
  });
});
