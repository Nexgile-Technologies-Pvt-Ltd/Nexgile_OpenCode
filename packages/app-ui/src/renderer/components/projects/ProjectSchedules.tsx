/**
 * Project schedules (issue #78; PRJ-06): scheduled tasks that run inside a project.
 *
 * A project schedule is an ordinary SchedulerTick automation with `projectId` set, so
 * every run starts a session that belongs to the project (its working folder,
 * instructions, assets and links). The tab follows the Coding Agent's Scheduled tasks:
 * each task shows its schedule in words, its next run and its last run with result,
 * and has the On switch, Run now (its next run stays where it was), Edit (in place),
 * Delete and History (runs newest first, each opening its session). A task can run
 * Once, then turns itself off and says Ran. Start from a template fills in the form.
 *
 * THR-20: while Threads is on, each run (its time, Run now, a script's wake link) starts a new
 * thread of the project, and a run's result is read from its thread (Queued, Running, Finished,
 * Waiting on you, Failed, Stopped); History opens that thread. **Copy wake link** copies the link a
 * script opens to start a run; History says when a script's wake link started one.
 */

import * as React from 'react'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { CalendarClock, ChevronDown, ChevronRight, History, LayoutTemplate, Link2, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { automationsAtom } from '@/atoms/automations'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { useAppShellContext } from '@/context/AppShellContext'
import { useRegisterModal } from '@/context/ModalContext'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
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
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { CronBuilder } from '@/components/automations/CronBuilder'
import { cronProblem } from '@/components/automations/utils'
import { computeNextRuns } from '@/components/automations/utils'
import type { AutomationListItem } from '@/components/automations/types'
import {
  SCHEDULE_TEMPLATES,
  defaultOnceValue,
  describeSchedule,
  fromLocalInputValue,
  foreignZone,
  nextRunAt,
  zoneToKeep,
  onceState,
  runNowNoticeKey,
  runResult,
  toLocalInputValue,
  type RunResult,
  threadOfRun,
  type ScheduleDescription,
  type ScheduleRun,
  type ScheduleTemplate,
} from './schedule-view'
import { scheduledRunThread, type ScheduledRunThread } from '@nexgile/shared/threads/scheduled-tasks'
import { SCHEDULE_NAME_MAX } from '@nexgile/shared/automations/project-schedules'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { useOpenThreadPane } from './threads/useOpenThreadPane'
import { useThreadDesktopActions } from './threads/desktop-only'
import { ScheduleTimesChoice } from './ScheduleTimesChoice'
import { ScheduleGitHubTrigger, githubDraftProblem } from './ScheduleGitHubTrigger'
import { bothSchedules, newScheduleDraft, sameSchedule, scheduleDraftOf, scheduleText, type ScheduleDraft } from './schedule-draft'
import { ChangedMeanwhile } from '@/components/ui/changed-meanwhile'
import { useMeanwhile } from '@/hooks/useMeanwhile'
import { isChangedMeanwhile } from '@/lib/meanwhile'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

const HISTORY_LIMIT = 20
const HISTORY_REFRESH_MS = 15_000

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

type TFn = ReturnType<typeof useTranslation>['t']

/** The schedule in words, e.g. "Every weekday at 09:00". */
export function scheduleInWords(desc: ScheduleDescription, t: TFn, formatDateTime: (ms: number) => string): string {
  switch (desc.kind) {
    case 'everyMinute': return t('projectSchedules.when.everyMinute')
    case 'everyMinutes': return t('projectSchedules.when.everyMinutes', { minutes: desc.minutes })
    case 'hourly': return t('projectSchedules.when.hourly', { minute: String(desc.minute).padStart(2, '0') })
    case 'daily': return t('projectSchedules.when.daily', { time: desc.time })
    case 'weekdays': return t('projectSchedules.when.weekdays', { time: desc.time })
    case 'weekly': return t('projectSchedules.when.weekly', {
      days: desc.days.map(d => t(`projectSchedules.day.${d}`)).join(', '),
      time: desc.time,
    })
    case 'monthly': return t('projectSchedules.when.monthly', { day: desc.day, time: desc.time })
    case 'once': return t('projectSchedules.when.once', { when: formatDateTime(desc.at) })
    case 'none': return t('projectSchedules.when.none')
    case 'custom': return t('projectSchedules.when.custom', { cron: desc.cron })
  }
}

function resultText(result: RunResult, t: TFn): string {
  switch (result.kind) {
    case 'queued': return t('projectSchedules.result.queued')
    case 'waiting': return t('projectSchedules.result.waiting')
    case 'stopped': return t('projectSchedules.result.stopped')
    case 'running': return t('projectSchedules.result.running')
    case 'finished': return t('projectSchedules.result.finished')
    case 'nothing_new': return t('projectSchedules.result.nothingNew')
    case 'failed': return t('projectSchedules.result.failed')
    case 'skipped': return t('projectSchedules.result.skipped', { reason: result.reason })
  }
}

/** THR-20: the GitHub event a run was for: "for Pull request opened #12 by octocat". */
function githubRunText(event: NonNullable<ScheduleRun['event']>, t: TFn): string {
  const name = t(`projectSchedules.github.event.${event.kind}`)
  return event.author
    ? t('projectSchedules.byGitHubAuthor', { event: name, ref: event.ref, author: event.author })
    : t('projectSchedules.byGitHub', { event: name, ref: event.ref })
}

export function useDateTimeFormat() {
  const { i18n } = useTranslation()
  return React.useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.resolvedLanguage, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    return (ms: number) => fmt.format(ms)
  }, [i18n.resolvedLanguage])
}

