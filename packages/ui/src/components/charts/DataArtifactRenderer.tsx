/**
 * DataArtifactRenderer (ART-34, #267): a `data` artifact's dashboard. KPI rows (at most four a row,
 * as the dashboard rule asks), chart cards (title, takeaway, the shared chart with hover, legend
 * toggles, View data and exports) and tables (CSV export). A new version, or points a refresh or
 * `write_artifact_data` appended, arrives as new `content` and redraws in place.
 *
 * ART-56 (#293): a `style` draws it in one of the design styles (its colours, fonts, radii and
 * shadows, `dashboard-style.ts`), a header band carries the title with a kicker, the period and when
 * it was read, and KPI cards come plain, on the accent, over a sparkline or against a target, with
 * deltas coloured by whether they are good news (`goodWhen`).
 */

import * as React from 'react'
import { separatorOf } from '@nexgile/shared/audit/csv'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { cn } from '../../lib/utils'
import { downloadBytes } from '../canvas/canvas-export'
import { fileStem } from '../canvas/canvas-spec'
import { csvFileText, numericColumns, toCsv } from './chart-spec'
import { compileDataArtifact, dashboardRows, kpiUnitParts, type CompiledDataArtifact, type DashboardFinding, type DataStoreSeries, type DataTable, type KpiTile, type TileSource } from './data-artifact'
import { ArtifactChart } from './ArtifactChart'
import { kpiColumns, sharedProvenance } from './dashboard-layout'
import { useArtifactTheme } from '../artifacts/artifact-theme'
import { CHART_PAPER, chartPalette, type ChartScheme } from './chart-palette'
import { dashboardLook, ensureDashboardFonts } from './dashboard-style'

export interface DataArtifactRendererProps {
  /** The artifact's content (its JSON) */
  content: string
  title?: string
  /** Light or dark: follows the app's theme when absent */
  scheme?: ChartScheme
  /** The design system's accent and brand colours, used first where they keep 3:1 on the paper */
  brandColors?: readonly string[]
  /** Dashboard-check findings returned with the version */
  findings?: readonly DashboardFinding[]
  /** The artifact's data store (`write_artifact_data`), laid over the content's series */
  store?: DataStoreSeries | null
  className?: string
}

/** Whether the app is in its dark theme (the `dark` class on <html>), followed as it changes. */
export function useDocumentScheme(): ChartScheme {
  const read = () => (typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  const [scheme, setScheme] = React.useState<ChartScheme>(read)
  React.useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => setScheme(read()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
    return () => observer.disconnect()
  }, [])
  return scheme
}

function useCompiled(content: string, title?: string, store?: DataStoreSeries | null): { data?: CompiledDataArtifact; error?: string } {
  return React.useMemo(() => {
    try {
      return { data: compileDataArtifact(JSON.parse(content), title, store ?? undefined) }
    } catch (error) {
      return {
        error: error instanceof SyntaxError ? `invalid JSON (${error.message})` : error instanceof Error ? error.message : String(error),
      }
    }
  }, [content, title, store])
}

