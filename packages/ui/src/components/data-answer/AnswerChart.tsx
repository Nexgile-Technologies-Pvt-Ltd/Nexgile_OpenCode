/**
 * The chart in the card of an answer about data (WIS-5): a few columns with their numbers above and the one that is asked for in the strong colour, one bar under
 * the other for many or long names, and the shared chart (`ArtifactChart`) for a long time and for several parts, with its legend. Each number of the columns and the
 * bars stands there as text, so nothing is said by colour or height alone, and a screen reader reads them as a list.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { AnswerPoints } from '@nexgile/shared/databases/answer'
import { cn } from '../../lib/utils'
import { useArtifactTheme } from '../artifacts/artifact-theme'
import { ArtifactChart, useDocumentScheme } from '../charts'
import type { ChartSpec } from '../charts/chart-spec'
import { formOf, isInTime, lineName, numberInWords } from './answer-format'

export interface AnswerChartProps {
  points: AnswerPoints
  unit: string | null
  row: 'first' | 'last' | 'all'
  language: string
  /** What the chart is about, for a screen reader. */
  title: string
  marks?: readonly AnswerMark[] | undefined
}
/** Something that happened at one of the labels, such as a number that means something else since (USE-3): a dashed line before it, or behind it where the time runs backwards. */
export interface AnswerMark {
  at: number
  side: 'start' | 'end'
  text: string
}
const NO_MARKS: readonly AnswerMark[] = []

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(entry.contentRect.width) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

const NONE = '–'
/** More of them scroll. */
const BARS_SEEN = 14

export function AnswerChart({ points, unit, row, language, title, marks = NO_MARKS }: AnswerChartProps) {
  const [ref, width] = useWidth()
  const { t } = useTranslation()
  const own = points.series[0]!
  const written = React.useMemo(() => (points.series.length > 1 ? [] : own.values.map((value) => (value === null ? NONE : numberInWords(value, unit, language)))), [points, own, unit, language])
  const form = formOf(points, row, width === 0 ? Number.MAX_SAFE_INTEGER : width, written)
  const strong = row === 'last' ? points.labels.length - 1 : row === 'first' ? 0 : null
  return (
    <div ref={ref} className="min-w-0" data-answer-chart={form}>
      {width === 0 ? <div className="h-32" />
        : form === 'columns' ? <Columns labels={points.labels} values={own.values} written={written} strong={strong} title={title} marks={marks} />
        : form === 'bars' ? <Bars labels={points.labels} values={own.values} written={written} strong={strong} title={title} marks={marks} />
        : <Shared points={points} unit={unit} row={row} language={language} title={title} marks={marks} isLine={form === 'line'} />}
      {marks.length > 0 && <ul className="!m-0 !mt-1.5 flex list-none flex-col gap-0.5 p-0 text-label-sm text-secondary" data-answer-marks="">{marks.map(({ text }, at) => <li key={at} className="flex min-w-0 items-start gap-2 !ps-0"><span aria-hidden className="mt-0.5 h-3.5 shrink-0 border-s-2 border-dashed border-foreground/60" /><span className="min-w-0 wrap-anywhere">{text}</span></li>)}</ul>}
      {points.isCut && <div className="mt-1 text-label-sm text-secondary" data-more-rows="">{t('dataAnswer.moreRows')}</div>}
    </div>
  )
}

interface Marks {
  labels: string[]
  values: Array<string | null>
  written: string[]
  strong: number | null
  title: string
  marks: readonly AnswerMark[]
}
const LINE = 'relative before:pointer-events-none before:absolute before:border-dashed before:border-foreground/60'
function lineOf(mark: AnswerMark | undefined, way: 'up' | 'across'): string | undefined {
  if (!mark) return undefined
  return way === 'up' ? cn(LINE, 'before:inset-y-0 before:border-s-2', mark.side === 'start' ? 'before:-start-1 sm:before:-start-1.5' : 'before:-end-1 sm:before:-end-1.5') : cn(LINE, 'before:inset-x-0 before:border-t-2', mark.side === 'start' ? 'before:-top-0.5' : 'before:-bottom-0.5')
}
const Said = ({ mark }: { mark: AnswerMark | undefined }) => (mark ? <span className="sr-only">{` (${mark.text})`}</span> : null)
const colour = (at: number, strong: number | null): string => (strong === null || strong === at ? 'bg-accent-solid' : 'bg-accent-tint-strong')

/** The line of a mark, over the whole height of a column or the whole width of a bar. It says nothing by itself: the sentence stands below the chart, and for a screen reader at the number. */
const markAt = (marks: readonly AnswerMark[], at: number): AnswerMark | undefined => marks.find((mark) => mark.at === at)

function useLineNames(labels: readonly string[]): string[] {
  const { t } = useTranslation()
  return labels.map((label) => lineName(label, t))
}

