-- The liked-titles term (F-236): a film high on the lists of films the viewer
-- liked (a language model's stored order of a film's neighbours, and its nearest
-- by embedding) gets up to this much added to its match, after the author term
-- (recommender/shared/likedLists.ts).
--
-- Films only: on held-out watches it found more of what people went on to watch,
-- while for shows there was too little viewing to tell. So there is no series
-- column. No model is called to compute it.
--
-- Ships ON at 0.06. 0 switches it off and leaves every score as before.
-- scoring_updated_at is not stamped: that would regenerate shows as well. Film
-- lists regenerate once through the activity gate's 'liked_rule' version
-- (recommender/gateCounts.ts).

ALTER TABLE recommendation_config
  ADD COLUMN IF NOT EXISTS movie_liked_weight NUMERIC(3,2) NOT NULL DEFAULT 0.06;

COMMENT ON COLUMN recommendation_config.movie_liked_weight IS
  'Lift added to the match of a film high on the lists of films the viewer liked (grows from 50 to 150 liked films). 0 disables.';
