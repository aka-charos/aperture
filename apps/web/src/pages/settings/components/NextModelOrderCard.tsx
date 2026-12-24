import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  Switch,
  Typography,
} from '@mui/material'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import { jobConsoleLink } from '@/pages/jobs/registry'
import { ADMIN_LOCALE } from '@/lib/adminFormat'

interface ModelTitles {
  model: string
  titles: number
}

/** Whether the stored orders are used, and how far they cover the library, counted by the API. */
export interface ModelOrderStatus {
  enabled: boolean
  /** Null when the count could not be made; the switch works all the same. */
  coverage: { total: number; ordered: number; byModel: ModelTitles[] } | null
}

/**
 * The orders a language model made for title pages (core
 * `nextFromHere/orderStore.ts`): whether they are used, how many titles have
 * one, and which model made them. Switching them off keeps them stored;
 * removing one model's makes its titles due again, for a model that turned out
 * poor. Both callbacks answer false when the change could not be made.
 */
export function NextModelOrderCard({
  status,
  onChange,
  onRemove,
}: {
  status: ModelOrderStatus
  onChange: (enabled: boolean) => Promise<boolean>
  onRemove: (model: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Kept while the dialog closes, so its text does not empty on the way out.
  const [removing, setRemoving] = useState<ModelTitles | null>(null)
  const [confirming, setConfirming] = useState(false)
  const number = (value: number) => value.toLocaleString(ADMIN_LOCALE)
  const { enabled, coverage } = status

  const run = async (change: () => Promise<boolean>, failure: string) => {
    setSaving(true)
    setError((await change()) ? null : failure)
    setSaving(false)
  }

  const remove = async () => {
    if (!removing) return
    await run(() => onRemove(removing.model), t('settingsNextFromHere.orderRemoveError'))
    setConfirming(false)
  }

  return (
    <Card id="next-model-order">
      <CardContent>
        <Box display="flex" alignItems="center" gap={1} mb={2}>
          <AutoAwesomeIcon color="primary" />
          <Typography variant="h6">{t('settingsNextFromHere.orderTitle')}</Typography>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('settingsNextFromHere.orderDescription')}
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        <FormControlLabel
          control={
            <Switch
              checked={enabled}
              disabled={saving}
              onChange={(_, checked) => void run(() => onChange(checked), t('settingsNextFromHere.saveError'))}
            />
          }
          label={t('settingsNextFromHere.orderSwitch')}
        />
        {coverage ? (
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" sx={{ mb: 1 }}>
              {t('settingsNextFromHere.orderCoverage', {
                ordered: number(coverage.ordered),
                total: number(coverage.total),
              })}
            </Typography>
            <LinearProgress
              variant="determinate"
              value={coverage.total > 0 ? Math.min(100, (100 * coverage.ordered) / coverage.total) : 0}
            />
            {coverage.byModel.map((made) => (
              <Box key={made.model} display="flex" alignItems="center" flexWrap="wrap" columnGap={1} sx={{ mt: 1 }}>
                <Typography variant="body2" color="text.secondary">
                  {t('settingsNextFromHere.orderByModel', { model: made.model, titles: number(made.titles) })}
                </Typography>
                <Button
                  size="small"
                  color="error"
                  disabled={saving}
                  aria-label={t('settingsNextFromHere.orderRemoveLabel', { model: made.model })}
                  onClick={() => {
                    setRemoving(made)
                    setConfirming(true)
                  }}
                >
                  {t('settingsNextFromHere.orderRemove')}
                </Button>
              </Box>
            ))}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {t('settingsNextFromHere.orderCoverageError')}
          </Typography>
        )}
        <Button component={RouterLink} to={jobConsoleLink('order-next-from-here')} variant="outlined" sx={{ mt: 2 }}>
          {t('settingsNextFromHere.orderJob')}
        </Button>
      </CardContent>

      <Dialog open={confirming} onClose={() => setConfirming(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('settingsNextFromHere.orderRemoveTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('settingsNextFromHere.orderRemoveBody', {
              model: removing?.model ?? '',
              titles: number(removing?.titles ?? 0),
            })}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button color="error" variant="contained" onClick={() => void remove()} disabled={saving}>
            {t('settingsNextFromHere.orderRemove')}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  )
}
