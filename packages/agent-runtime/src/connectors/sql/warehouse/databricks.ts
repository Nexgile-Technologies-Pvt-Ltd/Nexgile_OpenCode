/**
 * Asks a SQL warehouse of Databricks over its SQL Statement Execution API: https://docs.databricks.com/api/workspace/statementexecution (read on
 * 28 December 2026).
 *
 * The call that sends a question waits for its answer, and the question ends over there when that takes longer than it may. So nothing goes on
 * when this program is gone. Each question has a number of our own among its tags, by which it is found again when the answer to that call was lost.
 */
import { randomUUID } from 'node:crypto'
import { changingInDatabricks, databricksVersion, grantFrom, RIGHTS_IN_DATABRICKS } from '@nexgile/agent-ontology/from-sql'
import { startOf } from '@nexgile/agent-spec/cut'
import { type RowsInto, WAKE_WITHIN_MS } from '../../../contracts/index.ts'
import { numberThere, saidNumberThere } from '../../../http/number-there.ts'
import { type AccountReport, type Around, type Column, MAX_CHANGE_MS, type ReadLabel, type Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows, tooLarge, tooSlow } from '../guard.ts'
import type { Dialect, Made, Place, TableColumn } from '../plain.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_SECONDS, type SettingsOf } from '../settings.ts'
import { databricksBytes } from '../stated.ts'
import type { SimpleKind } from '../values.ts'
import type { Words } from '../words.ts'
import { afterSending, beforeAsking, endLater, keptFor, labelParts, looked, wokenUp } from './asked.ts'
import { shapeOf, strangeAnswer, tooManyRows } from './shape.ts'
import { Caller, LostAnswer, type Said } from './caller.ts'
import { baseOf, byOAuth, trusting } from './service.ts'
import { SaidNo, type Answer, type Sending, type TableAt, type Warehouse, WarehouseSession } from './session.ts'
import { waited } from './pause.ts'

const TITLE = 'Databricks'
const quoted = (name: string): string => `\`${name.replaceAll('`', '``')}\``
const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

/** With only the digits that it has: beside a column with many of them, a type with 38 would leave no room for one of the two. */
const number = (text: string, place: Place): string => {
  const [whole, fraction = ''] = text.replace(/(\.\d*?)0+$/, '$1').split('.') as [string, string?]
  const digits = Math.max(1, whole.replace(/^-?0*/, '').length) + fraction.length
  return `cast(${place(fraction === '' ? whole : `${whole}.${fraction}`)} as decimal(${Math.min(38, digits)}, ${fraction.length}))`
}
const asText = ({ kind }: TableColumn, name: string): string => (kind === 'text' ? name : kind === 'json' ? `to_json(${name})` : kind === 'padded' ? `rtrim(${name})` : `cast(${name} as string)`)

export const databricksDialect: Dialect = {
  quoted,
  place: (at) => `:p${at}`,
  given: (column, name) => (column.kind === 'binary' ? `case when ${name} is null then null else '1' end` : column.kind === 'moment' ? `unix_micros(${name})` : asText(column, name)),
  typed({ kind, type }, text, place) {
    switch (kind) {
      case 'integer': case 'decimal': return number(text, place)
      // a number of 32 bits is another one with 64
      case 'float': return `cast(${place(text)} as ${type === 'float' ? 'float' : 'double'})`
      case 'boolean': return `cast(${place(text === '1' || text === 'true' ? 'true' : 'false')} as boolean)`
      case 'date': return `cast(${place(text)} as date)`
      case 'moment': return `cast(${place(text)} as timestamp)`
      default: return `cast(${place(text)} as timestamp_ntz)`
    }
  },
  number,
  flag: (value, place) => `cast(${place(String(value))} as boolean)`,
  compared(column, name, sign, text, place) {
    const plain = `${asText(column, name)} ${sign} ${place(text)}`
    // an order of letters of its own can take two letters for one: "é" for "e"
    return sign === '=' && column.collation ? `(${plain} and upper(collate(${name}, 'UTF8_BINARY')) = upper(collate(${place(text)}, 'UTF8_BINARY')))` : plain
  },
  beginsWith: (column, name, text, place) => `startswith(${asText(column, name)}, ${place(text)})`,
  isEmpty: (column, name) => (column.kind === 'text' || column.kind === 'padded' ? `(${name} is null or ${asText(column, name)} = '')` : `(${name} is null)`),
  sorted: (_, name, isDown) => `${name} ${isDown ? 'desc' : 'asc'} nulls last`,
  limited: (text, rows) => `${text} limit ${rows}`,
}

