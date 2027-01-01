'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import { Button, ComposerModal, Input, SegmentedControl, Text } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  RECURRENCE_LABELS,
  dateKey,
  describeEvent,
  formatOccurrence,
  parseDate,
  type DateCategory,
  type DateParts,
  type ImportantDate,
  type Recurrence,
} from '../lib/dates';

export interface DateFormValues {
  title: string;
  category: DateCategory;
  event_date: string;
  recurrence: Recurrence;
  notes: string | null;
}

interface DateFormProps {
  open: boolean;
  /** The row being edited, or null when adding a new date. */
  initial: ImportantDate | null;
  /**
   * Land with the date field focused — set by the row menu's
   * "Change date", the one flow that exists to change the date.
   */
  focusDate?: boolean;
  today: DateParts;
  onClose: () => void;
  onSave: (values: DateFormValues, existing: ImportantDate | null) => Promise<boolean>;
  onMarkDone: (row: ImportantDate, occurrenceKey: string) => Promise<boolean>;
  onUndoDone: (row: ImportantDate) => Promise<boolean>;
  onDelete: (row: ImportantDate) => void;
}

const CATEGORY_OPTIONS = CATEGORY_ORDER.map((key) => ({ key, label: CATEGORY_META[key].label }));
const RECURRENCE_OPTIONS = (Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((key) => ({
  key,
  label: RECURRENCE_LABELS[key],
}));

export default function DateForm({
  open,
  initial,
  focusDate = false,
  today,
  onClose,
  onSave,
  onMarkDone,
  onUndoDone,
  onDelete,
}: DateFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [date, setDate] = useState(initial?.event_date ?? dateKey(today));
  const [category, setCategory] = useState<DateCategory>(initial?.category ?? 'family');
  const [recurrence, setRecurrence] = useState<Recurrence>(initial?.recurrence ?? 'once');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [doneOn, setDoneOn] = useState<string | null>(initial?.last_done_on ?? null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const dateInputRef = useRef<HTMLInputElement>(null);

  // "Change date" arrives with the date field focused and scrolled into
  // view. The delay lets the sheet finish opening — focusing mid-slide
  // gets swallowed, and the scroll would fight the animation.
  useEffect(() => {
    if (!open || !focusDate) return;
    const t = setTimeout(() => {
      const el = dateInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 400);
    return () => clearTimeout(t);
  }, [open, focusDate]);

  // The status section always describes the SAVED row (with the local
  // done stamp applied), never half-typed form values.
  const savedRow: ImportantDate | null = initial ? { ...initial, last_done_on: doneOn } : null;
  const described = savedRow ? describeEvent(savedRow, today) : null;

  const handleSave = async () => {
    if (!title.trim()) {
      setFormError('Give the date a title first.');
      return;
    }
    if (!date) {
      setFormError('Pick a date.');
      return;
    }
    setFormError('');
    setBusy(true);
    haptic('light');
    const ok = await onSave(
      { title: title.trim(), category, event_date: date, recurrence, notes: notes.trim() || null },
      initial,
    );
    setBusy(false);
    if (ok) onClose();
  };

  const handleMarkDone = async () => {
    if (!savedRow || !described) return;
    setStatusBusy(true);
    haptic('success');
    const ok = await onMarkDone(savedRow, described.occurrenceKey);
    setStatusBusy(false);
    if (ok) setDoneOn(described.occurrenceKey);
  };

  const handleUndoDone = async () => {
    if (!savedRow) return;
    setStatusBusy(true);
    haptic('light');
    const ok = await onUndoDone(savedRow);
    setStatusBusy(false);
    if (ok) setDoneOn(null);
  };

  return (
    <ComposerModal
      open={open}
      onClose={onClose}
      title={initial ? 'Edit Date' : 'Add Date'}
      footer={
        <div>
          {formError && (
            <Text as="p" size="sm" weight="medium" role="alert" className="mb-2 text-center" style={{ color: 'var(--danger-text)' }}>
              {formError}
            </Text>
          )}
          <Button onClick={handleSave} variant="primary" brand="toolkit" size="lg" fullWidth disabled={busy}>
            {busy ? 'Saving…' : initial ? 'Save Changes' : 'Add Date'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Text inputs first — the keyboard covers the bottom half */}
        <Input
          label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Passport renewal, Amma's birthday"
          brand="toolkit"
        />

        <Input
          ref={dateInputRef}
          label="Date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          brand="toolkit"
          className="min-w-0 max-w-full appearance-none"
        />

        <div>
          <Text as="p" size="2xs" weight="bold" color="muted" className="uppercase tracking-wider mb-1.5">
            Category
          </Text>
          <SegmentedControl
            options={CATEGORY_OPTIONS}
            active={category}
            onChange={(key) => setCategory(key as DateCategory)}
            ariaLabel="Category"
            compactLabels
          />
        </div>

        <div>
          <Text as="p" size="2xs" weight="bold" color="muted" className="uppercase tracking-wider mb-1.5">
            Repeats
          </Text>
          <SegmentedControl
            options={RECURRENCE_OPTIONS}
            active={recurrence}
            onChange={(key) => setRecurrence(key as Recurrence)}
            ariaLabel="Repeats"
            compactLabels
          />
          {recurrence === 'yearly' && (
            <Text as="p" size="xs" color="muted" className="mt-1.5">
              For a birthday, use the birth date — it rolls to the next anniversary on its own.
            </Text>
          )}
        </div>

        <div>
          <label
            htmlFor="date-notes"
            className="text-[12px] font-bold text-[var(--muted)] uppercase tracking-wider mb-1.5 block"
          >
            Notes <span className="font-normal normal-case">(optional)</span>
          </label>
          <textarea
            id="date-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything worth remembering about this date"
            rows={3}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 text-[15px] text-[var(--text)] resize-none outline-none focus:border-[var(--toolkit)]"
          />
        </div>

        {savedRow && described && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3">
            <Text as="p" size="2xs" weight="bold" color="muted" className="uppercase tracking-wider">
              Status
            </Text>
            {described.status === 'done' ? (
              <>
                <Text as="p" size="sm" weight="medium" className="mt-1">
                  Done{doneOn ? ` — marked ${formatOccurrence(parseDate(doneOn))}` : ''}
                </Text>
                <Button
                  onClick={handleUndoDone}
                  variant="secondary"
                  brand="toolkit"
                  size="md"
                  className="mt-2.5 min-h-11"
                  disabled={statusBusy}
                >
                  <RotateCcw size={15} className="mr-1.5" /> Undo done
                </Button>
              </>
            ) : (
              <>
                <Text as="p" size="sm" weight="medium" className="mt-1">
                  {savedRow.recurrence === 'once' ? 'Date: ' : 'Next: '}{formatOccurrence(described.occurrence)}
                  {described.status === 'passed' ? ' (passed)' : ''}
                </Text>
                {savedRow.recurrence !== 'once' && doneOn && (
                  <Text as="p" size="xs" color="muted" className="mt-0.5">
                    Last done {formatOccurrence(parseDate(doneOn))}
                  </Text>
                )}
                {/* Mark done applies to the occurrence on display — for a
                    one-off that is the date itself, even once it has passed. */}
                <Button
                  onClick={handleMarkDone}
                  variant="secondary"
                  brand="toolkit"
                  size="md"
                  className="mt-2.5 min-h-11"
                  disabled={statusBusy}
                >
                  <Check size={15} className="mr-1.5" /> Mark done
                </Button>
              </>
            )}
          </div>
        )}

        {initial && (
          <button
            type="button"
            onClick={() => onDelete(initial)}
            className="flex w-full items-center justify-center gap-1.5 min-h-11 rounded-xl text-[14px] font-medium cursor-pointer"
            style={{ color: 'var(--danger-text)' }}
          >
            <Trash2 size={15} /> Delete this date
          </button>
        )}
      </div>
    </ComposerModal>
  );
}