/** "Source: npm test --json · 19 Nov, 10:02" under a tile or KPI group; nothing when no tile says. */
function SourceLine({ tiles }: { tiles: readonly TileSource[] }) {
  const { t } = useTranslation()
  const seen = new Set<string>()
  const lines = tiles.filter(tile => {
    const key = `${tile.source ?? ''}|${tile.asOf ?? ''}`
    if ((!tile.source && !tile.asOf) || seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (lines.length === 0) return null
  return (
    <p className="m-0 text-caption text-[var(--art-ink-muted)]" data-testid="data-source">
      {lines.map((tile, i) => (
        <React.Fragment key={i}>
          {i > 0 && ' · '}
          {tile.source && t('charts.source', { source: tile.source })}
          {tile.source && tile.asOf && ', '}
          {tile.asOf && (
            <time dateTime={tile.asOf}>
              {new Date(tile.asOf).toLocaleString(shownLocale(), {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>
          )}
        </React.Fragment>
      ))}
    </p>
  )
}

/** The element's width, followed as it changes (0 before the first measure, or with no ResizeObserver). */
function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const next = entries[0]?.contentRect.width
      if (next !== undefined) setWidth(next)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/** Card corners: the style's, else the artifact look's 8 px. */
const CARD = 'rounded-[var(--dash-radius,0.5rem)] border border-[var(--art-rule)] bg-[var(--art-paper)] shadow-[var(--art-shadow-sm)]'
/** Titles in the style's display face. */
const TITLE_FONT = '[font-family:var(--dash-title-font,inherit)] [letter-spacing:var(--dash-title-tracking,normal)]'

const DELTA_CHIP: Record<NonNullable<KpiTile['sentiment']>, string> = {
  good: 'bg-[var(--dash-good-soft,color-mix(in_srgb,var(--art-chart-6)_14%,transparent))] text-[var(--dash-good,var(--art-chart-6))]',
  bad: 'bg-[var(--dash-bad-soft,var(--art-danger-soft))] text-[var(--dash-bad,var(--art-danger))]',
  neutral: 'bg-[var(--dash-neutral-soft,var(--art-well))] text-[var(--art-ink)]',
}

/** The trend under a sparkline card's figure: a line over a faint area, the last point marked. */
function Sparkline({ values, label }: { values: readonly number[]; label: string }) {
  const w = 120
  const h = 32
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const points = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)] as const)
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  const [lx, ly] = points[points.length - 1]!
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-8 w-full overflow-visible" role="img" aria-label={label} data-testid="data-kpi-sparkline">
      <path d={`${line}L${w},${h}L0,${h}Z`} fill="color-mix(in srgb, var(--art-accent) 12%, transparent)" stroke="none" />
      <path d={line} fill="none" stroke="var(--art-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r={2.5} fill="var(--art-accent)" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function KpiCard({ tile, span }: { tile: KpiTile; span?: number }) {
  const { t } = useTranslation()
  const accent = tile.variant === 'accent'
  const muted = accent ? 'text-[var(--art-accent-ink)]' : 'text-[var(--art-ink-muted)]'
  const unit = tile.value === '—' ? { prefix: '', suffix: '', word: '' } : kpiUnitParts(tile.unit)
  return (
    <div
      role="listitem"
      className={cn(
        'flex min-w-0 flex-col gap-1.5 px-4 py-3.5',
        CARD,
        accent && 'border-transparent bg-[var(--art-accent)] text-[var(--art-accent-ink)]',
      )}
      style={span ? { gridColumn: `span ${span}` } : undefined}
      data-testid="data-kpi"
      data-tile-id={tile.id}
      data-variant={tile.variant}
    >
      <span className={cn('line-clamp-2 break-words text-label-sm font-medium', muted)} title={tile.label}>{tile.label}</span>
      <span className={cn('flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums', accent ? 'text-[var(--art-accent-ink)]' : 'text-[var(--art-ink)]')}>
        <span className={cn('text-[1.75rem] font-semibold leading-[2.125rem] tracking-[-0.01em]', TITLE_FONT)}>{unit.prefix}{tile.value}{unit.suffix}</span>
        {unit.word && <span className={cn('text-label font-medium', muted)}>{unit.word}</span>}
      </span>
      {tile.variant === 'sparkline' && tile.trend && (
        <Sparkline
          values={tile.trend}
          label={t('charts.trend', { count: tile.trend.length, from: tile.trend[0]!.toLocaleString(shownLocale('en-US')), to: tile.trend[tile.trend.length - 1]!.toLocaleString(shownLocale('en-US')) })}
        />
      )}
      {tile.variant === 'progress' && tile.progress !== undefined && (
        <span className="flex flex-col gap-1" data-testid="data-kpi-progress">
          <span
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(tile.progress * 100)}
            aria-label={tile.label}
            className="block h-1.5 overflow-hidden rounded-full bg-[var(--art-well)] shadow-[inset_0_0_0_1px_var(--art-rule)]"
          >
            <span className="block h-full rounded-full bg-[var(--art-accent)]" style={{ width: `${Math.max(2, tile.progress * 100)}%` }} />
          </span>
          <span className="text-label-sm text-[var(--art-ink-muted)] tabular-nums">{t('charts.ofTarget', { percent: Math.round(tile.progress * 100), target: tile.targetLabel })}</span>
        </span>
      )}
      {(tile.delta || tile.note) && (
        <span className={cn('text-label-sm', muted)}>
          {tile.delta && (
            <span
              className={cn(
                'mr-1.5 inline-flex items-center rounded-sm px-1.5 py-px font-medium tabular-nums',
                accent ? 'shadow-[inset_0_0_0_1px_var(--art-accent-ink)] text-[var(--art-accent-ink)]' : DELTA_CHIP[tile.sentiment ?? 'neutral'],
              )}
              data-sentiment={tile.sentiment ?? 'neutral'}
            >
              {tile.delta}
            </span>
          )}
          {tile.note}
        </span>
      )}
    </div>
  )
}

function KpiRow({ tiles, showSource }: { tiles: readonly KpiTile[]; showSource: boolean }) {
  const { t } = useTranslation()
  const [ref, width] = useWidth<HTMLDivElement>()
  // Before the first measure (and in tests), as many as the count allows up to four
  const columns = width > 0 ? kpiColumns(tiles.length, width) : Math.min(4, tiles.length)
  const spare = tiles.length % columns
  return (
    <div className="flex flex-col gap-2">
      <div
        ref={ref}
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        data-columns={columns}
        role="list"
        aria-label={t('charts.kpis')}
      >
        {tiles.map((tile, i) => (
          // The last card of an uneven row takes what is left of it
          <KpiCard key={tile.id} tile={tile} span={spare && i === tiles.length - 1 ? columns - spare + 1 : undefined} />
        ))}
      </div>
      {showSource && <SourceLine tiles={tiles} />}
    </div>
  )
}

/** The band a styled dashboard opens with: kicker, title, description, the period and when it was read. */
function HeaderBand({ data }: { data: CompiledDataArtifact }) {
  const { t } = useTranslation()
  const header = data.header ?? {}
  return (
    <header
      className={cn('relative flex flex-col gap-2 overflow-hidden px-5 pb-5 pt-6', CARD, 'rounded-[var(--dash-radius-lg,0.75rem)]')}
      data-testid="data-header"
    >
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--art-accent),var(--dash-accent-2,var(--art-accent)))]" />
      {header.kicker && <span className="text-label-sm font-semibold uppercase tracking-[0.12em] text-[var(--art-accent)]">{header.kicker}</span>}
      <h2 className={cn('!m-0 !text-[1.625rem] !leading-[1.2] text-[var(--art-ink)] [font-weight:var(--dash-title-weight,650)]', TITLE_FONT)}>{data.title}</h2>
      {data.description && <p className="m-0 max-w-[68ch] text-copy text-[var(--art-ink-muted)]" data-testid="data-description">{data.description}</p>}
      {(header.period || header.asOf) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-label-sm">
          {header.period && (
            <span role="img" className="inline-flex items-center rounded-full bg-[var(--art-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--art-accent)]" aria-label={`${t('charts.period')}: ${header.period}`}>
              {header.period}
            </span>
          )}
          {header.asOf && (
            <time dateTime={header.asOf} className="text-[var(--art-ink-muted)]">
              {t('charts.updated', { time: new Date(header.asOf).toLocaleString(shownLocale(), { dateStyle: 'medium', timeStyle: 'short' }) })}
            </time>
          )}
        </div>
      )}
    </header>
  )
}

