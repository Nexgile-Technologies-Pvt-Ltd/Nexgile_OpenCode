/**
 * The import of test cases from a file of another tool (DBR-7, docs/specs/tests.md): a person picks the export, the platform says
 * which column is what and what an import would do, and the person changes what is wrong before anything is stored. The columns
 * are kept for the next import from the same tool.
 *
 * The platform keeps no file, so each look sends it again; a change of the form asks for another look a moment later, and only
 * what was looked at can be imported. After the import the dialog says what became of the cases and which rows were left out.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { TEST_IMPORT_KEYS, TEST_IMPORT_LIMITS, TEST_IMPORT_STEPS, type ImportTestCasesQuery, type TestCaseImport, type TestImportColumn } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart } from '../../shell/display'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { TestsProblem } from './errors'
import { bodyOf, canCheck, CASES_ACCEPT, COLUMN_KEYS, COLUMN_ORDER, countLines, FIELD_KEYS, formFaults, formOf, importProblem, isTooMany, OTHER_TOOL, problemWords, proposalQuery, queryOf, tooLarge, toolOf, toolsOf, withColumn, writes, type ImportForm, type ImportFormField } from './import-model'
import { FIELD, LABEL, TestsProblemNotice } from './parts'

const L = TEST_IMPORT_LIMITS
/** A look sends the whole file: not one for each letter of a name. */
const SETTLE_MS = 500
const HINT = 'text-label-sm text-foreground/70'
const FAULT = 'text-label-sm text-destructive'

export interface ImportCasesDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** The cases are stored; the dialog stays open and says what became of them. */
  onImported(): void
  onClose(): void
}

