/**
 * **Run with a script** (RUL-8), for a system without pages: the run's cases as a table, and what a script or a testing
 * tool found as a CSV file back. The dialog stays open after an import and says, row by row, what was refused and why;
 * the other rows are in the run. The same file sent again changes nothing (docs/specs/tests.md, "Run the cases with a
 * script").
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown, FileUp } from 'lucide-react'
import { RULE_TEST_LIMITS, type ImportedTestResults, type TestResultRowFault, type TestResultsFileFault } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { TABLE_ACCEPT, TABLE_FILE_KEYS, tableBody } from '../table-file'
import { testsProblem, type TestsProblem } from './errors'
import { TestsProblemNotice } from './parts'
import { exportFileName } from './runs-model'
import type { RunsClient } from './TestRunPage'

export const SCRIPT_GUIDE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/tests.md#run-the-cases-with-a-script'

const FILE_KEYS: Readonly<Record<TestResultsFileFault, string>> = {
  ...TABLE_FILE_KEYS,
  not_a_table: 'specs.tests.script.file.notATable',
  column_missing: 'specs.tests.script.file.columnMissing',
  column_twice: 'specs.tests.script.file.columnTwice',
  too_many_rows: 'specs.tests.script.file.tooManyRows',
}

export const ROW_KEYS: Readonly<Record<TestResultRowFault, string>> = {
  cells: 'specs.tests.script.row.cells',
  case_missing: 'specs.tests.script.row.caseMissing',
  case_unknown: 'specs.tests.script.row.caseUnknown',
  case_twice: 'specs.tests.script.row.caseTwice',
  result_unknown: 'specs.tests.script.row.resultUnknown',
  comment_missing: 'specs.tests.script.row.commentMissing',
  comment_too_long: 'specs.tests.script.row.commentTooLong',
  comment_secret: 'specs.tests.script.row.commentSecret',
  comment_personal_data: 'specs.tests.script.row.commentPersonalData',
  characters: 'specs.tests.script.row.characters',
  not_yours: 'specs.tests.script.row.notYours',
}

/** The first lines of a file, as the API reads them. */
const EXAMPLE = ['case,result,comment', 'TC-1,pass,', 'TC-2,fail,Shipping cost was 4.90 at 50.00'].join('\n')

/** Why a file was not read, or the sentence of any other failure. */
export function importProblem(error: unknown): TestsProblem {
  const reason = codeOf(error) === 'validation_failed' ? reasonOf(error) : undefined
  if (reason && Object.hasOwn(FILE_KEYS, reason)) return { key: FILE_KEYS[reason as TestResultsFileFault], values: { column: detailString(error, 'column') ?? '', max: formatNumber(RULE_TEST_LIMITS.importRows) } }
  return testsProblem(error)
}

/** What an import did: the counts, and each refused row with its reason. */
export function ImportedResults({ answer }: { answer: ImportedTestResults }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-script-imported={answer.recorded} data-script-refused={answer.refusedRows}>
      <Notice tone="info">
        <span role="status">
          {t('specs.tests.script.recorded', { count: answer.recorded, formatted: formatNumber(answer.recorded) })}
          {answer.unchanged > 0 && <> {t('specs.tests.script.unchanged', { count: answer.unchanged, formatted: formatNumber(answer.unchanged) })}</>}
          {answer.refusedRows > 0 && <> {t('specs.tests.script.refused', { count: answer.refusedRows, formatted: formatNumber(answer.refusedRows) })}</>}
        </span>
      </Notice>
      {answer.refused.length > 0 && (
        <>
          <h3 id={`${id}-refused`} className="text-label-sm font-semibold">{t('specs.tests.script.refusedTitle')}</h3>
          <ul className="flex max-h-60 min-w-0 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2 text-label-sm" aria-labelledby={`${id}-refused`} tabIndex={0}>
            {answer.refused.map((r) => (
              <li key={r.row} className="min-w-0 wrap-anywhere" data-script-refused-row={r.row} data-script-refused-why={r.reason}>
                <span className="font-medium">{r.case ? t('specs.tests.script.rowOf', { row: r.row, case: r.case }) : t('specs.tests.script.rowOnly', { row: r.row })}</span> {t(ROW_KEYS[r.reason])}
              </li>
            ))}
          </ul>
          {answer.refusedRows > answer.refused.length && (
            <p className="text-label-sm text-foreground/70">{t('specs.tests.script.refusedMore', { count: answer.refusedRows - answer.refused.length, formatted: formatNumber(answer.refusedRows - answer.refused.length) })}</p>
          )}
        </>
      )}
    </div>
  )
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col items-start gap-2">
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

