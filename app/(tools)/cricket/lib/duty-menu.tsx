import {
  ArrowUpRight, CircleCheckBig, Copy, RotateCcw, Trash2, UserCog, UserMinus, UserPlus,
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';
import type { CardMenuItem } from '@/components/ui';
import { addressName, buildAssignedReminderText } from '@/lib/duty-share';
import type { CricketUmpiringDuty } from '@/types/cricket';

/**
 * The Home snapshot's duty ⋮ menu — the SAME items UmpiringBoard offers
 * for one duty, with the board's own gates, so a duty can be claimed,
 * handed back or corrected from Home without the two surfaces drifting
 * apart:
 *
 *   - "Open in Umpiring" for everyone (the card already links there;
 *     the menu names it).
 *   - "I'll do it" exactly when the board shows its claim button:
 *     an open slot, a signed-in player, an editable season.
 *   - "Give up" exactly when the board shows its release button:
 *     the duty is mine, claimed, and the season is editable.
 *   - The admin block is a deliberate SUBSET of UmpiringBoard.adminMenu
 *     (owner's call): Set/Change umpire, Undo swap and Remove this slot.
 *     Mark no-show, Clear slot and Swap / hand over are NOT here — they
 *     stay one tap away on the board via "Open in Umpiring", and Home's
 *     card is a snapshot, not a second full board.
 *
 * Two items belong to the MATCH rather than to this one slot, exactly
 * as on the board, where they live on the match card's own menu
 * (UmpiringBoard.matchMenu) and never on a single umpire's row:
 *
 *   - The reminder pair — "Remind …" (WhatsApp) and "Copy reminder" —
 *     offered to everyone, built from the whole DAY's duties by
 *     dutyMatchContext below, with the board's own label rules.
 *   - "Mark done" — admin only, and only when the duty's match has
 *     claimed umpires; one tap completes the WHOLE match's claimed
 *     duties in a single store write, never just this slot.
 *
 * Nothing here invents an action: every row's onClick is a callback the
 * caller wires to the same store action or sheet the board uses.
 */
export interface DutyMenuGates {
  /** Board's canClaim, composed: a signed-in player AND an editable season. */
  canClaim: boolean;
  /** The duty is assigned to the signed-in player. */
  isMine: boolean;
  /** The season can still be written to (the board's release gate). */
  seasonEditable: boolean;
  /** Team admin AND an editable season. */
  isAdmin: boolean;
}

export interface DutyMenuActions {
  onOpen: () => void;
  onClaim: () => void;
  onRelease: () => void;
  onRemind: () => void;
  onCopyReminder: () => void;
  onMarkDone: () => void;
  onAssign: () => void;
  onUndoSwap: () => void;
  onRemove: () => void;
}

/** The match-level facts the two matchMenu items are built from —
 *  computed by dutyMatchContext, never by the caller by hand. */
export interface DutyMenuMatchContext {
  /** The board's reminder label for this duty's DAY ("Remind Venkat",
   *  "Remind all 4 umpires for Sun, Feb 1", …); null hides the pair. */
  remindLabel: string | null;
  /** Claimed duties in this duty's MATCH — the board's Mark done
   *  count. 0 hides the item even for an admin. */
  claimedInMatch: number;
}

export interface DutyMatchContext extends DutyMenuMatchContext {
  /** The reminder text itself (what WhatsApp / the clipboard receive);
   *  null exactly when remindLabel is null. */
  remindText: string | null;
  /** The match's claimed duty ids — the single markMatchCompleted
   *  write's payload, in the board's group order. */
  claimedIds: string[];
}

/** UmpiringBoard.formatShortDate, verbatim — the ">3 umpires" reminder
 *  label names the day this way. */
function formatShortDate(dateStr: string): string {
  return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });
}

/**
 * Everything UmpiringBoard.matchMenu derives around a duty, computed
 * from the full duty list so Home's single-duty card can offer the
 * match-level items without re-deriving them differently:
 *
 *   - The duty's MATCH is grouped exactly as the board's groupByMatch
 *     groups it (CricClubs fixture id, else date + the two sides), over
 *     the board's upcoming population: this season, not soft-deleted,
 *     open / claimed / cancelled.
 *   - The reminder covers the whole DAY, not just this match — the
 *     board hands buildAssignedReminderText every duty on the date,
 *     because two fixtures on one Sunday are one morning for the group.
 *   - The label names the day's claimed umpires the board's way:
 *     de-duplicated on the FULL name, then shortened with addressName.
 */
