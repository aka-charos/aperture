import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
  Typography,
  Button,
  Card,
  CardContent,
  Divider,
  Chip,
  Avatar,
  Stack,
} from '@mui/material'
import PersonIcon from '@mui/icons-material/Person'
import BusinessIcon from '@mui/icons-material/Business'
import LinkIcon from '@mui/icons-material/Link'
import LocalOfferIcon from '@mui/icons-material/LocalOffer'
import StreamIcon from '@mui/icons-material/Stream'
import CollectionsIcon from '@mui/icons-material/Collections'
import CameraRollIcon from '@mui/icons-material/CameraRoll'
import MusicNoteIcon from '@mui/icons-material/MusicNote'
import ContentCutIcon from '@mui/icons-material/ContentCut'
import EventIcon from '@mui/icons-material/Event'
import UpdateIcon from '@mui/icons-material/Update'
import { Link as RouterLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getProxiedImageUrl } from '@aperture/ui'
import type { Media, Actor, StudioItem } from '../types'
import { isMovie } from '../types'
import {
  badgeLinksTo,
  franchisePath,
  imdbUrl,
  personPath,
  studioPath,
  tmdbUrl,
  tvdbUrl,
} from '../helpers'
import { StudioLogo } from '../../../components/StudioLogo'
import { addedDateLines } from '../addedDates'

interface MediaInfoCardProps {
  media: Media
}

/** Cast shown before the count takes over. */
const CAST_SHOWN = 12

/**
 * Below this width every row puts its label on a line of its own and gives
 * the values the whole width.
 *
 * Beside the label, the values of a phone-width card got what the 7rem gutter
 * left over — about 60% of the card — so the cast ran one name per line and
 * the studios wrapped twice as often as they needed to, beside a gutter that
 * held one word and then nothing for the rest of the list. EVERY row stacks,
 * short ones included: a date or a collection name left beside its label
 * would start its value 136px in while the lists below start at the edge,
 * and a card with two value rails reads as misaligned.
 *
 * Measured on CardContent, whose container size is its content box, so the
 * card itself is about 2rem wider than this (CardContent's padding) when rows
 * start to stack. A container query, not a breakpoint: the assistant dock and
 * MediaDetailModal narrow the card at any window width.
 */
const INFO_CARD_NARROW = '@container infoCard (max-width: 30rem)'

function getActors(media: Media): Actor[] {
  return media.actors || []
}

function getStudios(media: Media): StudioItem[] {
  return media.studios || []
}

/**
 * One metadata group: a label in a fixed gutter, its values beside it — or,
 * on a narrow card, above them (`INFO_CARD_NARROW`).
 *
 * Every group here used to be a `subtitle1` heading with an icon, a divider
 * above it and a chip row below — three lines and a rule to show, in the worst
 * case, a single name. Ten of those stacked was most of the card's height and
 * all of its noise.
 */
function FactRow({
  icon,
  label,
  children,
}: {
  icon: ReactNode
  label: string
  children: ReactNode
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        // The gutter is the label's basis PLUS this gap, so a row using 2
        // would put its values 8px off the rail every other row sits on.
        columnGap: 3,
        rowGap: 0.5,
        py: 1,
        [INFO_CARD_NARROW]: { rowGap: 1 },
      }}
    >
      <FactLabel icon={icon} label={label} />
      <Box sx={{ flex: '1 1 14rem', minWidth: 0 }}>{children}</Box>
    </Box>
  )
}

/**
 * A row's label: icon and caption.
 *
 * `gutter` (the default) is the label half of a FactRow. Always the same 7rem
 * gutter on a wide card, which is what lets the values line up down a single
 * rail, where a label that sized itself to its own text put them at a
 * different x on every row. On a narrow card (`INFO_CARD_NARROW`) it
 * takes the whole line instead, and every row's values start at the card edge.
 *
 * `minHeight` is one chip tall. Rows align their label to the TOP of the block
 * it names — a "Cast" that centred itself against forty names ended up beside
 * the twentieth, naming nothing — and without a floor the caption
 * would sit 3px high against a first row of chips. Above its values the floor
 * has nothing to line up with, so it goes.
 *
 * `above` is a heading over its values at every width (the crew groups).
 */
