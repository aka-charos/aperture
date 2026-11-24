-- Novelty off for movies (F-205), by the operator's decision. Series keep it.
--
-- Novelty scores a title by how far its genres sit from what the viewer
-- watches. Configured at 0.10 it claimed 8% of the movie blend, but the weight
-- correction (effectiveBlendWeights) is measured over the whole pool, and at
-- the top of the pool normalizeSimilarity compresses similarity: among each
-- viewer's 200 best-scored films novelty carried 18-33% of the separation, and
-- removing it changed 6-19 of each viewer's 25 movie picks. On held-out
-- watches the movie blend without it predicted better (figures in
-- docs/aperture-forensics.md, F-205). For series the same test went the other
-- way, so series_novelty_weight is left as it is.
--
-- Written unconditionally: this instance has one operator and they asked.
-- The slider still works; raising it again restores the term exactly. The
-- movie column default follows, so a fresh install and the admin Reset agree
-- with lib/recommendationConfig.ts.

-- Viewers with their own weights first, while the admin's old value is still
-- there to compare with. Until this change the custom-weights card saved all
-- four weights on the first slider move, so a viewer who never touched
-- novelty holds the admin's value from that day and would keep it through
-- the change below. Where it still equals the admin's value it is dropped, so
-- that viewer follows the default to 0; a value the viewer set differently is
-- theirs and stays. updated_at moves for them, which the activity gate reads,
-- as their picks change too. CASE, not AND: Postgres may evaluate the cast
-- before the type test.
UPDATE user_preferences up
   SET settings = up.settings #- '{algorithmSettings,movie,noveltyWeight}',
       updated_at = NOW()
  FROM recommendation_config rc
 WHERE rc.id = 1
   AND CASE
         WHEN jsonb_typeof(up.settings #> '{algorithmSettings,movie,noveltyWeight}') = 'number'
         THEN round((up.settings #>> '{algorithmSettings,movie,noveltyWeight}')::numeric, 4)
              = round(rc.movie_novelty_weight, 4)
         ELSE false
       END;

UPDATE recommendation_config SET movie_novelty_weight = 0 WHERE id = 1;

ALTER TABLE recommendation_config ALTER COLUMN movie_novelty_weight SET DEFAULT 0;

-- Changing what gets recommended invalidates the activity gate, as a slider
-- edit would (lib/recommendationConfig.ts SCORING_FIELDS).
UPDATE recommendation_config SET scoring_updated_at = NOW() WHERE id = 1;
