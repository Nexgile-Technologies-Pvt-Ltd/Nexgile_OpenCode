/**
 * The rows of a set (OLD-8). Of made-up rows it shows first what they test, as the rule counts it ("61 days", not the date), and what
 * should happen; all columns stand one press away. Other sets show their columns. Rows can be chosen for a test case, also on several
 * pages of a large table.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_DATA_LIMITS, type TestDataCase, type TestDataRow, type TestDataRows, type TestDataSetDetail } from '@nexgile/platform-client'
import { Download } from 'lucide-react'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { platform } from '../../../shell/platform'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_PANEL } from '../../components/specs-styles'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useSendOf } from '../../hooks/use-send'
import { caseText, dataProblem, readColumns, type DataProblem } from './model'
import { Chip, type ChipTone } from './parts'

const PAGE = 50
const HEAD = 'px-3 py-2 text-start font-medium whitespace-nowrap'
const CELL = 'px-3 py-2 align-top'
const OUTCOME_TONES: Readonly<Record<TestDataCase['outcome'], ChipTone>> = { then: 'accent', otherwise: 'neutral', unless: 'wait', unknown: 'wait' }

/** A file of the platform goes to the person's disk under the name that the platform gives it. */
export function useDataDownload(onStale: () => void) {
  const { busy, problem, send } = useSendOf<DataProblem>(dataProblem, onStale)
  return {
    busy,
    problem,
    save: (get: () => Promise<{ blob(): Promise<Blob>; headers: Headers }>, fallback: string) =>
      void send(async () => {
        const answer = await get()
        saveBlobAs(await answer.blob(), fileNameOf(answer.headers.get('content-disposition')) ?? fallback)
      }),
  }
}

/** `attachment; filename="…"; filename*=UTF-8''…`: the second one has every letter. */
export function fileNameOf(header: string | null): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded)
    } catch {
      // the plain name is there too
    }
  }
  return /filename="([^"]+)"/i.exec(header ?? '')?.[1] ?? null
}

export interface RowsTableProps {
  rows: TestDataRows
  /** `tests`: what each row is there for; `all`: the columns of the table. */
  view: 'tests' | 'all'
  chosen: ReadonlySet<number>
  /** Null when nothing can be chosen. */
  onChoose: ((numbers: readonly number[], isOn: boolean) => void) | null
  label: string
  /** The column that holds the ids of the rows; the first one when nobody says. */
  idAt?: number
}