function FactLabel({
  icon,
  label,
  placement = 'gutter',
}: {
  icon: ReactNode
  label: string
  placement?: 'gutter' | 'above'
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        color: 'text.secondary',
        '& .MuiSvgIcon-root': { fontSize: 16 },
        ...(placement === 'gutter'
          ? {
              flex: '0 0 7rem',
              minHeight: 24,
              // After the base values on purpose: this is the override.
              [INFO_CARD_NARROW]: { flexBasis: '100%', minHeight: 0 },
            }
          : { mb: 0.75 }),
      }}
    >
      {icon}
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  )
}

export function MediaInfoCard({ media }: MediaInfoCardProps) {
  const { t, i18n } = useTranslation()
  // Critic scores, awards and the director/writer credits are not here any
  // more: they render once, at the top of the page, beside the community
  // rating and under the title. See MediaHero.
  //
  // Community watch counts left for the same reason — they are a line in the
  // hero now. See CommunityStrip.
  //
  // MDBList lists a provider once per way of watching (rent, buy, plan), so a
  // row stored before enrichment deduplicated reads "Apple TV Store" twice.
  // One chip per provider, and duplicate React keys with it gone.
  const streamingProviders = (media.streaming_providers ?? []).filter(
    (p, i, all) => all.findIndex((q) => q.id === p.id) === i
  )
  const hasStreamingProviders = streamingProviders.length > 0
  const actors = getActors(media)
  const studios = getStudios(media)
  const extraActors = Math.max(0, actors.length - CAST_SHOWN)
  // The cut used to be silent, then it was a count, and a count is a question
  // with no way to answer it — the twelfth name is where a supporting cast
  // starts being the interesting part. Collapsed by default because a full
  // cast is forty rows and most readers want the leads.
  const [castExpanded, setCastExpanded] = useState(false)
  const shownActors = castExpanded ? actors : actors.slice(0, CAST_SHOWN)

  // The three below-the-line craft credits. They share a row because each one
  // is a name or two: given a heading and a rule apiece they cost about 180px
  // to say "Robby Müller", "Björk", "François Gédigier".
  //
  // auto-fit rather than three fixed columns — the row becomes two-up and then
  // one-up on its own as the container narrows, with no media query.
  const crewGroups: Array<{ id: string; icon: ReactNode; label: string; names: string[] }> = []
  if (isMovie(media)) {
    if (media.cinematographers && media.cinematographers.length > 0) {
      crewGroups.push({
        id: 'cinematography',
        icon: <CameraRollIcon />,
        label: t('mediaDetail.infoCard.cinematography'),
        names: media.cinematographers,
      })
    }
    if (media.composers && media.composers.length > 0) {
      crewGroups.push({
        id: 'music',
        icon: <MusicNoteIcon />,
        label: t('mediaDetail.infoCard.music'),
        names: media.composers,
      })
    }
    if (media.editors && media.editors.length > 0) {
      crewGroups.push({
        id: 'editing',
        icon: <ContentCutIcon />,
        label: t('mediaDetail.infoCard.editing'),
        names: media.editors,
      })
    }
  }

  // What the hero's score badges do not already link. IMDb and TMDb are
  // reachable from the badge that carries their score, which is where a reader
  // looks for them — but a badge only exists where we hold a score, so an
  // un-enriched title would otherwise lose the link along with the number.
  // This row is that fallback, not a second copy of it.
  const dates = addedDateLines(
    media.date_added,
    isMovie(media) ? null : media.last_media_added_at,
    i18n.language
  )

  const externalLinks: Array<{ id: string; label: string; href: string }> = []
  const imdb = imdbUrl(media)
  if (imdb && !badgeLinksTo(media, 'imdb')) {
    externalLinks.push({ id: 'imdb', label: t('mediaDetail.infoCard.linkImdb'), href: imdb })
  }
  const tmdb = tmdbUrl(media)
  if (tmdb && !badgeLinksTo(media, 'tmdb')) {
    externalLinks.push({ id: 'tmdb', label: t('mediaDetail.infoCard.linkTmdb'), href: tmdb })
  }
  // No badge carries a TVDb score, so this one is always the only route to it.
  const tvdb = tvdbUrl(media)
  if (tvdb) {
    externalLinks.push({ id: 'tvdb', label: t('mediaDetail.infoCard.linkTvdb'), href: tvdb })
  }

  // The card's groups, top to bottom. A rule SEPARATES two groups, so each
  // one is drawn only when a group above it rendered: drawn unconditionally,
  // a title with no collection or keywords opened the card with a line above
  // nothing.
  const hasHead = (isMovie(media) && !!media.collection_name) || (media.keywords?.length ?? 0) > 0
  const hasCast = actors.length > 0
  const hasCrew = crewGroups.length > 0
  const hasTail =
    studios.length > 0 ||
    externalLinks.length > 0 ||
    hasStreamingProviders ||
    !!dates.added ||
    !!dates.updated
  // Nothing to say: no card at all, rather than an empty box of padding.
  if (!hasHead && !hasCast && !hasCrew && !hasTail) return null

  return (
    <Card sx={{ backgroundColor: 'background.paper', borderRadius: 2 }}>
      <CardContent sx={{ containerType: 'inline-size', containerName: 'infoCard' }}>
        {isMovie(media) && media.collection_name && (
          <FactRow icon={<CollectionsIcon />} label={t('mediaDetail.infoCard.partOfCollection')}>
            {/* The page lists every part: what is on the server and what is
                missing, with requests. Addressed by the TMDb id, so a title
                enriched before collection ids were stored stays plain text. */}
            {media.collection_id ? (
              <Typography
                variant="body2"
                fontWeight={500}
                color="primary"
                component={RouterLink}
                to={franchisePath(media.collection_id)}
                sx={{ textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
              >
                {media.collection_name}
              </Typography>
            ) : (
              <Typography variant="body2" fontWeight={500}>
                {media.collection_name}
              </Typography>
            )}
          </FactRow>
        )}

        {media.keywords && media.keywords.length > 0 && (
          <FactRow icon={<LocalOfferIcon />} label={t('mediaDetail.infoCard.keywords')}>
            <Stack direction="row" flexWrap="wrap" gap={0.5}>
              {media.keywords.slice(0, 10).map((keyword) => (
                <Chip
                  key={keyword}
                  label={keyword}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: '0.7rem' }}
                />
              ))}
            </Stack>
          </FactRow>
        )}

        {hasCast && (
          <>
            {hasHead && <Divider sx={{ my: 1.5 }} />}
            <FactRow icon={<PersonIcon />} label={t('mediaDetail.infoCard.cast')}>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
                {shownActors.map((actor, idx) => (
                  <Box
                    key={idx}
                    component={RouterLink}
                    to={personPath(actor.name)}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      textDecoration: 'none',
                      color: 'inherit',
                      borderRadius: 1,
                    }}
                  >
                    <Avatar
                      src={getProxiedImageUrl(actor.thumb)}
                      sx={{ width: 32, height: 32, bgcolor: 'grey.700' }}
                    >
                      <PersonIcon fontSize="small" />
                    </Avatar>
                    <Box>
                      <Typography variant="body2" fontWeight={500} color="primary" lineHeight={1.3}>
                        {actor.name}
                      </Typography>
                      {actor.role && (
                        <Typography variant="caption" color="text.secondary" lineHeight={1.2}>
                          {actor.role}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                ))}
                {extraActors > 0 && (
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => setCastExpanded((open) => !open)}
                    sx={{ minWidth: 0, px: 0.5, fontSize: '0.75rem', textTransform: 'none' }}
                  >
                    {castExpanded
                      ? t('common.showLess')
                      : t('mediaDetail.hero.plusMore', { count: extraActors })}
                  </Button>
                )}
              </Box>
            </FactRow>
          </>
        )}

        {hasCrew && (
          <>
            {(hasHead || hasCast) && <Divider sx={{ my: 1.5 }} />}
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
                gap: 2,
                py: 1,
              }}
            >
              {crewGroups.map(({ id, icon, label, names }) => (
                <Box key={id}>
                  <FactLabel placement="above" icon={icon} label={label} />
                  <Stack direction="row" flexWrap="wrap" gap={0.5}>
                    {names.map((name) => (
                      <Chip
                        key={name}
                        label={name}
                        size="small"
                        variant="outlined"
                        component={RouterLink}
                        to={personPath(name)}
                        clickable
                      />
                    ))}
                  </Stack>
                </Box>
              ))}
            </Box>
          </>
        )}

        {hasTail && (hasHead || hasCast || hasCrew) && <Divider sx={{ my: 1.5 }} />}

        {studios.length > 0 && (
          <FactRow icon={<BusinessIcon />} label={t('mediaDetail.infoCard.studios')}>
            <Stack direction="row" flexWrap="wrap" gap={0.5}>
              {studios.map((studio, idx) => {
                const studioName = typeof studio === 'string' ? studio : studio.name
                const logo = media.studio_logos?.[studioName]
                return (
                  <Chip
                    key={`${studioName}-${idx}`}
                    label={
                      logo ? (
                        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                          <StudioLogo logo={logo} name="" height={10} fallback={null} />
                          {studioName}
                        </Box>
                      ) : (
                        studioName
                      )
                    }
                    size="small"
                    variant="outlined"
                    component={RouterLink}
                    to={studioPath(studioName)}
                    clickable
                  />
                )
              })}
            </Stack>
          </FactRow>
        )}

        {externalLinks.length > 0 && (
          <FactRow icon={<LinkIcon />} label={t('mediaDetail.infoCard.externalLinks')}>
            <Stack direction="row" flexWrap="wrap" gap={0.5}>
              {externalLinks.map(({ id, label, href }) => (
                <Chip
                  key={id}
                  label={label}
                  size="small"
                  component="a"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  clickable
                />
              ))}
            </Stack>
          </FactRow>
        )}

        {/* When the media server added it, not when this app first saw it (an
            import would date the whole library to one afternoon). Absent until
            a library sync has read the server's date. */}
        {dates.added && (
          <FactRow icon={<EventIcon />} label={t('mediaDetail.infoCard.dateAdded')}>
            <Typography variant="body2">{dates.added}</Typography>
          </FactRow>
        )}

        {/* Series: when the server last added an episode (a new season), shown
            only on a later day than Added (addedDates.ts). */}
        {dates.updated && (
          <FactRow icon={<UpdateIcon />} label={t('mediaDetail.infoCard.dateUpdated')}>
            <Typography variant="body2">{dates.updated}</Typography>
          </FactRow>
        )}

        {/* Last, and it opened the card until now. Where else this title can be
            streamed is about other services, not about the film — it is the
            one row here a reader who came for the film itself never wanted
            first. */}
        {hasStreamingProviders && (
          <FactRow icon={<StreamIcon />} label={t('mediaDetail.infoCard.alsoAvailableOn')}>
            <Stack direction="row" flexWrap="wrap" gap={0.5}>
              {streamingProviders.map((provider) => (
                <Chip
                  key={provider.id}
                  label={provider.name}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: '0.7rem' }}
                />
              ))}
            </Stack>
          </FactRow>
        )}
      </CardContent>
    </Card>
  )
}
