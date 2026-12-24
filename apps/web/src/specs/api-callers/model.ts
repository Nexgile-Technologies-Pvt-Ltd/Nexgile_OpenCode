/**
 * Who calls an API (IMP-4, docs/specs/api-callers.md) without React: which routes a list shows, their callers in the order
 * they are read in, whom to tell, the form of a log's import, and the words for a refused request.
 */
import {
  API_CALLER_LIMITS,
  API_LOG_CONTENT_TYPES,
  API_LOG_REQUIRED,
  type ApiCallerRoute,
  type ApiCallers,
  type ApiInsideCall,
  type ApiLogColumn,
  type ApiLogFault,
  type ApiLogImport,
  type ApiLogPeriod,
  type ApiLogPersonal,
  type ApiLookMissing,
  type ApiOutsideCaller,
  type ImportApiLogQuery,
} from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, invalidFields, reasonOf } from '../../shell/errors'
import { MISSING_KEYS as CODE_MISSING_KEYS } from '../impact/model'
import { usesProblem } from '../code-uses/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const L = API_CALLER_LIMITS

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** A calendar day has no time zone: `2026-11-30` is that day everywhere. */
export const dayWords = (day: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC' })
export const periodWords = (period: Pick<ApiLogPeriod, 'from' | 'to'>): { from: string; to: string } => ({ from: dayWords(period.from), to: dayWords(period.to) })

/** `GET /orders/{id}`, `sends orders.created`. */
export const routeWords = (route: Pick<ApiCallerRoute, 'id' | 'method' | 'path'>): string => (route.method === null ? route.id : `${route.method.toUpperCase()} ${route.path}`)

// ── the routes that a list shows ────────────────────────────────────────────

export const CALLERS_FILTERS = ['all', 'called', 'unknown', 'quiet', 'gone'] as const
export type CallersFilter = (typeof CALLERS_FILTERS)[number]
export const FILTER_KEYS: Readonly<Record<CallersFilter, string>> = {
  all: 'specs.apiCallers.filter.all',
  called: 'specs.apiCallers.filter.called',
  unknown: 'specs.apiCallers.filter.unknown',
  quiet: 'specs.apiCallers.filter.quiet',
  gone: 'specs.apiCallers.filter.gone',
}

/** A test is no caller: it changes with its program (docs/specs/api-callers.md). */
export const isCalled = (route: Pick<ApiCallerRoute, 'inside' | 'outside'>): boolean => route.inside + route.outside > 0
const FITS: Readonly<Record<CallersFilter, (route: ApiCallerRoute) => boolean>> = {
  all: () => true,
  called: isCalled,
  unknown: (r) => !isCalled(r),
  quiet: (r) => r.quietMonths !== null,
  gone: (r) => r.isGone,
}

export interface ShownRoute {
  route: ApiCallerRoute
  /** Its place in the answer: calls and callers name it. */
  at: number
}

/** The routes of a filter that hold every word: as the API lists them, those that nobody called for longest first under `quiet`. */
export function shownRoutes(routes: readonly ApiCallerRoute[], filter: CallersFilter, query: string): ShownRoute[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = routes.flatMap((route, at) => {
    const text = routeWords(route).toLowerCase()
    return FITS[filter](route) && words.every((word) => text.includes(word)) ? [{ route, at }] : []
  })
  return filter === 'quiet' ? shown.sort((a, b) => b.route.quietMonths! - a.route.quietMonths! || a.at - b.at) : shown
}

export const filterCounts = (routes: readonly ApiCallerRoute[]): Record<CallersFilter, number> =>
  Object.fromEntries(CALLERS_FILTERS.map((name) => [name, routes.filter(FITS[name]).length])) as Record<CallersFilter, number>

// ── the callers of a route ──────────────────────────────────────────────────

export interface RepositoryCalls {
  repository: string
  calls: ApiInsideCall[]
}
/** By repository in the order they come, in each those of programs before those of tests. */
export function callsAt(inside: readonly ApiInsideCall[], at: number): RepositoryCalls[] {
  const byRepository = Map.groupBy(inside.filter((c) => c.route === at), (c) => c.repository)
  return [...byRepository].map(([repository, calls]) => ({ repository, calls }))
}

export const outsideAt = (outside: readonly ApiOutsideCaller[], at: number | null): ApiOutsideCaller[] => outside.filter((c) => c.route === at)

/**
 * What an opened route lists before "Show all": the first calls in code, and the first callers outside with room of their
 * own. Those outside are whom a change has to be told, so a route with many calls in tests does not hide them behind the button.
 */
export function shownCallers(inside: readonly RepositoryCalls[], outside: readonly ApiOutsideCaller[], room: number): { inside: RepositoryCalls[]; outside: ApiOutsideCaller[]; isCut: boolean } {
  let left = room
  const calls = inside.map(({ repository, calls: all }) => {
    const part = all.slice(0, Math.max(left, 0))
    left -= part.length
    return { repository, calls: part }
  })
  return { inside: calls.filter((r) => r.calls.length > 0), outside: outside.slice(0, room), isCut: inside.reduce((n, r) => n + r.calls.length, 0) > room || outside.length > room }
}

/** Who is told when the route changes: the owners of the code that calls it, and the contacts of those outside. */
export function whomToTell(callers: Pick<ApiCallers, 'inside' | 'outside'>, at: number): string[] {
  return [...new Set([...callers.inside.filter((c) => c.route === at && !c.isTest).flatMap((c) => c.owners), ...outsideAt(callers.outside, at).flatMap((c) => (c.contact === null ? [] : [c.contact]))])]
}

/** The routes that a caller added by hand can have: those it has first, also when the contract does not have them any more. */
export const routesToChoose = (own: readonly string[], routes: readonly Pick<ApiCallerRoute, 'id' | 'isGone'>[]): string[] => [...new Set([...own, ...routes.filter((r) => !r.isGone).map((r) => r.id)])]

// ── the last look at the code ───────────────────────────────────────────────

const MISSING_KEYS: Readonly<Record<ApiLookMissing, string>> = {
  asleep: CODE_MISSING_KEYS.asleep,
  starting: CODE_MISSING_KEYS.starting,
  building: CODE_MISSING_KEYS.building,
  not_fetched: CODE_MISSING_KEYS.not_fetched,
  fetch_failed: CODE_MISSING_KEYS.fetch_failed,
  timeout: 'specs.apiCallers.missing.timeout',
  no_answer: CODE_MISSING_KEYS.no_answer,
  old_version: CODE_MISSING_KEYS.old_version,
  start_failed: CODE_MISSING_KEYS.start_failed,
  too_many_repositories: 'specs.apiCallers.missing.notKeptOpen',
  repository_removed: CODE_MISSING_KEYS.repository_removed,
  no_repository: 'specs.apiCallers.missing.noRepository',
  no_routes: 'specs.apiCallers.missing.noRoutes',
}
/** What starting the agent's machine may mend. */
const WAKES: ReadonlySet<ApiLookMissing> = new Set(['asleep', 'not_fetched', 'start_failed'])

/** What a look could not read, each sentence once with the repositories it is about. */
export function missingOf(missing: NonNullable<ApiCallers['look']>['missing']): { lines: Array<{ key: string; repositories: string[] }>; wakes: boolean } {
  const lines = new Map<string, { key: string; repositories: string[] }>()
  for (const { reason, repository } of missing) {
    const key = MISSING_KEYS[reason]
    const line = lines.get(key) ?? { key, repositories: [] }
    if (repository && !line.repositories.includes(repository)) line.repositories.push(repository)
    lines.set(key, line)
  }
  return { lines: [...lines.values()], wakes: missing.some((m) => WAKES.has(m.reason)) }
}

// ── a refused request ───────────────────────────────────────────────────────

export type CallersField = 'name' | 'routes' | 'due'
export type CallersProblem = Omit<SpecsProblem, 'field'> & { field?: CallersField; /** What it was about is not there any more: read it all again. */ stale?: boolean }

export function callersProblem(error: unknown): CallersProblem {
  const [code, reason] = [codeOf(error), reasonOf(error)]
  if (code === 'feature_disabled') return { key: 'specs.apiCallers.errors.off' }
  if (code === 'conflict' && reason === 'name_taken') return { key: 'specs.apiCallers.errors.nameTaken', field: 'name' }
  if (code === 'limit_reached') {
    const max = formatNumber(detailNumber(error, 'max') ?? 0)
    return { key: detailString(error, 'limit') === 'api_callers' ? 'specs.apiCallers.errors.tooManyCallers' : 'specs.apiCallers.errors.tooManyLogs', values: { max } }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some((f) => f.includes('routes'))) return { key: 'specs.apiCallers.errors.routeGone', field: 'routes' }
    if (fields.some((f) => f.endsWith('due'))) return { key: 'specs.apiCallers.plan.duePast', field: 'due' }
  }
  const { field: _, ...problem } = specsProblem(error)
  return problem.gone ? { key: 'specs.apiCallers.errors.gone', stale: true } : problem
}
/** What is there now, when somebody else wrote since the person began (null: it was taken away); undefined for any other refusal. */
export function currentOf<T extends object>(error: unknown): T | null | undefined {
  if (codeOf(error) !== 'version_conflict') return undefined
  const { current } = detailsOf(error)
  return typeof current === 'object' && current !== null ? (current as T) : null
}
/** A look can start the project's agent, which has reasons of its own not to. */
export function lookProblem(error: unknown): CallersProblem {
  if (codeOf(error) === 'feature_disabled') return callersProblem(error)
  const { field: _, ...problem } = usesProblem(error)
  return problem
}

