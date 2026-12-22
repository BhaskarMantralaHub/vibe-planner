/**
 * Opportunity ("Chances") computation — who got a chance to play, bat and bowl.
 *
 * Pure functions over rows the page already fetched, in the same spirit as
 * league-stats' seasonAggregates: season scoping happens BEFORE this module
 * (rows arrive already filtered to the selected season), so nothing here
 * knows what a season is.
 *
 * ── The fairness measure ──────────────────────────────────────────────────
 * played ÷ available, as a percentage. "Available" comes from the weekly
 * poll (cricket_availability): a player who voted available but was not
 * picked "stood out". Missing a match because you were unavailable neither
 * punishes nor rewards you — absence neutrality is what makes the number
 * feel fair rather than arbitrary.
 *
 * Poll tracking starts 2026-12-13 (Fall 2026 was backfilled). Tracking is
 * a per-season fact: if the season has ANY availability rows, every player
 * gets a real stood-out count (0 included) — showing "—" for one player
 * and a count for the next reads as missing data, not fairness. Only a
 * season with no poll rows at all renders stoodOut = null ("—").
 *
 * available = played + stoodOut, full stop. A player who was picked but
 * then absent (Akash/Kittu, Oct 17) is NOT penalized: their poll row says
 * available+picked, but they neither played nor stood out, so the match
 * enters neither side of the ratio.
 */

export interface ChanceBattingRow {
  match_row_id: string;
  player_id: string | null;
  runs: number;
  balls: number;
  not_out: boolean;
  did_not_bat: boolean;
  /** 1–11 on the scorecard; null on did-not-bat rows (and rare gaps). */
  batting_position: number | null;
}

export interface ChanceBowlingRow {
  match_row_id: string;
  player_id: string | null;
  /** Decimal overs as on the scorecard: 3.4 = three overs, four balls. */
  overs: number;
  runs: number;
  wickets: number;
}

export interface AvailabilityRow {
  player_id: string;
  status: 'available' | 'tentative' | 'unavailable';
  picked: boolean;
}

export interface PlayerChance {
  playerId: string;
  name: string;
  /** Distinct matches appeared in (batting or bowling rows). */
  played: number;
  /** Denominator of the fairness ratio — see module doc. */
  available: number;
  /**
   * played ÷ available as a whole percentage, 0–100. Null when available
   * is 0 (season-roster player who has not been available yet — Inique /
   * Mayank, Fall 2026): 0/0 is neither 0% nor 100%, so the UI shows "—"
   * and the row ranks at the bottom.
   */
  pct: number | null;
  /** Available in the poll but not picked. Null = season has no poll rows. */
  stoodOut: number | null;
  innings: number;
  didNotBat: number;
  ballsFaced: number;
  /** Balls bowled (overs converted) — display formatting is the UI's job. */
  ballsBowled: number;
}

/** Balls from a decimal overs figure; same rule as seasonAggregates. */
function ballsFromOvers(overs: number): number {
  const whole = Math.floor(overs);
  const frac = Math.round((overs - whole) * 10);
  return whole * 6 + Math.min(frac, 5);
}

/**
 * Ranked lowest played % first: lowest played÷available %, then more stood-out,
 * then fewer balls faced.
 *
 * Players with an opportunity story are always listed: played at least
 * once, or stood out at least once — including guests who played but are
 * not on the season roster. When a season is selected the caller also
 * passes that season's roster (cricket_season_players, left_at null):
 * everyone on it is listed even with no appearances yet, at the bottom
 * with pct null. Without that, Inique and Mayank (Fall 2026 roster, yet
 * to play) were invisible, and the captain could not see who still needs
 * a first chance. An active player who is NOT on the season roster and
 * has not played/stood out (Vivek, not playing Fall) stays off the list.
 * Someone whose only poll rows say "unavailable" (or picked-then-absent)
 * and who is not on the season roster never appears — listing them at
 * 100% would rank them above players who actually stood out. Rows with a
 * null player_id (unmatched scorecard names) are ignored, same as every
 * other stats view.
 *
 * Career view (no season) passes seasonRosterIds = null and keeps the
 * opportunity-story-only rule: there is no season roster to anchor to,
 * and the team-wide active list is not a career roster.
 */