export function ImportCasesDialog({ orgId, projectId, client, onImported, onClose }: ImportCasesDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [tools, setTools] = useState<readonly string[]>(() => toolsOf([]))
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState<ImportForm | null>(null)
  /** What an import would do, and for which form that was said. */
  const [seen, setSeen] = useState<{ answer: TestCaseImport; form: ImportForm } | null>(null)
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [pressed, setPressed] = useState(false)
  const [done, setDone] = useState<TestCaseImport | null>(null)
  /** The look that counts: an answer to an earlier one says nothing any more. */
  const look = useRef<{ aborter: AbortController | null; timer: ReturnType<typeof setTimeout> | null }>({ aborter: null, timer: null })
  const sending = useRef(false)

  const stop = useCallback(() => {
    look.current.aborter?.abort()
    if (look.current.timer) clearTimeout(look.current.timer)
    look.current = { aborter: null, timer: null }
  }, [])
  useEffect(() => stop, [stop])

  // the tools that this project imported from; without them the list has the known ones
  useEffect(() => {
    let live = true
    client.call('specs.testCases.importTools', { params: { orgId, projectId } }).then(
      ({ items }) => live && setTools(toolsOf(items.map((i) => i.tool))),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId])

  const send = useCallback(async (from: File, query: ImportTestCasesQuery, signal?: AbortSignal) => client.call('specs.testCases.import', { params: { orgId, projectId }, query }, { rawBody: await bodyOf(from), ...(signal ? { signal } : {}) }), [client, orgId, projectId])

  /** Asks what an import would do; `then` is the form that the answer is for. */
  async function check(from: File, query: ImportTestCasesQuery, then: (answer: TestCaseImport) => ImportForm) {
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
    setForm(null)
    setPressed(false)
    setBusy(null)
    if (picked.size > L.fileBytes) {
      setFile(null)
      return setProblem(tooLarge())
    }
    setFile(picked)
    void check(picked, proposalQuery(null), (answer) => formOf(answer, tools, null))
  }

  /** Another tool or another sheet has other columns: they are proposed again. */
  function propose(next: ImportForm) {
    setForm(next)
    void check(file!, proposalQuery(next), (answer) => formOf(answer, tools, next))
  }

  function change(next: ImportForm) {
    stop()
    setForm(next)
    setProblem(null)
    if (!canCheck(next)) return setBusy(null)
    setBusy('reading')
    look.current.timer = setTimeout(() => void check(file!, queryOf(next, true), () => next), SETTLE_MS)
  }

  const isSeen = seen !== null && seen.form === form
  const faults = form ? formFaults(form) : {}

  async function submit() {
    if (!file || !form || sending.current) return
    setPressed(true)
    const first = (['tool', 'key', 'title', 'linkPattern'] as const).find((field) => faults[field])
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    if (!isSeen || !writes(seen.answer) || isTooMany(seen.answer)) return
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
      <SettingsDialog key="done" name="import-test-cases" wide="xl" scrollBody title={t('specs.tests.import.doneTitle')} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit" data-cases-import-close="">{t('specs.tests.import.close')}</PrimaryButton>}>
        <ImportOutcome answer={done} />
      </SettingsDialog>
    )
  }
  const off = busy === 'importing'
  return (
    <SettingsDialog
      key="form"
      name="import-test-cases"
      wide="xl"
      scrollBody
      title={t('specs.tests.import.title')}
      description={<p className="max-w-3xl">{t('specs.tests.import.help')}</p>}
      busy={off}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={off}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!form || busy !== null || (isSeen && (!writes(seen.answer) || isTooMany(seen.answer))) || (problem !== null && !isSeen)} data-cases-import-submit="">{t(off ? 'specs.tests.import.importing' : 'specs.tests.import.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className={LABEL}>{t('specs.tests.import.file')}</p>
        <input
          ref={input}
          type="file"
          accept={CASES_ACCEPT}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (picked) choose(picked)
          }}
          data-cases-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={off} aria-describedby={`${id}-file-hint`} data-cases-choose="">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            {t(file ? 'specs.tests.import.chooseOther' : 'specs.tests.import.choose')}
          </SecondaryButton>
          {file && <span className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-cases-chosen="">{file.name}</span>}
          {busy === 'reading' && <span aria-hidden="true" className={HINT} data-cases-reading="">{t('specs.tests.import.reading')}</span>}
          <span role="status" className="sr-only">{busy === 'reading' ? t('specs.tests.import.reading') : isSeen ? t('specs.tests.import.holds', { count: seen.answer.counts.cases, cases: formatNumber(seen.answer.counts.cases) }) : ''}</span>
        </div>
        <p id={`${id}-file-hint`} className={HINT}>{t('specs.tests.import.fileHint', { max: formatNumber(L.rows), megabytes: formatNumber(L.fileBytes / 1024 / 1024) })}</p>
      </div>
      {form && seen && (
        <>
          <ImportFields id={id} form={form} file={seen.answer.file} tools={tools} disabled={off} faults={pressed ? faults : { ...faults, tool: undefined }} onChange={change} onPropose={propose} />
          {/* what was said stays while the platform looks again: a box that was just ticked keeps its place and the focus */}
          {canCheck(form) && <ImportPreview answer={seen.answer} form={form} seen={seen.form} disabled={off} onChange={change} />}
        </>
      )}
      <TestsProblemNotice problem={problem} />
      {problem && file && form && !off && !isSeen && (
        <SecondaryButton className="self-start" onClick={() => change({ ...form })} data-cases-look-again="">{t('specs.tests.import.lookAgain')}</SecondaryButton>
      )}
    </SettingsDialog>
  )
}

interface ImportFieldsProps {
  id: string
  form: ImportForm
  file: TestCaseImport['file']
  tools: readonly string[]
  disabled: boolean
  faults: Partial<Record<ImportFormField, { key: string } | undefined>>
  onChange(form: ImportForm): void
  onPropose(form: ImportForm): void
}

