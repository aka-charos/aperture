-- Season recap reports become a flag an admin rules on (core recaps/reports.ts).
--
-- Before this, one "Wrong video?" click rejected the video for everyone at
-- once. Now a report is 'open': the recap stays, under a forced spoiler cover
-- that says it was reported, the job leaves the season alone, and an admin
-- confirms it (the video joins `season_recaps.rejected_video_ids` and the
-- season is looked up again) or dismisses it. The reporter may withdraw it
-- while it is open. A report whose video the season no longer shows is
-- 'superseded'.
--
-- Rows written before this were acted on when they were made: 'confirmed'.

ALTER TABLE season_recap_reports
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'confirmed',
  -- 'wrongSeason' | 'wrongShow' | 'notRecap' | 'unavailable' | 'other'; NULL on old rows.
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS note TEXT,
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

UPDATE season_recap_reports SET resolved_at = created_at WHERE resolved_at IS NULL AND status = 'confirmed';

ALTER TABLE season_recap_reports ALTER COLUMN status SET DEFAULT 'open';

-- One open report per person per video; the admin list and the badge read open rows only.
CREATE UNIQUE INDEX IF NOT EXISTS idx_season_recap_reports_open_unique
  ON season_recap_reports (tmdb_id, season_number, video_id, user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_season_recap_reports_open
  ON season_recap_reports (tmdb_id, season_number) WHERE status = 'open';
