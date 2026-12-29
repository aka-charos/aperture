import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Box, Typography, Paper, Chip, Skeleton, Tooltip, IconButton, Link, Button, useMediaQuery } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import Star from '@mui/icons-material/Star'
import AddToQueue from '@mui/icons-material/AddToQueue'
import PlaylistAddCheck from '@mui/icons-material/PlaylistAddCheck'
import HubOutlined from '@mui/icons-material/HubOutlined'
import { StarRating } from './StarRating.js'
import { getProxiedImageUrl, FALLBACK_POSTER_URL } from './imageUtils.js'
import { usePosterDisplaySettings } from './posterDisplaySettings.js'
import { useLocalizedOverview, type TitleRef } from './localizedText.js'
import { WatchedBadge } from './poster-overlays/WatchedBadge.js'
import { EpisodeProgressBadge } from './poster-overlays/EpisodeProgressBadge.js'
import { neutralFillDeep, onBrandFill } from './themeFills.js'

const StarIcon = Star as unknown as React.ComponentType<{ fontSize?: string }>
const AddToQueueIcon = AddToQueue as unknown as React.ComponentType<{ fontSize?: 'small' | 'medium' | 'large' }>
const PlaylistAddCheckIcon = PlaylistAddCheck as unknown as React.ComponentType<{ fontSize?: 'small' | 'medium' | 'large' }>
const HubOutlinedIcon = HubOutlined as unknown as React.ComponentType<{ fontSize?: 'small' | 'medium' | 'large' }>

export interface MoviePosterProps {
  title: string
  year?: number | null
  posterUrl?: string | null
  rating?: number | null
  /** User's personal rating (1-10) */
  userRating?: number | null
  /** Callback when user rates the content */
  onRate?: (rating: number | null) => void
  /** Recommendation match score (0-1) - only shown when showScore is true */
  score?: number | null
  genres?: string[]
  overview?: string | null
  /**
   * The library title this card shows. With it the card prints the overview's
   * translation into the page's language when one exists; without it (a TMDb
   * card that is not in the library) the overview is printed as given.
   */
  titleRef?: TitleRef
  onClick?: () => void
  size?: 'small' | 'medium' | 'large'
  /** Show the personalized match score badge (for recommendations only) */
  showScore?: boolean
  /** Hide the community rating badge */
  hideRating?: boolean
  /** Hide the user rating button (e.g., on detail pages where it's shown elsewhere) */
  hideUserRating?: boolean
  /**
   * Whether the viewer has finished this title — a played movie, or a series
   * whose every library episode is played. Draws the Emby-style tick.
   *
   * Absent reads as "not watched" rather than "unknown", which is sound only
   * because the one supplier (`useWatchStatus`) answers for the whole library
   * at once. A caller that can only answer for some of its cards should pass
   * nothing at all rather than false for the rest.
   */
  watched?: boolean
  /**
   * For a series the viewer has started: episodes played out of episodes the
   * library holds, specials excluded. Renders `8/24` in the same slot the tick
   * would take, and is ignored once `watched` is true — a finished show gets
   * the tick, never 24/24.
   *
   * Absent means "not started" for a series and "not applicable" for a film,
   * which the badge cannot distinguish and does not need to: both draw nothing.
   */
  episodeProgress?: { watched: number; total: number } | null
  /** Whether this series is in user's watching list */
  isWatching?: boolean
  /** Callback when user toggles watching status */
  onWatchingToggle?: () => void
  /**
   * Hide the watching toggle. It sits under the card's genre line, not over the
   * artwork, which already carries the rating, the watched state and the
   * explore and favourite buttons.
   */
  hideWatchingToggle?: boolean
  /**
   * Keep the watching toggle's line even when this card shows no toggle. For
   * grids mixing movies and series: without it the series cards are a line
   * taller and every row staggers.
   */
  reserveWatchingToggleSpace?: boolean
  /** Callback when user clicks explore button to view similarity graph */
  onExploreClick?: () => void
  /** Hide the explore button */
  hideExploreButton?: boolean
  /**
   * Print no title or year under the poster, for a caller that prints them
   * itself beside it. The image keeps the title as its alternative text.
   */
  hideTitle?: boolean
  /** Hide the year line under the title (e.g. collections / non-movie posters). */
  hideYear?: boolean
  /** When set, shown instead of the default year line under the title (e.g. "2024 · 2h 15m"). */
  metaLine?: string | null
  loading?: boolean
  /** Make poster fill container width with 2:3 aspect ratio (for responsive grids) */
  responsive?: boolean
  /**
   * How many lines the title may use before it is clipped. Defaults to 2: a
   * card is narrow, and one line cut most titles to a word or two ("The
   * Forest O…"), with nothing else on the card to tell them apart. Both lines
   * are reserved whether or not the second is used, so cards in a row still
   * line up, and the year stays outside the clip. Pass 1 only where a row's
   * height matters more than the title.
   */
  titleLines?: 1 | 2
  /**
   * Print the plot under the card instead of in the hover overlay, clamped to a
   * few lines with a "more" control. The overlay is dropped in this mode, since
   * the plot is all it would carry and the card already prints it.
   *
   * Expansion is CONTROLLED, because a grid wants a whole row to open together
   * (one tall card beside three short ones leaves three holes). The labels come
   * from the caller since this package carries no translations.
   */
  overviewBelow?: {
    expanded: boolean
    onToggle: () => void
    moreLabel: string
    lessLabel: string
    /** Lines shown while collapsed. Defaults to 3. */
    lines?: number
  }
  children?: React.ReactNode
}

