/**
 * TMDb title search and a title's makers, for the analysis mentions job
 * (core analysis/mentionsJob.ts): a work an analysis names that the library
 * lacks still links to TMDb's page for it, once its maker matches.
 *
 * Through `tmdbLookup`, so a failed call is a failure ("ask again later") and
 * never "TMDb has none": the job keeps such a mention for its next run.
 */

import { tmdbLookup, type TmdbLookup } from './client.js'

export interface TmdbTitleResult {
  tmdbId: number
  title: string
  originalTitle: string | null
  year: number | null
}

interface SearchResponse {
  results?: Array<{
    id: number
    title?: string
    name?: string
    original_title?: string
    original_name?: string
    release_date?: string
    first_air_date?: string
  }>
}

const yearOf = (date: string | undefined): number | null => {
  const year = Number.parseInt(String(date ?? '').slice(0, 4), 10)
  return Number.isInteger(year) ? year : null
}

/** TMDb's best matches for a title, by year when given (a year off by one still finds it: searched again without). */
export async function searchTmdbTitles(
  mediaType: 'movie' | 'series',
  name: string,
  year: number | null,
  limit = 5
): Promise<TmdbLookup<TmdbTitleResult[]>> {
  const path = mediaType === 'movie' ? 'movie' : 'tv'
  const yearParam = mediaType === 'movie' ? 'primary_release_year' : 'first_air_date_year'
  const ask = (withYear: boolean) =>
    tmdbLookup<SearchResponse>(
      `/search/${path}?query=${encodeURIComponent(name)}${withYear && year != null ? `&${yearParam}=${year}` : ''}`
    )
  let answer = await ask(true)
  if (answer.status === 'ok' && (answer.data.results ?? []).length === 0 && year != null)
    answer = await ask(false)
  if (answer.status !== 'ok') return answer
  return {
    status: 'ok',
    data: (answer.data.results ?? []).slice(0, limit).map((r) => ({
      tmdbId: r.id,
      title: (mediaType === 'movie' ? r.title : r.name) ?? '',
      originalTitle: (mediaType === 'movie' ? r.original_title : r.original_name) ?? null,
      year: yearOf(mediaType === 'movie' ? r.release_date : r.first_air_date),
    })),
  }
}

/**
 * A film's directors or a show's creators on TMDb: `ok` with the names ([] when
 * it lists none), `not_found` when TMDb has no such title (withdrawn since the
 * search listed it: not a candidate, and nothing to ask again), `failed` when
 * TMDb could not be asked.
 */
export async function tmdbTitleMakers(
  mediaType: 'movie' | 'series',
  tmdbId: number
): Promise<TmdbLookup<string[]>> {
  if (mediaType === 'movie') {
    const credits = await tmdbLookup<{ crew?: Array<{ job?: string; name?: string }> }>(
      `/movie/${tmdbId}/credits`
    )
    if (credits.status !== 'ok') return credits
    return {
      status: 'ok',
      data: (credits.data.crew ?? []).filter((c) => c.job === 'Director' && c.name).map((c) => c.name!),
    }
  }
  const details = await tmdbLookup<{ created_by?: Array<{ name?: string }> }>(`/tv/${tmdbId}`)
  if (details.status !== 'ok') return details
  return { status: 'ok', data: (details.data.created_by ?? []).filter((c) => c.name).map((c) => c.name!) }
}
