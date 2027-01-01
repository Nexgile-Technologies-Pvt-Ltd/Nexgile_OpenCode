/**
 * The import of a log (IMP-4): a person picks the table that a gateway or a log system exported, the platform says which column
 * is what and what an import would do, and the person says what the log is called and which days it covers. A file with a
 * column of people, network addresses or secrets is refused with the names of the columns, before and after the button.
 *
 * The platform keeps no file, so each look sends it again; a change of the form asks for another look a moment later, and
 * only what was looked at can be imported. How to get the file from a log system stands in a guide that needs no sign-in.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { API_CALLER_LIMITS, API_LOG_COLUMNS, API_LOG_DATES, type ApiLogImport, type ImportApiLogQuery } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { guidePath } from '../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { bodyOf, canCheck, COLUMN_KEYS, dayWords, formFaults, formOf, importProblem, isRequired, limitWords, LOG_ACCEPT, LOG_FIELDS, PERSONAL_KEYS, proposalQuery, queryOf, todayOf, tooLarge, withColumn, type CallersProblem, type LogField, type LogForm, type Words } from './model'
import { FAULT, FIELD, HINT, LABEL, LINK } from './parts'

const L = API_CALLER_LIMITS
/** A look sends the whole file: not one for each letter of a name. */
const SETTLE_MS = 500

export interface ImportLogDialogProps {
  client: SpecsClient
  orgId: string
  documentId: string
  /** The logs that the API has: an import under the same name continues one. */
  names: readonly string[]
  /** The log is stored; the dialog stays open and says what it holds. */
  onImported(): void
  onClose(): void
}

