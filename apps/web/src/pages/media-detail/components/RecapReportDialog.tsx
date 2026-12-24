import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from '@mui/material'
import { RECAP_REPORT_NOTE_MAX, RECAP_REPORT_REASONS, type RecapReportReason } from '../hooks/useSeasonRecaps'

/**
 * "Wrong video?": why the recap is wrong, and an optional note, for the
 * admin who rules on it. Sending changes nothing for anyone but the cover
 * (core recaps/reports.ts); the row says so once it is sent.
 */
export function RecapReportDialog({
  open,
  onClose,
  onSend,
}: {
  open: boolean
  onClose: () => void
  /** Resolves to whether the report was taken; the dialog closes on success. */
  onSend: (reason: RecapReportReason, note: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState<RecapReportReason | null>(null)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)

  const send = async () => {
    if (!reason) return
    setSending(true)
    const ok = await onSend(reason, note)
    setSending(false)
    if (ok) {
      setReason(null)
      setNote('')
    }
    onClose()
  }

  return (
    <Dialog open={open} onClose={sending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('mediaDetail.seasons.recap.reportDialog.title')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('mediaDetail.seasons.recap.reportDialog.body')}
        </Typography>
        <RadioGroup value={reason ?? ''} onChange={(e) => setReason(e.target.value as RecapReportReason)}>
          {RECAP_REPORT_REASONS.map((r) => (
            <FormControlLabel
              key={r}
              value={r}
              control={<Radio size="small" />}
              label={t(`mediaDetail.seasons.recap.reportDialog.reasons.${r}`)}
            />
          ))}
        </RadioGroup>
        <TextField
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, RECAP_REPORT_NOTE_MAX))}
          label={t('mediaDetail.seasons.recap.reportDialog.note')}
          multiline
          minRows={2}
          fullWidth
          size="small"
          sx={{ mt: 1.5 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={sending}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={send}
          disabled={!reason || sending}
          startIcon={sending ? <CircularProgress size={14} color="inherit" /> : undefined}
        >
          {t('mediaDetail.seasons.recap.reportDialog.send')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