export function computeChances(
  roster: { id: string; name: string }[],
  batting: ChanceBattingRow[],
  bowling: ChanceBowlingRow[],
  availability: AvailabilityRow[],
  seasonRosterIds: ReadonlySet<string> | null = null,
): PlayerChance[] {
  const byPlayer = new Map<string, {
    playedMatches: Set<string>;
    inningsMatches: Set<string>;
    didNotBat: number;
    ballsFaced: number;
    ballsBowled: number;
    stoodOut: number;
  }>();
  const entry = (id: string) => {
    let e = byPlayer.get(id);
    if (!e) {
      e = {
        playedMatches: new Set(),
        inningsMatches: new Set(),
        didNotBat: 0,
        ballsFaced: 0,
        ballsBowled: 0,
        stoodOut: 0,
      };
      byPlayer.set(id, e);
    }
    return e;
  };

  for (const r of batting) {
    if (!r.player_id) continue;
    const e = entry(r.player_id);
    e.playedMatches.add(r.match_row_id);
    if (r.did_not_bat) {
      e.didNotBat += 1;
    } else {
      e.inningsMatches.add(r.match_row_id);
      e.ballsFaced += r.balls ?? 0;
    }
  }
  for (const r of bowling) {
    if (!r.player_id) continue;
    const e = entry(r.player_id);
    e.playedMatches.add(r.match_row_id);
    e.ballsBowled += ballsFromOvers(r.overs ?? 0);
  }
  for (const r of availability) {
    if (r.status === 'available' && !r.picked) entry(r.player_id).stoodOut += 1;
  }
  // Tracking is a season-level fact (see module doc).
  const trackingStarted = availability.length > 0;

  const out: PlayerChance[] = [];
  for (const p of roster) {
    const e = byPlayer.get(p.id);
    const played = e?.playedMatches.size ?? 0;
    const stoodOutCount = e?.stoodOut ?? 0;
    const onSeasonRoster = seasonRosterIds?.has(p.id) ?? false;
    if (played === 0 && stoodOutCount === 0 && !onSeasonRoster) continue;
    const available = played + stoodOutCount;
    out.push({
      playerId: p.id,
      name: p.name,
      played,
      available,
      pct: available > 0 ? Math.round((played / available) * 100) : null,
      stoodOut: trackingStarted ? stoodOutCount : null,
      innings: e?.inningsMatches.size ?? 0,
      didNotBat: e?.didNotBat ?? 0,
      ballsFaced: e?.ballsFaced ?? 0,
      ballsBowled: e?.ballsBowled ?? 0,
    });
  }

  // Players with a real percentage first, lowest first; not-yet-available
  // season-roster players (pct null) at the bottom, alphabetical.
  out.sort((a, b) => {
    if (a.pct === null || b.pct === null) {
      if (a.pct === b.pct) return a.name.localeCompare(b.name);
      return a.pct === null ? 1 : -1;
    }
    return a.pct - b.pct
      || (b.stoodOut ?? 0) - (a.stoodOut ?? 0)
      || a.ballsFaced - b.ballsFaced
      || a.name.localeCompare(b.name);
  });
  return out;
}

/**
 * Rank movement between two computations of the same list — the Chances
 * page reruns computeChances without the latest match and diffs the
 * rankings for its plain-words movement line. Returns playerId → (rank
 * change) only for players whose rank actually changed AND who were
 * ranked in both runs. Positive = moved TOWARD rank 1 (the top of this
 * list is the FEWEST chances, so positive reads "fewer chances than last
 * match"); negative = moved away from it ("more chances").
 *
 * Only ranks are compared, never the percentages themselves: a player's
 * own % is untouched by a match they were unavailable for, and the line
 * must never imply otherwise.
 */
export function rankMovement(
  current: PlayerChance[],
  previous: PlayerChance[],
): Map<string, number> {
  const prevRank = new Map(previous.map((r, i) => [r.playerId, i] as const));
  const out = new Map<string, number>();
  current.forEach((r, i) => {
    const prev = prevRank.get(r.playerId);
    if (prev !== undefined && prev !== i) out.set(r.playerId, prev - i);
  });
  return out;
}

/**
 * Matches that actually happened, for the summary line. A no-result /
 * cancelled fixture (Dec 5 vs Asuras, "No Result", no winner) sits in
 * cricclubs_matches like any other row, but nobody got a chance in it, so
 * it must not inflate the count. A tied match DID happen: it has a result
 * text that is not a no-result, so it counts.
 */
export function isPlayedMatch(
  m: { winner_team: string | null; result_text: string | null },
): boolean {
  if (m.winner_team) return true;
  const text = (m.result_text ?? '').trim().toLowerCase();
  return text !== '' && !/no result|cancel|abandon|walkover|forfeit/.test(text);
}

export function countPlayedMatches(
  matches: { winner_team: string | null; result_text: string | null }[],
): number {
  return matches.filter(isPlayedMatch).length;
}

/* ── Per-match detail (the expanded row) ─────────────────────────────────── */

export interface ChanceMatchInfo {
  id: string;
  date: string | null;
  opponent: string;
  /** For isPlayedMatch: no-result/cancelled fixtures get no "unavailable" line. */
  winner_team: string | null;
  result_text: string | null;
}

export interface ChanceScheduleInfo {
  id: string;
  date: string | null;
  opponent: string;
}

export interface PlayerMatchLine {
  key: string;
  date: string | null;
  opponent: string;
  status: 'played' | 'did-not-bat' | 'stood-out' | 'unavailable';
  /**
   * Opportunity, not performance — where they batted and whether they
   * bowled: "Batted at No. 4 · Did not bowl", "Did not bat · Bowled 4
   * overs". Null for stood-out and unavailable lines.
   */
  summary: string | null;
}

