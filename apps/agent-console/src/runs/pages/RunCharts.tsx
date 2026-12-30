/**
 * Three charts of the runs that a filter finds: how long they took, how many had an error, and what they cost. A press on a time asks for the
 * runs of that time. Without a mouse the same stands in the table below them, with a link for each time.
 */
import { Fragment, useState, type ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { linesFor } from '../../agents/cost.ts'
import { type Numbers, pathsOf } from '../cards.ts'
import { timeOfBar } from '../filter.ts'
import { edgeIn, linesOfCount, linesOfTime } from '../find-words.ts'
import { amountIn, lengthIn } from '../lengths.ts'
import { spanIn } from '../times.ts'

type Bar = Numbers['bars'][number]
export interface Pressed {
  from: string
  to: string
  /** Only those with an error. */
  isBad: boolean
}
/** The time before, which stands in the charts as a pale line, and what it is called: "the 7 days before". */
export interface Pale {
  numbers: Numbers
  name: string
}

const CARD = 'min-w-0 rounded-lg border bg-paper px-4 py-3'
/** From here on the columns stand closer together. */
const MANY = 31
/** A table with more lines nobody reads. */
const MOST_ROWS = 100

function useBars({ timeZone }: Numbers) {
  const { language } = useTexts()
  return {
    nameOf(bar: Bar): string {
      const { from, to } = timeOfBar(bar, timeZone)
      return spanIn(language, timeZone, from, to)
    },
    pressed: (bar: Bar, isBad = false): Pressed => ({ ...timeOfBar(bar, timeZone), isBad }),
    length: (ms: number | null): string => (ms === null ? '–' : lengthIn(language, ms)),
  }
}

export function RunCharts({ numbers, before = null, onBar }: { numbers: Numbers; before?: Pale | null; onBar(pressed: Pressed): void }) {
  const { t, language } = useTexts()
  const { bars, timeZone, runs, errors, costUsd, half, p95, p99 } = numbers
  const { nameOf, pressed, length } = useBars(numbers)
  const share = (of: number, all: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(all === 0 ? 0 : of / all)
  const old = before?.numbers.bars ?? []
  const times = linesOfTime(Math.max(0, ...bars.map(({ p99: ms }) => ms ?? 0), ...old.map((bar) => bar.half ?? 0)))
  const counts = linesOfCount(Math.max(0, ...[...bars, ...old].map((bar) => bar.errors)))
  const costs = linesFor(Math.max(0, ...[...bars, ...old].map((bar) => Number(bar.costUsd))))
  const perRun = (cost: string, count: number): string => amountIn(language, String(count === 0 ? 0 : Number(cost) / count))
  const span = bars.length === 0 ? '' : `${nameOf(bars[0]!)} – ${nameOf(bars.at(-1)!)}`
  const ends = bars.length === 0 ? [] : [timeOfBar(bars[0]!, timeZone).from, timeOfBar(bars.at(-1)!, timeZone).to].map((at) => edgeIn(language, timeZone, at))
  // the month before can have a day more than this one
  const slots = Math.max(bars.length, old.length)
  const shared = { bars, nameOf, ends: [...new Set(ends)], slots }
  const pale = (valueOf: (bar: Bar) => number | null, lines: readonly number[]) => (before === null ? null : <Line values={old.map(valueOf)} top={lines.at(-1) || 1} slots={slots} />)
  const was = (index: number, words: (bar: Bar) => string): string[] => (old[index] === undefined ? [] : [t('runs.cards.wasBefore', { words: words(old[index]) })])
  return (
    <section aria-label={t('runs.find.charts')} className="grid gap-4 lg:grid-cols-3">
      <div className={CARD}>
        <h2 className="font-semibold">{t('runs.find.took')}</h2>
        <p className="flex flex-wrap gap-x-3 text-label text-secondary">
          {half === null ? (
            t('runs.find.took.none')
          ) : (
            ([['half', half], ['p95', p95], ['p99', p99]] as const).map(([name, ms]) => (
              <span key={name} className="inline-flex items-center gap-1.5">
                <svg aria-hidden viewBox="0 0 16 4" className={`h-1 w-4 ${LINES[name].ink}`}>
                  <line x1="0" y1="2" x2="16" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray={LINES[name].dash} />
                </svg>
                {t(`runs.find.took.${name}`, { time: length(ms) })}
              </span>
            ))
          )}
          {before && <PaleKey>{t('runs.cards.halfBefore', { before: before.name })}</PaleKey>}
        </p>
        <Picture
          {...shared} lines={times} lineText={(ms) => lengthIn(language, ms)} onBar={(bar) => onBar(pressed(bar))}
          label={t('runs.find.took.chart', { span, half: length(half), p95: length(p95) })}
          behind={
            <>
              {pale((bar) => bar.half, times)}
              <Curves bars={bars} top={times.at(-1) || 1} slots={slots} />
            </>
          }
          tip={(bar, index) => [t('runs.find.took.half', { time: length(bar.half) }), t('runs.find.took.p95', { time: length(bar.p95) }), t('runs.find.took.p99', { time: length(bar.p99) }), ...was(index, (one) => t('runs.find.took.half', { time: length(one.half) }))]}
        />
      </div>
      <div className={CARD}>
        <h2 className="font-semibold">{t('runs.find.errors')}</h2>
        <p className="flex flex-wrap gap-x-3 text-label text-secondary">
          <span>
            {share(errors, runs)} · {t('runs.find.count', { count: errors })}
          </span>
          {before && <PaleKey>{before.name}</PaleKey>}
        </p>
        <Picture
          {...shared} lines={counts} lineText={(count) => count.toLocaleString(language)} onBar={(bar) => onBar(pressed(bar, true))}
          label={t('runs.find.errors.chart', { span, count: errors, share: share(errors, runs) })}
          column={(bar) => ({ share: bar.errors / (counts.at(-1) || 1), ink: 'bg-destructive-solid' })}
          over={pale((bar) => bar.errors, counts)}
          tip={(bar, index) => [t('runs.find.errors.of', { count: bar.errors, all: bar.runs }), share(bar.errors, bar.runs), ...was(index, (one) => t('runs.find.errors.of', { count: one.errors, all: one.runs }))]}
        />
      </div>
      <div className={CARD}>
        <h2 className="font-semibold">{t('runs.find.cost')}</h2>
        <p className="flex flex-wrap gap-x-3 text-label text-secondary">
          <span>
            {amountIn(language, costUsd)} · {t('runs.find.cost.each', { amount: perRun(costUsd, runs) })}
          </span>
          {before && <PaleKey>{before.name}</PaleKey>}
        </p>
        <Picture
          {...shared} lines={costs} lineText={(usd) => usd.toLocaleString(language, { maximumFractionDigits: 6 })} onBar={(bar) => onBar(pressed(bar))}
          label={t('runs.find.cost.chart', { span, amount: amountIn(language, costUsd) })}
          column={(bar) => ({ share: Number(bar.costUsd) / (costs.at(-1) || 1), ink: 'bg-accent-solid' })}
          over={pale((bar) => Number(bar.costUsd), costs)}
          tip={(bar, index) => [amountIn(language, bar.costUsd), t('runs.find.cost.each', { amount: perRun(bar.costUsd, bar.runs) }), ...was(index, (one) => amountIn(language, one.costUsd))]}
        />
      </div>
    </section>
  )
}

interface PictureProps {
  bars: readonly Bar[]
  nameOf(bar: Bar): string
  /** What stands under the first and the last one. */
  ends: readonly string[]
  /** One sentence for whoever does not see it. */
  label: string
  /** From nothing up to the top. */
  lines: readonly number[]
  lineText(line: number): string
  column?(bar: Bar): { share: number; ink: string }
  behind?: ReactNode
  over?: ReactNode
  /** So many bars have room in it. */
  slots: number
  tip(bar: Bar, index: number): string[]
  onBar(bar: Bar): void
}

function Picture({ bars, nameOf, ends, label, lines, lineText, column, behind, over: above, slots, tip, onBar }: PictureProps) {
  const [over, setOver] = useState<number | null>(null)
  const shown = over === null ? undefined : bars[over]
  const at = over === null ? 0 : ((over + 0.5) / slots) * 100
  return (
    <div role="img" aria-label={label} className="mt-3 text-label text-secondary">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pt-2">
        {/* boxes without a height, so that the middle of each text is at its line */}
        <div className="flex h-28 flex-col-reverse justify-between text-end">
          {lines.map((line) => (
            <span key={line} className="flex h-0 items-center justify-end whitespace-nowrap tabular-nums">
              {lineText(line)}
            </span>
          ))}
        </div>
        <div className="relative h-28" onMouseLeave={() => setOver(null)}>
          <div className="absolute inset-0 flex flex-col-reverse justify-between">
            {lines.map((line) => (
              <div key={line} className={`border-t ${line === 0 ? 'border-control' : 'border-subtle'}`} />
            ))}
          </div>
          {behind}
          <div className={`absolute inset-0 flex ${column ? (bars.length > MANY ? 'gap-px' : 'gap-0.5') : ''}`}>
            {bars.map((bar, index) => {
              const one = column?.(bar)
              return (
                <div key={bar.from} data-bar={index} onMouseEnter={() => setOver(index)} onClick={() => onBar(bar)} className={`flex min-w-0 flex-1 cursor-pointer items-end justify-center ${!column && over === index ? 'bg-fill-hover' : ''}`}>
                  {one && one.share > 0 && <div className={`min-h-0.5 w-full max-w-8 rounded-t ${one.ink} ${over === null || over === index ? '' : 'opacity-50'}`} style={{ height: `${one.share * 100}%` }} />}
                </div>
              )
            })}
            {Array.from({ length: slots - bars.length }, (_, index) => (
              <div key={index} className="min-w-0 flex-1" />
            ))}
          </div>
          {above}
          {shown && over !== null && (
            // moved back by the same share as it stands from the left, it never leaves the chart
            <div className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-paper px-2 py-1 whitespace-nowrap shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
              <p>{nameOf(shown)}</p>
              {tip(shown, over).map((line, index) => (
                <p key={line} className={index === 0 ? 'font-semibold text-foreground' : undefined}>
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>
        <div className="col-start-2 mt-1 flex justify-between gap-2">
          {ends.map((end) => (
            <span key={end}>{end}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

const LINES = {
  half: { ink: 'text-secondary', dash: undefined },
  p95: { ink: 'text-accent-solid', dash: undefined },
  p99: { ink: 'text-accent-solid', dash: '3 3' },
} as const

/** What the pale line is, beside a piece of it. */
function PaleKey({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg aria-hidden viewBox="0 0 16 4" className="h-1 w-4 text-[var(--figure-before)]">
        <line x1="0" y1="2" x2="16" y2="2" stroke="currentColor" strokeWidth="2" />
      </svg>
      {children}
    </span>
  )
}

/** The time before. The mouse goes through it, to the bar behind it. */
function Line({ values, top, slots }: { values: ReadonlyArray<number | null>; top: number; slots: number }) {
  const { lines, points } = pathsOf(values, (value) => 100 - (value / top) * 100, slots)
  return (
    <svg aria-hidden data-pale viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full overflow-visible text-[var(--figure-before)]">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d={lines} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <path d={points} strokeWidth={6} vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  )
}

/** A line goes only from one time with runs to the next one beside it. A time with runs that stands alone is a point. */
function Curves({ bars, top, slots }: { bars: readonly Bar[]; top: number; slots: number }) {
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
      {(['p99', 'half', 'p95'] as const).map((name) => {
        const { lines, points } = pathsOf(bars.map((bar) => bar[name]), (ms) => 100 - (ms / top) * 100, slots)
        return (
          <g key={name} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" className={LINES[name].ink}>
            <path d={lines} strokeWidth={2} strokeDasharray={LINES[name].dash} vectorEffect="non-scaling-stroke" />
            <path d={points} strokeWidth={7} vectorEffect="non-scaling-stroke" />
          </g>
        )
      })}
    </svg>
  )
}

const CELL = 'px-3 py-2 text-end'

/** The same numbers in words, for each time that has runs, the newest first. */
export function NumbersTable({ numbers, before = null, pathOf }: { numbers: Numbers; before?: Pale | null; pathOf(pressed: Pressed): string }) {
  const { t, language } = useTexts()
  const { nameOf, pressed, length } = useBars(numbers)
  const rows = numbers.bars.map((bar, index) => ({ bar, was: before?.numbers.bars[index] })).filter(({ bar, was }) => bar.runs > 0 || (was?.runs ?? 0) > 0).toReversed()
  const head = (name: TextKey) => (
    <th scope="col" className={`${CELL} font-normal`}>
      {t(name)}
    </th>
  )
  return (
    <div className="overflow-x-auto rounded-lg border bg-paper text-label" tabIndex={0} role="region" aria-label={t('runs.find.table')}>
      <table className="w-full min-w-xl border-collapse tabular-nums">
        <thead className="text-secondary">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-normal">
              {t('runs.find.time')}
            </th>
            {head('runs.title')}
            {head('runs.find.table.half')}
            {head('runs.find.table.p95')}
            {head('runs.find.table.p99')}
            {head('runs.find.errors')}
            {head('runs.find.cost')}
            {before && (['runs.cards.table.runs', 'runs.cards.table.half', 'runs.cards.table.errors', 'runs.cards.table.cost'] as const).map((name) => <Fragment key={name}>{head(name)}</Fragment>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-subtle border-t border-subtle">
          {rows.slice(0, MOST_ROWS).map(({ bar, was }) => (
            <tr key={bar.from}>
              <th scope="row" className="px-3 py-2 text-start font-normal whitespace-nowrap">
                <Link to={pathOf(pressed(bar))} className="underline underline-offset-2">
                  {nameOf(bar)}
                </Link>
              </th>
              <td className={CELL}>{bar.runs.toLocaleString(language)}</td>
              <td className={CELL}>{length(bar.half)}</td>
              <td className={CELL}>{length(bar.p95)}</td>
              <td className={CELL}>{length(bar.p99)}</td>
              <td className={CELL}>
                {bar.errors === 0 ? (
                  0
                ) : (
                  <Link to={pathOf(pressed(bar, true))} aria-label={t('runs.find.table.bad', { count: bar.errors, time: nameOf(bar) })} className="underline underline-offset-2">
                    {bar.errors.toLocaleString(language)}
                  </Link>
                )}
              </td>
              <td className={CELL}>{amountIn(language, bar.costUsd)}</td>
              {before && [was?.runs.toLocaleString(language), was && length(was.half), was?.errors.toLocaleString(language), was && amountIn(language, was.costUsd)].map((words, index) => (
                <td key={index} className={`${CELL} text-secondary`}>
                  {words ?? '–'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