// ── the import of a log ─────────────────────────────────────────────────────

/** What a file chooser offers; what a file really is, the platform finds out. */
export const LOG_ACCEPT = '.csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The file went away or was changed since it was chosen. */
export class FileGone extends Error {}

/** The body of an import: the file as it is now. */
export async function bodyOf(file: File): Promise<{ contentType: string; bytes: Uint8Array }> {
  const bytes = await file.arrayBuffer().then(
    (buffer) => new Uint8Array(buffer),
    () => {
      throw new FileGone()
    },
  )
  return { contentType: API_LOG_CONTENT_TYPES[/\.xlsx$/i.test(file.name) ? 1 : 0], bytes }
}

/** What each column of the file can be, in the order of the form. */
export const COLUMN_KEYS: Readonly<Record<ApiLogColumn, { name: string; hint: string }>> = {
  route: { name: 'specs.apiCallers.import.column.route', hint: 'specs.apiCallers.import.column.routeHint' },
  method: { name: 'specs.apiCallers.import.column.method', hint: 'specs.apiCallers.import.column.methodHint' },
  caller: { name: 'specs.apiCallers.import.column.caller', hint: 'specs.apiCallers.import.column.callerHint' },
  calls: { name: 'specs.apiCallers.import.column.calls', hint: 'specs.apiCallers.import.column.callsHint' },
  lastSeen: { name: 'specs.apiCallers.import.column.lastSeen', hint: 'specs.apiCallers.import.column.lastSeenHint' },
}
export const isRequired = (column: ApiLogColumn): boolean => (API_LOG_REQUIRED as readonly ApiLogColumn[]).includes(column)

