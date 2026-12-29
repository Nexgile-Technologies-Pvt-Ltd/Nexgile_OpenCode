/**
 * The chart of an answer about tables. It is drawn at the width that it has, with the tokens of the theme and no style of its own, because the pages of the
 * Runtime allow none. Every value is read with the pointer, a finger or the arrow keys, and all of them stand in the table beside it.
 */
import { type PointerEvent, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { axisTicks } from '../charts/ticks'
import { type AnswerCell, type AnswerChart, type AnswerColumn, cellText, type CellWords, type ChartLine, titleOf } from './answer'

export interface FigureWords extends CellWords {
  /** For whoever does not see it: `Turnover, 12 places. The arrow keys go from one to the next.` */
  figure(title: string, places: number): string
}

const HEIGHT = 220
const TOP = 8
const UNDER = 24
/** A letter of the axis is about so wide. */
const LETTER = 6.5
const THICKEST = 24
const GAP = 2

/** By the place among those that are compared; `before` steps back. The order is fixed, and it was looked at with the eyes of people who do not tell red from green. */
const FILLS = ['fill-[var(--figure-1)]', 'fill-[var(--figure-2)]', 'fill-[var(--figure-3)]', 'fill-[var(--figure-4)]', 'fill-[var(--figure-5)]', 'fill-[var(--figure-6)]'] as const
const STROKES = ['stroke-[var(--figure-1)]', 'stroke-[var(--figure-2)]', 'stroke-[var(--figure-3)]', 'stroke-[var(--figure-4)]', 'stroke-[var(--figure-5)]', 'stroke-[var(--figure-6)]'] as const
const DOTS = ['bg-[var(--figure-1)]', 'bg-[var(--figure-2)]', 'bg-[var(--figure-3)]', 'bg-[var(--figure-4)]', 'bg-[var(--figure-5)]', 'bg-[var(--figure-6)]'] as const
type Colours = { fill: string; stroke: string; dot: string }
const BEFORE: Colours = { fill: 'fill-[var(--figure-before)]', stroke: 'stroke-[var(--figure-before)]', dot: 'bg-[var(--figure-before)]' }

function coloursOf(lines: readonly ChartLine[]): Colours[] {
  const isCompared = lines.some(({ role }) => role === 'now')
  let next = isCompared ? 1 : 0
  return lines.map(({ role }) => {
    if (role === 'before') return BEFORE
    const at = role === 'now' || role === 'one' ? 0 : next++
    return { fill: FILLS[at]!, stroke: STROKES[at]!, dot: DOTS[at]! }
  })
}

const short = new Map<string, Intl.NumberFormat>()
/** `12K` on an axis, in the words of the language. */
function tickText(value: number, isLarge: boolean, language: string): string {
  const key = `${language} ${isLarge}`
  const known = short.get(key) ?? new Intl.NumberFormat(language, isLarge ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 })
  short.set(key, known)
  return known.format(value)
}

const withUnit = (cell: AnswerCell, column: AnswerColumn, words: CellWords): string => `${cellText(cell, column, words)}${cell === null || column.unit === undefined ? '' : `${column.unit === '%' ? '\u00A0' : ' '}${words.text(column.unit)}`}`

export function AnswerFigure({ chart, words }: { chart: AnswerChart; words: FigureWords }) {
  return (
    <div className="flex min-w-0 flex-col gap-2" data-answer-figure={chart.form}>
      {chart.form === 'bars' ? <Bars chart={chart} words={words} /> : <OverTime chart={chart} words={words} />}
    </div>
  )
}

/** One bar under the other, each with its name and its value. */
function Bars({ chart: { column, labels, lines }, words }: { chart: AnswerChart; words: FigureWords }) {
  const { values, cells } = lines[0]!
  const most = Math.max(...values.map((value) => Math.abs(value ?? 0)), 0) || 1
  const isBelow = values.some((value) => (value ?? 0) < 0)
  return (
    <ul role="list" className="grid min-w-0 grid-cols-[fit-content(40%)_minmax(1rem,1fr)_auto] gap-x-3 gap-y-1.5">
      {labels.map(({ whole }, at) => (
        <li key={at} className="col-span-3 grid min-w-0 grid-cols-subgrid items-center" data-bar={at}>
          <span dir="auto" className="min-w-0 text-label-sm text-secondary wrap-anywhere">{whole}</span>
          <Bar share={Math.abs(values[at] ?? 0) / most} isNegative={(values[at] ?? 0) < 0} isBelow={isBelow} />
          <span className="text-label-sm text-end tabular-nums">{withUnit(cells[at]!, column, words)}</span>
        </li>
      ))}
    </ul>
  )
}
/** `isBelow`: some of the values are, so nothing is in the middle. */
function Bar({ share, isNegative, isBelow }: { share: number; isNegative: boolean; isBelow: boolean }) {
  const width = (isBelow ? 50 : 100) * share
  return (
    <svg aria-hidden="true" viewBox="0 0 100 12" preserveAspectRatio="none" className="h-3 w-full">
      <rect x={isBelow ? (isNegative ? 50 - width : 50) : 0} y="0" width={Math.max(width, share > 0 ? 0.4 : 0)} height="12" className={isNegative ? BEFORE.fill : FILLS[0]} />
      {isBelow && <rect x="49.8" y="0" width="0.4" height="12" className="fill-[var(--border-control)]" />}
    </svg>
  )
}

