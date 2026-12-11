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
 * Poll tracking starts 2026-12-13; before that there are no availability
 * rows. A player with NO availability rows gets available = played (100%)
 * and stoodOut = null, which the UI renders as "—" rather than inventing a
 * stood-out count nobody recorded.
 */

export interface ChanceBattingRow {
  match_row_id: string;
  player_id: string | null;
  runs: number;
  balls: number;
  not_out: boolean;
  did_not_bat: boolean;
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
  /** played ÷ available as a whole percentage, 0–100. */
  pct: number;
  /** Available in the poll but not picked. Null = no poll rows recorded. */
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
 * Ranked most-due first: lowest played÷available %, then more stood-out,
 * then fewer balls faced (the player who also barely batted is due more).
 *
 * Only roster players who either appeared in a match or have poll rows are
 * listed — a roster name with neither has no opportunity story to tell yet.
 * Rows with a null player_id (unmatched scorecard names) are ignored, same
 * as every other stats view.
 */
export function computeChances(
  roster: { id: string; name: string }[],
  batting: ChanceBattingRow[],
  bowling: ChanceBowlingRow[],
  availability: AvailabilityRow[],
): PlayerChance[] {
  const byPlayer = new Map<string, {
    playedMatches: Set<string>;
    inningsMatches: Set<string>;
    didNotBat: number;
    ballsFaced: number;
    ballsBowled: number;
    available: number;
    stoodOut: number;
    hasPollRows: boolean;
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
        available: 0,
        stoodOut: 0,
        hasPollRows: false,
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
    const e = entry(r.player_id);
    e.hasPollRows = true;
    if (r.status === 'available') {
      e.available += 1;
      if (!r.picked) e.stoodOut += 1;
    }
  }

  const out: PlayerChance[] = [];
  for (const p of roster) {
    const e = byPlayer.get(p.id);
    if (!e) continue;
    const played = e.playedMatches.size;
    if (played === 0 && !e.hasPollRows) continue;
    // Denominator: played + stood out, floored at the poll's available
    // count. The two agree when poll rows are complete; when only
    // stood-out rows were backfilled (Fall 2026), played + stood out is
    // the honest count, and a player who simply did not vote available is
    // never penalized for matches they never claimed.
    const available = e.hasPollRows
      ? Math.max(played + e.stoodOut, e.available)
      : played;
    out.push({
      playerId: p.id,
      name: p.name,
      played,
      available,
      pct: available > 0 ? Math.round((played / available) * 100) : 100,
      stoodOut: e.hasPollRows ? e.stoodOut : null,
      innings: e.inningsMatches.size,
      didNotBat: e.didNotBat,
      ballsFaced: e.ballsFaced,
      ballsBowled: e.ballsBowled,
    });
  }

  out.sort((a, b) =>
    a.pct - b.pct
    || (b.stoodOut ?? 0) - (a.stoodOut ?? 0)
    || a.ballsFaced - b.ballsFaced
    || a.name.localeCompare(b.name),
  );
  return out;
}

/* ── Per-match detail (the expanded row) ─────────────────────────────────── */

export interface ChanceMatchInfo {
  id: string;
  date: string | null;
  opponent: string;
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
  status: 'played' | 'did-not-bat' | 'stood-out';
  /** e.g. "32 off 20 · 2 ov, 1 wkt"; null for stood-out lines. */
  summary: string | null;
}

/** Decimal overs back to scorecard form: 17 balls → "2.5 ov". */
function oversLabel(balls: number): string {
  const whole = Math.floor(balls / 6);
  const rem = balls % 6;
  return rem === 0 ? `${whole} ov` : `${whole}.${rem} ov`;
}

/**
 * One player's matches, oldest first: every match they appeared in, plus
 * every match they stood out (available, not picked) — the stood-out lines
 * are the point of the page, so they are first-class rows here, marked by
 * status for the UI to highlight.
 *
 * Played matches come from scorecard rows; stood-out matches from poll
 * rows joined to the schedule for date/opponent. A stood-out poll row whose
 * schedule match is unknown (deleted fixture) is skipped rather than shown
 * dateless.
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
    const parts: string[] = [];
    if (bat && !bat.did_not_bat) {
      parts.push(`${bat.runs}${bat.not_out ? '*' : ''} off ${bat.balls}`);
    }
    if (bowl) {
      const balls = ballsFromOvers(bowl.overs ?? 0);
      parts.push(
        `${oversLabel(balls)}${bowl.wickets ? `, ${bowl.wickets} ${bowl.wickets === 1 ? 'wkt' : 'wkts'}` : ''}`,
      );
    }
    lines.push({
      key: `played-${matchId}`,
      date: match.date,
      opponent: match.opponent,
      status: bat?.did_not_bat && !bowl ? 'did-not-bat' : 'played',
      summary: parts.length > 0 ? parts.join(' · ') : null,
    });
  }

  for (const r of availability) {
    if (r.player_id !== playerId || r.status !== 'available' || r.picked) continue;
    const match = scheduleById.get(r.schedule_match_id);
    if (!match) continue;
    lines.push({
      key: `stood-out-${r.schedule_match_id}`,
      date: match.date,
      opponent: match.opponent,
      status: 'stood-out',
      summary: null,
    });
  }

  lines.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  return lines;
}
