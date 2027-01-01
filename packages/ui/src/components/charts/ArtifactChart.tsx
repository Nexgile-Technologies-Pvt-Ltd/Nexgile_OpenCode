/**
 * ArtifactChart (ART-34, #267): one chart of a dashboard, drawn by the shared SVG renderer
 * (`chart-svg.ts`) at the width it is given, with what a reader does with it:
 * - hover or arrow keys: the value under the pointer (or the focused point) in a tooltip,
 *   announced to screen readers;
 * - legend toggles: turn a series (or slice) off and on;
 * - View data: the chart's rows as a table;
 * - Export: PNG, SVG, CSV.
 *
 * The SVG is shown as an image, so nothing in it runs; the hover reads the renderer's targets.
 */

import { useArtifactExportGate } from '../artifacts/export-gate'
import { separatorOf } from '@nexgile/shared/audit/csv'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Table2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import { usePlatform } from '../../context/PlatformContext'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '../ui/StyledDropdown'
import { downloadBytes, svgToPng } from '../canvas/canvas-export'
import { fileStem } from '../canvas/canvas-spec'
import { chartTable, csvFileText, formatChartValue, isRadial, numericColumns, toCsv, type ChartSpec } from './chart-spec'
import { chartColors, chartSvgDocument, renderChartSvg, type ChartMark, type ChartTarget } from './chart-svg'
import { CHART_INK, CHART_PAPER, chartPalette, type ChartScheme } from './chart-palette'

export interface ArtifactChartProps {
  spec: ChartSpec
  scheme?: ChartScheme
  /** Series colours (already checked against the paper); the scheme's built-in palette otherwise */
  palette?: readonly string[]
  /** Paper behind the chart */
  paper?: string
  /** Axis text and grid lines on that paper (a design style's muted ink and rule); the scheme's otherwise */
  ink?: { text: string; grid: string }
  height?: number
  fontFamily?: string
  /** How a value is written where it is read: under the pointer and under "View data". Compact and in English otherwise. */
  formatValue?: (value: number) => string
  /** Where something happened, as dashed lines. What it was stands beside the chart */
  marks?: readonly ChartMark[]
  className?: string
}

const SVG_URL = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/** The width of an element, followed as it resizes. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width
      if (w !== undefined) setWidth(w)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/** The target under a point: the bar or slice containing it, else the nearest point in x (then y). */
function targetAt(targets: readonly ChartTarget[], x: number, y: number): ChartTarget | undefined {
  const inside = targets.find(t => x >= t.box.x && x <= t.box.x + t.box.w && y >= t.box.y && y <= t.box.y + t.box.h)
  if (inside) return inside
  let best: ChartTarget | undefined
  let bestScore = Infinity
  for (const t of targets) {
    const score = Math.abs(t.cx - x) * 4 + Math.abs(t.cy - y)
    if (score < bestScore) {
      best = t
      bestScore = score
    }
  }
  return bestScore < 400 ? best : undefined
}

