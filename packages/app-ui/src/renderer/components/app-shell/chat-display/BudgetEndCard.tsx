/**
 * BudgetEndCard: a budget in money is used up, and the chat waits (CTL-1, docs/cloud/budgets.md, "In a workspace").
 *
 * It says whose budget it is, that nothing is lost and when the work goes on; how much it was reads only the person whose budget it is. While the chat waits
 * it offers to ask for more (CTL-2) to the person whose budget it is, and to everybody where it is the organisation's; to go on now with a model that costs
 * nothing, where the workspace has one; and not to go on by itself. The state is the chat's (`budgetWait`), so every window shows the same.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Wallet } from 'lucide-react'
import { budgetEndWords } from '@nexgile/shared/budgets'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { Spinner } from '@nexgile/ui'
import { hostNow } from '@nexgile/ui/host-clock'
import { Button } from '@/components/ui/button'
import { ownUseOfHost, useMemberId, useRoleAllows } from '@/host'
import type { Message, Session } from '../../../../shared/types'

export interface BudgetEndCardProps {
  message: Message
  sessionId?: string
  /** What the chat waits for; nothing when it went on. */
  wait?: Session['budgetWait']
  /** Whether this is the chat's last word about a budget: an older one is only history. */
  isLast: boolean
}

type Action = 'free' | 'leave'

export function BudgetEndCard({ message, sessionId, wait, isLast }: BudgetEndCardProps) {
  const { t, i18n } = useTranslation()
  const memberId = useMemberId()
  const mayAct = useRoleAllows(RPC_CHANNELS.sessions.COMMAND, [sessionId, { type: 'goOnAfterBudget' }])
  const [busy, setBusy] = React.useState<Action | null>(null)
  const end = message.budgetEnd
  if (!end) return null

  const waits = isLast && !!wait
  const isLeft = waits && !!wait.isLeft
  const isOwn = memberId !== undefined && end.person === memberId
  const { title, text } = budgetEndWords(end, {
    say: (key, values) => t(key, values),
    language: i18n.language,
    isOwn,
    goesOn: waits && !isLeft,
    now: new Date(hostNow()),
  })
  const free = waits && mayAct ? end.freeModel : undefined
  const Ask = waits && (isOwn || end.scope === 'organization') ? ownUseOfHost()?.Ask : undefined
  const canLeave = waits && mayAct && !isLeft && !wait.isOfThread

  const send = async (action: Action) => {
    if (!sessionId || busy !== null) return
    setBusy(action)
    try {
      await window.electronAPI.sessionCommand(sessionId, action === 'free' && free ? { type: 'goOnAfterBudget', when: 'now', connection: free.connection, model: free.model } : { type: 'goOnAfterBudget', when: 'never' })
    } catch (error) {
      toast.error(t('chat.budgetEnd.failed'), { description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error) })
    } finally {
      setBusy(null)
    }
  }

  // it goes on by itself within half a minute; with the page open, at once. When this fails, that still holds
  const goOn = () => void (sessionId && window.electronAPI.sessionCommand(sessionId, { type: 'goOnAfterBudget', when: 'now' }).catch(() => undefined))

  return (
    <div role="group" aria-label={title} data-testid="budget-end" data-scope={end.scope} data-waits={waits ? (isLeft ? 'left' : 'yes') : 'no'} className="my-1 rounded-lg bg-raised p-3 shadow-elev-1">
      <div className="flex items-start gap-1.5">
        <Wallet aria-hidden className="mt-0.5 size-3.5 shrink-0 text-tertiary" />
        <p className="min-w-0 text-copy font-medium text-foreground break-words">{title}</p>
      </div>
      <p className="ml-5 mt-0.5 text-label text-secondary break-words" role="status">
        {text}
        {isLeft && ` ${t('chat.budgetEnd.left')}`}
      </p>
      {(Ask || free || canLeave) && (
        <div className="ml-5 mt-2.5 flex flex-wrap items-center gap-2 empty:hidden">
          {Ask && <Ask end={end} onGiven={mayAct && !isLeft ? goOn : undefined} />}
          {free && (
            <Button size="sm" variant="secondary" disabled={!sessionId || busy !== null} onClick={() => void send('free')} aria-describedby={`budget-free-${message.id}`} data-testid="budget-end-free">
              {busy === 'free' && <Spinner className="text-caption" />}
              {t('chat.budgetEnd.freeModel')}
            </Button>
          )}
          {canLeave && (
            <Button size="sm" variant="ghost" disabled={!sessionId || busy !== null} onClick={() => void send('leave')} data-testid="budget-end-leave">
              {busy === 'leave' && <Spinner className="text-caption" />}
              {t('chat.budgetEnd.leave')}
            </Button>
          )}
        </div>
      )}
      {free && (
        <p id={`budget-free-${message.id}`} className="ml-5 mt-1.5 text-label-sm text-tertiary break-words">
          {t('chat.budgetEnd.freeModelIs', { name: free.name })}
        </p>
      )}
    </div>
  )
}
