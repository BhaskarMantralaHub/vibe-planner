/**
 * Per-match Top performers, derived from the synced scorecard rows.
 *
 * The Completed match card has rendered a "Top performers" block since it
 * was built, gated on `match.performers` — but nothing ever filled that
 * field (see docs/PLAYER_STATS_CURRENT.md), so the block never appeared.
 * This fills it from data the sync already lands in cricclubs_batting /
 * cricclubs_bowling: the innings' top scorer, its top wicket-taker, and —
 * when someone took 2+ catches — the leading fielder. Only figures that
 * are ON the scorecard; nothing is narrated ("last-ball six" is not a
 * scorecard fact and never appears here).
 *
 * Our players are the rows the sync linked to the roster (player_id set);
 * opposition rows stay unlinked and are ignored for batting/bowling.
 * Fielding is the exception: our catches appear in the OPPOSITION's
 * dismissal text, so those rows are parsed and the fielder name matched
 * back to the roster — the same extraction rules LeagueStatsView's
 * computeCatches uses (kept in step deliberately; the two extractions
 * are separate copies by design, since this one works per-match off the
 * schedule's rows rather than the stats page's season scope). A catch only counts off a row where the other side batted.
 * Two inherited caveats, shared with computeCatches so the two views
 * agree: the fielder match is a roster prefix match (a short name that
 * prefixes two roster players credits the first), and stumpings count
 * toward the "catches" line. One edge of this module's own: a match
 * whose only linked rows are did-not-bat produces no entry at all, so a
 * fielder-only contribution from such a match is dropped.
 */

export interface MatchPerformer {
  rank: number;
  name: string;
  stat: string;
  type: 'batting' | 'bowling' | 'fielding';
}

export interface PerformerBattingRow {
  match_row_id: string;
  player_id: string | null;
  cricclubs_name: string;
  batting_team: string;
  runs: number;
  balls: number;
  not_out: boolean;
  did_not_bat: boolean;
  dismissal: string | null;
}

export interface PerformerBowlingRow {
  match_row_id: string;
  player_id: string | null;
  cricclubs_name: string;
  runs: number;
  wickets: number;
}

/* Fielder extraction — mirrors LeagueStatsView's computeCatches:
 *   "c X b Y"   → X · "c †X b Y" → X · "c & b X" → X · "st †X b Y" → X */
function extractFielderShortName(dismissal: string): string | null {
  const text = dismissal.trim();
  const cAndB = text.match(/^c\s*&\s*b\s+(.+)$/i);
  if (cAndB) return cAndB[1].trim();
  const std = text.match(/^(?:c|st)\s+(?:†\s*)?([^]+?)\s+b\s+/i);
  if (std) return std[1].trim();
  return null;
}

type Agg = { playerId: string; name: string; runs: number; balls: number; notOut: boolean; wickets: number; bowlRuns: number };

export function computeMatchPerformers(
  batting: PerformerBattingRow[],
  bowling: PerformerBowlingRow[],
  nameById: ReadonlyMap<string, string>,
  ourTeamName: string,
): Map<string, MatchPerformer[]> {
  const byMatch = new Map<string, Map<string, Agg>>();
  const aggFor = (matchId: string, playerId: string, fallbackName: string): Agg => {
    let perMatch = byMatch.get(matchId);
    if (!perMatch) { perMatch = new Map(); byMatch.set(matchId, perMatch); }
    let a = perMatch.get(playerId);
    if (!a) {
      a = {
        playerId,
        name: nameById.get(playerId) ?? fallbackName,
        runs: 0, balls: 0, notOut: false, wickets: 0, bowlRuns: 0,
      };
      perMatch.set(playerId, a);
    }
    return a;
  };

  for (const r of batting) {
    if (!r.player_id || r.did_not_bat) continue;
    const a = aggFor(r.match_row_id, r.player_id, r.cricclubs_name);
    a.runs += r.runs ?? 0;
    a.balls += r.balls ?? 0;
    a.notOut = a.notOut || r.not_out;
  }
  for (const r of bowling) {
    if (!r.player_id) continue;
    const a = aggFor(r.match_row_id, r.player_id, r.cricclubs_name);
    a.wickets += r.wickets ?? 0;
    a.bowlRuns += r.runs ?? 0;
  }

  // Catches per (match, player): parse the opposition's dismissals and
  // prefix-match the fielder back to a roster name, as computeCatches does
  // ("Bhaskar B" on the card vs "Bhaskar Baachi" on the roster).
  const rosterNames = [...nameById.entries()].map(([id, name]) => ({ id, name }));
  const catches = new Map<string, Map<string, number>>();
  for (const r of batting) {
    if (!r.dismissal || r.batting_team === ourTeamName) continue;
    const fielder = extractFielderShortName(r.dismissal);
    if (!fielder) continue;
    const low = fielder.toLowerCase();
    const hit = rosterNames.find((p) => p.name.toLowerCase().startsWith(low));
    if (!hit) continue;
    let perMatch = catches.get(r.match_row_id);
    if (!perMatch) { perMatch = new Map(); catches.set(r.match_row_id, perMatch); }
    perMatch.set(hit.id, (perMatch.get(hit.id) ?? 0) + 1);
  }

  const byName = (a: Agg, b: Agg) => a.name.localeCompare(b.name);
  const out = new Map<string, MatchPerformer[]>();
  for (const [matchId, perMatch] of byMatch) {
    const players = [...perMatch.values()];
    const bats = players.filter((p) => p.runs > 0)
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls || byName(a, b));
    const bowls = players.filter((p) => p.wickets > 0)
      .sort((a, b) => b.wickets - a.wickets || a.bowlRuns - b.bowlRuns || byName(a, b));
    const catchers = [...(catches.get(matchId) ?? new Map<string, number>()).entries()]
      .map(([playerId, n]) => ({ playerId, n, name: nameById.get(playerId) ?? '' }))
      .filter((c) => c.n >= 2)
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));

    // Order: top scorer, top wicket-taker, leading fielder (2+ catches),
    // then the runners-up — deduped by player, capped at three lines.
    const candidates: MatchPerformer[] = [];
    const seen = new Set<string>();
    const push = (playerId: string, name: string, stat: string, type: MatchPerformer['type']) => {
      if (seen.has(playerId) || candidates.length >= 3) return;
      seen.add(playerId);
      candidates.push({ rank: candidates.length + 1, name, stat, type });
    };
    if (bats[0]) push(bats[0].playerId, bats[0].name, `${bats[0].runs}${bats[0].notOut ? '*' : ''} (${bats[0].balls})`, 'batting');
    if (bowls[0]) push(bowls[0].playerId, bowls[0].name, `${bowls[0].wickets}/${bowls[0].bowlRuns}`, 'bowling');
    if (catchers[0]) push(catchers[0].playerId, catchers[0].name, catchers[0].n === 1 ? '1 catch' : `${catchers[0].n} catches`, 'fielding');
    if (bats[1]) push(bats[1].playerId, bats[1].name, `${bats[1].runs}${bats[1].notOut ? '*' : ''} (${bats[1].balls})`, 'batting');
    if (bowls[1]) push(bowls[1].playerId, bowls[1].name, `${bowls[1].wickets}/${bowls[1].bowlRuns}`, 'bowling');

    if (candidates.length > 0) out.set(matchId, candidates);
  }
  return out;
}
