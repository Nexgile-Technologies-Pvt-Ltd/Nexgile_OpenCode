/**
 * A chart beside a chat, drawn from the numbers of the sheet by `drawChart`, which also makes the picture that somebody saves. Here it stands in the tokens of the theme,
 * and each place is read with the pointer, a finger or the arrow keys. All its numbers stand in the table under it.
 */
import { type Chart, drawChart, type Mark, type Paint, type Shade, SHADES, type SheetColour, type SheetData } from '@nexgile/agent-spec/sheets'
import { type PointerEvent, useMemo, useRef, useState } from 'react'
import { useBeforePaint } from './parts.tsx'
import { chartWords, headed, nameOf, type SheetWords, valueOf } from './words.ts'

/** The names of the classes stand here whole, because the build looks for them in the text. */
const PAINTS: Readonly<Record<Paint, { fill: string; stroke: string }>> = {
  green: { fill: 'fill-[var(--figure-1)]', stroke: 'stroke-[var(--figure-1)]' }, orange: { fill: 'fill-[var(--figure-2)]', stroke: 'stroke-[var(--figure-2)]' }, blue: { fill: 'fill-[var(--figure-3)]', stroke: 'stroke-[var(--figure-3)]' },
  yellow: { fill: 'fill-[var(--figure-4)]', stroke: 'stroke-[var(--figure-4)]' }, pink: { fill: 'fill-[var(--figure-5)]', stroke: 'stroke-[var(--figure-5)]' }, purple: { fill: 'fill-[var(--figure-6)]', stroke: 'stroke-[var(--figure-6)]' },
  red: { fill: 'fill-[var(--destructive-raw)]', stroke: 'stroke-[var(--destructive-raw)]' }, grey: { fill: 'fill-[var(--figure-before)]', stroke: 'stroke-[var(--figure-before)]' },
  grid: { fill: 'fill-[var(--border)]', stroke: 'stroke-[var(--border)]' }, axis: { fill: 'fill-[var(--border-control)]', stroke: 'stroke-[var(--border-control)]' },
  words: { fill: 'fill-[var(--text)]', stroke: 'stroke-[var(--text)]' }, number: { fill: 'fill-[var(--text)]', stroke: 'stroke-[var(--text)]' }, pale: { fill: 'fill-[var(--text-secondary)]', stroke: 'stroke-[var(--text-secondary)]' }, ground: { fill: 'fill-[var(--surface-paper)]', stroke: 'stroke-[var(--surface-paper)]' },
}
const DOTS: Readonly<Record<SheetColour, string>> = {
  green: 'bg-[var(--figure-1)]', orange: 'bg-[var(--figure-2)]', blue: 'bg-[var(--figure-3)]', yellow: 'bg-[var(--figure-4)]', pink: 'bg-[var(--figure-5)]', purple: 'bg-[var(--figure-6)]', red: 'bg-[var(--destructive-raw)]', grey: 'bg-[var(--figure-before)]',
}
const FIGURES: Readonly<Record<SheetColour, string>> = { green: '--figure-1', orange: '--figure-2', blue: '--figure-3', yellow: '--figure-4', pink: '--figure-5', purple: '--figure-6', red: '--destructive-raw', grey: '--figure-before' }
/** The second and the third line with the same colour, as `toneOf` makes them for a file. */
const shaded = (colour: SheetColour, shade: Shade): string => `color-mix(in srgb, var(${FIGURES[colour]}) ${SHADES[shade] * 100}%, var(--text))`

export interface SheetChartProps {
  title: string
  data: SheetData
  chart: Chart
  words: SheetWords
  height?: number
}

