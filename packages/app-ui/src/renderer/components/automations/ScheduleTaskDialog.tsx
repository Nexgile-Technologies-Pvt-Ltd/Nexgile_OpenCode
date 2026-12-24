/**
 * New scheduled task form opened by `/schedule` in the composer (COW-02).
 *
 * Filled from what was typed after `/schedule` and from the conversation
 * (`buildScheduleDraft`). Inside a project the task belongs to the project and
 * shows on its Scheduled tab; elsewhere it is a workspace scheduled task. Either
 * way it is listed under Scheduled and runs on its cron.
 */

import * as React from 'react'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import { useHostCapabilities } from '@/host'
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
import { cronProblem } from './utils'
import type { ScheduleDraft } from '@nexgile/shared/automations/schedule-text'
import { SCHEDULE_NAME_MAX } from '@nexgile/shared/automations/project-schedules'
import { defaultOnceValue, fromLocalInputValue, toLocalInputValue } from '@/components/projects/schedule-view'
import { cn } from '@/lib/utils'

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
  /** Whether Auto can be picked here, so that a run may change files. Without it, runs are in Plan. */
  mayUseAuto: boolean
}

/** Two or more choices beside each other, one of them picked. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div>
      <div className="mb-1.5 text-label font-medium text-foreground">{label}</div>
      <div className="flex h-control w-fit items-center gap-0.5 rounded-md bg-fill-hover p-0.5" role="radiogroup" aria-label={label}>
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex h-control-sm items-center rounded-sm px-2.5 text-label-sm font-medium',
              value === option.value ? 'bg-floating text-foreground shadow-elev-1' : 'text-secondary hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ScheduleTaskDialog({ draft, onClose, workspaceId, project, mayUseAuto }: ScheduleTaskDialogProps) {
  const open = draft !== null
  useRegisterModal(open, onClose)
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      {draft && <ScheduleTaskForm draft={draft} onClose={onClose} workspaceId={workspaceId} project={project} mayUseAuto={mayUseAuto} />}
    </Dialog>
  )
}

function ScheduleTaskForm({ draft, onClose, workspaceId, project, mayUseAuto }: Omit<ScheduleTaskDialogProps, 'draft'> & { draft: ScheduleDraft }) {
  const { t } = useTranslation()
  const [name, setName] = React.useState(draft.name)
  const [prompt, setPrompt] = React.useState(draft.prompt)
  const [cron, setCron] = React.useState(draft.cron)
  // `/schedule tomorrow at 5pm …` opens on Once at that time; the toggle is the project form's
  const [repeat, setRepeat] = React.useState<'repeat' | 'once'>(draft.runAt ? 'once' : 'repeat')
  const [onceAt, setOnceAt] = React.useState(draft.runAt ? toLocalInputValue(draft.runAt) : defaultOnceValue())
  const [access, setAccess] = React.useState<'safe' | 'guarded'>('safe')
  const [saving, setSaving] = React.useState(false)
  // Schedules made here run on this computer's clock
  const timezone = React.useMemo(() => localTimeZone() ?? undefined, [])
  // A cloud workspace wakes for its tasks: nobody has to keep the app open
  const inWorkspace = useHostCapabilities().kind === 'web'
  const runAt = repeat === 'once' ? fromLocalInputValue(onceAt) : null

  const canSave = prompt.trim().length > 0 && (repeat === 'once' ? !!runAt : !cronProblem(cron)) && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      const created = await window.electronAPI.createProjectSchedule({
        workspaceId,
        ...(project ? { projectId: project.id } : {}),
        name: name.trim() || undefined,
        prompt: prompt.trim(),
        cron: repeat === 'once' ? '' : cron.trim(),
        timezone,
        ...(runAt ? { runAt } : {}),
        ...(project ? {} : { permissionMode: access }),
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
            {inWorkspace
              ? (project ? t('cloud.schedules.dialogDescription', { name: project.name }) : t('cloud.schedules.workspaceDescription'))
              : (project ? t('projectSchedules.dialogDescription', { name: project.name }) : t('scheduleCommand.workspaceDescription'))}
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

        <Choice
          label={t('projectSchedules.scheduleLabel')}
          value={repeat}
          options={[{ value: 'repeat', label: t('projectSchedules.repeats') }, { value: 'once', label: t('projectSchedules.once') }]}
          onChange={setRepeat}
        />

        {repeat === 'repeat' ? (
          <CronBuilder value={cron} onChange={setCron} timezone={timezone} />
        ) : (
          <label className="block">
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.onceAtLabel')}</div>
            <Input type="datetime-local" value={onceAt} onChange={(e) => setOnceAt(e.target.value)} className="w-64" data-testid="schedule-once-at" />
            <div className="mt-1 text-label-sm text-tertiary">{t('projectSchedules.onceHint')}</div>
          </label>
        )}

        {/* A project's run is a thread, which has the project's own permission */}
        {!project && (
          <div>
            {mayUseAuto && (
              <Choice
                label={t('automations.labelAccessLevel')}
                value={access}
                options={[{ value: 'safe', label: t('mode.safe') }, { value: 'guarded', label: t('mode.guarded') }]}
                onChange={setAccess}
              />
            )}
            <div className="mt-1 text-label-sm text-tertiary" data-testid="schedule-access-note">
              {access === 'guarded' ? t('scheduleCommand.accessAuto') : t('scheduleCommand.accessPlan')}
            </div>
          </div>
        )}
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
