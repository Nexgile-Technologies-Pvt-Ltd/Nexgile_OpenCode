/**
 * Above a product document (SCP-14): "23 requirements served GOAL-3, which is gone", for each goal of this document that
 * changed or went, while somebody still has to decide about its requirements. With the way to the page where they do. On the new
 * screens it is a card for whoever may decide, and for the others a line in the panel.
 */
import { useTranslation } from 'react-i18next'
import { goalId } from '@nexgile/spec-model/goals'
import { ShellLink } from '../components/parts'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { goalsPath } from '../paths'
import type { DocumentGoal } from './document-goals'

export function GoalsChangedNotice({ goals, orgSlug, projectKey, mayDecide }: { goals: readonly DocumentGoal[]; orgSlug: string; projectKey: string; mayDecide: boolean }) {
  const { t } = useTranslation()
  const waiting = goals.filter((g) => g.isHere && g.open > 0)
  const sentences = waiting.map((g) => ({ id: g.id, words: t(g.isGone ? 'specs.goals.notice.gone' : 'specs.goals.notice.changed', { count: g.open, goal: goalId(g.number) }) }))
  const decide = { label: t('specs.goals.notice.decide'), href: goalsPath(orgSlug, projectKey, 'open') }
  const isCard = useDocumentAlerts('goals', [
    mayDecide && waiting.length > 0 && { id: 'goals', weight: 45, kind: 'warning', title: t('specs.goals.notice.title'), text: sentences.map((s) => s.words).join(' '), main: { ...decide, data: { 'data-goals-decide': '' } } },
  ]) && mayDecide
  if (waiting.length === 0 || isCard) return null
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-goals-changed={waiting.map((g) => g.number).join(' ')}>
      <ul className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        {sentences.map((s) => <li key={s.id}>{s.words}</li>)}
      </ul>
      <ShellLink href={decide.href} className="w-fit rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-goals-decide="">{decide.label}</ShellLink>
    </div>
  )
}
