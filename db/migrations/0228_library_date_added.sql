-- When the media server added each title to its library (Emby/Jellyfin
-- `DateCreated`), shown on the title page as "Added".
--
-- Deliberately not `created_at`: that is when Aperture first saw the row, so a
-- first import dates the whole library to one afternoon. NULL until the next
-- library sync reads the server's date; nothing falls back to `created_at`.
--
-- Series also get the folder `path` movies already store (the media server's
-- `Path` on the Series item), shown to admins only.

ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS date_added TIMESTAMPTZ;

ALTER TABLE series
  ADD COLUMN IF NOT EXISTS date_added TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS path TEXT;

COMMENT ON COLUMN movies.date_added IS
  'When the media server added the item to its library (DateCreated); NULL = not read yet';
COMMENT ON COLUMN series.date_added IS
  'When the media server added the series to its library (DateCreated); NULL = not read yet';
COMMENT ON COLUMN series.path IS
  'The series folder on the media server (Path); shown to admins only';
