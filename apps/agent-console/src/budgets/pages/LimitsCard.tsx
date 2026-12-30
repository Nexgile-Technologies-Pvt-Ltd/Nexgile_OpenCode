/** On the page Cost: the limits that are at their end or nearest to it, and the way to all of them. */
import { useId } from 'react'
import { type AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useTexts } from '../../state/console.tsx'
import type { Answer } from '../../api/client.ts'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { barOf, type Budget, highestOf, isClosed, limitIn, nameOf, stateOf, stoppedParts } from '../words.ts'
import { Bar } from './Bar.tsx'
import { pathToLimit } from '../asked.ts'

const MOST = 5

/** Those that hold something back come first, and then those that are fullest. What was closed on purpose is not among them. */
export function nearest(budgets: readonly Budget[]): Budget[] {
  const fullness = (budget: Budget): number => {
    const part = highestOf(budget)
    return part === null ? 0 : barOf(part).used
  }
  return budgets.filter((one) => !isClosed(one)).toSorted((a, b) => Number(stoppedParts(b).length > 0) - Number(stoppedParts(a).length > 0) || fullness(b) - fullness(a))
}

export function LimitsCard({ area, known }: { area: AreaOfMe; known: Shown<Answer<'budgets.list'>> }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const { data } = known
  const shown = nearest(data?.budgets ?? []).slice(0, MOST)
  return (
    <section aria-labelledby={id} data-tour-at="limits-card" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('budgets.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {shown.length === 0 && <p className="text-label text-secondary">{t(data.budgets.length === 0 ? 'budgets.none' : 'budgets.allClosed')}</p>}
            <ul className="space-y-3">
              {shown.map((budget) => (
                <li key={budget.id} className="text-label">
                  <Link to={pathToLimit(area.id, budget.id)} className="font-medium underline-offset-2 wrap-anywhere hover:underline">
                    {nameOf(texts, budget, area.name)}
                  </Link>
                  <span className="block text-secondary">{limitIn(texts, budget, highestOf(budget)?.limit ?? budget.limit)}</span>
                  <Bar part={highestOf(budget)} />
                  <span className={`mt-1 block wrap-anywhere ${stoppedParts(budget).length > 0 ? 'font-medium text-destructive' : 'text-secondary'}`}>{stateOf(texts, budget, data.timeZone)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-label">
              <Link to={areaPath(area.id, 'limits')} className="underline underline-offset-2">
                {data.budgets.length > shown.length ? t('budgets.toAll', { count: data.budgets.length }) : t('problems.to.cost')}
              </Link>
            </p>
          </>
        )}
      </KnownPart>
    </section>
  )
}
