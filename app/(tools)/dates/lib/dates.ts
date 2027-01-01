/**
 * Important Dates — pure date logic for the personal Dates tracker.
 *
 * All arithmetic is done on {y, m, d} parts in plain integers — never on
 * `Date` objects in local time — so an occurrence can never drift a day
 * because of a timezone or a DST boundary. Dates cross the wire and the
 * database as 'YYYY-MM-DD' strings.
 */

export type DateCategory = 'family' | 'money' | 'home' | 'deadline';
export type Recurrence = 'once' | 'monthly' | 'quarterly' | 'yearly';

export interface ImportantDate {
  id: string;
  user_id: string;
  title: string;
  category: DateCategory;
  /** Anchor date, 'YYYY-MM-DD'. For a birthday this is the birth date. */
  event_date: string;
  recurrence: Recurrence;
  notes: string | null;
  /** The occurrence the owner marked Done ('YYYY-MM-DD'), or null. */
  last_done_on: string | null;
  created_at: string;
}

export interface DateParts {
  y: number;
  /** 1–12 */
  m: number;
  /** 1–31 */
  d: number;
}

/* ── Category / recurrence presentation ─────────────────────────────── */

export const CATEGORY_META: Record<DateCategory, { label: string; color: string }> = {
  family: { label: 'Family', color: '#6C63FF' },
  money: { label: 'Money', color: '#16A34A' },
  home: { label: 'Home', color: '#0066D6' },
  deadline: { label: 'Deadline', color: '#D97706' },
};

export const CATEGORY_ORDER: DateCategory[] = ['family', 'money', 'home', 'deadline'];

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  once: 'Once',
  monthly: 'Monthly',
  quarterly: 'Every 3 months',
  yearly: 'Yearly',
};

/* ── Parts arithmetic ───────────────────────────────────────────────── */

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = MONTH_NAMES.map((n) => n.slice(0, 3));
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parseDate(key: string): DateParts {
  const [y, m, d] = key.split('-').map(Number);
  return { y, m, d };
}

export function dateKey(p: DateParts): string {
  const mm = String(p.m).padStart(2, '0');
  const dd = String(p.d).padStart(2, '0');
  return `${p.y}-${mm}-${dd}`;
}

