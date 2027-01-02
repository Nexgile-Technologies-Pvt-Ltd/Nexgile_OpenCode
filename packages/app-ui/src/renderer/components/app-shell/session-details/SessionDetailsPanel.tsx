/**
 * SessionDetailsPanel — the agent's Plan (its to-do list, each item with a dashed circle to do, a
 * spinner under way or a tick done) and, only while it has some, the chat's background tasks with
 * their time, Stop and output, as in Claude Code. The chat header's Session details button shows and
 * hides it (one choice for every chat, open by default). It always belongs to the chat window, at its
 * right edge; it is never drawn over or beside the browser, an artifact or another side pane. With no
 * side pane open and room for it (ChatPage measures it) it is a column there, the conversation
 * narrowing; with a side pane open, or a narrow chat window, it is the same side panel drawn on top of
 * the transcript, at the chat window's right edge, until it is closed. There it hides text, so without a
 * plan or a task it shows only once the person asks for it. It never covers the chat box
 * (the composer, its Send and permission controls) under the transcript. Its left edge resizes it.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { Bot, Check, Circle, Square, SquareTerminal, Workflow, X } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { sessionAtomFamily, type BackgroundTask } from '@/atoms/sessions'
import { OPEN_TASK_OUTPUT_EVENT, sessionDetailsOpenAtom } from '@/atoms/session-details'
import { useBackgroundTasks } from '@/hooks/useBackgroundTasks'
import { formatElapsed } from '../chat-display/ProcessingIndicator'
import { SidePaneEdge, useSidePaneWidth } from '../SidePaneEdge'
import { latestPlan, opensForNewPlan, planSignature, type PlanItem, type PlanSeen } from './session-details-data'

/**
 * `side`: a column at the chat window's right edge (the conversation narrows); `overlay`: the same
 * side panel on top of the transcript, at the chat window's right edge, above the chat box
 */
export type SessionDetailsPlacement = 'side' | 'overlay'

export interface SessionDetailsPanelProps {
  sessionId: string
  placement: SessionDetailsPlacement
  onClose: () => void
  /**
   * Drawn only while it has a plan or a background task: a chat page with no header (a project
   * thread's pane) has no Session details button to bring it back
   */
  onlyWithContent?: boolean
}

const WIDTH_KEY = 'nexgile.sessionDetails.width'
const DEFAULT_WIDTH = 300
/** The least the column takes beside the conversation; with less room it is drawn on top (ChatPage) */
export const SESSION_DETAILS_MIN_WIDTH = 240
const MIN_WIDTH = SESSION_DETAILS_MIN_WIDTH
const MAX_WIDTH = 560

// As Claude Code's: plain secondary labels ("Plan", "Background tasks")
const SECTION_LABEL = 'px-4 pb-1 pt-3 text-label text-secondary'
const EMPTY = 'px-4 py-1 text-label text-tertiary'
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

/**
 * A new to-do list from the agent opens the panel again (a tick on the same list does not, nor does
 * opening a chat that already has one). `ready`: the chat's messages are loaded.
 */
export function useOpenOnNewPlan(sessionId: string, ready: boolean): void {
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const setOpen = useSetAtom(sessionDetailsOpenAtom)
  const messages = session?.messages
  const signature = React.useMemo(() => planSignature(latestPlan(messages ?? [])), [messages])
  const seen = React.useRef<PlanSeen | null>(null)
  React.useEffect(() => {
    if (!ready) return
    const now = { sessionId, signature }
    const before = seen.current
    seen.current = now
    if (opensForNewPlan(before, now)) setOpen(true)
  }, [sessionId, signature, ready, setOpen])
}

/** Whether the panel has something to say about the chat: a plan or background tasks. */
export function useHasSessionDetails(sessionId: string): boolean {
  const messages = useAtomValue(sessionAtomFamily(sessionId))?.messages
  const { tasks } = useBackgroundTasks({ sessionId })
  return React.useMemo(() => tasks.length > 0 || latestPlan(messages ?? []).length > 0, [messages, tasks])
}

export function PlanList({ items }: { items: PlanItem[] }) {
  return (
    <ul className="flex flex-col">
      {items.map((item, index) => (
        <li key={index} className="flex min-w-0 items-start gap-2 px-4 py-1 text-label" data-plan-item={item.status}>
          <span className="flex h-5 w-4 shrink-0 items-center justify-center">
            {item.status === 'completed'
              ? <Check aria-hidden className="size-3.5 text-secondary" />
              : item.status === 'in_progress'
                ? <Spinner className="text-label-sm text-accent" />
                : <Circle aria-hidden className="size-3.5 text-tertiary [stroke-dasharray:3_2]" />}
          </span>
          <span dir="auto" className={cn('min-w-0 break-words', item.status === 'completed' ? 'text-tertiary line-through' : 'text-foreground')}>
            {item.status === 'in_progress' && item.activeForm ? item.activeForm : item.content}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function SessionDetailsPanel({ sessionId, placement, onClose, onlyWithContent = false }: SessionDetailsPanelProps) {
  const { t } = useTranslation()
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const { tasks, stopTask } = useBackgroundTasks({ sessionId })
  const elapsedOf = useElapsed(tasks)
  const { width, setWidth, keep } = useSidePaneWidth(WIDTH_KEY, MIN_WIDTH, MAX_WIDTH)

  const messages = session?.messages
  const plan = React.useMemo(() => latestPlan(messages ?? []), [messages])
  const drawn = !onlyWithContent || plan.length > 0 || tasks.length > 0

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

  if (!drawn) return null

  return (
    <aside
      aria-label={t('sessionDetails.title')}
      data-session-details={placement}
      style={{ '--session-details-width': `${width ?? DEFAULT_WIDTH}px` } as React.CSSProperties}
      className={cn(
        'flex select-none flex-col border-l border-subtle bg-background',
        placement === 'side'
          // Beside the conversation: its width, down to the room ChatPage found for it
          ? 'relative h-full w-[var(--session-details-width)] min-w-[240px] max-w-[var(--session-details-room,calc(100%_-_380px))] shrink-0'
          // On top of the transcript, at the chat window's right edge (ChatPage puts it in
          // ChatDisplay's transcript, so the chat box under it stays in reach)
          : 'absolute inset-y-0 right-0 z-20 w-[min(92%,var(--session-details-width))] shadow-modal-small',
      )}
    >
      <SidePaneEdge
        label={t('sessionDetails.resize')}
        min={MIN_WIDTH}
        max={MAX_WIDTH}
        onResize={setWidth}
        onResized={keep}
      />

      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-subtle pl-4 pr-2">
        <span className="min-w-0 flex-1 truncate text-[0.875rem] font-medium">{t('sessionDetails.title')}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('sessionDetails.close')}
          title={t('sessionDetails.close')}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <section aria-label={t('sessionDetails.plan')}>
          <div className={SECTION_LABEL}>{t('sessionDetails.plan')}</div>
          {plan.length > 0
            ? <PlanList items={plan} />
            : <p className={EMPTY}>{t('sessionDetails.noPlan')}</p>}
        </section>

        {/* Background tasks: only while the chat has some */}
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
      </div>
    </aside>
  )
}
