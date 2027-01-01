/**
 * The import of a configuration table (DBR-2): a person picks the export, the platform reads it and says what it holds, and
 * the person sees every column before anything is stored: which ones hold personal data or secrets and are left out, and
 * which ones tell the rows apart. **Import again** keeps the name and the key of the table.
 *
 * A list of feature flags (DBR-5) and a plan of batch jobs (DBR-6) are imported in the same way: the platform makes their
 * columns. Of flags the person says which environments customers use (`FlagChoices.tsx`); of jobs they see what the plan says
 * (`JobFacts.tsx`), and only the columns with personal data.
 *
 * The file is read again with the import and is not kept. When something else than the person's choice stands in the way,
 * the dialog stays open with everything as it was.
 */
import { serverNow } from '../../server-clock'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { CONFIG_TABLE_LIMITS, PERSONAL_DATA_REASON_MAX_CHARS, type CheckedConfigColumn, type CheckedConfigTable, type ConfigTableFile, type ConfigTableImported, type ConfigTableKind } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { USES_LINK } from '../code-uses/UsesResult'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { FlagChoices } from './FlagChoices'
import { JobFacts } from './JobFacts'
import { againBodyOf, createBodyOf, environmentBefore, fileOf, formOf, foundWords, hasColumn, heldWords, importFaults, IMPORT_WORDS, keptColumns, nameOfFile, tableName, tablesProblem, todayOf, withKey, withStored, type ImportedBefore, type ImportField, type ImportForm, type Words } from './model'

const L = CONFIG_TABLE_LIMITS
const FAULT = 'text-label-sm text-destructive'

export interface ImportTableDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** The table that is imported again; null for a new one. */
  before: ImportedBefore | null
  /** What the new table is; one that is imported again says so itself. */
  kind?: ConfigTableKind
  /** The name of a table that the code reads, for a new one. */
  name?: string
  tablePath(tableId: string): string
  onImported(result: ConfigTableImported): void
  /** The table was imported again meanwhile. */
  onStale?(): void
  onClose(): void
}

/** What was read from the file that is chosen. */
interface Read {
  file: ConfigTableFile
  checked: CheckedConfigTable
}

