/**
 * SessionDetailsPanel — beside the chat, as in Claude Code: the chat's background tasks with their
 * time, Stop and output and, on a narrow chat page, its plan (the agent's to-do list). Toggled from
 * the chat header; one choice for every chat. The chat's folder is in the composer's toolbar, its
 * context is the ring beside the permission chip and the files it changed are in each turn's
 * changes card, so the panel shows only while it has a task (or a plan) to list.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { Bot, Square, SquareTerminal, Workflow } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { sessionAtomFamily, type BackgroundTask } from '@/atoms/sessions'
import { OPEN_TASK_OUTPUT_EVENT } from '@/atoms/session-details'
import { useBackgroundTasks } from '@/hooks/useBackgroundTasks'
import { formatElapsed } from '../chat-display/ProcessingIndicator'
import { latestPlan } from './session-details-data'
import { PlanList } from './PlanPanel'

export interface SessionDetailsPanelProps {
  sessionId: string
}

// As Claude Code's: plain secondary labels ("Background tasks", "Plan")
const SECTION_LABEL = 'px-4 pb-1 pt-3 text-label text-secondary'
const ROW = 'flex min-h-8 min-w-0 items-center gap-2 px-4 text-left text-label'

/** Seconds a task has run: live from its start while it runs, else what it reported */
function useElapsed(tasks: BackgroundTask[]): (task: BackgroundTask) => number {
  const running = tasks.some(task => task.status === 'running')
  const [, setTick] = React.useState(0)
  React.useEffect(() => {
    if (!running) return
    const interval = setInterval(() => setTick(tick => tick + 1), 1000)
    return () => clearInterval(interval)
  }, [running])
  return task => task.status === 'running'
    ? Math.max(task.elapsedSeconds, Math.floor((Date.now() - task.startTime) / 1000))
    : task.elapsedSeconds
}

export function SessionDetailsPanel({ sessionId }: SessionDetailsPanelProps) {
  const { t } = useTranslation()
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const { tasks, stopTask } = useBackgroundTasks({ sessionId })
  const elapsedOf = useElapsed(tasks)

  const messages = session?.messages
  const plan = React.useMemo(() => latestPlan(messages ?? []), [messages])

  const showOutput = async (task: BackgroundTask) => {
    try {
      const output = await window.electronAPI.getBackgroundTaskOutput(sessionId, task.id, task.type)
      window.dispatchEvent(new CustomEvent(OPEN_TASK_OUTPUT_EVENT, { detail: { sessionId, task, output } }))
    } catch {
      // Nothing kept for it (yet): the row stays as it is
    }
  }

  const statusLabel = (task: BackgroundTask): string | null => {
    switch (task.status) {
      case 'completed': return t('sessionDetails.taskStatus.completed')
      case 'failed': return t('sessionDetails.taskStatus.failed')
      case 'stopped': return t('sessionDetails.taskStatus.stopped')
      case 'stale': return t('sessionDetails.taskStatus.stale')
      case 'orphaned': return t('sessionDetails.taskStatus.orphaned')
      default: return null
    }
  }

  // Nothing to list: no panel (a chat with only a plan shows it on a narrow page; a wide one has the
  // Plan column)
  if (tasks.length === 0 && plan.length === 0) return null
  const planOnly = tasks.length === 0

  return (
    <aside
      aria-label={t('sessionDetails.title')}
      data-session-details="true"
      className={cn(
        'flex h-full w-[280px] shrink-0 select-none flex-col overflow-y-auto border-l border-subtle bg-background pb-4 @max-[959px]/chatpage:hidden',
        planOnly && '@min-[1060px]/chatpage:hidden',
      )}
    >
      {tasks.length > 0 && (
        <section aria-label={t('sessionDetails.backgroundTasks')}>
          <div className={SECTION_LABEL}>{t('sessionDetails.backgroundTasks')}</div>
          {tasks.map(task => {
            const Icon = task.type === 'shell' ? SquareTerminal : task.type === 'workflow' ? Workflow : Bot
            const label = task.intent?.trim() || task.activity?.summary || task.id
            const status = statusLabel(task)
            return (
              <div key={task.id} className={cn(ROW, 'group/task pr-2')} data-background-task={task.status}>
                <button
                  type="button"
                  onClick={() => { void showOutput(task) }}
                  title={t('sessionDetails.showOutput')}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left hover:text-foreground"
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-secondary" />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                </button>
                {status
                  ? <span className={cn('shrink-0 text-label-sm', task.status === 'failed' ? 'text-destructive' : 'text-tertiary')}>{status}</span>
                  : <span className="shrink-0 text-label-sm tabular-nums text-tertiary">{formatElapsed(elapsedOf(task))}</span>}
                {task.status === 'running' && (
                  task.stopping
                    ? <span className="flex size-6 shrink-0 items-center justify-center"><Spinner className="text-label-sm" /></span>
                    : (
                      <button
                        type="button"
                        onClick={() => { void stopTask(task) }}
                        aria-label={t('sessionDetails.stop')}
                        title={t('sessionDetails.stop')}
                        className="flex size-6 shrink-0 items-center justify-center rounded-md text-secondary transition-colors hover:bg-fill-hover hover:text-foreground"
                      >
                        <Square aria-hidden className="size-3 fill-current" />
                      </button>
                    )
                )}
              </div>
            )
          })}
        </section>
      )}

      {/* The plan: here only on a narrow chat page; a wider one shows it in its own column (PlanPanel) */}
      {plan.length > 0 && (
        <section aria-label={t('sessionDetails.plan')} className="@min-[1060px]/chatpage:hidden">
          <div className={SECTION_LABEL}>{t('sessionDetails.plan')}</div>
          <PlanList items={plan} />
        </section>
      )}
    </aside>
  )
}
