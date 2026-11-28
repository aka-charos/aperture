-- The films, series and people an analysis names, as a model listed them and
-- the code resolved them (F-213). One row per analysis, keyed to the text it
-- was read from: a rewritten analysis has a new hash and is read again, and so
-- is every row when the extraction prompt's version moves.
--
-- `mentions` holds what was checked against the text and the target each
-- mention resolved to (a library title, a TMDb title the library lacks, a
-- library person, or none). The viewer's scope is applied on read, never here,
-- because the row is shared by every viewer; so is the library copy a title
-- links (by TMDb id, core analysis/mentionsLoad.ts). NULL `mentions` with a
-- `failed_at` is a failed read, retried after a wait.
--
-- No foreign key, as on title_analysis: media_id is movies.id OR series.id.

CREATE TABLE IF NOT EXISTS title_analysis_mentions (
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'series')),
  media_id UUID NOT NULL,
  source_hash TEXT NOT NULL,
  prompt_version INTEGER NOT NULL,
  mentions JSONB,
  model TEXT,
  failed_at TIMESTAMPTZ,
  failure TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- When the job last asked TMDb again about this row's unanswered mentions
  -- (or read it): the refresh pass takes the longest unchecked first.
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (media_type, media_id)
);

COMMENT ON TABLE title_analysis_mentions IS
  'Works and people a stored analysis names, extracted by a model and resolved by code (core analysis/mentionsJob.ts). Shared by every viewer; scope is applied on read.';
COMMENT ON COLUMN title_analysis_mentions.source_hash IS
  'md5 of the analysis text this row was read from (translation/pending.ts analysisSourceSql). A different hash means the analysis was rewritten.';
COMMENT ON COLUMN title_analysis_mentions.mentions IS
  'Checked mentions with their resolved targets; NULL while the last attempt failed.';

-- Exact title lookups. The trigram indexes from 0178 answer equality too, but
-- at ~20 ms a lookup (measured), and the job makes several per analysis.
CREATE INDEX IF NOT EXISTS idx_movies_title_search_key_eq ON movies (title_search_key);
CREATE INDEX IF NOT EXISTS idx_movies_original_title_search_key_eq ON movies (original_title_search_key);
CREATE INDEX IF NOT EXISTS idx_series_title_search_key_eq ON series (title_search_key);
CREATE INDEX IF NOT EXISTS idx_series_original_title_search_key_eq ON series (original_title_search_key);
