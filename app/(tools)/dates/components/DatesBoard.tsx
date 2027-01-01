'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CalendarDays, Check, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';
import { toast } from 'sonner';
import {
  ActionSheet,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EmptyState,
  Skeleton,
  Text,
  type CardMenuItem,
} from '@/components/ui';
import { getSupabaseClient, isCloudMode } from '@/lib/supabase/client';
import { useAuthStore } from '@/stores/auth-store';
import { haptic } from '@/lib/haptics';
import { whatsappShareUrl } from '@/lib/duty-share';
import DateForm, { type DateFormValues } from './DateForm';
import {
  CATEGORY_META,
  RECURRENCE_LABELS,
  buildWhatsAppShareText,
  countdownLabel,
  formatOccurrence,
  groupEvents,
  todayParts,
  type DescribedEvent,
  type ImportantDate,
} from '../lib/dates';

type LoadState = 'loading' | 'ready' | 'error';

function CountdownChip({ event }: { event: DescribedEvent }) {
  const done = event.status === 'done';
  const urgent = event.status === 'upcoming' && event.daysUntil <= 7;
  return (
    <span
      className="flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums"
      style={{
        background: done ? 'rgba(22,163,74,0.12)' : urgent ? 'rgba(217,119,6,0.14)' : 'var(--fill)',
        color: done ? '#16A34A' : urgent ? '#D97706' : 'var(--muted)',
      }}
    >
      {done && <Check size={12} />}
      {countdownLabel(event)}
    </span>
  );
}

function DateRow({
  event,
  muted,
  onOpen,
  onMenu,
}: {
  event: DescribedEvent;
  muted?: boolean;
  onOpen: () => void;
  onMenu: () => void;
}) {
  const meta = CATEGORY_META[event.row.category];
  return (
    <div className="flex w-full items-center" style={muted ? { opacity: 0.62 } : undefined}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 min-h-11 text-left cursor-pointer active:bg-[var(--fill)]"
      >
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: meta.color }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-[var(--text)]">{event.row.title}</span>
          <span className="block text-[12.5px] text-[var(--muted)]">
            {formatOccurrence(event.occurrence)} · {RECURRENCE_LABELS[event.row.recurrence]}
          </span>
        </span>
        <CountdownChip event={event} />
      </button>
      {/* The row's "···" menu — a sibling of the row button, never nested
          inside it, with its own 44px target. Opening it gets no haptic;
          the ActionSheet buzzes 'selection' when an item is picked. */}
      <button
        type="button"
        aria-label={`Actions for ${event.row.title}`}
        onClick={(e) => {
          e.stopPropagation();
          onMenu();
        }}
        className="mr-1 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-[var(--muted)] cursor-pointer active:bg-[var(--fill)]"
      >
        <Ellipsis size={18} />
      </button>
    </div>
  );
}

