import { useIsPhone } from '@/hooks/useIsPhone'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  TextField,
  Chip,
  IconButton,
  Autocomplete,
  CircularProgress,
  InputAdornment,
  Avatar,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Button,
  Switch,
  FormControlLabel,
  Menu,
  MenuItem,
  alpha,
  useTheme,
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import CloseIcon from '@mui/icons-material/Close'
import MovieIcon from '@mui/icons-material/Movie'
import TvIcon from '@mui/icons-material/Tv'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import PlaylistPlayIcon from '@mui/icons-material/PlaylistPlay'
import CategoryIcon from '@mui/icons-material/Category'
import TuneIcon from '@mui/icons-material/Tune'
import TitleIcon from '@mui/icons-material/Title'
import DescriptionIcon from '@mui/icons-material/Description'
import AddIcon from '@mui/icons-material/Add'
import PublicIcon from '@mui/icons-material/Public'
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered'
import { getProxiedImageUrl } from '@aperture/ui'
import { useMediaSearch } from '../hooks'
import { aiFailureMessage } from '../../../lib/aiFailureMessage'
import { isAbortError } from '../../../lib/requestGuard'
import { useRequestGuard } from '../../../hooks/useRequestGuard'
import { SHOW_WITHOUT_HOVER } from '@/lib/touch'
import type {
  Channel,
  ChannelOptions,
  MediaSummary,
  MediaType,
  FormData,
  SnackbarState,
} from '../types'
import type { Theme } from '@mui/material'

// AI button component - defined outside to prevent re-renders
/**
 * `menu` turns the one-shot button into a choice. Pass it only when there is a real second
 * option — an empty preferences box has nothing to build on, so the button stays a plain click.
 */
