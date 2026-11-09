/**
 * Project schedules (issue #78): scheduled tasks that run inside a project.
 *
 * A project schedule is an ordinary SchedulerTick automation with `projectId`
 * set, so every run starts a session that belongs to the project (its working
 * folder, instructions, assets and links). This section lists them on the
 * project page and adds new ones; editing details, history and "Run now" stay
 * on the automation's own page.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { CalendarClock, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { automationsAtom } from '@/atoms/automations'
import { useAppShellContext } from '@/context/AppShellContext'
import { useRegisterModal } from '@/context/ModalContext'
import { navigate, routes } from '@/lib/navigate'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CronBuilder } from '@/components/automations/CronBuilder'

const DEFAULT_CRON = '0 9 * * 1-5'

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface ProjectSchedulesSectionProps {
  workspaceId: string
  projectId: string
  projectName: string
}

export function ProjectSchedulesSection({ workspaceId, projectId, projectName }: ProjectSchedulesSectionProps) {
  const { t } = useTranslation()
  const automations = useAtomValue(automationsAtom)
  const { onToggleAutomation, onDeleteAutomation } = useAppShellContext()
  const [dialogOpen, setDialogOpen] = React.useState(false)

  const schedules = React.useMemo(
    () => automations.filter(a => a.event === 'SchedulerTick' && a.projectId === projectId),
    [automations, projectId],
  )

  return (
    <>
      <Info_Section
        title={t('projectSchedules.title')}
        description={t('projectSchedules.hint')}
        actions={
          <Button size="md" variant="secondary" onClick={() => setDialogOpen(true)}>
            <Plus className="size-3.5" />
            {t('projectSchedules.newButton')}
          </Button>
        }
      >
        {schedules.length === 0 ? (
          <div className="px-3.5 py-6 text-label text-tertiary">{t('projectSchedules.empty')}</div>
        ) : (
          <ul className="divide-y divide-separator" aria-label={t('projectSchedules.title')}>
            {schedules.map(schedule => (
              <li key={schedule.id} className="flex min-h-11 items-center gap-3 px-3.5 py-2">
                <CalendarClock className="size-4 shrink-0 text-tertiary" aria-hidden />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left -outline-offset-2"
                  onClick={() => navigate(routes.view.automationsScheduled(schedule.id))}
                >
                  <div className="truncate text-label text-foreground">{schedule.name}</div>
                  <div className="truncate text-label-sm text-tertiary">
                    {schedule.enabled ? schedule.summary : t('projectSchedules.paused')}
                  </div>
                </button>
                <Switch
                  aria-label={t('projectSchedules.enabledLabel', { name: schedule.name })}
                  checked={schedule.enabled}
                  onCheckedChange={() => onToggleAutomation?.(schedule.id)}
                />
                <IconButton
                  size="sm"
                  aria-label={t('projectSchedules.deleteLabel', { name: schedule.name })}
                  icon={<Trash2 className="size-3.5" />}
                  onClick={() => onDeleteAutomation?.(schedule.id)}
                  className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                />
              </li>
            ))}
          </ul>
        )}
      </Info_Section>

      <NewProjectScheduleDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        workspaceId={workspaceId}
        projectId={projectId}
        projectName={projectName}
      />
    </>
  )
}

interface NewProjectScheduleDialogProps {
  open: boolean
  onClose: () => void
  workspaceId: string
  projectId: string
  projectName: string
}

function NewProjectScheduleDialog({ open, onClose, workspaceId, projectId, projectName }: NewProjectScheduleDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = React.useState('')
  const [prompt, setPrompt] = React.useState('')
  const [cron, setCron] = React.useState(DEFAULT_CRON)
  const [saving, setSaving] = React.useState(false)
  // Schedules made here run on this computer's clock
  const timezone = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])

  useRegisterModal(open, onClose)

  React.useEffect(() => {
    if (!open) return
    setName('')
    setPrompt('')
    setCron(DEFAULT_CRON)
    setSaving(false)
  }, [open])

  const canSave = prompt.trim().length > 0 && cron.trim().split(/\s+/).length === 5 && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      await window.electronAPI.createProjectSchedule({
        workspaceId,
        projectId,
        name: name.trim() || undefined,
        prompt: prompt.trim(),
        cron: cron.trim(),
        timezone,
      })
      toast.success(t('projectSchedules.created'))
      onClose()
    } catch (err) {
      toast.error(t('projectSchedules.createFailed'), { description: cleanError(err) })
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('projectSchedules.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('projectSchedules.dialogDescription', { name: projectName })}</DialogDescription>
        </DialogHeader>

        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.nameLabel')}</div>
          <Input
            value={name}
            placeholder={t('projectSchedules.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.promptLabel')}</div>
          <Textarea
            autoFocus
            value={prompt}
            placeholder={t('projectSchedules.promptPlaceholder')}
            className="min-h-24 max-h-60"
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>

        <CronBuilder value={cron} onChange={setCron} timezone={timezone} />

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSave} onClick={() => void handleSave()}>
            {t('projectSchedules.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
