/**
 * Above a product document (SCP-14): "23 requirements served GOAL-3, which is gone", for each goal of this document that
 * changed or went, while somebody still has to decide about its requirements. With the way to the page where they do.
 */
import { useTranslation } from 'react-i18next'
import { goalId } from '@nexgile/spec-model/goals'
import { ShellLink } from '../components/parts'
import { goalsPath } from '../paths'
import type { DocumentGoal } from './document-goals'

export function GoalsChangedNotice({ goals, orgSlug, projectKey }: { goals: readonly DocumentGoal[]; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const waiting = goals.filter((g) => g.isHere && g.open > 0)
  if (waiting.length === 0) return null
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-goals-changed={waiting.map((g) => g.number).join(' ')}>
      <ul className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        {waiting.map((g) => <li key={g.id}>{t(g.isGone ? 'specs.goals.notice.gone' : 'specs.goals.notice.changed', { count: g.open, goal: goalId(g.number) })}</li>)}
      </ul>
      <ShellLink href={goalsPath(orgSlug, projectKey, 'open')} className="w-fit rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-goals-decide="">{t('specs.goals.notice.decide')}</ShellLink>
    </div>
  )
}