/**
 * The plot under a card, clamped until expanded. "more" is offered only when
 * the clamp actually cut something, measured rather than guessed from length,
 * since what fits three lines depends on the card's width.
 */
function OverviewBelow({
  text,
  expanded,
  onToggle,
  moreLabel,
  lessLabel,
  lines,
}: {
  text: string
  expanded: boolean
  onToggle: () => void
  moreLabel: string
  lessLabel: string
  lines: number
}) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [clamped, setClamped] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    // Only a collapsed block can say whether it is cut; while expanded the last
    // answer stands, so "less" stays offered on the card that needed it.
    if (!el || expanded) return
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [expanded, text, lines])

  return (
    <Box mt={0.75}>
      <Typography
        ref={ref}
        variant="caption"
        color="text.secondary"
        sx={{
          display: expanded ? 'block' : '-webkit-box',
          WebkitLineClamp: expanded ? 'unset' : lines,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          lineHeight: 1.45,
        }}
      >
        {text}
      </Typography>
      {clamped && (
        <Link
          component="button"
          type="button"
          variant="caption"
          underline="hover"
          aria-expanded={expanded}
          onClick={(e: React.MouseEvent) => {
            // The card navigates on click; this only opens the text.
            e.stopPropagation()
            onToggle()
          }}
          sx={{ fontWeight: 600, verticalAlign: 'baseline' }}
        >
          {expanded ? lessLabel : moreLabel}
        </Link>
      )}
    </Box>
  )
}

const sizeConfig = {
  small: { width: 120, height: 180 },
  medium: { width: 160, height: 240 },
  large: { width: 200, height: 300 },
}

