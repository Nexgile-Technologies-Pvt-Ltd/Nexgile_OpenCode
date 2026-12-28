/**
 * The rows that a test case uses (OLD-8, docs/specs/test-data.md), on the page of the case and beside its steps in a run, where a person
 * needs them: each table with its rows, and the files to load into the system that is tested. Whoever writes tests takes a table away
 * here, and finds more on the page Test data.
 *
 * In a run it says nothing while the case names no rows; the page shows nothing of it on the old screens.
 */
import { useCallback, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { TestCaseData } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { Download, TableProperties } from 'lucide-react'
import { LoadingStatus } from '../../../shell/LoadingState'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { useFlag } from '../../../shell/flags'
import { platform } from '../../../shell/platform'
import { ShellLink, SpecsProblemNotice } from '../../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../../components/specs-styles'
import { useQuietRead } from '../../feature-rules/useQuietRead'
import { useNewScreens } from '../../hooks/useNewScreens'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useSendOf } from '../../hooks/use-send'
import { testDataPath, testDataSetPath } from '../../paths'
import { dataBody, dataProblem, isReal, TEST_DATA_FLAG, type DataProblem } from './model'
import { RealDataNote, THUMB } from './parts'
import { RowsTable, useDataDownload } from './RowsOfSet'

const SMALL = `h-8 gap-1.5 !px-3 text-label-sm ${THUMB}`

export interface CaseTestDataViewProps {
  data: TestCaseData
  at: { orgSlug: string; projectKey: string }
  /** `case`: the page of the case; `run`: beside the steps of a run. */
  place: 'case' | 'run'
  mayChange: boolean
  busy: boolean
  problem: DataProblem | null
  onRemove(index: number): void
  onDownload(format: 'csv' | 'sql', index?: number): void
}

/** The section, apart from the requests (unit tests render it with `react-dom/server`). */
export function CaseTestDataView({ data, at, place, mayChange, busy, problem, onRemove, onDownload }: CaseTestDataViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const Heading = place === 'case' ? 'h2' : 'h3'
  const { items } = data
  const reals = items.filter(isReal)
  // the first day on which one of them is gone
  const until = reals.map((i) => i.keepUntil).filter((day) => day !== null).sort()[0] ?? null
  return (
    <section aria-labelledby={`${id}-h`} className={place === 'case' ? `${SPECS_PANEL} case-panel flex min-w-0 flex-col gap-3` : 'flex min-w-0 flex-col gap-3'} data-case-test-data={items.length} aria-busy={busy}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <Heading id={`${id}-h`} className={`flex min-w-0 items-center gap-2 font-semibold ${place === 'case' ? 'text-label-lg' : 'text-label'}`}>
          {place === 'case' && <TableProperties aria-hidden="true" className="size-4 shrink-0 text-accent" />}
          {t('specs.tests.data.title')}
        </Heading>
        {items.length > 0 && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onDownload('sql')} aria-label={t('specs.tests.data.rows.sqlLabel')} data-case-download="sql">{t('specs.tests.data.rows.sql')}</SecondaryButton>}
      </div>
      {reals.length > 0 && <RealDataNote keepUntil={until} />}
      {items.length === 0 && <p className="text-label-sm text-secondary">{t('specs.tests.data.ofCase.none')}</p>}
      {items.map((item, i) => (
        <div key={`${item.setId} ${item.table}`} className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-case-data={item.tableName}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 basis-48 wrap-anywhere">
              <span className="font-medium">{t('specs.tests.data.ofCase.rows', { count: item.rows.length, rows: formatNumber(item.rows.length), table: item.tableName })}</span>{' '}
              <span className="text-secondary">
                {t('specs.tests.data.ofCase.from')}{' '}
                <ShellLink href={testDataSetPath(at.orgSlug, at.projectKey, item.setId, `?table=${item.table}`)} className={SPECS_LINK}><span {...nameProps(item.setName, 120)} /></ShellLink>
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <SecondaryButton className={SMALL} disabled={busy} onClick={() => onDownload('csv', i)} aria-label={t('specs.tests.data.rows.csvLabel', { table: item.tableName })} data-case-download="csv"><Download aria-hidden="true" className="size-4" />{t('specs.tests.data.rows.csv')}</SecondaryButton>
              {mayChange && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onRemove(i)} aria-label={t('specs.tests.data.ofCase.remove', { table: item.tableName })} data-case-data-remove="">{t('specs.tests.data.ofCase.removeButton')}</SecondaryButton>}
            </div>
          </div>
          <RowsTable
            rows={{ table: { name: item.tableName, columns: item.columns, rows: item.rows.length }, items: item.rows, next: null }}
            view={item.rows.some((r) => r.case !== null) ? 'tests' : 'all'}
            chosen={NOTHING}
            onChoose={null}
            label={t('specs.tests.data.ofCase.rows', { count: item.rows.length, rows: formatNumber(item.rows.length), table: item.tableName })}
          />
        </div>
      ))}
      <SpecsProblemNotice problem={problem} />
      {mayChange && <ShellLink href={testDataPath(at.orgSlug, at.projectKey)} className={`flex w-fit items-center text-label-sm ${THUMB} ${SPECS_LINK}`} data-case-data-more="">{t(items.length === 0 ? 'specs.tests.data.ofCase.choose' : 'specs.tests.data.ofCase.more')}</ShellLink>}
    </section>
  )
}
const NOTHING: ReadonlySet<number> = new Set()

