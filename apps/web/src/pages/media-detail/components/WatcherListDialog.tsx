import { useTranslation } from 'react-i18next'
import { useAdminT } from '@/i18n/englishOnly'
import {
  Avatar,
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemAvatar,
  ListItemText,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import FavoriteIcon from '@mui/icons-material/Favorite'
import { useAuth } from '@/hooks/useAuth'
import type { Watcher, WatcherAudience } from '../types'
import { watcherLabel } from '../watcherNames'

interface WatcherListDialogProps {
  open: boolean
  title: string
  watchers: Watcher[]
  /**
   * Who the names were chosen for, as the server decided it. `connections` is a
   * partial list (the viewer and their connections); `all` or absent is the
   * admin's full list.
   */
  audience?: WatcherAudience
  /** People behind the counter who are not named here (connections audience). */
  unnamed?: number
  /** What the unnamed people did: watched it (default) or favorited it. */
  unnamedFooter?: 'watched' | 'favorited'
  onClose: () => void
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}

/**
 * Who watched or favorited a title, by name.
 *
 * Opened from a counter in the community strip. A favoriter who has not played
 * the title arrives with no plays and no date, so their row says nothing about
 * watching it. The strip itself stays
 * anonymous — this is the drill-in, and it only ever renders rows the server
 * chose to send: everyone for an admin, or the viewer and the people they are
 * connected to.
 *
 * A dialog rather than only a tooltip because this page renders on phones and
 * inside MediaDetailModal, where a hover target is not reachable; the tooltip
 * is the desktop shortcut and this is the answer everywhere.
 */
export function WatcherListDialog({
  open,
  title,
  watchers,
  audience,
  unnamed = 0,
  unnamedFooter = 'watched',
  onClose,
}: WatcherListDialogProps) {
  const { t, i18n } = useTranslation()
  const adminT = useAdminT()
  const { user } = useAuth()
  const you = t('mediaDetail.infoCard.watcherYou')
  const partial = audience === 'connections'

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <Box sx={{ flex: 1 }}>{title}</Box>
        <IconButton onClick={onClose} size="small" aria-label={t('common.close')}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0 }}>
        <List dense disablePadding>
          {watchers.map((w) => {
            const label = watcherLabel(w, user?.id, you)
            const details: string[] = []
            if (w.episodesWatched != null) {
              details.push(t('mediaDetail.infoCard.watcherEpisodes', { count: w.episodesWatched }))
            }
            if (w.playCount > 0) {
              details.push(t('mediaDetail.infoCard.watcherPlays', { count: w.playCount }))
            }
            if (w.lastWatched) {
              details.push(
                t('mediaDetail.infoCard.watcherLastWatched', {
                  date: new Date(w.lastWatched).toLocaleDateString(i18n.language),
                })
              )
            }
            return (
              <ListItem key={w.userId} secondaryAction={
                w.favorite ? (
                  <FavoriteIcon
                    sx={{ fontSize: 16, color: 'error.main' }}
                    aria-label={t('mediaDetail.infoCard.favorited')}
                  />
                ) : undefined
              }>
                <ListItemAvatar>
                  <Avatar
                    src={`/api/users/${w.userId}/avatar`}
                    alt=""
                    sx={{ width: 32, height: 32, fontSize: '0.8rem' }}
                  >
                    {initials(w.name)}
                  </Avatar>
                </ListItemAvatar>
                <ListItemText primary={label} secondary={details.join(' · ') || undefined} />
              </ListItem>
            )
          })}
        </List>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', px: 2, py: 1.5 }}
        >
          {partial
            ? t('mediaDetail.infoCard.watchersConnectionsOnly')
            : adminT('adminInline.watchersAdminOnly')}
          {partial && unnamed > 0 && (
            <>
              {' '}
              {unnamedFooter === 'favorited'
                ? t('mediaDetail.infoCard.favoritersUnnamedFooter', { count: unnamed })
                : t('mediaDetail.infoCard.watchersUnnamedFooter', { count: unnamed })}
            </>
          )}
        </Typography>
      </DialogContent>
    </Dialog>
  )
}