interface ProjectSchedulesSectionProps {
  workspaceId: string
  projectId: string
  projectName: string
  /** THR-20: the project's slug, to read its threads and open one from History. */
  projectSlug?: string
  /** THR-20: Threads is on and the project has a folder: each run starts a thread. */
  threadsEnabled?: boolean
  /** Shown in the project page's Scheduled tasks panel, whose header already says "Scheduled tasks" */
  inPanel?: boolean
}

/**
 * THR-20: the project's threads, by id, while Threads is on (a run's result is its thread's);
 * kept current from `threads:changed`. Nothing is read while Threads is off.
 */
function useRunThreads(workspaceId: string, projectSlug: string | undefined, projectId: string, enabled: boolean): Map<string, ThreadRecord> {
  const [threads, setThreads] = React.useState<Map<string, ThreadRecord>>(() => new Map())
  React.useEffect(() => {
    if (!enabled || !projectSlug) {
      setThreads(new Map())
      return
    }
    let live = true
    const load = async () => {
      try {
        const state = await window.electronAPI.threads.getProject(workspaceId, projectSlug)
        if (live) setThreads(new Map(state.threads.map(th => [th.id, th])))
      } catch {
        // The tab still shows each run; its result reads Finished until the threads load.
      }
    }
    void load()
    const off = window.electronAPI.threads.onChanged((event) => {
      if (event.workspaceId === workspaceId && event.projectId === projectId) void load()
    })
    return () => { live = false; off() }
  }, [workspaceId, projectSlug, projectId, enabled])
  return threads
}

type FormState =
  | { mode: 'new'; template?: ScheduleTemplate }
  /** `add`: which of its starts the form was opened for (AUT-2); one that the task does not have yet is chosen in it. */
  | { mode: 'edit'; task: AutomationListItem; add?: 'schedule' | 'once' | 'github_event' }

