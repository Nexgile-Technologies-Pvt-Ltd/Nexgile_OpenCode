/**
 * Asks BigQuery over its REST API: https://docs.cloud.google.com/bigquery/docs/reference/rest (read on 28 December 2026).
 *
 * Each question is first made on paper only (`dryRun`), which costs nothing and says how much it would read and which columns come out. Then it
 * is sent as a job with a number of our own, so one whose answer was lost is found again and does not run twice. The job ends over there after
 * its time, and before it reads more than it may.
 */
import { randomUUID } from 'node:crypto'
import { HOST_OF_BIGQUERY } from '@nexgile/agent-connectors/secrets'
import { bigQueryType, CHANGING_IN_BIGQUERY, MOST_SETS, type BigQueryField } from '@nexgile/agent-ontology/from-sql'
import { googleAccess, GoogleAccessProblem, type GoogleAccess } from '../../../models/google-access.ts'
import { type CallFailure, networkFailure } from '../../failure.ts'
import type { RowsInto } from '../../../contracts/index.ts'
import { type AccountReport, type Around, type Column, MAX_CHANGE_MS, type ReadLabel, type Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows, tooLarge, tooSlow } from '../guard.ts'
import type { Dialect, Made, Place, TableColumn } from '../plain.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_MEGABYTES, MOST_SECONDS, type SettingsOf } from '../settings.ts'
import type { SimpleKind } from '../values.ts'
import type { Words } from '../words.ts'
import { afterSending, beforeAsking, bytesOf, endLater, keptFor, labelParts, tooManyBytes } from './asked.ts'
import { shapeOf, strangeAnswer, tooManyRows } from './shape.ts'
import { Caller, LostAnswer, type Said } from './caller.ts'
import { waited } from './pause.ts'
import { baseOf, trusting } from './service.ts'
import { SaidNo, type Answer, type Asked, type Sending, type Service, type TableAt, type Warehouse, WarehouseSession } from './session.ts'

const TITLE = 'BigQuery'
/** Between backticks a name has the same signs for "the next one is only a sign" as a text. */
const quoted = (name: string): string => `\`${name.replace(/[\\`]/g, '\\$&')}\``
const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

const MOST_INT64 = 2n ** 63n - 1n
/** The type that holds each digit of a number. Google turns a smaller one into a larger one by itself, and never back. */
function typeOfNumber(text: string): 'INT64' | 'NUMERIC' | 'BIGNUMERIC' {
  const [whole = '', fraction = ''] = text.replace(/^-/, '').replace(/(\.\d*?)0+$/, '$1').split('.')
  if (fraction === '' && BigInt(whole) <= MOST_INT64) return 'INT64'
  return whole.replace(/^0+/, '').length <= 29 && fraction.length <= 9 ? 'NUMERIC' : 'BIGNUMERIC'
}
const number = (text: string, place: Place): string => {
  const type = typeOfNumber(text)
  return `cast(${place(type === 'INT64' ? text.replace(/\..*$/, '') : text)} as ${type.toLowerCase()})`
}
const asText = ({ kind }: TableColumn, name: string): string => (kind === 'text' ? name : kind === 'json' ? `to_json_string(${name})` : `cast(${name} as string)`)

export const bigqueryDialect: Dialect = {
  quoted,
  place: (at) => `@p${at}`,
  // a file is not carried here only to be left out
  given: ({ kind }, name) => (kind === 'binary' ? `case when ${name} is null then null else 1 end` : name),
  typed({ kind }, text, place) {
    switch (kind) {
      case 'integer': case 'decimal': return number(text, place)
      case 'float': return `cast(${place(text)} as float64)`
      case 'boolean': return `cast(${place(text === '1' || text === 'true' ? 'true' : 'false')} as bool)`
      case 'date': return `cast(${place(text)} as date)`
      case 'time': return `cast(${place(text)} as time)`
      case 'moment': return `cast(${place(text)} as timestamp)`
      default: return `cast(${place(text)} as datetime)`
    }
  },
  number,
  flag: (value, place) => `cast(${place(String(value))} as bool)`,
  compared(column, name, sign, text, place) {
    const plain = `${asText(column, name)} ${sign} ${place(text)}`
    // an order of letters of its own can take two letters for one, such as a wide "A" for a plain one
    return sign === '=' && column.collation ? `(${plain} and upper(collate(${name}, '')) = upper(collate(${place(text)}, '')))` : plain
  },
  beginsWith: (column, name, text, place) => `starts_with(${asText(column, name)}, ${place(text)})`,
  isEmpty: ({ kind }, name) => (kind === 'text' ? `(${name} is null or ${name} = '')` : `(${name} is null)`),
  sorted: (_, name, isDown) => `${name} ${isDown ? 'desc' : 'asc'} nulls last`,
  limited: (text, rows) => `${text} limit ${rows}`,
  // it takes no value beside the text that is none
  nothing: 'null',
  list(items, place) {
    const texts = items.map(String)
    const types = items.every((item) => typeof item === 'number') ? new Set(texts.map(typeOfNumber)) : null
    const type = types === null ? (items.length > 0 && items.every((item) => typeof item === 'boolean') ? 'BOOL' : 'STRING') : types.has('BIGNUMERIC') ? 'BIGNUMERIC' : types.has('NUMERIC') ? 'NUMERIC' : types.size > 0 ? 'INT64' : 'STRING'
    return place(JSON.stringify(texts), `ARRAY<${type}>`)
  },
}

