/**
 * JSY-5: **Take over history from a table**, on a project's History page: one CSV or Excel file with the earlier versions and
 * approvals of many documents. The person chooses the file, sees what each row would become and what is wrong with the
 * rows that cannot be taken over, and then takes over the others at once. A file that changed in between is read again
 * first. Shown to people who may restore versions while `specs.past_versions` is on.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PAST_VERSION_LIMITS, type PastVersionRowProblem, type PastVersionTable, type PastVersionTableRow, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import { SpecsProblemNotice } from '../components/parts'
import { projectAllows } from '../permissions'
import type { FileChoice } from '../sources/choices'
import type { SpecsProblem } from '../specs-errors'
import { factWords, PAST_VERSIONS_FLAG, pastVersionProblem, titleOf } from './model'
import { useDays, type PastVersionsClient } from './PastVersions'
import { FileChoiceList } from './TakeOverDialog'

/** The first row of a table that has every column (platform-api `specs/past-versions/table.ts`). */
const COLUMNS = 'document,version,date,author,approved by,approved on,meaning,link'

export const ROW_PROBLEM_KEYS: Readonly<Record<PastVersionRowProblem, string>> = {
  document_missing: 'specs.pastVersions.table.problem.documentMissing',
  document_unknown: 'specs.pastVersions.table.problem.documentUnknown',
  document_ambiguous: 'specs.pastVersions.table.problem.documentAmbiguous',
  day_missing: 'specs.pastVersions.table.problem.dayMissing',
  day_unreadable: 'specs.pastVersions.table.problem.dayUnreadable',
  day_too_new: 'specs.pastVersions.table.problem.dayTooNew',
  nothing_said: 'specs.pastVersions.table.problem.nothingSaid',
  too_long: 'specs.pastVersions.table.problem.tooLong',
  link_invalid: 'specs.pastVersions.table.problem.linkInvalid',
  too_many: 'specs.pastVersions.table.problem.tooMany',
}

/** A table by its name, or a file whose name does not say what it is. */
export const isTable = ({ name }: { name: string }): boolean => /\.(?:csv|tsv|txt|xls[xm])$/i.test(name) || !/\.\w{2,5}$/.test(name)

/** The most rows drawn of each list; the counts are of all. */
export const ROWS_SHOWN = 100

/** Taking over what a table says about earlier versions: whether this person may, what opens it, and the window. */
export function usePastVersionTable({ client, orgId, project }: { client: PastVersionsClient; orgId: string; project: Pick<SpecProjectDetail, 'id' | 'allowed'> }): { may: boolean; open(): void; dialog: ReactNode } {
  const on = useFlag(PAST_VERSIONS_FLAG, orgId)
  const [isOpen, setOpen] = useState(false)
  const may = on && projectAllows(project, 'version.restore')
  return { may, open: () => setOpen(true), dialog: may && isOpen && <TableDialog client={client} orgId={orgId} projectId={project.id} onClose={() => setOpen(false)} /> }
}

/** What a row says, in the words an entry will have. */
function RowWords({ row }: { row: PastVersionTableRow }) {
  const { t } = useTranslation()
  const { day } = useDays()
  const title = titleOf(row)
  return <>{[t(title.key, title.values), ...factWords({ ...row, origin: 'table', namesLeftOut: false }, day).map((w) => t(w.key, w.values))].join(' · ')}</>
}

