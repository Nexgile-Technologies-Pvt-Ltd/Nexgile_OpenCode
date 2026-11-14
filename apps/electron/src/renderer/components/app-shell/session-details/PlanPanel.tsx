/**
 * The agent's plan (its to-do list) beside the chat, as Claude Code shows it: a column of its own
 * with a "Plan" header and ×, TASKS, and each item with a dashed circle (to do), a spinner (under
 * way, in its present tense) or a tick (done, struck through). On a narrow chat page the list sits
 * in the session details panel instead (`PlanList`).
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom, useAtomValue } from 'jotai'
import { Check, Circle, X } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { sessionAtomFamily } from '@/atoms/sessions'
import { closedPlansAtom } from '@/atoms/session-details'
import { latestPlan, planSignature, type PlanItem } from './session-details-data'

/** Width of the chat page from which the plan gets its own column (else it sits in the panel) */
export const PLAN_COLUMN_MIN_PAGE_WIDTH = 1060

export function PlanList({ items }: { items: PlanItem[] }) {
  return (
    <ul className="flex flex-col">
      {items.map((item, index) => (
        <li key={index} className="flex min-w-0 items-start gap-2 px-4 py-1 text-label" data-plan-item={item.status}>
          <span className="flex h-5 w-4 shrink-0 items-center justify-center">
            {item.status === 'completed'
              ? <Check aria-hidden className="size-3.5 text-secondary" />
              : item.status === 'in_progress'
                ? <Spinner className="text-label-sm text-accent" />
                : <Circle aria-hidden className="size-3.5 text-tertiary [stroke-dasharray:3_2]" />}
          </span>
          <span className={cn('min-w-0 break-words', item.status === 'completed' ? 'text-tertiary line-through' : 'text-foreground')}>
            {item.status === 'in_progress' && item.activeForm ? item.activeForm : item.content}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function PlanPanel({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const [closedPlans, setClosedPlans] = useAtom(closedPlansAtom)
  const messages = session?.messages
  const plan = React.useMemo(() => latestPlan(messages ?? []), [messages])
  const signature = planSignature(plan)
  if (plan.length === 0 || closedPlans[sessionId] === signature) return null

  return (
    <aside
      aria-label={t('sessionDetails.plan')}
      data-plan-panel="true"
      className="hidden h-full w-[300px] shrink-0 select-none flex-col overflow-y-auto border-l border-subtle bg-background pb-4 @min-[1060px]/chatpage:flex"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 pl-4 pr-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{t('sessionDetails.plan')}</span>
        <button
          type="button"
          onClick={() => setClosedPlans(prev => ({ ...prev, [sessionId]: signature }))}
          aria-label={t('sessionDetails.closePlan')}
          title={t('sessionDetails.closePlan')}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="px-4 pb-1 pt-3 text-label-sm uppercase tracking-wide text-tertiary">{t('sessionDetails.tasks')}</div>
      <PlanList items={plan} />
    </aside>
  )
}
