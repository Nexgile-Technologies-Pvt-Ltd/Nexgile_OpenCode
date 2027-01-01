/**
 * SpecTasksPanel — run a spec's tasks from tasks.md (E5-7, KR-74 / KR-75).
 *
 * Lists the tasks of tasks.md with their live status (to do, queued, in progress, done), the
 * parallel wave each unfinished task runs in (from the `_Depends:` graph), a Run button per task
 * and "Run all Tasks". Runs go to the Tasks Conductor; the server mirrors their progress into
 * tasks.md, which this panel re-reads as it changes.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, CircleDashed, FileSearch, Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info/Info_Section'
import { cn } from '@/lib/utils'
import {
  computeWaves,
  effectiveStatus,
  parseTasksMd,
  selectRunnableTasks,
  tasksProgress,
  type SpecTaskStatus,
} from '@nexgile/shared/specs/tasks-md'
import type { SpecSyncFilesResult } from '@nexgile/shared/specs/types'
import { useRoleAllows } from '@/host'

export interface SpecTasksPanelProps {
  markdown: string
  busy?: boolean
  onRun: (taskId?: string) => void
  onStop: () => void
  /** Sync Files (E5-6): tick the tasks the code already implements */
  onSync: () => void
  /** A Sync Files check is running */
  syncing?: boolean
  /** The running check waits for the person in its chat: a permission or a question of its agent */
  syncWaiting?: boolean
  /** Open the chat the check runs in */
  onOpenSyncChat?: () => void
  /** The last Sync Files result for this spec */
  syncResult?: SpecSyncFilesResult | null
}

function StatusIcon({ status }: { status: SpecTaskStatus }) {
  switch (status) {
    case 'done':
      return <Check className="size-4 shrink-0 text-success" aria-hidden />
    case 'in_progress':
      return <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
    case 'queued':
      return <CircleDashed className="size-4 shrink-0 text-secondary" aria-hidden />
    default:
      return <Circle className="size-4 shrink-0 text-tertiary" aria-hidden />
  }
}

const STATUS_KEYS: Record<SpecTaskStatus, string> = {
  not_started: 'specs.tasks.status.notStarted',
  queued: 'specs.tasks.status.queued',
  in_progress: 'specs.tasks.status.inProgress',
  done: 'specs.tasks.status.done',
}

