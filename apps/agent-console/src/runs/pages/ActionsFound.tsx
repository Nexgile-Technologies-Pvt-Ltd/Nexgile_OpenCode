/**
 * Above the runs, when somebody looks for a number: what was done in other systems under it, whenever that was. Whoever stands over there before an order or a
 * booking reads here which action made it, for whom, and who said yes. Nothing when no action has this number.
 */
import { maySee } from '../../pages/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { nameOfRun } from '../name.ts'
import { useTimes } from './useTimes.ts'

export function ActionsFound({ area, number }: { area: AreaOfMe; number: string }) {
  const { t } = useTexts()
  const known = useAnswer('actions.find', { params: { area: area.id }, query: { number } })
  const actions = known.data?.actions ?? []
  const ends = actions.flatMap(({ at, approvedBy }) => [at, ...approvedBy.map((yes) => yes.at)]).sort()
  const times = useTimes(ends[0], ends.at(-1))
  if (actions.length === 0) return null
  const who = ({ id, name }: { id: string; name: string | null }): string => visible(name ?? id)
  const mayOpen = maySee({ needs: 'actions.get' }, area.roles)
  return (
    <section aria-labelledby="actions-found" className="mb-6 max-w-4xl">
      <h2 id="actions-found" className="mb-2 text-title break-words">
        {t('runs.actions.title', { number: visible(number) })}
      </h2>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {actions.map((one) => (
          <li key={one.id} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
            <div className="min-w-0">
              <p className="break-words">
                <span id={`action-${one.id}`} className="font-medium">{visible(one.title ?? one.action)}</span>
                {` · ${one.contradiction ? t(`runs.actions.against.${one.contradiction}`) : t(`runs.actions.state.${one.state}`)}`}
                {one.isUndone && ` · ${t('runs.actions.undone')}`}
              </p>
              <p className="text-label break-words text-secondary">
                {[
                  one.agent && t('runs.actions.agent', { agent: visible(one.agent.title ?? one.agent.id) }),
                  one.forPerson ? t('runs.actions.for', { who: who(one.forPerson) }) : one.run.startedBy.kind === 'person' && t('runs.actions.started', { who: who(one.run.startedBy) }),
                  ...(one.approvedBy.length === 0 ? [t('runs.actions.nobody')] : one.approvedBy.map((yes) => t('runs.actions.approved', { who: who(yes), at: times.moment(yes.at) }))),
                ].filter(Boolean).join(' · ')}
              </p>
              <p className="flex flex-wrap gap-x-4 text-label">
                <Link to={areaPath(area.id, 'runs', one.run.id)} className="min-w-0 break-words underline underline-offset-2">
                  {t('runs.actions.run', { run: visible(nameOfRun(one.run)) })}
                </Link>
                {one.run.isTest && <span className="text-secondary">{t('runs.test')}</span>}
                {mayOpen && (
                  <Link to={areaPath(area.id, 'runs', one.run.id, 'actions', one.id)} aria-describedby={`action-${one.id}`} className="underline underline-offset-2">
                    {t('runs.actions.open')}
                  </Link>
                )}
              </p>
            </div>
            <p className="text-label text-secondary">
              <time dateTime={one.at}>{times.moment(one.at)}</time>
            </p>
          </li>
        ))}
      </ul>
      {known.data?.hasMore && <p className="mt-2 text-label text-secondary">{t('runs.actions.more')}</p>}
    </section>
  )
}
