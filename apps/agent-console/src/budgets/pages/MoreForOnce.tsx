/** What somebody has given on top and is there now, of all limits together. */
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { amountIn, type Budget, nameOf, partsOf, subjectName, whenGivenEnds } from '../words.ts'

const MOST = 5

export function MoreForOnce({ area, budgets, timeZone, mayGive }: { area: string; budgets: readonly Budget[]; timeZone: string; mayGive: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const given = budgets
    // what everybody got stands at the part of each of them
    .flatMap((budget) => [...new Map(partsOf(budget).flatMap((part) => part.given.map((one) => [one.id, { budget, one, whose: part.subject === null || one.forAll ? nameOf(texts, budget, area) : subjectName(texts, part) }] as const))).values()])
    .toSorted((a, b) => b.one.at.localeCompare(a.one.at))
  return (
    <section aria-labelledby={id} data-tour-at="more-for-once" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('budgets.more')}
      </h2>
      {given.length === 0 ? (
        <p className="text-label text-secondary">{t(mayGive ? 'budgets.more.none.you' : 'budgets.more.none')}</p>
      ) : (
        <ul className="space-y-1 text-label">
          {given.slice(0, MOST).map(({ budget, one, whose }) => (
            <li key={one.id} className="wrap-anywhere">
              {t('budgets.more.one', { amount: amountIn(texts, budget.what, one.amount), name: whose, until: whenGivenEnds(texts, budget, one, timeZone), reason: visible(one.reason), who: one.by.name === null ? t('shell.somebody') : visible(one.by.name) })}
            </li>
          ))}
        </ul>
      )}
      {given.length > MOST && <p className="mt-1 text-label text-secondary">{t('budgets.more.others', { count: given.length - MOST })}</p>}
    </section>
  )
}
