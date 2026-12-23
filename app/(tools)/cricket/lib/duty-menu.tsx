import {
  ArrowUpRight, Repeat2, RotateCcw, Trash2, UserCog, UserMinus, UserPlus, UserX,
} from 'lucide-react';
import type { CardMenuItem } from '@/components/ui';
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
 *   - The admin block mirrors UmpiringBoard.adminMenu item for item —
 *     Set/Change umpire, Mark no-show, Clear slot, Swap / hand over,
 *     Undo swap, Remove this slot — behind the admin gate.
 *
 * Nothing here invents an action: every row's onClick is a callback the
 * caller wires to the same store action or sheet the board uses.
 * ("Mark done" is deliberately absent, as on the board: it belongs to
 * the whole match, not to one umpire's slot.)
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
  onAssign: () => void;
  onMarkNoShow: () => void;
  onClearSlot: () => void;
  onSwap: () => void;
  onUndoSwap: () => void;
  onRemove: () => void;
}

export function buildDutyMenuItems(
  duty: CricketUmpiringDuty,
  gates: DutyMenuGates,
  actions: DutyMenuActions,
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

  if (gates.isAdmin) {
    // UmpiringBoard.adminMenu, verbatim — including its rule that a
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
    if (duty.status === 'claimed') {
      items.push({
        label: 'Mark no-show',
        icon: <UserX size={15} />,
        color: 'var(--orange)',
        onClick: actions.onMarkNoShow,
      });
      items.push({
        label: 'Clear slot',
        icon: <UserMinus size={15} />,
        color: 'var(--muted)',
        onClick: actions.onClearSlot,
      });
    }
    if (duty.status !== 'cancelled') {
      items.push({
        label: 'Swap / hand over',
        icon: <Repeat2 size={15} />,
        color: 'var(--purple)',
        dividerBefore: true,
        onClick: actions.onSwap,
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
