-- ============================================================================
-- Migration 013: get_dashboard_data — add the team's schedule matches
-- ============================================================================
-- Why:
--   MatchSchedule and Home's useHomeMatches each fetch the season's
--   cricket_schedule_matches rows with their own query on every mount —
--   one more round trip on the two most-visited surfaces, for data the
--   dashboard RPC could have carried in the response it already builds.
--   Step 3 of the data-loading performance plan folds the schedule into
--   get_dashboard_data as a 'matches' key so loadAll can seed the store
--   and both consumers can paint from the seed while their own per-mount
--   fetches revalidate.
--
-- What it does:
--   CREATE OR REPLACE of get_dashboard_data, identical to the previous
--   version except for one new key in the returned JSON:
--     'matches' — ALL of the team's cricket_schedule_matches rows,
--     ordered by match_date. All rows, not just upcoming: both consumers
--     render completed fixtures too and filter by season client-side, so
--     an upcoming-only list would seed them an incomplete schedule.
--   docs/get-dashboard-data.sql carries the same updated function; the
--   two files are kept in sync.
--
-- Safety:
--   Purely additive. The function's signature, permissions and every
--   existing key are unchanged; a client that ignores 'matches' sees
--   exactly the response it saw before. The app also deploys safely
--   BEFORE this migration runs: loadAll writes its schedule seed only
--   when the response carries the key, so until this file is applied the
--   key is absent, the seed is never written, and MatchSchedule / Home
--   keep using their own fetches exactly as today.
-- ============================================================================

CREATE OR REPLACE FUNCTION get_dashboard_data(
  p_team_id UUID DEFAULT NULL,
  p_gallery_limit INTEGER DEFAULT 20
)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_team_id UUID;
  v_is_admin BOOLEAN;
  result JSON;
BEGIN
  v_team_id := COALESCE(p_team_id, (
    SELECT team_id FROM team_members
    WHERE user_id = auth.uid() AND approved = true
    ORDER BY joined_at ASC LIMIT 1
  ));
  IF v_team_id IS NULL THEN RETURN '{}'::json; END IF;
  IF NOT is_team_member(v_team_id) AND NOT is_global_admin() THEN RETURN '{}'::json; END IF;

  v_is_admin := is_team_admin(v_team_id) OR is_global_admin();

  -- Visible gallery posts (scoped to limit) — used by sub-table JOINs
  -- This prevents gallery_tags/likes/reactions from loading ALL posts
  WITH visible_posts AS (
    SELECT id FROM cricket_gallery
    WHERE team_id = v_team_id AND deleted_at IS NULL
    ORDER BY created_at DESC LIMIT p_gallery_limit
  )
  SELECT json_build_object(
    'players', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at), '[]'::json)
      FROM (SELECT * FROM cricket_players WHERE team_id = v_team_id) row
    ),
    'seasons', (
      SELECT COALESCE(json_agg(row ORDER BY row.year DESC), '[]'::json)
      FROM (SELECT * FROM cricket_seasons WHERE team_id = v_team_id) row
    ),
    'matches', (
      SELECT COALESCE(json_agg(row ORDER BY row.match_date), '[]'::json)
      FROM (SELECT * FROM cricket_schedule_matches WHERE team_id = v_team_id) row
    ),
    'expenses', (
      SELECT COALESCE(json_agg(row ORDER BY row.expense_date DESC), '[]'::json)
      FROM (SELECT * FROM cricket_expenses WHERE team_id = v_team_id) row
    ),
    'splits', (
      SELECT COALESCE(json_agg(row ORDER BY row.expense_id), '[]'::json)
      FROM (
        SELECT s.* FROM cricket_expense_splits s
        JOIN cricket_expenses e ON s.expense_id = e.id
        WHERE e.team_id = v_team_id
      ) row
    ),
    'settlements', (
      SELECT COALESCE(json_agg(row ORDER BY row.settled_date DESC), '[]'::json)
      FROM (SELECT * FROM cricket_settlements WHERE team_id = v_team_id) row
    ),
    'fees', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at), '[]'::json)
      FROM (SELECT * FROM cricket_season_fees WHERE team_id = v_team_id) row
    ),
    'sponsorships', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at), '[]'::json)
      FROM (SELECT * FROM cricket_sponsorships WHERE team_id = v_team_id) row
    ),
    'gallery', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at DESC), '[]'::json)
      FROM (
        SELECT * FROM cricket_gallery
        WHERE id IN (SELECT id FROM visible_posts)
        ORDER BY created_at DESC
      ) row
    ),
    'gallery_tags', (
      SELECT COALESCE(json_agg(row), '[]'::json)
      FROM (
        SELECT t.* FROM cricket_gallery_tags t
        WHERE t.post_id IN (SELECT id FROM visible_posts)
      ) row
    ),
    'gallery_comments', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at), '[]'::json)
      FROM (
        SELECT c.* FROM cricket_gallery_comments c
        WHERE c.post_id IN (SELECT id FROM visible_posts)
      ) row
    ),
    'gallery_likes', (
      SELECT COALESCE(json_agg(row), '[]'::json)
      FROM (
        SELECT l.* FROM cricket_gallery_likes l
        WHERE l.post_id IN (SELECT id FROM visible_posts)
      ) row
    ),
    'comment_reactions', (
      SELECT COALESCE(json_agg(row), '[]'::json)
      FROM (
        SELECT r.* FROM cricket_comment_reactions r
        JOIN cricket_gallery_comments c ON r.comment_id = c.id
        WHERE c.post_id IN (SELECT id FROM visible_posts)
      ) row
    ),
    'notifications', (
      SELECT COALESCE(json_agg(row ORDER BY row.created_at DESC), '[]'::json)
      FROM (
        SELECT * FROM cricket_notifications
        WHERE user_id = auth.uid() AND team_id = v_team_id
        ORDER BY created_at DESC LIMIT 50
      ) row
    ),
    'admin_user_ids', (
      SELECT COALESCE(json_agg(tm.user_id), '[]'::json)
      FROM team_members tm
      WHERE tm.team_id = v_team_id AND tm.role IN ('admin', 'owner') AND tm.approved = true
    ),
    'signed_up_emails', (
      SELECT COALESCE(json_agg(lower(au.email)), '[]'::json)
      FROM auth.users au
      WHERE lower(au.email) IN (
        SELECT lower(cp.email) FROM cricket_players cp
        WHERE cp.team_id = v_team_id AND cp.is_active = true AND cp.email IS NOT NULL
      )
    ),
    -- Pending members (only populated for admins)
    'pending_members', CASE WHEN v_is_admin THEN (
      SELECT COALESCE(json_agg(json_build_object(
        'user_id', tm.user_id,
        'joined_at', tm.joined_at,
        'name', COALESCE(au.raw_user_meta_data->>'full_name', split_part(au.email, '@', 1)),
        'email', au.email
      ) ORDER BY tm.joined_at ASC), '[]'::json)
      FROM team_members tm
      JOIN auth.users au ON au.id = tm.user_id
      -- status = 'pending', NOT approved = false: rejected/removed members
      -- also mirror approved=false and must never reappear in the queue.
      -- (Requires docs/membership-status-migration.sql to have run first.)
      WHERE tm.team_id = v_team_id AND tm.status = 'pending'
    ) ELSE '[]'::json END
  ) INTO result;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION get_dashboard_data(UUID, INTEGER) TO authenticated;
NOTIFY pgrst, 'reload schema';
