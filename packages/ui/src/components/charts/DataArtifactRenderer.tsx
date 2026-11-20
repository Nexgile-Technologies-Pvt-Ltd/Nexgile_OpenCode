/**
 * DataArtifactRenderer (ART-34, #267): a `data` artifact's dashboard. KPI rows (at most four a row,
 * as the dashboard rule asks), chart cards (title, takeaway, the shared chart with hover, legend
 * toggles, View data and exports) and tables (CSV export). A new version, or points a refresh or
 * `write_artifact_data` appended, arrives as new `content` and redraws in place.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { cn } from '../../lib/utils'
import { downloadBytes } from '../canvas/canvas-export'
import { fileStem } from '../canvas/canvas-spec'
import { numericColumns, toCsv } from './chart-spec'
import { compileDataArtifact, dashboardRows, type CompiledDataArtifact, type CompiledTile, type DashboardFinding, type DataStoreSeries, type DataTable, type TileSource } from './data-artifact'
import { ArtifactChart } from './ArtifactChart'
import { kpiColumns, sharedProvenance } from './dashboard-layout'
import { useArtifactTheme } from '../artifacts/artifact-theme'
import { CHART_PAPER, chartPalette, type ChartScheme } from './chart-palette'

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
              {new Date(tile.asOf).toLocaleString(undefined, {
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

type KpiTile = Extract<CompiledTile, { kind: 'kpi' }>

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
          <div
            key={tile.id}
            role="listitem"
            className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] px-4 py-3.5 shadow-[var(--art-shadow-sm)]"
            // The last card of an uneven row takes what is left of it
            style={spare && i === tiles.length - 1 ? { gridColumn: `span ${columns - spare + 1}` } : undefined}
            data-testid="data-kpi"
            data-tile-id={tile.id}
          >
            <span className="truncate text-label-sm font-medium text-[var(--art-ink-muted)]" title={tile.label}>{tile.label}</span>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums text-[var(--art-ink)]">
              <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.01em]">{tile.value}</span>
              {tile.unit && <span className="text-label font-medium text-[var(--art-ink-muted)]">{tile.unit}</span>}
            </span>
            {(tile.delta || tile.note) && (
              <span className="text-label-sm text-[var(--art-ink-muted)]">
                {tile.delta && (
                  <span className={cn('mr-1.5 inline-flex items-center rounded-sm px-1.5 py-px font-medium tabular-nums', tile.tone === 'up' ? 'bg-[color-mix(in_srgb,var(--art-chart-6)_14%,transparent)] text-[var(--art-chart-6)]' : tile.tone === 'down' ? 'bg-[var(--art-danger-soft)] text-[var(--art-danger)]' : 'bg-[var(--art-well)] text-[var(--art-ink)]')}>
                    {tile.delta}
                  </span>
                )}
                {tile.note}
              </span>
            )}
          </div>
        ))}
      </div>
      {showSource && <SourceLine tiles={tiles} />}
    </div>
  )
}

function TableCard({ title, table, provenance }: { title?: string; table: DataTable; provenance?: TileSource }) {
  const { t } = useTranslation()
  const numeric = React.useMemo(() => numericColumns(table), [table])
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] p-4 shadow-[var(--art-shadow-sm)]" aria-label={title ?? t('charts.table')} data-testid="data-table-tile">
      <div className="flex items-center justify-between gap-2">
        {title && <h3 className="m-0 text-label-lg font-semibold text-[var(--art-ink)]">{title}</h3>}
        <button
          type="button"
          onClick={() => downloadBytes(toCsv(table), `${fileStem(title ?? 'table', 'table')}.csv`, 'text/csv')}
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
                    {typeof v === 'number' ? v.toLocaleString('en-US') : v}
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
  const palette = React.useMemo(() => chartPalette(scheme, brandColors ?? []), [scheme, brandColors])

  if (!data) {
    return (
      <div role="alert" data-art-theme={scheme} className={cn('rounded-md border border-[var(--art-danger)] bg-[var(--art-danger-soft)] p-3 text-copy text-[var(--art-danger)]', className)}>
        {t('charts.invalid', { message: error })}
      </div>
    )
  }

  const shared = sharedProvenance(data.tiles)
  return (
    <div className={cn('flex flex-col gap-4 bg-[var(--art-well)] p-4 text-[var(--art-ink)] sm:p-5', className)} data-art-theme={scheme} data-testid="data-artifact" aria-label={data.title} role="region">
      {data.description && <p className="m-0 max-w-[68ch] text-copy text-[var(--art-ink-muted)]" data-testid="data-description">{data.description}</p>}
      {dashboardRows(data.tiles).map((row, r) => {
        const first = row[0]!
        if (first.kind === 'kpi') {
          return <KpiRow key={r} tiles={row as KpiTile[]} showSource={!shared} />
        }
        if (first.kind === 'chart') {
          return (
            <figure key={r} className="m-0 flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] p-4 shadow-[var(--art-shadow-sm)]" data-testid="data-chart-tile" data-tile-id={first.id}>
              <figcaption className="flex flex-col gap-0.5">
                {first.spec.title && <span className="text-label-lg font-semibold text-[var(--art-ink)]">{first.spec.title}</span>}
                {first.spec.takeaway && <span className="text-label text-[var(--art-ink-muted)]">{first.spec.takeaway}</span>}
              </figcaption>
              <ArtifactChart spec={first.spec} scheme={scheme} palette={palette} paper={CHART_PAPER[scheme]} />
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
          <h3 className="mb-1 text-label-sm text-[var(--art-ink-muted)]">{t('charts.dashboardCheck')}</h3>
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
