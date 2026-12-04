import { useIsPhone } from '@/hooks/useIsPhone'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  IconButton,
  CircularProgress,
  Button,
  Alert,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck'
import RefreshIcon from '@mui/icons-material/Refresh'
import { PreviewItemCard } from './PreviewItemCard'
import type { Channel, PreviewItem, PreviewMeta } from '../types'

interface PlaylistPreviewDialogProps {
  channel: Channel | null
  items: PreviewItem[]
  /** What the server decided about this list (absent while loading or on an older API). */
  meta?: PreviewMeta | null
  /** The list is shown and its one-line reasons are still being written. */
  reasonsPending?: boolean
  loading: boolean
  error: string | null
  confirming: boolean
  onClose: () => void
  onRemoveItem: (itemId: string) => void
  onConfirm: () => void
  /** Build the list again, picking up seeds made from this preview. */
  onRegenerate?: () => void
  onToggleSeed?: (item: PreviewItem) => void
  seedBusyIds?: Set<string>
  i18nNamespace?: string
}

/**
 * The list a generate *would* write, shown before anything reaches the media server.
 *
 * Items can be dropped here; confirming writes exactly what is left, in this order (the generate
 * call takes the approved ids rather than re-sampling, so the result matches what was on screen).
 * A pick can also be made one of the channel's seeds; Regenerate then builds a fresh list
 * steered by it.
 */
export function PlaylistPreviewDialog({
  channel,
  items,
  meta,
  reasonsPending = false,
  loading,
  error,
  confirming,
  onClose,
  onRemoveItem,
  onConfirm,
  onRegenerate,
  onToggleSeed,
  seedBusyIds,
  i18nNamespace = 'playlists',
}: PlaylistPreviewDialogProps) {
  const { t } = useTranslation()
  const fullScreen = useIsPhone()
  const pt = (key: string, options?: Record<string, unknown>) => t(`${i18nNamespace}.${key}`, options)

  const seedCount = items.filter((item) => item.isSeed && !item.promotedToSeed).length
  const promotedCount = items.filter((item) => item.promotedToSeed).length

  // One line on the web search, worded from the server's decided outcome.
  const webLine =
    meta?.webSearch === 'searched'
      ? pt('previewWebFound', { count: meta.fromWeb })
      : meta?.webSearch === 'unavailable'
        ? pt('previewWebUnavailable')
        : meta?.webSearch === 'noBrief'
          ? pt('previewWebNoBrief')
        : meta?.webSearch === 'off'
          ? pt('previewWebOff')
          : null

  return (
    <Dialog fullScreen={fullScreen} open={!!channel} onClose={confirming ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Box display="flex" justifyContent="space-between" alignItems="center">
          <Box>
            <Typography variant="h6">
              {channel?.name ? pt('previewTitle', { name: channel.name }) : ''}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {loading
                ? pt('previewBuilding')
                : pt('previewSubtitle', { count: items.length })}
            </Typography>
          </Box>
          <IconButton onClick={onClose} size="small" disabled={confirming}>
            <CloseIcon />
          </IconButton>
        </Box>
      </DialogTitle>

      <DialogContent dividers>
        {error ? (
          <Alert severity="error">{error}</Alert>
        ) : loading ? (
          <Box display="flex" flexDirection="column" alignItems="center" gap={2} py={6}>
            <CircularProgress />
            <Typography variant="body2" color="text.secondary">
              {pt('previewBuildingHint')}
            </Typography>
          </Box>
        ) : items.length === 0 ? (
          <Box textAlign="center" py={4}>
            <Typography variant="body1" color="text.secondary">
              {pt('previewEmpty')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {pt('previewEmptyHint')}
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
            {meta?.belowMinimum && (
              <Alert severity="warning">
                {pt('previewBelowMinimum', { count: meta.generated, min: meta.listSize.min })}
              </Alert>
            )}
            {promotedCount > 0 && (
              <Alert
                severity="info"
                action={
                  onRegenerate ? (
                    <Button color="inherit" size="small" onClick={onRegenerate} disabled={confirming}>
                      {pt('previewRegenerate')}
                    </Button>
                  ) : undefined
                }
              >
                {pt('previewPromotedNote', { count: promotedCount })}
              </Alert>
            )}
            {webLine && (
              <Typography variant="caption" color="text.secondary" display="block">
                {webLine}
              </Typography>
            )}
            {meta && meta.webQueries.length > 0 && (
              <Typography variant="caption" color="text.secondary" display="block">
                {pt('previewWebQueries', { queries: meta.webQueries.map((q) => `“${q}”`).join(', ') })}
              </Typography>
            )}
            {meta && meta.themeKeywords.length > 0 && (
              <Typography variant="caption" color="text.secondary" display="block">
                {pt('previewThemeKeywords', { tags: meta.themeKeywords.join(', ') })}
              </Typography>
            )}
            {reasonsPending && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CircularProgress size={12} />
                <Typography variant="caption" color="text.secondary">
                  {pt('previewReasonsPending')}
                </Typography>
              </Box>
            )}
            {seedCount > 0 && (
              <Typography variant="caption" color="text.secondary" display="block">
                {pt('previewSeedNote', { count: seedCount })}
              </Typography>
            )}
            {items.map((item, index) => (
              <PreviewItemCard
                key={item.id}
                item={item}
                rank={index + 1}
                onRemove={onRemoveItem}
                removeDisabled={confirming}
                onToggleSeed={onToggleSeed}
                seedBusy={seedBusyIds?.has(item.id)}
                pt={pt}
              />
            ))}
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        {onRegenerate && (
          <Button
            onClick={onRegenerate}
            disabled={loading || confirming}
            color="inherit"
            startIcon={<RefreshIcon />}
            sx={{ marginInlineEnd: 'auto' }}
          >
            {pt('previewRegenerate')}
          </Button>
        )}
        <Button onClick={onClose} disabled={confirming} color="inherit">
          {t('common.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={onConfirm}
          disabled={loading || confirming || items.length === 0}
          startIcon={
            confirming ? <CircularProgress size={16} color="inherit" /> : <PlaylistAddCheckIcon />
          }
        >
          {confirming ? pt('previewConfirming') : pt('previewConfirm', { count: items.length })}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
