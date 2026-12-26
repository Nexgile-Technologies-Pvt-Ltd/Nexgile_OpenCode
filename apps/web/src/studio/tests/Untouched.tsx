/** The rules, rows, steps, actions and agents that no test touches (EVL-4), so that a person knows where a test is missing. */
import { useTranslation } from 'react-i18next'
import type { StudioUntouched } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SUMMARY } from './parts'

export function Untouched({ untouched, mayDecide, hasLocked }: { untouched: StudioUntouched; mayDecide: boolean; hasLocked: boolean }) {
  const { t } = useTranslation()
  const { rules, actions, agents, workflows, all } = untouched
  const [rows, steps] = [rules.reduce((sum, one) => sum + one.rows.length, 0), workflows.reduce((sum, one) => sum + one.steps.length, 0)]
  const some = all.rules + all.actions + all.agents + all.workflows
  const nothing = rules.length + actions.length + agents.length + workflows.length === 0
  const groups = [
    { name: 'rules', items: rules.map(({ id, title, isTouched, rows: missing }) => ({ id, title, isTouched, parts: missing.map((row) => row.title) })), count: t('studio.tests.untouched.rules', { count: rows, number: formatNumber(rows), all: formatNumber(all.rows) }) },
    { name: 'workflows', items: workflows.map(({ id, title, isTouched, steps: missing }) => ({ id, title, isTouched, parts: missing.map((step) => step.title) })), count: t('studio.tests.untouched.workflows', { count: steps, number: formatNumber(steps), all: formatNumber(all.steps) }) },
    { name: 'actions', items: actions.map((one) => ({ ...one, isTouched: true, parts: [] })), count: t('studio.tests.untouched.actions', { count: actions.length, number: formatNumber(actions.length), all: formatNumber(all.actions) }) },
    { name: 'agents', items: agents.map((one) => ({ ...one, isTouched: true, parts: [] })), count: t('studio.tests.untouched.agents', { count: agents.length, number: formatNumber(agents.length), all: formatNumber(all.agents) }) },
  ]
  return (
    <>
      {some === 0 && <p>{t('studio.tests.untouched.empty')}</p>}
      {some > 0 && nothing && <p data-all-touched="">{t('studio.tests.untouched.none')}</p>}
      {groups.filter(({ items }) => items.length > 0).map(({ name, items, count }) => (
        <details key={name} open={items.length <= 5 || undefined} data-untouched={name}>
          <summary className={SUMMARY}>{count}</summary>
          <ul className="mt-2 flex flex-col gap-2 px-3 text-label-sm">
            {items.map(({ id, title, isTouched, parts }) => (
              <li key={id} dir="auto" className="min-w-0 wrap-anywhere" data-untouched-one={id}>
                <span className="font-medium">{title}</span>{!isTouched && ` ${t('studio.tests.untouched.atAll')}`}
                {isTouched && parts.length > 0 && <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-secondary marker:text-accent">{parts.map((part, index) => <li key={index}>{part}</li>)}</ul>}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {hasLocked && !mayDecide && <p className="text-label-sm text-secondary" data-without-locked="">{t('studio.tests.untouched.withoutLocked')}</p>}
    </>
  )
}
