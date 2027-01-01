/**
 * Bars over time (CTL-11): one for each week, day or month, with one part or two on top of each other. Whoever points at a bar reads its numbers. With the
 * keyboard the chart is one stop, and the arrows go from bar to bar. The same numbers are in a table below it.
 */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../format'
import { barPath, barPlaces, namesShown, scaleOf } from './bars'
import './benefit.css'

export interface Bar {
  key: string
  /** What stands under it. */
  short: string
  name: string
  /** From the bottom to the top. */
  values: readonly number[]
  /** Of how many. */
  of?: number
}
export interface BarSeries { key: string; name: string; color: string }

const TOP = 8
const BOTTOM = 24
const RIGHT = 2
/** Between two parts of a bar. */
const BETWEEN = 2

/** The width that the page gives it, so that letters are never stretched. */
function useWidth(): [React.RefObject<HTMLDivElement>, number] {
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

export function BarChart({ label, bars, series, height = 216, column, ofName }: { label: string; bars: readonly Bar[]; series: readonly BarSeries[]; height?: number; /** What a bar is, over the first column of the table. */ column: string; /** What `of` counts. */ ofName?: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [ref, width] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const count = bars.length
  const said = (n: number) => formatNumber(n, { locale })
  const scale = scaleOf(Math.max(0, ...bars.map((bar) => bar.values.reduce((sum, n) => sum + n, 0))))
  const left = Math.max(...scale.ticks.map((tick) => said(tick).length)) * 7.5 + 10
  const inner = Math.max(1, width - left - RIGHT)
  const places = barPlaces(count, left, inner)
  const names = namesShown(count, inner / Math.max(1, count), Math.max(1, ...bars.map((bar) => bar.short.length)))
  const floor = height - BOTTOM
  const yOf = (value: number) => floor - (value / scale.to) * (floor - TOP)
  const active = at === null || at >= count ? null : at
  if (count === 0) return null

  const barAt = (event: PointerEvent): number => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    return Math.max(0, Math.min(count - 1, Math.floor(((x - left) / inner) * count)))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const from = active ?? count - 1
    const to = { ArrowLeft: active === null ? from : from - 1, ArrowDown: active === null ? from : from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 10, PageUp: from + 10, Home: 0, End: count - 1 }[event.key]
    if (to !== undefined) setAt(Math.max(0, Math.min(count - 1, to)))
    else if (event.key === 'Escape' && at !== null) setAt(null)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const ofWords = (bar: Bar): string[] => (ofName === undefined || bar.of === undefined ? [] : [t('web.benefit.chart.of', { name: ofName, number: said(bar.of) })])
  const wordsOf = (bar: Bar): string[] => [...series.map((one, index) => t('web.benefit.chart.of', { name: one.name, number: said(bar.values[index] ?? 0) })), ...ofWords(bar)]

  return (
    <div className="benefit-bars flex min-w-0 flex-col gap-2">
      <div
        ref={ref} dir="ltr" role="slider" tabIndex={0} aria-label={label} aria-describedby={`${id}-how`} aria-orientation="horizontal"
        aria-valuemin={1} aria-valuemax={count} aria-valuenow={(active ?? count - 1) + 1} aria-valuetext={[bars[active ?? count - 1]!.name, ...wordsOf(bars[active ?? count - 1]!)].join('. ')}
        className="relative min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ height }} data-benefit-chart={count}
        onKeyDown={onKeyDown} onBlur={() => setAt(null)}
        onPointerMove={(event) => { if (event.pointerType !== 'touch') setAt(barAt(event)) }}
        onPointerDown={(event) => setAt(barAt(event))}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setAt(null) }}
      >
        {width > 0 && (
          <svg aria-hidden="true" width={width} height={height} className="block text-label-sm">
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <path d={`M${left} ${yOf(tick)}H${width - RIGHT}`} stroke="var(--border)" />
                <text x={left - 8} y={yOf(tick)} dy="0.32em" textAnchor="end" fill="var(--text-secondary)" className="tabular-nums">{said(tick)}</text>
              </g>
            ))}
            {bars.map((bar, index) => {
              const parts = bar.values.map((value, part) => ({ value, part })).filter(({ value }) => value > 0)
              let under = 0
              return (
                <g key={bar.key} opacity={active === null || active === index ? 1 : 0.55} data-benefit-bar={bar.key}>
                  {parts.map(({ value, part }, place) => {
                    const bottom = yOf(under) - (place > 0 ? BETWEEN : 0)
                    under += value
                    // A little is never nothing
                    return <path key={series[part]!.key} d={barPath(places[index]!, Math.min(yOf(under), bottom - 1), bottom, place === parts.length - 1)} fill={series[part]!.color} data-benefit-part={series[part]!.key} data-value={value} />
                  })}
                  {names.has(index) && <text x={places[index]!.x + places[index]!.width / 2} y={floor + 17} textAnchor="middle" fill="var(--text-secondary)" className="tabular-nums">{bar.short}</text>}
                </g>
              )
            })}
          </svg>
        )}
        {active !== null && width > 0 && (
          <div
            dir="auto" aria-hidden="true" data-benefit-words=""
            className="pointer-events-none absolute top-1 z-10 flex w-max max-w-[min(18rem,60%)] flex-col gap-0.5 rounded-md border border-border bg-background px-3 py-2 text-label-sm shadow-modal-small"
            style={places[active]!.x > width / 2 ? { right: width - places[active]!.x + 8 } : { left: places[active]!.x + places[active]!.width + 8 }}
          >
            <p className="font-semibold">{bars[active]!.name}</p>
            {series.map((one, index) => (
              <p key={one.key} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: one.color }} />
                <span>{t('web.benefit.chart.of', { name: one.name, number: said(bars[active]!.values[index] ?? 0) })}</span>
              </p>
            ))}
            {ofWords(bars[active]!).map((words) => <p key={words}>{words}</p>)}
          </div>
        )}
      </div>
      <p id={`${id}-how`} className="sr-only">{t('web.benefit.chart.how')}</p>
      <details className="min-w-0 text-label-sm" data-benefit-table="">
        <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:py-3 pointer-coarse:py-3">{t('web.benefit.chart.table')}</summary>
        <div className="relative mt-2 max-h-80 overflow-auto rounded-md border border-border" role="region" aria-label={label} tabIndex={0}>
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-sunken text-secondary">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">{column}</th>
                {series.map((one) => <th key={one.key} scope="col" className="px-3 py-2 text-right font-medium">{one.name}</th>)}
                {ofName !== undefined && <th scope="col" className="px-3 py-2 text-right font-medium">{ofName}</th>}
              </tr>
            </thead>
            <tbody>
              {bars.map((bar) => (
                <tr key={bar.key} className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 font-normal">{bar.name}</th>
                  {series.map((one, index) => <td key={one.key} className="px-3 py-1.5 text-right tabular-nums">{said(bar.values[index] ?? 0)}</td>)}
                  {ofName !== undefined && <td className="px-3 py-1.5 text-right tabular-nums">{said(bar.of ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

export function Legend({ series }: { series: readonly BarSeries[] }) {
  return (
    <ul className="benefit-bars flex flex-wrap gap-x-4 gap-y-1 text-label-sm" data-benefit-legend="">
      {series.map((one) => (
        <li key={one.key} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: one.color }} />
          {one.name}
        </li>
      ))}
    </ul>
  )
}
