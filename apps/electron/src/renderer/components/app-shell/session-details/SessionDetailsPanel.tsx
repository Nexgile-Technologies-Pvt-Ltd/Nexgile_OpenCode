/**
 * SessionDetailsPanel — beside the chat, as in Claude Code: the chat's folder, how much of the
 * context it uses (opens the `/context` card), its background tasks with their time, Stop and
 * output, the files it created or changed (Outputs, each opens the file) and its plan (the
 * agent's to-do list). Toggled from the chat header; one choice for every chat.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { Bot, ChevronRight, Code, FileText, Folder, Square, SquareTerminal, Workflow } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { parseEditorCommand } from '@nexgile/shared/slash-commands'
import { cn } from '@/lib/utils'
import { sessionAtomFamily, type BackgroundTask } from '@/atoms/sessions'
import { dispatchEditorCommandAtom } from '@/atoms/editor-commands'
import { OPEN_TASK_OUTPUT_EVENT } from '@/atoms/session-details'
import { useBackgroundTasks } from '@/hooks/useBackgroundTasks'
import { getContextDisplay } from '../input/context-display'
import { formatElapsed } from '../chat-display/ProcessingIndicator'
import { latestPlan, sessionOutputFiles, type OutputFile } from './session-details-data'
import { PlanList } from './PlanPanel'
import { availableOutputs } from './output-availability'

export interface SessionDetailsPanelProps {
  sessionId: string
  /** The chat's folder (none: it works in its own data folder) */
  workingDirectory?: string
  onOpenFile?: (path: string) => void
}

// As Claude Code's: plain secondary labels ("Environment", "Outputs"), hairlines between the blocks
const SECTION_LABEL = 'px-4 pb-1 pt-3 text-label text-secondary'
const DIVIDER = 'mx-4 my-2 h-px shrink-0 bg-separator'
const ROW = 'flex min-h-8 min-w-0 items-center gap-2 px-4 text-left text-label'
const ROW_BUTTON = 'w-full transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant focus-visible:-outline-offset-2'

const CODE_FILE = /\.(c|cc|cpp|cs|css|go|h|html?|java|jsx?|json|kt|mjs|cjs|php|py|rb|rs|scss|sh|sql|swift|tsx?|vue|ya?ml|xml)$/i

function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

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

export function SessionDetailsPanel({ sessionId, workingDirectory, onOpenFile }: SessionDetailsPanelProps) {
  const { t } = useTranslation()
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const dispatchEditorCommand = useSetAtom(dispatchEditorCommandAtom)
  const { tasks, stopTask } = useBackgroundTasks({ sessionId })
  const elapsedOf = useElapsed(tasks)

  const messages = session?.messages
  const candidates = React.useMemo(() => sessionOutputFiles(messages ?? [], workingDirectory), [messages, workingDirectory])
  const candidatesKey = JSON.stringify(candidates)
  const [visibleOutputs, setVisibleOutputs] = React.useState<{ sessionId: string; files: OutputFile[] }>({ sessionId, files: [] })
  const outputs = visibleOutputs.sessionId === sessionId ? visibleOutputs.files : []
  React.useEffect(() => {
    let cancelled = false
    let request = 0
    const refresh = async () => {
      const version = ++request
      const files = await availableOutputs(JSON.parse(candidatesKey), path => window.electronAPI.fileExists(path))
      if (!cancelled && version === request) setVisibleOutputs({ sessionId, files })
    }
    void refresh()
    // Commands can remove files without an Edit event; also catch changes made outside the app.
    const timer = setInterval(() => { void refresh() }, 10000)
    window.addEventListener('focus', refresh)
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [sessionId, candidatesKey, messages?.length, session?.isProcessing])
  const plan = React.useMemo(() => latestPlan(messages ?? []), [messages])
  const context = getContextDisplay({
    isCompacting: session?.currentStatus?.statusType === 'compacting',
    inputTokens: session?.tokenUsage?.inputTokens,
    contextWindow: session?.tokenUsage?.contextWindow,
    contextUsage: session?.tokenUsage?.contextUsage,
  })

  const openContext = () => {
    const command = parseEditorCommand('/context')
    if (command) dispatchEditorCommand({ sessionId, command })
  }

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

  const percent = context.percent
  const shownPercent = percent === null ? null : Math.min(Math.max(percent, 0), 100)

  return (
    <aside
      aria-label={t('sessionDetails.title')}
      data-session-details="true"
      className="flex h-full w-[280px] shrink-0 select-none flex-col overflow-y-auto border-l border-subtle bg-background pb-4 @max-[959px]/chatpage:hidden"
    >
      {/* Folder (Claude Code's "Environment") */}
      <div className={SECTION_LABEL}>{t('sessionDetails.folder')}</div>
      <div className={cn(ROW, !workingDirectory && 'text-tertiary')} title={workingDirectory}>
        <Folder aria-hidden className="size-4 shrink-0 text-secondary" />
        <span className="min-w-0 truncate">{workingDirectory ? folderName(workingDirectory) : t('sessionDetails.noFolder')}</span>
      </div>

      <div className={DIVIDER} />

      {/* Context: how full it is; opens the /context card */}
      <button type="button" onClick={openContext} className={cn(ROW, ROW_BUTTON)} title={t('sessionDetails.contextTooltip')}>
        <span className="flex min-w-0 items-center gap-0.5 text-foreground">
          {t('sessionDetails.context')}
          <ChevronRight aria-hidden className="size-3.5 text-tertiary" />
        </span>
        <span className="flex-1" />
        {shownPercent !== null && (
          <>
            <span className="text-label-sm tabular-nums text-secondary">{percent}%</span>
            <span aria-hidden className="h-1.5 w-10 overflow-hidden rounded-full bg-fill-hover">
              <span
                className={cn('block h-full rounded-full', shownPercent >= 80 ? 'bg-destructive' : 'bg-accent')}
                style={{ width: `${shownPercent}%` }}
              />
            </span>
          </>
        )}
      </button>

      <div className={DIVIDER} />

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

      {outputs.length > 0 && (
        <section aria-label={t('sessionDetails.outputs')}>
          <div className={SECTION_LABEL}>{t('sessionDetails.outputs')}</div>
          {outputs.map((file: OutputFile) => {
            const Icon = CODE_FILE.test(file.name) ? Code : FileText
            return (
              <button
                key={file.path}
                type="button"
                title={file.path}
                onClick={() => onOpenFile?.(file.path)}
                className={cn(ROW, ROW_BUTTON)}
              >
                <Icon aria-hidden className="size-4 shrink-0 text-secondary" />
                <span className="min-w-0 truncate">{file.name}</span>
              </button>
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
