/**
 * DBR-8: a file that says what production called, as names with their number of calls: a table from an access log, a gateway, a
 * scheduler or a mainframe's usage records (CSV or `.xlsx`), or a coverage file (LCOV, or the XML of Cobertura or JaCoCo). Pure:
 * bytes in, names out.
 *
 * What the file cannot say is refused and never guessed: a cell that is no number of calls is not taken for none.
 */
import { UNUSED_CODE_LIMITS, type UsageListFormat, type UsageListKind, type UsageListRefusal } from '@nexgile/platform-client'
import { scanPersonalData } from '@nexgile/shared/personal-data'
import { attributesOf, childOf, childrenOf, readXml, type XmlElement } from '@nexgile/shared/codebase-index/xml-elements'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'
import { decodeText } from '@nexgile/file-readers/encoding'
import { readTableSheets, TableFileFault, type RawSheet } from '@nexgile/file-readers/table-file'
import type { DayOrder } from '@nexgile/spec-model/written-days'
import { dayOfWord, orderOfDays } from '../config-tables/flags-file.ts'
import { addressOf, pathOf } from './names.ts'

const L = UNUSED_CODE_LIMITS
/** Rows of a table: a list by day has a name many times. */
const ROWS = 200_000
const TABLE = { cells: 2_000_000, csvRows: ROWS + 1, partBytes: 128 * 1024 * 1024 }
/** Rows above a table's heading: a title, the day of the report. */
const ROWS_ABOVE = 15
const NAMED_ROWS = 10
const MAX_CALLS = 2_000_000_000

export interface RefusedAt {
  rows?: number[]
  count?: number
  max?: number
}
/** 422 `usage_list_refused`: why a file cannot be a list of calls. Never a value of the file. */
export class UsageListRefused extends ApiError {
  constructor(
    readonly reason: UsageListRefusal,
    readonly at: RefusedAt = {},
  ) {
    super('usage_list_refused', undefined, { details: { reason, ...at } })
  }
}

/** A name with its calls. Of a coverage file: a function, or the file itself where the name is ''. */
export interface UsageEntry {
  name: string
  file: string | null
  calls: number
}

/** One row as the file has it. */
interface Said {
  name: string
  method: string
  file: string | null
  /** Null: the file has only the day of the last call. */
  calls: number | null
  last: string | null
}

export interface ReadUsageFile {
  format: UsageListFormat
  sheets: string[]
  sheet: string | null
  kind: UsageListKind | null
  /** The period that the file itself names. */
  from: string | null
  to: string | null
  said: Said[]
}

// ── a table ──────────────────────────────────────────────────────────────────

const plain = (name: string) =>
  name
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const ROUTE_NAMES = ['route', 'endpoint', 'request path', 'request uri', 'request url', 'uri', 'url', 'path', 'resource path', 'resource', 'request', 'address', 'api', 'pfad', 'adresse', 'endpunkt']
const PROGRAM_NAMES = ['program', 'program name', 'programname', 'pgm', 'pgm name', 'load module', 'module', 'module name', 'member', 'job', 'job name', 'jobname', 'job id', 'script', 'command', 'task', 'task name', 'transaction', 'tcode', 'transaction code', 'report', 'programm', 'programmname', 'auftrag', 'skript']
const ROUTINE_NAMES = ['procedure', 'procedure name', 'proc name', 'routine', 'routine name', 'function', 'function name', 'stored procedure', 'subprogram', 'prozedur', 'funktion']
const PACKAGE_NAMES = ['package', 'package name', 'object name', 'object', 'class', 'class name', 'paket']
const ANY_NAMES = ['name', 'operation', 'operation name', 'item', 'bezeichnung']
const METHODS = ['method', 'http method', 'request method', 'verb', 'methode']
const CALLS = ['calls', 'call count', 'number of calls', 'no of calls', 'count', 'counts', 'hits', 'hit count', 'requests', 'request count', 'number of requests', 'total requests', 'executions', 'execution count', 'exec count', 'execs', 'runs', 'run count', 'number of runs', 'times run', 'starts', 'invocations', 'invocation count', 'usage count', 'use count', 'uses', 'usage', 'times used', 'total', 'total calls', 'sum', 'aufrufe', 'anzahl', 'anzahl aufrufe', 'zugriffe', 'anfragen', 'ausführungen', 'läufe', 'starts gesamt']
const LAST = ['last used', 'last use', 'last run', 'last call', 'last called', 'last execution', 'last executed', 'last execution time', 'last seen', 'last start', 'last started', 'last run date', 'last used date', 'date last used', 'last request', 'last accessed', 'last access', 'zuletzt', 'zuletzt verwendet', 'zuletzt benutzt', 'letzter lauf', 'letzter aufruf', 'letzte ausführung']
const DAYS = ['date', 'day', 'month', 'period', 'week', 'datum', 'tag', 'monat', 'zeitraum']
const NEVER = /^(?:never|none|null|n\/a|nie|-|–|—)?$/i

