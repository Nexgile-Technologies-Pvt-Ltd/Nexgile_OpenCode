/**
 * The composer's goal chip (MSH-09), Claude Code's "◎ /goal active" indicator: while the session has
 * a goal in force it shows how long the goal has run (or that it is paused); a click opens the
 * `/goal` status card. Also the figures that card shows (time, turns checked, tokens spent).
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useSetAtom } from 'jotai'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Target } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import type { SessionGoalReport } from '@nexgile/shared/protocol'
import { isLiveGoal } from '@nexgile/shared/slash-commands/goal'
import { hostNow } from '@nexgile/ui/host-clock'
import { dispatchEditorCommandAtom } from '@/atoms/editor-commands'
import { formatElapsed } from '@/components/app-shell/BackgroundTaskChip'
import { storedSessionId } from '@/lib/pending-session'
import { cn } from '@/lib/utils'

/** Window event: the session's goal may have changed (a /goal line arrived, or the card cleared it). */
export const GOAL_CHANGED_EVENT = 'nexgile:goal-changed'

export function notifyGoalChanged(sessionId: string): void {
  window.dispatchEvent(new CustomEvent(GOAL_CHANGED_EVENT, { detail: { sessionId } }))
}

/** The session's goal as `/goal` reports it; read again when a turn starts or ends and when it may have changed. */
export function useSessionGoal(chatId: string | undefined, isProcessing: boolean): SessionGoalReport | null {
  const sessionId = storedSessionId(chatId)
  const [goal, setGoal] = React.useState<SessionGoalReport | null>(null)
  const [nonce, setNonce] = React.useState(0)
  React.useEffect(() => {
    if (!sessionId) return
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) setNonce(n => n + 1)
    }
    window.addEventListener(GOAL_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(GOAL_CHANGED_EVENT, onChanged)
  }, [sessionId])
  React.useEffect(() => {
    if (!sessionId) {
      setGoal(null)
      return
    }
    let cancelled = false
    Promise.resolve(window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'goalGet' } })).then(
      value => { if (!cancelled) setGoal((value as SessionGoalReport | null) ?? null) },
      () => { if (!cancelled) setGoal(null) },
    )
    return () => { cancelled = true }
  }, [sessionId, isProcessing, nonce])
  return goal
}

/** "Running for 3m · 2 turns checked · 1,240 tokens spent" (or "Took …" once the goal is over). */
export function goalFigures(goal: SessionGoalReport, t: TFunction): string {
  const elapsed = formatElapsed(Math.floor(goal.elapsedMs / 1000))
  return [
    isLiveGoal(goal) ? t('editorCommands.goal.runningFor', { elapsed }) : t('editorCommands.goal.took', { elapsed }),
    t('editorCommands.goal.turnsChecked', { count: goal.evaluations ?? 0 }),
    ...(goal.tokensSpent !== undefined ? [t('editorCommands.goal.tokensSpent', { tokens: goal.tokensSpent.toLocaleString(shownLocale()) })] : []),
  ].join(' · ')
}

export function GoalChip({ sessionId, isProcessing }: { sessionId?: string; isProcessing: boolean }) {
  const { t } = useTranslation()
  const goal = useSessionGoal(sessionId, isProcessing)
  const dispatchEditorCommand = useSetAtom(dispatchEditorCommandAtom)
  const live = isLiveGoal(goal)
  const [now, setNow] = React.useState(hostNow)
  React.useEffect(() => {
    if (!live) return
    setNow(hostNow())
    const timer = setInterval(() => setNow(hostNow()), 15_000)
    return () => clearInterval(timer)
  }, [live, goal?.setAt])
  if (!sessionId || !live) return null

  const paused = goal.status === 'paused'
  const elapsed = formatElapsed(Math.max(0, Math.floor((now - goal.setAt) / 1000)))
  const label = paused ? t('editorCommands.goal.chipPaused') : t('editorCommands.goal.chipActive', { elapsed })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-goal-chip={goal.status}
          onClick={() => dispatchEditorCommand({ sessionId, command: { id: 'goal', action: 'status' } })}
          aria-label={`${label}: ${goal.condition}`}
          className={cn(
            'input-toolbar-btn motion-press state-overlay inline-flex h-control min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5',
            'text-label-sm font-medium tabular-nums select-none',
            paused ? 'bg-fill-hover text-secondary' : 'bg-info-tint text-info',
          )}
        >
          <Target aria-hidden className="size-3.5 shrink-0" />
          <span className="@max-[26rem]/panel:hidden">{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[320px]">
        <div className="space-y-0.5">
          <div className="font-medium">{t(`editorCommands.goal.status.${goal.status}`)}</div>
          <div className="line-clamp-4">{goal.condition}</div>
          <div className="text-tertiary">{t('editorCommands.goal.chipHint')}</div>
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
