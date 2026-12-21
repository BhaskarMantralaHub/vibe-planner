import { matchIdsForLeague } from './seasonAggregates';

/**
 * Player of the Match counts for the league-stats boards.
 *
 * The scorecard sync already resolves a cricclubs name to a roster id with
 * one exact key: trim, then lower case (`resolvePlayerId` in the ingest).
 * This module uses that same key and nothing fuzzier — a prefix match would
 * hand "Venkat" to whichever Venkat is listed first.
 *
 * A spelling that is not the roster name still counts when a batting or
 * bowling row has already linked that exact spelling to a player_id. That
 * link is the page's existing resolution; this does not invent another one.
 */

export function awardNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export function buildAwardNameIndex(
  roster: { id: string; name: string }[],
  innings: { cricclubs_name: string; player_id: string | null }[],
): Map<string, string> {
  const index = new Map<string, string>();
  for (const player of roster) {
    const key = awardNameKey(player.name);
    if (key) index.set(key, player.id);
  }
  for (const row of innings) {
    if (!row.player_id) continue;
    const key = awardNameKey(row.cricclubs_name);
    // Roster exact names stay put. A scorecard spelling fills a key the
    // roster name does not already occupy.
    if (!key || index.has(key)) continue;
    index.set(key, row.player_id);
  }
  return index;
}

/**
 * Distinct matches per resolved player. An unresolved name (opposition, or a
 * spelling nobody has linked) is skipped. Blank text counts as no award.
 */
export function countPlayerOfMatch(
  matches: { id: string; player_of_match: string | null }[],
  nameToPlayerId: Map<string, string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const match of matches) {
    const raw = match.player_of_match;
    if (!raw || !awardNameKey(raw)) continue;
    const playerId = nameToPlayerId.get(awardNameKey(raw));
    if (!playerId) continue;
    const once = `${match.id}|${playerId}`;
    if (seen.has(once)) continue;
    seen.add(once);
    counts.set(playerId, (counts.get(playerId) ?? 0) + 1);
  }
  return counts;
}

export type AwardedMatch = {
  id: string;
  date: string | null;
  /** The side that is not us. */
  opponent: string;
};

type ScopedMatch = {
  id: string;
  cricclubs_league_id: number | null;
  player_of_match: string | null;
  match_date?: string | null;
  team_a?: string;
  team_b?: string;
};

/**
 * Same season rule as the rest of the page.
 *
 * No season selected → every match (career).
 * A selected season whose league id is null → no matches, so zero awards.
 * A selected season with a league id → only matches in that league.
 */
function matchesInScope<T extends { id: string; cricclubs_league_id: number | null }>(
  matches: T[],
  season: { cricclubs_league_id: number | null } | null,
): T[] {
  if (!season) return matches;
  if (season.cricclubs_league_id == null) return [];
  const ids = matchIdsForLeague(matches, season.cricclubs_league_id) ?? new Set<string>();
  return matches.filter((match) => ids.has(match.id));
}

export function countAwardsForScope(
  matches: { id: string; cricclubs_league_id: number | null; player_of_match: string | null }[],
  season: { cricclubs_league_id: number | null } | null,
  nameToPlayerId: Map<string, string>,
): Map<string, number> {
  return countPlayerOfMatch(matchesInScope(matches, season), nameToPlayerId);
}

/**
 * The matches behind the chip, newest first. Opponent is whichever side is
 * not our cricclubs name, the same rule the player timeline uses.
 */
export function listAwardsForScope(
  matches: ScopedMatch[],
  season: { cricclubs_league_id: number | null } | null,
  nameToPlayerId: Map<string, string>,
  ourTeamName: string,
): Map<string, AwardedMatch[]> {
  const byPlayer = new Map<string, AwardedMatch[]>();
  const seen = new Set<string>();
  for (const match of matchesInScope(matches, season)) {
    const raw = match.player_of_match;
    if (!raw || !awardNameKey(raw)) continue;
    const playerId = nameToPlayerId.get(awardNameKey(raw));
    if (!playerId) continue;
    const once = `${match.id}|${playerId}`;
    if (seen.has(once)) continue;
    seen.add(once);
    const teamA = match.team_a ?? '';
    const teamB = match.team_b ?? '';
    const opponent = teamA === ourTeamName ? teamB : teamA;
    const list = byPlayer.get(playerId) ?? [];
    list.push({ id: match.id, date: match.match_date ?? null, opponent });
    byPlayer.set(playerId, list);
  }
  for (const list of byPlayer.values()) {
    list.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  }
  return byPlayer;
}