/** The rows that would be taken over, and those that would not with the reason. */
export function TableRows({ table }: { table: PastVersionTable }) {
  const { t } = useTranslation()
  const fresh = table.rows.filter((r) => r.state === 'new')
  const wrong = table.rows.filter((r) => r.state === 'problem')
  const more = (n: number) => n > ROWS_SHOWN && <p className="text-label-sm text-foreground/70">{t('specs.pastVersions.table.moreRows', { count: n - ROWS_SHOWN })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-4" data-past-table-rows={table.rows.length}>
      {table.ignored.length > 0 && <Notice tone="info">{t('specs.pastVersions.table.ignored', { count: table.ignored.length, names: table.ignored.join(', ') })}</Notice>}
      {wrong.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="past-table-wrong">
          <h3 id="past-table-wrong" className="text-label font-medium">{t('specs.pastVersions.table.wrong', { count: wrong.length })}</h3>
          <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {wrong.slice(0, ROWS_SHOWN).map((row) => (
              <li key={row.row} className="min-w-0 break-words" data-past-table-problem={row.problem ?? ''}>
                {t('specs.pastVersions.table.row', { row: row.row, document: row.document || t('specs.pastVersions.table.noName') })} {t(ROW_PROBLEM_KEYS[row.problem!], { column: row.column ?? '' })}
              </li>
            ))}
          </ul>
          {more(wrong.length)}
        </section>
      )}
      {table.counts.already > 0 && <p className="text-label-sm" data-past-table-already="">{t('specs.pastVersions.table.already', { count: table.counts.already })}</p>}
      {fresh.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="past-table-new">
          <h3 id="past-table-new" className="text-label font-medium">{t('specs.pastVersions.table.new', { count: fresh.length })}</h3>
          <ul className="flex min-w-0 flex-col gap-2 text-label-sm">
            {fresh.slice(0, ROWS_SHOWN).map((row) => (
              <li key={row.row} className="flex min-w-0 flex-col" data-past-table-new={row.row}>
                <span className="min-w-0 break-words font-medium" dir="auto">{row.documentTitle}</span>
                <span className="min-w-0 break-words text-foreground/70"><RowWords row={row} /></span>
              </li>
            ))}
          </ul>
          {more(fresh.length)}
        </section>
      )}
    </div>
  )
}

export function TableDialog({ client, orgId, projectId, onClose }: { client: PastVersionsClient; orgId: string; projectId: string; onClose(): void }) {
  const { t } = useTranslation()
  const [file, setFile] = useState<FileChoice | null>(null)
  const [table, setTable] = useState<PastVersionTable | null>(null)
  const [withoutNames, setWithoutNames] = useState(false)
  const [taken, setTaken] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const working = useRef(false)

  async function send(confirm: string | null) {
    if (!file || working.current) return
    working.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.pastVersions.table', { params: { orgId, projectId }, body: { fileId: file.id, ...(confirm ? { confirm, withoutNames } : {}) } })
      setTable(confirm ? null : answer)
      setTaken(confirm ? answer.taken : null)
    } catch (error) {
      setProblem(pastVersionProblem(error))
      // the file is not what the person looked at any more
      if (confirm) setTable(null)
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="past-versions-table"
      title={t('specs.pastVersions.table.title')}
      description={
        <>
          <p>{t('specs.pastVersions.table.about')}</p>
          <p>{t('specs.pastVersions.table.columns', { rows: formatNumber(PAST_VERSION_LIMITS.tableRows) })}</p>
        </>
      }
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} data-past-table-close="">{t('specs.pastVersions.dialog.close')}</SecondaryButton>
          {table && table.counts.new > 0 ? (
            <PrimaryButton onClick={() => void send(table.sha256)} disabled={busy} data-past-table-take={table.counts.new}>{t('specs.pastVersions.review.takeAll', { count: table.counts.new })}</PrimaryButton>
          ) : (
            <PrimaryButton onClick={() => void send(null)} disabled={busy || !file} data-past-table-read="">{t(busy ? 'specs.pastVersions.table.reading' : 'specs.pastVersions.table.read')}</PrimaryButton>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <code className="block min-w-0 break-words rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" dir="ltr">{COLUMNS}</code>
        <p role="status" className={taken !== null || table ? 'text-label-sm' : 'sr-only'} data-past-table-said="">
          {taken !== null ? t('specs.pastVersions.taken', { count: taken }) : table ? t('specs.pastVersions.table.summary', { rows: table.counts.new, documents: table.counts.documents }) : ''}
        </p>
        <SpecsProblemNotice problem={problem} />
        <FileChoiceList
          client={client}
          orgId={orgId}
          projectId={projectId}
          accept={isTable}
          chosen={file}
          empty={t('specs.sources.add.noFiles')}
          fault={null}
          onChoose={(next) => {
            setFile(next)
            setTable(null)
            setTaken(null)
            setProblem(null)
          }}
        />
        {table && (
          <>
            {table.counts.new > 0 && (
              <label className="flex w-fit items-start gap-2 text-label-sm">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={withoutNames} onChange={(e) => setWithoutNames(e.target.checked)} disabled={busy} data-past-without-names="" />
                <span className="flex flex-col">
                  {t('specs.pastVersions.review.withoutNames')}
                  <span className="text-foreground/70">{t('specs.pastVersions.review.withoutNamesHint')}</span>
                </span>
              </label>
            )}
            <TableRows table={table} />
          </>
        )}
      </div>
    </SettingsDialog>
  )
}