/** A number of calls as programs write it: `1,234`, `1 234`, `12.0`, `1.2E+05`; null for anything else. */
export function callsOf(word: string): number | null {
  const text = word.trim()
  let calls: number
  if (/^\d+$/.test(text)) calls = Number(text)
  else if (/^\d{1,3}(?:([.,' \u00a0\u202f’])\d{3})(?:\1\d{3})*$/u.test(text)) calls = Number(text.replace(/\D/g, ''))
  else if (/^\d+[.,]\d+$/.test(text) || /^\d+(?:[.,]\d+)?e\+?\d{1,2}$/i.test(text)) calls = Number(text.replace(',', '.'))
  else return null
  // a part of a call is one
  return Math.min(Math.ceil(calls), MAX_CALLS)
}

/** The first and the last day of `2026-03`, or of a day. */
function daysOf(word: string, order: DayOrder): [string, string] | null {
  const month = /^(\d{4})[-/.](\d{1,2})$/.exec(word.trim())
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) {
    const [year, at] = [Number(month[1]), Number(month[2])]
    return [`${year}-${String(at).padStart(2, '0')}-01`, new Date(Date.UTC(year, at, 0)).toISOString().slice(0, 10)]
  }
  const day = dayOfWord(word, order)
  return day === null ? null : [day, day]
}

interface Columns {
  name: number
  kind: UsageListKind | null
  package: number
  method: number
  calls: number
  last: number
  day: number
}

function columnsOf(cells: readonly string[]): Columns | null {
  const headings = cells.map(plain)
  // in the order of the names: `job` before `name`
  const at = (names: readonly string[], not: readonly number[] = []) => names.map((name) => headings.findIndex((h, i) => h === name && !not.includes(i))).find((i) => i >= 0) ?? -1
  const calls = at(CALLS)
  const last = at(LAST, [calls])
  const taken = [calls, last]
  const [route, program, routine] = [at(ROUTE_NAMES, taken), at(PROGRAM_NAMES, taken), at(ROUTINE_NAMES, taken)]
  const inside = at(PACKAGE_NAMES, [...taken, routine])
  const method = at(METHODS)
  const [name, kind] = routine >= 0 ? [routine, 'routines' as const] : route >= 0 ? [route, 'routes' as const] : program >= 0 ? [program, 'programs' as const] : inside >= 0 ? [inside, 'routines' as const] : [at(ANY_NAMES, taken), method >= 0 ? ('routes' as const) : null]
  if (name < 0 && calls < 0 && last < 0) return null
  return { name, kind, package: routine >= 0 ? inside : -1, method, calls, last, day: at(DAYS, [...taken, name]) }
}

/** Without a heading: a column of names beside one of numbers, as a command line writes them. */
function bareColumns(rows: RawSheet['rows']): Columns | null {
  const sample = rows.slice(0, 50)
  if (sample.some((row) => row.cells.length !== 2)) return null
  const calls = [0, 1].find((column) => sample.every((row) => /^\d+$/.test(row.cells[column]!.trim())))
  const name = calls === undefined ? -1 : 1 - calls
  if (calls === undefined || sample.every((row) => /^\d*$/.test(row.cells[name]!.trim()))) return null
  return { name, kind: null, package: -1, method: -1, calls, last: -1, day: -1 }
}

const isWhole = ({ name, calls, last }: Columns): boolean => name >= 0 && (calls >= 0 || last >= 0)

/** The row with the headings, -1 where there is none, and what its columns are; null when nothing says so. */
function headingOf(sheet: RawSheet): { heading: number; columns: Columns } | null {
  let found: { heading: number; columns: Columns } | null = null
  for (let heading = 0; heading < Math.min(ROWS_ABOVE, sheet.rows.length); heading++) {
    const columns = columnsOf(sheet.rows[heading]!.cells)
    if (columns && isWhole(columns)) return { heading, columns }
    if (columns) found ??= { heading, columns }
  }
  if (found) return found
  const columns = bareColumns(sheet.rows)
  return columns && { heading: -1, columns }
}

function fromTable(bytes: Uint8Array, wanted: string | undefined): ReadUsageFile {
  let found: RawSheet[]
  try {
    found = readTableSheets(bytes, TABLE)
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    // names alone: nothing says how often
    throw new UsageListRefused(err.fault === 'one_column' ? 'no_calls' : err.fault)
  }
  const isCsv = found[0]!.name === null
  // a workbook often begins with a cover or with notes
  const fits = (s: RawSheet) => {
    const its = s.hidden ? null : headingOf(s)
    return its !== null && isWhole(its.columns)
  }
  const sheet = isCsv ? found[0]! : wanted === undefined ? (found.find(fits) ?? found[0]!) : found.find((s) => s.name === wanted)
  if (!sheet) throw new UsageListRefused('no_sheet')
  if (sheet.isStopped) throw new UsageListRefused('too_large')

  const its = headingOf(sheet)
  if (!its || its.columns.name < 0) throw new UsageListRefused('no_name')
  const { heading, columns } = its
  if (columns.calls < 0 && columns.last < 0) throw new UsageListRefused('no_calls')

  const said: Said[] = []
  const unread: number[] = []
  let [from, to]: [string | null, string | null] = [null, null]
  let last = { name: '', package: '' }
  const below = sheet.rows.slice(heading + 1)
  const [lastOrder, dayOrder] = [columns.last, columns.day].map((column) => orderOfDays(column < 0 ? [] : below.map((row) => row.cells[column] ?? '')))
  for (const row of below) {
    const cell = (column: number) => (column < 0 ? '' : (row.cells[column] ?? '').trim())
    let name = cell(columns.name)
    // a total below, or a cell that was made one with those above it
    if (name === '' && cell(columns.calls) === '') continue
    if (name === '') name = columns.method >= 0 ? last.name : ''
    if (name === '' || /^(?:total|sum|summe|gesamt)$/i.test(name)) continue
    const inside = cell(columns.package) || (columns.package >= 0 ? last.package : '')
    last = { name, package: inside }
    const calls = columns.calls < 0 ? null : callsOf(cell(columns.calls))
    const day = dayOfWord(cell(columns.last), lastOrder)
    if ((columns.calls >= 0 && calls === null) || (columns.calls < 0 && day === null && !NEVER.test(cell(columns.last)))) unread.push(row.number)
    const days = columns.day < 0 ? null : daysOf(cell(columns.day), dayOrder)
    if (days) {
      if (from === null || days[0] < from) from = days[0]
      if (to === null || days[1] > to) to = days[1]
    }
    said.push({ name: (inside && inside !== name ? `${inside}.${name}` : name).slice(0, 4 * L.nameChars), method: cell(columns.method), file: null, calls, last: columns.calls < 0 ? day : null })
  }
  if (unread.length > 0) throw new UsageListRefused('calls_unread', { rows: unread.slice(0, NAMED_ROWS), count: unread.length })
  const kind = columns.kind ?? (said.length > 0 && said.every((s) => /^(?:[A-Z]+ +)?(?:https?:\/\/|\/)\S*$/.test(s.name)) ? 'routes' : null)
  return { format: 'table', sheets: isCsv ? [] : found.map((s) => s.name!).slice(0, L.sheets), sheet: sheet.name, kind, from, to, said }
}

// ── coverage ─────────────────────────────────────────────────────────────────

const covered = (name: string, file: string, calls: number): Said => ({ name, method: '', file, calls: Math.min(calls, MAX_CALLS), last: null })
const number = (word: string | undefined) => {
  const value = Number(word)
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0
}

/** LCOV: `FN`/`FNDA` name the functions of a file, or in newer files `FNL`/`FNA`; `DA` counts its lines. */
function fromLcov(text: string): Said[] {
  const said: Said[] = []
  let file: string | null = null
  let lines = 0
  let functions = new Map<string, number>()
  const end = () => {
    if (file !== null) {
      const calls = Math.max(lines, ...functions.values(), 0)
      said.push(covered('', file, calls), ...[...functions].map(([name, count]) => covered(name, file!, count)))
    }
    ;[file, lines, functions] = [null, 0, new Map()]
  }
  for (const row of text.split(/\r?\n/)) {
    const at = row.indexOf(':')
    const [key, rest] = at < 0 ? [row.trim(), ''] : [row.slice(0, at).trim(), row.slice(at + 1)]
    if (key === 'SF') {
      end()
      file = rest
    } else if (key === 'FN') {
      const name = /^\d+,(?:\d+,)?(.+)$/.exec(rest)?.[1]
      if (name && !functions.has(name)) functions.set(name, 0)
    } else if (key === 'FNDA' || key === 'FNA') {
      const read = key === 'FNDA' ? /^(\d+),(.+)$/.exec(rest) : /^\d+,(\d+),(.+)$/.exec(rest)
      if (read) functions.set(read[2]!, Math.max(functions.get(read[2]!) ?? 0, number(read[1])))
    } else if (key === 'DA') lines = Math.max(lines, number(rest.split(',')[1]))
    else if (key === 'end_of_record') end()
  }
  end()
  return said
}

/** The most calls of a line below `of`. */
const lineHits = (of: XmlElement | undefined): number => childrenOf(childOf(of, 'lines'), 'line').reduce((most, line) => Math.max(most, number(attributesOf(line).get('hits'))), 0)

function fromCobertura(root: XmlElement): Said[] {
  const said: Said[] = []
  for (const of of childrenOf(childOf(root, 'packages'), 'package')) {
    for (const type of childrenOf(childOf(of, 'classes'), 'class')) {
      const about = attributesOf(type)
      const file = about.get('filename')
      if (!file) continue
      // .NET writes what awaits as a class of its own: `Orders/<LoadAsync>d__4` with the method `MoveNext`
      const awaits = /<(\w+)>d__\d+$/.exec(about.get('name') ?? '')?.[1]
      let most = lineHits(type)
      for (const method of childrenOf(childOf(type, 'methods'), 'method')) {
        const own = attributesOf(method)
        const hits = Math.max(number(own.get('hits')), lineHits(method), number(own.get('line-rate')))
        most = Math.max(most, hits)
        const name = awaits && own.get('name') === 'MoveNext' ? awaits : own.get('name')
        if (name) said.push(covered(name, file, hits))
      }
      said.push(covered('', file, most))
    }
  }
  return said
}

function fromJacoco(root: XmlElement): Said[] {
  const said: Said[] = []
  const packages = (of: XmlElement): XmlElement[] => [...childrenOf(of, 'package'), ...childrenOf(of, 'group').flatMap(packages)]
  const ran = (of: XmlElement, type: string) => number(childrenOf(of, 'counter').map(attributesOf).find((c) => c.get('type') === type)?.get('covered'))
  for (const of of packages(root)) {
    const folder = attributesOf(of).get('name') ?? ''
    const place = (name: string) => (folder === '' ? name : `${folder}/${name}`)
    for (const source of childrenOf(of, 'sourcefile')) said.push(covered('', place(attributesOf(source).get('name') ?? ''), ran(source, 'INSTRUCTION') > 0 ? 1 : 0))
    for (const type of childrenOf(of, 'class')) {
      const file = attributesOf(type).get('sourcefilename')
      if (!file) continue
      for (const method of childrenOf(type, 'method')) said.push(covered(attributesOf(method).get('name') ?? '', place(file), ran(method, 'METHOD') > 0 ? 1 : 0))
    }
  }
  return said
}

/** The days on which JaCoCo recorded, and the day of a Cobertura file. */
function periodOf(root: XmlElement): Pick<ReadUsageFile, 'from' | 'to'> {
  const dayAt = (time: string | undefined) => {
    const at = number(time) * (number(time) < 100_000_000_000 ? 1000 : 1)
    return at > 631_152_000_000 && at < 4_102_444_800_000 ? new Date(at).toISOString().slice(0, 10) : null
  }
  if (root.name === 'coverage') return { from: null, to: dayAt(attributesOf(root).get('timestamp')) }
  const sessions = childrenOf(root, 'sessioninfo').map(attributesOf)
  const days = (name: string) => sessions.map((s) => dayAt(s.get(name))).filter((day) => day !== null).sort()
  return { from: days('start')[0] ?? null, to: days('dump').at(-1) ?? null }
}

function fromCoverage(text: string): ReadUsageFile | null {
  const file = { sheets: [], sheet: null, kind: 'coverage' as const }
  if (/^SF:/m.test(text) && /^end_of_record\s*$/m.test(text)) return { ...file, format: 'lcov', from: null, to: null, said: fromLcov(text) }
  if (!text.trimStart().startsWith('<')) return null
  let damaged = false
  // these files declare a document type: it is passed over, and nothing outside of the file is ever read
  const root = readXml(text, (problem) => (damaged ||= problem !== 'document_type'))
  if (!root || damaged) throw new UsageListRefused('unreadable')
  if (root.name === 'coverage' && childOf(root, 'packages')) return { ...file, format: 'cobertura', ...periodOf(root), said: fromCobertura(root) }
  if (root.name === 'report') return { ...file, format: 'jacoco', ...periodOf(root), said: fromJacoco(root) }
  throw new UsageListRefused('unreadable')
}

// ── what is taken over ───────────────────────────────────────────────────────

/** Reads the file; throws `UsageListRefused` for one that says nothing of calls. */
export function readUsageFile(bytes: Uint8Array, sheet?: string): ReadUsageFile {
  if (bytes.length > L.fileBytes) throw new UsageListRefused('too_large')
  const start = Buffer.from(bytes.subarray(0, 2)).toString('latin1')
  let read: ReadUsageFile | null = null
  if (start !== 'PK' && bytes[0] !== 0xd0) {
    let text: string
    try {
      text = decodeText(bytes).text.replace(/^\ufeff/, '')
    } catch {
      throw new UsageListRefused('unreadable')
    }
    read = fromCoverage(text)
  }
  read ??= fromTable(bytes, sheet)
  if (read.said.length === 0) throw new UsageListRefused('empty')
  return read
}

/** A function without a name of its own, or one that a compiler made. */
const NAMELESS = /^\(?anonymous|^<|\$lambda|^lambda\$|\$\d+$|^\.c?ctor$/i

/**
 * The names with their calls, each once. `from`: the first day of the period, for a file that has only the day of the last call: one
 * from before it is none. Names with personal data or a secret in them are not taken over (`dropped`).
 */
export function entriesOf(read: ReadUsageFile, kind: UsageListKind | null, from: string | null): { entries: UsageEntry[]; dropped: number } {
  const all = new Map<string, UsageEntry>()
  for (const said of read.said) {
    const calls = said.calls ?? (said.last !== null && (from === null || said.last >= from) ? 1 : 0)
    const file = said.file === null ? null : pathOf(said.file)
    if (file === '' || (file !== null && NAMELESS.test(said.name))) continue
    const name = Array.from(kind === 'routes' ? addressOf(said.name, said.method) : said.name.replace(/\s+/g, ' ').trim()).slice(0, L.nameChars).join('')
    const id = JSON.stringify([file, name])
    const known = all.get(id)
    // a coverage file counts a function once for each of its forms; a table has a name once for each day
    if (known) known.calls = Math.min(file === null ? known.calls + calls : Math.max(known.calls, calls), MAX_CALLS)
    else all.set(id, { name, file: file === null ? null : file.slice(-1000), calls })
  }
  const entries = [...all.values()]
  if (entries.length > L.entries) throw new UsageListRefused('too_many_names', { count: entries.length, max: L.entries })
  const words = entries.map((e) => (e.file === null ? e.name : `${e.file} ${e.name}`))
  const bad = personalOf(words)
  const kept = entries.filter((_, i) => !bad.has(i))
  if (kept.length === 0) throw new UsageListRefused('empty')
  return { entries: kept, dropped: bad.size }
}

/** Which of these words hold what looks like personal data or a secret. */
function personalOf(words: readonly string[]): Set<number> {
  const bad = new Set<number>()
  const text = words.join('\n')
  let word = 0
  let end = words[0]?.length ?? 0
  for (const place of scanPersonalData(text, { wrapped: false }).places) {
    while (end < place.start) end += 1 + words[++word]!.length
    bad.add(word)
  }
  if (redactSecretsInText(text) !== text) words.forEach((one, i) => redactSecretsInText(one) !== one && bad.add(i))
  return bad
}