export const bigqueryWords: Words = {
  skipped: /"""(?:[^\\]|\\[\s\S])*?"""|'''(?:[^\\]|\\[\s\S])*?'''|'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|`(?:[^`\\]|\\[\s\S])*`|\/\*[\s\S]*?\*\/|--[^\n]*|#[^\n]*/g,
  changes: /(?<![\w$@.])(insert|update|delete|merge|into|call|create|alter|drop|truncate|grant|revoke|execute|export|load|declare|begin)(?![\w$])/i,
  begins: /^[\s(]*(?:select|with)\b/i,
  refused: [
    { sign: /(?<![\w$.])(?:external_query|ml\s*\.\s*\w+|ai\s*\.\s*\w+)\s*\(/i, why: 'A function that calls another system, or a model, is no read of this database. Take it out.' },
    { sign: /\|>/, why: 'With "|>" one step goes on after another one. Write the read as one query that begins with "select" or "with".' },
  ],
  quoted,
}

type Settings = SettingsOf<'bigquery'>

const KINDS: Record<string, SimpleKind> = {
  STRING: 'text', BYTES: 'binary', INTEGER: 'integer', FLOAT: 'float', NUMERIC: 'decimal', BIGNUMERIC: 'decimal', BOOLEAN: 'boolean', DATE: 'date', DATETIME: 'local_moment', TIMESTAMP: 'moment', TIME: 'time', JSON: 'json', RECORD: 'json',
}
/** Names of types that Google writes in two ways: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/tables#TableFieldSchema */
const kindOf = (field: BigQueryField): SimpleKind => {
  const type = bigQueryType(field)
  if (field.mode === 'REPEATED') return 'json'
  return (type === 'NUMERIC' || type === 'BIGNUMERIC') && field.precision !== undefined && Number(field.scale ?? 0) === 0 ? 'integer' : (KINDS[type] ?? 'text')
}
/** `und:ci`: only what is surely the same. */
const withoutCapitals = (text: string): string => [...text].map((letter) => (letter.toUpperCase().length === letter.length ? letter.toUpperCase() : letter)).join('')

export function bigqueryColumn(field: BigQueryField): TableColumn {
  const kind = kindOf(field)
  const { collation } = field
  return {
    name: field.name, kind, type: bigQueryType(field), canBeEmpty: field.mode !== 'REQUIRED',
    ...((kind === 'moment' || kind === 'local_moment') && { fraction: 6 }), ...(kind === 'decimal' && Number(field.scale ?? 0) > 0 && { digits: Number(field.scale) }), ...(collation && { collation, compared: /:ci$/i.test(collation) ? withoutCapitals : (text: string) => text }),
  }
}

/** Millionths of a second since 1970 as a clock of UTC. */
function clockOfMicros(text: string): string {
  const micros = BigInt(text)
  const part = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n
  const at = new Date(Number((micros - part) / 1_000n))
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999) return '0000-00-00 00:00:00Z'
  return `${at.toISOString().slice(0, 19).replace('T', ' ')}${part === 0n ? '' : `.${String(part).padStart(6, '0').replace(/0+$/, '')}`}Z`
}

type Cell = string | null | { v: Cell }[] | { f: { v: Cell }[] }
/** A cell of an answer in the form that `toJson` (values.ts) reads. A list and a group come as cells inside of a cell, and leave as JSON. */
export function bigqueryCell(field: BigQueryField): (cell: Cell) => string | null {
  const type = bigQueryType(field)
  if (field.mode === 'REPEATED' || type === 'RECORD') return (cell) => (cell === null ? null : jsonOf(cell, field))
  if (type === 'TIMESTAMP') return (cell) => (cell === null ? null : clockOfMicros(cell as string))
  if (type === 'BYTES') return (cell) => (cell === null ? null : '1')
  return (cell) => cell as string | null
}
function jsonOf(cell: Cell, field: BigQueryField): string {
  if (field.mode === 'REPEATED') return `[${((cell ?? []) as { v: Cell }[]).map(({ v }) => jsonOf(v, { ...field, mode: 'NULLABLE' })).join(',')}]`
  if (cell === null) return 'null'
  const type = bigQueryType(field)
  if (type === 'RECORD') return `{${(cell as { f: { v: Cell }[] }).f.map(({ v }, at) => `${JSON.stringify(field.fields![at]!.name)}:${jsonOf(v, field.fields![at]!)}`).join(',')}}`
  const text = cell as string
  // with every digit, as `exactJson` reads them
  if (['INTEGER', 'NUMERIC', 'BIGNUMERIC', 'FLOAT'].includes(type) && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) return text
  if (type === 'BOOLEAN' || type === 'JSON') return text
  return JSON.stringify(type === 'TIMESTAMP' ? clockOfMicros(text).replace(' ', 'T') : text)
}

interface ErrorBody { error?: { code?: number; message?: string; errors?: Array<{ reason?: string; message?: string }> } }
interface Job {
  statistics?: { totalBytesProcessed?: string; rowLevelSecurityStatistics?: { rowLevelSecurityApplied?: boolean }; dataMaskingStatistics?: { dataMaskingApplied?: boolean }; query?: { statementType?: string; totalBytesProcessedAccuracy?: string; schema?: { fields?: BigQueryField[] }; referencedTables?: TableReference[] } }
}
interface Page {
  jobComplete?: boolean
  schema?: { fields?: BigQueryField[] }
  totalRows?: string
  totalBytesProcessed?: string
  pageToken?: string
  rows?: Array<{ f: Array<{ v: Cell }> }>
}
interface TableReference { projectId: string; datasetId: string; tableId: string }
interface Plan { bytes: number | null; tables: TableReference[]; columns: BigQueryField[] }

const ACCOUNT_FOR_MS = 10 * 60_000
const TABLE_FOR_MS = 5 * 60_000
/** For a question about what is there, and the test of a write. */
const OWN_MS = 30_000
/** One call waits so long for the end of a job, and then the next one waits. */
const WAITS_MS = 10_000
/** So long a question that may still be on its way there is looked for, only to end it. */
const ARRIVES_WITHIN_MS = 10_000
const MOST_ROWS_OF_A_PAGE = 10_000
/** For each table of a question at least 10 MB are on the bill, and each sum is rounded up. */
const MEBIBYTE = 1024 * 1024
const LEAST_BILLED = 10
const AT_ONCE = 8
/** The test of a connection looks at the rights of so many tables. */
const MOST_TABLES = 200

export function openBigQuery(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const bigQuery = new BigQuery(settings, secret, around)
  // the first question shows whether the account is taken
  const own = { zone: settings.time_zone ?? 'UTC', readMs: (settings.most_seconds ?? MOST_SECONDS) * 1000, area: around.area }
  return bigQuery.account(signal).then(() => new WarehouseSession(bigQuery, own), (error: unknown) => { throw beforeAsking(error) })
}


export class BigQuery implements Warehouse {
  readonly title = TITLE
  readonly dialect = bigqueryDialect
  readonly words = bigqueryWords
  private readonly caller: Caller
  private readonly path: string

  constructor(private readonly settings: Settings, secret: DatabaseSecret, private readonly around: Around) {
    const placed = { ...settings, host: settings.host ?? HOST_OF_BIGQUERY }
    this.path = `/bigquery/v2/projects/${encodeURIComponent(settings.project)}`
    this.caller = new Caller({
      base: baseOf(placed), fetch: trusting(around.fetch, placed), now: around.now, title: TITLE, signIn: signerOf(settings, secret, { ...around, fetch: trusting(around.fetch, placed) }),
      mayPass: (said) => [500, 502, 504].includes(said.status) || ['rateLimitExceeded', 'jobRateLimitExceeded'].includes(reasonOf(said)),
    })
  }

  async ask(made: Made, sending: Sending, signal: AbortSignal): Promise<Answer> {
    const begin = performance.now()
    const limit = bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES)
    const plan = await this.planned(made, sending.label, signal).catch((error: unknown) => { throw beforeAsking(error) })
    if (plan.bytes !== null && plan.bytes > limit) throw tooManyBytes(TITLE, plan.bytes, limit)
    await this.mayOnlyRead(plan.tables, signal).catch((error: unknown) => { throw beforeAsking(error) })
    const mostBilled = (Math.ceil(limit / MEBIBYTE) + LEAST_BILLED * Math.max(1, plan.tables.length)) * MEBIBYTE
    const { readBytes, ...answer } = await this.run(made, sending, signal, mostBilled)
    return { ...answer, used: { statedBytes: plan.bytes, readBytes, ms: Math.round(performance.now() - begin) } }
  }

  async estimate(made: Made, label: ReadLabel, signal: AbortSignal): Promise<number | null> {
    return (await this.planned(made, label, signal)).bytes
  }

  // it leaves out the zeros at the end of a number, and an amount is 10.00 in every other database
  back({ digits }: TableColumn): ((text: string) => string) | null {
    return digits === undefined ? null : (text) => (/^-?\d+(?:\.\d+)?$/.test(text) ? `${text.split('.')[0]!}.${(text.split('.')[1] ?? '').padEnd(digits, '0')}` : text)
  }

  async columnsOf(made: Made, signal: AbortSignal): Promise<Column[]> {
    const { columns } = await this.planned(made, this.nobody, signal).catch((error: unknown) => { throw beforeAsking(error) })
    return columns.map((field) => ({ name: field.name, kind: kindOf(field) }))
  }

  tableAt(name: readonly string[], signal: AbortSignal, isFresh: boolean): Promise<TableAt> {
    return keptFor(this.around.kept, `table ${JSON.stringify(name)}`, { now: this.now, forMs: TABLE_FOR_MS, isFresh }, async () => {
      const { project, dataset } = this.settings
      const [table, inSet = dataset, inProject = project] = name.toReversed()
      if (inSet === undefined) throw refused('no_table', `Nobody knows in which data set the table "${table}" is. Write it before its name ("sales.${table}"), or write "dataset" into the settings of the connection.`)
      const path = [inProject, inSet, table!]
      const at = `/bigquery/v2/projects/${encodeURIComponent(inProject)}/datasets/${encodeURIComponent(inSet)}/tables/${encodeURIComponent(table!)}`
      const said = await this.caller.call({ method: 'GET', path: at }, signal, true)
      // an account that may not look at a table does not hear whether it is there
      if (said.status === 404 || said.status === 403) throw refused('no_table', `The database has no table "${path.slice(inProject === project ? 1 : 0).join('.')}", or the account may not read it.`)
      if (said.status !== 200) throw failureOf(said)
      return { path, columns: ((said.body as { schema?: { fields?: BigQueryField[] } }).schema?.fields ?? []).map(bigqueryColumn) }
    })
  }

  account(signal: AbortSignal, isThorough = false): Promise<AccountReport> {
    return keptFor(this.around.kept, 'account', { now: this.now, forMs: ACCOUNT_FOR_MS, isFresh: isThorough }, async () => {
      // it costs nothing, and shows whether the account may ask at all
      const [, sets] = await Promise.all([this.planned({ text: 'select 1 as n', values: [] }, this.nobody, signal), this.dataSets(signal)])
      const tables = (await each(sets.slice(0, MOST_SETS), async (dataset) => (await this.someTables(dataset, isThorough ? MOST_TABLES : 1, signal)).map((table) => [dataset, table] as const))).flat()
      const changes = await each(tables.slice(0, MOST_TABLES), async ([dataset, table]) => {
        const change = await this.changing(`${this.path}/datasets/${encodeURIComponent(dataset)}/tables/${encodeURIComponent(table)}`, signal)
        return change === null ? null : `${change} on ${dataset}.${table}`
      })
      return { version: TITLE, refusal: null, canChange: changes.find((one) => one !== null) ?? null, warnings: [] }
    })
  }

  async tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    const dataset = this.settings.dataset ?? (await this.dataSets(signal))[0]
    if (dataset === undefined) return false
    const name = [this.settings.project, dataset, table].map(quoted).join('.')
    const sending: Sending = { rows: 0, timeoutMs: OWN_MS, withinMs: OWN_MS, label: this.nobody, isCounted: false }
    try {
      await this.run({ text: `create table ${name} (n int64)`, values: [] }, sending, signal, null)
    } catch (error) {
      if (error instanceof SaidNo && ['no_access', 'no_table'].includes(error.code)) return false
      throw error
    }
    await this.run({ text: `drop table ${name}`, values: [] }, sending, signal, null)
    return true
  }

  async change(statement: string, signal: AbortSignal): Promise<void> {
    await this.run({ text: statement, values: [] }, { rows: 0, timeoutMs: MAX_CHANGE_MS, withinMs: MAX_CHANGE_MS, label: this.nobody, isCounted: false }, signal, null)
  }

  /** The addresses at which it says what is there. A question about them costs nothing, and one with SQL does. */
  readonly service: Service = {
    place: () => ({ database: this.settings.project, schema: this.settings.dataset ?? null }),
    ask: async ({ path, query, body }: Asked, signal) => {
      const said = await this.caller.call({ method: body ? 'POST' : 'GET', path: `${this.path}${path}`, ...(query && { query }), ...(body && { body }) }, signal, true)
      if (said.status === 200) return said.body
      if (said.status === 404) return null
      throw failureOf(said)
    },
  }

  private get nobody(): ReadLabel {
    return { area: this.around.area, agent: null, run: null }
  }

  private get now(): number {
    return this.around.now().getTime()
  }

  private async dataSets(signal: AbortSignal): Promise<string[]> {
    const said = await this.caller.call({ method: 'GET', path: `${this.path}/datasets`, query: { maxResults: '1000' } }, signal, true)
    if (said.status !== 200) throw failureOf(said)
    return ((said.body as { datasets?: Array<{ datasetReference: { datasetId: string } }> }).datasets ?? []).map(({ datasetReference }) => datasetReference.datasetId)
  }

  private async someTables(dataset: string, most: number, signal: AbortSignal): Promise<string[]> {
    const said = await this.caller.call({ method: 'GET', path: `${this.path}/datasets/${encodeURIComponent(dataset)}/tables`, query: { maxResults: String(most) } }, signal, true)
    return said.status === 200 ? ((said.body as { tables?: Array<{ tableReference: { tableId: string } }> }).tables ?? []).map(({ tableReference }) => tableReference.tableId) : []
  }

  /** Rights can be given for one table alone, and no address says for which. So each table that a question reads is looked at. */
  private async mayOnlyRead(tables: readonly TableReference[], signal: AbortSignal): Promise<void> {
    await each(tables, async ({ projectId, datasetId, tableId }) => {
      const path = `/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/tables/${encodeURIComponent(tableId)}`
      const change = await keptFor(this.around.kept, `right ${path}`, { now: this.now, forMs: ACCOUNT_FOR_MS }, () => this.changing(path, signal))
      if (change !== null) throw refused('too_many_rights', `The account can change something (${change} on ${datasetId}.${tableId}). ${NO_TRANSACTION} Make an account that can only read: ${accountForBigQuery(this.settings)}`)
    })
  }

  /** What the account may change at this table, or null. */
  private async changing(path: string, signal: AbortSignal): Promise<string | null> {
    const said = await this.caller.call({ method: 'POST', path: `${path}:testIamPermissions`, body: { permissions: CHANGING_IN_BIGQUERY } }, signal, true)
    return said.status === 200 ? ((said.body as { permissions?: string[] }).permissions?.[0] ?? null) : null
  }

  private configOf({ text, values }: Made, label: ReadLabel): { labels: object; query: object } {
    const { project, dataset } = this.settings
    return {
      labels: Object.fromEntries(Object.entries(labelParts(label)).map(([key, value]) => [key, labelled(value)])),
      query: {
        query: text, useLegacySql: false, ...(dataset !== undefined && { defaultDataset: { projectId: project, datasetId: dataset } }),
        ...(values.length > 0 && { parameterMode: 'NAMED', queryParameters: values.map(parameterOf) }),
      },
    }
  }

  /** Makes the question on paper only. */
  private async planned(made: Made, label: ReadLabel, signal: AbortSignal): Promise<Plan> {
    const { project, location } = this.settings
    const { labels, query: config } = this.configOf(made, label)
    const said = await this.caller.call({ method: 'POST', path: `${this.path}/jobs`, body: { jobReference: { projectId: project, location }, configuration: { labels, dryRun: true, query: config } } }, signal, true)
    if (said.status !== 200) {
      const line = messageOf(said)
      // a text was given for a number, or the other way round: the types stand there, and no value
      if (made.values.length > 0 && /^No matching signature for operator .* for argument types: /.test(line)) throw new SaidNo('refused', 'bad_input', `A value does not fit the column that it is compared with: ${line}`, reasonOf(said))
      throw failureOf(said)
    }
    const { totalBytesProcessed, query } = (said.body as Job).statistics ?? {}
    if (query?.statementType !== 'SELECT') throw refused('read_only', `${TITLE} says that this is no question but "${query?.statementType ?? 'something else'}". A database is only read.`)
    const isKnown = totalBytesProcessed !== undefined && query.totalBytesProcessedAccuracy !== 'UNKNOWN'
    return { bytes: isKnown ? Number(totalBytesProcessed) : null, tables: query.referencedTables ?? [], columns: query.schema?.fields ?? [] }
  }

  /** Sends one job and takes its answer. `mostBilled`: BigQuery ends it, and bills nothing, when it would read more. */
  private async run(made: Made, { rows: limit, timeoutMs, label, into }: Sending, signal: AbortSignal, mostBilled: number | null): Promise<Omit<Answer, 'used'> & { readBytes: number | null }> {
    const { project, location } = this.settings
    const jobId = `nexgile_${randomUUID()}`
    const { labels, query } = this.configOf(made, label)
    try {
      const said = await this.caller.call({
        method: 'POST', path: `${this.path}/jobs`,
        body: { jobReference: { projectId: project, jobId, location }, configuration: { jobTimeoutMs: String(Math.max(1_000, Math.round(timeoutMs))), labels, query: { ...query, ...(mostBilled !== null && { maximumBytesBilled: String(mostBilled) }) } } },
      }, signal, true)
      // it is there already: the answer to the call that brought it was lost
      if (said.status !== 200 && reasonOf(said) !== 'duplicate') throw failureOf(said)
      const answer = await this.taken(jobId, limit, into, signal)
      return mostBilled === null ? answer : { ...answer, hides: await this.hidden(jobId, signal) }
    } catch (error) {
      // one that has ended is over
      if (!(error instanceof SaidNo)) endLater((late) => this.end(jobId, late))
      signal.throwIfAborted()
      if (error instanceof LostAnswer) throw new SqlFailure('not_known', 'connection_lost', `The connection to ${TITLE} ended before the answer came.`)
      throw afterSending(error)
    }
  }

  /** Whether rules for rows or masks had a part in an answer. The answer itself does not say so, and its job does, once it has ended. Undefined: nobody knows. The answer is there, and stays good. */
  private async hidden(jobId: string, signal: AbortSignal): Promise<Answer['hides']> {
    try {
      const said = await this.caller.call({ method: 'GET', path: `${this.path}/jobs/${jobId}`, query: { location: this.settings.location, fields: 'statistics(rowLevelSecurityStatistics,dataMaskingStatistics)' } }, signal, true)
      if (said.status !== 200) return undefined
      const { rowLevelSecurityStatistics: rows, dataMaskingStatistics: values } = (said.body as Job).statistics ?? {}
      return { rows: rows?.rowLevelSecurityApplied === true, values: values?.dataMaskingApplied === true }
    } catch (error) {
      if (signal.aborted) throw error
      return undefined
    }
  }

  private async end(jobId: string, signal: AbortSignal): Promise<void> {
    const begin = performance.now()
    for (let pause = 200; ; pause *= 2) {
      const { status } = await this.caller.call({ method: 'POST', path: `${this.path}/jobs/${jobId}/cancel`, query: { location: this.settings.location }, body: {} }, signal, true)
      if (status !== 404 || performance.now() - begin > ARRIVES_WITHIN_MS) return
      await waited(pause, signal)
    }
  }

  /** Waits for the end of the job, and takes its rows page by page, with none missing. */
  private async taken(jobId: string, limit: number, into: RowsInto | undefined, signal: AbortSignal): Promise<Omit<Answer, 'used'> & { readBytes: number | null }> {
    const rows = new Rows(limit, into)
    let token: string | undefined
    let [columns, readBytes]: [BigQueryField[], number | null] = [[], null]
    let shaped = (_: unknown): Array<string | null> => { throw strangeAnswer(TITLE) }
    for (let empty = 0; ; ) {
      const said = await this.caller.call({
        method: 'GET', path: `${this.path}/queries/${jobId}`,
        query: { location: this.settings.location, maxResults: String(Math.min(limit + 1, MOST_ROWS_OF_A_PAGE)), timeoutMs: String(WAITS_MS), 'formatOptions.useInt64Timestamp': 'true', ...(token !== undefined && { pageToken: token }) },
      }, signal, true)
      if (said.status !== 200) throw failureOf(said)
      const page = (said.body ?? {}) as Page
      if (page.jobComplete !== true) continue
      if (page.schema?.fields) {
        columns = page.schema.fields
        shaped = shapeOf(TITLE, columns.map((field) => ({ name: field.name, kind: kindOf(field) })), columns.map(bigqueryCell))
      }
      readBytes = page.totalBytesProcessed === undefined ? readBytes : Number(page.totalBytesProcessed)
      const most = Math.min(Number(page.totalRows ?? 0), limit + 1)
      let isFull = false
      for (const row of page.rows ?? []) if (!rows.add(shaped(cellsOf(row)))) { isFull = true; break }
      await rows.room
      if (rows.count > Number(page.totalRows ?? 0)) throw tooManyRows(TITLE, Number(page.totalRows ?? 0))
      if (isFull || rows.count >= most) return { columns: columns.map((field) => ({ name: field.name, kind: kindOf(field) })), ...rows.answer, readBytes }
      // some rows are not there yet, and nothing says how to ask for them
      if (page.pageToken === undefined || ((page.rows ?? []).length === 0 && ++empty === 3)) throw new SqlFailure('not_known', 'connection_lost', `A part of the answer of ${TITLE} is missing.`)
      token = page.pageToken
    }
  }
}

