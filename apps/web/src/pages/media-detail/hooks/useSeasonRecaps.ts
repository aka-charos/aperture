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
  /** Someone reported it as the wrong video and an admin hasn't ruled: covered for everyone, with a label saying so. */
  reported: boolean
  /** This viewer is one of the reporters, so they may withdraw it. */
  reportedByYou: boolean
}

/** Why a viewer says the recap is wrong (core recaps/reportRules.ts `RECAP_REPORT_REASONS`). */
export const RECAP_REPORT_REASONS = ['wrongSeason', 'wrongShow', 'notRecap', 'unavailable', 'other'] as const
export type RecapReportReason = (typeof RECAP_REPORT_REASONS)[number]
/** The longest note the API keeps (core `RECAP_REPORT_NOTE_MAX`). */
export const RECAP_REPORT_NOTE_MAX = 300

export interface SeasonRecapsState {
  bySeason: Map<number, SeasonRecap>
  /** Lift the covers up to `season` (saved for the viewer; lifted here even if the save fails). */
  reveal: (season: number) => void
  /** Report the season's recap as the wrong video, for an admin to rule on; resolves to whether it was taken. */
  report: (season: number, videoId: string, reason: RecapReportReason, note: string) => Promise<boolean>
  /** Take back this viewer's own open report; resolves to whether it was withdrawn. */
  withdraw: (season: number, videoId: string) => Promise<boolean>
}

/**
 * The recaps the `find-season-recaps` job found for a show. Keyed by the
 * series id, so a dialog that swaps titles never shows the previous show's.
 * A failed read shows no recaps: they are an extra, never an error.
 */
export function useSeasonRecaps(seriesId: string | undefined): SeasonRecapsState {
  const [entry, setEntry] = useState<{ id: string; recaps: SeasonRecap[] } | null>(null)
  // Bumped to read the recaps again (after a withdrawal: whether the cover stays is the API's call).
  const [readCount, setReadCount] = useState(0)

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
  }, [seriesId, readCount])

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

  /** Mark one season's recap reported in place, after the API took the report. */
  const markReported = useCallback(
    (season: number) => {
      setEntry((current) =>
        current && current.id === seriesId
          ? {
              ...current,
              recaps: current.recaps.map((r) =>
                r.season === season ? { ...r, reported: true, reportedByYou: true, covered: true } : r
              ),
            }
          : current
      )
    },
    [seriesId]
  )

  const report = useCallback(
    async (season: number, videoId: string, reason: RecapReportReason, note: string) => {
      if (!seriesId) return false
      try {
        const r = await fetch(`/api/series/${encodeURIComponent(seriesId)}/recaps/${season}/report`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId, reason, note: note.trim() || undefined }),
        })
        if (!r.ok) return false
        const body = (await r.json()) as { reported?: boolean }
        if (body.reported !== true) return false
        markReported(season)
        return true
      } catch {
        return false
      }
    },
    [seriesId, markReported]
  )

  const withdraw = useCallback(
    async (season: number, videoId: string) => {
      if (!seriesId) return false
      try {
        const r = await fetch(
          `/api/series/${encodeURIComponent(seriesId)}/recaps/${season}/report?videoId=${encodeURIComponent(videoId)}`,
          { method: 'DELETE', credentials: 'include' }
        )
        if (!r.ok) return false
        const body = (await r.json()) as { withdrawn?: boolean }
        if (body.withdrawn !== true) return false
        // Others may have reported it too, and the cover is the API's to decide: read again.
        setReadCount((n) => n + 1)
        return true
      } catch {
        return false
      }
    },
    [seriesId]
  )

  return { bySeason: new Map(recaps.map((r) => [r.season, r])), reveal, report, withdraw }
}