export function todayParts(now = new Date()): DateParts {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function compareParts(a: DateParts, b: DateParts): number {
  return a.y - b.y || a.m - b.m || a.d - b.d;
}

function dayNumber(p: DateParts): number {
  return Date.UTC(p.y, p.m - 1, p.d) / 86_400_000;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function diffDays(from: DateParts, to: DateParts): number {
  return dayNumber(to) - dayNumber(from);
}

export function addDays(p: DateParts, n: number): DateParts {
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d) + n * 86_400_000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/**
 * Shift by whole months, clamping the day into the target month — an
 * anchor on the 31st lands on Feb 28/29, never spilling into March.
 */
export function addMonths(p: DateParts, months: number): DateParts {
  const total = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return { y, m, d: Math.min(p.d, daysInMonth(y, m)) };
}

/** Shift by whole years, clamping Feb 29 to Feb 28 in non-leap years. */
export function addYears(p: DateParts, years: number): DateParts {
  const y = p.y + years;
  return { y, m: p.m, d: Math.min(p.d, daysInMonth(y, p.m)) };
}

/* ── Next occurrence ────────────────────────────────────────────────── */

/**
 * The first occurrence of the anchor's pattern on or after `bound`.
 * For 'once' the anchor itself is the only occurrence.
 */
export function firstOccurrenceOnOrAfter(
  anchor: DateParts,
  recurrence: Recurrence,
  bound: DateParts,
): DateParts {
  if (recurrence === 'once') return anchor;

  if (recurrence === 'yearly') {
    const inYear = (y: number): DateParts => ({ y, m: anchor.m, d: Math.min(anchor.d, daysInMonth(y, anchor.m)) });
    const candidate = inYear(bound.y);
    return compareParts(candidate, bound) < 0 ? inYear(bound.y + 1) : candidate;
  }

  const stepMonths = recurrence === 'monthly' ? 1 : 3;
  // Start from the step at or just before the bound's month, then walk
  // forward — at most a couple of iterations, and correct for anchors
  // that sit in the future (negative diff → step 0 is the anchor itself).
  const monthDiff = (bound.y - anchor.y) * 12 + (bound.m - anchor.m);
  let steps = Math.max(0, Math.floor(monthDiff / stepMonths));
  let candidate = addMonths(anchor, steps * stepMonths);
  while (compareParts(candidate, bound) < 0) {
    steps += 1;
    candidate = addMonths(anchor, steps * stepMonths);
  }
  return candidate;
}

/**
 * The occurrence the list should show for a row: the first one on or
 * after today that has not been marked done. A done occurrence is
 * skipped — marking the Jan 5 bill done on Jan 5 makes Feb 5 the
 * upcoming one, never Jan 5 again.
 */
export function nextOccurrence(
  row: Pick<ImportantDate, 'event_date' | 'recurrence' | 'last_done_on'>,
  today: DateParts,
): DateParts {
  const anchor = parseDate(row.event_date);
  if (row.recurrence === 'once') return anchor;

  let bound = today;
  if (row.last_done_on) {
    const afterDone = addDays(parseDate(row.last_done_on), 1);
    if (compareParts(afterDone, bound) > 0) bound = afterDone;
  }
  return firstOccurrenceOnOrAfter(anchor, row.recurrence, bound);
}

/* ── Status + grouping ──────────────────────────────────────────────── */

export type EventStatus = 'upcoming' | 'done' | 'passed';

export interface DescribedEvent {
  row: ImportantDate;
  /** The occurrence on display (for one-offs, the anchor itself). */
  occurrence: DateParts;
  occurrenceKey: string;
  /** Days from today to the occurrence (negative once passed). */
  daysUntil: number;
  status: EventStatus;
}

export function describeEvent(row: ImportantDate, today: DateParts): DescribedEvent {
  const anchor = parseDate(row.event_date);

  if (row.recurrence === 'once') {
    const daysUntil = diffDays(today, anchor);
    const status: EventStatus = row.last_done_on ? 'done' : daysUntil < 0 ? 'passed' : 'upcoming';
    return { row, occurrence: anchor, occurrenceKey: row.event_date, daysUntil, status };
  }

  const occurrence = nextOccurrence(row, today);
  return {
    row,
    occurrence,
    occurrenceKey: dateKey(occurrence),
    daysUntil: diffDays(today, occurrence),
    status: 'upcoming',
  };
}

export interface DateGroup {
  key: string;
  heading: string;
  items: DescribedEvent[];
}

export interface GroupedEvents {
  /** Upcoming groups in display order ('This month', then month names). */
  upcoming: DateGroup[];
  /** One-offs that passed or were marked done, most recent first. */
  past: DescribedEvent[];
}

export function groupEvents(rows: ImportantDate[], today: DateParts): GroupedEvents {
  const described = rows.map((row) => describeEvent(row, today));

  const upcomingItems = described
    .filter((e) => e.status === 'upcoming')
    .sort((a, b) => compareParts(a.occurrence, b.occurrence) || a.row.title.localeCompare(b.row.title));

  const upcoming: DateGroup[] = [];
  for (const item of upcomingItems) {
    const { y, m } = item.occurrence;
    const isThisMonth = y === today.y && m === today.m;
    const key = isThisMonth ? 'this-month' : `${y}-${m}`;
    const heading = isThisMonth ? 'This month' : `${MONTH_NAMES[m - 1]} ${y}`;
    const last = upcoming[upcoming.length - 1];
    if (last && last.key === key) last.items.push(item);
    else upcoming.push({ key, heading, items: [item] });
  }

  const past = described
    .filter((e) => e.status !== 'upcoming')
    .sort((a, b) => compareParts(b.occurrence, a.occurrence) || a.row.title.localeCompare(b.row.title));

  return { upcoming, past };
}

/* ── Labels ─────────────────────────────────────────────────────────── */

/** 'Sat, Jan 10, 2027' */
export function formatOccurrence(p: DateParts): string {
  const weekday = WEEKDAY_SHORT[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  return `${weekday}, ${MONTH_SHORT[p.m - 1]} ${p.d}, ${p.y}`;
}

export function countdownLabel(event: DescribedEvent): string {
  if (event.status === 'done') return 'Done';
  if (event.status === 'passed') return `${-event.daysUntil} d ago`;
  if (event.daysUntil === 0) return 'Today';
  if (event.daysUntil === 1) return 'Tomorrow';
  return `in ${event.daysUntil} d`;
}

/* ── WhatsApp share ─────────────────────────────────────────────────── */

/**
 * The countdown the way a person writes it in a message — full words,
 * where the row chip stays terse ("in 5 d"). Today/Tomorrow carry over.
 */
function shareCountdown(event: DescribedEvent): string {
  if (event.daysUntil === 0) return 'Today';
  if (event.daysUntil === 1) return 'Tomorrow';
  if (event.daysUntil > 1) return `in ${event.daysUntil} days`;
  if (event.daysUntil === -1) return '1 day ago';
  return `${-event.daysUntil} days ago`;
}

/**
 * The WhatsApp share text for one event: the title, the occurrence on
 * display with its countdown (plus " · Done" when it is done), and the
 * notes when the event has any. Plain text only — it has to read right
 * pasted into any chat, with no markup that can render wrong (the same
 * rule lib/duty-share follows for its messages).
 */
export function buildWhatsAppShareText(event: DescribedEvent): string {
  const lines = [
    event.row.title,
    `${formatOccurrence(event.occurrence)} · ${shareCountdown(event)}${event.status === 'done' ? ' · Done' : ''}`,
  ];
  const notes = event.row.notes?.trim();
  if (notes) lines.push(notes);
  return lines.join('\n');
}
