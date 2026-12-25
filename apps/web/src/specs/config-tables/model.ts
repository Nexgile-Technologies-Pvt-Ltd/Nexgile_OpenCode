/**
 * Configuration tables (DBR-2, docs/specs/config-tables.md) without React: the form of an import, what is missing in it and
 * what it sends, why the platform refused a file, and the words of a change. The platform checks every import again.
 */
import {
  CONFIG_TABLE_LIMITS,
  PERSONAL_DATA_REASON_MIN_CHARS,
  withoutBidiControls,
  type CheckedConfigColumn,
  type CheckedConfigTable,
  type ConfigCandidateReason,
  type ConfigColumnFind,
  type ConfigTable,
  type ConfigTableChange,
  type ConfigTableFile,
  type ConfigTableImport,
  type ConfigTableKind,
  type ConfigTableRefusal,
  type CreateConfigTableBody,
  type ImportConfigTableBody,
} from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, detailsOf, reasonOf } from '../../shell/errors'
import { KIND_KEYS } from '../personal-data/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const L = CONFIG_TABLE_LIMITS

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** A day without a time, `2027-03-03`, as this person writes one: it is the same day everywhere. */
export const dayWords = (day: string, locale?: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC', ...(locale ? { locale } : {}) })

/** Today where the person is. */
export const todayOf = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** What stands between the parts of a row's key and of a path of names. */
const BETWEEN = ' · '
/** `NEW · DE`: a row, by the values that tell it from the others. */
export const rowName = (key: readonly string[]): string => key.join(BETWEEN)
/** `T_LIMITS (ERP, production)`. */
export const tableName = ({ name, system }: Pick<ConfigTable, 'name' | 'system'>): string => (system ? `${name} (${system})` : name)

// ── the file ────────────────────────────────────────────────────────────────

/** What a file chooser offers; what a file really is, the platform finds out. */
export const TABLE_ACCEPT = '.csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** A list of feature flags (DBR-5) can be JSON too. */
export const FLAGS_ACCEPT = `${TABLE_ACCEPT},.json,application/json`

/** What an import says of itself, and what its chooser offers. The plan of a scheduler can be any file: a crontab has no ending. */
export const IMPORT_WORDS: Readonly<Record<ConfigTableKind, { title: string; help: string; fileHint: string; name: string; nameHint: string; nameMissing: string; accept: string | undefined }>> = {
  settings: { title: 'specs.configTables.import.title', help: 'specs.configTables.import.help', fileHint: 'specs.configTables.import.fileHint', name: 'specs.configTables.import.name', nameHint: 'specs.configTables.import.nameHint', nameMissing: 'specs.configTables.import.nameMissing', accept: TABLE_ACCEPT },
  flags: { title: 'specs.configTables.flags.title', help: 'specs.configTables.flags.help', fileHint: 'specs.configTables.flags.fileHint', name: 'specs.configTables.flags.name', nameHint: 'specs.configTables.flags.nameHint', nameMissing: 'specs.configTables.flags.nameMissing', accept: FLAGS_ACCEPT },
  jobs: { title: 'specs.configTables.jobs.title', help: 'specs.configTables.jobs.help', fileHint: 'specs.configTables.jobs.fileHint', name: 'specs.configTables.jobs.name', nameHint: 'specs.configTables.jobs.nameHint', nameMissing: 'specs.configTables.jobs.nameMissing', accept: undefined },
}

/** The file went away or was changed since it was chosen. */
export class FileGone extends Error {}

/** The file as a request holds it. */
export async function fileOf(file: File): Promise<ConfigTableFile> {
  const bytes = await file.arrayBuffer().then(
    (buffer) => new Uint8Array(buffer),
    () => {
      throw new FileGone()
    },
  )
  let binary = ''
  // more arguments than this at once and the call is refused
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  // eslint-disable-next-line no-control-regex
  const name = withoutBidiControls(file.name).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  return { name: (name || 'table').slice(-L.fileNameChars).trim(), content: btoa(binary) }
}

/** `T_LIMITS` for `T_LIMITS.csv` and for `t_limits_2027-03-03.xlsx`: a name to begin with. */
export function nameOfFile(file: string): string {
  const stem = file.replace(/\.[^.]*$/, '')
  return stem.replace(/[\s_-]*\d{4}[-_.]?\d{2}[-_.]?\d{2}(?:[-_T ]?\d{2,6})?$/, '').trim().slice(0, L.nameChars) || stem.trim().slice(0, L.nameChars)
}

// ── the form of an import ───────────────────────────────────────────────────

/** The names of columns are compared as the platform does it. */
const folded = (name: string): string => name.trim().toLowerCase()
export const hasColumn = (names: readonly string[], name: string): boolean => names.some((n) => folded(n) === folded(name))

export interface ImportForm {
  name: string
  system: string
  takenOn: string
  /** Columns that are stored, and those that tell the rows apart, by their names in the file. */
  stored: readonly string[]
  key: readonly string[]
  reason: string
  /** Of a list of feature flags: the environment of those that the file names none for, and those that customers use (`TYPED`: the one that is written here). */
  environment: string
  live: readonly string[]
}

/** In `live`: the environment that the person writes, whatever it is called. */
export const TYPED = ''

/** What is known of the table that is imported again. */
export type ImportedBefore = Pick<ConfigTable, 'id' | 'kind' | 'name' | 'system' | 'version' | 'takenOn' | 'key' | 'leftOut' | 'live'>

/** What stands in for the environment that a file does not name: the one of the import before, when there was one. Never a guess: whoever overlooks it would say of the states of a test system that customers have them. */
export const environmentBefore = (before: Pick<ImportedBefore, 'live'> | null): string => (before?.live.length === 1 ? before.live[0]! : '')

/** The form of a file that was just read: what the platform would do with it. What the person wrote already stays. */
export function formOf(checked: CheckedConfigTable, written: Pick<ImportForm, 'name' | 'system' | 'takenOn' | 'reason' | 'environment'>): ImportForm {
  return { ...written, stored: checked.columns.filter((c) => !c.leave).map((c) => c.name), key: checked.key, live: checked.flags ? [...checked.flags.live, ...(checked.flags.needsEnvironment ? [TYPED] : [])] : [] }
}

/** Columns with personal data that are stored all the same: each needs the reason. Not one that was kept with a reason before. */
export const keptColumns = (form: Pick<ImportForm, 'stored'>, checked: CheckedConfigTable): CheckedConfigColumn[] => checked.columns.filter((c) => c.found !== null && c.leave && form.stored.includes(c.name))

export type ImportField = 'name' | 'takenOn' | 'environment' | 'live' | 'columns' | 'key' | 'reason'
export type ImportFaults = Partial<Record<ImportField, Words>>

/** What is missing or wrong, in the order of the form. `today` where the person is. */
export function importFaults(form: ImportForm, checked: CheckedConfigTable, before: ImportedBefore | null, today: string): ImportFaults {
  const faults: ImportFaults = {}
  const flags = checked.flags
  if (!before && form.name.trim() === '') faults.name = { key: IMPORT_WORDS[flags ? 'flags' : checked.jobs ? 'jobs' : 'settings'].nameMissing }
  if (form.takenOn === '') faults.takenOn = { key: 'specs.configTables.import.dayMissing' }
  else if (form.takenOn > today) faults.takenOn = { key: 'specs.configTables.refused.future' }
  else if (before && form.takenOn < before.takenOn) faults.takenOn = { key: 'specs.configTables.refused.older', values: { day: dayWords(before.takenOn) } }
  if (flags) {
    if (flags.needsEnvironment && form.environment.trim() === '') faults.environment = { key: 'specs.configTables.flags.environmentMissing' }
    if (form.live.length === 0) faults.live = { key: 'specs.configTables.flags.liveMissing' }
    // its columns are the platform's own: there is nothing else to choose
    return faults
  }
  if (form.stored.length <= form.key.length) faults.columns = { key: 'specs.configTables.refused.nothingLeft' }
  const missing = before?.key.find((name) => !hasColumn(form.stored, name))
  if (missing !== undefined) faults.key = { key: 'specs.configTables.refused.keyMissing', values: { column: missing } }
  else if (form.key.length === 0) faults.key = { key: 'specs.configTables.import.keyNeeded' }
  else if (form.key.length > L.keyColumns) faults.key = { key: 'specs.configTables.import.keyTooMany', values: { max: L.keyColumns } }
  if (keptColumns(form, checked).length > 0 && Array.from(form.reason.trim()).length < PERSONAL_DATA_REASON_MIN_CHARS) faults.reason = { key: 'specs.configTables.refused.reasonMissing' }
  return faults
}

/** A column was chosen, or is no longer: one that is not stored tells no rows apart. */
export function withStored(form: ImportForm, column: string, stored: boolean): ImportForm {
  return stored ? { ...form, stored: [...form.stored, column] } : { ...form, stored: form.stored.filter((c) => c !== column), key: form.key.filter((c) => c !== column) }
}
export const withKey = (form: ImportForm, column: string, on: boolean, checked: CheckedConfigTable): ImportForm => {
  const key = new Set(on ? [...form.key, column] : form.key.filter((c) => c !== column))
  return { ...form, key: checked.columns.flatMap((c) => (key.has(c.name) ? [c.name] : [])) }
}

const choiceOf = (file: ConfigTableFile, form: ImportForm, checked: CheckedConfigTable) => ({
  file,
  ...(checked.sheet === null ? {} : { sheet: checked.sheet }),
  leaveOut: checked.columns.filter((c) => !form.stored.includes(c.name)).map((c) => c.name),
  ...(keptColumns(form, checked).length > 0 ? { keepReason: form.reason.trim() } : {}),
  takenOn: form.takenOn,
  ...(checked.flags ? { flags: { ...(checked.flags.needsEnvironment ? { environment: form.environment.trim() } : {}), live: [...new Set(form.live.map((name) => (name === TYPED ? form.environment.trim() : name)))] } } : {}),
  ...(checked.jobs ? { jobs: {} } : {}),
})
export const createBodyOf = (file: ConfigTableFile, form: ImportForm, checked: CheckedConfigTable): CreateConfigTableBody => ({ ...choiceOf(file, form, checked), name: form.name.trim(), ...(form.system.trim() ? { system: form.system.trim() } : {}), key: [...form.key] })
export const againBodyOf = (file: ConfigTableFile, form: ImportForm, checked: CheckedConfigTable, version: number): ImportConfigTableBody => ({ ...choiceOf(file, form, checked), version })

/** What was read from a file, beside its button. */
export function heldWords({ rows, columns, flags, jobs }: Pick<CheckedConfigTable, 'rows' | 'columns' | 'flags' | 'jobs'>, file: string): Words {
  if (flags) return { key: 'specs.configTables.flags.holds', values: { count: flags.flags, file, flags: formatNumber(flags.flags) } }
  if (jobs?.fills) return { key: 'specs.configTables.jobs.fills', values: { file } }
  if (jobs) return { key: 'specs.configTables.jobs.holds', values: { count: jobs.jobs, file, jobs: formatNumber(jobs.jobs) } }
  return { key: 'specs.configTables.import.holds', values: { count: rows, file, rows: formatNumber(rows), columns: formatNumber(columns.length) } }
}

/** "Email addresses, in 12 rows". */
export function foundWords(found: { kind: ConfigColumnFind; rows: number }, t: (key: string, values?: Record<string, unknown>) => string): string {
  const what = t(found.kind === 'secret' ? 'specs.configTables.import.secret' : KIND_KEYS[found.kind].name)
  return t('specs.configTables.import.found', { count: found.rows, what, rows: formatNumber(found.rows) })
}

// ── words ───────────────────────────────────────────────────────────────────

export const CANDIDATE_REASON_KEYS: Readonly<Record<ConfigCandidateReason, string>> = {
  never_written: 'specs.configTables.candidates.why.neverWritten',
  name: 'specs.configTables.candidates.why.name',
  columns: 'specs.configTables.candidates.why.columns',
}

export const CHANGE_KEYS: Readonly<Record<ConfigTableChange['what'], string>> = {
  added: 'specs.configTables.imports.what.added',
  changed: 'specs.configTables.imports.what.changed',
  gone: 'specs.configTables.imports.what.gone',
}

const DIFFERENCE_KEYS: Readonly<Record<ConfigTableKind, string>> = {
  settings: 'specs.configTables.imports.difference',
  flags: 'specs.configTables.flags.difference',
  jobs: 'specs.configTables.jobs.difference',
}
/** What an import changed, in a sentence. */
export function importWords({ added, changed, gone }: Pick<ConfigTableImport, 'added' | 'changed' | 'gone'>, kind: ConfigTableKind = 'settings'): Words {
  if (added === null || changed === null || gone === null) return { key: 'specs.configTables.imports.first' }
  if (added + changed + gone === 0) return { key: 'specs.configTables.imports.same' }
  return { key: DIFFERENCE_KEYS[kind], values: { added: formatNumber(added), changed: formatNumber(changed), gone: formatNumber(gone) } }
}

const REFUSED: Readonly<Record<ConfigTableRefusal, string>> = {
  unreadable: 'specs.configTables.refused.unreadable',
  old_excel: 'specs.configTables.refused.oldExcel',
  no_sheet: 'specs.configTables.refused.noSheet',
  empty: 'specs.configTables.refused.empty',
  no_rows: 'specs.configTables.refused.noRows',
  one_column: 'specs.configTables.refused.oneColumn',
  too_many_rows: 'specs.configTables.refused.tooManyRows',
  too_many_columns: 'specs.configTables.refused.tooManyColumns',
  too_large: 'specs.configTables.refused.tooLarge',
  cell_too_long: 'specs.configTables.refused.cellTooLong',
  column_twice: 'specs.configTables.refused.columnTwice',
  column_unknown: 'specs.configTables.refused.columnUnknown',
  nothing_left: 'specs.configTables.refused.nothingLeft',
  key_missing: 'specs.configTables.refused.keyMissing',
  key_empty: 'specs.configTables.refused.keyEmpty',
  key_not_unique: 'specs.configTables.refused.keyNotUnique',
  must_leave_out: 'specs.configTables.refused.mustLeaveOut',
  reason_missing: 'specs.configTables.refused.reasonMissing',
  reason_personal: 'specs.configTables.refused.reasonPersonal',
  older: 'specs.configTables.refused.older',
  future: 'specs.configTables.refused.future',
  flags_no_name: 'specs.configTables.flags.refused.noName',
  flags_no_state: 'specs.configTables.flags.refused.noState',
  flags_environments: 'specs.configTables.flags.refused.environments',
  flags_which_environment: 'specs.configTables.flags.environmentMissing',
  flags_live: 'specs.configTables.flags.refused.live',
  flags_since: 'specs.configTables.flags.refused.since',
  jobs_no_name: 'specs.configTables.jobs.refused.noName',
  jobs_nothing_said: 'specs.configTables.jobs.refused.nothingSaid',
  jobs_unknown_xml: 'specs.configTables.jobs.refused.unknownXml',
  jobs_none_known: 'specs.configTables.jobs.refused.noneKnown',
  jobs_needs_column: 'specs.configTables.jobs.refused.needsColumn',
}
const REFUSED_OF: Readonly<Partial<Record<ConfigTableKind, Partial<Record<ConfigTableRefusal, string>>>>> = {
  flags: {
    unreadable: 'specs.configTables.flags.refused.unreadable',
    key_not_unique: 'specs.configTables.flags.refused.twoStates',
    too_many_rows: 'specs.configTables.flags.refused.tooMany',
    cell_too_long: 'specs.configTables.flags.refused.tooLong',
  },
  jobs: {
    unreadable: 'specs.configTables.jobs.refused.unreadable',
    one_column: 'specs.configTables.jobs.refused.nothingSaid',
    no_rows: 'specs.configTables.jobs.refused.noJobs',
    key_not_unique: 'specs.configTables.jobs.refused.twice',
    too_many_rows: 'specs.configTables.jobs.refused.tooMany',
    cell_too_long: 'specs.configTables.jobs.refused.tooLong',
  },
}

/**
 * The words for a file or an import that was refused, and for everything else that can stand in the way. `kind`: of a list of
 * feature flags or a plan of batch jobs some are said otherwise. `again`: a newer export keeps the columns that tell the rows
 * apart, so nobody can choose one more there.
 */
export function tablesProblem(error: unknown, kind: ConfigTableKind = 'settings', again = false): SpecsProblem {
  if (error instanceof FileGone) return { key: 'specs.configTables.refused.fileGone' }
  const code = codeOf(error)
  const details = detailsOf(error)
  if (code === 'config_table_refused') {
    const reason = detailString(error, 'reason')
    const list = (name: string) => (Array.isArray(details[name]) ? (details[name] as unknown[]) : [])
    const day = detailString(error, 'takenOn')
    return {
      key: reason === 'key_not_unique' && kind === 'settings' && again ? 'specs.configTables.refused.keyNotUniqueAgain' : reason && Object.hasOwn(REFUSED, reason) ? (REFUSED_OF[kind]?.[reason as ConfigTableRefusal] ?? REFUSED[reason as ConfigTableRefusal]) : 'specs.configTables.errors.refused',
      values: {
        count: formatNumber(detailNumber(error, 'count') ?? 0),
        max: formatNumber(detailNumber(error, 'max') ?? 0),
        row: formatNumber(detailNumber(error, 'row') ?? 0),
        column: detailString(error, 'column') ?? '',
        columns: list('columns').join(', '),
        rows: list('rows').join(', '),
        day: day && /^\d{4}-\d\d-\d\d$/.test(day) ? dayWords(day) : '',
        megabytes: formatNumber(L.fileBytes / 1024 / 1024),
      },
    }
  }
  const reason = code === 'conflict' ? reasonOf(error) : undefined
  if (reason === 'name_taken') return { key: 'specs.configTables.errors.nameTaken' }
  if (reason === 'not_flags' || reason === 'not_jobs') return { key: 'specs.project.errors.notFound', gone: true }
  if (reason === 'changed_meanwhile') return { key: 'specs.configTables.errors.changedMeanwhile' }
  if (code === 'limit_reached') return { key: 'specs.configTables.errors.limit', values: { max: formatNumber(detailNumber(error, 'max') ?? L.perProject) } }
  if (code === 'payload_too_large') return { key: REFUSED.too_large, values: { megabytes: formatNumber(L.fileBytes / 1024 / 1024) } }
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.config_tables') return { key: 'specs.configTables.off' }
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.job_plans') return { key: 'specs.configTables.jobs.off' }
  return specsProblem(error)
}