export function ProjectSchedulesSection({ workspaceId, projectId, projectName, projectSlug, threadsEnabled = false, inPanel = false }: ProjectSchedulesSectionProps) {
  const { t } = useTranslation()
  const runThreads = useRunThreads(workspaceId, projectSlug, projectId, threadsEnabled)
  const openThreadPane = useOpenThreadPane(workspaceId, projectSlug ?? '')
  const threadOf = React.useCallback((threadId: string): ScheduledRunThread | undefined => {
    const thread = runThreads.get(threadId)
    return thread && scheduledRunThread(thread)
  }, [runThreads])
  const openThread = projectSlug ? openThreadPane : undefined
  const automations = useAtomValue(automationsAtom)
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const { onToggleAutomation, onDeleteAutomation } = useAppShellContext()
  // A shared cloud workspace: its owner makes and changes scheduled tasks, an editor runs one now, a viewer reads
  const mayChange = useRoleAllows(RPC_CHANNELS.automations.UPDATE_SCHEDULE)
  const mayRun = useRoleAllows(RPC_CHANNELS.automations.RUN_SCHEDULE_NOW)
  const [form, setForm] = React.useState<FormState | null>(null)
  const [history, setHistory] = React.useState<Record<string, ScheduleRun[]>>({})
  const [openHistory, setOpenHistory] = React.useState<string | null>(null)
  const [running, setRunning] = React.useState<Record<string, boolean>>({})

  const schedules = React.useMemo(
    () => automations.filter(a => a.event === 'SchedulerTick' && a.projectId === projectId),
    [automations, projectId],
  )
  const scheduleIds = schedules.map(s => s.id).join(',')

  const refreshHistory = React.useCallback(async () => {
    const ids = scheduleIds ? scheduleIds.split(',') : []
    const entries = await Promise.all(ids.map(async id => {
      try {
        const runs = await window.electronAPI.getAutomationHistory(workspaceId, id, HISTORY_LIMIT)
        return [id, runs as ScheduleRun[]] as const
      } catch {
        return [id, [] as ScheduleRun[]] as const
      }
    }))
    setHistory(Object.fromEntries(entries))
  }, [workspaceId, scheduleIds])

  // History has no change event of its own: read it on load, when the tasks change,
  // after Run now, and every few seconds while the tab is open (a scheduled run).
  React.useEffect(() => {
    void refreshHistory()
    const timer = setInterval(() => { void refreshHistory() }, HISTORY_REFRESH_MS)
    return () => clearInterval(timer)
  }, [refreshHistory, automations])

  const isSessionWorking = React.useCallback(
    (sessionId: string) => !!sessionMetaMap.get(sessionId)?.isProcessing,
    [sessionMetaMap],
  )

  // THR-20: Run now starts one run (a thread while Threads is on); its next run stays where it was.
  const runNow = async (task: AutomationListItem) => {
    setRunning(prev => ({ ...prev, [task.id]: true }))
    try {
      const { threadId, sessionId, skipped, limit } = await window.electronAPI.runScheduleNow(workspaceId, task.id)
      if (limit) {
        // AUT-5: a limit of the task holds it back
        toast.info(t(limit.waits ? 'projectSchedules.runWaits' : 'projectSchedules.runSkipped', { name: task.name }), {
          description: t(`automations.limits.full.${limit.until === null && !limit.waits && limit.by !== 'unknown' ? 'zero' : limit.by}`),
          action: { label: t('projectSchedules.openLimits'), onClick: () => navigate(routes.view.automationsScheduled(task.id)) },
        })
      } else if (skipped) {
        // THR-20: the run could not start (the previous run is still going, the project is paused, the Daily cap).
        toast.info(t('projectSchedules.runSkipped', { name: task.name }), { description: t('projectSchedules.result.skipped', { reason: skipped }) })
      } else if (threadId && openThread) {
        toast.success(t(runNowNoticeKey(threadId, history[task.id] ?? []), { name: task.name }), {
          action: { label: t('projectSchedules.openThread'), onClick: () => openThread(threadId) },
        })
      } else {
        toast.success(t('projectSchedules.runStarted', { name: task.name }), sessionId ? {
          action: { label: t('projectSchedules.openSession'), onClick: () => navigate(routes.view.allSessions(sessionId)) },
        } : undefined)
      }
    } catch (err) {
      toast.error(t('projectSchedules.runFailed', { name: task.name }), { description: cleanError(err) })
    } finally {
      setRunning(prev => ({ ...prev, [task.id]: false }))
      void refreshHistory()
    }
  }

  // THR-20: Copy wake link: the link a script opens to start a run of the task (where the host has it: not the web app)
  const canCopyWakeLink = useThreadDesktopActions().wakeLink
  const copyWakeLink = async (task: AutomationListItem) => {
    if (!projectSlug) return
    try {
      const link = await window.electronAPI.threads.getWakeLink(workspaceId, projectSlug, task.id)
      await navigator.clipboard.writeText(link)
      toast.success(t('projectSchedules.wakeLinkCopied'), { description: t('projectSchedules.wakeLinkCopiedHint') })
    } catch (err) {
      toast.error(t('projectSchedules.wakeLinkFailed'), { description: cleanError(err) })
    }
  }

  return (
    <>
      <Info_Section
        title={t('projectSchedules.title')}
        className={schedules.length === 0 ? 'flex min-h-full flex-col [&>div:last-child]:flex [&>div:last-child]:flex-1 [&>div:last-child]:flex-col' : undefined}
        hideTitle={inPanel}
        description={[threadsEnabled ? t('projectSchedules.hintThreads') : t('projectSchedules.hint'), mayChange ? '' : t('cloud.schedules.ownerOnly')].filter(Boolean).join(' ')}
        actions={mayChange && (
          <div className="flex flex-wrap gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="md" variant="ghost">
                  <LayoutTemplate className="size-3.5" />
                  {t('projectSchedules.fromTemplate')}
                </Button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end" minWidth="min-w-64">
                {SCHEDULE_TEMPLATES.map(template => (
                  <StyledDropdownMenuItem key={template.id} onClick={() => setForm({ mode: 'new', template })}>
                    <span className="flex min-w-0 flex-1 flex-col py-1">
                      <span className="text-label text-foreground">{t(`projectSchedules.template.${template.id}.name`)}</span>
                      <span className="text-label-sm text-tertiary">{t(`projectSchedules.template.${template.id}.when`)}</span>
                    </span>
                  </StyledDropdownMenuItem>
                ))}
              </StyledDropdownMenuContent>
            </DropdownMenu>
            <Button size="md" variant="secondary" onClick={() => setForm({ mode: 'new' })}>
              <Plus className="size-3.5" />
              {t('projectSchedules.newButton')}
            </Button>
          </div>
        )}
      >
        {schedules.length === 0 ? (
          <div className="pane-empty px-3.5 py-6 text-label text-tertiary">{t('projectSchedules.empty')}</div>
        ) : (
          <ul className="divide-y divide-separator" aria-label={t('projectSchedules.title')}>
            {schedules.map(schedule => (
              <ScheduleRow
                key={schedule.id}
                task={schedule}
                runs={history[schedule.id] ?? []}
                historyOpen={openHistory === schedule.id}
                running={!!running[schedule.id]}
                isSessionWorking={isSessionWorking}
                threadOf={threadOf}
                onOpenThread={openThread}
                onToggleHistory={() => setOpenHistory(prev => (prev === schedule.id ? null : schedule.id))}
                onRunNow={mayRun ? () => void runNow(schedule) : undefined}
                onCopyWakeLink={projectSlug && threadsEnabled && canCopyWakeLink ? () => void copyWakeLink(schedule) : undefined}
                onEdit={mayChange ? () => setForm({ mode: 'edit', task: schedule }) : undefined}
                onToggle={onToggleAutomation && (() => onToggleAutomation(schedule.id))}
                onDelete={onDeleteAutomation && (() => onDeleteAutomation(schedule.id))}
              />
            ))}
          </ul>
        )}
      </Info_Section>

      <ProjectScheduleDialog
        form={form}
        saved={form?.mode === 'edit' ? schedules.find(schedule => schedule.id === form.task.id) ?? null : null}
        onClose={() => setForm(null)}
        workspaceId={workspaceId}
        projectId={projectId}
        projectName={projectName}
        threadsEnabled={threadsEnabled}
      />
    </>
  )
}