/** `{ f: [{ v: '12' }] }`. One that says nothing is not one without a value. */
function cellsOf(row: unknown): unknown[] {
  const { f } = (row ?? {}) as { f?: unknown }
  if (!Array.isArray(f) || !f.every((cell) => typeof cell === 'object' && cell !== null && Object.hasOwn(cell, 'v'))) throw strangeAnswer(TITLE)
  return (f as Array<{ v: unknown }>).map(({ v }) => v)
}

/** What an administrator runs for an account that can only read. */
export function accountForBigQuery({ project, dataset = '<data set>' }: Pick<Settings, 'project' | 'dataset'>): string {
  const account = `nexgile-reader@${project}.iam.gserviceaccount.com`
  return `gcloud iam service-accounts create nexgile-reader --project ${project}; gcloud projects add-iam-policy-binding ${project} --member "serviceAccount:${account}" --role roles/bigquery.jobUser; and in BigQuery: grant \`roles/bigquery.dataViewer\` on schema \`${dataset}\` to "serviceAccount:${account}";`
}

const NO_TRANSACTION = `There is no transaction in ${TITLE} that may only read, so the account must have no right to change.`

async function each<T, U>(all: readonly T[], work: (one: T) => Promise<U>): Promise<U[]> {
  const made: U[] = []
  for (let at = 0; at < all.length; at += AT_ONCE) made.push(...(await Promise.all(all.slice(at, at + AT_ONCE).map(work))))
  return made
}

