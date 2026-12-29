/**
 * The chart of a project's test reports (QUA-6): one place for each version that has a report, from left to right. Whoever points at one reads
 * its numbers, and a click opens the report. With the keyboard the chart is one stop: the arrows go from version to version, and Enter opens.
 */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioTrendReport } from '@nexgile/platform-client'
import { Mark, ONE_LINE, type Look } from './looks'
import { namesThatFit, piecesOf, type Scale, type TrendLine } from './values'
import { usePrinting } from '../../printing'
import { shortText } from '../../short-text'

const HEIGHT = 232
const TOP = 14
const BOTTOM = 52
const LEFT = 58
const RIGHT = 18
/** The words under the chart and beside a point are about so wide. */
const LETTER = 6.6
/** Points that are closer have no mark of their own. */
const MARKS_FROM = 9

interface ChartProps {
  /** What the chart shows, for whoever hears it. */
  label: string
  points: readonly StudioTrendReport[]
  lines: ReadonlyArray<TrendLine & { look: Look }>
  scale: Scale
  /** A value of the scale in words. */
  say(value: number): string
  /** Everything about a point in words: the first line is its name. */
  wordsOf(point: StudioTrendReport): string[]
  /** What stands beside a point that fell, on the line of the right tests. Null: nothing did. */
  fellWords: ((point: StudioTrendReport) => string | null) | null
  onOpen(point: StudioTrendReport): void
}

/** The room for it on a sheet of paper, in pixels. */
const SHEET = 600

/** The width that the page gives it, so that letters are never stretched. */
function useWidth(): [ref: React.RefObject<HTMLDivElement>, width: number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(element)
    return () => watch.disconnect()
  }, [])
  return [ref, width]
}

