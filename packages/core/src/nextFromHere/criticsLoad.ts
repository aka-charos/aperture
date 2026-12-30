/**
 * The reads behind "What critics connect" (`./critics.ts` decides what counts):
 * the start's own analysis with the works it names, and every analysis that
 * names the start, in one query (GIN index, `0240`). Only mentions read from
 * the analysis as it stands count, as on the analysis panel
 * (`shownMentionsSql`), and a surface two things share ties nothing.
 *
 * NEVER THROWS: the rest of the page does not depend on it.
 */

import { isValidAppLocale } from '../lib/locales.js'
import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { resolveEffectiveUiLanguage } from '../lib/userSettings.js'
import { EXTRACTION_PROMPT_VERSION, OLDEST_SHOWN_PROMPT_VERSION } from '../analysis/mentionExtraction.js'
import { unambiguousMentions } from '../analysis/mentionLinks.js'
import { shownMentionsSql } from '../analysis/mentionsPending.js'
import type { ParagraphMap } from '../analysis/paragraphMap.js'
import { charactersSql } from '../analysis/personLinksLoad.js'
import type { MentionTarget, ResolvedMention } from '../analysis/workResolution.js'
import { getTranslationConfig } from '../translation/client.js'
import { analysisTranslationJoinSql } from '../translation/pending.js'
import type { TrailView } from '../trails/graph.js'
import { formatTitleRef, roleBit } from '../trails/rules.js'
import { criticSentence, pickCritics, type CriticLink } from './critics.js'
import { similaritiesTo } from './closeness.js'

const logger = createChildLogger('next-from-here')

/** Analyses naming the start read at most, newest first: a famous film is named by hundreds. */
const NAMED_BY_READ = 80

const MAKER_MASK = roleBit('director') | roleBit('creator')

interface Row {
  media_type: 'movie' | 'series'
  id: string
  own: boolean
  mentions: ResolvedMention[]
  analysis: string
  paragraph_map: ParagraphMap | null
  translation: string | null
  characters: string[] | null
}

type WorkTarget = Exclude<MentionTarget, { kind: 'person' }>

const tableOf = (type: 'movie' | 'series') => (type === 'movie' ? 'movies' : 'series')

/** What two titles have in common: the people on both, and whether that already has a row of its own. */
export function sharedCredits(view: TrailView, a: number, b: number): { people: string[]; ownRow: boolean } {
  const { titleEntities, titleMasks, entities } = view.index
  const masks = new Map<number, number>()
  titleEntities[a].forEach((entity, i) => masks.set(entity, titleMasks[a][i]))
  const people: string[] = []
  let ownRow = false
  titleEntities[b].forEach((entity, i) => {
    const mask = masks.get(entity)
    if (mask === undefined) return
    const { kind, name } = entities[entity]
    if (kind === 'franchise') ownRow = true
    if (kind !== 'person') return
    people.push(name)
    if (mask & MAKER_MASK && titleMasks[b][i] & MAKER_MASK) ownRow = true
  })
  return { people, ownRow }
}

