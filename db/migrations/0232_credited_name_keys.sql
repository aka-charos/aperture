-- Migration: 0232_credited_name_keys
-- Description: Every name a title credits, lowercased, in one stored array with
-- a GIN index, so a person page finds its titles without reading every cast.
--
-- The person page matched a name against each row's cast JSON and its five
-- crew arrays with lower() = lower(). No index serves that, so every visit read
-- and unpacked the cast of every film, a few dozen names each: seconds on a
-- production library before any TMDb call, for a page that showed nothing until
-- it finished. Against this column the same match is an index lookup (a few
-- milliseconds) and finds the same titles (F-214).
--
-- aperture_credited_name_keys() is the one definition of "a name this title
-- credits": the cast's names and every name in the arrays it is given, each
-- through lower() (what the page compares with, so a person is one person
-- whatever case a credit was stored in), blanks dropped, duplicates removed.
-- Callers compare with `credited_name_keys @> ARRAY[lower($1)]`
-- (core discover/personNameMatch.ts).
--
-- WHICH COLUMNS. Every column the page reads a credit from: a film's cast,
-- directors, writers, cinematographers, composers and editors; a show's cast,
-- directors, writers and TMDb creators. A credit kind added to the page joins
-- the expression here, in a new migration, or its people find nothing
-- (personNameMatch.test.ts reads this file against the route's columns).
--
-- WHY IT IS STORED. Folding the names costs as much as comparing them, and a
-- generated column is recomputed by Postgres whenever a credit changes, so no
-- sync path can forget it (as 0178 did for title search keys). `||` on two
-- arrays treats a NULL as empty; a cast that is not a JSON array reads as none.
--
-- WHY EVERYTHING IS pg_catalog-QUALIFIED. A function behind a generated column
-- is re-run when a plain pg_dump (what backups here are) restores the table,
-- and that restore runs with an empty search_path.

CREATE OR REPLACE FUNCTION aperture_credited_name_keys(p_cast jsonb, p_names text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $body$
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT keys.k), '{}'::text[])
  FROM (
    SELECT pg_catalog.lower(credit ->> 'name') AS k
    FROM pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(p_cast) = 'array' THEN p_cast ELSE '[]'::jsonb END
    ) AS credit
    UNION ALL
    SELECT pg_catalog.lower(n) FROM pg_catalog.unnest(p_names) AS n
  ) AS keys
  WHERE keys.k IS NOT NULL AND keys.k <> ''
$body$;

COMMENT ON FUNCTION aperture_credited_name_keys(jsonb, text[]) IS
  'Every name a title credits (cast names plus the given arrays), lowercased, blanks dropped, distinct';

ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS credited_name_keys text[]
    GENERATED ALWAYS AS (
      aperture_credited_name_keys(actors, directors || writers || cinematographers || composers || editors)
    ) STORED;

ALTER TABLE series
  ADD COLUMN IF NOT EXISTS credited_name_keys text[]
    GENERATED ALWAYS AS (
      aperture_credited_name_keys(actors, directors || writers || tmdb_creators)
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_movies_credited_name_keys
  ON movies USING GIN (credited_name_keys);
CREATE INDEX IF NOT EXISTS idx_series_credited_name_keys
  ON series USING GIN (credited_name_keys);
