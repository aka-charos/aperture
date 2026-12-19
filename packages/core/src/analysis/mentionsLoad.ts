/**
 * The stored mentions of one analysis that this viewer may see linked: the
 * read the analysis routes make before laying links (`./mentionLinks.ts`).
 *
 * Only a row read from the analysis as it stands counts (same text hash): a
 * rewritten analysis shows people links alone until the job reads it again. A
 * row read under an older prompt version still counts until it is read again,
 * down to OLDEST_SHOWN_PROMPT_VERSION. A surface two different things share is
 * dropped first (`unambiguousMentions`), before scope, so a mention this
 * viewer cannot open never lets another take its place.
 *
 * Which library copy a title links is decided HERE, per viewer, because the
 * row is shared by every viewer:
 *
 *  - a library title links the stored copy when the viewer may open it, else
 *    another copy of it (same TMDb id) they may, else TMDb's page for it, as
 *    for any title their libraries lack;
 *  - a TMDb title the library has gained since the analysis was read links
 *    the library copy the viewer may open, without waiting for the job;
 *  - a person links only when the viewer may open one of their titles.
 *
 * NEVER THROWS. A failed read returns no mentions and the panel keeps the
 * text and its people links.
 */

import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { EXTRACTION_PROMPT_VERSION, OLDEST_SHOWN_PROMPT_VERSION } from './mentionExtraction.js'
import { shownMentionsSql } from './mentionsPending.js'
import { unambiguousMentions, type VisibleMention } from './mentionLinks.js'
import type { MentionTarget, ResolvedMention, WorkMediaType } from './workResolution.js'

const logger = createChildLogger('analysis-mentions')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface OpenTitle {
  id: string
  tmdbId: number | null
  title: string
  year: number | null
}

/** What this viewer may open in `table`: the rows named by id, and every copy of the TMDb ids given. */
async function openInScope(
  table: 'movies' | 'series',
  ids: readonly string[],
  tmdbIds: readonly number[],
  scope: LibraryScope
): Promise<{ byId: Map<string, OpenTitle>; byTmdbId: Map<number, OpenTitle> }> {
  const byId = new Map<string, OpenTitle>()
  const byTmdbId = new Map<number, OpenTitle>()
  const wantedIds = [...new Set(ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))]
  const wantedTmdb = [...new Set(tmdbIds.filter((id) => Number.isInteger(id) && id > 0).map(String))]
  if (wantedIds.length === 0 && wantedTmdb.length === 0) return { byId, byTmdbId }
  const params: unknown[] = [wantedIds, wantedTmdb]
  const bind = (value: unknown) => {
    params.push(value)
    return `$${params.length}`
  }
  const rows = await query<{ id: string; tmdb_id: string | null; title: string; year: number | null }>(
    `SELECT t.id::text AS id, t.tmdb_id, t.title, t.year
       FROM ${table} t
      WHERE (t.id = ANY($1::uuid[]) OR t.tmdb_id = ANY($2::text[]))
        AND ${libraryScopeSql(scope, 't', bind)}
      ORDER BY t.created_at, t.id`,
    params
  )
  for (const row of rows.rows) {
    const tmdbId = row.tmdb_id != null ? Number.parseInt(row.tmdb_id, 10) : Number.NaN
    const open: OpenTitle = {
      id: row.id.toLowerCase(),
      tmdbId: Number.isInteger(tmdbId) ? tmdbId : null,
      title: row.title,
      year: row.year,
    }
    byId.set(open.id, open)
    if (open.tmdbId != null && !byTmdbId.has(open.tmdbId)) byTmdbId.set(open.tmdbId, open)
  }
  return { byId, byTmdbId }
}

const refParts = (ref: string): { mediaType: WorkMediaType; id: string } | null => {
  const match = /^(movie|series):(.+)$/.exec(ref)
  return match ? { mediaType: match[1] as WorkMediaType, id: match[2].toLowerCase() } : null
}

/** The mentions of this analysis, as read from its current text, linked for this viewer. */
export async function loadAnalysisMentions(
  mediaType: 'movie' | 'series',
  mediaId: string,
  scope: LibraryScope
): Promise<VisibleMention[]> {
  if (!UUID.test(mediaId)) return []
  try {
    const result = await query<{ mentions: ResolvedMention[] | null }>(
      `SELECT m.mentions
         FROM title_analysis_mentions m
         JOIN title_analysis ta ON ta.media_type = m.media_type AND ta.media_id = m.media_id
        WHERE m.media_type = $1 AND m.media_id = $2
          AND ${shownMentionsSql('$3::int', '$4::int')}`,
      [mediaType, mediaId, OLDEST_SHOWN_PROMPT_VERSION, EXTRACTION_PROMPT_VERSION]
    )
    const stored = unambiguousMentions(result.rows[0]?.mentions ?? [])
    if (stored.length === 0) return []

    const ids: Record<WorkMediaType, string[]> = { movie: [], series: [] }
    const tmdbIds: Record<WorkMediaType, number[]> = { movie: [], series: [] }
    for (const { target } of stored) {
      if (target.kind === 'title') {
        ids[target.mediaType].push(target.id)
        if (target.tmdbId != null) tmdbIds[target.mediaType].push(target.tmdbId)
      } else if (target.kind === 'external') {
        tmdbIds[target.mediaType].push(target.tmdbId)
      } else {
        for (const ref of target.refs) {
          const parts = refParts(ref)
          if (parts) ids[parts.mediaType].push(parts.id)
        }
      }
    }
    const [movies, series] = await Promise.all([
      openInScope('movies', ids.movie, tmdbIds.movie, scope),
      openInScope('series', ids.series, tmdbIds.series, scope),
    ])
    const open = (type: WorkMediaType) => (type === 'movie' ? movies : series)
    const asTitle = (type: WorkMediaType, row: OpenTitle): MentionTarget => ({
      kind: 'title',
      mediaType: type,
      id: row.id,
      label: row.title,
      year: row.year,
      ...(row.tmdbId != null ? { tmdbId: row.tmdbId } : {}),
    })

    return stored.flatMap((mention): VisibleMention[] => {
      const { target } = mention
      const linked = (to: MentionTarget) => [{ surface: mention.surface, target: to }]
      if (target.kind === 'title') {
        if (open(target.mediaType).byId.has(target.id.toLowerCase())) return linked(target)
        if (target.tmdbId == null) return []
        const copy = open(target.mediaType).byTmdbId.get(target.tmdbId)
        if (copy) return linked(asTitle(target.mediaType, copy))
        // Not in this viewer's libraries: TMDb's page, as for any title they lack.
        return linked({
          kind: 'external',
          mediaType: target.mediaType,
          tmdbId: target.tmdbId,
          label: target.label,
          year: target.year,
        })
      }
      if (target.kind === 'external') {
        const held = open(target.mediaType).byTmdbId.get(target.tmdbId)
        return linked(held ? asTitle(target.mediaType, held) : target)
      }
      const reachable = target.refs.some((ref) => {
        const parts = refParts(ref)
        return parts ? open(parts.mediaType).byId.has(parts.id) : false
      })
      return reachable ? linked(target) : []
    })
  } catch (err) {
    logger.warn(
      { err, mediaType, mediaId },
      'Could not read the mentions an analysis names; linking people only'
    )
    return []
  }
}