export function ImportLogDialog({ client, orgId, documentId, names, onImported, onClose }: ImportLogDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState<LogForm | null>(null)
  /** What an import would do, and for which form that was said. */
  const [seen, setSeen] = useState<{ answer: ApiLogImport; form: LogForm } | null>(null)
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<CallersProblem | null>(null)
  const [pressed, setPressed] = useState(false)
  const [done, setDone] = useState<ApiLogImport | null>(null)
  /** The look that counts: an answer to an earlier one says nothing any more. */
  const look = useRef<{ aborter: AbortController | null; timer: ReturnType<typeof setTimeout> | null }>({ aborter: null, timer: null })
  const sending = useRef(false)
  const [today] = useState(() => todayOf(new Date(serverNow())))

  const stop = useCallback(() => {
    look.current.aborter?.abort()
    if (look.current.timer) clearTimeout(look.current.timer)
    look.current = { aborter: null, timer: null }
  }, [])
  useEffect(() => stop, [stop])

  const send = async (from: File, query: ImportApiLogQuery, signal?: AbortSignal) => client.call('specs.apiCallers.importLog', { params: { orgId, documentId }, query }, { rawBody: await bodyOf(from), ...(signal ? { signal } : {}) })

  /** Asks what an import would do; `then` is the form that the answer is for. */
  async function check(from: File, query: ImportApiLogQuery, then: (answer: ApiLogImport) => LogForm) {
    stop()
    const aborter = new AbortController()
    look.current.aborter = aborter
    setBusy('reading')
    setProblem(null)
    try {
      const answer = await send(from, query, aborter.signal)
      if (aborter.signal.aborted) return
      const next = then(answer)
      setForm(next)
      setSeen({ answer, form: next })
    } catch (error) {
      if (aborter.signal.aborted) return
      setProblem(importProblem(error))
    }
    setBusy(null)
  }

  function choose(picked: File) {
    stop()
    setSeen(null)
    setPressed(false)
    setBusy(null)
    if (picked.size > L.fileBytes) {
      setFile(null)
      setForm(null)
      return setProblem(tooLarge())
    }
    setFile(picked)
    // the name and the period that somebody wrote are for the next file too, which is often the same one made again
    const before = form
    setForm(null)
    void check(picked, proposalQuery(null), (answer) => formOf(answer, before))
  }

  function chooseSheet(sheet: string) {
    const next = { ...form!, sheet }
    setForm(next)
    void check(file!, proposalQuery(sheet), (answer) => formOf(answer, next))
  }

  function change(next: LogForm) {
    stop()
    setForm(next)
    setProblem(null)
    if (!canCheck(next)) return setBusy(null)
    setBusy('reading')
    look.current.timer = setTimeout(() => void check(file!, queryOf(next, true), () => next), SETTLE_MS)
  }

  const isSeen = seen !== null && seen.form === form
  const personal = seen?.answer.personal ?? []
  const faults = form && seen ? formFaults(form, seen.answer.days, today) : {}

  async function submit() {
    if (!file || !form || !seen || personal.length > 0 || sending.current) return
    setPressed(true)
    const first = LOG_FIELDS.find((field) => faults[field])
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    if (!isSeen || seen.answer.counts.matched === 0) return
    sending.current = true
    setBusy('importing')
    setProblem(null)
    try {
      setDone(await send(file, queryOf(form, false)))
      onImported()
    } catch (error) {
      setProblem(importProblem(error))
    }
    sending.current = false
    setBusy(null)
  }

  if (done) {
    return (
      // another step is another dialog: the focus goes to its start
      <SettingsDialog key="done" name="import-api-log" wide="lg" scrollBody title={t('specs.apiCallers.import.doneTitle')} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit" data-api-log-close="">{t('specs.apiCallers.import.close')}</PrimaryButton>}>
        <LogCounts answer={done} />
      </SettingsDialog>
    )
  }
  const off = busy === 'importing'
  return (
    <SettingsDialog
      key="form"
      name="import-api-log"
      wide="xl"
      scrollBody
      title={t('specs.apiCallers.import.title')}
      description={
        <>
          <p className="max-w-3xl">{t('specs.apiCallers.import.help')}</p>
          <p className="max-w-3xl">{t('specs.apiCallers.import.noPeople')}</p>
          <p><a href={guidePath('api-logs')} target="_blank" rel="noreferrer noopener" className={LINK} data-api-log-guide="">{t('specs.apiCallers.import.guide')}</a></p>
        </>
      }
      busy={off}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={off}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!form || busy !== null || personal.length > 0 || (isSeen && canCheck(form) && seen.answer.counts.matched === 0) || (problem !== null && !isSeen)} data-api-log-submit="">{t(off ? 'specs.apiCallers.import.importing' : 'specs.apiCallers.import.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className={LABEL}>{t('specs.apiCallers.import.file')}</p>
        <input
          ref={input}
          type="file"
          accept={LOG_ACCEPT}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (picked) choose(picked)
          }}
          data-api-log-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={off} aria-describedby={`${id}-file-hint`} data-api-log-choose="">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            {t(file ? 'specs.apiCallers.import.chooseOther' : 'specs.apiCallers.import.choose')}
          </SecondaryButton>
          {file && <span className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-api-log-chosen="">{file.name}</span>}
          {busy === 'reading' && <span aria-hidden="true" className={HINT} data-api-log-reading="">{t('specs.apiCallers.import.reading')}</span>}
          <span role="status" className="sr-only">{busy === 'reading' ? t('specs.apiCallers.import.reading') : ''}</span>
        </div>
        <p id={`${id}-file-hint`} className={HINT}>{t('specs.apiCallers.import.fileHint', limitWords())}</p>
      </div>
      {form && seen && (personal.length > 0
        ? <PersonalColumns columns={personal} />
        : (
            <>
              <LogFields id={id} form={form} answer={seen.answer} names={names} today={today} disabled={off} faults={pressed ? faults : { prefix: faults.prefix, dates: faults.dates }} onChange={change} onSheet={chooseSheet} />
              {/* what was said stays while the platform looks again */}
              {canCheck(form) && seen.answer.missing.length === 0 && <LogPreview answer={seen.answer} isCurrent={isSeen} />}
            </>
          ))}
      <SpecsProblemNotice problem={problem && { ...problem, field: undefined }} />
      {problem && file && !off && !isSeen && (
        <SecondaryButton className="self-start" onClick={() => (form ? change({ ...form }) : choose(file))} data-api-log-look-again="">{t('specs.apiCallers.import.lookAgain')}</SecondaryButton>
      )}
    </SettingsDialog>
  )
}

/** The columns that keep a file from being taken: the person takes them out where the file comes from. */
export function PersonalColumns({ columns }: { columns: ApiLogImport['personal'] }) {
  const { t } = useTranslation()
  return (
    <Notice>
      <div className="flex min-w-0 flex-col gap-1" data-api-log-personal={columns.map((c) => c.column).join(' ')}>
        <p className="font-medium">{t('specs.apiCallers.import.refused', { count: columns.length })}</p>
        <ul className="list-disc ps-5">
          {columns.map((c) => <li key={c.column} className="wrap-anywhere">{t(PERSONAL_KEYS[c.kind], { column: c.column })}</li>)}
        </ul>
        <p>{t('specs.apiCallers.import.takeOut')}</p>
      </div>
    </Notice>
  )
}

