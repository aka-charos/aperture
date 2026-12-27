-- "Which analyses name this title": Next from here lists the titles critics tie
-- to the one it starts from, both ways round (core nextFromHere/criticsLoad.ts,
-- F-232). jsonb_path_ops serves the one operator used there, `mentions @> …`.
CREATE INDEX IF NOT EXISTS idx_title_analysis_mentions_targets
  ON title_analysis_mentions USING GIN (mentions jsonb_path_ops);
