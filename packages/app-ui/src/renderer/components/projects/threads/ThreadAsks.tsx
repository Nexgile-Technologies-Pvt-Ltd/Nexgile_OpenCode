/**
 * THR-22: what a thread asks the person to approve, on its Overview row, its card in the project
 * chat and its pane: "Approve: run `npm test`", with **Approve** (this once), **Allow for this
 * thread** (until its chat stops) and **Deny**. Only the person answers; the first answer counts,
 * from here or from the thread's own chat. Each is a card like the chat's permission prompt: what it
 * asks, why (what a command would delete), the command (or file) in full width under it, and the
 * answers under that. A sub-task's ask (a Reviewer the thread delegated to and waits for) says so
 * under its command.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageCircleQuestion, ShieldQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { emptyAtOnce, writtenSince } from '@nexgile/ui/after-sending'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { WaitsForOthers } from '@/components/WaitsForOthers'
import { useRoleAllows } from '@/host'
import { useKeptWords } from '@/hooks/useKeptWords'
import { useMessageBox } from '@/hooks/useMessageBox'
import { cn } from '@/lib/utils'
import type { ThreadAsk, ThreadRecord } from '@nexgile/shared/threads/types'
import { askCoveredByAllowForThread, threadAskLine, threadAskReason, threadQuestionNow, valuesBeside, type ThreadAskAnswer } from '@nexgile/shared/threads/approvals'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { FileChangePreview, PermissionArguments } from '@/components/app-shell/input/structured/PermissionPreviews'
import { TextWithCode } from './TextWithCode'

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
    <div className="flex min-w-0 flex-col gap-1.5" data-testid="thread-asks">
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
  const mayAnswer = useRoleAllows('threads:answerAsk')
  const line = threadAskLine(ask)
  const reason = threadAskReason(ask)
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
    <div className="min-w-0 rounded-xl border border-info/30 bg-info-tint text-label" data-testid="thread-ask" data-ask-id={ask.id} data-ask-kind={ask.kind}>
      <div className="space-y-1.5 px-3 pt-2.5" data-testid="thread-ask-line">
        <div className="flex items-center gap-2 font-medium text-foreground">
          <ShieldQuestion className="size-4 shrink-0 text-info" aria-hidden="true" />
          <span>{t(line.key)}{' '}</span>
        </div>
        {reason && <p className={cn('break-words', ask.alwaysAsk ? 'text-destructive' : 'text-secondary')} data-testid="thread-ask-reason">{writtenOut(reason)}</p>}
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background px-2.5 py-2 font-mono text-label-sm text-foreground inset-ring inset-ring-border">{writtenOut(line.whole)}</pre>
        <PermissionArguments list={valuesBeside(ask.kind, ask.command, ask.arguments)} />
        {ask.change && <FileChangePreview change={ask.change} />}
      </div>
      {ask.subtask && (
        <div className="px-3 pt-1.5 text-label-sm text-secondary" data-testid="thread-ask-subtask">{t('threads.ask.fromSubtask', { mode: ask.subtask })}</div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2.5">
        {mayAnswer ? (
          <>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer('approve')} data-testid="thread-ask-approve">{t('threads.ask.approve')}</Button>
            {askCoveredByAllowForThread(ask) && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer('allow_thread')} title={t('threads.ask.allowThreadHint')} data-testid="thread-ask-allow-thread">{t('threads.ask.allowThread')}</Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer('deny')} data-testid="thread-ask-deny">{t('threads.ask.deny')}</Button>
          </>
        ) : <WaitsForOthers />}
      </div>
    </div>
  )
}

/**
 * THR-22: the question a thread put to the person, on its Overview row, its card in the project chat
 * and its pane: **Suggested answers** (one click picks one), **Your answer** and **Send**. The
 * answer reaches the thread as the person's next message, and it carries on.
 */
export function ThreadQuestion({ thread, workspaceId, projectSlug, readOnly }: { thread: ThreadRecord; workspaceId: string; projectSlug: string; readOnly?: boolean }) {
  const { t } = useTranslation()
  const [answer, setAnswer] = useKeptWords(`thread-answer:${thread.id}`)
  const { sends, typed, spellCheck } = useMessageBox()
  const [busy, setBusy] = useState(false)
  const mayAnswer = useRoleAllows('threads:sendToThread')
  const question = threadQuestionNow(thread)
  if (!question) return null
  const send = async () => {
    const words = answer.trim()
    if (!words || busy || readOnly) return
    setBusy(true)
    try {
      await window.electronAPI.threads.sendToThread(workspaceId, projectSlug, thread.id, words)
      emptyAtOnce(() => setAnswer(now => writtenSince(answer, now)))
    } catch (err) {
      toast.error(t('threads.question.sendFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-2 rounded-md bg-fill-hover px-2.5 py-2 text-label"
      onSubmit={(event) => { event.preventDefault(); void send() }}
      data-testid="thread-question"
    >
      <div className="flex items-start gap-2">
        <MessageCircleQuestion className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden="true" />
        <span dir="auto" className="min-w-0 flex-1 whitespace-pre-wrap break-words" data-testid="thread-question-text"><TextWithCode text={question.text} /></span>
      </div>
      {question.suggestions.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-label-sm text-secondary">{t('threads.question.suggested')}</span>
          <div className="flex flex-wrap gap-1" role="group" aria-label={t('threads.question.suggested')}>
            {question.suggestions.map(suggestion => (
              <Button
                key={suggestion}
                type="button"
                size="sm"
                variant={answer === suggestion ? 'secondary' : 'outline'}
                aria-pressed={answer === suggestion}
                disabled={busy || readOnly || !mayAnswer}
                // An answer can be a sentence: it wraps instead of running out of the narrow list of threads
                className="h-auto max-w-full justify-start whitespace-normal break-words py-1 text-left"
                onClick={() => setAnswer(suggestion)}
                data-testid="thread-question-suggestion"
              >
                {suggestion}
              </Button>
            ))}
          </div>
        </div>
      )}
      {mayAnswer ? (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-label-sm text-secondary">{t('threads.question.yourAnswer')}</span>
            <Textarea
              value={answer}
              disabled={busy || readOnly}
              onChange={(event) => setAnswer(typed(event))}
              spellCheck={spellCheck}
              onKeyDown={(event) => {
                if (sends(event)) {
                  event.preventDefault()
                  void send()
                }
              }}
              rows={2}
              className="min-h-11 resize-none bg-background"
              data-testid="thread-question-answer"
            />
          </label>
          <Button type="submit" size="sm" className="self-end" disabled={!answer.trim() || busy || readOnly} data-testid="thread-question-send">
            {t('threads.question.send')}
          </Button>
        </>
      ) : <WaitsForOthers />}
    </form>
  )
}