/** Which tool the file is from, and which of its columns is what. */
export function ImportFields({ id, form, file, tools, disabled, faults, onChange, onPropose }: ImportFieldsProps) {
  const { t } = useTranslation()
  const held = new Map(file.columns.map((c) => [c.name, c]))
  const fault = (field: ImportFormField) => (faults[field] ? <p id={`${id}-${field}-fault`} className={FAULT} data-cases-fault={field}>{t(faults[field].key)}</p> : null)
  return (
    <>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-tool-of`} className={LABEL}>{t('specs.tests.import.tool')}</label>
          <select id={`${id}-tool-of`} className={FIELD} value={form.tool} disabled={disabled} onChange={(event) => (event.target.value === OTHER_TOOL ? onChange({ ...form, tool: OTHER_TOOL, otherTool: '' }) : onPropose({ ...form, tool: event.target.value, otherTool: '' }))} data-cases-tool="">
            {tools.map((tool) => <option key={tool} value={tool}>{tool}</option>)}
            <option value={OTHER_TOOL}>{t('specs.tests.import.otherTool')}</option>
          </select>
        </div>
        {form.tool === OTHER_TOOL && (
          <TextField id={`${id}-tool`} label={t('specs.tests.import.toolName')} hint={t('specs.tests.import.toolNameHint')} error={faults.tool ? t(faults.tool.key) : null} value={form.otherTool} maxLength={L.toolChars} disabled={disabled} autoComplete="off" onChange={(event) => onChange({ ...form, otherTool: event.target.value })} data-cases-tool-name="" />
        )}
        {file.sheets.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-sheet`} className={LABEL}>{t('specs.tests.import.sheet')}</label>
            <select id={`${id}-sheet`} className={FIELD} value={form.sheet ?? ''} disabled={disabled} onChange={(event) => onPropose({ ...form, sheet: event.target.value })} data-cases-sheet="">
              {file.sheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{t('specs.tests.import.sheetRows', { count: sheet.rows, sheet: sheet.name, rows: formatNumber(sheet.rows) })}</option>)}
            </select>
            <label className="flex w-fit items-center gap-2 text-label-sm">
              <input type="checkbox" className="size-4 shrink-0" checked={form.allSheets} disabled={disabled} onChange={(event) => onChange({ ...form, allSheets: event.target.checked })} data-cases-all-sheets="" />
              {t('specs.tests.import.allSheets')}
            </label>
          </div>
        )}
      </div>
      <fieldset className="flex min-w-0 flex-col gap-2" data-cases-columns={file.columns.length}>
        <legend className={LABEL}>{t('specs.tests.import.columns')}</legend>
        <p className={HINT}>{t('specs.tests.import.columnsHint')}</p>
        <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          {COLUMN_ORDER.map((part) => {
            const chosen = form.columns[part]
            const samples = chosen === undefined ? [] : (held.get(chosen)?.samples ?? [])
            const needed = part === 'key' || part === 'title' ? part : null
            const hint = COLUMN_KEYS[part].hint
            const says = [hint ? `${id}-${part}-hint` : null, samples.length > 0 ? `${id}-${part}-sample` : null, needed && faults[needed] ? `${id}-${part}-fault` : null].filter(Boolean).join(' ')
            return (
              <div key={part} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${part}`} className={LABEL}>{t(COLUMN_KEYS[part].name)}</label>
                <select id={`${id}-${part}`} className={FIELD} value={chosen ?? ''} disabled={disabled} aria-describedby={says || undefined} aria-invalid={needed && faults[needed] ? true : undefined} onChange={(event) => onChange(withColumn(form, part as TestImportColumn, event.target.value))} data-cases-column={part}>
                  <option value="">{t('specs.tests.import.notInFile')}</option>
                  {file.columns.map((column) => <option key={column.name} value={column.name}>{column.name}</option>)}
                </select>
                {hint && <p id={`${id}-${part}-hint`} className={HINT}>{t(hint)}</p>}
                {samples.length > 0 && <p id={`${id}-${part}-sample`} className="line-clamp-2 min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-cases-sample={part}><bdi>{samples.join(' · ')}</bdi></p>}
                {needed && fault(needed)}
              </div>
            )
          })}
        </div>
      </fieldset>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-steps`} className={LABEL}>{t('specs.tests.import.steps')}</label>
          <select id={`${id}-steps`} className={FIELD} value={form.steps} disabled={disabled} onChange={(event) => onChange({ ...form, steps: TEST_IMPORT_STEPS.find((s) => s === event.target.value) ?? 'row' })} data-cases-steps="">
            <option value="row">{t('specs.tests.import.stepsRow')}</option>
            <option value="cell">{t('specs.tests.import.stepsCell')}</option>
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-keys`} className={LABEL}>{t('specs.tests.import.keys')}</label>
          <select id={`${id}-keys`} className={FIELD} value={form.keys} disabled={disabled} aria-describedby={`${id}-keys-hint`} onChange={(event) => onChange({ ...form, keys: TEST_IMPORT_KEYS.find((k) => k === event.target.value) ?? 'file' })} data-cases-keys="">
            <option value="file">{t('specs.tests.import.keysFile')}</option>
            <option value="folder">{t('specs.tests.import.keysFolder')}</option>
          </select>
          <p id={`${id}-keys-hint`} className={HINT}>{t('specs.tests.import.keysHint')}</p>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <TextField id={`${id}-linkPattern`} label={t('specs.tests.import.linkPattern')} hint={t('specs.tests.import.linkPatternHint')} error={faults.linkPattern ? t(faults.linkPattern.key) : null} value={form.linkPattern} maxLength={L.linkChars} disabled={disabled} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => onChange({ ...form, linkPattern: event.target.value })} data-cases-link-pattern="" />
        </div>
      </div>
    </>
  )
}

function Counts({ answer }: { answer: TestCaseImport }) {
  const { t } = useTranslation()
  const lines = countLines(answer)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-label-sm font-medium" data-cases-found={answer.counts.cases}>{t('specs.tests.import.holds', { count: answer.counts.cases, cases: formatNumber(answer.counts.cases) })}</p>
      {lines.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm">
          {lines.map(({ name, count, key }) => <li key={name} data-cases-count={name} data-count={count}>{t(key, { count, cases: formatNumber(count) })}</li>)}
        </ul>
      )}
    </div>
  )
}

/** Rows that are left out, by their number in the file. */
export function LeftOutRows({ answer }: { answer: Pick<TestCaseImport, 'problems' | 'problemCount'> }) {
  const { t } = useTranslation()
  const id = useId()
  if (answer.problems.length === 0) return null
  const more = answer.problemCount - answer.problems.length
  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby={`${id}-h`} data-cases-problems={answer.problemCount}>
      <h3 id={`${id}-h`} className={LABEL}>{t('specs.tests.import.leftOut')}</h3>
      <ul className="max-h-56 min-w-0 divide-y divide-border overflow-y-auto rounded-md border border-border text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-labelledby={`${id}-h`}>
        {answer.problems.map((p, i) => {
          const { key, values } = problemWords(p)
          return (
            <li key={i} className="px-3 py-2 wrap-anywhere" data-cases-problem={p.problem} data-row={p.row}>
              <span className="font-medium">{p.sheet === null ? t('specs.tests.import.row', { row: p.row }) : t('specs.tests.import.rowOfSheet', { row: p.row, sheet: p.sheet })}</span>
              {p.key && <> <bdi className="font-mono">{p.key}</bdi></>}: {t(key, values)}
            </li>
          )
        })}
      </ul>
      {more > 0 && <p className={HINT}>{t('specs.tests.import.moreLeftOut', { count: more, rows: formatNumber(more) })}</p>}
    </section>
  )
}

/** Cases with a part that somebody changed here and that the file has otherwise. */
function KeptHere({ answer, taken }: { answer: TestCaseImport; taken: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (answer.kept.length === 0) return null
  const more = answer.counts.keptHere - answer.kept.length
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-cases-kept={answer.counts.keptHere}>
      <p id={`${id}-h`} className="text-label-sm">{t(taken ? 'specs.tests.import.keptDone' : 'specs.tests.import.kept', { count: answer.counts.keptHere, cases: formatNumber(answer.counts.keptHere) })}</p>
      <ul className="max-h-40 min-w-0 overflow-y-auto text-label-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-labelledby={`${id}-h`}>
        {answer.kept.map((k) => (
          <li key={k.caseId} className="wrap-anywhere" data-cases-kept-case={k.key}><span className="font-mono">{k.key}</span> (<bdi>{k.toolKey}</bdi>): {formatList(k.fields.map((field) => t(FIELD_KEYS[field])))}</li>
        ))}
      </ul>
      {more > 0 && <p className={HINT}>{t('specs.tests.import.moreKept', { count: more, cases: formatNumber(more) })}</p>}
    </div>
  )
}

/** What an import would do, and the first cases as they would be written. `seen` is the form that this was said for. */
export function ImportPreview({ answer, form, seen, disabled, onChange }: { answer: TestCaseImport; form: ImportForm; seen: ImportForm; disabled: boolean; onChange(form: ImportForm): void }) {
  const { t } = useTranslation()
  const { counts } = answer
  const isCurrent = form === seen
  return (
    <div className={`flex min-w-0 flex-col gap-4 rounded-md border border-border bg-sunken p-3 ${isCurrent ? '' : 'opacity-60'}`} aria-busy={!isCurrent} data-cases-preview={isCurrent ? 'current' : 'old'}>
      <Counts answer={answer} />
      {counts.cases > 0 && !writes(answer) && counts.leftOut < counts.cases && <p className="text-label-sm" data-cases-nothing="">{counts.keptHere + counts.deletedHere > 0 ? t('specs.tests.import.nothingAsItIs') : t('specs.tests.import.nothingToDo', { tool: toolOf(form) })}</p>}
      {isTooMany(answer) && <Notice>{t('specs.tests.import.noRoom', { count: answer.room, room: formatNumber(answer.room), created: formatNumber(counts.created) })}</Notice>}
      {counts.hidden > 0 && <Notice tone="info">{t('specs.tests.import.hidden', { count: counts.hidden, cases: formatNumber(counts.hidden) })}</Notice>}
      {counts.personal > 0 && <Notice tone="info">{t('specs.tests.import.personal', { count: counts.personal, cases: formatNumber(counts.personal) })}</Notice>}
      {(counts.deletedHere > 0 || form.again || seen.again) && (
        <label className="flex w-fit items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={form.again} disabled={disabled} onChange={(event) => onChange({ ...form, again: event.target.checked })} data-cases-again="" />
          {t('specs.tests.import.again')}
        </label>
      )}
      <KeptHere answer={answer} taken={false} />
      {(counts.keptHere > 0 || form.overwrite || seen.overwrite) && (
        <label className="flex w-fit items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={form.overwrite} disabled={disabled} onChange={(event) => onChange({ ...form, overwrite: event.target.checked })} data-cases-overwrite="" />
          {t('specs.tests.import.overwrite')}
        </label>
      )}
      <LeftOutRows answer={answer} />
      {answer.first.length > 0 && (
        <section className="flex min-w-0 flex-col gap-1.5">
          <h3 className={LABEL}>{t('specs.tests.import.first')}</h3>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {answer.first.map((c) => (
              <li key={c.key} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-cases-first={c.key}>
                <p className="min-w-0 wrap-anywhere"><bdi className="font-mono">{c.key}</bdi> <bdi className="font-medium">{c.title}</bdi></p>
                <p className="min-w-0 text-foreground/70 wrap-anywhere">
                  {[c.folder && apart(c.folder), t('specs.tests.import.stepCount', { count: c.steps })].filter(Boolean).join(' · ')}
                </p>
                {(c.action || c.expected) && <p className="line-clamp-2 min-w-0 text-foreground/70 wrap-anywhere"><bdi>{[c.action, c.expected].filter(Boolean).join(' → ')}</bdi></p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** What became of the cases of the file. */
export function ImportOutcome({ answer }: { answer: TestCaseImport }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-4" data-cases-imported={answer.counts.created + answer.counts.updated}>
      <Counts answer={answer} />
      {answer.counts.created > 0 && <p className="text-label-sm">{t('specs.tests.import.asDrafts')}</p>}
      <KeptHere answer={answer} taken />
      <LeftOutRows answer={answer} />
    </div>
  )
}
