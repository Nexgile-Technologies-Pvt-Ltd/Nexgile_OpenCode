/**
 * New scheduled task form opened by `/schedule` in the composer (COW-02).
 *
 * Filled from what was typed after `/schedule` and from the conversation
 * (`buildScheduleDraft`). Inside a project the task belongs to the project and
 * shows on its Scheduled tab; elsewhere it is a workspace scheduled task. Either
 * way it is listed under Scheduled and runs on its cron.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRegisterModal } from '@/context/ModalContext'
import { navigate, routes } from '@/lib/navigate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CronBuilder } from './CronBuilder'
import type { ScheduleDraft } from '@nexgile/shared/automations/schedule-text'
import { SCHEDULE_NAME_MAX } from '@nexgile/shared/automations/project-schedules'

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export interface ScheduleTaskDialogProps {
  /** The form is open while a draft is set. */
  draft: ScheduleDraft | null
  onClose: () => void
  workspaceId: string
  /** The conversation's project: the task belongs to it. */
  project?: { id: string; name: string }
}

export function ScheduleTaskDialog({ draft, onClose, workspaceId, project }: ScheduleTaskDialogProps) {
  const open = draft !== null
  useRegisterModal(open, onClose)
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      {draft && <ScheduleTaskForm draft={draft} onClose={onClose} workspaceId={workspaceId} project={project} />}
    </Dialog>
  )
}

function ScheduleTaskForm({ draft, onClose, workspaceId, project }: Omit<ScheduleTaskDialogProps, 'draft'> & { draft: ScheduleDraft }) {
  const { t } = useTranslation()
  const [name, setName] = React.useState(draft.name)
  const [prompt, setPrompt] = React.useState(draft.prompt)
  const [cron, setCron] = React.useState(draft.cron)
  const [saving, setSaving] = React.useState(false)
  // Schedules made here run on this computer's clock
  const timezone = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])

  const canSave = prompt.trim().length > 0 && cron.trim().split(/\s+/).length === 5 && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      const created = await window.electronAPI.createProjectSchedule({
        workspaceId,
        ...(project ? { projectId: project.id } : {}),
        name: name.trim() || undefined,
        prompt: prompt.trim(),
        cron: cron.trim(),
        timezone,
      })
      toast.success(t('scheduleCommand.created'), {
        action: {
          label: t('scheduleCommand.view'),
          onClick: () => navigate(routes.view.automationsScheduled(created.id)),
        },
      })
      onClose()
    } catch (err) {
      toast.error(t('projectSchedules.createFailed'), { description: cleanError(err) })
      setSaving(false)
    }
  }

  return (
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-xl" data-testid="schedule-task-dialog">
        <DialogHeader>
          <DialogTitle>{t('scheduleCommand.title')}</DialogTitle>
          <DialogDescription>
            {project
              ? t('projectSchedules.dialogDescription', { name: project.name })
              : t('scheduleCommand.workspaceDescription')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>

        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.nameLabel')}</div>
          <Input
            value={name}
            placeholder={t('projectSchedules.namePlaceholder')}
            maxLength={SCHEDULE_NAME_MAX}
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

        {/* The text after /schedule named no schedule this form could read: say what it starts on */}
        {!draft.scheduleFromText && (
          <p role="note" className="text-label-sm text-secondary" data-testid="schedule-default-note">
            {t('scheduleCommand.defaultSchedule')}
          </p>
        )}

        <CronBuilder value={cron} onChange={setCron} timezone={timezone} />
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSave} onClick={() => void handleSave()}>
            {t('projectSchedules.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
  )
}
