import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { setupBlocksStart } from '@nexgile/shared/threads/worktrees'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type ThreadAction = 'resolveThread' | 'reopenThread' | 'updateFromBase' | 'retrySetup' | 'startAnyway'

/** THR-05: a thread's worktree actions (Resolve, Reopen, Update from base, Retry setup, Start anyway). */
export async function threadAction(action: ThreadAction, workspaceId: string, projectSlug: string, threadId: string, t: (key: string) => string): Promise<void> {
  try {
    await window.electronAPI.threads[action](workspaceId, projectSlug, threadId)
  } catch (err) {
    toast.error(t('threads.card.actionFailed'), { description: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * THR-05: a thread's worktree setup, on its card and in its pane: running, or failed with Retry setup
 * and Start anyway (and the end of its output).
 */
export function ThreadSetupLine({ thread, onAction, className = 'px-3 pb-2' }: { thread: ThreadRecord; onAction: (action: ThreadAction) => void; className?: string }) {
  const { t } = useTranslation()
  const setup = thread.setup
  if (!setup || thread.resolvedAt) return null
  if (setup.state === 'running') {
    return (
      <div className={cn('flex items-center gap-2 text-label-sm text-tertiary', className)} data-testid="thread-setup-running" role="status">
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
        <span>{t('threads.card.settingUp')}</span>
      </div>
    )
  }
  if (!setupBlocksStart(setup)) return null
  return (
    <div className={cn('space-y-1.5 text-label-sm', className)} data-testid="thread-setup-failed">
      <div className="flex items-center gap-2 text-secondary">
        <AlertTriangle className="size-3.5 shrink-0 text-info" aria-hidden="true" />
        <span>{t(setup.state === 'timed_out' ? 'threads.card.setupTimedOut' : 'threads.card.setupFailed')}</span>
      </div>
      {setup.output && (
        <details>
          <summary className="cursor-pointer text-tertiary">{t('threads.card.setupOutput')}</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-fill-hover p-2 font-mono text-[0.6875rem]">{setup.output.slice(-4000)}</pre>
        </details>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => onAction('retrySetup')} data-testid="thread-retry-setup">{t('threads.card.retrySetup')}</Button>
        <Button size="sm" variant="ghost" onClick={() => onAction('startAnyway')} data-testid="thread-start-anyway">{t('threads.card.startAnyway')}</Button>
      </div>
    </div>
  )
}
