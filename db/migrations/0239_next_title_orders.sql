-- What a language model put closest to a title, from the library titles nearest
-- to it by embedding (Next from here, F-228). One row per title, shared by
-- every viewer: what a viewer has seen and which libraries they may open are
-- applied when the page is read (core nextFromHere/).
--
-- `picks` holds title refs ('movie:<uuid>' or 'series:<uuid>'), closest first.
-- NULL picks with a `failed_at` is a title the model could not answer for,
-- tried again after a wait; a failed re-ask keeps the picks it already had.
--
-- `ordered_at` is when the candidates were READ, not when the answer was
-- stored. `first_offered_at` is when a title could first be one of them (in an
-- enabled library, embedded, in the credits index), noted before every run, so
-- every such title has a row, asked or not. A title first offered after another
-- was ordered was never compared with it: it may join that list by its own
-- order (modelOrder.ts), or keeps its place by similarity until it has one.
--
-- No foreign key, as on title_analysis: media_id is movies.id OR series.id. The
-- job removes the rows of titles the library no longer holds.

CREATE TABLE IF NOT EXISTS next_title_orders (
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'series')),
  media_id UUID NOT NULL,
  picks TEXT[],
  -- What answered, for the console's counts: 'provider:model' for the job, the
  -- name given at import otherwise.
  model TEXT,
  ordered_at TIMESTAMPTZ,
  first_offered_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  failure TEXT,
  PRIMARY KEY (media_type, media_id),
  CHECK (picks IS NULL OR ordered_at IS NOT NULL)
);

COMMENT ON TABLE next_title_orders IS
  'Per title, the library titles a language model put closest to it, closest first (core nextFromHere/orderStore.ts). Shared by every viewer; scope and seen titles are applied on read.';

-- "Which newer titles name this one": how an arrival joins older lists.
CREATE INDEX IF NOT EXISTS idx_next_title_orders_picks ON next_title_orders USING GIN (picks);
