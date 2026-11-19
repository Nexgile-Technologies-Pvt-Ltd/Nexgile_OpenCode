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
import { compileDataArtifact, dashboardRows, type CompiledDataArtifact, type DashboardFinding, type DataStoreSeries, type DataTable, type TileSource } from './data-artifact'
import { ArtifactChart } from './ArtifactChart'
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

function TableCard({ title, table, provenance }: { title?: string; table: DataTable; provenance?: TileSource }) {
  const { t } = useTranslation()
  const numeric = React.useMemo(() => numericColumns(table), [table])
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] p-4" aria-label={title ?? t('charts.table')} data-testid="data-table-tile">
      <div className="flex items-center justify-between gap-2">
        {title && <h3 className="m-0 text-label font-medium text-[var(--art-ink)]">{title}</h3>}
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
                <th key={i} scope="col" className={cn('border-b border-[var(--art-rule)] px-2 py-1 font-medium text-[var(--art-ink-muted)]', numeric[i] ? 'text-right' : 'text-left')}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((v, c) => (
                  <td key={c} className={cn('border-b border-[var(--art-rule)] px-2 py-1 text-[var(--art-ink)]', typeof v === 'number' && 'text-right tabular-nums')}>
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
      <div role="alert" data-art-theme={scheme} className={cn('rounded-md border border-[var(--art-danger)] bg-[var(--art-danger-soft)] p-3 text-body text-[var(--art-danger)]', className)}>
        {t('charts.invalid', { message: error })}
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col gap-4 bg-[var(--art-well)] text-[var(--art-ink)]', className)} data-art-theme={scheme} data-testid="data-artifact" aria-label={data.title} role="region">
      {data.description && <p className="text-body text-[var(--art-ink-muted)]">{data.description}</p>}
      {dashboardRows(data.tiles).map((row, r) => {
        const first = row[0]!
        if (first.kind === 'kpi') {
          return (
            <div key={r} className="flex flex-col gap-1.5">
              <div
                className="grid gap-3"
                // Up to four a row, fewer when the card is narrow
                style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9rem, 1fr))' }}
                role="list"
                aria-label={t('charts.kpis')}
              >
                {row.map(
                  tile =>
                    tile.kind === 'kpi' && (
                      <div
                        key={tile.id}
                        role="listitem"
                        className="flex flex-col gap-1 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] p-4"
                        data-testid="data-kpi"
                        data-tile-id={tile.id}
                      >
                        <span className="text-label-sm text-[var(--art-ink-muted)]">{tile.label}</span>
                        <span className="text-[28px] font-semibold leading-tight tabular-nums text-[var(--art-ink)]">
                          {tile.value}
                          {tile.unit && <span className="ml-1 text-label text-[var(--art-ink-muted)]">{tile.unit}</span>}
                        </span>
                        {(tile.delta || tile.note) && (
                          <span className={cn('text-label-sm', tile.tone === 'up' ? 'text-[var(--art-chart-6)]' : tile.tone === 'down' ? 'text-[var(--art-danger)]' : 'text-[var(--art-ink-muted)]')}>
                            {[tile.delta, tile.note].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                    ),
                )}
              </div>
              <SourceLine tiles={row} />
            </div>
          )
        }
        if (first.kind === 'chart') {
          return (
            <figure key={r} className="m-0 flex flex-col gap-2 rounded-lg border border-[var(--art-rule)] bg-[var(--art-paper)] p-4" data-testid="data-chart-tile" data-tile-id={first.id}>
              <figcaption className="flex flex-col gap-0.5">
                {first.spec.title && <span className="text-label font-medium text-[var(--art-ink)]">{first.spec.title}</span>}
                {first.spec.takeaway && <span className="text-label-sm text-[var(--art-ink-muted)]">{first.spec.takeaway}</span>}
              </figcaption>
              <ArtifactChart spec={first.spec} scheme={scheme} palette={palette} paper={CHART_PAPER[scheme]} />
              <SourceLine tiles={[first]} />
            </figure>
          )
        }
        return (
          <TableCard key={r} title={first.kind === 'table' ? first.title : undefined} table={first.kind === 'table' ? first.table : { columns: [], rows: [] }} provenance={first} />
        )
      })}
      {findings && findings.length > 0 && (
        <section aria-label={t('charts.dashboardCheck')} className="rounded-md border border-[var(--art-rule)] bg-[var(--art-paper)] p-3" data-testid="dashboard-findings">
          <h3 className="mb-1 text-label-sm text-[var(--art-ink-muted)]">{t('charts.dashboardCheck')}</h3>
          <ul className="flex flex-col gap-1 text-body text-[var(--art-ink-muted)]">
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