export function dutyMatchContext(
  duty: CricketUmpiringDuty,
  duties: readonly CricketUmpiringDuty[],
  opts: { today: string; teamName?: string; roster?: readonly string[] },
): DutyMatchContext {
  const upcoming = duties.filter(
    (d) => d.season_id === duty.season_id
      && d.deleted_at === null
      && (d.status === 'open' || d.status === 'claimed' || d.status === 'cancelled'),
  );

  // The board's groupByMatch key: fixture id when MTCA gave us one,
  // else date + the two sides, normalised so entry order can't split
  // a pair. Group members keep role_slot order, as on the board.
  const keyOf = (d: CricketUmpiringDuty) => (d.cricclubs_fixture_id !== null
    ? `f:${d.cricclubs_fixture_id}`
    : `m:${d.match_date}|${[d.team_a, d.team_b].sort().join('|')}`);
  const matchKey = keyOf(duty);
  const claimedIds = upcoming
    .filter((d) => keyOf(d) === matchKey)
    .sort((a, b) => a.role_slot - b.role_slot)
    .filter((d) => d.status === 'claimed')
    .map((d) => d.id);

  const dayDuties = upcoming.filter((d) => d.match_date === duty.match_date);
  const remindText = buildAssignedReminderText(dayDuties, {
    today: opts.today,
    teamName: opts.teamName,
    roster: opts.roster,
  });
  let remindLabel: string | null = null;
  if (remindText) {
    // De-duplicate on the FULL name, then shorten — shortening first
    // merged two different Venkats into one "Remind Venkat".
    const roster = opts.roster ?? [];
    const who = dayDuties
      .filter((d) => d.status === 'claimed' && d.assigned_player_name)
      .map((d) => d.assigned_player_name!.trim())
      .filter((n, i, all) => all.indexOf(n) === i)
      .map((n) => addressName(n, roster));
    remindLabel = who.length === 1 ? `Remind ${who[0]}`
      : who.length <= 3 ? `Remind ${who.slice(0, -1).join(', ')} & ${who[who.length - 1]}`
        : `Remind all ${who.length} umpires for ${formatShortDate(duty.match_date)}`;
  }

  return { remindText, remindLabel, claimedIds, claimedInMatch: claimedIds.length };
}

export function buildDutyMenuItems(
  duty: CricketUmpiringDuty,
  gates: DutyMenuGates,
  actions: DutyMenuActions,
  match: DutyMenuMatchContext,
): CardMenuItem[] {
  const items: CardMenuItem[] = [
    {
      label: 'Open in Umpiring',
      icon: <ArrowUpRight size={15} />,
      color: 'var(--text)',
      onClick: actions.onOpen,
    },
  ];

  if (duty.status === 'open' && gates.canClaim) {
    items.push({
      label: "I'll do it",
      icon: <UserPlus size={15} />,
      color: 'var(--cricket)',
      onClick: actions.onClaim,
    });
  }
  if (gates.isMine && duty.status === 'claimed' && gates.seasonEditable) {
    items.push({
      label: 'Give up',
      icon: <UserMinus size={15} />,
      color: 'var(--muted)',
      onClick: actions.onRelease,
    });
  }

  // The board's match-level pair: neither reminding nor copying one is
  // an admin privilege. The WhatsApp row carries a divider when
  // anything precedes it, exactly as matchMenu sets it.
  if (match.remindLabel) {
    items.push({
      label: match.remindLabel,
      icon: <FaWhatsapp size={15} />,
      color: '#25D366',
      dividerBefore: items.length > 0,
      onClick: actions.onRemind,
    });
    // Same pairing as the board: pasting keeps every line break, even
    // where a WhatsApp link drops them.
    items.push({
      label: 'Copy reminder',
      icon: <Copy size={15} />,
      color: 'var(--muted)',
      onClick: actions.onCopyReminder,
    });
  }

  // Completion belongs to the MATCH, not to each umpire — if the match
  // was played and our people stood, they all stood. The board gates
  // it on admin + at least one claimed umpire in the match; the click
  // completes them all in one store write (wired by the caller).
  if (gates.isAdmin && match.claimedInMatch > 0) {
    items.push({
      label: match.claimedInMatch > 1 ? `Mark done (${match.claimedInMatch} umpires)` : 'Mark done',
      icon: <CircleCheckBig size={15} />,
      color: 'var(--green)',
      onClick: actions.onMarkDone,
    });
  }

  if (gates.isAdmin) {
    // A subset of UmpiringBoard.adminMenu (see the header): assignment,
    // swap-undo and removal only. The board's rule carries over — a
    // handed-over duty offers "Undo swap" instead of assignment, since
    // we are not attending that match.
    if (duty.status !== 'cancelled') {
      items.push({
        label: duty.assigned_player_id ? 'Change umpire' : 'Set umpire',
        icon: <UserCog size={15} />,
        color: 'var(--cricket)',
        onClick: actions.onAssign,
      });
    }
    if (duty.status === 'cancelled') {
      items.push({
        label: 'Undo swap',
        icon: <RotateCcw size={15} />,
        color: 'var(--blue)',
        dividerBefore: true,
        onClick: actions.onUndoSwap,
      });
    }
    items.push({
      label: 'Remove this slot',
      icon: <Trash2 size={15} />,
      color: 'var(--red)',
      dividerBefore: true,
      onClick: actions.onRemove,
    });
  }

  return items;
}
