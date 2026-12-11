-- ============================================================================
-- Migration 011: cricket_availability — weekly poll results for Chances
-- ============================================================================
-- Why:
--   The Chances page (Matches › Chances) ranks players by played ÷ available
--   so rotation is fair: a player who voted "available" in the WhatsApp poll
--   but was not picked "stood out", and that count is what puts them at the
--   top of the due-a-chance list. Scorecards alone cannot tell stood-out
--   from unavailable, so poll results need a home. Tracking starts with the
--   Dec 13, 2026 match; Fall 2026 stood-outs are backfilled by the seed
--   at the bottom of this file.
--
-- What it does:
--   One row per player per scheduled match: their poll status and whether
--   the captain picked them in the playing 12. The captain (team admin)
--   records rows after each poll; the Chances page only reads. Fall 2026
--   stood-out rows are seeded at the bottom of this file.
--
-- Safety:
--   New table only; nothing existing is touched. The Chances page already
--   tolerates this table being absent, so the app can deploy before this
--   migration is run — stood-out simply shows "—" until rows exist.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cricket_availability (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id           UUID NOT NULL REFERENCES cricket_teams(id) ON DELETE CASCADE,
  schedule_match_id UUID NOT NULL REFERENCES cricket_schedule_matches(id) ON DELETE CASCADE,
  player_id         UUID NOT NULL REFERENCES cricket_players(id) ON DELETE CASCADE,
  status            TEXT NOT NULL CHECK (status IN ('available', 'tentative', 'unavailable')),
  picked            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (schedule_match_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_cricket_availability_team
  ON cricket_availability(team_id);
CREATE INDEX IF NOT EXISTS idx_cricket_availability_player
  ON cricket_availability(team_id, player_id);

CREATE TRIGGER set_cricket_availability_updated_at
  BEFORE UPDATE ON cricket_availability
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ----------------------------------------------------------------------------
-- RLS — same shape as the cricclubs tables (migration 005): team members
-- read their team's rows, team admins write, all scoped TO authenticated.
-- ----------------------------------------------------------------------------
ALTER TABLE cricket_availability ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Team members read availability" ON cricket_availability
  FOR SELECT TO authenticated
  USING (team_id IN (SELECT * FROM user_team_ids()) OR is_global_admin());
CREATE POLICY "Team admin insert availability" ON cricket_availability
  FOR INSERT TO authenticated
  WITH CHECK (is_team_admin(team_id) OR is_global_admin());
CREATE POLICY "Team admin update availability" ON cricket_availability
  FOR UPDATE TO authenticated
  USING (is_team_admin(team_id) OR is_global_admin());
CREATE POLICY "Team admin delete availability" ON cricket_availability
  FOR DELETE TO authenticated
  USING (is_team_admin(team_id) OR is_global_admin());

-- ----------------------------------------------------------------------------
-- Seed: Fall 2026 backfill (from the captain, 2026-12-10)
-- ----------------------------------------------------------------------------
-- Who was available in the poll but not picked, per Fall match:
--   Oct 3  vs California Eagles : none
--   Oct 11 vs Jolly-lo-Gymkhana : Naresh Muthaluru
--   Oct 17 vs Centurions        : Fayaz Syed, Vikramkumar Golanukonda
--       (Ashok was announced backup but actually played; Akash and Kittu
--        were announced in the XI but absent — neither counts as stood out)
--   Oct 25 vs Mountaineers      : Venkat Gudala (Kittu),
--                                 Vikramkumar Golanukonda
--       (Adi was announced backup but actually played — Subbu dropped
--        out last minute; cross-checked against scorecard Dec 10, 2026)
--   Oct 31 vs Dhurandhars       : none
-- Only stood-out rows are seeded. The Chances page computes
-- available = played + stood out, so picked rows are not needed for the
-- backfill to read correctly, and players who never voted available are
-- not penalized. Lookups are by name/date so no UUIDs are hardcoded;
-- ON CONFLICT keeps re-runs idempotent.
-- ----------------------------------------------------------------------------
INSERT INTO cricket_availability (team_id, schedule_match_id, player_id, status, picked)
SELECT t.id, m.id, p.id, 'available', FALSE
FROM (VALUES
  ('2026-10-11'::date, 'Jolly-lo-Gymkhana', 'Naresh Muthaluru'),
  ('2026-10-17'::date, 'Centurions',        'Fayaz Syed'),
  ('2026-10-17'::date, 'Centurions',        'Vikramkumar Golanukonda'),
  ('2026-10-25'::date, 'Mountaineers',      'Venkat Gudala (Kittu)'),
  ('2026-10-25'::date, 'Mountaineers',      'Vikramkumar Golanukonda')
) AS seed(match_date, opponent, player_name)
JOIN cricket_teams t
  ON t.name = 'Sunrisers Manteca'
JOIN cricket_schedule_matches m
  ON m.team_id = t.id AND m.match_date = seed.match_date AND m.opponent = seed.opponent
JOIN cricket_players p
  ON p.team_id = t.id AND p.name = seed.player_name
ON CONFLICT (schedule_match_id, player_id) DO NOTHING;