export interface CaseTestDataProps {
  orgId: string
  projectId: string
  caseId: string
  at: { orgSlug: string; projectKey: string }
  place: 'case' | 'run'
  client: SpecsClient
  onChanged?(): void
}

function CaseTestDataPanel({ orgId, projectId, caseId, at, place, client, onChanged }: CaseTestDataProps) {
  const { t } = useTranslation()
  const isOn = useFlag(TEST_DATA_FLAG, orgId)
  const params = { orgId, caseId }
  const read = useCallback(() => client.call('specs.testData.ofCase', { params: { orgId, caseId } }), [client, orgId, caseId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const again = useCallback(() => void reload(true), [reload])
  const { busy, problem, send } = useSendOf<DataProblem>(dataProblem, again)
  const files = useDataDownload(again)
  if (state.status === 'error') {
    const why = dataProblem(state.error)
    // the case of a run can be deleted meanwhile
    return why.gone ? null : <SpecsProblemNotice problem={why} onRetry={() => void reload(false)} />
  }
  if (state.status === 'loading') return place === 'case' ? <LoadingStatus>{t('specs.tests.data.loading')}</LoadingStatus> : null
  const data = state.value
  const mayChange = place === 'case' && data.mayWrite && isOn
  if (data.items.length === 0 && !mayChange) return null
  return (
    <CaseTestDataView
      data={data}
      at={at}
      place={place}
      mayChange={mayChange}
      busy={busy || files.busy}
      problem={problem ?? files.problem}
      onRemove={(index) =>
        void send(async () => {
          const was = dataBody(data.items)
          await client.call('specs.testData.setOfCase', { params, body: { items: was.filter((_, i) => i !== index), was } })
          await reload(true)
          // the pressed button is gone with its table
          focusSoon(() => document.querySelector<HTMLElement>('[data-case-data-more]'))
          onChanged?.()
        })
      }
      onDownload={(format, item) => files.save(() => platform.download('specs.testData.downloadOfCase', { params, query: format === 'csv' && item !== undefined ? { format, item } : { format } }), `test-data.${format}`)}
    />
  )
}

export function CaseTestData(props: CaseTestDataProps) {
  const isNew = useNewScreens()
  return isNew ? <CaseTestDataPanel key={`${props.orgId}:${props.caseId}`} {...props} /> : null
}
