-- The author term (F-202): a candidate by a director (films) or creator (shows)
-- whose work the viewer keeps finishing gets `weight x min(1, liked / 3)` added
-- to its match, after the preference nudge, never past 1
-- (recommender/shared/authorAffinity.ts).
--
-- The taste vector already carries directors through the canonical text, but
-- averaged over hundreds of titles the signal is too faint to rank: unwatched
-- films by a director a viewer finished three times sat 16-35% of the way down
-- their pool. 0.06 was measured neutral-to-better on held-out watches while
-- doubling those titles in the top 25 (figures in docs/aperture-forensics.md,
-- F-202).
--
-- Ships ON at 0.06, unlike era and acclaimed slots, by the operator's decision.
-- 0 switches it off and leaves every score exactly as before.

ALTER TABLE recommendation_config
  ADD COLUMN IF NOT EXISTS movie_author_weight  NUMERIC(3,2) NOT NULL DEFAULT 0.06,
  ADD COLUMN IF NOT EXISTS series_author_weight NUMERIC(3,2) NOT NULL DEFAULT 0.06;

COMMENT ON COLUMN recommendation_config.movie_author_weight IS
  'Lift added to the match of a film by a director the viewer keeps finishing (full at 3 liked films). 0 disables.';
COMMENT ON COLUMN recommendation_config.series_author_weight IS
  'Lift added to the match of a show by a creator the viewer keeps finishing (full at 3 liked shows). 0 disables.';

-- Changing what gets recommended invalidates the activity gate, as a slider
-- edit would (lib/recommendationConfig.ts SCORING_FIELDS).
UPDATE recommendation_config SET scoring_updated_at = NOW() WHERE id = 1;