/** One page of a table, apart from the requests. */
export function RowsTable({ rows, view, chosen, onChoose, label, idAt = 0 }: RowsTableProps) {
  const { t } = useTranslation()
  const { table, items } = rows
  const reads = readColumns(items)
  const related = [...new Set(items.flatMap((r) => r.case?.related?.map((one) => one.table) ?? []))]
  const isAll = items.length > 0 && items.every((r) => chosen.has(r.number))
  const cells = (row: TestDataRow) => {
    if (view === 'all') return row.cells.map((cell, i) => (i === idAt ? <RowName key={i} name={cell} /> : <td key={i} className={`${CELL} max-w-80 wrap-anywhere`}>{cell === '' ? <Empty /> : <bdi>{cell}</bdi>}</td>))
    const own = row.case
    return (
      <>
        <RowName name={row.cells[idAt] ?? ''} />
        {reads.map(({ key, column, since }) => {
          const read = own?.reads.find((r) => r.column === column && r.since === since)
          return <td key={key} className={`${CELL} whitespace-nowrap`}>{read === undefined ? null : read.value === null || read.value === '' ? <Empty /> : <bdi>{read.value}</bdi>}</td>
        })}
        {related.map((name) => {
          const one = own?.related?.find((r) => r.table === name)
          return <td key={`of ${name}`} className={`${CELL} whitespace-nowrap text-secondary`}>{one && (one.rows === 0 ? t('specs.tests.data.table.relatedNone') : t('specs.tests.data.table.related', { count: one.rows, rows: formatNumber(one.rows) }))}</td>
        })}
        <td className={`${CELL} min-w-48 wrap-anywhere`}>{own ? caseText(t, own) : <span className="text-secondary">{t('specs.tests.data.case.none')}</span>}</td>
        <td className="px-3 py-1.5 align-top">{own && <Chip tone={OUTCOME_TONES[own.outcome]} data={own.outcome}>{own.expected ?? t('specs.tests.data.case.unknown')}</Chip>}</td>
      </>
    )
  }
  return (
    // a region that scrolls can be reached with the keyboard
    <div className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={label} tabIndex={0} data-rows-region="">
      <table className="w-full border-collapse text-label-sm" data-rows={items.length} data-rows-view={view}>
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            {onChoose && (
              <th scope="col" className="w-10 ps-3">
                <label className="flex min-h-8 items-center pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent" checked={isAll} aria-label={t('specs.tests.data.table.chooseAll')} onChange={() => onChoose(items.map((r) => r.number), !isAll)} data-choose-all="" /></label>
              </th>
            )}
            {view === 'all' ? (
              table.columns.map((name, i) => <th key={i} scope="col" className={HEAD}><bdi>{name}</bdi></th>)
            ) : (
              <>
                <th scope="col" className={HEAD}><bdi>{table.columns[idAt]}</bdi></th>
                {reads.map(({ key, column, since }) => <th key={key} scope="col" className={HEAD}>{since === null ? <bdi>{column}</bdi> : t(since === 'days' ? 'specs.tests.data.table.days' : 'specs.tests.data.table.years', { column })}</th>)}
                {related.map((name) => <th key={`of ${name}`} scope="col" className={HEAD}><bdi>{name}</bdi></th>)}
                <th scope="col" className={HEAD}>{t('specs.tests.data.table.tests')}</th>
                <th scope="col" className={HEAD}>{t('specs.tests.data.table.happens')}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.number} className={`border-b border-border last:border-b-0 ${chosen.has(row.number) ? 'bg-accent-tint' : ''}`} data-row={row.number}>
              {onChoose && (
                <td className="ps-3 align-top">
                  <label className="flex min-h-9 items-center pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent" checked={chosen.has(row.number)} aria-label={t('specs.tests.data.table.choose', { row: row.cells[idAt] || String(row.number + 1) })} onChange={(event) => onChoose([row.number], event.target.checked)} data-choose={row.number} /></label>
                </td>
              )}
              {cells(row)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const RowName = ({ name }: { name: string }) => <th scope="row" className={`${CELL} text-start font-semibold whitespace-nowrap`}><bdi>{name}</bdi></th>

function Empty() {
  const { t } = useTranslation()
  return <span className="text-secondary italic">{t('specs.tests.data.table.empty')}</span>
}

/** Where a table of made-up rows has its ids. */
export const idColumn = (set: Pick<TestDataSetDetail, 'plan'>, table: number): number => Math.max(0, set.plan?.tables[table]?.columns.findIndex((c) => c.type === 'id') ?? 0)

type Rows = { status: 'loading' } | { status: 'ready'; rows: TestDataRows } | { status: 'error'; problem: DataProblem }

export interface RowsOfSetProps {
  orgId: string
  set: TestDataSetDetail
  client: SpecsClient
  /** The table that is open, by its place. */
  table: number
  onTable(table: number): void
  chosen: ReadonlySet<number>
  onChosen(chosen: ReadonlySet<number>): void
  onRows(rows: readonly TestDataRow[]): void
  mayChoose: boolean
  onStale(): void
  /** The buttons below the rows. */
  children?: React.ReactNode
}

export function RowsOfSet({ orgId, set, client, table, onTable, chosen, onChosen, onRows, mayChoose, onStale, children }: RowsOfSetProps) {
  const { t } = useTranslation()
  const id = useId()
  const [from, setFrom] = useState(0)
  const [view, setView] = useState<'tests' | 'all'>('tests')
  const [state, setState] = useState<Rows>({ status: 'loading' })
  const reads = useRef(0)
  const latest = useRef({ onRows, onStale })
  latest.current = { onRows, onStale }
  const own = set.tables[table]
  // the address of the set's rows: another version of a draft has other rows
  const read = useCallback(async () => {
    const mine = ++reads.current
    setState((now) => (now.status === 'ready' ? now : { status: 'loading' }))
    try {
      const rows = await client.call('specs.testData.rows', { params: { orgId, setId: set.id, table }, query: { from, limit: PAGE } })
      if (mine !== reads.current) return
      setState({ status: 'ready', rows })
      latest.current.onRows(rows.items)
    } catch (error) {
      if (mine !== reads.current) return
      const problem = dataProblem(error)
      setState({ status: 'error', problem })
      if (problem.gone || problem.stale) latest.current.onStale()
    }
  }, [client, from, orgId, set.id, table])
  const { version } = set
  useEffect(() => {
    void read()
    return () => {
      reads.current += 1
    }
  }, [read, version])
  const files = useDataDownload(onStale)
  if (!own) return null

  const rules = set.plan?.rules.filter((r) => r.table.toLowerCase() === own.name.toLowerCase()) ?? []
  const hasCases = state.status === 'ready' && state.rows.items.some((r) => r.case !== null)
  const shownView = hasCases ? view : 'all'
  const rule = rules.length === 1 ? (rules[0]!.ref ?? null) : null
  const title = rule ? t('specs.tests.data.rows.forRule', { count: own.rows, rows: formatNumber(own.rows), table: own.name, rule }) : t('specs.tests.data.rows.title', { count: own.rows, rows: formatNumber(own.rows), table: own.name })
  const download = (format: 'csv' | 'sql') =>
    files.save(() => platform.download('specs.testData.download', { params: { orgId, setId: set.id }, query: format === 'csv' ? { format, table } : { format } }), `test-data.${format}`)
  const choose = (numbers: readonly number[], isOn: boolean) => {
    const next = new Set(chosen)
    for (const n of numbers) if (isOn) next.add(n)
      else next.delete(n)
    onChosen(next)
  }
  const last = Math.min(from + PAGE, own.rows)
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-rows-of-set={own.name}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-title`} className="min-w-0 text-label-lg font-semibold wrap-anywhere">{title}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {set.seed && <p className="text-label-sm text-secondary" data-seed={set.seed}>{t('specs.tests.data.rows.seed', { seed: set.seed })}</p>}
          <SecondaryButton className="h-8 gap-1.5 !px-3 text-label-sm pointer-coarse:min-h-11" disabled={files.busy} onClick={() => download('csv')} aria-label={t('specs.tests.data.rows.csvLabel', { table: own.name })} data-download="csv"><Download aria-hidden="true" className="size-4" />{t('specs.tests.data.rows.csv')}</SecondaryButton>
          <SecondaryButton className="h-8 !px-3 text-label-sm pointer-coarse:min-h-11" disabled={files.busy} onClick={() => download('sql')} aria-label={t('specs.tests.data.rows.sqlLabel')} data-download="sql">{t('specs.tests.data.rows.sql')}</SecondaryButton>
        </div>
      </div>
      <SpecsProblemNotice problem={files.problem} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 empty:hidden">
        {set.tables.length > 1 && (
          <div role="group" aria-label={t('specs.tests.data.rows.tables')} data-specs-segments="compact" className="flex min-w-0 flex-wrap items-center gap-0.5 border border-border bg-sunken">
            {set.tables.map((one, i) => (
              <button key={i} type="button" aria-pressed={i === table} className={`min-h-8 min-w-0 px-2.5 text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 ${i === table ? 'bg-raised font-medium shadow-lift-1' : 'text-secondary hover:text-foreground'}`} onClick={() => { setFrom(0); setState({ status: 'loading' }); onTable(i) }} data-table={one.name}>
                <bdi>{one.name}</bdi> {formatNumber(one.rows)}
              </button>
            ))}
          </div>
        )}
        {hasCases && (
          <label className="flex min-h-8 items-center gap-2 text-label-sm pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 accent-accent" checked={view === 'all'} onChange={(event) => setView(event.target.checked ? 'all' : 'tests')} data-all-columns="" />
            {t('specs.tests.data.rows.allColumns')}
          </label>
        )}
      </div>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.tests.data.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={state.problem} onRetry={() => void read()} />}
      {state.status === 'ready' && <RowsTable rows={state.rows} view={shownView} chosen={chosen} onChoose={mayChoose ? choose : null} label={title} idAt={idColumn(set, table)} />}
      {own.rows > PAGE && (
        <nav aria-label={t('specs.tests.data.rows.pages')} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          <SecondaryButton className="h-8 !px-3 text-label-sm pointer-coarse:min-h-11" disabled={from === 0} onClick={() => setFrom(Math.max(0, from - PAGE))} data-rows-before="">{t('specs.tests.data.rows.before')}</SecondaryButton>
          <SecondaryButton className="h-8 !px-3 text-label-sm pointer-coarse:min-h-11" disabled={last >= own.rows} onClick={() => setFrom(from + PAGE)} data-rows-after="">{t('specs.tests.data.rows.after')}</SecondaryButton>
          <span role="status">{t('specs.tests.data.rows.range', { from: formatNumber(from + 1), to: formatNumber(last), rows: formatNumber(own.rows) })}</span>
        </nav>
      )}
      {chosen.size > TEST_DATA_LIMITS.caseRows && <p className="text-label-sm text-destructive" role="alert">{t('specs.tests.data.use.tooManyRows', { max: TEST_DATA_LIMITS.caseRows })}</p>}
      {children}
    </section>
  )
}
