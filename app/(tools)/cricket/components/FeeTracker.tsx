'use client';

import { useEffect, useMemo, useState } from 'react';
import { useCricketStore } from '@/stores/cricket-store';
import { useAuthStore } from '@/stores/auth-store';
import { formatCurrency } from '../lib/utils';
import { useSeasonEditable } from '../lib/use-season-editable';
import { seasonRoster, billableRoster } from '../lib/season-roster';
import { myCricketPlayer } from '../lib/my-player';
import { buildFeeReminderText } from '../lib/fee-message';
import { whatsappShareUrl } from '@/lib/duty-share';
import {
  EmptyState, Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter,
  Button, Text, ComposerModal, Input, Label, ActionSheet, Alert, RollingNumber,
} from '@/components/ui';
import type { CardMenuItem } from '@/components/ui';
import { cn } from '@/lib/utils';
import {
  Check, ChevronDown, CircleAlert, Pencil, Send, Undo2, Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CricketPlayer, CricketSeasonFee } from '@/types/cricket';

/**
 * Season fees.
 *
 * ── ONE LAYOUT FOR EVERYONE ──
 * Team pool, then your own fee, then the squad. Identical for an admin and a
 * player; only the CONTROLS differ. Two layouts to keep in step is how a screen
 * drifts, and every player wants the who-has-paid picture, not just their own
 * line — so nothing here is admin-only except the things that write data.
 *
 * Admin-gated (all behind `isAdmin`, and independently enforced by RLS — every
 * write policy on cricket_season_fees requires is_team_admin):
 *   the group reminder button · Mark paid · the row menu (partial, revert) ·
 *   editing the per-player amount.
 *
 * A player's version is entirely read-only.
 */

type Status = 'paid' | 'partial' | 'unpaid';