function TableCard({ title, table, provenance }: { title?: string; table: DataTable; provenance?: TileSource }) {
  const { t } = useTranslation()
  const numeric = React.useMemo(() => numericColumns(table), [table])
  return (
    <section className={cn('flex min-w-0 flex-col gap-2 p-4', CARD)} aria-label={title ?? t('charts.table')} data-testid="data-table-tile">
      <div className="flex items-center justify-between gap-2">
        {title && <h3 className={cn('!m-0 !text-label-lg font-semibold text-[var(--art-ink)]', TITLE_FONT)}>{title}</h3>}
        <button
          type="button"
          onClick={() => downloadBytes(csvFileText(toCsv(table, separatorOf(navigator.language))), `${fileStem(title ?? 'table', 'table')}.csv`, 'text/csv')}
          className="ml-auto inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-label-sm text-[var(--art-ink-muted)] hover:bg-fill-hover hover:text-[var(--art-ink)]"
        >
          <Download aria-hidden className="size-3.5" />
          {t('charts.downloadCsv')}
        </button>
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full border-collapse text-label-sm">
          <thead className="sticky top-0 bg-[var(--art-paper)]">
            <tr>
              {table.columns.map((c, i) => (
                <th key={i} scope="col" className={cn('border-b border-[var(--art-rule)] px-2 py-1.5 font-medium text-[var(--art-ink-muted)]', numeric[i] ? 'text-right' : 'text-left')}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((v, c) => (
                  <td key={c} className={cn('border-b border-[var(--art-rule)] px-2 py-1.5 text-[var(--art-ink)]', typeof v === 'number' && 'text-right tabular-nums')}>
                    {typeof v === 'number' ? v.toLocaleString(shownLocale('en-US')) : v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {provenance && <SourceLine tiles={[provenance]} />}
    </section>
  )
}

export function DataArtifactRenderer({ content, title, scheme: fixedScheme, brandColors, findings, store, className }: DataArtifactRendererProps) {
  const { t } = useTranslation()
  const documentScheme = useDocumentScheme()
  const scheme = fixedScheme ?? documentScheme
  const { data, error } = useCompiled(content, title, store)
  useArtifactTheme()
  const look = React.useMemo(() => dashboardLook(data?.style, scheme, brandColors ?? [], data?.brand), [data?.style, data?.brand, scheme, brandColors])
  React.useEffect(() => ensureDashboardFonts(look), [look])
  const palette = React.useMemo(() => look?.palette ?? chartPalette(scheme, brandColors ?? []), [look, scheme, brandColors])

  if (!data) {
    return (
      <div role="alert" data-art-theme={scheme} className={cn('rounded-md border border-[var(--art-danger)] bg-[var(--art-danger-soft)] p-3 text-copy text-[var(--art-danger)]', className)}>
        {t('charts.invalid', { message: error })}
      </div>
    )
  }

  const shared = sharedProvenance(data.tiles)
  // A style, a brand or a header field gives the dashboard its band; otherwise the viewer's title is enough
  const band = Boolean(data.style || data.brand || data.header)
  return (
    <div
      className={cn('flex flex-col gap-4 bg-[var(--art-well)] p-4 text-[var(--art-ink)] sm:p-5', className)}
      style={look?.vars}
      data-art-theme={scheme}
      data-style={data.style}
      data-brand={look?.brand ?? (data.brand ? '' : undefined)}
      data-testid="data-artifact"
      aria-label={data.title}
      role="region"
    >
      {band ? <HeaderBand data={data} /> : data.description && <p className="m-0 max-w-[68ch] text-copy text-[var(--art-ink-muted)]" data-testid="data-description">{data.description}</p>}
      {dashboardRows(data.tiles).map((row, r) => {
        const first = row[0]!
        if (first.kind === 'kpi') {
          return <KpiRow key={r} tiles={row as KpiTile[]} showSource={!shared} />
        }
        if (first.kind === 'chart') {
          return (
            <figure key={r} className={cn('m-0 flex min-w-0 flex-col gap-3 p-4', CARD)} data-testid="data-chart-tile" data-tile-id={first.id}>
              <figcaption className="flex flex-col gap-0.5">
                {first.spec.title && <span className={cn('text-label-lg font-semibold text-[var(--art-ink)]', TITLE_FONT)}>{first.spec.title}</span>}
                {first.spec.takeaway && <span className="text-label text-[var(--art-ink-muted)]">{first.spec.takeaway}</span>}
              </figcaption>
              <ArtifactChart spec={first.spec} scheme={scheme} palette={palette} paper={look?.paper ?? CHART_PAPER[scheme]} ink={look?.ink} {...(look?.chartFont && { fontFamily: look.chartFont })} />
              {!shared && <SourceLine tiles={[first]} />}
            </figure>
          )
        }
        return (
          <TableCard key={r} title={first.kind === 'table' ? first.title : undefined} table={first.kind === 'table' ? first.table : { columns: [], rows: [] }} provenance={shared ? undefined : first} />
        )
      })}
      {shared && <SourceLine tiles={[shared]} />}
      {findings && findings.length > 0 && (
        <section aria-label={t('charts.dashboardCheck')} className="rounded-md border border-[var(--art-rule)] bg-[var(--art-paper)] p-3" data-testid="dashboard-findings">
          <h3 className="!mt-0 !mb-1 text-label-sm text-[var(--art-ink-muted)]">{t('charts.dashboardCheck')}</h3>
          <ul className="flex flex-col gap-1 text-copy text-[var(--art-ink-muted)]">
            {findings.map((f, i) => (
              <li key={i} data-rule={f.rule}>
                {f.message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