export function ImportTableDialog({ orgId, projectId, client, before, kind: ofNew = 'settings', name = '', tablePath, onImported, onStale, onClose }: ImportTableDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const kind = before?.kind ?? ofNew
  const words = IMPORT_WORDS[kind]
  const problemOf = (error: unknown) => tablesProblem(error, kind, !!before)
  const [today] = useState(() => todayOf(new Date(serverNow())))
  const input = useRef<HTMLInputElement>(null)
  const [read, setRead] = useState<Read | null>(null)
  const [form, setForm] = useState<ImportForm>({ name, system: '', takenOn: today, stored: [], key: [], reason: '', environment: environmentBefore(before), live: [] })
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<(SpecsProblem & { tableId?: string }) | null>(null)
  const [pressed, setPressed] = useState(false)
  const reading = useRef(0)
  /** The name that was taken from a file's: another file changes it, what the person typed stays. */
  const fromFile = useRef('')
  const submitter = useMemo(
    () =>
      new Submitter<{ read: Read; form: ImportForm }, ConfigTableImported>(({ read: { file, checked }, form: chosen }, idempotencyKey) =>
        before
          ? client.call('specs.configTables.import', { params: { orgId, projectId, tableId: before.id }, body: againBodyOf(file, chosen, checked, before.version) }, { idempotencyKey })
          : client.call('specs.configTables.create', { params: { orgId, projectId }, body: createBodyOf(file, chosen, checked) }, { idempotencyKey }),
      ),
    [before, client, orgId, projectId],
  )
  const faults = read ? importFaults(form, read.checked, before, today) : {}
  const shown = (field: ImportField): string | null => (pressed && faults[field] ? t(faults[field].key, faults[field].values) : null)

  // below the columns, which can be a hundred
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (problem) said.current?.scrollIntoView({ block: 'nearest' })
  }, [problem])

  const change = (next: ImportForm) => {
    setForm(next)
    setProblem(null)
  }

  /** Has the platform read a file, or another sheet of the one that is chosen. */
  async function check(from: () => Promise<ConfigTableFile>, sheet?: string) {
    const mine = ++reading.current
    setBusy('reading')
    setProblem(null)
    setPressed(false)
    if (sheet === undefined) setRead(null)
    try {
      const file = await from()
      const checked = await client.call('specs.configTables.check', { params: { orgId, projectId }, body: { file, ...(sheet === undefined ? {} : { sheet }), ...(before ? { tableId: before.id } : kind === 'flags' ? { flags: {} } : kind === 'jobs' ? { jobs: {} } : {}) } })
      if (mine !== reading.current) return
      setRead({ file, checked })
      const [last, next] = [fromFile.current, nameOfFile(file.name)]
      fromFile.current = next
      setForm((was) => formOf(checked, { ...was, name: was.name === '' || was.name === last ? next : was.name }))
    } catch (error) {
      if (mine === reading.current) setProblem(problemOf(error))
    }
    if (mine === reading.current) setBusy(null)
  }

  async function send() {
    if (!read || busy) return
    setPressed(true)
    const first = (['name', 'takenOn', 'environment', 'live', 'columns', 'key', 'reason'] as const).find((field) => faults[field])
    if (first) {
      // after the faults are shown: some of them are the only thing that can take the focus
      requestAnimationFrame(() => document.getElementById(`${id}-${first}`)?.focus())
      return
    }
    setBusy('importing')
    setProblem(null)
    const outcome = await submitter.submit({ read, form })
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'done') return onImported(outcome.value)
    const tableId = reasonOf(outcome.error) === 'name_taken' ? detailString(outcome.error, 'tableId') : undefined
    setProblem({ ...problemOf(outcome.error), ...(tableId ? { tableId } : {}) })
    setBusy(null)
    if (codeOf(outcome.error) === 'conflict' && reasonOf(outcome.error) === 'changed_meanwhile') onStale?.()
  }

  const kept = read ? keptColumns(form, read.checked) : []
  const holds = read && heldWords(read.checked, read.file.name)
  const off = busy !== null
  return (
    <SettingsDialog
      name="import-config-table"
      wide="xl"
      scrollBody
      title={before ? t('specs.configTables.import.titleAgain', { table: tableName(before) }) : t(words.title)}
      description={<p className="max-w-3xl">{t(words.help, { max: formatNumber(L.rows) })}</p>}
      busy={busy === 'importing'}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy === 'importing'}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!read || off} aria-disabled={!read || off} data-config-import-submit="">{t(busy === 'importing' ? 'specs.configTables.import.importing' : 'specs.configTables.import.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-label-sm font-medium">{t('specs.configTables.import.file')}</p>
        <input
          ref={input}
          type="file"
          accept={words.accept}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (!picked) return
            // both are refused before anything is sent: the platform would say of an empty one only that it is no file
            if (picked.size === 0 || picked.size > L.fileBytes) {
              reading.current++
              setRead(null)
              setBusy(null)
              return setProblem(picked.size === 0 ? { key: 'specs.tableFile.empty' } : { key: 'specs.configTables.refused.tooLarge', values: { megabytes: formatNumber(L.fileBytes / 1024 / 1024) } })
            }
            void check(() => fileOf(picked))
          }}
          data-config-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={busy === 'importing'} aria-describedby={`${id}-file-hint`} data-config-choose="">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            {t(read ? 'specs.configTables.import.chooseOther' : 'specs.configTables.import.choose')}
          </SecondaryButton>
          <span role="status" className="min-w-0 text-label-sm wrap-anywhere" data-config-chosen="">
            {busy === 'reading' ? t('specs.configTables.import.reading') : holds && t(holds.key, holds.values)}
          </span>
        </div>
        <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t(words.fileHint, { max: formatNumber(L.rows), megabytes: formatNumber(L.fileBytes / 1024 / 1024) })}</p>
      </div>
      {read && (
        <>
          {read.checked.sheets.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-sheet`} className="text-label-sm font-medium">{t('specs.configTables.import.sheet')}</label>
              <select id={`${id}-sheet`} className={SPECS_FIELD} value={read.checked.sheet ?? ''} disabled={off} onChange={(event) => void check(async () => read.file, event.target.value)} data-config-sheet="">
                {read.checked.sheets.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
              </select>
            </div>
          )}
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            {!before && (
              <>
                <TextField id={`${id}-name`} label={t(words.name)} hint={t(words.nameHint)} error={shown('name')} value={form.name} maxLength={L.nameChars} disabled={off} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => change({ ...form, name: event.target.value })} data-config-name="" />
                <TextField id={`${id}-system`} label={t('specs.configTables.import.system')} hint={t('specs.configTables.import.systemHint')} value={form.system} maxLength={L.systemChars} disabled={off} autoComplete="off" onChange={(event) => change({ ...form, system: event.target.value })} data-config-system="" />
              </>
            )}
            <TextField id={`${id}-takenOn`} type="date" min={before?.takenOn ?? '1970-01-01'} max={today} label={t('specs.configTables.import.day')} hint={t('specs.configTables.import.dayHint')} error={shown('takenOn')} value={form.takenOn} disabled={off} onChange={(event) => change({ ...form, takenOn: event.target.value })} data-config-day="" />
          </div>
          {read.checked.flags ? (
            <FlagChoices id={id} checked={read.checked} facts={read.checked.flags} form={form} disabled={off} faults={{ environment: shown('environment'), live: shown('live') }} onChange={change} />
          ) : read.checked.jobs ? (
            <>
              <JobFacts facts={read.checked.jobs} />
              {/* its columns are the platform's own: only what a person has to decide is shown */}
              {read.checked.columns.some((c) => c.found) && (
                <Columns id={id} checked={{ ...read.checked, columns: read.checked.columns.filter((c) => c.found) }} form={form} again disabled={off} faults={{ columns: null, key: faults.key && (pressed || before) ? faults.key : null }} onChange={change} />
              )}
            </>
          ) : (
            <Columns id={id} checked={read.checked} form={form} again={before !== null} disabled={off} faults={{ columns: faults.columns && pressed ? faults.columns : null, key: faults.key && (pressed || before) ? faults.key : null }} onChange={change} />
          )}
          {read.checked.rounded.length > 0 && <Notice tone="info"><span data-config-rounded="">{t('specs.configTables.import.rounded', { columns: formatList(read.checked.rounded) })}</span></Notice>}
          {kept.length > 0 && (
            <TextField id={`${id}-reason`} label={t('specs.configTables.import.reason')} hint={t('specs.configTables.import.reasonHint', { columns: kept.map((c) => c.name).join(', ') })} error={shown('reason')} value={form.reason} maxLength={PERSONAL_DATA_REASON_MAX_CHARS} disabled={off} onChange={(event) => change({ ...form, reason: event.target.value })} data-config-reason="" />
          )}
          {read.checked.hidden > 0 && <Notice tone="info">{t('specs.configTables.import.hidden', { count: read.checked.hidden, values: formatNumber(read.checked.hidden) })}</Notice>}
        </>
      )}
      <div ref={said} data-config-import-problem={problem?.key}>
        <SpecsProblemNotice problem={problem} />
        {problem?.tableId && <ShellLink href={tablePath(problem.tableId)} className={`mt-2 inline-block text-label-sm ${USES_LINK}`} data-config-taken="">{t('specs.configTables.import.openTaken')}</ShellLink>}
      </div>
    </SettingsDialog>
  )
}

interface ColumnsProps {
  id: string
  checked: CheckedConfigTable
  form: ImportForm
  again: boolean
  disabled: boolean
  faults: { columns: Words | null; key: Words | null }
  onChange(form: ImportForm): void
}

/** Every column of the file, with what it holds and what becomes of it. */
export function Columns({ id, checked, form, again, disabled, faults, onChange }: ColumnsProps) {
  const { t } = useTranslation()
  const box = (c: CheckedConfigColumn, name: string, on: boolean, off: boolean, words: string, label: string, set: (value: boolean) => void) => (
    <label className="flex w-fit items-center gap-2 text-label-sm">
      <input type="checkbox" className="size-4 shrink-0" checked={on} disabled={disabled || off} onChange={(event) => set(event.target.checked)} aria-label={label} {...{ [`data-config-${name}`]: c.name }} />
      {words}
    </label>
  )
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-config-columns={checked.columns.length}>
      <legend className="text-label-sm font-medium">{t('specs.configTables.import.columns')}</legend>
      <p className="text-label-sm text-foreground/70">{t(again ? 'specs.configTables.import.columnsHintAgain' : 'specs.configTables.import.columnsHint')}</p>
      {faults.columns && <p id={`${id}-columns`} tabIndex={-1} role="alert" className={FAULT} data-config-fault="columns">{t(faults.columns.key, faults.columns.values)}</p>}
      {faults.key && <p id={`${id}-key`} tabIndex={-1} role="alert" className={FAULT} data-config-fault="key">{t(faults.key.key, faults.key.values)}</p>}
      <ul className={SPECS_LIST}>
        {checked.columns.map((c) => {
          const stored = form.stored.includes(c.name)
          const key = hasColumn(form.key, c.name)
          return (
            <li key={c.name} className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" data-config-column={c.name} data-config-found={c.found?.kind}>
              <div className="min-w-0">
                <p className="font-mono text-label-sm font-medium wrap-anywhere"><bdi>{c.name}</bdi></p>
                <p className="text-label-sm text-foreground/70">{t('specs.configTables.import.filled', { count: c.filled, rows: formatNumber(c.filled) })}</p>
              </div>
              <div className="min-w-0">
                {c.found && (
                  <p className="text-label-sm font-medium" data-config-finding="">
                    {foundWords({ kind: c.found.kind, rows: c.found.rows }, t)} {!c.mayKeep && t('specs.configTables.import.always')}
                  </p>
                )}
                {c.sample.length > 0 && <p className="font-mono text-label-sm text-foreground/70 wrap-anywhere line-clamp-2" data-config-sample=""><bdi>{c.sample.map((value) => value || '–').join(' · ')}</bdi></p>}
              </div>
              <div className="flex min-w-0 flex-col gap-1 sm:w-52">
                {box(c, 'store', stored, c.found !== null && !c.mayKeep, t('specs.configTables.import.store'), t('specs.configTables.import.storeOf', { column: c.name }), (on) => onChange(withStored(form, c.name, on)))}
                {again
                  ? key && <p className="text-label-sm text-foreground/70">{t('specs.configTables.import.isKey')}</p>
                  : box(c, 'key', key, !stored, t('specs.configTables.import.key'), t('specs.configTables.import.keyOf', { column: c.name }), (on) => onChange(withKey(form, c.name, on, checked)))}
              </div>
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}
