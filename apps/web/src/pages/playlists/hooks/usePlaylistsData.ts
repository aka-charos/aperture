import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  Channel,
  MediaSummary,
  MediaType,
  Movie,
  PlaylistItem,
  PreviewItem,
  PreviewMeta,
  ChannelOptions,
  FormData,
  SnackbarState,
  GraphPlaylist,
  GraphPlaylistItem,
} from '../types'

const initialFormData: FormData = {
  name: '',
  description: '',
  genreFilters: [],
  textPreferences: '',
  exampleMovies: [],
  exampleSeries: [],
  mediaTypes: ['movie'],
  includeSeeds: false,
  webExpand: true,
  explainPicks: true,
  minItems: '',
  maxItems: '',
}

/** How often the page asks whether a preview is ready, and how long it keeps asking. */
const PREVIEW_POLL_MS = 2000
const PREVIEW_GIVE_UP_MS = 15 * 60_000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A preview answer from the server: the list so far or final, with what it decided. */
type PreviewResponse = { items?: PreviewItem[]; reasonsPending?: boolean } & Partial<PreviewMeta>

/** One build being followed: its server id once known, and the list published so far. */
interface PreviewBuild {
  token: number
  previewId: string | null
  latest: PreviewResponse | null
}

/** A size field as typed: empty = the default (null); anything else is sent as a number. */
function sizeValue(text: string): number | null {
  const trimmed = text.trim()
  return trimmed === '' ? null : Number(trimmed)
}