function AIButton({
  onClick,
  loading,
  disabled,
  tooltip,
  theme,
  menu,
}: {
  onClick: () => void
  loading: boolean
  disabled: boolean
  tooltip: string
  theme: Theme
  menu?: { label: string; onClick: () => void }[]
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const hasMenu = !!menu && menu.length > 0

  return (
    <Tooltip title={tooltip}>
      <span>
        <IconButton
          size="small"
          onClick={(e) => (hasMenu ? setAnchorEl(e.currentTarget) : onClick())}
          disabled={loading || disabled}
          sx={{
            bgcolor: alpha(theme.palette.primary.main, 0.1),
            color: 'primary.main',
            '&:hover': {
              bgcolor: 'primary.main',
              color: 'surface.onBrand',
            },
            '&.Mui-disabled': {
              bgcolor: alpha(theme.palette.action.disabled, 0.1),
            },
            transition: 'all 0.2s',
          }}
        >
          {loading ? (
            <CircularProgress size={18} color="inherit" />
          ) : (
            <AutoAwesomeIcon fontSize="small" />
          )}
        </IconButton>
        {hasMenu && (
          <Menu
            anchorEl={anchorEl}
            open={Boolean(anchorEl)}
            onClose={() => setAnchorEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {menu.map((item) => (
              <MenuItem
                key={item.label}
                onClick={() => {
                  setAnchorEl(null)
                  item.onClick()
                }}
              >
                {item.label}
              </MenuItem>
            ))}
          </Menu>
        )}
      </span>
    </Tooltip>
  )
}

// Section wrapper component - defined outside to prevent re-renders
function Section({
  icon,
  title,
  subtitle,
  children,
  aiButton,
  theme,
}: {
  icon: React.ReactNode
  title: string
  subtitle?: string
  children: React.ReactNode
  aiButton?: React.ReactNode
  theme: Theme
}) {
  return (
    <Box
      sx={{
        p: 2,
        borderRadius: 2,
        bgcolor: alpha(theme.palette.background.default, 0.5),
        border: `1px solid ${alpha(theme.palette.divider, 0.5)}`,
      }}
    >
      <Box display="flex" alignItems="flex-start" justifyContent="space-between" mb={1.5}>
        <Box display="flex" alignItems="center" gap={1.5}>
          <Box
            sx={{
              width: 32,
              height: 32,
              borderRadius: 1,
              bgcolor: alpha(theme.palette.primary.main, 0.15),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'primary.main',
            }}
          >
            {icon}
          </Box>
          <Box>
            <Typography variant="subtitle2" fontWeight={600}>
              {title}
            </Typography>
            {subtitle && (
              <Typography variant="caption" color="text.secondary">
                {subtitle}
              </Typography>
            )}
          </Box>
        </Box>
        {aiButton}
      </Box>
      {children}
    </Box>
  )
}

/**
 * Search-and-select strip for a channel's seed titles. Identical behaviour for movies and series —
 * only the endpoint (via the caller's search hook) and the placeholder icons differ.
 */
function SeedPicker({
  searchPlaceholder,
  query,
  onQueryChange,
  searching,
  results,
  selected,
  onAdd,
  onRemove,
  fallbackIcon,
  emptyPosterIcon,
  theme,
}: {
  searchPlaceholder: string
  query: string
  onQueryChange: (value: string) => void
  searching: boolean
  results: MediaSummary[]
  selected: MediaSummary[]
  onAdd: (item: MediaSummary) => void
  onRemove: (itemId: string) => void
  fallbackIcon: React.ReactNode
  emptyPosterIcon: React.ReactNode
  theme: Theme
}) {
  return (
    <>
      <TextField
        fullWidth
        size="small"
        placeholder={searchPlaceholder}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" color="action" />
            </InputAdornment>
          ),
          endAdornment: searching ? (
            <InputAdornment position="end">
              <CircularProgress size={16} />
            </InputAdornment>
          ) : null,
        }}
      />

      {/* Search Results */}
      {results.length > 0 && (
        <Box
          sx={{
            mt: 1,
            maxHeight: 180,
            overflow: 'auto',
            borderRadius: 1,
            bgcolor: 'background.default',
          }}
        >
          {results.map((item) => (
            <Box
              key={item.id}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                p: 1,
                cursor: 'pointer',
                borderRadius: 1,
                '&:hover': { bgcolor: 'action.hover' },
              }}
              onClick={() => onAdd(item)}
            >
              <Avatar
                src={getProxiedImageUrl(item.poster_url)}
                variant="rounded"
                sx={{ width: 36, height: 54 }}
              >
                {fallbackIcon}
              </Avatar>
              <Box flex={1}>
                <Typography variant="body2" fontWeight={500}>
                  {item.title}
                </Typography>
                {item.year && (
                  <Typography variant="caption" color="text.secondary">
                    {item.year}
                  </Typography>
                )}
              </Box>
              <IconButton size="small" color="primary">
                <AddIcon fontSize="small" />
              </IconButton>
            </Box>
          ))}
        </Box>
      )}

      {/* Selected - Visual Strip */}
      {selected.length > 0 && (
        <Box
          sx={{
            mt: 2,
            display: 'flex',
            gap: 1,
            overflowX: 'auto',
            pb: 1,
            '&::-webkit-scrollbar': { height: 4 },
            '&::-webkit-scrollbar-track': { bgcolor: 'transparent' },
            '&::-webkit-scrollbar-thumb': {
              bgcolor: alpha(theme.palette.text.primary, 0.2),
              borderRadius: 2,
            },
          }}
        >
          {selected.map((item) => (
            <Tooltip key={item.id} title={`${item.title}${item.year ? ` (${item.year})` : ''}`}>
              <Box
                sx={{
                  position: 'relative',
                  flexShrink: 0,
                  width: 52,
                  height: 78,
                  borderRadius: 1,
                  overflow: 'hidden',
                  cursor: 'pointer',
                  '&:hover .remove-btn': { opacity: 1 },
                }}
                onClick={() => onRemove(item.id)}
              >
                {item.poster_url ? (
                  <img
                    src={getProxiedImageUrl(item.poster_url)}
                    alt={item.title}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <Box
                    sx={{
                      width: '100%',
                      height: '100%',
                      bgcolor: 'action.hover',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {emptyPosterIcon}
                  </Box>
                )}
                <Box
                  className="remove-btn"
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    bgcolor: 'rgba(0,0,0,0.6)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: 0,
                    ...SHOW_WITHOUT_HOVER,
                    transition: 'opacity 0.2s',
                  }}
                >
                  <CloseIcon sx={{ color: 'white', fontSize: 20 }} />
                </Box>
              </Box>
            </Tooltip>
          ))}
        </Box>
      )}
    </>
  )
}