function Columns({ labels, values, written, strong, title, marks }: Marks) {
  const names = useLineNames(labels)
  const most = Math.max(...values.map((value) => Number(value ?? 0)), 0)
  return (
    <div role="list" aria-label={title} className="flex items-end gap-2 sm:gap-3">
      {names.map((name, at) => (
        <div role="listitem" key={at} className={cn('flex min-w-0 flex-1 flex-col items-center gap-1', lineOf(markAt(marks, at), 'up'))} data-mark={markAt(marks, at) && ''} title={`${name}: ${values[at] ?? NONE}`} data-point={labels[at]} data-strong={strong === at || undefined}>
          {/* the value stands right above its column, so the column has what the value leaves of the height */}
          <span className="flex h-30 w-full max-w-28 flex-col items-center justify-end gap-1">
            <span className={cn('text-label-sm leading-5 text-foreground tabular-nums', strong === at && 'font-semibold')}>{written[at]}</span>
            <span aria-hidden className={cn('w-full shrink-0 rounded-t-[4px] forced-colors:bg-[CanvasText]', colour(at, strong))} style={{ height: values[at] === null || most === 0 ? 1 : `calc((100% - 1.5rem) * ${Math.max(0.01, Number(values[at]) / most)})` }} />
          </span>
          <span className="max-w-full text-center text-label-sm text-secondary wrap-anywhere">{name}</span>
          <Said mark={markAt(marks, at)} />
        </div>
      ))}
    </div>
  )
}

function Bars({ labels, values, written, strong, title, marks }: Marks) {
  const names = useLineNames(labels)
  const numbers = values.map((value) => Number(value ?? 0))
  const [least, most] = [Math.min(...numbers, 0), Math.max(...numbers, 0)]
  const whole = most - least || 1
  const isLong = labels.length > BARS_SEEN
  const list = (
    <div role="list" aria-label={title} className="grid grid-cols-[minmax(3rem,max-content)_minmax(2.5rem,1fr)_max-content] gap-x-3 gap-y-1">
      {names.map((name, at) => (
        <div role="listitem" key={at} className={cn('col-span-3 grid grid-cols-subgrid items-center', lineOf(markAt(marks, at), 'across'))} data-mark={markAt(marks, at) && ''} title={`${name}: ${values[at] ?? NONE}`} data-point={labels[at]} data-strong={strong === at || undefined}>
          <span className="max-w-[45cqw] text-label-sm text-secondary wrap-anywhere">{name}</span>
          <span aria-hidden className="relative h-3.5 min-w-0">
            <span className={cn('absolute inset-y-0 min-w-px forced-colors:bg-[CanvasText]', numbers[at]! < 0 ? 'rounded-l-[4px]' : 'rounded-r-[4px]', colour(at, strong))}
              style={{ left: `${((Math.min(numbers[at]!, 0) - least) / whole) * 100}%`, width: `${(Math.abs(numbers[at]!) / whole) * 100}%` }} />
          </span>
          <span className={cn('text-right text-label-sm tabular-nums', strong === at && 'font-semibold')}>{written[at]}<Said mark={markAt(marks, at)} /></span>
        </div>
      ))}
    </div>
  )
  // a list that scrolls is reached with the keyboard, too
  return isLong ? <div role="region" aria-label={title} tabIndex={0} className="@container max-h-80 overflow-y-auto overscroll-contain rounded-sm pr-2 focus-visible:outline-2 focus-visible:outline-focus-ring">{list}</div> : <div className="@container">{list}</div>
}

/** Room for a group of columns of several parts. */
const GROUP = 12

function Shared({ points, unit, row, language, title, marks, isLine }: AnswerChartProps & { isLine: boolean }) {
  useArtifactTheme()
  const scheme = useDocumentScheme()
  const { t } = useTranslation()
  const isDrawnAsLine = isLine || (isInTime(points, row) && points.labels.length > 6)
  const spec = React.useMemo<ChartSpec>(() => ({
    kind: isDrawnAsLine ? 'line' : 'bar', title, labels: points.labels.map((label) => lineName(label, t)),
    series: points.series.map(({ name, values }, _, all) => ({ name: all.length > 1 ? lineName(name, t) : name, values: values.map((value) => Number(value ?? 0)), gaps: values.flatMap((value, at) => (value === null ? [at] : [])) })),
  }), [points, title, isDrawnAsLine, t])
  const least = isDrawnAsLine ? 0 : points.labels.length * points.series.length * GROUP
  return (
    <div className="overflow-x-auto" data-art-theme={scheme}>
      <div style={{ minWidth: least }}>
        <ArtifactChart spec={spec} scheme={scheme} height={240} marks={marks} formatValue={(value) => numberInWords(String(value), unit, language)} />
      </div>
    </div>
  )
}
