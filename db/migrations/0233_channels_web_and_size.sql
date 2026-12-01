-- Migration: 0233_channels_web_and_size
-- Description: Per-channel web search switch and list size range for playlists and collections

ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS web_expand BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_items INTEGER,
  ADD COLUMN IF NOT EXISTS max_items INTEGER;

COMMENT ON COLUMN channels.web_expand IS 'When true, a generate also searches the web (Google grounding and fastCRW) for titles like the seeds and keeps the ones the library holds. Defaults to true: every generate did this before the switch existed';
COMMENT ON COLUMN channels.min_items IS 'Fewest titles the generated list should hold, seeds not counted. NULL = the default (core channels/listSize.ts). A preview that finds fewer says so';
COMMENT ON COLUMN channels.max_items IS 'Most titles the generated list may hold, seeds not counted. Web picks fill first, embedding picks fill the rest. NULL = the default (core channels/listSize.ts)';
