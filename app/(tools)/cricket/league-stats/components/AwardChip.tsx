import type { JSX } from 'react';
import { Trophy } from 'lucide-react';
import { Text } from '@/components/ui';

/**
 * One Player of the Match count, sitting on a player's name.
 *
 * Amber is the warmth already used for Career best. The chip stays a mark
 * on the name: the row, the bar, and the headline figure stay ink. Hidden
 * at zero so a squad is not a column of empty trophies. It does not shrink,
 * so a long name truncates before the count does.
 */
export default function AwardChip({ count }: { count: number }): JSX.Element | null {
  if (count < 1) return null;
  const label = count === 1 ? '1 player of the match' : `${count} player of the match`;
  return (
    <span
      className="inline-flex h-[18px] flex-shrink-0 items-center gap-0.5 rounded-full pl-1 pr-1.5"
      style={{
        background: 'color-mix(in srgb, var(--orange) 16%, transparent)',
        color: 'var(--orange)',
      }}
      title={label}
    >
      <Trophy size={11} aria-hidden strokeWidth={2.25} />
      <Text as="span" size="xs" weight="semibold" tabular style={{ color: 'var(--orange)' }}>
        {count}
      </Text>
    </span>
  );
}

export function awardCount(awards: Map<string, number> | undefined, playerId: string | null): number {
  if (!playerId || !awards) return 0;
  return awards.get(playerId) ?? 0;
}
