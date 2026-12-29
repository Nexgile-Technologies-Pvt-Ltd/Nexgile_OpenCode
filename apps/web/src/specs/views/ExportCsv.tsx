/**
 * WI-6: **Export CSV** on a project's table. It asks `specs.workItems.export` for the rows of the view as it is now
 * (its filters and sort, the columns shown in their order, the viewer's time zone for the phases that follow the
 * calendar) and saves the file the answer holds. While the file is made the button says so and cannot be pressed again;
 * a view over the export's limit says how many items it has and asks to narrow the filters; any other failure says so
 * with **Try again**.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, WorkItemTableColumn } from '@nexgile/platform-client'
import { Download } from 'lucide-react'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import { SpecsProblemNotice } from '../components/parts'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { spreadsheetQuery } from '../spreadsheet'
import { exportFileName, exportQuery, type ViewState } from './model/query-url'

export type ExportClient = Pick<PlatformClient, 'download'>

/** The words of a failed export: the limit with the view's count, else the Specs pages' own. */
export function exportProblem(error: unknown, locale = 'en'): SpecsProblem {
  if (codeOf(error) === 'limit_reached' && detailString(error, 'limit') === 'rows_per_export') {
    const format = (n: number | undefined) => formatNumber(n ?? 0, { locale })
    return { key: 'specs.views.export.tooMany', values: { total: format(detailNumber(error, 'count')), max: format(detailNumber(error, 'max')) } }
  }
  return specsProblem(error)
}

export interface CsvExportInput {
  client: ExportClient
  orgId: string
  project: { id: string; key: string }
  state: Pick<ViewState, 'filters' | 'sort'>
  columns: readonly WorkItemTableColumn[]
  /** Tests: where the file goes. */
  save?: (blob: Blob, fileName: string) => void
}

export type CsvExportStatus = { kind: 'idle' } | { kind: 'running' } | { kind: 'failed'; problem: SpecsProblem; retry: boolean }

/** The export's state and its start; `input` is read when it starts, so the file is the view as it is then. */
export function useCsvExport(input: CsvExportInput | null): { status: CsvExportStatus; run(): void; dismiss(): void } {
  const { i18n } = useTranslation()
  const [status, setStatus] = useState<CsvExportStatus>({ kind: 'idle' })
  const running = useRef(false)
  const latest = useRef(input)
  latest.current = input

  async function start() {
    const now = latest.current
    if (!now || running.current) return
    running.current = true
    setStatus({ kind: 'running' })
    try {
      const res = await now.client.download('specs.workItems.export', { params: { orgId: now.orgId, projectId: now.project.id }, query: { ...exportQuery(now.state, now.columns), ...spreadsheetQuery() } })
      ;(now.save ?? saveBlobAs)(await res.blob(), exportFileName(now.project.key))
      setStatus({ kind: 'idle' })
    } catch (error) {
      const problem = exportProblem(error, i18n.language)
      setStatus({ kind: 'failed', problem, retry: problem.key !== 'specs.views.export.tooMany' })
    } finally {
      running.current = false
    }
  }

  return { status, run: () => void start(), dismiss: () => setStatus({ kind: 'idle' }) }
}

/** **Export CSV**: "Exporting…" and not pressable while the file is made. */
export function ExportCsvButton({ status, onRun }: { status: CsvExportStatus; onRun(): void }) {
  const { t } = useTranslation()
  const running = status.kind === 'running'
  return (
    <SecondaryButton className="h-9 gap-2 !px-3 text-label-sm" onClick={onRun} disabled={running} aria-disabled={running} data-export-csv={running ? 'running' : ''}>
      <Download aria-hidden="true" className="size-4 shrink-0" />
      {running ? t('specs.views.export.running') : t('specs.views.export.button')}
    </SecondaryButton>
  )
}

/** Why the last export failed, under the page's heading, with **Try again** unless only narrower filters help. */
export function ExportCsvProblem({ status, onRetry }: { status: CsvExportStatus; onRetry(): void }) {
  if (status.kind !== 'failed') return null
  return (
    <div data-export-csv-problem={status.problem.key}>
      <SpecsProblemNotice problem={status.problem} {...(status.retry ? { onRetry } : {})} />
    </div>
  )
}
