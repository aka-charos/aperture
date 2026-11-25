-- Store the raw taste-dispersion distance beside the rescaled score (F-208).
--
-- `dispersion` is the weighted mean cosine distance from a viewer's heaviest
-- titles to their centroid, rescaled over a fixed window and clamped to [0,1].
-- On centred profiles that window saturates: every viewer with 400 or more
-- titles reads exactly 1, so a later measurement (once title analysis enters
-- the embeddings) could not tell them apart. The raw distance is already
-- computed on every build; this keeps it.
--
-- Nullable, no backfill: rows written before this change have no raw value,
-- and the next profile rebuild (or `rebuild-taste-profiles`) fills it. Nothing
-- reads either column for scoring.

ALTER TABLE user_taste_clusters ADD COLUMN IF NOT EXISTS raw_dispersion NUMERIC;

COMMENT ON COLUMN user_taste_clusters.dispersion IS
  'Rescaled taste-dispersion score in [0,1] (DISPERSION_RAW_FLOOR/SPAN window, clamped). Stored for measurement; read by nothing (F-208).';
COMMENT ON COLUMN user_taste_clusters.raw_dispersion IS
  'Raw weighted mean cosine distance to the centroid, before rescaling. NULL on rows written before 0230.';