export type DateOrder = NonNullable<ImportApiLogQuery['dates']>
export interface LogForm {
  name: string
  /** Null for a CSV file. */
  sheet: string | null
  columns: ApiLogImport['columns']
  prefix: string
  from: string
  to: string
  /** What the person said of days that can be read in two ways. */
  dates: DateOrder | null
}

/** The form for what the platform proposes of a file or another sheet; what the person wrote stays. */
export function formOf(answer: Pick<ApiLogImport, 'columns' | 'file' | 'prefix' | 'days'>, before: LogForm | null): LogForm {
  return {
    name: before?.name ?? '',
    sheet: answer.file.sheets.find((s) => s.isRead)?.name ?? null,
    columns: answer.columns,
    prefix: answer.prefix ?? '',
    from: before?.from ?? '',
    // no log ends before the last call in it; where it begins, the file does not say
    to: before?.to || (answer.days && answer.days.order !== 'ambiguous' ? answer.days.last : ''),
    dates: null,
  }
}

/** The form with `column` taken from another heading, which then stands for nothing else. */
export function withColumn(form: LogForm, column: ApiLogColumn, heading: string): LogForm {
  const columns = Object.fromEntries(Object.entries(form.columns).filter(([name, own]) => name !== column && own !== heading)) as LogForm['columns']
  return { ...form, dates: column === 'lastSeen' ? null : form.dates, columns: heading === '' ? columns : { ...columns, [column]: heading } }
}