export function Chart({ label, points, lines, scale, say, wordsOf, fellWords, onOpen }: ChartProps) {
  const { t } = useTranslation()
  const id = useId()
  const [ref, room] = useWidth()
  // For a chart that is wider than the sheet the browser would make all letters on it smaller
  const width = usePrinting() ? Math.min(room, SHEET) : room
  const [at, setAt] = useState<number | null>(null)
  /** A finger has nothing to point with: the first touch shows the numbers, and the second one opens. */
  const isFinger = useRef(false)
  const touched = useRef<number | null>(null)
  const last = points.length - 1
  const inner = Math.max(1, width - LEFT - RIGHT)
  const gap = last > 0 ? inner / last : 0
  const xOf = (index: number): number => LEFT + (last > 0 ? index * gap : inner / 2)
  const yOf = (value: number): number => TOP + (1 - (value - scale.from) / (scale.to - scale.from)) * (HEIGHT - TOP - BOTTOM)
  const floor = yOf(scale.from)
  const isOther = (index: number): boolean => points[index]!.read?.changes?.testsChanged === true
  const active = at === null || at > last ? null : at

  const indexAt = (event: MouseEvent): number => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    return gap === 0 ? 0 : Math.max(0, Math.min(last, Math.round((x - LEFT) / gap)))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const from = active ?? last
    const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 10, PageUp: from + 10, Home: 0, End: last }[event.key]
    if (to !== undefined) setAt(Math.max(0, Math.min(last, to)))
    else if (event.key === 'Enter' || event.key === ' ') onOpen(points[from]!)
    else if (event.key === 'Escape' && at !== null) setAt(null)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const versions = namesThatFit(points.map(({ version }, index) => ({ at: xOf(index), room: String(version).length * LETTER + 14 })))
  const released = points.flatMap(({ release }, index) => (release ? [{ index, name: release.version }] : []))
  const releases = namesThatFit(released.map(({ index, name }) => ({ at: xOf(index), room: Math.min(name.length, 12) * LETTER + 14 })))
  const fallen = fellWords ? points.flatMap((point, index) => {
    const words = fellWords(point)
    const value = lines[0]?.values[index] ?? null
    return words === null || value === null ? [] : [{ index, words, x: xOf(index), y: yOf(value) }]
  }) : []
  // the words stand to the right of the point, or to the left of it at the end of the chart
  const beside = fallen.map((one) => ({ ...one, room: one.words.length * LETTER, isLeft: one.x + one.words.length * LETTER + 10 > width - 4 }))
  const said = beside.length > 4 ? new Set<number>() : namesThatFit(beside.map(({ x, room, isLeft }) => ({ at: isLeft ? x - room / 2 : x + room / 2, room: room + 16 })))
  const words = active === null ? [] : wordsOf(points[active]!)
  const drawsMarks = gap >= MARKS_FROM || last === 0

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div
        ref={ref} dir="ltr" role="slider" tabIndex={0} aria-label={label} aria-describedby={`${id}-how`} aria-orientation="horizontal"
        aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={(active ?? last) + 1} aria-valuetext={wordsOf(points[active ?? last]!).join('. ')}
        className="relative min-w-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ height: HEIGHT }} data-trend-chart={points.length}
        onKeyDown={onKeyDown} onBlur={() => setAt(null)}
        onPointerMove={(event) => { if (event.pointerType !== 'touch') setAt(indexAt(event)) }}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setAt(null) }}
        onPointerDown={(event) => { isFinger.current = event.pointerType === 'touch' }}
        // Not when the finger goes up: Safari gives the click that follows to the page that opened meanwhile, and that was its way back
        onClick={(event) => {
          // A program that reads the page presses no place: it means the version that it just read
          const index = event.detail === 0 ? active ?? last : indexAt(event)
          if (event.detail !== 0 && isFinger.current && touched.current !== index) {
            touched.current = index
            setAt(index)
          } else onOpen(points[index]!)
        }}
      >
        {width > 0 && (
          <svg aria-hidden="true" width={width} height={HEIGHT} className="block text-label-sm">
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <path d={`M${LEFT} ${yOf(tick)}H${width - RIGHT}`} stroke="var(--border)" />
                <text x={LEFT - 8} y={yOf(tick)} dy="0.32em" textAnchor="end" fill="var(--text-secondary)" className="tabular-nums" data-trend-tick="">{say(tick)}</text>
              </g>
            ))}
            {points.map((point, index) => isOther(index) && <path key={point.id} d={`M${xOf(index)} ${TOP}V${floor}`} stroke="var(--text-secondary)" strokeWidth={1} strokeDasharray="2 3" data-trend-other={point.version} />)}
            {points.map((point, index) => point.read === null && (
              <path key={point.id} d={`M${xOf(index) - 4} ${floor - 4}l8 8m0 -8l-8 8`} stroke="var(--text)" strokeWidth={2} data-trend-unread={point.version} />
            ))}
            {lines.map(({ key, values, look }) => (
              <g key={key} data-trend-line={key}>
                {piecesOf(values, isOther).map((piece) => (
                  <path
                    key={piece.from} fill="none" stroke={look.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={piece.dashed ? '1 5' : look.dash}
                    d={values.slice(piece.from, piece.to + 1).map((value, index) => `${index === 0 ? 'M' : 'L'}${xOf(piece.from + index).toFixed(1)} ${yOf(value!).toFixed(1)}`).join('')}
                  />
                ))}
                {values.map((value, index) => value !== null && (drawsMarks || (values[index - 1] ?? null) === null && (values[index + 1] ?? null) === null) && (
                  <Mark key={points[index]!.id} mark={look.mark} x={xOf(index)} y={yOf(value)} color={look.color} />
                ))}
              </g>
            ))}
            {beside.map(({ index, words: text, x, y, isLeft }, place) => (
              <g key={index} data-trend-fell={points[index]!.version}>
                <path d={`M${x - 6} ${y - 4}h12l-6 10Z`} fill="var(--destructive-text)" stroke="var(--surface-raised)" strokeWidth={2} />
                {said.has(place) && <text x={isLeft ? x - 10 : x + 10} y={y + 14 > floor - 4 ? y - 8 : y + 14} textAnchor={isLeft ? 'end' : 'start'} fill="var(--destructive-text)" stroke="var(--surface-raised)" strokeWidth={4} paintOrder="stroke">{text}</text>}
              </g>
            ))}
            {active !== null && (
              <g>
                <path d={`M${xOf(active)} ${TOP}V${floor}`} stroke="var(--text)" />
                {lines.map(({ key, values, look }) => values[active] != null && <Mark key={key} mark={look.mark} x={xOf(active)} y={yOf(values[active]!)} color={look.color} />)}
              </g>
            )}
            {points.map(({ id: key, version }, index) => versions.has(index) && <text key={key} x={xOf(index)} y={floor + 18} textAnchor="middle" fill="var(--text-secondary)" className="tabular-nums" data-trend-version={version}>{version}</text>)}
            {released.map(({ index, name }, place) => (
              <g key={index} data-trend-release={name}>
                <path d={`M${xOf(index)} ${floor + 24}l4.5 7h-9Z`} fill="var(--text)" />
                {releases.has(place) && <text x={xOf(index)} y={floor + 43} textAnchor="middle" fill="var(--text)">{shortText(name, 12)}</text>}
              </g>
            ))}
          </svg>
        )}
        {active !== null && <Words x={xOf(active)} width={width}>{words}</Words>}
      </div>
      <p id={`${id}-how`} className="sr-only">{t('studio.trend.how')}</p>
    </div>
  )
}

/** What stands beside the pointer. It takes no pointer itself, so it is never in the way. */
function Words({ x, width, children: [name, ...rest] }: { x: number; width: number; children: ReactNode[] }) {
  const isRight = x > width / 2
  return (
    <div
      dir="auto" aria-hidden="true" data-trend-words=""
      className="pointer-events-none absolute top-1 z-10 flex w-max max-w-[min(20rem,60%)] flex-col gap-0.5 rounded-md border border-border bg-background px-3 py-2 text-label-sm shadow-modal-small wrap-anywhere"
      style={isRight ? { right: width - x + 12 } : { left: x + 12 }}
    >
      <p className="font-semibold">{name}</p>
      {rest.map((line, index) => <p key={index}>{line}</p>)}
    </div>
  )
}