interface PlaylistDialogProps {
  open: boolean
  editingChannel: Channel | null
  formData: FormData
  setFormData: React.Dispatch<React.SetStateAction<FormData>>
  availableGenres: string[]
  loadingGenres: boolean
  /** Web sources and list size defaults, decided by the API; null until the list loads. */
  channelOptions?: ChannelOptions | null
  setSnackbar: React.Dispatch<React.SetStateAction<SnackbarState>>
  onClose: () => void
  onSubmit: () => void
  onAddExampleMovie: (movie: MediaSummary) => void
  onRemoveExampleMovie: (movieId: string) => void
  onAddExampleSeries: (series: MediaSummary) => void
  onRemoveExampleSeries: (seriesId: string) => void
  i18nNamespace?: string
}

/** The three selectable media combinations, mapped to the channel's media_types array. */
const MEDIA_TYPE_CHOICES: { value: string; mediaTypes: MediaType[] }[] = [
  { value: 'movie', mediaTypes: ['movie'] },
  { value: 'series', mediaTypes: ['series'] },
  { value: 'both', mediaTypes: ['movie', 'series'] },
]

function mediaChoiceValue(mediaTypes: MediaType[]): string {
  const wantsMovies = mediaTypes.includes('movie')
  const wantsSeries = mediaTypes.includes('series')
  if (wantsMovies && wantsSeries) return 'both'
  return wantsSeries ? 'series' : 'movie'
}

