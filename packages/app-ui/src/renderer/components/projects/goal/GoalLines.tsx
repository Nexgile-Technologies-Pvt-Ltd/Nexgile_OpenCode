/** What the chat of a workstream says of its goal (AUT-7): a line for each change, and above the report of a round what the app itself measured. */
import { useTranslation } from 'react-i18next'
import { Ban, CircleCheck, CircleSlash, Pause, Play, Target, Wallet, type LucideIcon } from 'lucide-react'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { cn } from '@/lib/utils'

type EventEntry = Extract<ProjectChatEntry, { kind: 'event' }>
type News = NonNullable<EventEntry['goal']>
type AboutGoal = NonNullable<Extract<ProjectChatEntry, { kind: 'coordinator_message' }>['aboutGoal']>

const ICONS: Partial<Record<News['what'], LucideIcon>> = { paused: Pause, resumed: Play, ended: CircleSlash, no_change: CircleSlash, until: CircleSlash, reached: CircleCheck, money: Wallet, not_measured: Ban }

export function useGoalNews(): (news: News) => string {
  const { t } = useTranslation()
  return ({ what, by, why = '', title = '', value, target = '' }) => {
    const words = { by: by || t('projectGoal.form.somebody'), why, title, value: value ?? t('projectGoal.news.noValue'), target }
    if (what === 'paused') return t(by || !why ? 'projectGoal.news.paused' : 'projectGoal.news.pausedItself', words)
    return t({
      set: 'projectGoal.news.set', changed: 'projectGoal.news.changed', resumed: 'projectGoal.news.resumed', ended: 'projectGoal.news.ended', reached: 'projectGoal.news.reached',
      no_change: 'projectGoal.news.noChange', until: 'projectGoal.news.until', money: 'projectGoal.news.money', waiting: 'projectGoal.news.waiting', not_measured: 'projectGoal.news.notMeasured',
      counted: 'projectGoal.news.counted',
    }[what], words)
  }
}

export function GoalNewsLine({ entry, onOpenGoal }: { entry: EventEntry & { goal: News }; onOpenGoal?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const words = useGoalNews()
  const Icon = ICONS[entry.goal.what] ?? Target
  return (
    <li className="flex items-start gap-2 px-1 py-0.5 text-label-sm text-secondary" data-chat-kind="goal" data-goal-news={entry.goal.what} data-entry-id={entry.id}>
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', entry.goal.what === 'reached' && 'text-success', entry.goal.what === 'not_measured' && 'text-destructive')} aria-hidden="true" />
      <span className="min-w-0 wrap-anywhere">
        {words(entry.goal)}
        {onOpenGoal && <> <button type="button" className="rounded-xs text-accent hover:underline" onClick={onOpenGoal}>{t('projectGoal.open')}</button></>}
      </span>
    </li>
  )
}

/** Above the coordinator's report: the round and the number that was measured, which is the app's and not the coordinator's. */
export function GoalReportHead({ about: { round, measured, target } }: { about: AboutGoal }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-label-sm text-secondary" data-testid="goal-report-head">
      <Target className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{t(measured ? 'projectGoal.report.head' : 'projectGoal.report.headNoValue', { number: round, value: measured, target })}</span>
    </div>
  )
}

/** Below it: how many of its sentences claimed more than was measured, and which. */
export function GoalReportLeftOut({ leftOut }: { leftOut: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <details className="text-label-sm text-tertiary" data-testid="goal-left-out">
      <summary className="w-fit cursor-pointer rounded-xs">{t('projectGoal.report.leftOut', { count: leftOut.length })}</summary>
      <ul className="mt-1 ml-4 list-disc">{leftOut.map((sentence, index) => <li key={index} className="line-through wrap-anywhere">{sentence}</li>)}</ul>
    </details>
  )
}