export function SpecTasksPanel({ markdown, busy, onRun, onStop, onSync, syncing, syncWaiting, onOpenSyncChat, syncResult }: SpecTasksPanelProps) {
  const { t } = useTranslation()
  const mayRun = useRoleAllows('specs:runTasks')
  const mayStop = useRoleAllows('specs:stopTasks')
  const maySync = useRoleAllows('specs:syncFiles')
  const { parsed, progress, waveOf, waveCount, running, runnable } = React.useMemo(() => {
    const parsed = parseTasksMd(markdown)
    const progress = tasksProgress(parsed)
    // Waves of what "Run all Tasks" would run now
    const pending = selectRunnableTasks(parsed).map(task => task.id)
    const waves = computeWaves(parsed, pending)
    const waveOf = new Map<string, number>()
    waves.forEach((wave, index) => wave.forEach(id => waveOf.set(id, index + 1)))
    const running = parsed.tasks.some(task => task.status === 'queued' || task.status === 'in_progress')
    return { parsed, progress, waveOf, waveCount: waves.length, running, runnable: pending.length }
  }, [markdown])

  if (parsed.tasks.length === 0) return null

  return (
    <div data-testid="spec-tasks" data-running={running ? 'true' : 'false'}>
      <Info_Section
        title={t('specs.tasks.title')}
        description={running
          ? t('specs.tasks.running', { done: progress.done, total: progress.total, inProgress: progress.inProgress, queued: progress.queued })
          : runnable > 0
            ? t(waveCount > 1 ? 'specs.tasks.readyInWaves' : 'specs.tasks.ready', { count: runnable, waves: waveCount })
            : t('specs.tasks.allDone')}
        actions={running ? mayStop && (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onStop}>
            <Square className="size-3.5" aria-hidden />
            {t('specs.tasks.stop')}
          </Button>
        ) : (
          <div className="flex items-center gap-1.5">
            {maySync && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || syncing || runnable === 0}
                title={t('specs.sync.tooltip')}
                onClick={onSync}
              >
                {syncing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <FileSearch className="size-3.5" aria-hidden />}
                {syncing ? t('specs.sync.running') : t('specs.sync.button')}
              </Button>
            )}
            {mayRun && (
              <Button type="button" variant="primary" size="sm" disabled={busy || syncing || runnable === 0} onClick={() => onRun()}>
                <Play className="size-3.5" aria-hidden />
                {t('specs.tasks.runAll')}
              </Button>
            )}
          </div>
        )}
      >
        {syncing && onOpenSyncChat && (
          <div className="flex flex-wrap items-center gap-2 border-b border-separator px-4 py-3 text-sm" role="status" data-testid="sync-running" data-waiting={syncWaiting ? 'true' : 'false'}>
            <span className={syncWaiting ? 'font-medium' : 'text-secondary'}>{t(syncWaiting ? 'specs.sync.waiting' : 'specs.sync.inChat')}</span>
            <Button type="button" variant="secondary" size="sm" onClick={onOpenSyncChat}>{t('specs.sync.openChat')}</Button>
          </div>
        )}
        {syncResult && (
          <div className="border-b border-separator px-4 py-3 text-sm" data-testid="sync-result" data-sync-error={syncResult.error ? 'true' : 'false'}>
            {syncResult.error ? (
              <p className="text-destructive">{t('specs.sync.failed', { error: syncResult.error })}</p>
            ) : (
              <>
                <p className="font-medium">
                  {syncResult.marked.length > 0
                    ? t('specs.sync.marked', { tasks: syncResult.marked.join(', ') })
                    : t('specs.sync.nothingMarked')}
                </p>
                {[...syncResult.marked, ...syncResult.partial].filter(id => syncResult.notes[id]).length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-xs text-secondary">
                    {[...syncResult.marked, ...syncResult.partial].filter(id => syncResult.notes[id]).map(id => (
                      <li key={id} data-sync-note={id}>
                        <span className="font-medium tabular-nums">{id}</span>
                        {syncResult.partial.includes(id) ? ` (${t('specs.sync.partial')})` : ''}: {syncResult.notes[id]}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
        <ul className="divide-y divide-separator">
          {parsed.tasks.map(task => {
            const status = effectiveStatus(parsed, task.id)
            const depth = task.parentId ? (parsed.byId.get(task.parentId)?.parentId ? 2 : 1) : 0
            const wave = waveOf.get(task.id)
            const label = /^t\d+/.test(task.id) ? task.title : `${task.id} ${task.title}`
            return (
              <li
                key={`${task.id}-${task.line}`}
                className="flex items-center gap-2.5 px-4 py-2 text-sm"
                style={{ paddingLeft: `${16 + depth * 20}px` }}
                data-task-id={task.id}
                data-status={status}
              >
                <StatusIcon status={status} />
                <span className="sr-only">{t(STATUS_KEYS[status])}</span>
                <span className={cn('min-w-0 flex-1 truncate', status === 'done' && 'text-secondary line-through')}>{label}</span>
                {task.optional && <span className="shrink-0 text-xs text-tertiary">{t('specs.tasks.optional')}</span>}
                {wave !== undefined && !running && (
                  <span className="shrink-0 text-xs tabular-nums text-tertiary" data-wave={wave}>{t('specs.tasks.wave', { n: wave })}</span>
                )}
                {status !== 'done' && !running && mayRun && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={t('specs.tasks.runTask', { task: label })}
                    onClick={() => onRun(task.id)}
                  >
                    <Play className="size-3.5" aria-hidden />
                    {t('specs.tasks.run')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </Info_Section>
    </div>
  )
}