export type LogField = ApiLogColumn | 'name' | 'prefix' | 'from' | 'to' | 'dates'
/** In the order of the form: the first with a fault takes the focus. */
export const LOG_FIELDS: readonly LogField[] = ['name', 'from', 'to', 'route', 'method', 'caller', 'calls', 'lastSeen', 'dates', 'prefix']
const PREFIX = /^\/[^\s?#]*$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** What stands in the way of an import. `days`: those that the platform read in the file. */
export function formFaults(form: LogForm, days: ApiLogImport['days'], today: string): Partial<Record<LogField, Words>> {
  const faults: Partial<Record<LogField, Words>> = {}
  if (form.name.trim() === '') faults.name = { key: 'specs.apiCallers.import.nameMissing' }
  for (const column of API_LOG_REQUIRED) if (form.columns[column] === undefined) faults[column] = { key: 'specs.apiCallers.import.columnMissing' }
  if (!DAY.test(form.from)) faults.from = { key: 'specs.apiCallers.import.dayMissing' }
  if (!DAY.test(form.to)) faults.to = { key: 'specs.apiCallers.import.dayMissing' }
  else if (form.to > today) faults.to = { key: 'specs.apiCallers.import.future' }
  else if (!faults.from && form.from > form.to) faults.to = { key: 'specs.apiCallers.import.backwards' }
  else if (days && days.order !== 'ambiguous' && days.last > form.to) faults.to = { key: 'specs.apiCallers.import.outsidePeriod', values: { day: dayWords(days.last) } }
  if (days?.order === 'ambiguous' && form.dates === null) faults.dates = { key: 'specs.apiCallers.import.datesMissing' }
  const prefix = form.prefix.trim()
  if (prefix !== '' && !PREFIX.test(prefix)) faults.prefix = { key: 'specs.apiCallers.import.prefixWrong' }
  return faults
}

/** What the platform needs to say what an import would do: the name and the period can still be missing. */
export const canCheck = (form: LogForm): boolean => API_LOG_REQUIRED.every((c) => form.columns[c] !== undefined) && (form.prefix.trim() === '' || PREFIX.test(form.prefix.trim()))

export function queryOf(form: LogForm, isCheck: boolean): ImportApiLogQuery {
  const [name, prefix] = [form.name.trim(), form.prefix.trim()]
  return {
    check: isCheck ? 'true' : 'false',
    ...(name === '' ? {} : { name }),
    ...(form.sheet === null ? {} : { sheet: form.sheet }),
    ...form.columns,
    ...(prefix === '' ? {} : { prefix }),
    // a day is asked about only as a whole
    ...(DAY.test(form.from) ? { from: form.from } : {}),
    ...(DAY.test(form.to) ? { to: form.to } : {}),
    ...(form.dates === null ? {} : { dates: form.dates }),
  }
}
/** Another sheet has other columns: they are proposed again. */
export const proposalQuery = (sheet: string | null): ImportApiLogQuery => ({ check: 'true', ...(sheet === null ? {} : { sheet }) })

/** The day it is here: no log covers a later one. */
export const todayOf = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

export const PERSONAL_KEYS: Readonly<Record<ApiLogPersonal, string>> = {
  person: 'specs.apiCallers.import.personal.person',
  email: 'specs.apiCallers.import.personal.email',
  phone: 'specs.apiCallers.import.personal.phone',
  address: 'specs.apiCallers.import.personal.address',
  ip_address: 'specs.apiCallers.import.personal.ipAddress',
  birth_date: 'specs.apiCallers.import.personal.birthDate',
  national_id: 'specs.apiCallers.import.personal.nationalId',
  iban: 'specs.apiCallers.import.personal.iban',
  card: 'specs.apiCallers.import.personal.card',
  secret: 'specs.apiCallers.import.personal.secret',
}

const FAULT_KEYS: Readonly<Record<ApiLogFault, string>> = {
  unreadable: 'specs.apiCallers.import.fault.unreadable',
  empty: 'specs.apiCallers.import.fault.empty',
  one_column: 'specs.apiCallers.import.fault.oneColumn',
  old_excel: 'specs.apiCallers.import.fault.oldExcel',
  too_large: 'specs.apiCallers.import.fault.tooLarge',
  too_many_rows: 'specs.apiCallers.import.fault.tooManyRows',
  too_many_columns: 'specs.apiCallers.import.fault.tooManyColumns',
  no_rows: 'specs.apiCallers.import.fault.noRows',
  sheet_unknown: 'specs.apiCallers.import.fault.changed',
  column_unknown: 'specs.apiCallers.import.fault.changed',
  column_missing: 'specs.apiCallers.import.columnMissing',
  column_twice: 'specs.apiCallers.import.fault.columnTwice',
  personal_data: 'specs.apiCallers.import.fault.personal',
  name_missing: 'specs.apiCallers.import.nameMissing',
  period_missing: 'specs.apiCallers.import.fault.periodMissing',
  period_backwards: 'specs.apiCallers.import.backwards',
  period_future: 'specs.apiCallers.import.future',
  outside_period: 'specs.apiCallers.import.fault.outsidePeriod',
  dates_ambiguous: 'specs.apiCallers.import.datesMissing',
  nothing_matched: 'specs.apiCallers.import.nothingMatched',
  too_many_callers: 'specs.apiCallers.import.fault.tooManyCallers',
  contract_unreadable: 'specs.apiCallers.import.fault.contractUnreadable',
}
/** The limits that the words name, in the person's language. */
export const limitWords = () => ({ megabytes: formatNumber(L.fileBytes / 1024 / 1024), rows: formatNumber(L.rows), columns: formatNumber(L.columns), callers: formatNumber(L.pairs) })

const isFault = (reason: string | undefined): reason is ApiLogFault => reason !== undefined && Object.hasOwn(FAULT_KEYS, reason)
export function importProblem(error: unknown): CallersProblem {
  if (error instanceof FileGone) return { key: 'specs.apiCallers.import.fault.fileGone' }
  if (codeOf(error) === 'payload_too_large') return tooLarge()
  const reason = reasonOf(error)
  if (codeOf(error) === 'validation_failed' && isFault(reason)) return { key: FAULT_KEYS[reason], values: { ...limitWords(), column: detailString(error, 'column') ?? '' } }
  return callersProblem(error)
}
export const tooLarge = (): CallersProblem => ({ key: FAULT_KEYS.too_large, values: limitWords() })
