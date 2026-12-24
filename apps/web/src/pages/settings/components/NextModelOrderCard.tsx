import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  FormControlLabel,
  LinearProgress,
  Switch,
  Typography,
} from '@mui/material'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import { jobConsoleLink } from '@/pages/jobs/registry'
import { ADMIN_LOCALE } from '@/lib/adminFormat'

/** How far the stored orders cover the library, counted by the API. */
export interface ModelOrderStatus {
  enabled: boolean
  total: number
  ordered: number
  byModel: Array<{ model: string; titles: number }>
}

/**
 * The orders a language model made for title pages (core
 * `nextFromHere/orderStore.ts`): whether they are used, how many titles have
 * one, and which model made them. Switching them off keeps them stored.
 */
export function NextModelOrderCard({
  status,
  onChange,
}: {
  status: ModelOrderStatus
  onChange: (enabled: boolean) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const number = (value: number) => value.toLocaleString(ADMIN_LOCALE)

  const toggle = async (enabled: boolean) => {
    setSaving(true)
    setFailed(!(await onChange(enabled)))
    setSaving(false)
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
        {failed && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {t('settingsNextFromHere.saveError')}
          </Alert>
        )}
        <FormControlLabel
          control={
            <Switch checked={status.enabled} disabled={saving} onChange={(_, checked) => void toggle(checked)} />
          }
          label={t('settingsNextFromHere.orderSwitch')}
        />
        <Box sx={{ mt: 2 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('settingsNextFromHere.orderCoverage', { ordered: number(status.ordered), total: number(status.total) })}
          </Typography>
          <LinearProgress
            variant="determinate"
            value={status.total > 0 ? Math.min(100, (100 * status.ordered) / status.total) : 0}
          />
          {status.byModel.map(({ model, titles }) => (
            <Typography key={model} variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t('settingsNextFromHere.orderByModel', { model, titles: number(titles) })}
            </Typography>
          ))}
        </Box>
        <Button component={RouterLink} to={jobConsoleLink('order-next-from-here')} variant="outlined" sx={{ mt: 2 }}>
          {t('settingsNextFromHere.orderJob')}
        </Button>
      </CardContent>
    </Card>
  )
}