export function usePlaylistsData(outputType: 'playlist' | 'collection' = 'playlist') {
  // User-facing noun for the (non-i18n) snackbar/error strings below. The components are
  // i18n-namespaced separately; these transient toasts just swap the word.
  const noun = outputType === 'collection' ? 'Collection' : 'Playlist'
  const { t } = useTranslation()
  const ns = outputType === 'collection' ? 'collections' : 'playlists'
  const [channels, setChannels] = useState<Channel[]>([])
  const [channelOptions, setChannelOptions] = useState<ChannelOptions | null>(null)
  const [graphPlaylists, setGraphPlaylists] = useState<GraphPlaylist[]>([])
  // Decided by the API; false until it answers, so the control never flashes on and off.
  const [homeSectionsAvailable, setHomeSectionsAvailable] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null)
  const [formData, setFormData] = useState<FormData>(initialFormData)

  // Genres state
  const [availableGenres, setAvailableGenres] = useState<string[]>([])
  const [loadingGenres, setLoadingGenres] = useState(false)

  // Generation state. A generate is a two-step flow: build the list, show it, then write the
  // approved set to the media server — so nothing lands in the library unseen.
  // Channels with a build or a write in flight (several builds may run at once, each in the
  // background once its preview is closed).
  const [generatingChannelIds, setGeneratingChannelIds] = useState<ReadonlySet<string>>(new Set())
  const [previewChannel, setPreviewChannel] = useState<Channel | null>(null)
  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([])
  const [previewMeta, setPreviewMeta] = useState<PreviewMeta | null>(null)
  // Preview item ids (provider ids) whose seed change is being saved.
  const [seedBusyIds, setSeedBusyIds] = useState<Set<string>>(new Set())
  // The builds in flight, one per channel, each with the list the server has published so far.
  // A poll whose entry was replaced or dropped stops and drops its answer.
  const buildsRef = useRef(new Map<string, PreviewBuild>())
  const buildTokens = useRef(0)
  const unmountedRef = useRef(false)
  // Which channel's preview is on screen (null = closed), and which build's list it shows.
  const openPreviewRef = useRef<string | null>(null)
  const displayedTokenRef = useRef<number | null>(null)
  // Builds that finished while their preview was closed, waiting on their cards.
  const [readyPreviews, setReadyPreviews] = useState<ReadonlyMap<string, PreviewResponse>>(new Map())
  // The list is shown and its one-line reasons are still being written.
  const [reasonsPending, setReasonsPending] = useState(false)

  // Leaving the page stops asking; the server keeps an unread result for the next Generate.
  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
    }
  }, [])

  const markGenerating = (channelId: string, on: boolean) =>
    setGeneratingChannelIds((prev) => {
      if (prev.has(channelId) === on) return prev
      const next = new Set(prev)
      if (on) next.add(channelId)
      else next.delete(channelId)
      return next
    })
  const setReady = (channelId: string, data: PreviewResponse | null) =>
    setReadyPreviews((prev) => {
      if (!data && !prev.has(channelId)) return prev
      const next = new Map(prev)
      if (data) next.set(channelId, data)
      else next.delete(channelId)
      return next
    })
  /**
   * Stop following a channel's build: its poll stops at the next answer. `discard` also tells
   * the server, so the next Generate builds anew instead of handing it back.
   */
  const dropBuild = (channelId: string, opts: { discard?: boolean } = {}) => {
    const build = buildsRef.current.get(channelId)
    if (!build) return
    buildsRef.current.delete(channelId)
    markGenerating(channelId, false)
    if (opts.discard && build.previewId) {
      void fetch(`/api/channels/${channelId}/preview/${build.previewId}`, {
        method: 'DELETE',
        credentials: 'include',
      }).catch(() => {})
    }
  }
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [confirmingPreview, setConfirmingPreview] = useState(false)
  const [snackbar, setSnackbar] = useState<SnackbarState>({
    open: false,
    message: '',
    severity: 'success',
  })

  // Playlist view/edit state
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)
  const [viewingChannel, setViewingChannel] = useState<Channel | null>(null)
  const [playlistItems, setPlaylistItems] = useState<PlaylistItem[]>([])
  const [loadingPlaylist, setLoadingPlaylist] = useState(false)
  const [removingItemId, setRemovingItemId] = useState<string | null>(null)
  const [addingMovieId, setAddingMovieId] = useState<string | null>(null)

  // Graph playlist view state
  const [graphPlaylistDialogOpen, setGraphPlaylistDialogOpen] = useState(false)
  const [viewingGraphPlaylist, setViewingGraphPlaylist] = useState<GraphPlaylist | null>(null)
  const [graphPlaylistItems, setGraphPlaylistItems] = useState<GraphPlaylistItem[]>([])
  const [loadingGraphPlaylist, setLoadingGraphPlaylist] = useState(false)

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deletingPlaylist, setDeletingPlaylist] = useState<{ id: string; name: string; type: 'channel' | 'graph' } | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  const fetchChannels = useCallback(async () => {
    try {
      const response = await fetch(`/api/channels?outputType=${outputType}`, { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setChannels(data.channels)
        if (data.webSearch && data.listSize) {
          setChannelOptions({ webSearch: data.webSearch, listSize: data.listSize })
        }
        setError(null)
      } else {
        setError(`Failed to load ${noun.toLowerCase()}s`)
      }
    } catch {
      setError('Could not connect to server')
    } finally {
      setLoading(false)
    }
  }, [outputType, noun])

  const fetchGraphPlaylists = useCallback(async () => {
    try {
      const response = await fetch('/api/graph-playlists', { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setGraphPlaylists(data.playlists || [])
      }
    } catch {
      // Silent fail - graph playlists are optional
      console.error('Failed to fetch graph playlists')
    }
  }, [])

  const fetchGenres = async () => {
    setLoadingGenres(true)
    try {
      const response = await fetch('/api/genres', { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setAvailableGenres(data.genres)
      }
    } catch {
      console.error('Failed to fetch genres')
    } finally {
      setLoadingGenres(false)
    }
  }

  const fetchHomeAvailability = useCallback(async () => {
    try {
      const response = await fetch('/api/home-sections/availability', { credentials: 'include' })
      const data = response.ok ? await response.json() : null
      setHomeSectionsAvailable(data?.playlists === true)
    } catch {
      setHomeSectionsAvailable(false)
    }
  }, [])

  useEffect(() => {
    fetchChannels()
    fetchGenres()
    void fetchHomeAvailability()
    // Graph playlists are a playlist-only concept; the Collections page doesn't show them.
    if (outputType === 'playlist') {
      fetchGraphPlaylists()
    }
  }, [fetchChannels, fetchGraphPlaylists, fetchHomeAvailability, outputType])

  // Seed details are fetched one id at a time because /api/movies and /api/series only expose
  // single-item detail routes; the lists are short (a handful of seeds per channel).
  const fetchSeedDetails = async (
    ids: string[],
    kind: MediaType
  ): Promise<MediaSummary[]> => {
    if (ids.length === 0) return []

    const basePath = kind === 'series' ? '/api/series' : '/api/movies'
    const items: MediaSummary[] = []
    for (const id of ids) {
      try {
        const response = await fetch(`${basePath}/${id}`, { credentials: 'include' })
        if (response.ok) {
          const item = await response.json()
          items.push({
            id: item.id,
            title: item.title,
            year: item.year,
            poster_url: item.poster_url,
          })
        }
      } catch {
        // Skip failed seed fetches
      }
    }
    return items
  }

  const handleOpenDialog = async (channel?: Channel) => {
    if (channel) {
      setEditingChannel(channel)
      // Fetch seed details for both media types
      const [exampleMovies, exampleSeries] = await Promise.all([
        fetchSeedDetails(channel.example_movie_ids || [], 'movie'),
        fetchSeedDetails(channel.example_series_ids || [], 'series'),
      ])
      setFormData({
        name: channel.name,
        description: channel.description || '',
        genreFilters: channel.genre_filters || [],
        textPreferences: channel.text_preferences || '',
        exampleMovies,
        exampleSeries,
        // Channels created before series support have no media_types; they are movie-only.
        mediaTypes: channel.media_types?.length ? channel.media_types : ['movie'],
        includeSeeds: !!channel.include_seeds,
        webExpand: channel.web_expand !== false,
        explainPicks: channel.explain_picks !== false,
        minItems: channel.min_items != null ? String(channel.min_items) : '',
        maxItems: channel.max_items != null ? String(channel.max_items) : '',
      })
    } else {
      setEditingChannel(null)
      setFormData(initialFormData)
    }
    setDialogOpen(true)
  }

  const handleCloseDialog = () => {
    setDialogOpen(false)
    setEditingChannel(null)
    setFormData(initialFormData)
  }

  const handleSubmit = async () => {
    const payload = {
      name: formData.name,
      description: formData.description || undefined,
      genreFilters: formData.genreFilters,
      textPreferences: formData.textPreferences || undefined,
      exampleMovieIds: formData.exampleMovies.map((m) => m.id),
      exampleSeriesIds: formData.exampleSeries.map((s) => s.id),
      mediaTypes: formData.mediaTypes,
      includeSeeds: formData.includeSeeds,
      webExpand: formData.webExpand,
      explainPicks: formData.explainPicks,
      minItems: sizeValue(formData.minItems),
      maxItems: sizeValue(formData.maxItems),
      // Honoured by POST (create); ignored by PUT (output type is immutable after creation).
      outputType,
    }

    try {
      const url = editingChannel ? `/api/channels/${editingChannel.id}` : '/api/channels'
      const method = editingChannel ? 'PUT' : 'POST'

      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })

      if (response.ok) {
        // An edited list: a preview built from its old settings is out of date, waiting or not.
        if (editingChannel) {
          dropBuild(editingChannel.id, { discard: true })
          setReady(editingChannel.id, null)
        }
        handleCloseDialog()
        fetchChannels()
        setSnackbar({
          open: true,
          message: editingChannel ? `${noun} updated` : `${noun} created`,
          severity: 'success',
        })
      } else {
        // The server says why: a size range it refuses (worded here from its code), a missing
        // permission (its own sentence). The dialog stays open with the values to correct.
        const data = await response.json().catch(() => null)
        const message =
          data?.code === 'LIST_SIZE_RANGE'
            ? t(`${ns}.listSizeRangeError`, { ceiling: data.ceiling })
            : data?.code === 'LIST_SIZE_ORDER'
              ? t(`${ns}.listSizeOrderError`)
              : data?.error || `Failed to save ${noun.toLowerCase()}`
        setSnackbar({ open: true, message, severity: 'error' })
      }
    } catch {
      setSnackbar({ open: true, message: `Failed to save ${noun.toLowerCase()}`, severity: 'error' })
    }
  }

  // Open delete confirmation dialog
  const handleDeleteClick = (id: string, name: string, type: 'channel' | 'graph') => {
    setDeletingPlaylist({ id, name, type })
    setDeleteDialogOpen(true)
  }

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false)
    setDeletingPlaylist(null)
  }

  const handleDeleteConfirm = async () => {
    if (!deletingPlaylist) return

    setDeleteLoading(true)
    try {
      const url = deletingPlaylist.type === 'channel'
        ? `/api/channels/${deletingPlaylist.id}`
        : `/api/graph-playlists/${deletingPlaylist.id}`

      const response = await fetch(url, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (response.ok) {
        if (deletingPlaylist.type === 'channel') {
          fetchChannels()
        } else {
          fetchGraphPlaylists()
        }
        setSnackbar({ open: true, message: `${noun} deleted`, severity: 'success' })
        setDeleteDialogOpen(false)
        setDeletingPlaylist(null)
      } else {
        setSnackbar({ open: true, message: `Failed to delete ${noun.toLowerCase()}`, severity: 'error' })
      }
    } catch {
      setSnackbar({ open: true, message: `Failed to delete ${noun.toLowerCase()}`, severity: 'error' })
    } finally {
      setDeleteLoading(false)
    }
  }

  // Legacy functions that now use the dialog
  const handleDelete = (channelId: string, channelName: string) => {
    handleDeleteClick(channelId, channelName, 'channel')
  }

  const handleDeleteGraphPlaylist = (playlistId: string, playlistName: string) => {
    handleDeleteClick(playlistId, playlistName, 'graph')
  }

  /**
   * Step 1 of a generate: build the list and show it. Nothing is written yet, so a preview that
   * looks wrong can simply be cancelled.
   *
   * The build runs on the server (it can outlast a proxy's patience); this starts it and asks
   * until it is done. The list is shown as soon as the server has it, and the one-line reasons
   * fill in after. Closing the preview while the list is still being built does NOT stop it:
   * the card keeps its spinner, and the finished list waits on the card (and on the server, if
   * the page is left) until Generate is pressed again. `fresh` (Regenerate) always builds anew.
   */
  const handleGeneratePlaylist = async (channelId: string, opts: { fresh?: boolean } = {}) => {
    const channel = channels.find((c) => c.id === channelId) ?? null
    const showPreviewOf = () => {
      openPreviewRef.current = channelId
      setPreviewChannel(channel)
      setPreviewError(null)
    }

    // A build of this channel still running after its preview was closed: show it again.
    const running = buildsRef.current.get(channelId)
    if (!opts.fresh && running) {
      showPreviewOf()
      if (running.latest) {
        showPreviewData(running.latest, false, running.token)
      } else {
        displayedTokenRef.current = null
        setPreviewItems([])
        setPreviewMeta(null)
        setReasonsPending(false)
        setLoadingPreview(true)
      }
      return
    }

    // A build that finished while its preview was closed: open the waiting list.
    const ready = readyPreviews.get(channelId)
    if (!opts.fresh && ready) {
      showPreviewOf()
      showPreviewData(ready, true, ++buildTokens.current)
      setReady(channelId, null)
      return
    }

    setReady(channelId, null)
    // Regenerate replaces this channel's build; the server never hands the old one out again.
    buildsRef.current.delete(channelId)
    const build: PreviewBuild = { token: ++buildTokens.current, previewId: null, latest: null }
    buildsRef.current.set(channelId, build)
    showPreviewOf()
    displayedTokenRef.current = null
    setPreviewItems([])
    setPreviewMeta(null)
    setReasonsPending(false)
    setLoadingPreview(true)
    markGenerating(channelId, true)

    const current = () => !unmountedRef.current && buildsRef.current.get(channelId) === build
    const open = () => openPreviewRef.current === channelId
    const failMessage = `Failed to build the ${noun.toLowerCase()}`

    try {
      const start = await fetch(`/api/channels/${channelId}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ fresh: opts.fresh === true }),
      })
      if (!start.ok) throw new Error()
      const { previewId } = await start.json()
      build.previewId = previewId

      let final: PreviewResponse | null = null
      let failed = false
      const startedAt = Date.now()
      while (current() && Date.now() - startedAt < PREVIEW_GIVE_UP_MS) {
        await sleep(PREVIEW_POLL_MS)
        if (!current()) return
        const poll = await fetch(`/api/channels/${channelId}/preview/${previewId}`, {
          credentials: 'include',
        })
        if (!poll.ok) throw new Error()
        const body = await poll.json()
        if (body.status === 'running') {
          // The list exists; the reasons are still being written. Show it once, if open.
          if (body.partial && current()) {
            build.latest = body.partial
            if (open() && displayedTokenRef.current !== build.token) {
              showPreviewData(body.partial, false, build.token)
            }
          }
          continue
        }
        if (body.status === 'done') final = body
        else failed = true
        break
      }
      if (!current()) return
      dropBuild(channelId)

      if (!final || failed) throw new Error()
      if (open()) {
        showPreviewData(final, true, build.token)
      } else {
        // Finished while its preview was closed: it waits on the card.
        setReady(channelId, final)
        setSnackbar({
          open: true,
          message: t(`${ns}.previewReady`, { name: channel?.name ?? '' }),
          severity: 'success',
        })
      }
    } catch {
      if (!current()) return
      dropBuild(channelId)
      if (open()) {
        setPreviewError(failMessage)
        setLoadingPreview(false)
        setReasonsPending(false)
      } else {
        setSnackbar({ open: true, message: failMessage, severity: 'error' })
      }
    }
  }

  /**
   * Put a preview response on screen. A final answer for the build already on screen only adds
   * the reasons, so titles removed or made seeds in the meantime stay as the owner left them.
   */
  const showPreviewData = (data: PreviewResponse, final: boolean, token: number) => {
    const alreadyShown = displayedTokenRef.current === token
    displayedTokenRef.current = token
    if (final && alreadyShown) {
      const reasons = new Map((data.items ?? []).map((item) => [item.id, item.reason]))
      setPreviewItems((items) =>
        items.map((item) => (item.reason ? item : { ...item, reason: reasons.get(item.id) }))
      )
    } else {
      setPreviewItems(data.items ?? [])
    }
    setPreviewMeta(
      data.listSize
        ? {
            listSize: data.listSize,
            generated: data.generated ?? 0,
            fromWeb: data.fromWeb ?? 0,
            belowMinimum: data.belowMinimum === true,
            webSearch: data.webSearch ?? 'off',
            webQueries: data.webQueries ?? [],
            themeKeywords: data.themeKeywords ?? [],
          }
        : null
    )
    setLoadingPreview(false)
    setReasonsPending(!final && data.reasonsPending !== false)
  }

  const handleClosePreview = () => {
    const channelId = openPreviewRef.current
    openPreviewRef.current = null
    // Still building the list: let it finish in the background (the card keeps its spinner and
    // then holds the result). Its list already on screen: closing dismisses it, here and on the
    // server, so the next Generate does not bring it back.
    const build = channelId ? buildsRef.current.get(channelId) : undefined
    if (channelId && build && displayedTokenRef.current === build.token) {
      dropBuild(channelId, { discard: true })
    }
    displayedTokenRef.current = null
    setLoadingPreview(false)
    setReasonsPending(false)
    setPreviewChannel(null)
    setPreviewItems([])
    setPreviewMeta(null)
    setPreviewError(null)
  }

  /** Build the preview again — after seeds changed, or just for another draw. */
  const handleRegeneratePreview = () => {
    if (previewChannel) void handleGeneratePlaylist(previewChannel.id, { fresh: true })
  }

  /**
   * Make a preview pick one of the channel's seeds, or undo that. Saved at once, so a
   * regenerate (or the edit dialog) already sees it; the card stays where it is until then.
   */
  const handleTogglePreviewSeed = async (item: PreviewItem) => {
    if (!previewChannel) return
    const channelId = previewChannel.id
    const undo = !!item.promotedToSeed
    setSeedBusyIds((prev) => new Set(prev).add(item.id))
    try {
      const response = undo
        ? await fetch(`/api/channels/${channelId}/seeds/${item.mediaType}/${item.itemId}`, {
            method: 'DELETE',
            credentials: 'include',
          })
        : await fetch(`/api/channels/${channelId}/seeds`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ mediaType: item.mediaType, itemId: item.itemId }),
          })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (data.channel) {
        setChannels((prev) => prev.map((c) => (c.id === channelId ? data.channel : c)))
        setPreviewChannel(data.channel)
      }
      // `added: false` = it was already one of the owner's seeds: shown as a seed, no undo, since
      // undoing would delete a seed they picked themselves.
      const promoted = !undo && data.added === true
      setPreviewItems((items) =>
        items.map((i) =>
          i.id === item.id ? { ...i, isSeed: !undo, promotedToSeed: promoted } : i
        )
      )
    } catch {
      setSnackbar({ open: true, message: t(`${ns}.previewSeedSaveFailed`), severity: 'error' })
    } finally {
      setSeedBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    }
  }

  /** Drop a title from the proposed list before it is written. */
  const handleRemovePreviewItem = (itemId: string) => {
    setPreviewItems((items) => items.filter((item) => item.id !== itemId))
  }

  /** Step 2: write exactly the approved list to the media server. */
  const handleConfirmPreview = async () => {
    if (!previewChannel || previewItems.length === 0) return

    const channelId = previewChannel.id
    setConfirmingPreview(true)
    markGenerating(channelId, true)

    try {
      const response = await fetch(`/api/channels/${channelId}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ itemIds: previewItems.map((item) => item.id) }),
      })

      if (response.ok) {
        const data = await response.json()
        handleClosePreview()
        fetchChannels()
        setSnackbar({
          open: true,
          message: `${noun} created with ${data.itemCount} items`,
          severity: 'success',
        })
      } else {
        setSnackbar({ open: true, message: `Failed to generate ${noun.toLowerCase()}`, severity: 'error' })
      }
    } catch {
      setSnackbar({ open: true, message: `Failed to generate ${noun.toLowerCase()}`, severity: 'error' })
    } finally {
      setConfirmingPreview(false)
      markGenerating(channelId, false)
    }
  }

  // Functional updates throughout: the dialog's AI buttons write into this same form when their
  // answer lands, and a whole-form write from an older render would revert it.
  const addExampleMovie = (movie: MediaSummary) => {
    setFormData((prev) =>
      prev.exampleMovies.some((m) => m.id === movie.id)
        ? prev
        : { ...prev, exampleMovies: [...prev.exampleMovies, movie] }
    )
  }

  const removeExampleMovie = (movieId: string) => {
    setFormData((prev) => ({
      ...prev,
      exampleMovies: prev.exampleMovies.filter((m) => m.id !== movieId),
    }))
  }

  const addExampleSeries = (series: MediaSummary) => {
    setFormData((prev) =>
      prev.exampleSeries.some((s) => s.id === series.id)
        ? prev
        : { ...prev, exampleSeries: [...prev.exampleSeries, series] }
    )
  }

  const removeExampleSeries = (seriesId: string) => {
    setFormData((prev) => ({
      ...prev,
      exampleSeries: prev.exampleSeries.filter((s) => s.id !== seriesId),
    }))
  }

  // Playlist view/edit functions
  const handleViewPlaylist = async (channel: Channel) => {
    setViewingChannel(channel)
    setPlaylistDialogOpen(true)
    setLoadingPlaylist(true)
    setPlaylistItems([])

    try {
      const response = await fetch(`/api/channels/${channel.id}/items`, { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setPlaylistItems(data.items || [])
      }
    } catch {
      setSnackbar({ open: true, message: `Failed to load ${noun.toLowerCase()}`, severity: 'error' })
    } finally {
      setLoadingPlaylist(false)
    }
  }

  const handleClosePlaylistDialog = () => {
    setPlaylistDialogOpen(false)
    setViewingChannel(null)
    setPlaylistItems([])
  }

  const handleRemoveFromPlaylist = async (entryId: string) => {
    if (!viewingChannel) return

    setRemovingItemId(entryId)
    try {
      const response = await fetch(`/api/channels/${viewingChannel.id}/items/${entryId}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (response.ok) {
        setPlaylistItems(playlistItems.filter((item) => item.playlistItemId !== entryId))
        setSnackbar({ open: true, message: `Item removed from ${noun.toLowerCase()}`, severity: 'success' })
      } else {
        setSnackbar({ open: true, message: 'Failed to remove item', severity: 'error' })
      }
    } catch {
      setSnackbar({ open: true, message: 'Failed to remove item', severity: 'error' })
    } finally {
      setRemovingItemId(null)
    }
  }

  const handleAddToPlaylist = async (movie: Movie) => {
    if (!viewingChannel || !movie.provider_item_id) return

    setAddingMovieId(movie.id)
    try {
      const response = await fetch(`/api/channels/${viewingChannel.id}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ itemIds: [movie.provider_item_id] }),
      })

      if (response.ok) {
        // Refresh the playlist items
        const itemsResponse = await fetch(`/api/channels/${viewingChannel.id}/items`, {
          credentials: 'include',
        })
        if (itemsResponse.ok) {
          const data = await itemsResponse.json()
          setPlaylistItems(data.items || [])
        }
        setSnackbar({
          open: true,
          message: `Added "${movie.title}" to ${noun.toLowerCase()}`,
          severity: 'success',
        })
      } else {
        setSnackbar({ open: true, message: 'Failed to add movie', severity: 'error' })
      }
    } catch {
      setSnackbar({ open: true, message: 'Failed to add movie', severity: 'error' })
    } finally {
      setAddingMovieId(null)
    }
  }

  // Graph playlist view functions
  const handleViewGraphPlaylist = async (playlist: GraphPlaylist) => {
    setViewingGraphPlaylist(playlist)
    setGraphPlaylistDialogOpen(true)
    setLoadingGraphPlaylist(true)
    setGraphPlaylistItems([])

    try {
      const response = await fetch(`/api/graph-playlists/${playlist.id}/items`, { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setGraphPlaylistItems(data.items || [])
      }
    } catch {
      setSnackbar({ open: true, message: `Failed to load ${noun.toLowerCase()}`, severity: 'error' })
    } finally {
      setLoadingGraphPlaylist(false)
    }
  }

  const handleCloseGraphPlaylistDialog = () => {
    setGraphPlaylistDialogOpen(false)
    setViewingGraphPlaylist(null)
    setGraphPlaylistItems([])
  }

  /**
   * Put a playlist on the owner's Emby home screen or take it off. The server
   * applies it at once and says whether it could; when it could not, the setting
   * is still saved and the next home-section sync catches up, so the toast says
   * that rather than implying the home screen already changed.
   */
  const toggleHomeScreen = async (url: string, enabled: boolean, refresh: () => Promise<void>) => {
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ enabled }),
      })
      if (!response.ok) throw new Error()
      const data = await response.json()
      await refresh()
      // Saved either way; `applied: false` means Emby was not updated this time,
      // so the toast must not claim the row is already there.
      const queued = data.applied === false
      const key = data.onHomeScreen
        ? queued
          ? 'snackbarHomeQueued'
          : 'snackbarAddedToHome'
        : queued
          ? 'snackbarRemoveQueued'
          : 'snackbarRemovedFromHome'
      setSnackbar({ open: true, message: t(`${ns}.${key}`), severity: 'success' })
    } catch {
      setSnackbar({ open: true, message: t(`${ns}.snackbarHomeFailed`), severity: 'error' })
    }
  }

  const handleToggleChannelHomeScreen = (channel: Channel) =>
    toggleHomeScreen(`/api/channels/${channel.id}/home-screen`, !channel.home_section_tag, fetchChannels)

  const handleToggleGraphPlaylistHomeScreen = (playlist: GraphPlaylist) =>
    toggleHomeScreen(`/api/graph-playlists/${playlist.id}/home-screen`, playlist.onHomeScreen !== true, fetchGraphPlaylists)

  return {
    // Data
    channels,
    channelOptions,
    graphPlaylists,
    homeSectionsAvailable,
    loading,
    error,
    availableGenres,
    loadingGenres,
    formData,
    setFormData,
    editingChannel,
    generatingChannelIds,
    snackbar,
    setSnackbar,
    // Preview (pre-push) state
    previewChannel,
    previewItems,
    previewMeta,
    seedBusyIds,
    reasonsPending,
    readyChannelIds: new Set(readyPreviews.keys()) as ReadonlySet<string>,
    loadingPreview,
    previewError,
    confirmingPreview,
    // Dialog state
    dialogOpen,
    playlistDialogOpen,
    viewingChannel,
    playlistItems,
    loadingPlaylist,
    removingItemId,
    addingMovieId,
    // Graph playlist dialog state
    graphPlaylistDialogOpen,
    viewingGraphPlaylist,
    graphPlaylistItems,
    loadingGraphPlaylist,
    // Delete confirmation dialog state
    deleteDialogOpen,
    deletingPlaylist,
    deleteLoading,
    // Actions
    handleOpenDialog,
    handleCloseDialog,
    handleSubmit,
    handleDelete,
    handleDeleteGraphPlaylist,
    handleDeleteCancel,
    handleDeleteConfirm,
    handleGeneratePlaylist,
    handleClosePreview,
    handleRemovePreviewItem,
    handleRegeneratePreview,
    handleTogglePreviewSeed,
    handleConfirmPreview,
    addExampleMovie,
    removeExampleMovie,
    addExampleSeries,
    removeExampleSeries,
    handleViewPlaylist,
    handleClosePlaylistDialog,
    handleRemoveFromPlaylist,
    handleAddToPlaylist,
    handleViewGraphPlaylist,
    handleCloseGraphPlaylistDialog,
    handleToggleChannelHomeScreen,
    handleToggleGraphPlaylistHomeScreen,
  }
}