export interface ScriptRunDialogProps {
  orgId: string
  runId: string
  client: RunsClient
  onClose(): void
  /** Results were recorded: the page reads the run again (the dialog stays with what was refused). */
  onImported(): void
}

export function ScriptRunDialog({ orgId, runId, client, onClose, onImported }: ScriptRunDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [fileFault, setFileFault] = useState<{ key: string; values?: Record<string, string> } | null>(null)
  const [busy, setBusy] = useState<'cases' | 'results' | null>(null)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [answer, setAnswer] = useState<ImportedTestResults | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  async function run(what: 'cases' | 'results', work: () => Promise<void>) {
    // one request for a double press, before the button turns off
    if (running.current) return
    running.current = true
    setBusy(what)
    setProblem(null)
    setFileFault(null)
    try {
      await work()
    } catch (error) {
      if (alive.current) setProblem(importProblem(error))
    } finally {
      running.current = false
      if (alive.current) setBusy(null)
    }
  }

  const takeCases = () =>
    run('cases', async () => {
      const res = await client.download('specs.testRuns.exportCases', { params: { orgId, runId } })
      saveBlobAs(await res.blob(), exportFileName(res.headers.get('content-disposition')))
    })

  const sendResults = () => {
    if (!file) {
      setFileFault({ key: 'specs.tests.script.fileMissing' })
      return
    }
    if (file.size === 0) {
      setFileFault({ key: 'specs.tableFile.empty' })
      return
    }
    if (file.size > RULE_TEST_LIMITS.importBytes) {
      setFileFault({ key: 'specs.tests.script.fileTooLarge', values: { max: formatBytes(RULE_TEST_LIMITS.importBytes) } })
      return
    }
    void run('results', async () => {
      let body: Awaited<ReturnType<typeof tableBody>>
      try {
        body = await tableBody(file)
      } catch {
        if (!alive.current) return
        setFile(null)
        setFileFault({ key: 'specs.project.errors.fileGone' })
        return
      }
      setAnswer(null)
      const done = await client.call('specs.testRuns.importResults', { params: { orgId, runId } }, { rawBody: body })
      if (!alive.current) return
      setAnswer(done)
      if (done.recorded > 0) onImported()
    })
  }

  return (
    <SettingsDialog
      name="script-run"
      title={t('specs.tests.script.title')}
      description={<p>{t('specs.tests.script.intro')}</p>}
      busy={busy !== null}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        sendResults()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t(answer ? 'specs.tests.script.close' : 'specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null} aria-disabled={busy !== null} data-script-import="">
            {t(busy === 'results' ? 'specs.tests.script.importing' : 'specs.tests.script.import')}
          </PrimaryButton>
        </>
      }
    >
      <Step title={t('specs.tests.script.casesTitle')}>
        <p className="text-label-sm text-foreground/70">{t('specs.tests.script.casesText')}</p>
        <SecondaryButton className="gap-2" onClick={() => void takeCases()} disabled={busy !== null} data-script-cases="">
          <FileDown aria-hidden="true" className="size-4 shrink-0" />
          {t(busy === 'cases' ? 'specs.tests.run.exportBusy' : 'specs.tests.script.cases')}
        </SecondaryButton>
      </Step>
      <Step title={t('specs.tests.script.resultsTitle')}>
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.script.resultsText')}</p>
        <pre className="max-w-full overflow-x-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm" tabIndex={0} role="region" aria-label={t('specs.tests.script.example')}>{EXAMPLE}</pre>
        <a href={SCRIPT_GUIDE_URL} target="_blank" rel="noreferrer noopener" className="text-label-sm underline underline-offset-2" data-script-guide="">{t('specs.tests.script.guide')}</a>
        <input
          ref={input}
          type="file"
          accept={TABLE_ACCEPT}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (!picked) return
            setFile(picked)
            setFileFault(null)
            setProblem(null)
            setAnswer(null)
          }}
          data-script-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={busy !== null} aria-describedby={`${id}-hint${fileFault ? ` ${id}-fault` : ''}`} data-script-choose="">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            {t(file ? 'specs.tests.script.chooseOther' : 'specs.tests.script.choose')}
          </SecondaryButton>
          <span className="min-w-0 text-label-sm wrap-anywhere" aria-live="polite" data-script-chosen="">{file ? `${file.name}, ${formatBytes(file.size)}` : ''}</span>
        </div>
        {fileFault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive" data-script-file-fault="">{t(fileFault.key, fileFault.values)}</p>}
      </Step>
      <TestsProblemNotice problem={problem} />
      {answer && <ImportedResults answer={answer} />}
    </SettingsDialog>
  )
}
