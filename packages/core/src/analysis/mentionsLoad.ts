/**
 * The stored mentions of one analysis that this viewer may see linked: the
 * read the analysis routes make before laying links (`./mentionLinks.ts`).
 *
 * Only a row read from the analysis as it stands counts (same text hash): a
 * rewritten analysis shows people links alone until the job reads it again.
 * Scope is applied here because the row is shared by every viewer: a library
 * title they may not open, or a person none of whose titles they may, links
 * nothing. A title the library lacks (a TMDb title) is public and always
 * shows.
 *
 * NEVER THROWS. A failed read returns no mentions and the panel keeps the
 * text and its people links.
 */

import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { analysisSourceSql } from '../translation/pending.js'
import type { VisibleMention } from './mentionLinks.js'
import type { MentionTarget, ResolvedMention, WorkMediaType } from './workResolution.js'

const logger = createChildLogger('analysis-mentions')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The ids of `ids` in `table` this viewer may open. */
async function inScope(
  table: 'movies' | 'series',
  ids: readonly string[],
  scope: LibraryScope
): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)))]
  if (wanted.length === 0) return new Set()
  const params: unknown[] = [wanted]
  const bind = (value: unknown) => {
    params.push(value)
    return `$${params.length}`
  }
  const rows = await query<{ id: string }>(
    `SELECT t.id::text AS id FROM ${table} t WHERE t.id = ANY($1::uuid[]) AND ${libraryScopeSql(scope, 't', bind)}`,
    params
  )
  return new Set(rows.rows.map((row) => row.id.toLowerCase()))
}

const refParts = (ref: string): { mediaType: WorkMediaType; id: string } | null => {
  const match = /^(movie|series):(.+)$/.exec(ref)
  return match ? { mediaType: match[1] as WorkMediaType, id: match[2].toLowerCase() } : null
}

/** The mentions of this analysis, as read from its current text, that this viewer may open. */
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
          AND m.source_hash = md5(${analysisSourceSql('ta')})`,
      [mediaType, mediaId]
    )
    const stored = (result.rows[0]?.mentions ?? []).filter(
      (mention): mention is ResolvedMention & { target: MentionTarget } =>
        Boolean(mention?.target && mention.surface)
    )
    if (stored.length === 0) return []

    const wanted: Record<WorkMediaType, string[]> = { movie: [], series: [] }
    for (const { target } of stored) {
      if (target.kind === 'title') wanted[target.mediaType].push(target.id)
      if (target.kind === 'person') {
        for (const ref of target.refs) {
          const parts = refParts(ref)
          if (parts) wanted[parts.mediaType].push(parts.id)
        }
      }
    }
    const [movies, series] = await Promise.all([
      inScope('movies', wanted.movie, scope),
      inScope('series', wanted.series, scope),
    ])
    const open = (mediaType: WorkMediaType, id: string) =>
      (mediaType === 'movie' ? movies : series).has(id.toLowerCase())

    return stored.flatMap((mention) => {
      const { target } = mention
      if (target.kind === 'title' && !open(target.mediaType, target.id)) return []
      if (target.kind === 'person') {
        const reachable = target.refs.some((ref) => {
          const parts = refParts(ref)
          return parts ? open(parts.mediaType, parts.id) : false
        })
        if (!reachable) return []
      }
      return [{ surface: mention.surface, target }]
    })
  } catch (err) {
    logger.warn(
      { err, mediaType, mediaId },
      'Could not read the mentions an analysis names; linking people only'
    )
    return []
  }
}
