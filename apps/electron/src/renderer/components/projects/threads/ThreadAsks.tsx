/**
 * THR-22: what a thread asks the person to approve, on its Overview row, its card in the project
 * chat and its pane: "Approve: run `npm test`", with **Approve** (this once), **Allow for this
 * thread** (until its chat stops) and **Deny**. Only the person answers; the first answer counts,
 * from here or from the thread's own chat.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { ThreadAsk, ThreadRecord } from '@nexgile/shared/threads/types'
import { askCoveredByAllowForThread, threadAskLine, type ThreadAskAnswer } from '@nexgile/shared/threads/approvals'

interface ThreadAsksProps {
  thread: ThreadRecord
  workspaceId: string
  projectSlug: string
  /** The most lines to list; the rest read "and N more", which `onMore` opens. */
  limit?: number
  onMore?: () => void
}

export function ThreadAsks({ thread, workspaceId, projectSlug, limit, onMore }: ThreadAsksProps) {
  const { t } = useTranslation()
  const asks = thread.asks ?? []
  if (asks.length === 0) return null
  const shown = limit !== undefined ? asks.slice(0, limit) : asks
  const more = asks.length - shown.length
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="thread-asks">
      {shown.map(ask => (
        <ThreadAskLine key={ask.id} ask={ask} thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
      ))}
      {more > 0 && (
        <button type="button" className="self-start text-label-sm text-secondary hover:underline" onClick={onMore} data-testid="thread-asks-more">
          {t('threads.ask.more', { count: more })}
        </button>
      )}
    </div>
  )
}

function ThreadAskLine({ ask, thread, workspaceId, projectSlug }: { ask: ThreadAsk; thread: ThreadRecord; workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const line = threadAskLine(ask)
  const answer = async (choice: ThreadAskAnswer) => {
    setBusy(true)
    try {
      await window.electronAPI.threads.answerAsk(workspaceId, projectSlug, thread.id, ask.id, choice)
    } catch (err) {
      toast.error(t('threads.ask.answerFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-fill-hover px-2.5 py-2 text-label" data-testid="thread-ask" data-ask-id={ask.id} data-ask-kind={ask.kind}>
      <ShieldQuestion className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words" data-testid="thread-ask-line">
        {t(line.key)} <code className="rounded bg-background px-1 font-mono text-label-sm">{line.detail}</code>
      </span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer('approve')} data-testid="thread-ask-approve">{t('threads.ask.approve')}</Button>
      {askCoveredByAllowForThread(ask) && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer('allow_thread')} title={t('threads.ask.allowThreadHint')} data-testid="thread-ask-allow-thread">{t('threads.ask.allowThread')}</Button>
      )}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer('deny')} data-testid="thread-ask-deny">{t('threads.ask.deny')}</Button>
    </div>
  )
}