export function ArtifactChart({ spec, scheme = 'light', palette, paper, ink: inkGiven, height = 280, fontFamily = 'system-ui, sans-serif', formatValue, marks, className }: ArtifactChartProps) {
  const { t } = useTranslation()
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(new Set())
  const [active, setActive] = React.useState<number | null>(null)
  const [showData, setShowData] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const ground = paper ?? CHART_PAPER[scheme]
  const ink = inkGiven ?? CHART_INK[scheme]
  const colours = React.useMemo(() => [...(palette ?? chartPalette(scheme, [], ground))], [palette, scheme, ground])
  const style = React.useMemo(
    () => ({ fontFamily, fontSize: 13, textColor: ink.text, gridColor: ink.grid, palette: colours, slicesFromPalette: true, ground }),
    [fontFamily, ink, colours, ground],
  )
  // The title and takeaway are the card's header; the toggles are the legend
  const drawn = React.useMemo(() => ({ ...spec, title: undefined }), [spec])
  const render = React.useMemo(
    () => (width > 0 ? renderChartSvg(drawn, { x: 0, y: 0, w: width, h: height }, style, { hidden, legend: false, marks }) : undefined),
    [drawn, width, height, style, hidden, marks],
  )
  const svg = render
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${height}" viewBox="0 0 ${Math.round(width)} ${height}">${render.svg}</svg>`
    : undefined
  const targets = render?.targets ?? []
  const current = active !== null ? targets[Math.min(active, targets.length - 1)] : undefined
  const radial = isRadial(spec.kind)
  const legend = radial
    ? spec.labels.map((name, i) => ({ name, color: chartColors(spec, style)[i]! }))
    : spec.series.map((s, i) => ({ name: s.name, color: chartColors(spec, style)[i]! }))
  const table = React.useMemo(() => chartTable(spec), [spec])
  const numeric = React.useMemo(() => numericColumns(table), [table])
  const written = formatValue ?? ((value: number) => formatChartValue(value, spec.unit))
  const label = (target: ChartTarget) => (radial || target.series === '' ? `${target.label}: ${written(target.value)}` : `${target.label}, ${target.series}: ${written(target.value)}`)

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const found = targetAt(targets, e.clientX - rect.left, e.clientY - rect.top)
    setActive(found ? targets.indexOf(found) : null)
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (targets.length === 0) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') setActive(i => (i === null ? 0 : Math.min(targets.length - 1, i + 1)))
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') setActive(i => (i === null ? 0 : Math.max(0, i - 1)))
    else if (e.key === 'Home') setActive(0)
    else if (e.key === 'End') setActive(targets.length - 1)
    else if (e.key === 'Escape') setActive(null)
    else return
    e.preventDefault()
  }

  // ART-36: inside an artifact, its secret check runs before any file is saved
  const gate = useArtifactExportGate()
  const { onNotifyError } = usePlatform()
  const stem = fileStem(spec.title ?? 'chart', 'chart')
  const exportSvg = () => chartSvgDocument(spec, Math.max(640, Math.round(width)), Math.max(360, height + 80), { ...style, background: ground }, { hidden, marks })
  const run = async (task: () => Promise<void> | void) => {
    setError(null)
    try {
      await gate()
      await task()
    } catch (err) {
      const sentence = t('canvas.exportFailed', { message: err instanceof Error ? err.message : String(err) })
      setError(sentence)
      onNotifyError?.(sentence)
    }
  }

  return (
    <div className={cn('flex flex-col gap-2', className)} data-testid="artifact-chart" data-chart-kind={spec.kind}>
      <div className="flex items-center justify-between gap-2">
        <div role="group" aria-label={t('charts.legend')} className="flex flex-wrap gap-1">
          {(legend.length > 1 || radial) && legend.map(item => (
            <button
              key={item.name}
              type="button"
              aria-pressed={!hidden.has(item.name)}
              onClick={() => setHidden(prev => {
                const next = new Set(prev)
                if (next.has(item.name)) next.delete(item.name)
                else next.add(item.name)
                return next
              })}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-label-sm text-[var(--art-ink-muted)] hover:bg-fill-hover aria-[pressed=false]:opacity-50"
            >
              <span aria-hidden className="inline-block size-2.5 rounded-[2px]" style={{ background: item.color }} />
              {item.name}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-expanded={showData}
            onClick={() => setShowData(v => !v)}
            className="inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-label-sm text-[var(--art-ink-muted)] hover:bg-fill-hover hover:text-[var(--art-ink)]"
          >
            <Table2 aria-hidden className="size-3.5" />
            {showData ? t('charts.hideData') : t('charts.viewData')}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t('canvas.export')} title={error ?? t('canvas.export')} className={cn('inline-flex size-6 items-center justify-center rounded-sm text-[var(--art-ink-muted)] hover:bg-fill-hover hover:text-[var(--art-ink)] [&_svg]:size-3.5', error && 'text-[var(--art-danger)]')}>
                <Download aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" sideOffset={6} style={{ zIndex: 'var(--z-floating-menu, 400)' }}>
              <StyledDropdownMenuItem onSelect={() => run(async () => {
                const doc = exportSvg()
                const size = /width="([\d.]+)" height="([\d.]+)"/.exec(doc)!
                downloadBytes(await svgToPng(doc, Number(size[1]), Number(size[2])), `${stem}.png`, 'image/png')
              })}>
                <Download />
                {t('charts.downloadPng')}
              </StyledDropdownMenuItem>
              <StyledDropdownMenuItem onSelect={() => run(() => downloadBytes(exportSvg(), `${stem}.svg`, 'image/svg+xml'))}>
                <Download />
                {t('charts.downloadSvg')}
              </StyledDropdownMenuItem>
              <StyledDropdownMenuItem onSelect={() => run(() => downloadBytes(csvFileText(toCsv(table, separatorOf(navigator.language))), `${stem}.csv`, 'text/csv'))}>
                <Download />
                {t('charts.downloadCsv')}
              </StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div
        ref={ref}
        role="img"
        aria-label={t('charts.chartLabel', { title: spec.title ?? spec.kind, count: targets.length })}
        aria-describedby={undefined}
        tabIndex={0}
        onMouseMove={onMove}
        onMouseLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        className="relative w-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--art-focus)] rounded-sm"
        style={{ height }}
        data-testid="artifact-chart-plot"
      >
        {svg && <img src={SVG_URL(svg)} alt="" draggable={false} className="block select-none" width={Math.round(width)} height={height} />}
        {current && (
          <>
            <span aria-hidden className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2" style={{ left: current.cx, top: current.cy, borderColor: current.color, background: ground }} />
            <div
              role="tooltip"
              data-testid="artifact-chart-tooltip"
              className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--art-ink)] px-2 py-1 text-label-sm text-[var(--art-paper)] shadow-minimal"
              style={{ left: Math.min(Math.max(current.cx, 60), Math.max(60, width - 60)), top: Math.max(0, current.cy - 40) }}
            >
              {label(current)}
            </div>
          </>
        )}
        <span className="sr-only" aria-live="polite">{current ? label(current) : ''}</span>
      </div>

      {showData && (
        <div className="max-h-64 overflow-auto rounded-md border border-[var(--art-rule)]" data-testid="artifact-chart-data">
          <table className="w-full border-collapse text-label-sm">
            <caption className="sr-only">{spec.title ?? t('charts.viewData')}</caption>
            <thead className="sticky top-0 bg-[var(--art-paper)]">
              <tr>{table.columns.map((c, i) => <th key={i} scope="col" className={cn('border-b border-[var(--art-rule)] px-2 py-1 font-medium text-[var(--art-ink-muted)]', numeric[i] ? 'text-right' : 'text-left')}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((row, r) => (
                <tr key={r}>{row.map((v, c) => <td key={c} className={cn('border-b border-[var(--art-rule)] px-2 py-1 text-[var(--art-ink)]', typeof v === 'number' && 'text-right tabular-nums')}>{typeof v === 'number' ? (formatValue?.(v) ?? v.toLocaleString(shownLocale('en-US'))) : v}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
