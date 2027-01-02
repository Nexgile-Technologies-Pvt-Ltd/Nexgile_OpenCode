/**
 * The three charts above the list of the changes (SEE-6): by day, by what became of them, by setting. Each part is a button that shows its changes alone, here
 * and in the list, and shows all again when it is pressed once more. A part says its number in words, so nothing is said by length or colour alone.
 */
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import { useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { settingName } from '../words.ts'
import type { Asked, Overview } from './asked.ts'
import { daysIn, labelsOf, numberIn, RESULT_NAMES, shareIn } from './words.ts'

interface ChartsProps {
  overview: Overview
  asked: Asked
  onFilter(next: Partial<Asked>): void
}

function Card({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} data-chart={name} className={`${CARD} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** One stop for the Tab key; the arrows go from bar to bar. */
function Steps({ overview, asked, onFilter }: ChartsProps) {
  const texts = useTexts()
  const { t } = texts
  const { times, step } = overview
  const bars = useRef<Array<HTMLButtonElement | null>>([])
  const [at, setAt] = useState(times.length - 1)
  const active = Math.min(at, times.length - 1)
  const most = Math.max(1, ...times.map(({ all }) => all))
  const labels = labelsOf(texts, overview)
  const row = useRef<HTMLDivElement>(null)
  // a narrow window has no room for all days: then the newest ones are there first
  useLayoutEffect(() => {
    if (row.current) row.current.scrollLeft = row.current.scrollWidth
  }, [times.length, times[0]?.from])
  const go = (event: KeyboardEvent, index: number): void => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: times.length - 1 }[event.key]
    if (next === undefined || !times[next]) return
    event.preventDefault()
    setAt(next)
    bars.current[next]?.focus()
  }
  const title = t(`changes.over.by.${step}`)
  return (
    <Card name="times" title={title}>
      <div ref={row} role="group" aria-label={title} className="-m-1 flex min-h-36 min-w-0 flex-1 gap-1 overflow-x-auto p-1 sm:gap-[min(0.5rem,1.5%)]">
        {times.map(({ from, to, all, notDone }, index) => {
          const isAlone = asked.from === from && asked.to === to
          const words = t('changes.over.bar', { when: daysIn(texts, from, to), count: all, number: numberIn(texts, all), notDone: numberIn(texts, notDone) })
          return (
            <button
              key={from}
              ref={(element) => void (bars.current[index] = element)}
              type="button"
              title={words}
              aria-label={labels[index] && !words.includes(labels[index]) ? `${labels[index]}, ${words}` : words}
              aria-pressed={isAlone}
              tabIndex={index === active ? 0 : -1}
              data-part={`time ${from}`}
              data-count={all}
              onKeyDown={(event) => go(event, index)}
              onFocus={() => setAt(index)}
              // the only day that is left goes back to the usual time
              onClick={() => onFilter(isAlone ? { days: '30' } : { from, to })}
              className="group flex min-w-6 flex-1 flex-col rounded-sm sm:min-w-0"
            >
              <span className="flex min-h-0 w-full flex-1 flex-col justify-end">
                <span className={`block w-full rounded-sm group-hover:bg-accent-solid forced-colors:bg-[Highlight] ${all === most ? 'bg-accent-solid' : 'bg-accent-solid/55'}`} style={{ height: all === 0 ? '1px' : `max(3px, ${(all / most) * 100}%)` }} />
              </span>
              <span aria-hidden className={`flex h-5 w-full items-end overflow-visible text-label whitespace-nowrap text-secondary ${index === 0 ? 'justify-start' : index === times.length - 1 ? 'justify-end' : 'justify-center'}`}>{labels[index]}</span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

interface Part {
  key: string
  name: string
  count: number
  /** Null: no filter finds them. */
  isAlone: boolean | null
  choose(): void
}

function Parts({ name, title, parts, all }: { name: string; title: string; parts: readonly Part[]; all: number }) {
  const texts = useTexts()
  const { t } = texts
  const most = Math.max(1, ...parts.map(({ count }) => count))
  return (
    <Card name={name} title={title}>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {parts.map(({ key, name: words, count, isAlone, choose }) => {
          const share = shareIn(texts, count, all)
          const line = (
            <>
              <span className="min-w-0 text-start wrap-break-word">{words}</span>
              <span className="sr-only">{t('changes.over.part', { count, number: numberIn(texts, count) })}</span>
              <span className="text-end tabular-nums">{share}</span>
              <span aria-hidden className="col-span-2 h-1.5 min-w-0 overflow-hidden rounded-full bg-fill-selected">
                <span className="block h-full rounded-full bg-accent-solid forced-colors:bg-[Highlight]" style={{ width: `${(count / most) * 100}%` }} />
              </span>
            </>
          )
          const grid = '-mx-1.5 grid min-h-9 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] content-center items-end gap-x-3 gap-y-1 rounded-sm px-1.5 py-1 text-label pointer-coarse:min-h-11'
          const said = `${words} ${t('changes.over.part', { count, number: numberIn(texts, count) })} ${share}`
          return (
            <li key={key} className="flex min-w-0" data-count={count}>
              {isAlone === null ? (
                <span title={said} data-rest={key} className={`${grid} text-secondary`}>{line}</span>
              ) : (
                <button type="button" aria-pressed={isAlone} title={said} data-part={key} onClick={choose} className={`${grid} hover:bg-fill-hover aria-pressed:bg-accent-tint aria-pressed:font-semibold`}>{line}</button>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function Charts({ overview, asked, onFilter }: ChartsProps) {
  const texts = useTexts()
  const { t } = texts
  const { sums, results, names, otherNames } = overview
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr]">
      <div className="grid min-w-0 lg:max-xl:col-span-2"><Steps overview={overview} asked={asked} onFilter={onFilter} /></div>
      <Parts
        name="results" title={t('changes.over.byResult')} all={sums.all}
        parts={results.map(({ result, count }) => ({ key: `result ${result}`, name: inWords(t, RESULT_NAMES, result), count, isAlone: asked.result === result, choose: () => onFilter({ result: asked.result === result ? '' : result }) }))}
      />
      <Parts
        name="names" title={t('changes.over.byName')} all={sums.all}
        parts={[
          ...names.map(({ name, count }) => ({ key: `name ${name}`, name: settingName(texts, name), count, isAlone: asked.name === name, choose: () => onFilter({ name: asked.name === name ? '' : name }) })),
          ...(otherNames.names > 0 ? [{ key: 'others', name: t('changes.over.otherNames', { count: otherNames.names }), count: otherNames.count, isAlone: null, choose: () => {} }] : []),
        ]}
      />
    </div>
  )
}