export function PlaylistDialog({
  open,
  editingChannel,
  formData,
  setFormData,
  availableGenres,
  loadingGenres,
  channelOptions = null,
  setSnackbar,
  onClose,
  onSubmit,
  onAddExampleMovie,
  onRemoveExampleMovie,
  onAddExampleSeries,
  onRemoveExampleSeries,
  i18nNamespace = 'playlists',
}: PlaylistDialogProps) {
  const { t } = useTranslation()
  const fullScreen = useIsPhone()
  const pt = (key: string, options?: Record<string, unknown>) => t(`${i18nNamespace}.${key}`, options)
  const theme = useTheme()

  const showMovies = formData.mediaTypes.includes('movie')
  const showSeries = formData.mediaTypes.includes('series')

  // Seed search state, one debounced search per media type
  const {
    query: movieQuery,
    setQuery: setMovieQuery,
    results: movieResults,
    isSearching: searchingMovies,
    clear: clearMovieSearch,
  } = useMediaSearch('movie', { enabled: showMovies })
  const {
    query: seriesQuery,
    setQuery: setSeriesQuery,
    results: seriesResults,
    isSearching: searchingSeries,
    clear: clearSeriesSearch,
  } = useMediaSearch('series', { enabled: showSeries })

  // AI generation state
  const [generatingAIPreferences, setGeneratingAIPreferences] = useState(false)
  const [generatingAIName, setGeneratingAIName] = useState(false)
  const [generatingAIDescription, setGeneratingAIDescription] = useState(false)

  // One "session" per opening of this dialog for one playlist. Closing it, or reopening it for
  // another, drops every generation still in flight — see useRequestGuard.
  const requests = useRequestGuard(open ? (editingChannel?.id ?? 'new') : null)

  // Reset searches when dialog closes
  useEffect(() => {
    if (!open) {
      clearMovieSearch()
      clearSeriesSearch()
    }
  }, [open, clearMovieSearch, clearSeriesSearch])

  const handleAddMovie = (movie: MediaSummary) => {
    onAddExampleMovie(movie)
    clearMovieSearch()
  }

  const handleAddSeries = (series: MediaSummary) => {
    onAddExampleSeries(series)
    clearSeriesSearch()
  }

  const handleMediaTypeChange = (value: string | null) => {
    const choice = MEDIA_TYPE_CHOICES.find((c) => c.value === value)
    if (!choice) return
    setFormData((prev) => ({ ...prev, mediaTypes: choice.mediaTypes }))
  }

  const canGenerate =
    formData.genreFilters.length > 0 ||
    formData.exampleMovies.length > 0 ||
    formData.exampleSeries.length > 0

  // Only offer the choice once there's something in the box worth keeping.
  const hasPreferences = formData.textPreferences.trim().length > 0

  /**
   * Run one sparkle button: ask the server, then write the answer into its own box.
   *
   * Two rules every button used to break. The answer is written with a functional update that
   * touches only its own field — each handler used to write back the whole form as it stood when
   * the button was clicked, so a second generation finishing later (or anything typed meanwhile)
   * was silently reverted. And an answer that arrives after the dialog closed or switched playlist
   * is dropped: the guard aborts it, and anything that still resolves is stale.
   */
  const generateInto = async (options: {
    endpoint: string
    body: Record<string, unknown>
    /** The response key holding the text, and the form field it replaces. */
    responseKey: 'preferences' | 'name' | 'description'
    field: 'textPreferences' | 'name' | 'description'
    setGenerating: (value: boolean) => void
    okMessage: string
    failMessage: string
  }) => {
    if (!canGenerate) {
      setSnackbar({ open: true, message: pt('snackbarNeedGenresOrMovies'), severity: 'error' })
      return
    }

    const ticket = requests.begin()
    options.setGenerating(true)
    try {
      const response = await fetch(options.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(options.body),
        signal: ticket.signal,
      })

      if (!response.ok) {
        const message = await aiFailureMessage(t, response, options.failMessage)
        if (ticket.isCurrent()) setSnackbar({ open: true, message, severity: 'error' })
        return
      }

      const data = await response.json()
      const text = data?.[options.responseKey]
      if (!ticket.isCurrent()) return
      if (typeof text !== 'string') {
        setSnackbar({ open: true, message: options.failMessage, severity: 'error' })
        return
      }
      setFormData((prev) => ({ ...prev, [options.field]: text }))
      setSnackbar({ open: true, message: options.okMessage, severity: 'success' })
    } catch (err) {
      if (!ticket.isCurrent() || isAbortError(err)) return
      setSnackbar({ open: true, message: options.failMessage, severity: 'error' })
    } finally {
      options.setGenerating(false)
    }
  }

  // What every request carries: the seeds as they stand now.
  const seedBody = () => ({
    genres: formData.genreFilters,
    exampleMovieIds: formData.exampleMovies.map((m) => m.id),
    exampleSeriesIds: formData.exampleSeries.map((s) => s.id),
  })

  /**
   * Generate AI-powered text preferences.
   *
   * The result always replaces the box, so `useNotes` decides whether what's in there survives:
   * it feeds the text back as the strongest signal, keeping a hand-written angle the seed titles
   * would never suggest. Off — the pre-existing behaviour — ignores the box, which is the only
   * way to get a genuinely different take once it already holds an earlier generation.
   */
  const handleGenerateAIPreferences = (useNotes = false) => {
    const notes = useNotes ? formData.textPreferences.trim() : ''
    return generateInto({
      endpoint: '/api/channels/ai-preferences',
      body: { ...seedBody(), userNotes: notes || undefined },
      responseKey: 'preferences',
      field: 'textPreferences',
      setGenerating: setGeneratingAIPreferences,
      okMessage: pt(notes ? 'snackbarAIPreferencesRefinedOk' : 'snackbarAIPreferencesOk'),
      failMessage: pt('snackbarAIPreferencesFail'),
    })
  }

  const preferencesMenu = [
    { label: pt('aiBuildOnNotes'), onClick: () => handleGenerateAIPreferences(true) },
    { label: pt('aiStartFresh'), onClick: () => handleGenerateAIPreferences(false) },
  ]

  /**
   * Generate AI-powered playlist name.
   *
   * `useNotes` sends whatever name is already in the box, which the prompt then treats as the
   * starting point to sharpen rather than as one more input to weigh. Off is the pre-existing
   * behaviour: invent from the seeds alone, which is what a re-roll wants.
   */
  const handleGenerateAIName = (useNotes = false) =>
    generateInto({
      endpoint: '/api/channels/ai-name',
      body: {
        ...seedBody(),
        textPreferences: formData.textPreferences || undefined,
        userNotes: (useNotes ? formData.name.trim() : '') || undefined,
      },
      responseKey: 'name',
      field: 'name',
      setGenerating: setGeneratingAIName,
      okMessage: pt('snackbarAINameOk'),
      failMessage: pt('snackbarAINameFail'),
    })

  const nameMenu = [
    { label: pt('aiBuildOnNotes'), onClick: () => handleGenerateAIName(true) },
    { label: pt('aiStartFresh'), onClick: () => handleGenerateAIName(false) },
  ]

  /** Generate AI-powered playlist description — same `useNotes` contract as the name above. */
  const handleGenerateAIDescription = (useNotes = false) =>
    generateInto({
      endpoint: '/api/channels/ai-description',
      body: {
        ...seedBody(),
        textPreferences: formData.textPreferences || undefined,
        playlistName: formData.name || undefined,
        userNotes: (useNotes ? formData.description.trim() : '') || undefined,
      },
      responseKey: 'description',
      field: 'description',
      setGenerating: setGeneratingAIDescription,
      okMessage: pt('snackbarAIDescriptionOk'),
      failMessage: pt('snackbarAIDescriptionFail'),
    })

  const descriptionMenu = [
    { label: pt('aiBuildOnNotes'), onClick: () => handleGenerateAIDescription(true) },
    { label: pt('aiStartFresh'), onClick: () => handleGenerateAIDescription(false) },
  ]

  // Web search wording follows what is configured: the switch is saved either way, but the
  // owner should know when it would do nothing.
  const webSources = channelOptions?.webSearch
  const webHintKey = !webSources
    ? 'webExpandHint'
    : webSources.google && webSources.fastcrw
      ? 'webExpandHintBoth'
      : webSources.google
        ? 'webExpandHintGoogle'
        : webSources.fastcrw
          ? 'webExpandHintCrw'
          : 'webExpandHintNone'

  // Defaults and ceiling come decided from the API. Whether a range is valid is the server's
  // call alone (core `listSizeProblem`): a refused save keeps the dialog open and says why.
  const sizeLimits = channelOptions?.listSize

  // Each sparkle only offers the choice once its own box has something worth keeping.
  const hasName = formData.name.trim().length > 0
  const hasDescription = formData.description.trim().length > 0

  return (
    <Dialog
      fullScreen={fullScreen}
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: { xs: 0, sm: 3 },
          overflow: 'hidden',
          bgcolor: 'background.paper',
        },
      }}
    >
      {/* Gradient Header */}
      <Box
        sx={{
          background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.15)} 0%, ${alpha(theme.palette.secondary.main, 0.1)} 100%)`,
          p: { xs: 2, sm: 3 },
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Box display="flex" alignItems="center" gap={2}>
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: 2,
              bgcolor: alpha(theme.palette.primary.main, 0.2),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <PlaylistPlayIcon sx={{ fontSize: 28, color: 'primary.main' }} />
          </Box>
          <Box>
            <Typography variant="h5" fontWeight={700}>
              {editingChannel ? pt('dialogEditTitle') : pt('dialogNewTitle')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {editingChannel ? pt('dialogEditSubtitle') : pt('dialogNewSubtitle')}
            </Typography>
          </Box>
        </Box>
        <IconButton onClick={onClose} sx={{ color: 'text.secondary' }}>
          <CloseIcon />
        </IconButton>
      </Box>

      <DialogContent sx={{ p: { xs: 2, sm: 3 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* Genres Section */}
        <Section
          icon={<CategoryIcon fontSize="small" />}
          title={pt('sectionGenres')}
          subtitle={pt('sectionGenresSubtitle')}
          theme={theme}
        >
          <Autocomplete
            multiple
            filterSelectedOptions
            options={availableGenres}
            value={formData.genreFilters}
            onChange={(_, newValue) => setFormData((prev) => ({ ...prev, genreFilters: newValue }))}
            loading={loadingGenres}
            size="small"
            renderInput={(params) => (
              <TextField
                {...params}
                placeholder={formData.genreFilters.length === 0 ? pt('searchGenresPlaceholder') : ''}
                InputProps={{
                  ...params.InputProps,
                  endAdornment: (
                    <>
                      {loadingGenres ? <CircularProgress color="inherit" size={18} /> : null}
                      {params.InputProps.endAdornment}
                    </>
                  ),
                }}
              />
            )}
            renderTags={(value, getTagProps) =>
              value.map((option, index) => (
                <Chip
                  variant="filled"
                  label={option}
                  size="small"
                  {...getTagProps({ index })}
                  key={option}
                  sx={{ bgcolor: alpha(theme.palette.primary.main, 0.15) }}
                />
              ))
            }
          />
        </Section>

        {/* Media Types Section */}
        <Section
          icon={<TvIcon fontSize="small" />}
          title={pt('sectionMediaTypes')}
          subtitle={pt('sectionMediaTypesSubtitle')}
          theme={theme}
        >
          <ToggleButtonGroup
            exclusive
            size="small"
            value={mediaChoiceValue(formData.mediaTypes)}
            onChange={(_, value) => handleMediaTypeChange(value)}
          >
            <ToggleButton value="movie">{pt('mediaTypeMovies')}</ToggleButton>
            <ToggleButton value="series">{pt('mediaTypeSeries')}</ToggleButton>
            <ToggleButton value="both">{pt('mediaTypeBoth')}</ToggleButton>
          </ToggleButtonGroup>
        </Section>

        {/* Example Movies Section */}
        {showMovies && (
          <Section
            icon={<MovieIcon fontSize="small" />}
            title={pt('sectionSeedMovies')}
            subtitle={pt('sectionSeedMoviesSubtitle')}
            theme={theme}
          >
            <SeedPicker
              searchPlaceholder={pt('searchMoviesPlaceholder')}
              query={movieQuery}
              onQueryChange={setMovieQuery}
              searching={searchingMovies}
              results={movieResults}
              selected={formData.exampleMovies}
              onAdd={handleAddMovie}
              onRemove={onRemoveExampleMovie}
              fallbackIcon={<MovieIcon fontSize="small" />}
              emptyPosterIcon={<MovieIcon sx={{ color: 'text.disabled' }} />}
              theme={theme}
            />
          </Section>
        )}

        {/* Example Series Section */}
        {showSeries && (
          <Section
            icon={<TvIcon fontSize="small" />}
            title={pt('sectionSeedSeries')}
            subtitle={pt('sectionSeedSeriesSubtitle')}
            theme={theme}
          >
            <SeedPicker
              searchPlaceholder={pt('searchSeriesPlaceholder')}
              query={seriesQuery}
              onQueryChange={setSeriesQuery}
              searching={searchingSeries}
              results={seriesResults}
              selected={formData.exampleSeries}
              onAdd={handleAddSeries}
              onRemove={onRemoveExampleSeries}
              fallbackIcon={<TvIcon fontSize="small" />}
              emptyPosterIcon={<TvIcon sx={{ color: 'text.disabled' }} />}
              theme={theme}
            />
          </Section>
        )}

        {/* Seed inclusion — the seeds steer the picks either way; this decides whether they also
            ship inside the result. Off by default, so existing channels are unchanged. */}
        <Box sx={{ px: 0.5 }}>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={formData.includeSeeds}
                onChange={(e) => {
                  const includeSeeds = e.target.checked
                  setFormData((prev) => ({ ...prev, includeSeeds }))
                }}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {pt('includeSeedsLabel')}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {pt('includeSeedsHint')}
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'center', m: 0 }}
          />
        </Box>

        {/* The model-written "why it fits" line per preview pick. Off: no model calls after the
            list is built, so previews are quicker. On by default, as previews always were. */}
        <Box sx={{ px: 0.5 }}>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={formData.explainPicks}
                onChange={(e) => {
                  const explainPicks = e.target.checked
                  setFormData((prev) => ({ ...prev, explainPicks }))
                }}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {pt('explainPicksLabel')}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {pt('explainPicksHint')}
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'center', m: 0 }}
          />
        </Box>

        {/* Web search — titles the web names as like the seeds, kept when the library holds
            them. On by default: every generate searched before this switch existed. */}
        <Section
          icon={<PublicIcon fontSize="small" />}
          title={pt('sectionWebSearch')}
          subtitle={pt('sectionWebSearchSubtitle')}
          theme={theme}
        >
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={formData.webExpand}
                onChange={(e) => {
                  const webExpand = e.target.checked
                  setFormData((prev) => ({ ...prev, webExpand }))
                }}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={500}>
                  {pt('webExpandLabel')}
                </Typography>
                <Typography
                  variant="caption"
                  color={webHintKey === 'webExpandHintNone' ? 'warning.main' : 'text.secondary'}
                >
                  {pt(webHintKey)}
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'center', m: 0 }}
          />
        </Section>

        {/* List size — the range counts generated titles; included seeds come on top. */}
        <Section
          icon={<FormatListNumberedIcon fontSize="small" />}
          title={pt('sectionListSize')}
          subtitle={pt('sectionListSizeSubtitle', {
            min: sizeLimits?.defaultMin ?? '',
            max: sizeLimits?.defaultMax ?? '',
          })}
          theme={theme}
        >
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <TextField
              size="small"
              type="number"
              label={pt('listSizeMin')}
              value={formData.minItems}
              placeholder={sizeLimits ? String(sizeLimits.defaultMin) : ''}
              onChange={(e) => {
                const minItems = e.target.value
                setFormData((prev) => ({ ...prev, minItems }))
              }}
              inputProps={{ min: 1, max: sizeLimits?.ceiling, step: 1 }}
              InputLabelProps={{ shrink: true }}
              sx={{ width: 140 }}
            />
            <TextField
              size="small"
              type="number"
              label={pt('listSizeMax')}
              value={formData.maxItems}
              placeholder={sizeLimits ? String(sizeLimits.defaultMax) : ''}
              onChange={(e) => {
                const maxItems = e.target.value
                setFormData((prev) => ({ ...prev, maxItems }))
              }}
              inputProps={{ min: 1, max: sizeLimits?.ceiling, step: 1 }}
              InputLabelProps={{ shrink: true }}
              sx={{ width: 140 }}
            />
          </Box>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            {pt('listSizeHint')}
          </Typography>
        </Section>

        {/* Text Preferences Section */}
        <Section
          icon={<TuneIcon fontSize="small" />}
          title={pt('sectionPreferences')}
          subtitle={pt('sectionPreferencesSubtitle')}
          theme={theme}
          aiButton={
            <AIButton
              onClick={() => handleGenerateAIPreferences()}
              menu={hasPreferences ? preferencesMenu : undefined}
              loading={generatingAIPreferences}
              disabled={!canGenerate}
              tooltip={pt(hasPreferences ? 'tooltipAIPreferencesChoose' : 'tooltipAIPreferences')}
              theme={theme}
            />
          }
        >
          {/* Generated preferences run to 2-3 paragraphs. Two fixed rows made them unreadable and
              uneditable, so this grows with the text and only scrolls once it's genuinely long. */}
          <TextField
            fullWidth
            multiline
            minRows={4}
            maxRows={18}
            size="small"
            value={formData.textPreferences}
            onChange={(e) => {
              const textPreferences = e.target.value
              setFormData((prev) => ({ ...prev, textPreferences }))
            }}
            placeholder={pt('preferencesPlaceholder')}
          />
        </Section>

        {/* Name Section */}
        <Section
          icon={<TitleIcon fontSize="small" />}
          title={pt('sectionNameTitle')}
          theme={theme}
          aiButton={
            <AIButton
              onClick={() => handleGenerateAIName()}
              menu={hasName ? nameMenu : undefined}
              loading={generatingAIName}
              disabled={!canGenerate}
              tooltip={pt(hasName ? 'tooltipGenerateNameChoose' : 'tooltipGenerateName')}
              theme={theme}
            />
          }
        >
          <TextField
            fullWidth
            size="small"
            value={formData.name}
            onChange={(e) => {
              const name = e.target.value
              setFormData((prev) => ({ ...prev, name }))
            }}
            placeholder={pt('nameExamplePlaceholder')}
          />
        </Section>

        {/* Description Section */}
        <Section
          icon={<DescriptionIcon fontSize="small" />}
          title={pt('sectionDescriptionTitle')}
          subtitle={pt('sectionDescriptionSubtitle')}
          theme={theme}
          aiButton={
            <AIButton
              onClick={() => handleGenerateAIDescription()}
              menu={hasDescription ? descriptionMenu : undefined}
              loading={generatingAIDescription}
              disabled={!canGenerate}
              tooltip={pt(
                hasDescription ? 'tooltipGenerateDescriptionChoose' : 'tooltipGenerateDescription'
              )}
              theme={theme}
            />
          }
        >
          <TextField
            fullWidth
            multiline
            minRows={2}
            maxRows={10}
            size="small"
            value={formData.description}
            onChange={(e) => {
              const description = e.target.value
              setFormData((prev) => ({ ...prev, description }))
            }}
            placeholder={pt('descriptionCuratedPlaceholder')}
          />
        </Section>
      </DialogContent>

      <DialogActions sx={{ px: { xs: 2, sm: 3 }, pb: { xs: 2, sm: 3 }, gap: 1 }}>
        <Button onClick={onClose} variant="outlined" color="inherit">
          {t('common.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={onSubmit}
          disabled={!formData.name}
          startIcon={<PlaylistPlayIcon />}
        >
          {editingChannel ? pt('saveChanges') : pt('createPlaylist')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
