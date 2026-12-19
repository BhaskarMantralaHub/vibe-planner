-- ============================================================================
-- Migration 012: cricclubs_sync_logs — persisted Scriptable sync run logs
-- ============================================================================
-- Why:
--   The Scriptable sync (scripts/scriptable/cricclubs-sync.js) builds a log
--   array during a run and historically showed it only in an iOS
--   Notification. iOS truncates long notifications, and the per-scorecard
--   failure (✗) lines sit at the end of the log — so when an ingest failed
--   midway (e.g. the Dec 19, 2026 Smashers XI match: match row written,
--   zero batting/bowling rows), the one line that explained why was the
--   part that got cut, and the run was undiagnosable from the phone.
--
-- What it does:
--   One row per sync run: mode (normal/force), the ingested/skipped/failed
--   counters (null when a FATAL ended the run before the scorecard loop),
--   and the full log text. The Scriptable script inserts a row at the end
--   of every run, FATAL runs included, inside its own try/catch so a failed
--   log save never breaks the sync itself.
--
-- RLS:
--   Enabled with no policies: the sync writes with the service-role key
--   (bypasses RLS), and reads happen out-of-band (SQL / service role) when
--   debugging a run. No app UI reads this table.
--
-- Note:
--   This table was created live on 2026-12-19 with the team captain's
--   approval, ahead of the script change that writes to it; this file is
--   the migration of record. CREATE TABLE IF NOT EXISTS keeps it safe to
--   run again.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS cricclubs_sync_logs (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id    UUID,
  mode       TEXT,
  ingested   INT,
  skipped    INT,
  failed     INT,
  log        TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE cricclubs_sync_logs ENABLE ROW LEVEL SECURITY;

COMMIT;