function parameterOf({ text, as = 'STRING' }: Made['values'][number], at: number): object {
  const [, inside] = /^ARRAY<(\w+)>$/.exec(as) ?? []
  const name = `p${at + 1}`
  if (inside === undefined) return { name, parameterType: { type: as }, parameterValue: { value: text } }
  return { name, parameterType: { type: 'ARRAY', arrayType: { type: inside } }, parameterValue: { arrayValues: (JSON.parse(text ?? '[]') as string[]).map((value) => ({ value })) } }
}

/** A label has only small letters, digits, "_" and "-", and no more than 63 of them. */
const labelled = (text: string): string => text.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 63)

const KEPT_SIGN_IN = 'google'
interface SignIn {
  access: GoogleAccess
  /** Why nobody answered, which the sign-in for the models does not tell apart. */
  lost: CallFailure | null
}
/** A token for the account of the machine, or for the key that is the secret of the connection. */
function signerOf({ sign_in: way = 'machine' }: Settings, { key }: DatabaseSecret, { fetch, now, kept }: Around): (refused: boolean) => Promise<Record<string, string>> {
  const fresh = (): SignIn => {
    const signIn: SignIn = { lost: null, access: googleAccess({ clock: { now }, async fetch(input, init) {
      signIn.lost = null
      try {
        return await fetch(input, init)
      } catch (error) {
        if (!init?.signal?.aborted) signIn.lost = networkFailure(error, 'The sign-in of Google')
        throw error
      }
    } }) }
    kept.set(KEPT_SIGN_IN, signIn)
    return signIn
  }
  return async (refusedBefore) => {
    const signIn = refusedBefore ? fresh() : ((kept.get(KEPT_SIGN_IN) as SignIn | undefined) ?? fresh())
    try {
      return { authorization: `Bearer ${await signIn.access.token(way === 'machine' ? null : key!.pem, AbortSignal.timeout(SIGN_IN_MS))}` }
    } catch (error) {
      if (!(error instanceof GoogleAccessProblem)) throw new SqlFailure('not_sent', 'busy', 'The sign-in of Google does not answer.', true)
      // its message says who got no access, and never what the key is. A machine without an account says 404
      if (error.status === 401 || error.status === 403 || (way === 'machine' && error.status === 404)) throw refused('no_login', way === 'machine' ? `${error.message} Give the machine a service account in the console of Google, or sign in with the key file of one ("sign_in: key").` : error.message)
      if (signIn.lost !== null) throw new SqlFailure('not_sent', signIn.lost.code, signIn.lost.message, signIn.lost.mayPass)
      throw new SqlFailure('not_sent', 'busy', error.message, true)
    }
  }
}
const SIGN_IN_MS = 10_000

