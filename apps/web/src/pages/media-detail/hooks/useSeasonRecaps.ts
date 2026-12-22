import { useCallback, useEffect, useState } from 'react'

/** One season's recap as `GET /api/series/:id/recaps` sends it (core recaps/store.ts `SeasonRecap`). */
export interface SeasonRecap {
  season: number
  videoId: string
  title: string
  channelName: string
  lengthSeconds: number
  viewCount: number
  publishedAt: string
  englishCaptions: 'manual' | 'auto' | 'none'
  source: 'tmdb' | 'search'
  covers: { from: number; to: number }
  /** Decided by the API: shown behind a spoiler cover until the viewer lifts it. Never a reason to hide it. */
  covered: boolean
}

export interface SeasonRecapsState {
  bySeason: Map<number, SeasonRecap>
  /** Lift the covers up to `season` (saved for the viewer; lifted here even if the save fails). */
  reveal: (season: number) => void
  /** Report the season's recap as the wrong video; resolves to whether it was taken. The row stays until the page is read again. */
  report: (season: number, videoId: string) => Promise<boolean>
}

/**
 * The recaps the `find-season-recaps` job found for a show. Keyed by the
 * series id, so a dialog that swaps titles never shows the previous show's.
 * A failed read shows no recaps: they are an extra, never an error.
 */
export function useSeasonRecaps(seriesId: string | undefined): SeasonRecapsState {
  const [entry, setEntry] = useState<{ id: string; recaps: SeasonRecap[] } | null>(null)

  useEffect(() => {
    if (!seriesId) return
    const controller = new AbortController()
    fetch(`/api/series/${encodeURIComponent(seriesId)}/recaps`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ seasons: SeasonRecap[] }>) : { seasons: [] }))
      .then((body) => {
        if (!controller.signal.aborted) setEntry({ id: seriesId, recaps: body.seasons ?? [] })
      })
      .catch(() => {
        if (!controller.signal.aborted) setEntry({ id: seriesId, recaps: [] })
      })
    return () => controller.abort()
  }, [seriesId])

  const recaps = entry && entry.id === seriesId ? entry.recaps : []

  const reveal = useCallback(
    (season: number) => {
      if (!seriesId) return
      setEntry((current) =>
        current && current.id === seriesId
          ? {
              ...current,
              recaps: current.recaps.map((r) => (r.season <= season ? { ...r, covered: false } : r)),
            }
          : current
      )
      // An assumed (read-only) session is refused here; the cover still lifts for this visit.
      void fetch(`/api/series/${encodeURIComponent(seriesId)}/recaps/reveal`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ season }),
      }).catch(() => {})
    },
    [seriesId]
  )

  const report = useCallback(
    async (season: number, videoId: string) => {
      if (!seriesId) return false
      try {
        const r = await fetch(`/api/series/${encodeURIComponent(seriesId)}/recaps/${season}/report`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId }),
        })
        if (!r.ok) return false
        // The row says so in place; the next read of the page has the video gone.
        const body = (await r.json()) as { reported?: boolean }
        return body.reported === true
      } catch {
        return false
      }
    },
    [seriesId]
  )

  return { bySeason: new Map(recaps.map((r) => [r.season, r])), reveal, report }
}
