/**
 * THR-10: what a thread's card, row and the project chat show about waits, messages and budgets:
 * "Waits for “A”" or why it did not start, its spend against its budget ("$1.20 of $5.00"), the
 * approval at its budget (Approve / Deny), and a message one thread wrote to another.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, Hourglass, MessageSquareText, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { WaitsForOthers } from '@/components/WaitsForOthers'
import { useRightsAllow, useRoleAllows } from '@/host'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { threadWaitLine, usd } from '@nexgile/shared/threads/waits'

/**
 * "Waits for “A”", or "Did not start: “A”, which it waits for, failed: …". On its card and in its pane (`ways`) the
 * second also says how the person goes on: neither is on this thread itself, so its pane would only say "Needs you".
 */
export function ThreadWaitsLine({ thread, threads, ways }: { thread: ThreadRecord; threads: readonly ThreadRecord[]; ways?: boolean }) {
  const { t } = useTranslation()
  const line = threadWaitLine(thread, threads)
  if (!line) return null
  const failed = line.key !== 'threads.waits.waitsFor' && line.key !== 'threads.waits.waitsForBlocked'
  // One it waits for is Blocked: it waits on the person's answer there.
  const blocked = line.key === 'threads.waits.waitsForBlocked'
  return (
    <span className={`flex min-w-0 gap-1 text-label-sm ${ways ? 'items-start' : 'items-center'} ${failed ? 'text-destructive' : blocked ? 'text-info' : 'text-tertiary'}`} data-testid="thread-waits" data-wait-failed={failed ? 'true' : undefined} data-wait-blocked={blocked ? 'true' : undefined}>
      <Hourglass className={`size-3 shrink-0 ${ways ? 'mt-0.5' : ''}`} aria-hidden="true" />
      <span className={ways ? 'min-w-0 break-words' : 'truncate'}>
        {failed ? t(line.key, { title: line.title, why: line.why }) : t(line.key, { titles: line.titles })}
        {failed && ways && <span className="block text-secondary" data-testid="thread-waits-ways">{t('threads.waits.didNotStart.ways', { title: line.title })}</span>}
      </span>
    </span>
  )
}

/** Its spend against its budget, and the approval while it waits at its budget. */
export function ThreadBudgetLine({ thread, workspaceId, projectSlug }: { thread: ThreadRecord; workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  // AUT-5: a run of a task has the limit of the task, which only an owner raises
  const isForOwners = !useRoleAllows('automations:raiseLimits') && thread.scheduled !== undefined
  const mayAnswer = useRightsAllow('threads:answerBudget')
  const budget = thread.budget
  if (!budget) return null
  const answer = async (approve: boolean) => {
    setBusy(true)
    try {
      await window.electronAPI.threads.answerBudget(workspaceId, projectSlug, thread.id, approve)
    } catch (err) {
      toast.error(t('threads.budget.answerFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="flex items-center gap-1 text-label-sm text-tertiary" data-testid="thread-budget" data-budget-usd={budget.usd} data-spent-usd={budget.withoutPrice ? '' : budget.spentUsd ?? 0}>
        <Wallet className="size-3 shrink-0" aria-hidden="true" />
        {budget.withoutPrice ? t('threads.budget.withoutPrice', { budget: usd(budget.usd) }) : t('threads.budget.line', { spent: usd(budget.spentUsd ?? 0), budget: usd(budget.usd) })}
      </span>
      {budget.ask && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-fill-hover px-2.5 py-2 text-label" data-testid="thread-budget-ask">
          <Clock className="size-3.5 shrink-0 text-info" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('threads.budget.ask', { more: usd(budget.base), budget: usd(budget.usd) })}</span>
          {mayAnswer ? (
            <>
              {isForOwners ? (
                <span className="text-secondary" data-testid="thread-budget-owners">{t('threads.budget.ownersOnly')}</span>
              ) : (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer(true)} data-testid="thread-budget-approve">{t('threads.budget.approve')}</Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer(false)} data-testid="thread-budget-deny">{t('threads.budget.deny')}</Button>
            </>
          ) : <WaitsForOthers className="basis-full" />}
        </div>
      )}
    </div>
  )
}

/** A message one thread wrote to another (or to the coordinator), folded under the sender's card. */
export function ThreadMessageLine({ entry, threads }: { entry: Extract<ProjectChatEntry, { kind: 'thread_message' }>; threads: ReadonlyMap<string, ThreadRecord> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const name = (id: string) => (id === 'coordinator' ? t('threads.chat.coordinator') : `“${threads.get(id)?.title ?? id}”`)
  const line = t(`threads.message.${entry.delivery}`, { from: name(entry.from), to: name(entry.to) })
  return (
    <li className="ml-4 px-1 py-0.5 text-label-sm text-secondary" data-chat-kind="thread-message" data-from={entry.from} data-to={entry.to} data-delivery={entry.delivery}>
      {/* As wide as the chat's column at most: its line is shortened (the whole line on hover), never
          wider than the column, which would make the whole project chat scroll sideways */}
      <button type="button" className="flex min-w-0 max-w-full items-center gap-1.5 text-left hover:underline" onClick={() => setOpen(v => !v)} aria-expanded={open} title={line}>
        <MessageSquareText className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{line}</span>
      </button>
      {open && <div className="mt-1 whitespace-pre-wrap break-words pl-5 text-label text-foreground">{entry.text}</div>}
    </li>
  )
}
