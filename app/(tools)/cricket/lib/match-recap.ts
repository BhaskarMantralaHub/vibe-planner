/**
 * The Home snapshot's one-line recap under the Last match card.
 *
 * Assembled ONLY from facts already on the schedule row and the synced
 * scorecard: the result margin (parsed from `result_summary`, the same
 * text CompletedMatchCard parses), the chase arithmetic when we won
 * batting second (target = the opponent's runs + 1; balls to spare =
 * the match's over allowance − the balls we used, both from the row),
 * and the per-match Top performers from lib/match-performers (its first
 * batting entry is the top scorer, its first bowling entry the best
 * bowler). Nothing is narrated — a winning shot, a turning point, a
 * "set it up / finished it" storyline are not scorecard facts and never
 * appear here (the same rule match-performers is built on).
 *
 * When the facts for a clean sentence are not there — no decided
 * result, no parseable margin, or no performer to name — this returns
 * null and Home renders no line at all, rather than a half-fact.
 */

export interface RecapMatch {
  result?: 'won' | 'lost' | 'draw' | null;
  result_summary?: string | null;
  team_score?: string | null;
  opponent_score?: string | null;
  team_overs?: string | null;
  /** The match's over allowance (20 in the league). */
  overs?: number | null;
}

export interface RecapPerformer {
  name: string;
  stat: string;
  type: 'batting' | 'bowling' | 'fielding';
}

/** "89/8" → 89. Null when the score text carries no runs figure. */
function parseRuns(score: string | null | undefined): number | null {
  if (!score) return null;
  const m = score.match(/^\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

/** Cricket overs notation to balls: "19.2" → 116, "20" → 120, "19.0" → 114. */
function oversToBalls(overs: string | null | undefined): number | null {
  if (!overs) return null;
  const m = overs.trim().match(/^(\d+)(?:\.(\d))?$/);
  if (!m) return null;
  const whole = Number(m[1]);
  const balls = m[2] ? Number(m[2]) : 0;
  if (balls > 5) return null;
  return whole * 6 + balls;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export function buildMatchRecap(
  match: RecapMatch,
  performers: ReadonlyArray<RecapPerformer> | undefined,
): string | null {
  if (match.result !== 'won' && match.result !== 'lost') return null;
  if (!match.result_summary) return null;

  // The margin, parsed exactly as CompletedMatchCard parses it.
  const m = match.result_summary.match(/(?:won|lost) by\s+(.+?)\s*$/i);
  if (!m || !m[1]) return null;
  const margin = m[1].trim().replace(/\b(wickets?|runs?)\b/gi, (w) => w.toLowerCase());

  let lead: string;
  // A DLS summary ("won by 5 wickets (DLS method)") is excluded from the
  // chase arithmetic: the DLS target is not the opponent's runs + 1, so
  // the margin is the only honest lead for those rows.
  const chased = match.result === 'won'
    && /wicket/i.test(match.result_summary)
    && !/DLS/i.test(match.result_summary);
  if (chased) {
    const target = (parseRuns(match.opponent_score) ?? NaN) + 1;
    const used = oversToBalls(match.team_overs);
    const spare = match.overs && used != null ? match.overs * 6 - used : null;
    lead = Number.isFinite(target) && spare != null && spare > 0
      ? `Chased ${target} with ${spare} ${spare === 1 ? 'ball' : 'balls'} to spare`
      : `Won by ${margin}`;
  } else {
    lead = `${match.result === 'won' ? 'Won' : 'Lost'} by ${margin}`;
  }

  const topScorer = performers?.find((p) => p.type === 'batting');
  const bestBowler = performers?.find((p) => p.type === 'bowling');
  const facts: string[] = [];
  if (topScorer) facts.push(`${firstName(topScorer.name)} top-scored with ${topScorer.stat}`);
  if (bestBowler) facts.push(`${firstName(bestBowler.name)} took ${bestBowler.stat}`);
  if (facts.length === 0) return null;

  return `${lead}. ${facts.join(', ')}.`;
}