/** The width of an element, also after it has changed. */
function useWidth(): [(element: HTMLElement | null) => void, number] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!element) return
    setWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width]
}

function OverTime({ chart, words }: { chart: AnswerChart; words: FigureWords }) {
  const { column, labels, lines, form } = chart
  const [ref, measured] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const last = useRef(0)
  const colours = coloursOf(lines)
  const values = lines.flatMap((line) => line.values.filter((value) => value !== null))
  // nobody counts half an order
  const ticks = axisTicks(Math.min(...values, 0), Math.max(...values, 0), 4).filter((tick) => column.kind !== 'whole' || Number.isInteger(tick))
  const [low, high] = [ticks[0]!, ticks.at(-1)!]
  const isLarge = Math.max(Math.abs(low), Math.abs(high)) >= 10_000
  const tickTexts = ticks.map((tick) => tickText(tick, isLarge, words.language))
  const left = Math.ceil(Math.max(...tickTexts.map(({ length }) => length)) * LETTER) + 10
  const width = Math.max(measured, 120)
  const slot = (width - left) / labels.length
  const y = (value: number): number => TOP + ((high - value) / (high - low || 1)) * (HEIGHT - TOP - UNDER)
  const x = (at: number): number => left + slot * (at + 0.5)
  // as many names as fit without touching each other
  const every = Math.max(1, Math.ceil((Math.max(...labels.map((label) => label.short.length)) * LETTER + 10) / slot))
  const go = (to: number) => { last.current = Math.max(0, Math.min(labels.length - 1, to)); setActive(last.current) }
  const point = useCallback((event: PointerEvent<HTMLElement>) => {
    const at = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - left) / slot)
    setActive(at < 0 || at >= labels.length ? null : (last.current = at))
  }, [labels.length, left, slot])
  const said = (at: number): string => `${labels[at]!.whole}: ${lines.map((line) => `${line.name === null ? '' : `${line.name} `}${withUnit(line.cells[at]!, column, words)}`).join(', ')}`
  const shown = active === null ? null : Math.min(active, labels.length - 1)
  const isOnTheRight = shown !== null && x(shown) > width / 2
  return (
    <>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={words.figure(words.text(titleOf(column)), labels.length)}
        aria-valuemin={1}
        aria-valuemax={labels.length}
        aria-valuenow={(shown ?? last.current) + 1}
        aria-valuetext={said(Math.min(shown ?? last.current, labels.length - 1))}
        className="relative w-full touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        onFocus={() => go(last.current)}
        onBlur={() => setActive(null)}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setActive(null) }}
        onKeyDown={(event) => {
          const to = ({ ArrowRight: last.current + 1, ArrowUp: last.current + 1, ArrowLeft: last.current - 1, ArrowDown: last.current - 1, Home: 0, End: labels.length - 1 } as Record<string, number>)[event.key]
          if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          go(to)
        }}
      >
        <svg aria-hidden="true" width="100%" height={HEIGHT} className="block overflow-visible">
          {measured > 0 && (
            <>
              {ticks.map((tick, at) => (
                <g key={tick}>
                  <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'stroke-[var(--border-control)]' : 'stroke-[var(--border)]'} />
                  <text x={left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle" className="fill-[var(--text-secondary)] text-label-sm tabular-nums">{tickTexts[at]}</text>
                </g>
              ))}
              {shown !== null && <rect x={left + slot * shown} y={TOP} width={slot} height={HEIGHT - TOP - UNDER} className="fill-[var(--fill-hover)]" />}
              {labels.map((label, at) => at % every === 0 && <text key={at} x={x(at)} y={HEIGHT - 6} textAnchor="middle" className="fill-[var(--text-secondary)] text-label-sm">{label.short}</text>)}
              {form === 'columns' ? <Columns lines={lines} colours={colours} slot={slot} x={x} y={y} /> : <Lines lines={lines} colours={colours} x={x} y={y} shown={shown} />}
            </>
          )}
        </svg>
        {shown !== null && measured > 0 && (
          // the box stands beside its place as long as there is room, and lies over it before it goes over the edge
          <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 flex ${isOnTheRight ? 'flex-row-reverse' : ''}`}>
            <span className="min-w-0" style={{ flexBasis: Math.round((isOnTheRight ? width - x(shown) : x(shown)) + slot / 2 + 4) }} />
            <div data-figure-value="" className="max-w-[min(16rem,80%)] shrink-0 rounded-md border border-border bg-floating px-2 py-1.5 text-label-sm shadow-minimal">
              <p className="font-medium wrap-anywhere">{labels[shown]!.whole}</p>
              {inOrder(lines).map((index) => (
                <p key={index} className="flex items-center gap-1.5 whitespace-nowrap">
                  {lines.length > 1 && <span className={`size-2 shrink-0 rounded-full ${colours[index]!.dot}`} />}
                  {lines[index]!.name !== null && <span dir="auto" className="min-w-0 truncate text-secondary">{lines[index]!.name}</span>}
                  <span className="ms-auto tabular-nums">{withUnit(lines[index]!.cells[shown]!, column, words)}</span>
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

/** Of two years the one that the question is about comes first, though it stands on the right. */
const inOrder = (lines: readonly ChartLine[]): number[] => (lines.some(({ role }) => role === 'now') ? [...lines.keys()].reverse() : [...lines.keys()])

/** What each colour stands for. A single one needs no name. */
export function FigureLegend({ lines }: Pick<AnswerChart, 'lines'>) {
  if (lines.length < 2) return null
  const colours = coloursOf(lines)
  return (
    <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-secondary">
      {inOrder(lines).map((index) => (
        <li key={index} className="flex min-w-0 items-center gap-1.5"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${colours[index]!.dot}`} /><span dir="auto" className="min-w-0 wrap-anywhere">{lines[index]!.name}</span></li>
      ))}
    </ul>
  )
}