interface LogFieldsProps {
  id: string
  form: LogForm
  answer: ApiLogImport
  names: readonly string[]
  today: string
  disabled: boolean
  faults: Partial<Record<LogField, Words | undefined>>
  onChange(form: LogForm): void
  onSheet(sheet: string): void
}

/** What the log is, and which of its columns is what. */
export function LogFields({ id, form, answer, names, today, disabled, faults, onChange, onSheet }: LogFieldsProps) {
  const { t } = useTranslation()
  const { file, days } = answer
  const held = new Map(file.columns.map((c) => [c.name, c]))
  const fault = (field: LogField): string | null => (faults[field] ? t(faults[field].key, faults[field].values) : null)
  return (
    <>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <TextField id={`${id}-name`} label={t('specs.apiCallers.import.name')} hint={t('specs.apiCallers.import.nameHint')} error={fault('name')} value={form.name} maxLength={L.nameChars} list={names.length > 0 ? `${id}-names` : undefined} disabled={disabled} autoComplete="off" onChange={(event) => onChange({ ...form, name: event.target.value })} data-api-log-name="" />
          {names.length > 0 && <datalist id={`${id}-names`}>{names.map((name) => <option key={name} value={name} />)}</datalist>}
        </div>
        <TextField id={`${id}-from`} type="date" label={t('specs.apiCallers.import.from')} hint={t('specs.apiCallers.import.fromHint')} error={fault('from')} value={form.from} max={today} disabled={disabled} onChange={(event) => onChange({ ...form, from: event.target.value })} data-api-log-from="" />
        <TextField id={`${id}-to`} type="date" label={t('specs.apiCallers.import.to')} hint={days && days.order !== 'ambiguous' ? t('specs.apiCallers.import.toHint', { first: dayWords(days.first), last: dayWords(days.last) }) : undefined} error={fault('to')} value={form.to} max={today} disabled={disabled} onChange={(event) => onChange({ ...form, to: event.target.value })} data-api-log-to="" />
        {file.sheets.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-sheet`} className={LABEL}>{t('specs.tests.import.sheet')}</label>
            <select id={`${id}-sheet`} className={FIELD} value={form.sheet ?? ''} disabled={disabled} onChange={(event) => onSheet(event.target.value)} data-api-log-sheet="">
              {file.sheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{t('specs.tests.import.sheetRows', { count: sheet.rows, sheet: sheet.name, rows: formatNumber(sheet.rows) })}</option>)}
            </select>
          </div>
        )}
      </div>
      <fieldset className="flex min-w-0 flex-col gap-2" data-api-log-columns={file.columns.length}>
        <legend className={LABEL}>{t('specs.apiCallers.import.columns')}</legend>
        <p className={HINT}>{t('specs.apiCallers.import.columnsHint')}</p>
        <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          {API_LOG_COLUMNS.map((column) => {
            const chosen = form.columns[column]
            const samples = chosen === undefined ? [] : (held.get(chosen)?.samples ?? [])
            const wrong = fault(column)
            const says = [`${id}-${column}-hint`, samples.length > 0 ? `${id}-${column}-sample` : null, wrong ? `${id}-${column}-fault` : null].filter(Boolean).join(' ')
            return (
              <div key={column} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${column}`} className={LABEL}>{t(COLUMN_KEYS[column].name)}{!isRequired(column) && <span className="font-normal text-foreground/70"> {t('specs.apiCallers.import.optional')}</span>}</label>
                <select id={`${id}-${column}`} className={FIELD} value={chosen ?? ''} disabled={disabled} aria-describedby={says} aria-invalid={wrong ? true : undefined} onChange={(event) => onChange(withColumn(form, column, event.target.value))} data-api-log-column={column}>
                  <option value="">{t('specs.tests.import.notInFile')}</option>
                  {file.columns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
                <p id={`${id}-${column}-hint`} className={HINT}>{t(COLUMN_KEYS[column].hint)}</p>
                {samples.length > 0 && <p id={`${id}-${column}-sample`} className="line-clamp-2 min-w-0 text-label-sm text-foreground/70 wrap-anywhere"><bdi>{samples.join(' · ')}</bdi></p>}
                {wrong && <p id={`${id}-${column}-fault`} className={FAULT} data-api-log-fault={column}>{wrong}</p>}
              </div>
            )
          })}
        </div>
      </fieldset>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        {(days?.order === 'ambiguous' || form.dates !== null) && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-dates`} className={LABEL}>{t('specs.apiCallers.import.dates')}</label>
            <select id={`${id}-dates`} className={FIELD} value={form.dates ?? ''} disabled={disabled} aria-describedby={fault('dates') ? `${id}-dates-fault` : undefined} aria-invalid={fault('dates') ? true : undefined} onChange={(event) => onChange({ ...form, dates: API_LOG_DATES.find((d) => d === event.target.value) ?? null })} data-api-log-dates="">
              <option value="">{t('specs.contracts.compare.choose')}</option>
              <option value="day_first">{t('specs.apiCallers.import.dayFirst')}</option>
              <option value="month_first">{t('specs.apiCallers.import.monthFirst')}</option>
            </select>
            {fault('dates') && <p id={`${id}-dates-fault`} className={FAULT} data-api-log-fault="dates">{fault('dates')}</p>}
          </div>
        )}
        <div className="min-w-0 sm:col-span-2">
          <TextField id={`${id}-prefix`} label={t('specs.apiCallers.import.prefix')} hint={t('specs.apiCallers.import.prefixHint')} error={fault('prefix')} value={form.prefix} maxLength={300} disabled={disabled} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => onChange({ ...form, prefix: event.target.value })} data-api-log-prefix="" />
        </div>
      </div>
    </>
  )
}

function LogCounts({ answer }: { answer: ApiLogImport }) {
  const { t } = useTranslation()
  const { counts } = answer
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-api-log-counts={`${counts.matched}/${counts.rows}/${counts.routes}/${counts.callers}`}>
      <p className="font-medium">{t(answer.isStored ? 'specs.apiCallers.import.imported' : 'specs.apiCallers.import.holds', { routes: t('specs.apiCallers.routes', { count: counts.routes, routes: formatNumber(counts.routes) }), callers: t('specs.apiCallers.callers', { count: counts.callers, callers: formatNumber(counts.callers) }) })}</p>
      <p>{t('specs.apiCallers.import.matched', { count: counts.rows, matched: formatNumber(counts.matched), rows: formatNumber(counts.rows) })}</p>
      {counts.leftOut > 0 && <p data-api-log-left-out={counts.leftOut}>{t('specs.apiCallers.import.leftOut', { count: counts.leftOut, rows: formatNumber(counts.leftOut) })}</p>}
      {answer.replaces > 0 && <p data-api-log-replaces={answer.replaces}>{t(answer.isStored ? 'specs.apiCallers.import.replaced' : 'specs.apiCallers.import.replaces', { count: answer.replaces })}</p>}
    </div>
  )
}

/** Why nothing would be imported: rows that cannot be read say nothing about their routes. */
function NothingMatched({ counts }: { counts: ApiLogImport['counts'] }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm text-destructive" data-api-log-nothing="">
      {counts.leftOut < counts.rows && <p>{t('specs.apiCallers.import.nothingMatched')}</p>}
      {counts.leftOut > 0 && <p data-api-log-left-out={counts.leftOut}>{t('specs.apiCallers.import.leftOut', { count: counts.leftOut, rows: formatNumber(counts.leftOut) })}</p>}
      {counts.leftOut > 0 && <p>{t('specs.apiCallers.import.leftOutHint')}</p>}
    </div>
  )
}

/** What an import would do, and routes of the file that the API does not have. */
export function LogPreview({ answer, isCurrent }: { answer: ApiLogImport; isCurrent: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div role="status" className={`flex min-w-0 flex-col gap-3 rounded-md border border-border bg-sunken p-3 ${isCurrent ? '' : 'opacity-60'}`} aria-busy={!isCurrent} data-api-log-preview={isCurrent ? 'current' : 'old'}>
      {answer.counts.matched > 0 ? <LogCounts answer={answer} /> : <NothingMatched counts={answer.counts} />}
      {answer.unmatched.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm">
          <p id={`${id}-h`} className="font-medium">{t('specs.apiCallers.import.unmatched')}</p>
          <ul className="max-h-40 min-w-0 overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-labelledby={`${id}-h`}>
            {answer.unmatched.map((u) => <li key={u.route} className="wrap-anywhere" data-api-log-unmatched={u.route}><span className="font-mono">{u.route}</span> ({t('specs.apiCallers.import.rows', { count: u.rows, rows: formatNumber(u.rows) })})</li>)}
          </ul>
          <p className={HINT}>{t('specs.apiCallers.import.unmatchedHint')}</p>
        </div>
      )}
    </div>
  )
}
