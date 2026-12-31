/** The five numbers above the list of the changes, each with the change against as long a time before (SEE-6). */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import type { Asked, Overview } from './asked.ts'
import { changeIn, daysIn, differenceIn, doneOf, numberIn, pointsIn, shareIn } from './words.ts'

type Sums = Overview['sums']
export const FILTER_PILL =
  'inline-flex min-h-7 items-center rounded-2xl border border-control bg-paper px-2.5 py-0.5 text-label hover:bg-fill-hover pointer-coarse:min-h-11 aria-pressed:border-accent aria-pressed:bg-accent-tint aria-pressed:font-semibold'

interface Tile {
  id: 'all' | 'done' | 'notDone' | 'people' | 'settings'
  label: string
  value: string
  /** Against the time before. Null: there is none. */
  change: string | null
  before: string | null
  isWorse?: boolean
  children?: ReactNode
}

/** The same numbers for the page and for the paper. */
export function useTiles({ sums, before }: Pick<Overview, 'sums' | 'before'>): Tile[] {
  const texts = useTexts()
  const { t } = texts
  const was = before?.sums ?? null
  const notDone = ({ refused, outdated }: Sums): number => refused + outdated
  const count = (id: 'all' | 'people' | 'settings', change: (now: number, before: number) => string): Tile => (
    { id, label: t(`changes.over.${id}`, { count: sums[id] }), value: numberIn(texts, sums[id]), change: was && change(sums[id], was[id]), before: was && numberIn(texts, was[id]) }
  )
  const difference = (now: number, then: number): string => differenceIn(texts, now, then)
  return [
    count('all', (now, then) => changeIn(texts, now, then)),
    { id: 'done', label: t('changes.over.done'), value: shareIn(texts, doneOf(sums), sums.all), change: was && pointsIn(texts, sums, was), before: was && shareIn(texts, doneOf(was), was.all) },
    {
      id: 'notDone', label: t('changes.over.notDone'), value: numberIn(texts, notDone(sums)), change: was && difference(notDone(sums), notDone(was)), before: was && numberIn(texts, notDone(was)),
      isWorse: was !== null && notDone(sums) > notDone(was),
    },
    count('people', difference),
    count('settings', difference),
  ]
}

export function Numbers({ overview, asked, onFilter }: { overview: Overview; asked: Asked; onFilter(next: Partial<Asked>): void }) {
  const texts = useTexts()
  const { t } = texts
  const { sums, before } = overview
  return (
    <section aria-label={t('changes.over.numbers')} className="min-w-0">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {useTiles(overview).map(({ id, label, value, change, before: was, isWorse }) => (
          <div key={id} data-number={id} className={`${CARD} flex flex-col gap-0.5`}>
            <dt className="order-last text-label text-secondary">{label}</dt>
            <dd className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-2xl font-semibold tabular-nums">{value}</span>
              {change !== null && was !== null && before && (
                <span title={t('changes.over.beside', { span: daysIn(texts, before.from, before.to), before: was })} className={`text-label tabular-nums ${isWorse ? 'font-semibold text-destructive' : 'text-secondary'}`}>
                  {change}
                  <span className="sr-only"> {t('changes.over.beside', { span: daysIn(texts, before.from, before.to), before: was })}</span>
                </span>
              )}
            </dd>
            {id === 'notDone' && sums.refused + sums.outdated > 0 && (
              <dd className="order-last mt-1 flex flex-wrap gap-1.5">
                {(['refused', 'outdated'] as const).filter((one) => sums[one] > 0).map((one) => (
                  <button key={one} type="button" aria-pressed={asked.result === one} data-part={`result ${one}`} onClick={() => onFilter({ result: asked.result === one ? '' : one })} className={FILTER_PILL}>
                    {t(`changes.over.only.${one}`, { count: sums[one], number: numberIn(texts, sums[one]) })}
                  </button>
                ))}
              </dd>
            )}
          </div>
        ))}
      </dl>
      <p className="mt-2 text-label text-secondary">
        {before ? t('changes.over.besideTime', { span: daysIn(texts, before.from, before.to) }) : t('changes.over.noBefore')} {sums.all > 0 && t('changes.over.press')}
      </p>
    </section>
  )
}
