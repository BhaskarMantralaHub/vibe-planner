import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MatchForm from '@/app/(tools)/cricket/components/MatchForm';
import type { Match } from '@/app/(tools)/cricket/components/MatchSchedule';

/**
 * Regression: the edit form never loaded the saved match_type, so editing a
 * Semi Final and pressing Update silently saved it back as a League match.
 * The saved type must round-trip: open the form on a semi_final match,
 * submit without touching the type picker, and the submitted data must
 * still say semi_final.
 */

const semiFinal: Match = {
  id: 'm-1',
  opponent: 'Hawks',
  match_date: '2026-06-13',
  match_time: '10:00',
  venue: 'Cloverleaf Park',
  match_type: 'semi_final',
  overs: 20,
  status: 'upcoming',
};

describe('MatchForm match_type round-trip', () => {
  it('submits semi_final when editing a semi_final match untouched', () => {
    const onSubmit = vi.fn();
    render(
      <MatchForm open onClose={vi.fn()} onSubmit={onSubmit} initialData={semiFinal} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Update Match' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ match_type: 'semi_final' });
  });

  it('marks the Semi Final option active when editing', () => {
    render(
      <MatchForm open onClose={vi.fn()} onSubmit={vi.fn()} initialData={semiFinal} />,
    );

    // The active option is the one tinted with its type colour; the inactive
    // ones use the neutral border colour.
    const semiButton = screen.getByRole('button', { name: 'Semi Final' });
    const leagueButton = screen.getByRole('button', { name: 'League' });
    expect(semiButton.style.borderColor).not.toBe('var(--border)');
    expect(leagueButton.style.borderColor).toBe('var(--border)');
  });

  it('defaults a new match to league', () => {
    const onSubmit = vi.fn();
    render(<MatchForm open onClose={vi.fn()} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Chennai Warriors'), {
      target: { value: 'Hawks' },
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. Cloverleaf Park'), {
      target: { value: 'Cloverleaf Park' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule Match' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ match_type: 'league' });
  });
});
