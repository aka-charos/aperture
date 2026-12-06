-- Machine translations of a person's biography into the instance's enabled UI
-- languages, for the people the title analyses link (job
-- `translate-person-biographies`, core translation/biographies.ts).
--
-- Keyed like the person caches it translates from (person_media_server_cache,
-- person_tmdb_profile_cache): name_key = lower(trim(name)). One translation per
-- person and language serves every viewer reading in that language.
--
-- `source_hash` is md5 of the EXACT biography that was translated: the one the
-- profile shows (the media server's, else TMDb's). A reader hashes the text it
-- is about to show and reads a translation only when the hashes match, so a
-- changed biography is never shown beside a translation of the old one, and is
-- translated again on the next run.
--
-- A failed translation writes no row here, only a person_translation_failures
-- row that queues the pair after every other on later runs (0197's rule).

CREATE TABLE IF NOT EXISTS person_translations (
  name_key TEXT NOT NULL,
  -- App locale code (packages/core lib/locales.ts APP_LOCALE_OPTIONS).
  language TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  -- The language the biography was written in (aperture_text_language).
  source_language TEXT NOT NULL,
  translated_text TEXT NOT NULL,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (name_key, language)
);

CREATE INDEX IF NOT EXISTS idx_person_translations_language
  ON person_translations (language);

CREATE TABLE IF NOT EXISTS person_translation_failures (
  name_key TEXT NOT NULL,
  language TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (name_key, language)
);

COMMENT ON TABLE person_translations IS 'Machine translations of a person biography per enabled UI language, keyed by md5 of the biography translated; shown only while that hash matches the biography on screen.';
COMMENT ON TABLE person_translation_failures IS 'Biography translations that failed for the current text; retried after every other pending pair. Deleted on success.';