export default function DatesBoard() {
  const user = useAuthStore((s) => s.user);
  const [rows, setRows] = useState<ImportantDate[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ImportantDate | null>(null);
  const [focusDateField, setFocusDateField] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ImportantDate | null>(null);
  const [menuEvent, setMenuEvent] = useState<DescribedEvent | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // "Today" is fixed for the life of this mount — occurrences and
  // countdowns are day-granular, so nothing here needs a ticking clock.
  const today = useMemo(() => todayParts(), []);
  const grouped = useMemo(() => groupEvents(rows, today), [rows, today]);

  const load = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !user) {
      setLoadState('error');
      return;
    }
    const { data, error } = await supabase
      .from('important_dates')
      .select('*')
      .order('event_date', { ascending: true });
    if (error) {
      // Most likely cause before migration 014 is applied: the table does
      // not exist yet. Fail soft with a plain message, never a crash.
      console.warn('[dates] load failed:', error.message);
      setLoadState('error');
      return;
    }
    setRows((data ?? []) as ImportantDate[]);
    setLoadState('ready');
  }, [user]);

  useEffect(() => {
    // State changes land in the fetch's async continuation, not in the
    // effect body itself.
    void (async () => {
      await load();
    })();
  }, [load]);

  const handleSave = useCallback(
    async (values: DateFormValues, existing: ImportantDate | null): Promise<boolean> => {
      const supabase = getSupabaseClient();
      if (!supabase || !user) return false;
      if (existing) {
        const { error } = await supabase
          .from('important_dates')
          .update(values)
          .eq('id', existing.id);
        if (error) {
          toast.error('Could not save. Please try again.');
          return false;
        }
        setRows((prev) => prev.map((r) => (r.id === existing.id ? { ...r, ...values } : r)));
      } else {
        const { data, error } = await supabase
          .from('important_dates')
          .insert({ ...values, user_id: user.id })
          .select()
          .single();
        if (error || !data) {
          toast.error('Could not add. Please try again.');
          return false;
        }
        setRows((prev) => [...prev, data as ImportantDate]);
      }
      return true;
    },
    [user],
  );

  const setDone = useCallback(
    async (row: ImportantDate, doneOn: string | null): Promise<boolean> => {
      const supabase = getSupabaseClient();
      if (!supabase) return false;
      const { error } = await supabase
        .from('important_dates')
        .update({ last_done_on: doneOn })
        .eq('id', row.id);
      if (error) {
        toast.error('Could not update status. Please try again.');
        return false;
      }
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, last_done_on: doneOn } : r)));
      return true;
    },
    [],
  );

  const handleMarkDone = useCallback(
    (row: ImportantDate, occurrenceKey: string) => setDone(row, occurrenceKey),
    [setDone],
  );
  const handleUndoDone = useCallback((row: ImportantDate) => setDone(row, null), [setDone]);

  const handleDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    haptic('medium');
    const { error } = await supabase.from('important_dates').delete().eq('id', target.id);
    setDeleteTarget(null);
    if (error) {
      toast.error('Could not delete. Please try again.');
      return;
    }
    setRows((prev) => prev.filter((r) => r.id !== target.id));
  }, [deleteTarget]);

  const openAdd = () => {
    setEditing(null);
    setFocusDateField(false);
    setFormOpen(true);
  };
  const openEdit = (row: ImportantDate, focusDate = false) => {
    setEditing(row);
    setFocusDateField(focusDate);
    setFormOpen(true);
  };

  const openMenu = (event: DescribedEvent) => {
    setMenuEvent(event);
    setMenuOpen(true);
  };

  // The row "···" sheet — the Home duty menu's ActionSheet pattern and
  // item shape, not a new menu component. "Change date" is the edit
  // sheet landed on its date field; for a recurring event that moves
  // the anchor, and every future occurrence moves with it.
  const menuItems: CardMenuItem[] = menuEvent
    ? [
        {
          label: 'Edit',
          icon: <Pencil size={15} />,
          color: 'var(--text)',
          onClick: () => openEdit(menuEvent.row),
        },
        {
          label: 'Change date',
          icon: <CalendarClock size={15} />,
          color: 'var(--text)',
          onClick: () => openEdit(menuEvent.row, true),
        },
        {
          label: 'Share via WhatsApp',
          icon: <FaWhatsapp size={15} />,
          color: '#25D366',
          onClick: () => {
            window.open(
              whatsappShareUrl(buildWhatsAppShareText(menuEvent)),
              '_blank',
              'noopener,noreferrer',
            );
          },
        },
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-5 pb-10">
      {/* Editorial header — the type is the design, same as Umpiring. */}
      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="h1" size="2xl" weight="bold" tracking="tight">Dates</Text>
          <Text as="p" size="xs" color="muted" className="mt-0.5">
            Renewals, birthdays & deadlines — what&apos;s coming up
          </Text>
        </div>
        <Button onClick={openAdd} variant="primary" brand="toolkit" size="md" className="min-h-11 flex-shrink-0">
          <Plus size={16} className="mr-1" /> Add
        </Button>
      </div>

      {loadState === 'loading' && (
        <div className="space-y-2" aria-label="Loading dates">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      )}

      {loadState === 'error' && (
        <EmptyState
          icon={<CalendarDays size={36} style={{ color: 'var(--muted)' }} />}
          title="Dates aren't set up yet"
          description={
            isCloudMode()
              ? 'The table behind this section could not be loaded. It may still be on its way — try again in a little while.'
              : 'Dates live in the cloud — sign in with cloud mode on to see them.'
          }
          action={{ label: 'Try again', onClick: () => { setLoadState('loading'); load(); } }}
        />
      )}

      {loadState === 'ready' && rows.length === 0 && (
        <EmptyState
          icon={<CalendarDays size={36} style={{ color: 'var(--muted)' }} />}
          title="No dates yet"
          description="Add the first one — a renewal, a birthday, a deadline — and it will count down here."
          action={{ label: 'Add a date', onClick: openAdd }}
        />
      )}

      {loadState === 'ready' && rows.length > 0 && (
        <div className="space-y-5">
          {grouped.upcoming.map((group) => (
            <section key={group.key}>
              <Text as="h2" size="2xs" weight="bold" color="muted" className="uppercase tracking-wider px-1 mb-1.5">
                {group.heading}
              </Text>
              <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
                {group.items.map((event) => (
                  <DateRow
                    key={event.row.id}
                    event={event}
                    onOpen={() => openEdit(event.row)}
                    onMenu={() => openMenu(event)}
                  />
                ))}
              </div>
            </section>
          ))}

          {grouped.past.length > 0 && (
            <section>
              <Text as="h2" size="2xs" weight="bold" color="muted" className="uppercase tracking-wider px-1 mb-1.5">
                Passed &amp; done
              </Text>
              <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
                {grouped.past.map((event) => (
                  <DateRow
                    key={event.row.id}
                    event={event}
                    muted
                    onOpen={() => openEdit(event.row)}
                    onMenu={() => openMenu(event)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <ActionSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title="Date actions"
        heading={menuEvent?.row.title}
        detail={
          menuEvent
            ? `${formatOccurrence(menuEvent.occurrence)} · ${RECURRENCE_LABELS[menuEvent.row.recurrence]}`
            : undefined
        }
        items={menuItems}
      />

      {formOpen && (
        <DateForm
          key={editing?.id ?? 'new'}
          open={formOpen}
          initial={editing}
          focusDate={focusDateField}
          today={today}
          onClose={() => setFormOpen(false)}
          onSave={handleSave}
          onMarkDone={handleMarkDone}
          onUndoDone={handleUndoDone}
          onDelete={(row) => {
            setFormOpen(false);
            setDeleteTarget(row);
          }}
        />
      )}

      {deleteTarget && (
        <Dialog open onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
          <DialogContent className="max-w-xs" showClose={false}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(248,113,113,0.1)' }}>
                <Trash2 size={20} style={{ color: 'var(--red)' }} />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-[15px]">Delete Date</DialogTitle>
                <DialogDescription className="text-[13px] mt-0.5">
                  Remove <b>{deleteTarget.title}</b>? This cannot be undone.
                </DialogDescription>
              </div>
            </div>
            <div className="flex gap-2">
              <Button onClick={() => setDeleteTarget(null)} variant="secondary" brand="toolkit" size="lg" className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleDelete} variant="danger" size="lg" className="flex-1">
                Delete
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
