'use client';

import { Text } from '@/components/ui';
import { NumberTicker } from '@/components/ui/number-ticker';

/**
 * Season record + recent form — THE one rendering of the season's W-L
 * record, shared by Matches (above the Completed list; without form on
 * Upcoming) and Stats (right-aligned under the shell header). Same markup,
 * same typography, same form chips everywhere; each page keeps its own
 * data computation and only decides placement.
 *
 * The record line is labelled ("Season") because unlabelled it floated
 * between the hero and the action buttons and read as part of neither.
 * The form chips are the last five DECIDED results, oldest first so the
 * strip reads left-to-right like a scorebook (newest on the right).
 */
export type SeasonFormOutcome = 'won' | 'lost' | 'draw';

/**
 * The record derivation behind the component — ONE copy, shared by
 * Matches and Home (the snapshot's record block). Feed it the season's
 * completed fixtures NEWEST FIRST, as both pages' match partitions
 * produce them: recent form is the last five DECIDED results, reversed
 * to oldest-first; no-result fixtures count in `played` and `noResult`
 * but carry no form.
 */
export function seasonRecordFromCompleted(
  completed: ReadonlyArray<{ result?: 'won' | 'lost' | 'draw' | null }>,
): SeasonRecordProps {
  return {
    wins: completed.filter((m) => m.result === 'won').length,
    losses: completed.filter((m) => m.result === 'lost').length,
    draws: completed.filter((m) => m.result === 'draw').length,
    noResult: completed.filter((m) => !m.result).length,
    played: completed.length,
    form: completed
      .filter((m) => m.result)
      .slice(0, 5)
      .reverse()
      .map((m): SeasonFormOutcome => (m.result === 'won' ? 'won' : m.result === 'lost' ? 'lost' : 'draw')),
  };
}

export interface SeasonRecordProps {
  wins: number;
  losses: number;
  /** Drawn matches — listed as "tied" when > 0. */
  draws?: number;
  /** Matches with no result — listed as "no result" when > 0. */
  noResult?: number;
  /** Total matches the record covers — shown as "N played". */
  played: number;
  /** Last five decided results, oldest first. Only rendered with showForm. */
  form?: SeasonFormOutcome[];
  showForm?: boolean;
  /** Home only: the record's figures count up every time the block
   *  scrolls into view (NumberTicker in replay mode — its own
   *  IntersectionObserver trigger and reduced-motion handling). Matches
   *  and Stats leave this off, so their record renders exactly as it
   *  always has. */
  animateNumbers?: boolean;
}

export default function SeasonRecord({
  wins,
  losses,
  draws = 0,
  noResult = 0,
  played,
  form = [],
  showForm = false,
  animateNumbers = false,
}: SeasonRecordProps) {
  if (played === 0) return null;
  const parts: Array<[number, string]> = [[wins, 'won'], [losses, 'lost']];
  if (draws > 0) parts.push([draws, 'tied']);
  if (noResult > 0) parts.push([noResult, 'no result']);

  const shownForm = showForm ? form : [];
  const formWord = (r: SeasonFormOutcome) => (r === 'won' ? 'won' : r === 'lost' ? 'lost' : 'tied');

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-1">
        <Text size="2xs" weight="bold" uppercase tracking="wider" color="dim" className="flex-shrink-0">
          Season
        </Text>
        <Text size="sm" color="muted">
          {parts.map(([n, word], i) => (
            <span key={word}>
              {i > 0 && ' · '}
              {animateNumbers
                ? <NumberTicker value={n} duration={600} replayOnEnter className="font-semibold text-[var(--text)]" />
                : <span className="font-semibold tabular-nums text-[var(--text)]">{n}</span>} {word}
            </span>
          ))}
        </Text>
        <Text size="sm" color="muted" tabular className="ml-auto">
          {animateNumbers ? <NumberTicker value={played} duration={600} replayOnEnter /> : played} played
        </Text>
      </div>
      {shownForm.length > 0 && (
        <div
          className="flex items-center gap-1.5 px-1"
          role="img"
          aria-label={`Recent form, oldest first: ${shownForm.map(formWord).join(', ')}`}
        >
          <Text size="2xs" weight="bold" uppercase tracking="wider" color="dim" className="flex-shrink-0">
            Form
          </Text>
          {shownForm.map((r, i) => (
            <span
              key={i}
              aria-hidden
              className="flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-bold"
              style={r === 'won'
                ? { background: 'color-mix(in srgb, var(--green) 16%, transparent)', color: 'var(--credit-text)' }
                : r === 'lost'
                  ? { background: 'color-mix(in srgb, var(--red) 14%, transparent)', color: 'var(--danger-text)' }
                  : { background: 'var(--fill)', color: 'var(--muted)' }}
            >
              {r === 'won' ? 'W' : r === 'lost' ? 'L' : 'D'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
