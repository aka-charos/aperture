-- Migration: 0234_channels_explain_picks
-- Description: Per-channel switch for the model-written "why it fits" line on each preview pick

ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS explain_picks BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN channels.explain_picks IS 'When true, a preview asks the writing model for a one-line reason per generated pick (one call per eight picks). Off skips those calls, so the preview is quicker and cheaper. Defaults to true: every preview wrote reasons before the switch existed';