export function SheetChart({ title, data, chart, words, height: wanted }: SheetChartProps) {
  const [ref, width] = useWidth()
  const height = wanted ?? 280
  const drawn = useMemo(() => (width === 0 ? null : drawChart(data, chart, { width: Math.max(width, 200), height, words: chartWords(words) })), [data, chart, width, height, words])
  const [active, setActive] = useState<number | null>(null)
  const last = useRef(0)
  if (drawn && !drawn.ok) return <div ref={ref}><p role="note" className="rounded-md bg-sunken px-3 py-2 text-label" data-sheet-no-chart={drawn.why}>{words.say(`no.${drawn.why}`)}</p></div>
  const drawing = drawn?.drawing
  const places = drawing?.places ?? []
  const shown = active === null || places.length === 0 ? null : Math.min(active, places.length - 1)
  const go = (to: number): void => { last.current = Math.max(0, Math.min(places.length - 1, to)); setActive(last.current) }
  const said = (at: number): string => {
    const place = places[at]
    return place && drawing ? `${words.text(place.label)}: ${drawing.lines.map((line, one) => `${drawing.lines.length > 1 ? `${nameOf(line.title, words)} ` : ''}${valueOf(place.cells[one] ?? null, { kind: 'number', unit: line.unit ?? undefined }, words)}`).join(', ')}` : ''
  }
  const point = (event: PointerEvent<HTMLElement>): void => {
    if (!drawing) return
    // a piece of a pie knows its place
    if (drawing.way === 'round') { const of = (event.target as Element).getAttribute('data-of'); return setActive(of === null ? null : (last.current = Number(of.split('/')[0]))) }
    const box = event.currentTarget.getBoundingClientRect()
    const at = drawing.way === 'across' ? event.clientX - box.left : event.clientY - box.top
    const found = places.findIndex(({ from, to }) => from <= at && at < to)
    setActive(found < 0 ? null : (last.current = found))
  }
  const place = shown === null ? null : places[shown]!
  const middle = place ? (place.from + place.to) / 2 : 0
  const isAtEnd = drawing?.way === 'across' && middle > drawing.width / 2
  return (
    <div className="flex min-w-0 flex-col gap-2" data-sheet-chart={chart.form}>
      {drawing && drawing.way !== 'round' && (drawing.lines.length > 1 || drawing.lines[0]!.unit !== null) && (
        <div className="flex min-w-0 items-start gap-x-4 text-label-sm text-secondary">
          <ul role="list" aria-label={words.say('legend')} className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1">
            {drawing.lines.map((line) => (
              <li key={line.title} className="flex min-w-0 items-center gap-1.5"><span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${DOTS[line.colour]}`} {...(line.shade && { style: { backgroundColor: shaded(line.colour, line.shade) } })} /><span dir="auto" className="min-w-0 wrap-anywhere">{drawing.unit === null ? headed(line, words) : nameOf(line.title, words)}</span></li>
            ))}
          </ul>
          {drawing.unit !== null && <p dir="auto" className="max-w-32 shrink-0 text-end wrap-anywhere" data-sheet-unit="">{words.text(drawing.unit)}</p>}
        </div>
      )}
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={words.say('figure', { title, count: places.length })}
        aria-valuemin={1}
        aria-valuemax={Math.max(places.length, 1)}
        aria-valuenow={(shown ?? Math.min(last.current, Math.max(places.length - 1, 0))) + 1}
        aria-valuetext={said(shown ?? Math.min(last.current, places.length - 1))}
        className="relative w-full touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) go(last.current) }}
        onBlur={() => setActive(null)}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setActive(null) }}
        onKeyDown={(event) => {
          const now = shown ?? last.current
          const to = ({ ArrowRight: now + 1, ArrowDown: drawing?.way === 'across' ? now - 1 : now + 1, ArrowLeft: now - 1, ArrowUp: drawing?.way === 'across' ? now + 1 : now - 1, Home: 0, End: places.length - 1 } as Record<string, number>)[event.key]
          if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          go(to)
        }}
      >
        {drawing && (
          <svg aria-hidden="true" width={drawing.width} height={drawing.height} viewBox={`0 0 ${drawing.width} ${drawing.height}`} className="block max-w-full overflow-visible">
            {place && drawing.way === 'across' && <rect x={place.from} y={0} width={place.to - place.from} height={drawing.height - 24} className="fill-[var(--fill-hover)]" />}
            {place && drawing.way === 'down' && <rect x={0} y={place.from} width={drawing.width} height={place.to - place.from} className="fill-[var(--fill-hover)]" />}
            {drawing.marks.map((mark, at) => <Drawn key={at} mark={mark} isPale={shown !== null && drawing.way === 'round' && 'of' in mark && mark.of !== undefined && mark.of[0] !== shown} />)}
          </svg>
        )}
        {place && drawing && (
          <div aria-hidden="true" className={`pointer-events-none absolute z-10 flex ${drawing.way === 'across' ? `inset-x-0 top-0 ${isAtEnd ? 'flex-row-reverse' : ''}` : 'end-0 top-0'}`}>
            {drawing.way === 'across' && <span className="min-w-0" style={{ flexBasis: Math.round((isAtEnd ? drawing.width - middle : middle) + (place.to - place.from) / 2 + 4) }} />}
            <div data-sheet-value="" className="max-w-[min(18rem,80%)] shrink-0 rounded-md border border-border bg-floating px-2 py-1.5 text-label-sm shadow-minimal">
              <p dir="auto" className="font-medium wrap-anywhere">{words.text(place.label)}</p>
              {drawing.lines.map((line, one) => (
                <p key={line.title} className="flex items-center gap-1.5">
                  {drawing.lines.length > 1 && <span className={`size-2 shrink-0 rounded-full ${DOTS[line.colour]}`} {...(line.shade && { style: { backgroundColor: shaded(line.colour, line.shade) } })} />}
                  {drawing.lines.length > 1 && <span dir="auto" className="min-w-0 truncate text-secondary">{nameOf(line.title, words)}</span>}
                  <span className="ms-auto whitespace-nowrap tabular-nums">{valueOf(place.cells[one] ?? null, { kind: 'number', unit: line.unit ?? undefined }, words)}</span>
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Drawn({ mark, isPale }: { mark: Mark; isPale: boolean }) {
  const { fill, stroke } = PAINTS[mark.paint]
  const pale = isPale ? 'opacity-40' : ''
  const tone = 'shade' in mark && mark.shade ? shaded(mark.paint as SheetColour, mark.shade) : null
  const of = 'of' in mark && mark.of ? { 'data-of': mark.of.join('/') } : {}
  switch (mark.kind) {
    case 'box': return <rect x={mark.x} y={mark.y} width={mark.width} height={mark.height} className={`${fill} ${pale}`} {...(tone && { style: { fill: tone } })} {...of} />
    case 'path': return mark.as === 'fill' ? <path d={mark.d} className={`${fill} ${pale}`} {...(tone && { style: { fill: tone } })} {...(mark.isPale && { fillOpacity: 0.18 })} {...of} /> : <path d={mark.d} fill="none" strokeWidth={mark.as} strokeLinejoin="round" className={`${stroke} ${pale}`} {...(tone && { style: { stroke: tone } })} {...(mark.isDashed && { strokeDasharray: '4 4' })} {...of} />
    case 'dot': return <circle cx={mark.x} cy={mark.y} r={mark.radius} className={`${fill} ${pale}`} {...(tone && { style: { fill: tone } })} {...of} />
    case 'words': return <text x={mark.x} y={mark.y} textAnchor={mark.at} fontSize={mark.size} className={`${fill} tabular-nums`}>{mark.text}</text>
  }
}

/** The width of an element, also after it has changed. */
export function useWidth(): [(element: HTMLElement | null) => void, number] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useBeforePaint(() => {
    if (!element) return
    setWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width]
}