interface Drawn {
  lines: readonly ChartLine[]
  colours: readonly Colours[]
  x(at: number): number
  y(value: number): number
}

function Columns({ lines, colours, slot, x, y }: Drawn & { slot: number }) {
  const thick = Math.max(1, Math.min(THICKEST, (slot * 0.76 - GAP * (lines.length - 1)) / lines.length))
  const whole = thick * lines.length + GAP * (lines.length - 1)
  return lines.map((line, index) => (
    <g key={index} className={colours[index]!.fill}>
      {line.values.map((value, at) => value !== null && value !== 0 && <path key={at} d={column(x(at) - whole / 2 + index * (thick + GAP), thick, y(0), y(value))} data-column={`${index}/${at}`} />)}
    </g>
  ))
}
/** Square where it begins, and round where it ends. */
function column(left: number, width: number, from: number, to: number): string {
  const [height, up] = [Math.max(1, Math.abs(from - to)), to <= from ? 1 : -1]
  const round = Math.min(4, width / 2, height)
  const end = from - up * height
  return `M${left} ${from}V${end + up * round}q0 ${-up * round} ${round} ${-up * round}h${width - 2 * round}q${round} 0 ${round} ${up * round}V${from}z`
}

function Lines({ lines, colours, x, y, shown }: Drawn & { shown: number | null }) {
  return lines.map((line, index) => (
    <g key={index}>
      <path d={path(line.values, x, y)} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={colours[index]!.stroke} data-line={index} />
      {line.values.map((value, at) => value !== null && (at === shown || isAlone(line.values, at)) && <circle key={at} cx={x(at)} cy={y(value)} r="4" strokeWidth="2" className={`${colours[index]!.fill} stroke-[var(--surface-paper)]`} />)}
    </g>
  ))
}
/** Between two gaps there is nothing to draw a line to. */
const isAlone = (values: ChartLine['values'], at: number): boolean => (values[at - 1] ?? null) === null && (values[at + 1] ?? null) === null
/** A time without a value is a gap, and never a zero. */
function path(values: ChartLine['values'], x: Drawn['x'], y: Drawn['y']): string {
  return values.map((value, at) => (value === null ? '' : `${at === 0 || values[at - 1] === null ? 'M' : 'L'}${x(at).toFixed(1)} ${y(value).toFixed(1)}`)).join('')
}
