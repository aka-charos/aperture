/**
 * The Jobs page's Chains tab: jobs that run one after another, each starting
 * when the one before it ends, on a schedule or from Run now.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import { formatJobName } from '../constants'
import type { Job } from '../types'
import { ChainCard } from './ChainCard'
import { ChainEditorDialog } from './ChainEditorDialog'
import { ChainHistoryDialog } from './ChainHistoryDialog'
import type { ChainStep, ChainTemplate, JobChain } from './types'
import { ChainRequestError, useJobChains } from './useJobChains'

interface ChainsTabProps {
  jobs: Job[]
  /** Switches a job's own schedule off, as the Schedule tab's switch does. */
  onSwitchOffJobSchedule: (jobName: string) => Promise<void>
}

type EditorState =
  | { open: false }
  | {
      open: true
      chain: JobChain | null
      initial: { name: string; steps: ChainStep[] } | null
      /**
       * A new chain the server saved although it refused the save (its
       * schedule could not be applied): Save again edits this one instead of
       * creating a second.
       */
      savedId?: string
    }

export function ChainsTab({ jobs, onSwitchOffJobSchedule }: ChainsTabProps) {
  const { t } = useTranslation()
  const chains = useJobChains()
  const [editor, setEditor] = useState<EditorState>({ open: false })
  const [historyChain, setHistoryChain] = useState<JobChain | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<JobChain | null>(null)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)

  const templateName = (template: ChainTemplate) => t(`admin.jobsPage.chains.templates.${template.id}.name`)

  const openTemplate = (template: ChainTemplate) => {
    setMenuAnchor(null)
    setEditor({ open: true, chain: null, initial: { name: templateName(template), steps: template.steps } })
  }

  /** Runs an action on one chain, showing the server's words when it refuses. */
  const act = async (chainId: string, action: () => Promise<void>) => {
    setBusy((prev) => new Set(prev).add(chainId))
    try {
      chains.setError(null)
      await action()
    } catch (err) {
      chains.setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy((prev) => {
        const next = new Set(prev)
        next.delete(chainId)
        return next
      })
    }
  }

  const templateCards = (
    <Box
      display="grid"
      gridTemplateColumns="repeat(auto-fill, minmax(min(100%, 300px), 1fr))"
      gap={2}
    >
      {chains.templates.map((template) => (
        <Paper key={template.id} variant="outlined" sx={{ p: 2, borderRadius: 2, display: 'flex', flexDirection: 'column' }}>
          <Typography variant="subtitle2" fontWeight={600}>
            {templateName(template)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t(`admin.jobsPage.chains.templates.${template.id}.description`)}
          </Typography>
          <Box display="flex" flexWrap="wrap" gap={0.5} mb={1.5}>
            {template.steps.map((step, index) => (
              <Chip key={step.job} size="small" variant="outlined" label={`${index + 1}. ${formatJobName(step.job, t)}`} />
            ))}
          </Box>
          <Box mt="auto">
            <Button size="small" onClick={() => openTemplate(template)}>
              {t('admin.jobsPage.chains.useTemplate')}
            </Button>
          </Box>
        </Paper>
      ))}
    </Box>
  )

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={2}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'flex-start' }}
        mb={3}
      >
        <Box>
          <Typography variant="h6" fontWeight={600} gutterBottom>
            {t('admin.jobsPage.chains.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('admin.jobsPage.chains.subtitle')}
          </Typography>
        </Box>
        <Box flexShrink={0}>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            endIcon={chains.templates.length > 0 ? <ArrowDropDownIcon /> : undefined}
            onClick={(e) =>
              chains.templates.length > 0
                ? setMenuAnchor(e.currentTarget)
                : setEditor({ open: true, chain: null, initial: null })
            }
          >
            {t('admin.jobsPage.chains.newChain')}
          </Button>
          <Menu anchorEl={menuAnchor} open={menuAnchor != null} onClose={() => setMenuAnchor(null)}>
            <MenuItem
              onClick={() => {
                setMenuAnchor(null)
                setEditor({ open: true, chain: null, initial: null })
              }}
            >
              <ListItemText primary={t('admin.jobsPage.chains.blankChain')} />
            </MenuItem>
            <Divider />
            {chains.templates.map((template) => (
              <MenuItem key={template.id} onClick={() => openTemplate(template)}>
                <ListItemText
                  primary={templateName(template)}
                  secondary={t('admin.jobsPage.chains.templateSteps', { count: template.steps.length })}
                />
              </MenuItem>
            ))}
          </Menu>
        </Box>
      </Stack>

      {chains.loadError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {t('admin.jobsPage.chains.loadFailed', { error: chains.loadError })}
        </Alert>
      )}
      {chains.error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => chains.setError(null)}>
          {chains.error}
        </Alert>
      )}

      {chains.loading ? (
        <Stack spacing={2}>
          <Skeleton variant="rounded" height={110} />
          <Skeleton variant="rounded" height={110} />
        </Stack>
      ) : chains.chains.length === 0 ? (
        <Box>
          <Typography variant="subtitle1" fontWeight={600} gutterBottom>
            {t('admin.jobsPage.chains.emptyTitle')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('admin.jobsPage.chains.emptyBody')}
          </Typography>
          {templateCards}
        </Box>
      ) : (
        <Stack spacing={2}>
          {chains.chains.map((chain) => (
            <ChainCard
              key={chain.id}
              chain={chain}
              busy={busy.has(chain.id)}
              onRun={() => act(chain.id, () => chains.runChain(chain.id))}
              onStop={() => act(chain.id, () => chains.stopChain(chain.id))}
              onEdit={() => setEditor({ open: true, chain, initial: null })}
              onHistory={() => setHistoryChain(chain)}
              onDelete={() => setDeleteTarget(chain)}
              onToggleSchedule={(enabled) =>
                act(chain.id, () => chains.updateChain(chain.id, { isEnabled: enabled }))
              }
            />
          ))}
        </Stack>
      )}

      <ChainEditorDialog
        open={editor.open}
        chain={editor.open ? editor.chain : null}
        initial={editor.open ? editor.initial : null}
        jobs={jobs}
        limits={chains.limits}
        checkChain={chains.checkChain}
        onSwitchOffJobSchedule={onSwitchOffJobSchedule}
        onClose={() => setEditor({ open: false })}
        onSave={async (draft) => {
          if (!editor.open) return
          const id = editor.chain?.id ?? editor.savedId
          if (id) {
            await chains.updateChain(id, draft)
            return
          }
          try {
            await chains.createChain(draft)
          } catch (err) {
            if (err instanceof ChainRequestError && err.id) {
              const savedId = err.id
              setEditor((prev) => (prev.open ? { ...prev, savedId } : prev))
              void chains.refresh()
            }
            throw err
          }
        }}
      />

      <ChainHistoryDialog chain={historyChain} fetchRuns={chains.fetchRuns} onClose={() => setHistoryChain(null)} />

      <Dialog open={deleteTarget != null} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('admin.jobsPage.chains.deleteTitle', { name: deleteTarget?.name ?? '' })}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('admin.jobsPage.chains.deleteBody')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>{t('common.cancel')}</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              const target = deleteTarget
              setDeleteTarget(null)
              if (target) void act(target.id, () => chains.deleteChain(target.id))
            }}
          >
            {t('admin.jobsPage.chains.delete')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
