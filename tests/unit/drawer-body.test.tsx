import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DrawerBody } from '@/components/ui/drawer';
import PlayerDetailSheet from '@/app/(tools)/cricket/league-stats/components/PlayerDetailSheet';

/**
 * The DrawerBody growth trap (see the note above DrawerBody in
 * components/ui/drawer.tsx and CLAUDE.md): DrawerContent is anchored
 * `fixed bottom-0`, so a body capped with `maxHeight` grows UPWARD when
 * content appears while the sheet is open — the top edge jumps and the
 * reader's place teleports. A sheet whose content changes height in
 * place must opt into `fixedHeight`, pinning `height: 70dvh` so the
 * change becomes ordinary internal scrolling.
 *
 * The player sheet is that sheet: its season-history skeleton is swapped
 * for a table (or for nothing, for a single-season player) when the
 * background innings tier lands. These tests pin the opt-in's shape —
 * default consumers keep the maxHeight cap byte-for-byte, and the
 * player sheet passes the prop.
 */

describe('DrawerBody — fixedHeight opt-in', () => {
  it('defaults to the maxHeight cap, with no fixed height', () => {
    const { container } = render(<DrawerBody>content</DrawerBody>);
    const body = container.firstElementChild as HTMLElement;
    expect(body.style.maxHeight).toBe('70dvh');
    expect(body.style.height).toBe('');
  });

  it('pins height: 70dvh when fixedHeight is set', () => {
    const { container } = render(<DrawerBody fixedHeight>content</DrawerBody>);
    const body = container.firstElementChild as HTMLElement;
    expect(body.style.height).toBe('70dvh');
    expect(body.style.maxHeight).toBe('');
  });
});

describe('PlayerDetailSheet — DrawerBody opt-in', () => {
  function renderSheet(historyLoading = false) {
    return render(
      <PlayerDetailSheet
        open
        onClose={vi.fn()}
        context="batting"
        player={{
          player_id: 'p1',
          name: 'Player One',
          summary: { runs: 50, batting_innings: 1, bowling_innings: 0, matches: 1 },
        }}
        battingInnings={[]}
        bowlingInnings={[]}
        matchLookup={new Map()}
        scopeLabel="Spring 2026"
        historyLoading={historyLoading}
      />,
    );
  }

  it('renders its body at a fixed 70dvh height', () => {
    renderSheet();
    // Vaul renders the sheet in a portal on document.body. Exactly one
    // element — the DrawerBody — carries the fixed height; DrawerContent
    // itself is only capped (maxHeight: 100dvh).
    const fixed = [...document.querySelectorAll<HTMLElement>('div')]
      .filter((d) => d.style.height === '70dvh');
    expect(fixed).toHaveLength(1);
    expect(fixed[0]!.className).toContain('overflow-y-auto');
  });

  it('sizes the history skeleton like a two-season table (4 rows)', () => {
    renderSheet(true);
    const skeleton = screen.getByTestId('season-history-loading');
    // Header + two season rows + career row — the shape SeasonHistoryTable
    // takes for the typical two-season player, so the swap moves the
    // scroll position as little as possible.
    expect(skeleton.children).toHaveLength(4);
  });
});
