'use client';

import type { CSSProperties, JSX } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { NumberTicker } from '@/components/ui/number-ticker';
import AwardChip, { awardCount } from './AwardChip';
import PlayerAvatar from './PlayerAvatar';

/** Decimal places a preformatted display string carries ("4.5" → 1,
 *  "306" → 0) — how an animated figure keeps the static one's shape. */
const decimalsOf = (display: string) => (display.includes('.') ? display.split('.')[1].length : 0);

export type LeaderboardEntry = {
  id: string | null;
  name: string;
  photoUrl?: string | null;
  /** Drives the bar; the leader's value is the full width. */
  value: number;
  /** The headline figure as shown ("306", "4.5"). */
  display: string;
  /** Supporting figures, already joined ("14 inns · Avg 25.5"). */
  detail: string;
};

/**
 * The ranked view: one discipline, one number per player, and the row itself
 * is the bar. Each row's fill is its share of the leader's figure, so the gap
 * between first and fifth is visible before a single number is read — which
 * is the question this page is opened with.
 *
 * Neutral by rule: the fill is the gray well colour and the ranks are ink.
 * The bar is decoration of the data, never a status colour. The one
 * exception is identity, not status: the signed-in player's own row
 * carries the .my-row tint (and a tinted fill, so the highlight survives
 * even where their bar covers the whole row).
 */
export default function LeaderboardList({
  entries, unit, awardsByPlayer, myPlayerId, onPlayerTap, emphasizeLeader = false, animateValues = false,
}: {
  entries: LeaderboardEntry[];
  /** Unit under each figure, singular and plural: ['run', 'runs']. */
  unit: [string, string];
  /** Player of the Match counts. Same map on every tab. Zero renders nothing. */
  awardsByPlayer?: Map<string, number>;
  /** The signed-in player's id — their row is tinted (.my-row). */
  myPlayerId?: string | null;
  onPlayerTap: (playerId: string) => void;
  /** Home's snapshot groups only: the group's #1 gets a larger, ringed
   *  avatar so each discipline's leader reads at a glance. Stats leaves
   *  this off — there the full table is the context, not the leader. */
  emphasizeLeader?: boolean;
  /** Home only: the headline figures count up every time they scroll
   *  into view (NumberTicker in replay mode — its own
   *  IntersectionObserver trigger and reduced-motion handling),
   *  keeping the display string's decimals. Stats leaves this off;
   *  its figures render statically. */
  animateValues?: boolean;
}): JSX.Element {
  // Rows glide to their new rank when the board re-sorts (tab or season
  // switch) instead of snapping — the table view has its own FLIP glide;
  // this is the cards view's equivalent (auto-animate, already in the repo,
  // honours prefers-reduced-motion itself). The bar eases to its new width
  // alongside.
  const [listParent] = useAutoAnimate();
  const max = Math.max(...entries.map((e) => e.value), 0);
  return (
    <ol ref={listParent} className="flex flex-col gap-1">
      {entries.map((e, i) => {
        const rank = i + 1;
        const pct = max > 0 ? Math.max((e.value / max) * 100, 0) : 0;
        const label = e.value === 1 ? unit[0] : unit[1];
        const awards = awardCount(awardsByPlayer, e.id);
        const awardLabel = awards === 1
          ? '1 player of the match'
          : awards > 1
            ? `${awards} player of the match`
            : '';
        const isMe = myPlayerId != null && e.id === myPlayerId;
        const body = (
          <>
            <span
              aria-hidden
              className="lb-bar absolute inset-y-0 left-0 rounded-xl bg-[var(--fill)] transition-[width] duration-[var(--duration-slower)] ease-out"
              style={{
                width: `${pct}%`,
                // Own row: tint the fill too — at 100% bar width it would
                // otherwise paint over the .my-row tint entirely.
                ...(isMe ? { background: 'color-mix(in srgb, var(--cricket) 16%, var(--fill))' } : {}),
                '--i': Math.min(i, 10),
              } as CSSProperties}
            />
            <span
              className={
                'relative w-6 flex-shrink-0 text-center text-[15px] tabular-nums '
                + (rank <= 3 ? 'font-semibold text-[var(--text)]' : 'font-medium text-[var(--dim)]')
              }
            >
              {rank}
            </span>
            <PlayerAvatar
              name={e.name}
              photoUrl={e.photoUrl}
              size={emphasizeLeader && rank === 1 ? 48 : 40}
              ringColor={emphasizeLeader && rank === 1 ? 'var(--cricket)' : undefined}
              className="relative"
            />
            <span className="relative flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-[16px] font-semibold leading-snug text-[var(--text)]">{e.name}</span>
                <AwardChip count={awards} />
              </span>
              <span className="truncate text-[13px] leading-snug text-[var(--muted)] tabular-nums">{e.detail}</span>
            </span>
            <span className="relative flex flex-shrink-0 flex-col items-end">
              <span className="text-[22px] font-bold leading-none tracking-tight tabular-nums text-[var(--text)]">
                {animateValues
                  ? (
                    <NumberTicker
                      value={e.value}
                      duration={600}
                      replayOnEnter
                      decimalPlaces={decimalsOf(e.display)}
                      className="font-bold leading-none tracking-tight text-[var(--text)]"
                    />
                  )
                  : e.display}
              </span>
              <span className="mt-1 text-[12px] leading-none text-[var(--muted)]">{label}</span>
            </span>
          </>
        );
        const rowClass = 'relative flex min-h-[64px] w-full items-center gap-3 rounded-xl py-2 pl-1 pr-3 text-left';
        return (
          <li
            key={e.id ?? e.name}
            data-player-row={e.id ?? undefined}
            className={isMe ? 'my-row rounded-xl' : undefined}
          >
            {e.id ? (
              <button
                type="button"
                onClick={() => onPlayerTap(e.id!)}
                aria-label={[
                  `${rank}. ${e.name}, ${e.display} ${label}.`,
                  e.detail,
                  awardLabel,
                  'Open player stats.',
                ].filter(Boolean).join(' ')}
                className={`${rowClass} pressable-selection cursor-pointer active:bg-[var(--hover-bg)]`}
              >
                {body}
              </button>
            ) : (
              <div className={rowClass}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