function ScheduleRow({
  task,
  runs,
  historyOpen,
  running,
  isSessionWorking,
  threadOf,
  onOpenThread,
  onToggleHistory,
  onRunNow,
  onCopyWakeLink,
  onEdit,
  onToggle,
  onDelete,
}: {
  task: AutomationListItem
  runs: ScheduleRun[]
  historyOpen: boolean
  running: boolean
  isSessionWorking: (sessionId: string) => boolean
  threadOf: (threadId: string) => ScheduledRunThread | undefined
  onOpenThread?: (threadId: string) => void
  onToggleHistory: () => void
  onRunNow?: () => void
  onCopyWakeLink?: () => void
  onEdit?: () => void
  onToggle?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const formatDateTime = useDateTimeFormat()
  const zone = foreignZone(task, localTimeZone() ?? undefined)
  // AUT-2: a task that only something else starts has no next run to tell
  const hasTimes = !!task.cron || !!task.runAt
  const when = scheduleInWords(describeSchedule(task.cron, task.runAt), t, formatDateTime) + (zone ? ` (${zone})` : '')
  const once = onceState(task, runs)
  const next = nextRunAt(task, computeNextRuns)
  const last = runs[0]
  const runThread = threadOfRun(runs, threadOf)

  let nextText: string | null
  if (once === 'ran') nextText = t('projectSchedules.ran')
  else if (once === 'missed') nextText = t('projectSchedules.didNotRun')
  else if (!task.enabled) nextText = t('projectSchedules.off')
  else if (!hasTimes) nextText = null
  else if (next !== null) nextText = t('projectSchedules.nextRun', { when: formatDateTime(next) })
  else nextText = t('projectSchedules.noNextRun')

  return (
    <li data-testid={`schedule-${task.id}`}>
      <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2">
        <CalendarClock className="size-4 shrink-0 text-tertiary" aria-hidden />
        {/* In the side panel the buttons go below the words: beside them "Every 5 minutes · Next: …" had no room */}
        <div className="min-w-0 flex-1 basis-56">
          <button
            type="button"
            className="block max-w-full truncate text-left text-label text-foreground hover:underline"
            onClick={() => navigate(routes.view.automationsScheduled(task.id))}
          >
            {task.name}
          </button>
          {/* The next run is what a person looks for: with a zone's name before it, the line needs a second one */}
          <div className="text-label-sm text-secondary [overflow-wrap:anywhere]">
            {when}{nextText !== null && <> · <span className={cn(!task.enabled && 'text-tertiary')}>{nextText}</span></>}
          </div>
          {(task.githubTrigger || task.runMode === 'inside_thread') && (
            <div className="truncate text-label-sm text-secondary" data-testid={`schedule-${task.id}-extras`}>
              {[
                task.githubTrigger ? t('projectSchedules.github.alsoOn', { event: t(`projectSchedules.github.event.${task.githubTrigger.event}`) }) : null,
                task.runMode === 'inside_thread' ? t('projectSchedules.runMode.continues') : null,
              ].filter(Boolean).join(' · ')}
            </div>
          )}
          <div className="text-label-sm text-tertiary [overflow-wrap:anywhere]">
            {last
              ? t('projectSchedules.lastRun', { when: formatDateTime(last.ts), result: resultText(runResult(last, isSessionWorking, runThread), t) })
              : t('projectSchedules.neverRun')}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
        {onRunNow && (
          <Button size="sm" variant="ghost" onClick={onRunNow} disabled={running} aria-label={t('projectSchedules.runNowLabel', { name: task.name })}>
            <Play className="size-3.5" />
            {t('projectSchedules.runNow')}
          </Button>
        )}
        {onCopyWakeLink && (
          <IconButton
            size="sm"
            aria-label={t('projectSchedules.copyWakeLinkLabel', { name: task.name })}
            tooltip
            icon={<Link2 className="size-3.5" />}
            onClick={onCopyWakeLink}
          />
        )}
        <IconButton
          size="sm"
          aria-label={t('projectSchedules.historyLabel', { name: task.name })}
          aria-expanded={historyOpen}
          tooltip
          icon={<History className="size-3.5" />}
          onClick={onToggleHistory}
        />
        {onEdit && (
          <IconButton
            size="sm"
            aria-label={t('projectSchedules.editLabel', { name: task.name })}
            tooltip
            icon={<Pencil className="size-3.5" />}
            onClick={onEdit}
          />
        )}
        {onToggle && (
          <Switch
            aria-label={t('projectSchedules.enabledLabel', { name: task.name })}
            checked={task.enabled}
            onCheckedChange={onToggle}
          />
        )}
        {onDelete && (
          <IconButton
            size="sm"
            aria-label={t('projectSchedules.deleteLabel', { name: task.name })}
            icon={<Trash2 className="size-3.5" />}
            onClick={onDelete}
            className="text-destructive hover:bg-destructive-tint hover:text-destructive"
          />
        )}
        </div>
      </div>
      {historyOpen && (
        <div className="border-t border-separator bg-fill-hover/40 px-3.5 py-2">
          <div className="mb-1 flex items-center gap-1 text-label-sm font-medium text-secondary">
            {historyOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            {t('projectSchedules.history')}
          </div>
          {runs.length === 0 ? (
            <div className="py-2 text-label-sm text-tertiary">{t('projectSchedules.historyEmpty')}</div>
          ) : (
            <ul className="divide-y divide-separator" aria-label={t('projectSchedules.historyLabel', { name: task.name })}>
              {runs.map(run => {
                const result = runResult(run, isSessionWorking, runThread)
                return (
                  <li key={`${run.ts}-${run.sessionId ?? run.threadId ?? ''}`} className="flex min-h-9 items-center gap-3 py-1" data-run-result={result.kind}>
                    <span className="w-40 shrink-0 tabular-nums text-label-sm text-secondary">{formatDateTime(run.ts)}</span>
                    <span className={cn('min-w-0 flex-1 truncate text-label-sm', result.kind === 'failed' ? 'text-destructive' : 'text-foreground')} title={result.kind === 'failed' ? result.error : undefined}>
                      {resultText(result, t)}
                      {run.trigger === 'wake_link' && <span className="text-secondary"> · {t('projectSchedules.byWakeLink')}</span>}
                      {run.trigger === 'github' && run.event && <span className="text-secondary"> · {githubRunText(run.event, t)}</span>}
                    </span>
                    {run.threadId && onOpenThread && (
                      <Button size="sm" variant="ghost" onClick={() => onOpenThread(run.threadId!)}>
                        {t('projectSchedules.openThread')}
                      </Button>
                    )}
                    {!run.threadId && run.sessionId && (
                      <Button size="sm" variant="ghost" onClick={() => navigate(routes.view.allSessions(run.sessionId!))}>
                        {t('projectSchedules.openSession')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

interface ProjectScheduleDialogProps {
  form: FormState | null
  /** The task that the form changes as it is saved now: somebody else may change it meanwhile. null: it was deleted. */
  saved: AutomationListItem | null
  onClose: () => void
  workspaceId: string
  /** The project of the task; null for a task of the workspace, which this dialog only edits (AUT-2, from the task's own page). */
  projectId: string | null
  projectName: string
  /** THR-20: the project runs threads: each run's thread, and a GitHub event trigger. */
  threadsEnabled?: boolean
}

export function ProjectScheduleDialog({ form, saved, onClose, workspaceId, projectId, projectName, threadsEnabled = false }: ProjectScheduleDialogProps) {
  const { t } = useTranslation()
  const open = form !== null
  const [draft, setDraft] = React.useState<ScheduleDraft>(newScheduleDraft)
  const { name, prompt, repeat, cron, onceAt, runMode, github } = draft
  const change = (patch: Partial<ScheduleDraft>) => setDraft(now => ({ ...now, ...patch }))
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // Schedules made here run on this computer's clock, stored by the zone's current name (`Asia/Kolkata`, not the
  // `Asia/Calcutta` Chromium answers)
  const localZone = React.useMemo(() => localTimeZone() ?? undefined, [])
  const timezone = zoneToKeep(form?.mode === 'edit' ? saved ?? form.task : null, localZone)
  // A cloud workspace wakes for its tasks: nobody has to keep the app open
  const inWorkspace = useHostCapabilities().kind === 'web'

  useRegisterModal(open, onClose)

  // Fill the fields before the dialog is painted: after paint it showed empty for a frame or two,
  // and text typed or pasted then ended up after the task's own prompt
  React.useLayoutEffect(() => {
    if (!form) return
    setSaving(false)
    setError(null)
    if (form.mode === 'edit') {
      const task = scheduleDraftOf(form.task)
      setDraft({
        ...task,
        ...(form.add === 'once' ? { repeat: 'once' as const } : form.add === 'schedule' ? { repeat: 'repeat' as const } : {}),
        ...(form.add === 'github_event' ? { github: { ...task.github, on: true } } : {}),
      })
    } else if (form.template) {
      setDraft(newScheduleDraft({
        name: t(`projectSchedules.template.${form.template.id}.name`),
        prompt: t(`projectSchedules.template.${form.template.id}.prompt`),
        cron: form.template.cron,
      }))
    } else {
      setDraft(newScheduleDraft())
    }
  }, [form, t])

  // Two people can have the same task open: what one saves does not take away what the other types
  const meanwhile = useMeanwhile<ScheduleDraft>({
    of: form, now: form?.mode === 'edit' && saved ? scheduleDraftOf(saved) : null,
    draft, setDraft, same: sameSchedule, merge: bothSchedules,
  })

  const runAt = repeat === 'once' ? fromLocalInputValue(onceAt) : null
  const githubProblem = threadsEnabled ? githubDraftProblem(github, t) : null
  const canSave = prompt.trim().length > 0 && !saving && !githubProblem && !meanwhile.theirs &&
    (repeat === 'once' ? !!runAt : repeat === 'none' || !cronProblem(cron))

  const sameOpening = useSameOpening(form)
  const handleSave = async () => {
    if (!canSave || !form) return
    setSaving(true)
    const isThisOne = sameOpening()
    setError(null)
    const input = {
      workspaceId,
      ...(projectId ? { projectId } : {}),
      name: name.trim() || undefined,
      prompt: prompt.trim(),
      cron: repeat === 'repeat' ? cron.trim() : '',
      timezone,
      ...(runAt ? { runAt } : {}),
      ...(repeat === 'none' ? { noTimes: true } : {}),
      // THR-20: how each run goes and the GitHub event trigger (a project that runs threads).
      ...(threadsEnabled ? {
        runMode,
        githubTrigger: github.on
          ? { ...github.trigger, filters: github.trigger.filters.map(f => ({ ...f, value: f.value.trim() })) }
          : (form.mode === 'edit' ? null : undefined),
      } : {}),
    }
    try {
      if (form.mode === 'edit') {
        // Deleted meanwhile, and the person wants it back: it is made anew
        if (meanwhile.begun) await window.electronAPI.updateProjectSchedule({ ...input, id: form.task.id, basedOn: meanwhile.begun.stored })
        else await window.electronAPI.createProjectSchedule({ ...input, githubTrigger: input.githubTrigger ?? undefined })
        toast.success(t('projectSchedules.saved'))
      } else {
        const goFromHere = navigateFromHere()
        const created = await window.electronAPI.createProjectSchedule(input)
        toast.success(t('projectSchedules.created'))
        // What starts it is added on its page, so that is where it goes on (AUT-2)
        if (repeat === 'none') goFromHere(routes.view.automationsScheduled(created.id))
      }
      if (isThisOne()) onClose()
    } catch (err) {
      const message = isChangedMeanwhile(err) ? t('changedMeanwhile.refused') : cleanError(err)
      toast.error(form.mode === 'edit' ? t('projectSchedules.saveFailed') : t('projectSchedules.createFailed'), { description: message })
      if (!isThisOne()) return
      setError(message)
      setSaving(false)
    }
  }

  const formatDateTime = useDateTimeFormat()
  const timesInWords = ({ repeat, cron, onceAt }: ScheduleDraft) =>
    scheduleInWords(describeSchedule(repeat === 'repeat' ? cron : undefined, (repeat === 'once' && fromLocalInputValue(onceAt)) || undefined), t, formatDateTime)

  const title = form?.mode === 'edit' ? t('projectSchedules.editTitle') : t('projectSchedules.dialogTitle')

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {projectId === null
              ? t(inWorkspace ? 'cloud.schedules.workspaceDescription' : 'scheduleCommand.workspaceDescription')
              : t(inWorkspace ? 'cloud.schedules.dialogDescription' : 'projectSchedules.dialogDescription', { name: projectName })}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
        <SavingFields saving={saving} className="contents">

        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.nameLabel')}</div>
          <Input
            value={name}
            placeholder={t('projectSchedules.namePlaceholder')}
            maxLength={SCHEDULE_NAME_MAX}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>

        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.promptLabel')}</div>
          <Textarea
            autoFocus
            value={prompt}
            placeholder={t('projectSchedules.promptPlaceholder')}
            className="min-h-24 max-h-60"
            onChange={(e) => change({ prompt: e.target.value })}
          />
        </label>

        <ScheduleTimesChoice value={repeat} onChange={repeat => change({ repeat })} />

        {repeat === 'repeat' && <CronBuilder value={cron} onChange={cron => change({ cron })} timezone={timezone} />}
        {repeat === 'once' && (
          <label className="block">
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.onceAtLabel')}</div>
            <Input type="datetime-local" value={onceAt} onChange={(e) => change({ onceAt: e.target.value })} className="w-64" />
            <div className="mt-1 text-label-sm text-tertiary">{t('projectSchedules.onceHint')}</div>
          </label>
        )}

        {threadsEnabled && (
          <div>
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.runMode.label')}</div>
            <div className="flex h-control w-fit items-center gap-0.5 rounded-md bg-fill-hover p-0.5" role="radiogroup" aria-label={t('projectSchedules.runMode.label')}>
              {(['new_thread', 'inside_thread'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={runMode === mode}
                  onClick={() => change({ runMode: mode })}
                  data-testid={`schedule-run-mode-${mode}`}
                  className={cn(
                    'inline-flex h-control-sm items-center rounded-sm px-2.5 text-label-sm font-medium',
                    runMode === mode ? 'bg-floating text-foreground shadow-elev-1' : 'text-secondary hover:text-foreground',
                  )}
                >
                  {mode === 'new_thread' ? t('projectSchedules.runMode.new') : t('projectSchedules.runMode.inside')}
                </button>
              ))}
            </div>
            <div className="mt-1 text-label-sm text-tertiary">{runMode === 'inside_thread' ? t('projectSchedules.runMode.insideHint') : t('projectSchedules.runMode.newHint')}</div>
          </div>
        )}

        {threadsEnabled && <ScheduleGitHubTrigger draft={github} onChange={github => change({ github })} />}
        {githubProblem && <div className="text-label-sm text-destructive">{githubProblem}</div>}
        </SavingFields>

        {error && !meanwhile.theirs && (
          <div role="alert" className="rounded-lg bg-destructive-tint px-3 py-2 text-label text-destructive">{error}</div>
        )}
        {!saving && <ChangedMeanwhile meanwhile={meanwhile} text={value => scheduleText(value, t, timesInWords)} />}
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSave} onClick={() => void handleSave()}>
            {form?.mode === 'edit' ? t('common.save') : t('projectSchedules.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