export default function FeeTracker() {
  const {  user, isTeamAdmin } = useAuthStore();
  const seasonEditable = useSeasonEditable();
  // Write access: team admin AND the season is still current. Past seasons are view-only for everyone.
  const isAdmin = isTeamAdmin() && seasonEditable;
  const adminName = (user?.user_metadata?.full_name as string) || user?.email || 'Admin';
  const {
    players, seasonPlayers, fees, selectedSeasonId, seasons,
    updateSeason, recordFee, deleteFee,
  } = useCricketStore();

  /**
   * Only THIS season's roster is billed — previously this read the whole team,
   * so a player who joined for Fall appeared in Spring's dues owing a fee for a
   * season they never played, and Spring's outstanding total rose with them.
   *
   * Season-level guests are excluded from the fee denominator via
   * billableRoster. Falls back to the team-wide list for a season with no
   * roster rows — see ../lib/season-roster.
   */
  const roster = useMemo(
    () => seasonRoster(players, seasonPlayers, selectedSeasonId),
    [players, seasonPlayers, selectedSeasonId],
  );
  const activePlayers = useMemo(() => billableRoster(roster), [roster]);

  const season = seasons.find((s) => s.id === selectedSeasonId);
  const feeAmount = season?.fee_amount ?? 60;

  const [editingFee, setEditingFee] = useState(false);
  const [feeInput, setFeeInput] = useState(String(feeAmount));
  const [payingPlayer, setPayingPlayer] = useState<CricketPlayer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  // Fee-night batch flow: search the dues list, tick several players, one
  // confirm marks them all. Selection is by player id and intersected with
  // the owed list when used, so a player paid another way drops out on
  // their own.
  const [duesQuery, setDuesQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  // Part-payment overwrite guard: the first Save tap on a CHANGED recorded
  // total only arms the confirm (and explains the overwrite); the second
  // tap is the deliberate one that writes.
  const [confirmPartial, setConfirmPartial] = useState(false);
  useEffect(() => {
    setSelectedIds(new Set());
    setDuesQuery('');
  }, [selectedSeasonId]);
  const [undoPlayer, setUndoPlayer] = useState<{ id: string; name: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // The two lists expand INDEPENDENTLY. They used to share one accordion
  // state, so opening Paid silently collapsed Still to pay above it — a
  // screenful of rows vanished and the page appeared to jump-scroll.
  // Still to pay starts OPEN: it is the page's primary content (see
  // SquadSection), the list most visits are here for. Paid starts
  // collapsed — its summary card answers "how much came in" on its own,
  // and whoever needs the names opens it.
  const [openOwed, setOpenOwed] = useState(true);
  const [openPaid, setOpenPaid] = useState(false);

  const seasonFees = fees.filter((f) => f.season_id === selectedSeasonId);
  const feeMap = useMemo(
    () => new Map<string, CricketSeasonFee>(seasonFees.map((f) => [f.player_id, f])),
    [seasonFees],
  );

  const paidOf = (playerId: string) => Number(feeMap.get(playerId)?.amount_paid ?? 0);
  const statusOf = (playerId: string): Status => {
    const paid = paidOf(playerId);
    if (paid >= feeAmount) return 'paid';
    return paid > 0 ? 'partial' : 'unpaid';
  };

  const totalExpected = activePlayers.length * feeAmount;
  // Deliberately ALL fee rows, including anyone no longer on the roster: money
  // received is money in the pool, and dropping it would make the season's
  // collected total fall with no expense to explain the gap.
  const totalCollected = seasonFees.reduce((sum, f) => sum + Number(f.amount_paid), 0);

  /**
   * The counts, unlike the total, MUST be roster-scoped.
   *
   * They previously counted every fee row while the denominator was the player
   * list, so the moment a paid player was off that list, `unpaidCount` went
   * NEGATIVE — 18 - 19 - 0 = -1. Unreachable while the denominator was the
   * whole team; reachable the instant this screen started filtering by season.
   */
  const paidCount = activePlayers.filter((p) => statusOf(p.id) === 'paid').length;

  /**
   * What the squad still owes. Summed PER PLAYER against their own shortfall,
   * not derived as (unpaid × fee) — the derived form re-bills the whole $60 to
   * someone who has already put in $40. Clamped at zero so an overpayment on
   * one player cannot cancel out another's debt.
   */
  const outstanding = activePlayers.reduce(
    (sum, p) => sum + Math.max(0, feeAmount - paidOf(p.id)),
    0,
  );

  const collectedPct = totalExpected > 0
    ? Math.min(Math.round((totalCollected / totalExpected) * 100), 100)
    : 0;

  const me = useMemo(() => myCricketPlayer(players, user), [players, user]);
  const myPaid = me ? paidOf(me.id) : 0;
  const myStatus: Status | null = me ? statusOf(me.id) : null;

  const paidList = useMemo(
    () => activePlayers
      .filter((p) => statusOf(p.id) === 'paid')
      // Most recent payment first — the list reads as movement rather than a
      // static register, and a Zelle recorded this morning sits at the top,
      // which is the fastest confirmation that it landed.
      .sort((a, b) => (feeMap.get(b.id)?.paid_date ?? '').localeCompare(feeMap.get(a.id)?.paid_date ?? '')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activePlayers, feeMap, feeAmount],
  );
  const owedList = useMemo(
    () => activePlayers
      .filter((p) => statusOf(p.id) !== 'paid')
      // Part-payers first: they are the closest to done and the cheapest to close.
      .sort((a, b) => paidOf(b.id) - paidOf(a.id) || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activePlayers, feeMap, feeAmount],
  );

  const visibleOwed = useMemo(() => {
    const q = duesQuery.trim().toLowerCase();
    return q ? owedList.filter((p) => p.name.toLowerCase().includes(q)) : owedList;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owedList, duesQuery]);
  const selectedPlayers = useMemo(
    () => owedList.filter((p) => selectedIds.has(p.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [owedList, selectedIds],
  );
  const toggleSelect = (playerId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) next.delete(playerId);
      else next.add(playerId);
      return next;
    });
  };

  const reminderText = buildFeeReminderText({
    seasonName: season?.name ?? null,
    playerCount: activePlayers.length,
    paidCount,
    outstanding,
  });

  const saveFeeAmount = () => {
    const val = parseFloat(feeInput);
    if (!selectedSeasonId || Number.isNaN(val) || val <= 0) {
      toast.error('Enter an amount greater than zero');
      return;
    }
    updateSeason(selectedSeasonId, { fee_amount: val });
    setEditingFee(false);
  };

  /**
   * Every payment toast carries Undo. recordFee REPLACES the row, so a
   * true undo needs the amount that was there before: captured by the
   * caller before the write and restored on Undo (or the new row deleted
   * when there was none). A mis-tap on a fee-night phone is the exact
   * accident this exists for.
   */
  const toastPayment = (
    message: string,
    restore: { playerId: string; prevAmount: number | null }[],
  ) => {
    toast.success(message, {
      action: {
        label: 'Undo',
        onClick: () => {
          if (!selectedSeasonId) return;
          for (const { playerId, prevAmount } of restore) {
            if (prevAmount !== null) {
              recordFee(selectedSeasonId, playerId, prevAmount, adminName);
            } else {
              const fee = useCricketStore.getState().fees
                .find((f) => f.season_id === selectedSeasonId && f.player_id === playerId);
              if (fee) deleteFee(fee.id);
            }
          }
        },
      },
    });
  };

  const handleMarkPaid = (p: CricketPlayer) => {
    if (!selectedSeasonId) return;
    const prevAmount = feeMap.has(p.id) ? paidOf(p.id) : null;
    recordFee(selectedSeasonId, p.id, feeAmount, adminName);
    // Names the player: with nineteen rows, "Fee marked as paid" leaves you
    // unsure which one you just tapped.
    toastPayment(`${p.name} marked as paid`, [{ playerId: p.id, prevAmount }]);
  };

  /** One confirm for the whole batch — the fee-night flow. */
  const confirmBatchPaid = () => {
    if (!selectedSeasonId) return;
    const targets = selectedPlayers;
    if (targets.length === 0) { setConfirmBatch(false); return; }
    const restore = targets.map((p) => ({
      playerId: p.id,
      prevAmount: feeMap.has(p.id) ? paidOf(p.id) : null,
    }));
    targets.forEach((p) => recordFee(selectedSeasonId, p.id, feeAmount, adminName));
    toastPayment(
      `${targets.length} ${targets.length === 1 ? 'player' : 'players'} marked as paid`,
      restore,
    );
    setSelectedIds(new Set());
    setConfirmBatch(false);
  };

  /**
   * Mark-paid goes through a confirmation that shows the FULL identity
   * (name + jersey + amount). The roster has two Venkats; with truncated rows
   * an admin marked money against the wrong one with no step that would have
   * caught it. A financial write earns one confirming tap.
   */
  const [confirmPay, setConfirmPay] = useState<CricketPlayer | null>(null);
  const confirmMarkPaid = () => {
    if (!confirmPay) return;
    handleMarkPaid(confirmPay);
    setConfirmPay(null);
  };

  const confirmUndo = () => {
    if (!undoPlayer) return;
    const fee = feeMap.get(undoPlayer.id);
    if (fee) {
      deleteFee(fee.id);
      toast.success(`Payment reverted for ${undoPlayer.name}`);
    }
    setUndoPlayer(null);
  };

  /**
   * recordFee REPLACES amount_paid; it does not add to it.
   *
   * The old inline form asked for "Amount" with an empty box, so the obvious
   * thing to type for a second payment was the new instalment — and $20 already
   * banked would be silently overwritten by $40, vanishing from the pool with no
   * trace. The field is now labelled "Total paid so far" and pre-filled with
   * what is already recorded, so the default action is to edit a number upward
   * rather than to replace one blind.
   */
  const openPartial = (p: CricketPlayer) => {
    setPayingPlayer(p);
    setConfirmPartial(false);
    const already = paidOf(p.id);
    setPayAmount(already > 0 ? String(already) : '');
  };

  const handlePartialSubmit = () => {
    if (!selectedSeasonId || !payingPlayer) return;
    const val = parseFloat(payAmount);
    if (Number.isNaN(val) || val < 0) {
      toast.error('Enter a valid amount');
      return;
    }
    const prevAmount = feeMap.has(payingPlayer.id) ? paidOf(payingPlayer.id) : null;
    // Overwrite guard: changing an amount that is ALREADY recorded used to
    // save instantly and silently replace it. The first Save tap now only
    // arms the confirm shown in the modal (which states the overwrite in
    // plain words); the second tap writes.
    if (prevAmount !== null && prevAmount > 0 && val !== prevAmount && !confirmPartial) {
      setConfirmPartial(true);
      return;
    }
    recordFee(selectedSeasonId, payingPlayer.id, val, adminName);
    toastPayment(
      val >= feeAmount
        ? `${payingPlayer.name} marked as paid`
        : `${payingPlayer.name} recorded at ${formatCurrency(val)}`,
      [{ playerId: payingPlayer.id, prevAmount }],
    );
    setPayingPlayer(null);
    setPayAmount('');
    setConfirmPartial(false);
  };

  if (activePlayers.length === 0) {
    return (
      <EmptyState
        icon={<Wallet size={36} style={{ color: 'var(--cricket)' }} />}
        title="Nobody on this season's roster"
        description="Add players to the season roster to start tracking fees"
        brand="cricket"
      />
    );
  }

  return (
    <div className="space-y-3">

      {/* ── YOUR OWN FEE — a one-line status, first. It answers the personal
             question ("am I paid up?") in 48px instead of a card, so the
             actionable team list is still in the first viewport. This is the
             ONLY personal fee status on the page. ── */}
      {me && myStatus && (
        <YourFeeStatus status={myStatus} feeAmount={feeAmount} paid={myPaid} />
      )}

      {/* Unlinked account: without a roster row there IS no "your fee", and
          showing nothing reads as if everything is fine. Same pattern (and
          nearly the same words) as the Umpiring board's banner. */}
      {!me && (
        <Alert variant="info">
          Your account isn&apos;t linked to a player yet, so your own fee status can&apos;t be shown. Ask an admin to add your email to the roster.
        </Alert>
      )}

      {/* ── THE SQUAD. Fees is a payment-management screen: "who still owes
             the team?" is the task, so the actionable list outranks every
             summary. Still to pay leads; Paid is the history right under
             it. ── */}
      <SquadSection
        title="Still to pay"
        subtotal={outstanding}
        count={owedList.length}
        tone="var(--cricket)"
        feeEach={feeAmount}
        open={openOwed}
        onToggle={() => setOpenOwed((v) => !v)}
      >
        {/* Fee-night tools, as the list's first rows: find a name fast,
            tick everyone who just paid, one confirm for the batch. */}
        <div className="px-3 py-2.5">
          <Input
            type="search"
            value={duesQuery}
            onChange={(e) => setDuesQuery(e.target.value)}
            placeholder="Search players"
            aria-label="Search the dues list"
          />
        </div>
        {isAdmin && selectedPlayers.length > 0 && (
          <div
            className="flex items-center gap-2 px-3 py-2"
            style={{ background: 'color-mix(in srgb, var(--cricket) 8%, transparent)' }}
          >
            <Text size="sm" weight="semibold" className="min-w-0 flex-1">
              {selectedPlayers.length} selected
            </Text>
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
              Clear
            </Button>
            <Button variant="primary" brand="cricket" size="sm" onClick={() => setConfirmBatch(true)}>
              Mark paid · {formatCurrency(selectedPlayers.length * feeAmount)}
            </Button>
          </div>
        )}
        {visibleOwed.length === 0 && (
          <Text as="p" size="sm" color="muted" className="px-3 py-3">
            No one matches &ldquo;{duesQuery.trim()}&rdquo;.
          </Text>
        )}
        {visibleOwed.map((p) => (
          <FeeRow
            key={p.id}
            player={p}
            isMe={p.id === me?.id}
            status={statusOf(p.id)}
            paid={paidOf(p.id)}
            feeAmount={feeAmount}
            fee={feeMap.get(p.id)}
            isAdmin={isAdmin}
            menuOpen={menuFor === p.id}
            onMenuToggle={() => setMenuFor((v) => (v === p.id ? null : p.id))}
            onMenuClose={() => setMenuFor(null)}
            onMarkPaid={() => setConfirmPay(p)}
            onPartial={() => openPartial(p)}
            onRevert={() => setUndoPlayer({ id: p.id, name: p.name })}
            selectChecked={isAdmin ? selectedIds.has(p.id) : undefined}
            onToggleSelect={isAdmin ? () => toggleSelect(p.id) : undefined}
          />
        ))}
      </SquadSection>

      {/* "Paid", not "Recently paid" — the list holds EVERY paid player, not
          a recent slice, and the old name implied chronological history. */}
      <SquadSection
        title="Paid"
        subtotal={paidList.reduce((s, p) => s + paidOf(p.id), 0)}
        count={paidList.length}
        tone="var(--split-credit)"
        paid
        feeEach={feeAmount}
        open={openPaid}
        onToggle={() => setOpenPaid((v) => !v)}
      >
        {paidList.map((p) => (
          <FeeRow
            key={p.id}
            player={p}
            isMe={p.id === me?.id}
            status="paid"
            paid={paidOf(p.id)}
            feeAmount={feeAmount}
            fee={feeMap.get(p.id)}
            isAdmin={isAdmin}
            menuOpen={menuFor === p.id}
            onMenuToggle={() => setMenuFor((v) => (v === p.id ? null : p.id))}
            onMenuClose={() => setMenuFor(null)}
            onMarkPaid={() => setConfirmPay(p)}
            onPartial={() => openPartial(p)}
            onRevert={() => setUndoPlayer({ id: p.id, name: p.name })}
          />
        ))}
      </SquadSection>

      {/* ── TEAM POOL — the overall collection summary, deliberately BELOW
             the actionable list. Everyone still gets the who-has-paid
             picture; it just no longer costs a viewport before the task. ── */}
      <div
        className="rounded-2xl p-4 sm:p-5 min-w-0"
        style={{
          background: 'var(--card)',
          boxShadow: 'var(--card-shadow)',
        }}
      >
        <div className="flex items-baseline justify-between gap-3">
          <Text size="2xs" weight="bold" color="muted" uppercase tracking="wider">
            Team pool
          </Text>
          <Text size="xs" weight="semibold" color="muted" tabular>
            {paidCount} of {activePlayers.length} paid
          </Text>
        </div>

        {/* The collected amount is the card's primary figure — it dominates,
            the context line stays quiet beneath it. It ROLLS to the new
            total when a payment lands (RollingNumber, like the expense
            pool balance) instead of swapping numbers. */}
        <div className="mt-1.5">
          <span className="block text-[30px] font-bold leading-none tabular-nums tracking-tight text-[var(--text)]">
            <RollingNumber value={formatCurrency(totalCollected)} />
          </span>
          <Text as="p" size="xs" color="muted" tabular className="mt-0.5">
            of {formatCurrency(totalExpected)} collected
          </Text>
        </div>

        {/* Never red. The old bar painted red below 50%, which in week one of
            collection is every season — an alarm that is always on is ignored. */}
        <div
          className="mt-2.5 h-1.5 rounded-full overflow-hidden"
          style={{ background: 'color-mix(in srgb, var(--text) 8%, transparent)' }}
          role="progressbar"
          aria-valuenow={collectedPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${collectedPct}% of season fees collected`}
        >
          {/* One solid brand fill — matches the pool hero's bar language */}
          <div
            className="h-full rounded-full transition-[width] duration-700 ease-out"
            style={{ width: `${collectedPct}%`, background: 'var(--cricket)' }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-3">
          <Text size="2xs" color="dim" tabular>{collectedPct}%</Text>
          {outstanding >= 0.01 ? (
            <Text size="2xs" color="dim" tabular>{formatCurrency(outstanding)} still to come in</Text>
          ) : (
            <Text size="2xs" weight="semibold" style={{ color: 'var(--split-credit)' }}>
              Everyone has paid
            </Text>
          )}
        </div>

        {/* Per-player amount. Read-only text for a player; a button for admin. */}
        <div className="mt-2.5 pt-2.5 border-t border-[var(--border)]/60 flex items-center justify-between gap-3 flex-wrap">
          {isAdmin && editingFee ? (
            <div className="flex items-center gap-2 flex-wrap">
              <Label htmlFor="fee-amount" className="mb-0">Per player</Label>
              <Input
                id="fee-amount"
                type="number"
                step="0.01"
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                className="w-24 text-center"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveFeeAmount();
                  if (e.key === 'Escape') setEditingFee(false);
                }}
              />
              <Button variant="primary" brand="cricket" size="sm" onClick={saveFeeAmount}>Save</Button>
              <Button variant="ghost" size="sm" onClick={() => setEditingFee(false)}>Cancel</Button>
            </div>
          ) : (
            <>
              <Text size="xs" color="muted">
                <Text as="span" weight="bold" tabular style={{ color: 'var(--text)' }}>
                  {formatCurrency(feeAmount)}
                </Text>
                {' '}per player
              </Text>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => { setFeeInput(String(feeAmount)); setEditingFee(true); }}
                  aria-label="Edit the per-player fee amount"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[var(--surface)] px-3 text-[12px] font-semibold text-[var(--muted)] cursor-pointer transition-transform active:scale-[0.96] active:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60"
                >
                  <Pencil size={13} /> Edit
                </button>
              )}
            </>
          )}
        </div>

        {/* ── The chase. ADMIN ONLY — a player must never have a button that
               nags teammates. Hidden entirely when there is nothing to chase,
               rather than posting "everyone has paid, please pay". ── */}
        {isAdmin && reminderText && (
          <a
            href={whatsappShareUrl(reminderText)}
            target="_blank"
            rel="noopener"
            className="mt-2.5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl text-[13.5px] font-bold transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60"
            style={{
              background: 'var(--cricket)',
              color: 'var(--cricket-on)',
            }}
          >
            <Send size={15} /> Post a fees reminder to the group
          </a>
        )}
      </div>

      {/* ── Partial payment. ComposerModal, not vaul Drawer: it has a text input
             and vaul's repositionInputs is broken (CLAUDE.md). ── */}
      <ComposerModal
        open={payingPlayer !== null}
        onClose={() => { setPayingPlayer(null); setPayAmount(''); setConfirmPartial(false); }}
        title={payingPlayer ? `Record payment · ${payingPlayer.name}` : 'Record payment'}
        rightAction={{
          // Mirrors the in-body button: once the overwrite confirm is
          // armed, BOTH Save affordances say what the tap now does.
          label: confirmPartial ? 'Replace total' : 'Save',
          onClick: handlePartialSubmit,
          disabled: payAmount.trim() === '',
          color: 'var(--cricket)',
        }}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pay-total">Total paid so far</Label>
            <Input
              id="pay-total"
              type="number"
              step="0.01"
              inputMode="decimal"
              value={payAmount}
              onChange={(e) => { setPayAmount(e.target.value); setConfirmPartial(false); }}
              placeholder={String(feeAmount)}
              autoFocus
            />
            {/* States the running-total rule outright. This is the field where
                typing the latest instalment instead of the total used to erase
                the earlier one. */}
            <Text as="p" size="2xs" color="dim">
              {payingPlayer && paidOf(payingPlayer.id) > 0
                ? `${formatCurrency(paidOf(payingPlayer.id))} is already recorded. Enter the new TOTAL, not just the extra amount.`
                : `The full fee is ${formatCurrency(feeAmount)}. Enter less to record a part payment.`}
            </Text>
          </div>

          {/* The armed overwrite confirm — appears on the first Save tap
              when a recorded total is about to change; Save again writes. */}
          {confirmPartial && payingPlayer && (
            <div
              className="rounded-xl px-3 py-2.5"
              style={{ background: 'var(--split-owe-bg)', color: 'var(--split-owe)' }}
              role="alert"
            >
              <Text as="p" size="sm" weight="semibold">
                Replace {formatCurrency(paidOf(payingPlayer.id))} with {formatCurrency(parseFloat(payAmount) || 0)}?
              </Text>
              <Text as="p" size="xs" className="mt-0.5">
                The recorded total is overwritten, not added to. Tap Save again to confirm.
              </Text>
            </div>
          )}

          <Button
            variant="primary"
            brand="cricket"
            size="lg"
            fullWidth
            disabled={payAmount.trim() === ''}
            onClick={handlePartialSubmit}
          >
            {confirmPartial ? 'Save — replace the recorded total' : 'Save payment'}
          </Button>
        </div>
      </ComposerModal>

      {/* ── Mark-paid confirmation — identifies the exact player before the
             financial write. Mirrors the revert dialog's shape. ── */}
      <Dialog open={!!confirmPay} onOpenChange={(open) => { if (!open) setConfirmPay(null); }}>
        <DialogContent showClose={false} className="max-w-xs text-center">
          <div className="mb-3 flex justify-center">
            <span
              className="flex h-11 w-11 items-center justify-center rounded-full text-[15px] font-bold tabular-nums"
              style={{ background: 'color-mix(in srgb, var(--cricket) 11%, transparent)', color: 'var(--cricket)' }}
              aria-hidden
            >
              {confirmPay?.jersey_number ?? confirmPay?.name.charAt(0).toUpperCase()}
            </span>
          </div>
          <DialogTitle className="text-center">Mark payment as paid?</DialogTitle>
          <DialogDescription className="text-center">
            <strong>{confirmPay?.name}</strong>
            {confirmPay?.jersey_number != null && <> · #{confirmPay.jersey_number}</>}
            {' · '}{formatCurrency(feeAmount)}
          </DialogDescription>
          <DialogFooter className="mt-5">
            <Button variant="secondary" brand="cricket" size="lg" fullWidth onClick={() => setConfirmPay(null)}>
              Cancel
            </Button>
            {/* 'success', not 'light': this is the confirming tap on a
                financial write, and the local state really does change here.
                recordFee is a synchronous optimistic store action with no
                promise to await, so there is deliberately no server-verified
                tick — the haptic marks the commitment, and the toast that
                names the player is what carries the confirmation. */}
            <Button variant="primary" brand="cricket" size="lg" fullWidth
              haptic="success" onClick={confirmMarkPaid}>
              Mark as paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Batch mark-paid confirmation — one step for the whole fee-night
             selection, naming everyone it is about to write for. ── */}
      <Dialog open={confirmBatch} onOpenChange={(open) => { if (!open) setConfirmBatch(false); }}>
        <DialogContent showClose={false} className="max-w-xs text-center">
          <DialogTitle className="text-center">
            Mark {selectedPlayers.length} {selectedPlayers.length === 1 ? 'player' : 'players'} as paid?
          </DialogTitle>
          <DialogDescription className="text-center">
            {selectedPlayers.map((p) => p.name).join(', ')}
            {' · '}{formatCurrency(selectedPlayers.length * feeAmount)} total
          </DialogDescription>
          <DialogFooter className="mt-5">
            <Button variant="secondary" brand="cricket" size="lg" fullWidth onClick={() => setConfirmBatch(false)}>
              Cancel
            </Button>
            <Button variant="primary" brand="cricket" size="lg" fullWidth haptic="success" onClick={confirmBatchPaid}>
              Mark all as paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Revert confirmation ── */}
      <Dialog open={!!undoPlayer} onOpenChange={(open) => { if (!open) setUndoPlayer(null); }}>
        <DialogContent showClose={false} className="max-w-xs text-center">
          <div className="mb-3 flex justify-center">
            <span
              className="flex h-11 w-11 items-center justify-center rounded-full"
              style={{ background: 'var(--split-owe-bg)', color: 'var(--split-owe)' }}
            >
              <CircleAlert size={22} />
            </span>
          </div>
          <DialogTitle className="text-center">Revert payment?</DialogTitle>
          <DialogDescription className="text-center">
            This removes the fee record for <strong>{undoPlayer?.name}</strong>. They will show as
            unpaid, and the pool total drops by that amount.
          </DialogDescription>
          <DialogFooter className="mt-5">
            <Button variant="secondary" size="lg" fullWidth onClick={() => setUndoPlayer(null)}>
              Cancel
            </Button>
            {/* The destructive twin of Mark as paid, so 'medium'. */}
            <Button variant="danger" size="lg" fullWidth haptic="medium" onClick={confirmUndo}>
              Revert
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ── Your own fee ──────────────────────────────────────────────────────────
 * A one-line status, not a card. A player used to open this screen and get a
 * wall of nineteen other people's payment status with their own name buried
 * in it — this answers "am I paid up?" first, in 48px, so the actionable team
 * list still owns the first viewport. The payment date and who recorded it
 * live on the player's own row in the Paid list; no need to repeat them here.
 *
 * Carries no payment details on purpose. The WhatsApp group already has them,
 * and a teammate's Zelle number sitting permanently on a shared screen is a
 * different thing from that person choosing to post it once.
 */
function YourFeeStatus({ status, feeAmount, paid }: {
  status: Status;
  feeAmount: number;
  paid: number;
}) {
  const cfg = {
    paid: {
      tone: 'var(--split-credit)',
      bg: 'var(--split-credit-bg)',
      label: 'Your fee is paid',
      figure: paid,
      filled: true,
    },
    partial: {
      tone: 'var(--orange)',
      bg: 'color-mix(in srgb, var(--orange) 8%, transparent)',
      // The REMAINDER is the figure — the number the player has to act on.
      label: 'Your fee is partly paid',
      figure: feeAmount - paid,
      filled: false,
    },
    unpaid: {
      // Orange, not red: due money is workflow, not an emergency.
      tone: 'var(--orange)',
      bg: 'color-mix(in srgb, var(--orange) 8%, transparent)',
      label: 'Your fee is due',
      figure: feeAmount,
      filled: false,
    },
  }[status];

  return (
    <div
      className="flex min-h-12 items-center gap-2.5 rounded-xl px-3 py-2"
      style={{ background: cfg.bg }}
    >
      <span
        className="flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-full"
        style={cfg.filled
          ? { background: cfg.tone, color: '#fff' }
          : { border: `1.5px solid ${cfg.tone}`, color: cfg.tone }}
        aria-hidden
      >
        {cfg.filled ? <Check size={12} strokeWidth={3.5} /> : <CircleAlert size={12} />}
      </span>
      <Text size="sm" weight="semibold" className="min-w-0 flex-1">{cfg.label}</Text>
      <Text size="sm" weight="bold" tabular style={{ color: cfg.tone }}>
        {formatCurrency(cfg.figure)}
      </Text>
    </div>
  );
}

/* ── Collapsible squad section ─────────────────────────────────────────────
 * The header states the financial direction, not just a count: "8 players /
 * $480.00 collected" reads as "8 players have paid $480 into the pool", and
 * "11 players / $660.00 outstanding" as "11 players still owe $660". The old
 * "RECENTLY PAID · 8 — $480.00" left both numbers unlabelled.
 */
function SquadSection({ title, subtotal, count, tone, paid, feeEach, open, onToggle, children }: {
  title: string;
  subtotal: number;
  count: number;
  tone: string;
  /** true = money already collected (green ✓, "collected"); false = owed. */
  paid?: boolean;
  /** Per-player fee — shown as "· $X each" on the paid section, and only when
   *  the subtotal really is count × fee (a recorded overpayment would make
   *  the claim false). */
  feeEach?: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  if (count === 0) return null;

  // Both payment states are SECTIONS with the same compact elevated summary
  // card — counterparts, not identical: Paid leads with the green ✓ badge and
  // keeps its rows inside the card; Still to pay takes the brand-orange
  // accent (outstanding workflow, never red) with its list on a separate
  // surface below, since it is the page's primary content and open by default.
  const showEach = feeEach != null && Math.abs(subtotal - count * feeEach) < 0.01;

  if (paid) {
    return (
      <div
        className="rounded-2xl overflow-hidden"
        style={{ background: 'var(--card)', boxShadow: 'var(--card-shadow)' }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2.5 text-left cursor-pointer transition-colors active:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--cricket)]/60"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full"
              style={{ background: 'var(--split-credit-bg)', color: 'var(--split-credit)' }}
              aria-hidden
            >
              <Check size={14} strokeWidth={3} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <Text size="2xs" weight="bold" uppercase tracking="wider" style={{ color: tone }}>
                {title} · {count} {count === 1 ? 'player' : 'players'}
              </Text>
              <Text size="xs" color="muted" tabular>
                {count} {count === 1 ? 'fee' : 'fees'} collected{showEach ? ` · ${formatCurrency(feeEach)} each` : ''}
              </Text>
            </span>
          </span>
          <span className="flex flex-shrink-0 items-center gap-1.5">
            <Text size="sm" weight="bold" tabular style={{ color: tone }}>
              {formatCurrency(subtotal)}
            </Text>
            <ChevronDown
              size={16}
              className={cn('text-[var(--muted)] transition-transform duration-200 flex-shrink-0', open ? '' : '-rotate-90')}
              aria-hidden
            />
          </span>
        </button>
        {open && (
          <div className="border-t border-[var(--border)]/55 divide-y divide-[var(--border)]/55">
            {children}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* Summary card — same geometry as the Paid card; the orange title is
          the whole accent. The list is deliberately OUTSIDE this card. */}
      <div
        className="rounded-2xl overflow-hidden"
        style={{ background: 'var(--card)', boxShadow: 'var(--card-shadow)' }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2.5 text-left cursor-pointer transition-colors active:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--cricket)]/60"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {/* ! badge — the outstanding-workflow counterpart of Paid's ✓ */}
            <span
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full"
              style={{ background: 'color-mix(in srgb, var(--cricket) 12%, transparent)', color: 'var(--cricket)' }}
              aria-hidden
            >
              <CircleAlert size={14} strokeWidth={2.5} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <Text size="2xs" weight="bold" uppercase tracking="wider" style={{ color: tone }}>
                {title} · {count} {count === 1 ? 'player' : 'players'}
              </Text>
              <Text size="xs" color="muted" tabular>
                {count} {count === 1 ? 'fee' : 'fees'} due{showEach ? ` · ${formatCurrency(feeEach)} each` : ''}
              </Text>
            </span>
          </span>
          <span className="flex flex-shrink-0 items-center gap-1.5">
            <Text size="sm" weight="bold" tabular>
              {formatCurrency(subtotal)}
            </Text>
            <ChevronDown
              size={16}
              className={cn('text-[var(--muted)] transition-transform duration-200 flex-shrink-0', open ? '' : '-rotate-90')}
              aria-hidden
            />
          </span>
        </button>
      </div>
      {/* ONE ledger surface per section — rows are separated by hairlines,
          not wrapped in per-player cards. */}
      {open && (
        <div
          className="mt-1.5 rounded-2xl overflow-hidden divide-y divide-[var(--border)]/55"
          style={{ background: 'var(--card)', boxShadow: 'var(--card-shadow)' }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/* ── One player's row ──────────────────────────────────────────────────────
 * Status is encoded ONCE, as the tick. The old row carried it four times over:
 * a left border, an avatar ring, a corner dot and a coloured amount.
 *
 * And one action, not two. "Mark Paid" and "Partial" used to sit side by side as
 * gradient uppercase pills on every unpaid row — eleven times over. Partial is
 * the rare case, so it lives in the menu with Revert.
 */
// Exported for tests/unit/fee-row-identity.test.tsx — pure props, so the
// two-Venkats ambiguity regression can be pinned without mocking stores.
export function FeeRow({
  player, isMe, status, paid, feeAmount, fee, isAdmin,
  menuOpen, onMenuToggle, onMenuClose,
  onMarkPaid, onPartial, onRevert,
  selectChecked, onToggleSelect,
}: {
  player: CricketPlayer;
  isMe: boolean;
  status: Status;
  paid: number;
  feeAmount: number;
  fee: CricketSeasonFee | undefined;
  isAdmin: boolean;
  menuOpen: boolean;
  onMenuToggle: () => void;
  onMenuClose: () => void;
  onMarkPaid: () => void;
  onPartial: () => void;
  onRevert: () => void;
  /** Fee-night batch selection — only passed on the dues list for admins.
   *  Undefined = no checkbox (the row's default everywhere else). */
  selectChecked?: boolean;
  onToggleSelect?: () => void;
}) {
  const when = fee?.paid_date
    ? new Date(fee.paid_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : null;

  // Only the VIEWER's own outstanding fee is coloured — it is the one they can
  // act on. Everyone else's is neutral, so the list is not a wall of red.
  const amountTone = status === 'paid'
    ? 'var(--split-credit)'
    : status === 'partial'
      ? 'var(--orange)'
      : isMe ? 'var(--split-owe)' : 'var(--muted)';

  const revertItem: CardMenuItem = {
    label: 'Revert payment',
    icon: <Undo2 size={14} />,
    color: 'var(--red)',
    onClick: onRevert,
    // Separated from the edit action above it — this one destroys a record and
    // drops the pool total, so it should not sit flush against a benign item.
    dividerBefore: true,
  };

  const menuItems: CardMenuItem[] = status === 'paid'
    ? [
      { label: 'Edit amount', icon: <Pencil size={14} />, color: 'var(--text)', onClick: onPartial },
      revertItem,
    ]
    : [
      { label: 'Record part payment', icon: <Pencil size={14} />, color: 'var(--text)', onClick: onPartial },
      // Nothing to revert until something has been paid.
      ...(paid > 0 ? [revertItem] : []),
    ];

  return (
    // Continuous ledger row — no per-player card. The viewer's own row gets a
    // whisper of brand tint; the section surface provides the grouping.
    // animate-view-in makes a player marked paid visibly ARRIVE in the paid
    // section (the row remounts there) instead of the list silently changing.
    <div
      className="animate-view-in flex items-center gap-2.5 px-3 py-2.5 min-w-0"
      style={{
        background: isMe ? 'color-mix(in srgb, var(--cricket) 6%, transparent)' : 'transparent',
      }}
    >
      {onToggleSelect && (
        <button
          type="button"
          role="checkbox"
          aria-checked={!!selectChecked}
          aria-label={`Select ${player.name} for batch mark-paid`}
          onClick={onToggleSelect}
          className="flex h-11 w-8 flex-shrink-0 cursor-pointer items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60 rounded-lg"
        >
          <span
            aria-hidden
            className="flex h-[22px] w-[22px] items-center justify-center rounded-md"
            style={selectChecked
              ? { background: 'var(--cricket)', color: 'var(--cricket-on)' }
              : { border: '1.5px solid var(--dim)', color: 'transparent' }}
          >
            <Check size={13} strokeWidth={3.5} />
          </span>
        </button>
      )}
      <span
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-[12px] font-bold tabular-nums"
        style={{
          background: 'color-mix(in srgb, var(--cricket) 11%, transparent)',
          color: 'var(--cricket)',
        }}
        aria-hidden
      >
        {player.jersey_number ?? player.name.charAt(0).toUpperCase()}
      </span>

      {/* FULL name, wrapping to two lines before it ever truncates — this
          list is where money gets marked against a person, and the roster has
          two Venkats. The amount lives in a stable right-hand column now that
          every meta line no longer repeats the same season fee. */}
      <div className="min-w-0 flex-1">
        <Text size="sm" weight="semibold" className="block leading-snug break-words line-clamp-2">
          {player.name}{isMe && <Text as="span" color="muted" weight="normal"> · you</Text>}
        </Text>
        {/* The meta line states the DIRECTION: money flows player → team pool,
            so unpaid reads "Owes team" and settled reads "Fee paid". Green is
            reserved for COMPLETED money. Never "Paid by <name>" — that reads
            as the player paying a person; the recorder is "logged by". */}
        <p className="text-[12px] leading-snug text-[var(--muted)]">
          {player.jersey_number != null && (
            <span className="tabular-nums">#{player.jersey_number} · </span>
          )}
          {status === 'paid' ? (
            <>
              <span className="font-semibold whitespace-nowrap" style={{ color: 'var(--split-credit)' }}>
                <Check size={11} strokeWidth={3.5} className="inline-block -mt-px mr-0.5" aria-hidden />
                Fee paid
              </span>
              {when ? ` · ${when}` : ''}
              {fee?.marked_by ? ` · logged by ${fee.marked_by}` : ''}
            </>
          ) : status === 'partial' ? (
            <>
              <span>Owes team</span> · {formatCurrency(paid)} paid
            </>
          ) : (
            <span>Owes team</span>
          )}
        </p>
      </div>

      {/* Stable right column: the amount is always top-right (independently
          scannable down the list), the action sits beneath it. For unpaid and
          partial rows the figure is what is STILL OWED. */}
      <div className="flex flex-shrink-0 flex-col items-end gap-1">
        <Text size="sm" weight="semibold" tabular style={{ color: amountTone }}>
          {formatCurrency(status === 'paid' ? paid : feeAmount - paid)}
        </Text>
        {isAdmin && status !== 'paid' && (
          <button
            type="button"
            onClick={onMarkPaid}
            aria-label={`Mark ${player.name}${player.jersey_number != null ? `, jersey number ${player.jersey_number},` : ''} as paid`}
            // Solid brand orange: the row-level ACTION color. Green is the
            // completed state and grey read as disabled — orange = "do this",
            // green = "done", grey = secondary.
            className="rounded-full px-3.5 min-h-10 flex items-center text-[11.5px] font-bold whitespace-nowrap cursor-pointer transition-transform active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60"
            style={{
              background: 'var(--cricket)',
              color: 'var(--cricket-on)',
            }}
          >
            Mark paid
          </button>
        )}
      </div>

      {isAdmin && (
        <>
          <button
            type="button"
            onClick={onMenuToggle}
            aria-label={`More actions for ${player.name}`}
            className="flex h-11 w-10 -my-1.5 flex-shrink-0 items-center justify-center rounded-lg text-[var(--dim)] cursor-pointer transition-transform active:scale-[0.94] active:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60"
          >
            <span className="text-[16px] leading-none tracking-[1.5px]">···</span>
          </button>
          <ActionSheet
            open={menuOpen}
            onOpenChange={(o) => { if (!o) onMenuClose(); }}
            title={`Actions for ${player.name}`}
            heading={player.name}
            detail={[
              player.jersey_number != null ? `#${player.jersey_number}` : null,
              status === 'paid'
                ? `Paid ${formatCurrency(paid)}`
                : status === 'partial'
                  ? `Owes ${formatCurrency(feeAmount - paid)}, ${formatCurrency(paid)} paid`
                  : `Owes ${formatCurrency(feeAmount)}`,
            ].filter(Boolean).join(' · ')}
            items={menuItems}
          />
        </>
      )}
    </div>
  );
}
