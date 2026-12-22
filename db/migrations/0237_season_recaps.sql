-- Season recaps: one YouTube recap per TV season, found by the
-- `find-season-recaps` job (core recaps/) and shown on the show's page.
--
-- Keyed by TMDb id, not a library row: the answer is about the show, and
-- every library copy of it shares it. A lookup that failed (fastCRW down, a
-- page unreadable) never overwrites an answer; it stamps `attempted_at` and
-- `last_failure` only, and a row that only failures wrote is 'unknown'.

CREATE TABLE IF NOT EXISTS season_recaps (
  tmdb_id INTEGER NOT NULL,
  season_number INTEGER NOT NULL,
  -- 'found' (video_* set), 'none' (looked, nothing passed), 'unknown' (never answered).
  status TEXT NOT NULL,
  video_id TEXT,
  title TEXT,
  channel_name TEXT,
  channel_id TEXT,
  length_seconds INTEGER,
  view_count BIGINT,
  published_at TIMESTAMPTZ,
  -- 'manual' | 'auto' | 'none': the best English caption track.
  english_captions TEXT,
  -- 'tmdb' (TMDb lists it) | 'search' (fastCRW's YouTube search).
  source TEXT,
  covers_from INTEGER,
  covers_to INTEGER,
  next_season_air_date DATE,
  -- TMDb's numbering at lookup time: this season's episode count and the
  -- show's last season. The show page offers a recap only where the
  -- library's season numbering agrees with TMDb's (core recaps/due.ts
  -- numberingAgrees): recaps are stored by TMDb season.
  tmdb_episode_count INTEGER,
  tmdb_last_season INTEGER,
  -- Videos a viewer reported as wrong for this season; never picked again.
  rejected_video_ids TEXT[] NOT NULL DEFAULT '{}',
  -- What the last answered lookup refused, by reason, for the admin's diagnosis.
  refusals JSONB,
  candidates_seen INTEGER,
  checked_at TIMESTAMPTZ,
  attempted_at TIMESTAMPTZ,
  last_failure TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tmdb_id, season_number)
);

-- A viewer saying they have seen a show up to a season (here or elsewhere):
-- the recap covers lift for that season and every earlier one. Never written
-- as watch history: it is about spoilers, not plays.
CREATE TABLE IF NOT EXISTS season_recap_reveals (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tmdb_id INTEGER NOT NULL,
  through_season INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, tmdb_id)
);

-- Who reported which video as wrong, for the admin's record.
CREATE TABLE IF NOT EXISTS season_recap_reports (
  id BIGSERIAL PRIMARY KEY,
  tmdb_id INTEGER NOT NULL,
  season_number INTEGER NOT NULL,
  video_id TEXT NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