export const databricksWords: Words = {
  skipped: /'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|`(?:[^`]|``)*`|\/\*[\s\S]*?\*\/|--[^\n]*/g,
  // "insert(" is a function for texts
  changes: /(?<![\w$@.])(insert(?!\s*\()|update|delete|merge|into|call|create|alter|drop|truncate|grant|revoke|execute)(?![\w$])/i,
  begins: /^[\s(]*(?:select|with)\b/i,
  refused: [
    // in such a text a backslash is only a backslash, so it ends in another place than it seems
    { sign: /(?<![\w`])r(?:'[^']*\\'|"[^"]*\\")/i, why: 'A text that begins with r\' and has a backslash before a quote is read in another way by Databricks. Write it without the r.', inTexts: true },
    { sign: /(?<![\w$.])(?:http_request|remote_query|ai_query)\s*\(/i, why: 'A function that calls another system is no read of this database. Take it out.' },
    { sign: /\|>/, why: 'With "|>" one step goes on after another one. Write the read as one query that begins with "select" or "with".' },
  ],
  quoted,
}

type Settings = SettingsOf<'databricks'>

const KINDS: Record<string, SimpleKind> = {
  string: 'text', varchar: 'text', char: 'padded', tinyint: 'integer', smallint: 'integer', int: 'integer', bigint: 'integer', float: 'float', double: 'float', boolean: 'boolean', date: 'date', timestamp: 'moment',
  timestamp_ntz: 'local_moment', binary: 'binary', struct: 'json', array: 'json', map: 'json', variant: 'json',
}

/** `decimal(38,2)`, `string collate UTF8_LCASE`, `struct<a:int>`, as the catalogue and an answer write a type. */
export function databricksColumn(name: string, said: string, canBeEmpty = true): TableColumn {
  const [, base = '', scale] = /^(\w+)(?:\(\d+(?:,\s*(\d+))?\))?/.exec(said.toLowerCase()) ?? []
  const [, collation] = /^\w+(?:\(\d+\))?\s+collate\s+(\w+)/i.exec(said) ?? []
  const kind: SimpleKind = base === 'decimal' ? (Number(scale ?? 0) === 0 ? 'integer' : 'decimal') : (KINDS[base] ?? 'text')
  const isOwn = collation !== undefined && collation.toUpperCase() !== 'UTF8_BINARY'
  return { name, kind, type: base, canBeEmpty, ...((kind === 'moment' || kind === 'local_moment') && { fraction: 6 }), ...(isOwn && { collation, compared: comparedBy(collation) }) }
}

/** `UTF8_LCASE`, `de_CI`, `UNICODE_CI_RTRIM`: only what is surely the same. */
const comparedBy = (collation: string): ((text: string) => string) => (text) =>
  /(?:_CI|_LCASE)(?:_|$)/i.test(collation) ? [...text].map((letter) => (letter.toUpperCase().length === letter.length ? letter.toUpperCase() : letter)).join('') : text

/** Millionths of a second since 1970 as a clock of UTC. */
export function clockOfMicros(text: string): string {
  const micros = BigInt(text)
  const part = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n
  const at = new Date(Number((micros - part) / 1_000n))
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999) return '0000-00-00 00:00:00'
  return `${at.toISOString().slice(0, 19).replace('T', ' ')}${part === 0n ? '' : `.${String(part).padStart(6, '0').replace(/0+$/, '')}`}Z`
}

type Row = Array<string | null>
interface Part { row_count?: number; data_array?: Row[]; next_chunk_index?: number }
interface Statement {
  statement_id?: string
  status?: { state: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED' | 'CLOSED'; error?: { error_code?: string; message?: string }; sql_state?: string }
  manifest?: { schema: { columns?: Array<{ name: string; type_text: string }> }; total_chunk_count?: number; total_row_count?: number; truncated?: boolean }
  result?: Part
  error_code?: string
  message?: string
}
interface Asked { query_id: string; query_tags?: Array<{ key: string; value?: string }>; is_final?: boolean; metrics?: { read_bytes?: number } }

/**
 * So soon after a question nobody looks whether it is awake. Somebody could have put it to sleep, and the time of a question counts from when it is
 * sent. It is not longer than the shortest time of a question, so the one after a question that ran out of its time looks.
 */
const AWAKE_FOR_MS = 5_000
const ACCOUNT_FOR_MS = 10 * 60_000
const TABLE_FOR_MS = 5 * 60_000
/** For a statement that asks the catalogue alone. */
const OWN_MS = 30_000
const USE_WITHIN_MS = 5_000
/** The call that sends a question waits so long at the least, and at the most. */
const WAITS = { least: 5, most: 50 }
/** So long a question whose call was lost is looked for before it is sent once more. */
const SEARCHED_MS = 1_500
const MOST_SENDINGS = 5
/** The clock of this machine and the one over there can differ. */
const EARLIER_MS = 5 * 60_000
const MOST_BYTES = 20 * 1024 * 1024
const PATH = '/api/2.0/sql/statements'

export function openDatabricks(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const databricks = new Databricks(settings, secret, around)
  // the first question shows whether the account is taken
  const own = { zone: settings.time_zone ?? 'UTC', readMs: (settings.most_seconds ?? MOST_SECONDS) * 1000, area: around.area }
  return databricks.account(signal).then(() => new WarehouseSession(databricks, own), (error: unknown) => { throw beforeAsking(error) })
}

export class Databricks implements Warehouse {
  readonly title = TITLE
  readonly dialect = databricksDialect
  readonly words = databricksWords
  private readonly caller: Caller
  /** So long somebody waited for the warehouse since the last question, which says it with its own time. */
  private wokenMs = 0

  constructor(private readonly settings: Settings, secret: DatabaseSecret, private readonly around: Around) {
    const base = baseOf(settings)
    const token = byOAuth(TITLE, { token_url: `${base}/oidc/v1/token`, client_id: settings.client_id, scope: 'sql' }, secret.password, { ...around, fetch: trusting(around.fetch, settings) })
    this.caller = new Caller({ base, fetch: trusting(around.fetch, settings), now: around.now, title: TITLE, signIn: async (refused) => ({ authorization: `Bearer ${await token(refused)}` }), mayPass: ({ status }) => [500, 502, 504].includes(status) })
  }

  async ask(made: Made, sending: Sending, signal: AbortSignal): Promise<Answer> {
    const begin = performance.now()
    await this.wake(sending, signal).catch((error: unknown) => { throw beforeAsking(error) })
    // what is left when the warehouse had to wake up first
    const leftMs = Math.min(sending.timeoutMs, sending.withinMs - (performance.now() - begin) - 500)
    // whoever asks first has waited for it, also when the question fails
    const wokenMs = this.wokenMs
    this.wokenMs = 0
    const { id, ...answer } = await this.run(made, { ...sending, timeoutMs: Math.max(1_000, leftMs) }, signal)
    this.around.kept.set('awake', this.now)
    const ms = Math.round(performance.now() - begin + wokenMs)
    return { ...answer, used: { statedBytes: null, readBytes: sending.isCounted ? await this.readBytes(id, signal) : null, ms } }
  }

  /** The plan is made by the warehouse itself, which has to be awake for it. */
  async estimate(made: Made, label: ReadLabel, signal: AbortSignal): Promise<number | null> {
    const sending: Sending = { rows: 10, timeoutMs: OWN_MS, withinMs: OWN_MS + WAKE_WITHIN_MS, label, isCounted: false }
    const begin = performance.now()
    await this.wake(sending, signal)
    this.wokenMs += performance.now() - begin
    const { rows } = await this.run({ ...made, text: `explain cost ${made.text}` }, sending, signal)
    this.around.kept.set('awake', this.now)
    return databricksBytes(rows.map(([line]) => line ?? '').join('\n'))
  }

  back({ kind }: TableColumn): ((text: string) => string) | null {
    return kind === 'moment' ? clockOfMicros : null
  }

  tableAt(name: readonly string[], signal: AbortSignal, isFresh: boolean): Promise<TableAt> {
    return keptFor(this.around.kept, `table ${JSON.stringify(name)}`, { now: this.now, forMs: TABLE_FOR_MS, isFresh }, async () => {
      const { catalog, schema = 'default' } = this.settings
      // every name is in small letters there
      const path = [...[catalog, schema].slice(0, 3 - name.length), ...name].map((part) => part.toLowerCase())
      const rows = await this.lines(`select column_name, full_data_type, is_nullable from ${quoted(path[0]!)}.information_schema.columns where table_schema = :p1 and table_name = :p2 order by ordinal_position`, path.slice(1), signal)
      if (rows.length === 0) throw refused('no_table', `The database has no table "${path.join('.')}", or the account may not read it.`)
      return { path, columns: rows.map((row) => databricksColumn(row.column_name!, row.full_data_type!, row.is_nullable !== 'NO')) }
    })
  }

  account(signal: AbortSignal): Promise<AccountReport> {
    return keptFor(this.around.kept, 'account', { now: this.now, forMs: ACCOUNT_FOR_MS }, async () => {
      const [who] = await this.lines('select version() as version', [], signal)
      const grants = (await this.lines(RIGHTS_IN_DATABRICKS, [], signal)).map(grantFrom)
      return { version: databricksVersion(who!.version!), refusal: null, canChange: changingInDatabricks(grants)[0] ?? null, warnings: [] }
    })
  }

  async tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    const { catalog, schema = 'default' } = this.settings
    const name = [catalog, schema, table].map(quoted).join('.')
    try {
      await this.lines(`create table ${name} (n int)`, [], signal)
    } catch (error) {
      if (error instanceof SaidNo && ['no_access', 'no_table'].includes(error.code)) return false
      throw error
    }
    await this.lines(`drop table ${name}`, [], signal)
    return true
  }

  async change(statement: string, signal: AbortSignal): Promise<void> {
    const sending: Sending = { rows: 10, timeoutMs: MAX_CHANGE_MS, withinMs: MAX_CHANGE_MS + WAKE_WITHIN_MS, label: this.nobody, isCounted: false }
    await this.wake(sending, signal)
    await this.run({ text: statement, values: [] }, sending, signal, true)
  }

  private get nobody(): ReadLabel {
    return { area: this.around.area, agent: null, run: null }
  }

  private get now(): number {
    return this.around.now().getTime()
  }

  /** The limit of time of a question counts the time in which the warehouse wakes up, so that is done before. */
  private async wake({ withinMs, timeoutMs, label }: Sending, signal: AbortSignal): Promise<void> {
    if (this.now - ((this.around.kept.get('awake') as number | undefined) ?? 0) < AWAKE_FOR_MS) return
    const { warehouse_id: warehouse } = this.settings
    const { status, body } = await this.caller.call({ method: 'GET', path: `/api/2.0/sql/warehouses/${warehouse}` }, signal, true)
    if (status === 404) throw refused('no_login', `The warehouse "${warehouse}" is not there.`)
    const { state } = (body ?? {}) as { state?: string }
    // who may use a warehouse may not always look at it, and then the question itself wakes it up
    if (status !== 200 || state === 'RUNNING') return
    const mayWaitMs = Math.max(1_000, Math.min(WAKE_WITHIN_MS, withinMs - timeoutMs))
    await wokenUp({ title: TITLE, warehouse, mayWaitMs }, signal, (within) =>
      this.run({ text: 'select 1 as n', values: [] }, { rows: 1, timeoutMs: WAITS.least * 1000, withinMs: mayWaitMs, label, isCounted: false }, within, true))
    this.around.kept.set('awake', this.now)
  }

  /** What it has read, for the record. The answer does not wait long for it. */
  private async readBytes(id: string, signal: AbortSignal): Promise<number | null> {
    try {
      const soon = AbortSignal.any([signal, AbortSignal.timeout(USE_WITHIN_MS)])
      return await looked(async () => {
        const { status, body } = await this.caller.call({ method: 'GET', path: '/api/2.0/sql/history/queries', query: { 'filter_by.statement_ids': id, include_metrics: 'true' } }, soon, true)
        const [one] = (body as { res?: Asked[] } | undefined)?.res ?? []
        return status === 200 && one?.is_final !== false ? (one?.metrics?.read_bytes ?? null) : null
      }, soon)
    } catch {
      signal.throwIfAborted()
      return null
    }
  }

  /** The answer of a statement of this file, by the names of its columns. */
  private async lines(text: string, values: readonly string[], signal: AbortSignal): Promise<Array<Record<string, string | null>>> {
    const sending: Sending = { rows: 100_000, timeoutMs: OWN_MS, withinMs: OWN_MS + WAKE_WITHIN_MS, label: this.nobody, isCounted: false }
    const begin = performance.now()
    await this.wake(sending, signal).catch((error: unknown) => { throw beforeAsking(error) })
    this.wokenMs += performance.now() - begin
    const { columns, rows } = await this.run({ text, values: values.map((value) => ({ text: value })) }, sending, signal)
    this.around.kept.set('awake', this.now)
    return rows.map((row) => Object.fromEntries(row.map((cell, at) => [columns[at]!.name, cell])))
  }

  /**
   * Sends one statement and takes its answer. `isLong`: it goes on for longer than a call may wait, so somebody looks again and again, as with
   * the one that wakes the warehouse up.
   */
  private async run({ text, values }: Made, { rows: limit, timeoutMs, label, into }: Sending, signal: AbortSignal, isLong = false): Promise<Omit<Answer, 'used'> & { id: string }> {
    const { warehouse_id, catalog, schema } = this.settings
    const seconds = Math.min(WAITS.most, Math.max(WAITS.least, Math.ceil(timeoutMs / 1000)))
    const body = {
      statement: text, warehouse_id, catalog, ...(schema !== undefined && { schema }),
      ...(values.length > 0 && { parameters: values.map((value, at) => ({ name: `p${at + 1}`, type: value.as ?? 'STRING', ...(value.text !== null && { value: value.text }) })) }),
      row_limit: limit + 1, byte_limit: MOST_BYTES, disposition: 'INLINE', format: 'JSON_ARRAY',
      ...(isLong ? { wait_timeout: '0s', on_wait_timeout: 'CONTINUE' } : { wait_timeout: `${seconds}s`, on_wait_timeout: 'CANCEL' }),
    }
    /** The numbers of those that were sent and of which nobody knows whether they arrived. */
    const open = new Set<string>()
    let id: string | null = null
    try {
      let said: Said | null = null
      for (let sending = 1; said === null; sending++) {
        const mark = randomUUID()
        open.add(mark)
        try {
          said = await this.caller.call({ method: 'POST', path: PATH, body: { ...body, query_tags: [...tagsOf(label), { key: MARK, value: mark }] } }, signal, false)
          open.delete(mark)
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof LostAnswer)) {
            // it did not leave, or was not taken
            open.delete(mark)
            throw sending === 1 ? error : afterSending(error)
          }
          id = await this.found(mark, SEARCHED_MS, signal)
          // from here on it is ended by the number that it has over there
          if (id !== null) open.delete(mark)
          if (id !== null) said = await this.caller.call({ method: 'GET', path: `${PATH}/${id}` }, signal, true)
          else if (sending === MOST_SENDINGS) throw error
          else await waited(200 * 2 ** sending, signal)
        }
      }
      id ??= (said.body as Statement | undefined)?.statement_id ?? null
      if (said.status !== 200 || id === null) throw failureOf(said, this.settings)
      if (isWorking(said)) {
        said = await looked(async () => {
          const at = await this.caller.call({ method: 'GET', path: `${PATH}/${id}` }, signal, true)
          return isWorking(at) ? null : at
        }, signal)
      }
      const answer = said.body as Statement
      if (said.status !== 200 || answer.status?.state !== 'SUCCEEDED') throw failureOf(said, this.settings)
      return { ...(await this.taken(id, answer, limit, into, signal)), id }
    } catch (error) {
      const isOver = error instanceof SaidNo
      const known = id
      if (!isOver && known !== null) endLater((late) => this.cancel(known, late))
      for (const mark of open) endLater(async (late) => {
        const lost = await this.found(mark, FOUND_LATE_MS, late)
        if (lost !== null) await this.cancel(lost, late)
      })
      signal.throwIfAborted()
      if (error instanceof LostAnswer) throw new SqlFailure('not_known', 'connection_lost', `The connection to ${TITLE} ended before the answer came.`)
      throw id === null && open.size === 0 ? error : afterSending(error)
    }
  }

  private cancel(id: string, signal: AbortSignal): Promise<Said> {
    return this.caller.call({ method: 'POST', path: `${PATH}/${id}/cancel`, body: {} }, signal, true)
  }

  /** The statement with this number among its tags, or null when it is not there after so long. */
  private async found(mark: string, withinMs: number, signal: AbortSignal): Promise<string | null> {
    const { warehouse_id: warehouse } = this.settings
    const query = { 'filter_by.warehouse_ids': warehouse, 'filter_by.query_start_time_range.start_time_ms': String(this.now - EARLIER_MS), max_results: '200' }
    const begin = performance.now()
    for (let pause = 100; ; pause *= 2) {
      const { status, body } = await this.caller.call({ method: 'GET', path: '/api/2.0/sql/history/queries', query }, signal, true)
      const one = status === 200 ? (body as { res?: Asked[] } | undefined)?.res?.find(({ query_tags: tags }) => tags?.some(({ key, value }) => key === MARK && value === mark)) : undefined
      if (one) return one.query_id
      if (performance.now() - begin + pause > withinMs) return null
      await waited(pause, signal)
    }
  }

  /** Every row of the answer, with none missing. */
  private async taken(id: string, { manifest, result }: Statement, limit: number, into: RowsInto | undefined, signal: AbortSignal): Promise<Omit<Answer, 'used'>> {
    const { schema, truncated, total_row_count: count = 0 } = manifest ?? {}
    if (!manifest || !schema) throw strangeAnswer(TITLE)
    const columns = (schema.columns ?? []).map(columnOf)
    const shaped = shapeOf(TITLE, columns)
    // an answer without a row can be said to have one part, in which nothing stands
    const parts = count === 0 && !result?.data_array?.length ? 0 : (manifest.total_chunk_count ?? 1)
    // a limit cut it that was not the one of the rows
    if (truncated && count <= limit) throw tooLarge(into && MOST_BYTES)
    const rows = new Rows(limit, into)
    take: for (let at = 0; at < parts; at++) {
      for (const row of await this.part(id, at, at === 0 ? result : undefined, signal)) if (!rows.add(shaped(row))) break take
      await rows.room
    }
    if (manifest.total_row_count !== undefined && rows.count > count) throw tooManyRows(TITLE, count)
    if (rows.count < Math.min(count, limit + 1)) throw lostPart()
    return { columns, ...rows.answer }
  }

  private async part(id: string, at: number, first: Part | undefined, signal: AbortSignal): Promise<Row[]> {
    if (first?.data_array && first.data_array.length === first.row_count) return first.data_array
    for (let attempt = 1; attempt <= 3; attempt++) {
      const said = await this.caller.call({ method: 'GET', path: `${PATH}/${id}/result/chunks/${at}` }, signal, true)
      if (said.status !== 200) throw failureOf(said, this.settings)
      const { data_array: rows, row_count: count } = said.body as Part
      if (rows && rows.length === count) return rows
    }
    throw lostPart()
  }
}

/** The tag with the number of our own. */
const MARK = 'nexgile_number'
/** So long a question that was lost is looked for in the background, only to end it. It ends by itself soon after. */
const FOUND_LATE_MS = 20_000
/** A tag is no longer than this. */
const LONGEST_TAG = 128
const tagsOf = (label: ReadLabel) => Object.entries(labelParts(label)).map(([key, value]) => ({ key, value: startOf(value, LONGEST_TAG) }))

const isWorking = ({ status, body }: Said): boolean => status === 200 && ['PENDING', 'RUNNING'].includes((body as Statement | undefined)?.status?.state ?? '')
const lostPart = (): SqlFailure => new SqlFailure('not_known', 'connection_lost', `A part of the answer of ${TITLE} is missing.`)
const columnOf = ({ name, type_text: said }: { name: string; type_text: string }): Column => ({ name, kind: databricksColumn(name, said).kind })

const GONE = /^(?:TABLE_OR_VIEW_NOT_FOUND|SCHEMA_NOT_FOUND|CATALOG_NOT_FOUND|NO_SUCH_CATALOG_EXCEPTION)\b/

function failureOf({ status, body, headers }: Said, { warehouse_id: warehouse }: Settings): SqlFailure {
  const number = saidNumberThere(headers ? numberThere(headers) : null, '')
  const { status: at, error_code: called = `HTTP ${status}`, message = '' } = (typeof body === 'object' && body !== null ? body : {}) as Statement
  if (at === undefined) {
    if (status === 401) return new SaidNo('refused', 'no_login', `${TITLE} did not accept the account of the connection. Look at the client and its secret.`, called)
    if (status === 403) return new SaidNo('refused', 'no_login', `${TITLE} takes no question of this account for the warehouse "${warehouse}". It needs the permission "Can use" there.`, called)
    if (status === 404) return new SaidNo('refused', 'no_login', `The warehouse "${warehouse}" is not there.`, called)
    return new SaidNo('refused', 'failed', `The database could not finish this read (${/^\w{1,60}$/.test(called) ? called : `HTTP ${status}`}).${number}`, called)
  }
  if (at.state === 'CANCELED') return new SaidNo('not_known', 'timeout', tooSlow().message, 'timeout')
  const whole = (at.error?.message ?? message).replace(/\s+/g, ' ').trim()
  // "[UNRESOLVED_COLUMN] … SQLSTATE: 42703; line 1 pos 7"
  const [, name = '', line = whole] = /^\[([\w.]+)\]\s*(.*?)\s*(?:SQLSTATE:.*)?$/.exec(whole) ?? []
  const code = at.sql_state ?? /SQLSTATE: (\w{5})/.exec(whole)?.[1] ?? at.error?.error_code ?? 'FAILED'
  const no = (own: string, words: string, kind: SqlFailure['kind'] = 'refused') => new SaidNo(kind, own, words, code)
  if (code === '57KD0' || code === '57014') return no('timeout', tooSlow().message, 'not_known')
  if (code === '42501') return no('no_access', 'The account of the connection has no right to do this.')
  if (code === '42P01' || GONE.test(name)) return no('no_table', `The database has no such table, or the account may not read it: ${line}`)
  if (code === '42703') return no('no_column', `The database has no such column: ${line}`)
  if (['22018', '22003', '22007', '22P02', '22008'].includes(code)) return no('bad_input', 'A value does not fit the column that it is compared with.')
  if (/^Inline byte limit exceeded/i.test(whole)) return no('too_large', tooLarge().message)
  // whatever begins with 42 is about the text of the query, and with 0A about something that it cannot do
  if (/^(?:42|0A)/.test(code)) return no('bad_query', `The database cannot run this read: ${line}`)
  // other errors can hold values in their words
  return no('failed', `The database could not finish this read (error ${code}).${number}`)
}
