import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

/* ── Mocks ── */

const mockAuthState: Record<string, unknown> = {};
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: () => mockAuthState,
}));

import TeamSwitcher from '@/components/TeamSwitcher';

const OTHER_TEAM = {
  team_id: 't2', team_name: 'Lodi Lions', team_slug: 'lodi-lions', role: 'player',
  approved: true, logo_url: null, primary_color: null,
};

describe('TeamSwitcher header', () => {
  beforeEach(() => {
    Object.assign(mockAuthState, { user: null, userTeams: [], currentTeamId: null, setCurrentTeam: vi.fn() });
  });

  it('shows Sunrisers Manteca and its crest when nobody is signed in', () => {
    // Signed out: no teams have loaded (login, sign-up and reset screens)
    render(<TeamSwitcher />);

    // The home team name and logo show instead of the word "Team"
    expect(screen.getByText('Sunrisers Manteca')).toBeTruthy();
    expect(screen.getByAltText('Sunrisers Manteca').getAttribute('src')).toBe('/cricket-logo.png');
    expect(screen.queryByText('Team')).toBeNull();
  });

  it('shows the signed-in person’s own team', () => {
    // Signed in on another team
    Object.assign(mockAuthState, { user: { id: 'u1' }, userTeams: [OTHER_TEAM], currentTeamId: 't2' });

    render(<TeamSwitcher />);

    // Their team wins over the home team
    expect(screen.getByText('Lodi Lions')).toBeTruthy();
    expect(screen.queryByText('Sunrisers Manteca')).toBeNull();
  });

  it('makes the title a Home link for a signed-in single-team viewer', () => {
    Object.assign(mockAuthState, { user: { id: 'u1' }, userTeams: [OTHER_TEAM], currentTeamId: 't2' });

    render(<TeamSwitcher />);

    // The wordmark navigates to the Home snapshot via the dashboard's
    // ?view= mechanism — the title is the app's home button.
    const link = screen.getByRole('link', { name: /go to Home/i });
    expect(link.getAttribute('href')).toBe('/cricket?view=home');
    expect(link.textContent).toContain('Lodi Lions');
  });

  it('keeps the title a plain label when signed out', () => {
    render(<TeamSwitcher />);

    // No home to go to before sign-in, so no link wraps the wordmark.
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('does not flash Sunrisers Manteca while a signed-in person’s teams load', () => {
    // Signed in, but teams not loaded yet
    Object.assign(mockAuthState, { user: { id: 'u1' }, userTeams: [] });

    render(<TeamSwitcher />);

    // No home-team name, so another team's players never see the wrong team
    expect(screen.queryByText('Sunrisers Manteca')).toBeNull();
  });
});