const reasonOf = ({ body }: Said): string => (body as ErrorBody | undefined)?.error?.errors?.[0]?.reason ?? ''
const messageOf = ({ body }: Said): string => ((body as ErrorBody | undefined)?.error?.message ?? '').replace(/\s+/g, ' ').trim()

function failureOf(said: Said): SqlFailure {
  const { status } = said
  const reason = reasonOf(said) || `HTTP ${status}`
  const line = messageOf(said)
  const no = (own: string, words: string, kind: SqlFailure['kind'] = 'refused', mayPass = false) => new SaidNo(kind, own, words, reason, mayPass)
  if (status === 401) return no('no_login', `${TITLE} did not accept the account of the connection. Look at the service account and its key.`)
  switch (reason) {
    case 'accessDenied':
      if (/bigquery\.jobs\.create/.test(line)) return no('no_login', `The account may not ask questions in this project. It needs the role "BigQuery Job User" there.`)
      return no('no_access', 'The account of the connection has no right to do this, or there is no such table.')
    case 'notFound': return no('no_table', `The database has no such table: ${line}`)
    case 'timeout': return no('timeout', tooSlow().message, 'not_known')
    case 'stopped': return /timed out/i.test(line) ? no('timeout', tooSlow().message, 'not_known') : no('canceled', `Somebody has ended this question in ${TITLE}.`, 'not_known')
    case 'bytesBilledLimitExceeded': return no('too_expensive', `${TITLE} has ended this question before it read more than the connection allows. It costs nothing. Ask for fewer days or fewer columns, or let an administrator raise "most_megabytes".`)
    case 'responseTooLarge': return no('too_large', tooLarge().message)
    case 'resourcesExceeded': return no('failed', `This question needs more memory than ${TITLE} has for one. Ask for fewer rows, or sort fewer of them.`)
    case 'quotaExceeded': return no('failed', `The project has used up a quota of ${TITLE}. An administrator sees which one under "Quotas" in the console of Google.`)
    // the job has ended, so another one does nothing twice
    case 'jobBackendError': case 'jobInternalError': case 'backendError': case 'internalError': return no('failed', `${TITLE} could not finish this read (${reason}).`, 'not_known', true)
  }
  if (reason === 'invalidQuery') {
    if (/^Unrecognized name|^Name .* not found inside|^Field name .* does not exist/i.test(line)) return no('no_column', `The database has no such column: ${line}`)
    // what it says about the text has a place in it. Anything else can hold a value of a row
    if (/ at \[\d+:\d+\]/.test(line)) return no('bad_query', `The database cannot run this read: ${line}`)
    if (/^(?:Bad|Invalid|Could not|Cannot|Failed to) |overflow|out of range/i.test(line)) return no('bad_input', 'A value does not fit the column that it is compared with.')
    return no('failed', `The database could not finish this read: a value of a row does not fit what the query does with it, such as a division by zero (${reason}).`)
  }
  if (reason === 'invalid' || reason === 'required') return no('bad_query', `The database cannot run this read (${reason}).`)
  return no('failed', `The database could not finish this read (${/^\w{1,60}$/.test(reason) ? reason : `HTTP ${status}`}).`)
}