export function MoviePoster({
  title,
  year,
  posterUrl,
  rating,
  userRating,
  onRate,
  score,
  genres: rawGenres,
  overview: originalOverview,
  titleRef,
  onClick,
  size = 'medium',
  showScore = false,
  hideRating = false,
  hideUserRating = false,
  watched = false,
  episodeProgress,
  isWatching = false,
  onWatchingToggle,
  hideWatchingToggle = false,
  reserveWatchingToggleSpace = false,
  onExploreClick,
  hideExploreButton = false,
  hideTitle = false,
  hideYear = false,
  metaLine,
  loading = false,
  responsive = false,
  titleLines = 2,
  overviewBelow,
  children,
}: MoviePosterProps) {
  const [isHovered, setIsHovered] = useState(false)
  // A touch screen has no hover, but a tap still fires mouseenter and never the
  // matching mouseleave, so the zoom and the details overlay stuck on after the
  // first tap. On touch the hover state is never entered, and the control hover
  // reveals (the rating) is shown outright instead.
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)', { noSsr: true })
  const [ratingOpen, setRatingOpen] = useState(false)
  const [imageError, setImageError] = useState(false)
  const [isOffRatio, setIsOffRatio] = useState(false)
  const theme = useTheme()
  const { hideLibraryRatingBadge, watchingLabels, genreLabel } = usePosterDisplaySettings()
  // The hover overlay is the only place most cards show the plot, so its
  // translation is asked for on the first hover rather than for every card on
  // the page (a carousel mounts dozens nobody looks at, and a touch screen never
  // hovers at all). A card printing the plot under itself shows it outright.
  const [hoveredOnce, setHoveredOnce] = useState(false)
  const overview = useLocalizedOverview(overviewBelow || hoveredOnce ? titleRef : undefined, originalOverview)
  const hasOverview = !!overview?.trim()
  // The title under the poster is clipped to `titleLines`; the overlay repeats
  // it only when that clip actually cut something, measured at hover time
  // since what fits depends on the card's width.
  const titleElRef = useRef<HTMLElement | null>(null)
  const [titleClipped, setTitleClipped] = useState(false)
  const handleMouseEnter = () => {
    const el = titleElRef.current
    setTitleClipped(!!el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
    setHoveredOnce(true)
    setIsHovered(true)
  }
  // Not per render: hover and rating state re-render the card constantly.
  const genres = useMemo(() => rawGenres?.map((g) => genreLabel(g)), [rawGenres, genreLabel])
  const dimensions = sizeConfig[size]

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = e.currentTarget
    if (naturalWidth > 0 && naturalHeight > 0) {
      setIsOffRatio(Math.abs(naturalWidth / naturalHeight - 2 / 3) > 0.02)
    }
  }

  // Proxy the image URL through our API to avoid mixed content issues
  const proxiedPosterUrl = getProxiedImageUrl(posterUrl)

  // The top-right corner is a stack, not a slot: rating-or-score chip, then the
  // watched tick. Each one pushes whatever follows it down by its own height
  // plus the 8px gutter, so the offsets below are the running total rather than
  // magic numbers. The chip renders at top 8 with height 24; the tick is 22.
  //
  // The watching toggle is not part of the stack: it sits under the genre line.
  //
  // Top-LEFT is deliberately not used for the tick even though Emby has room
  // there: RankBadge draws a 36–90px square flush into that corner on Top Picks
  // and My Recommendations, and those are precisely the grids where a viewer
  // most often meets something they have already seen.
  const ratingBadgeVisible = !hideRating && !hideLibraryRatingBadge && rating != null
  const scoreBadgeVisible = showScore && score !== undefined && score !== null
  const chipOffset = ratingBadgeVisible || scoreBadgeVisible ? 32 : 0
  const watchedBadgeAnchor = { top: 8 + chipOffset }
  // Tick and pill are one slot, never both: a finished show is a tick, not 24/24.
  const progressVisible = !watched && episodeProgress != null && episodeProgress.total > 0

  if (loading) {
    return (
      <Box sx={{ width: responsive ? '100%' : dimensions.width }}>
        <Skeleton
          variant="rectangular"
          sx={{ 
            width: '100%',
            aspectRatio: '2/3',
            height: responsive ? 'auto' : dimensions.height,
            borderRadius: 1,
          }}
        />
        {/* As tall as the loaded card's title block, so nothing moves when it lands. */}
        <Skeleton variant="text" width="80%" sx={{ mt: 1 }} />
        {titleLines > 1 && <Skeleton variant="text" width="60%" />}
        <Skeleton variant="text" width="40%" />
      </Box>
    )
  }

  // How many lines of plot the hover overlay may show. The plot is all the
  // overlay carries, so it may take most of the poster; the bottom row of
  // buttons is kept clear by the padding below, not by these numbers.
  const overviewLines = size === 'small' ? 6 : size === 'medium' ? 10 : 13
  // The explore and rating buttons sit in the bottom-right corner over the
  // overlay, so the plot stops above them instead of running underneath.
  const bottomButtonsShown = !hideUserRating || (!hideExploreButton && !!onExploreClick)

  return (
    <Box
      sx={{
        width: responsive ? '100%' : dimensions.width,
        cursor: onClick ? 'pointer' : 'default',
      }}
      onClick={onClick}
    >
      <Paper
        elevation={isHovered ? 8 : 3}
        onMouseEnter={canHover ? handleMouseEnter : undefined}
        onMouseLeave={canHover ? () => setIsHovered(false) : undefined}
        sx={{
          position: 'relative',
          width: '100%',
          aspectRatio: '2/3',
          height: responsive ? 'auto' : dimensions.height,
          borderRadius: 2,
          overflow: 'hidden',
          backgroundColor: neutralFillDeep,
          transition: 'transform 0.3s ease, box-shadow 0.3s ease',
          transform: isHovered ? 'scale(1.05)' : 'scale(1)',
        }}
      >
        {posterUrl && !imageError ? (
          <>
            {/* Library artwork isn't guaranteed 2:3 — objectFit: 'cover' would crop
                off-ratio posters top/bottom. Off-ratio posters render with 'contain'
                plus a blurred fill behind. The blur layer is rendered ONLY for
                off-ratio images: a grid can hold hundreds of posters, and a
                composited blur on every one exhausts GPU tile memory (blank,
                flickering cards). */}
            {isOffRatio && (
              <Box
                component="img"
                src={proxiedPosterUrl}
                alt=""
                aria-hidden
                loading="lazy"
                decoding="async"
                sx={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  filter: 'blur(20px)',
                  transform: 'scale(1.15)',
                }}
              />
            )}
            <Box
              component="img"
              src={proxiedPosterUrl}
              alt={title}
              // Only near the screen: Browse adds 50 cards a page, and eager posters
              // queued ahead of the app's own requests on the browser's few
              // connections to this host. Portraits do the same (usePersonPortrait).
              loading="lazy"
              decoding="async"
              onLoad={handleImageLoad}
              onError={() => setImageError(true)}
              sx={{
                position: 'relative',
                width: '100%',
                height: '100%',
                objectFit: isOffRatio ? 'contain' : 'cover',
              }}
            />
          </>
        ) : (
          <Box
            component="img"
            src={FALLBACK_POSTER_URL}
            alt={title}
            sx={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        )}

        {/* Community rating badge - top right */}
        {!hideRating && !hideLibraryRatingBadge && rating != null && (
          <Chip
            icon={<StarIcon fontSize="small" />}
            label={Number(rating).toFixed(1)}
            size="small"
            sx={{
              position: 'absolute',
              top: 8,
              right: 8,
              backgroundColor: 'rgba(0, 0, 0, 0.75)',
              color: 'warning.main',
              fontWeight: 600,
              fontSize: '0.7rem',
              height: 24,
              '& .MuiChip-icon': {
                color: 'warning.main',
              },
              zIndex: 2,
            }}
          />
        )}

        {/* Watch state — tick when finished, position when partway through. Above
            the hover overlay so it stays legible while the card is being read. */}
        {watched && <WatchedBadge sx={watchedBadgeAnchor} />}
        {progressVisible && (
          <EpisodeProgressBadge
            watched={episodeProgress.watched}
            total={episodeProgress.total}
            sx={watchedBadgeAnchor}
          />
        )}

        {/* Bottom right button group: Explore + Heart */}
        <Box
          sx={{
            position: 'absolute',
            bottom: 8,
            right: 8,
            zIndex: 4,
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
          }}
        >
          {/* Explore button - opens similarity graph */}
          {!hideExploreButton && onExploreClick && (
            <Tooltip title="Explore similar content" arrow>
              <IconButton
                onClick={(e) => {
                  e.stopPropagation()
                  onExploreClick()
                }}
                size="small"
                sx={{
                  backgroundColor: 'rgba(0, 0, 0, 0.6)',
                  color: 'white',
                  backdropFilter: 'blur(4px)',
                  transition: 'all 0.2s ease',
                  '&:hover': {
                    backgroundColor: alpha(theme.palette.secondary.main, 0.9),
                    color: onBrandFill(theme),
                    transform: 'scale(1.1)',
                  },
                }}
              >
                <HubOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          
          {/* User rating button — revealed on hover (or while the picker is open) so the
              poster art stays clean until the user interacts with the card. */}
          {!hideUserRating && (
            <Box
              onClick={(e) => {
                // Stop propagation so clicking the rating doesn't trigger poster onClick
                e.stopPropagation()
              }}
              sx={{
                backgroundColor: 'rgba(0, 0, 0, 0.6)',
                borderRadius: '50%',
                p: 0.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backdropFilter: 'blur(4px)',
                opacity: isHovered || ratingOpen || !canHover ? 1 : 0,
                pointerEvents: isHovered || ratingOpen || !canHover ? 'auto' : 'none',
                transition: 'opacity 0.25s ease, background-color 0.2s ease',
                '&:hover': {
                  backgroundColor: 'rgba(0, 0, 0, 0.8)',
                },
              }}
            >
              <StarRating
                value={userRating ?? null}
                onChange={onRate}
                size="small"
                readOnly={!onRate}
                onOpenChange={setRatingOpen}
              />
            </Box>
          )}
        </Box>

        {/* Custom children (for badges like play count, favorite icon, etc.) */}
        {children}

        {/* Hover overlay: the plot. Title, year and genres are printed under the
            poster already, so repeating them here only covered the artwork with
            a second copy; the title comes back only when its line under the
            poster was clipped. With neither there is nothing to show. */}
        {!overviewBelow && (hasOverview || titleClipped) && (
        <Box
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.88) 60%, rgba(0,0,0,0.55) 100%)',
            opacity: isHovered ? 1 : 0,
            transition: 'opacity 0.3s ease',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            p: 1.5,
            pb: bottomButtonsShown ? 6 : 1.5,
            zIndex: 1,
          }}
        >
          {titleClipped && (
            <Typography
              variant="body2"
              fontWeight={700}
              sx={{ color: 'white', lineHeight: 1.2, mb: hasOverview ? 0.5 : 0 }}
            >
              {title}
            </Typography>
          )}
          {hasOverview && (
            <Typography
              variant="body2"
              sx={{
                color: 'grey.200',
                lineHeight: 1.45,
                display: '-webkit-box',
                WebkitLineClamp: overviewLines,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                fontSize: size === 'small' ? '0.75rem' : '0.825rem',
              }}
            >
              {overview}
            </Typography>
          )}
        </Box>
        )}

        {/* Personalized match score badge - only on recommendations */}
        {showScore && score !== undefined && score !== null && (
          <Tooltip
            title="How well this movie matches your taste based on your watch history, preferences, and viewing patterns"
            arrow
            placement="bottom"
          >
            <Chip
              label={`${(score * 100).toFixed(0)}% Match`}
              size="small"
              sx={{
                position: 'absolute',
                top: 8,
                right: 8,
                fontWeight: 700,
                fontSize: '0.7rem',
                height: 24,
                backgroundColor: alpha(theme.palette.secondary.main, 0.9),
                color: onBrandFill(theme),
                zIndex: 3,
                '& .MuiChip-label': {
                  px: 1,
                },
              }}
            />
          </Tooltip>
        )}
      </Paper>

      {/* Title and metadata below poster */}
      <Box sx={{ '&:not(:empty)': { mt: 1 } }}>
        {/* "Title (2016)" on one line: a year on a line of its own spent a whole
            row of every card on four digits. The year sits outside the
            ellipsis, so a long title is clipped and its year still reads. A
            caller's metaLine ("2024 · 2h 15m") keeps its own line, since it
            carries more than the year. */}
        {(() => {
          if (hideTitle) return null
          const inlineYear = !hideYear && !(metaLine != null && metaLine !== '') && year != null
          const yearText = inlineYear ? `(${year})` : null
          return titleLines > 1 ? (
            // Both lines reserved whether or not the second is used, so a
            // one-line title does not shorten its card and stagger the row.
            // The year stays outside the clamp, as in the one-line form: a
            // title too long for both lines loses words, never its year,
            // which sits at the end of the title's last line.
            <Box sx={{ minHeight: `${1.3 * titleLines}em` }}>
              <Box
                display="flex"
                gap={0.5}
                minWidth={0}
                title={yearText ? `${title} ${yearText}` : title}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography
                    ref={titleElRef}
                    variant="body2"
                    fontWeight={500}
                    sx={{
                      lineHeight: 1.3,
                      display: '-webkit-box',
                      WebkitLineClamp: titleLines,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {title}
                  </Typography>
                </Box>
                {yearText && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ lineHeight: 1.3, flexShrink: 0, alignSelf: 'flex-end' }}
                  >
                    {yearText}
                  </Typography>
                )}
              </Box>
            </Box>
          ) : (
            <Box
              display="flex"
              alignItems="baseline"
              gap={0.5}
              minWidth={0}
              title={yearText ? `${title} ${yearText}` : title}
            >
              <Typography ref={titleElRef} variant="body2" fontWeight={500} noWrap sx={{ lineHeight: 1.3, minWidth: 0 }}>
                {title}
              </Typography>
              {yearText && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ lineHeight: 1.3, flexShrink: 0 }}
                >
                  {yearText}
                </Typography>
              )}
            </Box>
          )
        })()}
        {!hideYear && metaLine != null && metaLine !== '' && (
          <Typography variant="caption" color="text.secondary" display="block">
            {metaLine}
          </Typography>
        )}
        {genres && genres.length > 0 && (
          <Typography variant="caption" color="text.secondary" noWrap display="block" title={genres.join(', ')}>
            {genres.slice(0, 3).join(' · ')}
          </Typography>
        )}
        {(() => {
          const showToggle = !hideWatchingToggle && onWatchingToggle != null
          if (!showToggle && !reserveWatchingToggleSpace) return null
          const button = (
            <Button
              size="small"
              variant={isWatching ? 'contained' : 'outlined'}
              startIcon={
                isWatching ? <PlaylistAddCheckIcon fontSize="small" /> : <AddToQueueIcon fontSize="small" />
              }
              // A reserved slot renders the same button hidden, so its height
              // matches a real one exactly whatever the theme does to buttons.
              aria-hidden={showToggle ? undefined : true}
              tabIndex={showToggle ? undefined : -1}
              onClick={(e) => {
                // The card itself opens the title; this only toggles the list.
                e.stopPropagation()
                onWatchingToggle?.()
              }}
              sx={{
                mt: 0.75,
                py: 0.25,
                px: 1,
                minHeight: 0,
                fontSize: '0.7rem',
                textTransform: 'none',
                maxWidth: '100%',
                ...(showToggle ? {} : { visibility: 'hidden' }),
                '& .MuiButton-startIcon': { mr: 0.5 },
                '& .MuiButton-startIcon > *:nth-of-type(1)': { fontSize: 16 },
              }}
            >
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {isWatching ? watchingLabels.watching : watchingLabels.add}
              </Box>
            </Button>
          )
          return showToggle ? (
            <Tooltip
              title={isWatching ? watchingLabels.removeTooltip : watchingLabels.addTooltip}
              arrow
            >
              {button}
            </Tooltip>
          ) : (
            button
          )
        })()}
        {overviewBelow && overview && (
          <OverviewBelow
            text={overview}
            expanded={overviewBelow.expanded}
            onToggle={overviewBelow.onToggle}
            moreLabel={overviewBelow.moreLabel}
            lessLabel={overviewBelow.lessLabel}
            lines={overviewBelow.lines ?? 3}
          />
        )}
      </Box>
    </Box>
  )
}

