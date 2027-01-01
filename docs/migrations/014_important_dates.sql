-- ============================================================================
-- Migration 014: important_dates — personal Dates tracker
-- ============================================================================
-- Why:
--   The owner tracks renewals, birthdays, bill dates and deadlines in his
--   head and in chat reminders, and asked for one visual place for all of
--   them: a "Dates" section in the app (design Option A, the "Up Next"
--   list) backed by this table. The data is PERSONAL — one person's dates,
--   not team data — so the table is keyed to the auth user and RLS keeps
--   every row private to its owner.
--
-- What it does:
--   Creates `important_dates`, one row per tracked date:
--     event_date   — the anchor date (for a birthday, the birth date; the
--                    app derives the next occurrence from it + recurrence)
--     recurrence   — once | monthly | quarterly | yearly
--     last_done_on — the occurrence the owner marked Done, if any. For a
--                    one-off it moves the event to the Passed/Done area;
--                    for a recurring event the app skips that occurrence
--                    and shows the next one as upcoming.
--   RLS is enabled with four policies (select/insert/update/delete) that
--   each restrict to rows where user_id = auth.uid(). There are NO team
--   policies and no admin override: nobody else can read these rows.
--   Seeds the owner's 21 current dates (birthdays carry their real birth
--   year so ages are derivable; everything else anchors in 2027).
--
-- Safety:
--   New table only; nothing existing is touched. The Dates page tolerates
--   this table being absent (it renders a plain "not set up yet" state on
--   query error), so the app can deploy before this migration is run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS important_dates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL CHECK (category IN ('family', 'money', 'home', 'deadline')),
  event_date   DATE NOT NULL,
  recurrence   TEXT NOT NULL DEFAULT 'once' CHECK (recurrence IN ('once', 'monthly', 'quarterly', 'yearly')),
  notes        TEXT,
  last_done_on DATE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_important_dates_user
  ON important_dates(user_id);

ALTER TABLE important_dates ENABLE ROW LEVEL SECURITY;

-- Personal rows: the signed-in user can only ever touch their own.
CREATE POLICY "Users can read own important dates"
  ON important_dates FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "Users can insert own important dates"
  ON important_dates FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can update own important dates"
  ON important_dates FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can delete own important dates"
  ON important_dates FOR DELETE
  USING (user_id = auth.uid());

-- ── Seed: the owner's current dates ─────────────────────────────────────
-- user_id 799e2803-e2b7-46e6-bb98-beb1177b2448 is the owner's auth user.
-- The notes are starting text — he can edit them in the app.

INSERT INTO important_dates (user_id, title, category, event_date, recurrence, notes) VALUES
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Vijayawada electricity', 'money', '2027-01-05', 'monthly', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Fisher v. Upgrade claim deadline', 'deadline', '2027-01-22', 'once', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Tata AIA premium', 'money', '2027-02-09', 'yearly', 'Rs 5 lakh/yr; last premium Feb 2029'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Tesla insurance renewal', 'money', '2027-02-13', 'once', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'HVAC filters', 'home', '2027-03-08', 'quarterly', 'Sizes 20x36x2 MERV 8, 14x20x2 MERV 8, 12x12x2 MERV 11'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'bhmohub.com expires', 'deadline', '2027-03-13', 'once', 'Auto-renew off — let it expire'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'viberstoolkit.com expires', 'deadline', '2027-03-16', 'once', 'Move the app to sunrisersmanteca.com before this date'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'PPF deposits due', 'money', '2027-04-05', 'yearly', 'Rs 1.5 lakh each for Bhaskar and Mounika'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Bhaskar''s birthday', 'family', '1990-06-01', 'yearly', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'PG&E solar true-up', 'home', '2027-07-01', 'yearly', 'July true-up (NEM 2.0)'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Amma''s birthday', 'family', '2027-10-27', 'yearly', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Vedanth''s birthday', 'family', '2019-11-14', 'yearly', NULL),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'ADT renegotiate by', 'money', '2027-11-15', 'once', 'Contract renews Dec 21, 2027; 30 days notice to cancel'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'RO filters (full set)', 'home', '2027-12-20', 'yearly', 'APEC ROES-50, all stages'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'RO filters delivery', 'home', '2027-01-04', 'once', 'Amazon order #114-3076957-1681824, delayed; install Stage 4 + Stage 5 after they arrive'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Brooks Pest manager call', 'home', '2027-01-04', 'once', 'Scheduled ~9:53 AM PT — retention discount quote only, no plan changes'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'ADT credit check', 'money', '2027-01-05', 'once', '~$19 credit expected in MyADT; if missing, call ADT 1-800-238-2727'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'HP Tri-Color cartridge check', 'home', '2027-01-06', 'once', 'Case 5168249789; free shipment, ETA 4-10 business days from Dec 31; tracking comes by email'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'FasTrak Flex tag check', 'home', '2027-01-07', 'once', 'Hyundai account free Flex replacement; activate it when it arrives'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'Tata AIA reply follow-up', 'money', '2027-01-09', 'once', 'Surrender value / bonus figures requested Dec 30, 2026; decision already made to continue the policy'),
  ('799e2803-e2b7-46e6-bb98-beb1177b2448', 'BISSELL return deadline', 'home', '2027-01-24', 'once', 'Drop at any Walmart customer service with the return code from the Dec 24 email; $106.75 refund');
