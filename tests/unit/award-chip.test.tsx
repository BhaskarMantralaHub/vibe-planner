import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import AwardChip from '@/app/(tools)/cricket/league-stats/components/AwardChip';
import LeaderboardList from '@/app/(tools)/cricket/league-stats/components/LeaderboardList';
import LeaderboardTable, { type TableColumn } from '@/app/(tools)/cricket/league-stats/components/LeaderboardTable';

const awards = new Map<string, number>([['bhaskar', 5]]);

describe('AwardChip', () => {
  it('renders nothing at zero', () => {
    const { container } = render(<AwardChip count={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows one amber trophy and the count', () => {
    render(<AwardChip count={5} />);
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByTitle('5 player of the match')).toBeTruthy();
  });
});

describe('Player of the Match on the boards', () => {
  it('puts the chip on the name and leaves a player with none blank', () => {
    render(
      <LeaderboardList
        unit={['run', 'runs']}
        awardsByPlayer={awards}
        onPlayerTap={() => {}}
        entries={[
          {
            id: 'bhaskar',
            name: 'Bhaskar Baachi With A Very Long Name',
            value: 306,
            display: '306',
            detail: '14 inns',
          },
          {
            id: 'venkat',
            name: 'Venkat Subbu',
            value: 40,
            display: '40',
            detail: '8 inns',
          },
        ]}
      />,
    );

    const row = screen.getByRole('button', { name: /Bhaskar Baachi/ });
    expect(row.textContent).toContain('5');
    expect(row.textContent).toContain('306');
    expect(row.getAttribute('aria-label')).toContain('5 player of the match');
    // The name truncates; the count stays in the row.
    expect(row.querySelector('.truncate')?.textContent).toContain('Bhaskar Baachi');
    expect(screen.getByRole('button', { name: /Venkat Subbu/ }).getAttribute('aria-label')).not.toContain('player of the match');
  });

  it('shows the same chip beside the name in the table', () => {
    type Row = { id: string; name: string; runs: number };
    const columns: TableColumn<Row>[] = [
      { key: 'runs', label: 'Runs', sortValue: (r) => r.runs, render: (r) => r.runs, primary: true },
    ];
    render(
      <LeaderboardTable
        rows={[
          { id: 'bhaskar', name: 'Bhaskar Baachi', runs: 306 },
          { id: 'venkat', name: 'Venkat Subbu', runs: 40 },
        ]}
        columns={columns}
        defaultSortKey="runs"
        awardsByPlayer={awards}
        getPlayer={(r) => ({ id: r.id, name: r.name })}
        onPlayerTap={() => {}}
      />,
    );

    const row = screen.getByRole('button', { name: /Bhaskar Baachi/ });
    expect(row.textContent).toContain('5');
    expect(row.getAttribute('aria-label')).toContain('5 player of the match');
    expect(screen.getByRole('button', { name: /Venkat Subbu/ }).textContent).not.toContain('player of the match');
  });
});