/** TMDb ids to the library titles holding them, for works the stored link does not name by library id. */
async function heldByTmdbId(targets: readonly WorkTarget[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  await Promise.all(
    (['movie', 'series'] as const).map(async (type) => {
      const ids = targets.flatMap((t) => (t.mediaType === type && t.tmdbId != null ? [String(t.tmdbId)] : []))
      if (ids.length === 0) return
      const rows = await query<{ id: string; tmdb_id: string }>(
        `SELECT id::text AS id, tmdb_id FROM ${tableOf(type)} WHERE tmdb_id = ANY($1::text[]) ORDER BY created_at, id`,
        [[...new Set(ids)]]
      )
      for (const row of rows.rows) {
        const key = `${type}:${row.tmdb_id}`
        out.set(key, [...(out.get(key) ?? []), formatTitleRef({ type, id: row.id })])
      }
    })
  )
  return out
}

export async function loadCritics(
  view: TrailView,
  start: number,
  viewer: { userId: string; language?: string | null },
  seen: (title: number) => boolean,
  exclude: (title: number) => boolean
): Promise<Array<CriticLink & { seen: boolean }>> {
  const { index } = view
  const startWork = index.workOf[start]
  const { type } = index.titles[start]
  const copies = [...new Set([start, ...(index.copies.get(startWork) ?? [])])]
  try {
    const ids = copies.map((title) => index.titles[title].id)
    const [config, language, tmdb] = await Promise.all([
      getTranslationConfig(),
      isValidAppLocale(viewer.language) ? viewer.language : resolveEffectiveUiLanguage(viewer.userId),
      query<{ tmdb_id: string }>(
        `SELECT DISTINCT tmdb_id FROM ${tableOf(type)} WHERE id = ANY($1::uuid[]) AND tmdb_id IS NOT NULL`,
        [ids]
      ),
    ])
    const tmdbIds = tmdb.rows.map((row) => Number(row.tmdb_id)).filter(Number.isInteger)
    // One containment pattern for each way a stored link can name the start.
    const patterns = [
      ...ids.map((id) => [{ target: { kind: 'title', mediaType: type, id } }]),
      ...tmdbIds.map((tmdbId) => [{ target: { mediaType: type, tmdbId } }]),
    ].map((pattern) => JSON.stringify(pattern))
    const shown = shownMentionsSql('$3::int', '$4::int')
    const own = `(m.media_type = $1 AND m.media_id = ANY($2::uuid[]))`
    const names = patterns.map((_, i) => `m.mentions @> $${i + 7}::jsonb`).join(' OR ')
    const rows = await query<Row>(
      `SELECT m.media_type, m.media_id::text AS id, ${own} AS own, m.mentions, ta.analysis, ta.paragraph_map,
              tt.translated_text AS translation,
              ${charactersSql('ta')} AS characters
         FROM title_analysis_mentions m
         JOIN title_analysis ta ON ta.media_type = m.media_type AND ta.media_id = m.media_id
         ${analysisTranslationJoinSql('$5', '$6')}
        WHERE (${own} OR ${names}) AND ${shown}
        ORDER BY own DESC, ta.analyzed_at DESC
        LIMIT ${NAMED_BY_READ + copies.length}`,
      [type, ids, OLDEST_SHOWN_PROMPT_VERSION, EXTRACTION_PROMPT_VERSION, language, config.sourceLanguage, ...patterns]
    )

    const works = (row: Row) =>
      unambiguousMentions(row.mentions ?? []).flatMap(({ surface, target }) =>
        target.kind === 'person' ? [] : [{ surface, target }]
      )
    const text = (row: Row) => ({
      analysis: row.analysis,
      paragraphMap: row.paragraph_map,
      translation: row.translation,
      characters: row.characters ?? [],
      titles: (row.mentions ?? []).filter(({ kind }) => kind !== 'person').map(({ surface }) => surface),
    })
    /** The copy of a work this viewer may open, when it can be listed here at all. */
    const openCopy = (named: number | undefined): number | null => {
      if (named === undefined || index.workOf[named] === startWork) return null
      const copy = [named, ...(index.copies.get(index.workOf[named]) ?? [])].find((title) => view.allowed[title])
      return copy === undefined || exclude(copy) ? null : copy
    }
    const link = (row: Row, surface: string, title: number, source: CriticLink['source']): CriticLink[] => {
      const { people, ownRow } = sharedCredits(view, start, title)
      const sentence = ownRow ? null : criticSentence(text(row), surface, people)
      return sentence ? [{ title, sentence, source }] : []
    }

    const ownRow = rows.rows.find((row) => row.own)
    const ownWorks = ownRow ? works(ownRow) : []
    const held = await heldByTmdbId(ownWorks.map(({ target }) => target))
    const fromStart = ownRow
      ? ownWorks.flatMap(({ surface, target }) => {
          const refs = [
            ...(target.kind === 'title' ? [formatTitleRef({ type: target.mediaType, id: target.id })] : []),
            ...(held.get(`${target.mediaType}:${target.tmdbId}`) ?? []),
          ]
          const title = refs.map((ref) => openCopy(index.byRef.get(ref))).find((copy) => copy != null)
          return title == null ? [] : link(ownRow, surface, title, 'start')
        })
      : []

    const startIds = new Set(ids)
    const namesStart = (target: WorkTarget) =>
      target.mediaType === type &&
      ((target.kind === 'title' && startIds.has(target.id)) ||
        (target.tmdbId != null && tmdbIds.includes(target.tmdbId)))
    const fromOthers = rows.rows.flatMap((row) => {
      if (row.own) return []
      const title = openCopy(index.byRef.get(formatTitleRef({ type: row.media_type, id: row.id })))
      if (title == null) return []
      return works(row)
        .filter(({ target }) => namesStart(target))
        .flatMap(({ surface }) => link(row, surface, title, 'title'))
        .slice(0, 1)
    })
    // The start's own analysis speaks in its own order; the others, the closest title first.
    const similarity = new Map(
      (await similaritiesTo(view, start, fromOthers.map(({ title }) => title))).map((n) => [n.title, n.similarity])
    )
    fromOthers.sort((a, b) => (similarity.get(b.title) ?? -1) - (similarity.get(a.title) ?? -1))
    return pickCritics([...fromStart, ...fromOthers], (title) => index.workOf[title], seen)
  } catch (err) {
    logger.warn({ err, ref: formatTitleRef(index.titles[start]) }, 'Next from here: could not read what critics connect')
    return []
  }
}