/** "Bowled 1 over" / "Bowled 2 overs" / "Bowled 2.3 overs" from balls. */
function bowledLabel(balls: number): string {
  const whole = Math.floor(balls / 6);
  const rem = balls % 6;
  const overs = rem === 0 ? `${whole}` : `${whole}.${rem}`;
  return `Bowled ${overs} ${balls === 6 ? 'over' : 'overs'}`;
}

/**
 * One player's matches, oldest first: EVERY match that was played in scope
 * (the same set countPlayedMatches counts — no-result/cancelled fixtures
 * excluded), so the expanded view reconciles with the summary strip.
 *
 * - Appeared in it: played line with batting position + overs.
 * - Stood out (available, not picked): orange line — the point of the page.
 * - Neither (unavailable / not in the squad / picked but absent):
 *   "Unavailable" line, muted. Without it a missing match is invisible and
 *   "Available 4 of 5" can't be traced to the match that was missed.
 *
 * Played matches come from scorecard rows; stood-out matches from poll
 * rows joined to the schedule for date/opponent. A stood-out poll row whose
 * schedule match is unknown (deleted fixture) is skipped rather than shown
 * dateless. Stood-out lines are keyed by schedule id while played/unavailable
 * lines are keyed by scorecard match id, so the same fixture is matched
 * across the two by date (plus opponent when a date has two matches) to
 * avoid showing it as both "Stood out" and "Unavailable".
 */
export function buildPlayerMatchLines(
  playerId: string,
  matches: ChanceMatchInfo[],
  batting: ChanceBattingRow[],
  bowling: ChanceBowlingRow[],
  schedule: ChanceScheduleInfo[],
  availability: (AvailabilityRow & { schedule_match_id: string })[],
): PlayerMatchLine[] {
  const matchById = new Map(matches.map((m) => [m.id, m]));
  const scheduleById = new Map(schedule.map((m) => [m.id, m]));
  const lines: PlayerMatchLine[] = [];

  const playedIds = new Set<string>();
  for (const r of batting) if (r.player_id === playerId) playedIds.add(r.match_row_id);
  for (const r of bowling) if (r.player_id === playerId) playedIds.add(r.match_row_id);

  for (const matchId of playedIds) {
    const match = matchById.get(matchId);
    if (!match) continue;
    const bat = batting.find((r) => r.player_id === playerId && r.match_row_id === matchId);
    const bowl = bowling.find((r) => r.player_id === playerId && r.match_row_id === matchId);
    const battingPart = bat && !bat.did_not_bat
      ? (bat.batting_position ? `Batted at No. ${bat.batting_position}` : 'Batted')
      : 'Did not bat';
    const ballsBowled = bowl ? ballsFromOvers(bowl.overs ?? 0) : 0;
    const bowlingPart = ballsBowled > 0 ? bowledLabel(ballsBowled) : 'Did not bowl';
    lines.push({
      key: `played-${matchId}`,
      date: match.date,
      opponent: match.opponent,
      status: bat?.did_not_bat && !bowl ? 'did-not-bat' : 'played',
      summary: `${battingPart} · ${bowlingPart}`,
    });
  }

  const stoodOutLines: PlayerMatchLine[] = [];
  for (const r of availability) {
    if (r.player_id !== playerId || r.status !== 'available' || r.picked) continue;
    const match = scheduleById.get(r.schedule_match_id);
    if (!match) continue;
    stoodOutLines.push({
      key: `stood-out-${r.schedule_match_id}`,
      date: match.date,
      opponent: match.opponent,
      status: 'stood-out',
      summary: null,
    });
  }
  lines.push(...stoodOutLines);

  // Fill the gaps: every played match the player neither appeared in nor
  // stood out for is a "Unavailable" line. A stood-out fixture is the same
  // match as a scorecard row when the dates agree — and, on a double-header
  // date, when the opponents agree too (schedule and scorecard name the
  // opponent the same way once the "MTCA " prefix is stripped).
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const playedMatches = matches.filter(isPlayedMatch);
  const matchesPerDate = new Map<string, number>();
  for (const m of playedMatches) {
    if (m.date) matchesPerDate.set(m.date, (matchesPerDate.get(m.date) ?? 0) + 1);
  }
  for (const match of playedMatches) {
    if (playedIds.has(match.id)) continue;
    const date = match.date;
    const stoodOutHere = date !== null && stoodOutLines.some((l) =>
      l.date === date
      && ((matchesPerDate.get(date) ?? 0) <= 1
        || normalize(l.opponent) === normalize(match.opponent)));
    if (stoodOutHere) continue;
    lines.push({
      key: `unavailable-${match.id}`,
      date: match.date,
      opponent: match.opponent,
      status: 'unavailable',
      summary: null,
    });
  }

  lines.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  return lines;
}
