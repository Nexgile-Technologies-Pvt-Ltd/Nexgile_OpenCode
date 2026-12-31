/**
 * HookConfirmCard — an Agent Stop hook asking before it runs (E7-5, KR-90).
 *
 * Shown after the turn: the hook's question with one button per option, and
 * Skip. The user's choice runs the hook (the session command
 * `respondHookConfirm`); the card then shows what happened. The state comes
 * from the message (`hookConfirm`), so it survives a reload and every window
 * shows the same card.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CheckCircle2, CircleAlert, CircleSlash, Webhook } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Message } from '../../../../shared/types'
import { useRightsAllow } from '@/host'
import { WaitsForOthers } from '@/components/WaitsForOthers'

export interface HookConfirmCardProps {
  message: Message
  sessionId?: string
}

export function HookConfirmCard({ message, sessionId }: HookConfirmCardProps) {
  const { t } = useTranslation()
  const [sending, setSending] = useState<string | null>(null)
  const mayAnswer = useRightsAllow('sessions:command', [sessionId, { type: 'respondHookConfirm' }])
  const card = message.hookConfirm
  if (!card) return null

  const pending = card.status === 'pending'
  const answer = async (value: string | null) => {
    if (!sessionId || sending !== null) return
    setSending(value ?? '')
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'respondHookConfirm', messageId: message.id, value })
    } catch (error) {
      toast.error(t('hooks.confirmCard.failed'), {
        description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error),
      })
    } finally {
      setSending(null)
    }
  }

  return (
    <div
      role="group"
      aria-label={t('hooks.confirmCard.label', { name: card.hookName })}
      data-status={card.status}
      className="my-1 rounded-lg bg-raised p-3 shadow-elev-1"
    >
      <div className="flex items-center gap-1.5 text-label-sm text-tertiary">
        <Webhook aria-hidden className="size-3.5" />
        <span className="min-w-0 truncate">{t('hooks.confirmCard.title', { name: card.hookName })}</span>
      </div>
      <p className="mt-1 text-copy text-foreground whitespace-pre-wrap break-words">{card.message}</p>

      {pending && !mayAnswer ? <WaitsForOthers className="mt-2.5" /> : pending ? (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {card.options.map((option, index) => (
            <Button
              key={option.value}
              size="sm"
              variant={index === 0 ? 'primary' : 'secondary'}
              disabled={!sessionId || sending !== null}
              onClick={() => void answer(option.value)}
            >
              {sending === option.value && <Spinner className="text-caption" />}
              {option.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" disabled={!sessionId || sending !== null} onClick={() => void answer(null)}>
            {t('hooks.confirmCard.skip')}
          </Button>
        </div>
      ) : (
        <div
          role="status"
          className={cn(
            'mt-2 flex min-w-0 items-start gap-1.5 text-label',
            card.status === 'failed' ? 'text-destructive' : 'text-secondary',
          )}
        >
          <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
            {card.status === 'running' && <Spinner className="text-caption text-accent" />}
            {card.status === 'done' && <CheckCircle2 aria-hidden className="size-3.5 text-success" />}
            {card.status === 'failed' && <CircleAlert aria-hidden className="size-3.5" />}
            {card.status === 'skipped' && <CircleSlash aria-hidden className="size-3.5" />}
          </span>
          <span className="min-w-0 break-words">
            {card.status === 'skipped'
              ? t('hooks.confirmCard.skipped')
              : card.status === 'running'
                ? t('hooks.confirmCard.running', { choice: card.choice?.label ?? '' })
                : t(card.status === 'done' ? 'hooks.confirmCard.done' : 'hooks.confirmCard.failedRun', { choice: card.choice?.label ?? '' })}
            {card.result && card.status !== 'skipped' && card.status !== 'running' && (
              <span className={cn('ml-1', card.status === 'failed' ? '' : 'text-tertiary')}>{card.result}</span>
            )}
          </span>
        </div>
      )}
    </div>
  )
}
