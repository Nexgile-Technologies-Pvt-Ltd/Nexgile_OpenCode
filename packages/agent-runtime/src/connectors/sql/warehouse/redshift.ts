/**
 * Asks a Redshift. It is the one warehouse that is not asked over HTTP but over a line of its own, in the protocol of PostgreSQL, whose client this
 * uses: https://docs.aws.amazon.com/redshift/latest/dg/c_redshift-and-postgres-sql.html (read on 28 December 2026).
 *
 * Each question is a transaction that may only read and is taken back, with a limit of time that Redshift itself keeps: nothing goes on when this
 * program is gone. The line takes one question after the other, so one that nobody waits for is ended over a second line, by the number of the
 * session. An answer whose line broke cannot be asked for again without paying for it twice, so nobody does that.
 */
import { randomUUID } from 'node:crypto'
import type { Socket } from 'node:net'
import { columnsInRedshift, findInRedshift, redshiftVersion, rightsInRedshift, typeInRedshift, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import { startOf } from '@nexgile/agent-spec/cut'
import pg from 'pg'
import { WAKE_WITHIN_MS } from '../../../contracts/index.ts'
import type { AccountReport, Around, Column, ReadLabel, Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows, tooSlow, untilRoom } from '../guard.ts'
import type { Dialect, Made, Place, TableColumn } from '../plain.ts'
import { connect, UNKNOWN_WAY } from '../postgres.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_SECONDS, placeInAws, type SettingsOf } from '../settings.ts'
import { redshiftBytes } from '../stated.ts'
import type { SimpleKind } from '../values.ts'
import type { Words } from '../words.ts'
import { beforeAsking, endLater, keptFor, labelParts, looked, wokenUp } from './asked.ts'
import { growing } from './caller.ts'
import { waited } from './pause.ts'
import { type Lent, lentByAws } from './redshift-access.ts'
import { SaidNo, type Answer, type Sending, type TableAt, type Warehouse, WarehouseSession } from './session.ts'

const TITLE = 'Redshift'
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

/** With only the digits that it has: beside a column with many of them, a type with 38 would leave no room for one of the two. */
const number = (text: string, place: Place): string => {
  const [whole, fraction = ''] = text.replace(/(\.\d*?)0+$/, '$1').split('.') as [string, string?]
  const digits = Math.max(1, whole.replace(/^-?0*/, '').length) + fraction.length
  return `cast(${place(fraction === '' ? whole : `${whole}.${fraction}`)} as decimal(${Math.min(38, digits)}, ${fraction.length}))`
}
/** It makes no text of a yes or no by itself, and one of a JSON that is not there says "null". */
const asText = ({ kind }: TableColumn, name: string): string =>
  kind === 'text' ? name : kind === 'padded' ? `rtrim(${name})` : kind === 'json' ? `case when ${name} is not null then json_serialize(${name}) end` : kind === 'boolean' ? `case when ${name} then 'true' when not ${name} then 'false' end` : `cast(${name} as varchar)`

export const redshiftDialect: Dialect = {
  quoted,
  place: (at) => `$${at}`,
  given: (column, name) => (column.kind === 'binary' ? `case when ${name} is not null then '1' end` : column.kind === 'json' || column.kind === 'padded' ? asText(column, name) : name),
  typed({ kind, type }, text, place) {
    switch (kind) {
      case 'integer': case 'decimal': return number(text, place)
      // a number of 32 bits is another one with 64
      case 'float': return `cast(${place(text)} as ${type})`
      case 'boolean': return `cast(${place(text === '1' || text === 'true' ? 'true' : 'false')} as boolean)`
      case 'date': return `cast(${place(text)} as date)`
      case 'moment': return `cast(${place(text.replace(/Z$/, '+00'))} as timestamptz)`
      case 'time': return `cast(${place(text)} as time)`
      default: return `cast(${place(text)} as timestamp)`
    }
  },
  number,
  flag: (value, place) => `cast(${place(String(value))} as boolean)`,
  compared: (column, name, sign, text, place) => `${asText(column, name)} ${sign} ${place(text)}`,
  beginsWith: (column, name, text, place) => `${asText(column, name)} like ${place(`${text.replace(/[%_^]/g, '^$&')}%`)} escape '^'`,
  isEmpty: (column, name) => (column.kind === 'text' || column.kind === 'padded' ? `(${name} is null or len(${name}) = 0)` : `(${name} is null)`),
  sorted: (_, name, isDown) => `${name} ${isDown ? 'desc' : 'asc'} nulls last`,
  limited: (text, rows) => `${text} limit ${rows}`,
  // a place without a type is a mistake there
  nothing: 'null',
  shares: true,
  // it has no lists: the query says "in (:ids)"
  list: (items, place) => (items.length === 0 ? 'null' : items.map((item) => (typeof item === 'number' ? number(String(item), place) : place(String(item)))).join(', ')),
}

export const redshiftWords: Words = {
  skipped: /'(?:[^'\\]|''|\\[\s\S])*'|"(?:[^"]|"")*"|\/\*[\s\S]*?\*\/|--[^\n]*/g,
  changes: /(?<![\w$@.])(insert|update|delete|merge|into|call|create|alter|drop|truncate|grant|revoke|copy|unload|execute|vacuum)(?![\w$])/i,
  begins: /^[\s(]*(?:select|with)\b/i,
  refused: [
    { sign: /\\'/, why: 'A backslash before a quote is read in two ways. Write a quote in a text as two quotes: \'\'.', inTexts: true },
    { sign: /\$\w*\$/, why: 'A text between "$$" is not read here. Write it in single quotes.' },
    { sign: /(?<![\w$])(?:set_config|pg_cancel_backend|pg_terminate_backend)\s*\(/i, why: 'A function that changes the session or ends the work of others is no read. Take it out.' },
  ],
  quoted,
}

type Settings = SettingsOf<'redshift'>

/** What an administrator runs. In the schema "public" everybody may make tables until somebody takes that away. */
export function accountForRedshift({ schema = 'public', sign_in: way }: Settings): string {
  const [who, make] = way === 'machine' || way === 'access_key' ? ['"IAMR:<the name of the role of AWS>"', 'password disable'] : ['nexgile_reader', "password '<a long password>'"]
  const place = quoted(schema)
  return `create user ${who} ${make}; revoke create on schema public from public; grant usage on schema ${place} to ${who}; grant select on all tables in schema ${place} to ${who};`
}

const KINDS: Record<string, SimpleKind> = {
  'character varying': 'text', character: 'padded', smallint: 'integer', integer: 'integer', bigint: 'integer', real: 'float', 'double precision': 'float', boolean: 'boolean', date: 'date', 'time without time zone': 'time',
  'timestamp without time zone': 'local_moment', 'timestamp with time zone': 'moment', super: 'json', 'binary varying': 'binary',
}
/** The types of an answer by their numbers. Those of SUPER and VARBYTE are its own. */
const NUMBERS: Record<number, SimpleKind> = { 16: 'boolean', 20: 'integer', 21: 'integer', 23: 'integer', 26: 'integer', 700: 'float', 701: 'float', 1042: 'padded', 1082: 'date', 1083: 'time', 1114: 'local_moment', 1184: 'moment', 4000: 'json', 6551: 'binary' }
const NUMERIC = 1700

/** Blanks at the end of a text say nothing when it compares two of them. */
const comparedText = (text: string): string => text.replace(/(?<! ) +$/, '')

/** `numeric(18,2)`, `character varying(100)`, as the catalogue writes a type. */
export function redshiftColumn(name: string, said: string, canBeEmpty = true): TableColumn {
  const { base, numbers: [, scale = 0] } = typeInRedshift(said)
  const kind: SimpleKind = base === 'numeric' ? (scale === 0 ? 'integer' : 'decimal') : (KINDS[base] ?? 'text')
  return { name, kind, type: base, canBeEmpty, ...((kind === 'moment' || kind === 'local_moment') && { fraction: 6 }), ...((kind === 'text' || kind === 'padded') && { compared: comparedText }) }
}

const columnOf = ({ name, dataTypeID: type, dataTypeModifier: modifier }: pg.FieldDef): Column => ({ name, kind: type === NUMERIC ? (modifier >= 4 && ((modifier - 4) & 0xffff) === 0 ? 'integer' : 'decimal') : (NUMBERS[type] ?? 'text') })

/** A line to Redshift. Nobody else uses it. */
interface Line {
  client: pg.Client
  destroy(): void
  /** The number of the session over there. */
  pid: string | null
  isGone: boolean
}

const AWAKE_FOR_MS = 30_000
const ACCOUNT_FOR_MS = 10 * 60_000
const TABLE_FOR_MS = 5 * 60_000
/** For a statement that asks the catalogue alone. */
const OWN_MS = 30_000
const USE_WITHIN_MS = 5_000
/** So long an answer may go on beyond its limit of rows before it is ended. */
const REST_MS = 100
const HELPER_MS = 5_000
const MOST_OPENINGS = 8
const MOST_ENDS = 8
const MOST_PLAN_LINES = 5_000
/** Asked of the machines that hold the rows, and it finds none. */
const WAKE = 'select count(*) as n from sys_query_history where query_id = 0'
/** Every value as the text that comes over the line. */
const AS_TEXT = { getTypeParser: () => (text: string) => text } as unknown as pg.CustomTypesConfig

export async function openRedshift(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const redshift = new Redshift(settings, secret, around)
  const own = { zone: settings.time_zone ?? 'UTC', readMs: (settings.most_seconds ?? MOST_SECONDS) * 1000, area: around.area }
  try {
    // the line shows whether the account is taken, also when what it may do is known
    await redshift.ready(signal)
    await redshift.account(signal)
    return new WarehouseSession(redshift, own)
  } catch (error) {
    redshift.close()
    throw beforeAsking(error)
  }
}

export class Redshift implements Warehouse {
  readonly title = TITLE
  readonly dialect = redshiftDialect
  readonly words = redshiftWords
  private line: Line | null = null
  /** So long somebody waited for the warehouse since the last question, which says it with its own time. */
  private wokenMs = 0

  constructor(private readonly settings: Settings, private readonly secret: DatabaseSecret, private readonly around: Around) {}

  async ask(made: Made, sending: Sending, signal: AbortSignal): Promise<Answer> {
    const begin = performance.now()
    await this.wake(sending, signal).catch((error: unknown) => { throw beforeAsking(error) })
    // what is left when the warehouse had to wake up first
    const leftMs = Math.min(sending.timeoutMs, sending.withinMs - (performance.now() - begin) - 500)
    const mark = randomUUID()
    // after a question that failed nobody believes that it is still awake, and whoever asked it has waited until it was
    this.around.kept.delete('awake')
    const wokenMs = this.wokenMs
    this.wokenMs = 0
    const answer = await this.run(made, { ...sending, timeoutMs: Math.max(1_000, leftMs) }, signal, mark)
    this.around.kept.set('awake', this.now)
    const ms = Math.round(performance.now() - begin + wokenMs)
    return { ...answer, used: { statedBytes: null, readBytes: sending.isCounted ? await this.readBytes(mark, signal) : null, ms } }
  }

  async estimate(made: Made, label: ReadLabel, signal: AbortSignal): Promise<number | null> {
    const { rows } = await this.run({ ...made, text: `explain ${made.text}` }, { rows: MOST_PLAN_LINES, timeoutMs: OWN_MS, withinMs: OWN_MS, label, isCounted: false }, signal)
    return redshiftBytes(rows.map(([line]) => line ?? ''))
  }

  tableAt(name: readonly string[], signal: AbortSignal, isFresh: boolean): Promise<TableAt> {
    return keptFor(this.around.kept, `table ${JSON.stringify(name)}`, { now: this.now, forMs: TABLE_FOR_MS, isFresh }, async () => {
      const query = this.query(signal)
      const [table] = await findInRedshift(query, [name])
      if (!table || table === 'elsewhere') throw refused('no_table', `The database has no table "${name.join('.')}", or the account may not read it.`)
      const columns = await columnsInRedshift(query, [table])
      return { path: [table.schema, table.name], columns: columns.map((column) => redshiftColumn(column.name, column.type, column.nullable)) }
    })
  }

  account(signal: AbortSignal): Promise<AccountReport> {
    return keptFor(this.around.kept, 'account', { now: this.now, forMs: ACCOUNT_FOR_MS }, async () => {
      const query = this.query(signal)
      const [who] = await query('select version() as "version"', [])
      const { isSuper, isAboveRowRules, changes } = await rightsInRedshift(query)
      return {
        version: redshiftVersion(String(who!.version)),
        refusal: isSuper ? 'The account is a superuser, for which no rule of the database holds. Make an account that can only read.' : null,
        canChange: isSuper ? null : (changes[0] ?? null),
        warnings: !isSuper && isAboveRowRules ? ['The rules of the database about rows do not hold for this account (IGNORE RLS).'] : [],
      }
    })
  }

  async tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    const line = await this.ready(signal)
    const run = (text: string) => this.within(line, signal, line.client.query(text))
    await run('begin')
    try {
      await this.set(line, { statement_timeout: String(OWN_MS), ...this.path }, signal)
      await run(`create table ${quoted(table)} (n int)`)
      return true
    } catch (error) {
      if (['42501', '3F000', '25006'].includes((error as { code?: string }).code ?? '')) return false
      throw error instanceof SqlFailure || signal.aborted ? error : failureOf(error)
    } finally {
      this.takeBack(line)
    }
  }

  async change(statement: string, signal: AbortSignal): Promise<void> {
    const line = await this.ready(signal)
    try {
      await this.within(line, signal, line.client.query(statement))
    } catch (error) {
      throw error instanceof SqlFailure || signal.aborted ? error : failureOf(error)
    }
  }

  close(): void {
    this.line?.destroy()
    this.line = null
  }

  private get nobody(): ReadLabel {
    return { area: this.around.area, agent: null, run: null }
  }

  private get now(): number {
    return this.around.now().getTime()
  }

  /** Where a name without a schema is looked for. */
  private get path(): Record<string, string> {
    return this.settings.schema === undefined ? {} : { search_path: quoted(this.settings.schema) }
  }

  // --- the line ---

  /** One that is open, or a new one. Nothing was asked yet, so it waits with growing pauses while Redshift takes no more of them. */
  async ready(signal: AbortSignal): Promise<Line> {
    if (this.line && !this.line.isGone) return this.line
    this.close()
    const isPassword = (this.settings.sign_in ?? 'password') === 'password'
    let refusedOne: Lent | null = null
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted()
      const lent: Lent | null = isPassword ? null : await this.within(null, signal, lentByAws(this.settings, this.secret, this.around, refusedOne))
      try {
        return (this.line = await this.opened(lent?.user ?? this.settings.user!, lent?.password ?? this.secret.password, signal))
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof SqlFailure)) throw error
        // a password for a while can have ended since it was given
        if (error.code === 'no_login' && lent && !refusedOne) {
          refusedOne = lent
          continue
        }
        if (error.code !== 'busy' || attempt === MOST_OPENINGS) throw error
      }
      await waited(growing(attempt, 200, 5_000), signal)
    }
  }

  private async opened(user: string, password: string, signal: AbortSignal): Promise<Line> {
    const { host, port = 5439, database, tls, ca } = this.settings
    const { client, destroy } = await connect({ host, port, database, user, tls, ca }, { password }, signal, this.around).catch((error: unknown) => {
      if ((error as Error | undefined)?.message === UNKNOWN_WAY) throw refused('no_login', 'Redshift keeps the password of this account with SHA-256, which only its own programs can use. Give the account its password once more, as "create user" takes it without a word before it.')
      throw error
    })
    const line: Line = { client, destroy, pid: null, isGone: false }
    const lost = () => { line.isGone = true }
    client.on('error', lost)
    client.on('end', lost)
    return line
  }

  /** What is set holds until the transaction is over. */
  private async set(line: Line, settings: Record<string, string>, signal: AbortSignal): Promise<void> {
    const names = Object.keys(settings)
    const { rows: [[pid]] } = await this.within(line, signal, line.client.query({ text: `select pg_backend_pid(), ${names.map((name, at) => `set_config('${name}', $${at + 1}, true)`).join(', ')}`, values: names.map((name) => settings[name]!), rowMode: 'array' })) as unknown as { rows: [[number]] }
    line.pid = String(pid)
  }

  /** Waits for a word of the line, and leaves the line when nobody waits any more: then nobody knows what comes next over it. */
  private async within<T>(line: Line | null, signal: AbortSignal, work: Promise<T>): Promise<T> {
    work.catch(() => {})
    const over = Promise.withResolvers<never>()
    over.promise.catch(() => {})
    const stop = () => {
      if (line) (line.isGone = true, line.destroy())
      over.reject(signal.reason as Error)
    }
    if (signal.aborted) stop()
    signal.addEventListener('abort', stop, { once: true })
    try {
      return await Promise.race([over.promise, work])
    } finally {
      signal.removeEventListener('abort', stop)
    }
  }

  /** Everything of the transaction is undone. The next one begins behind it, and hears when the line is of no use any more. */
  private takeBack(line: Line): void {
    if (!line.isGone) line.client.query('rollback').catch(() => { line.isGone = true })
  }

  /** A transaction that may only read. A line that was open for a while can be gone, and nothing was asked over it, so another one is taken. */
  private async begun({ timeoutMs, label }: Sending, isWritten: boolean, mark: string | null, signal: AbortSignal): Promise<Line> {
    for (let attempt = 1; ; attempt++) {
      const wasOpen = this.line !== null && !this.line.isGone
      const line = await this.ready(signal)
      try {
        await this.within(line, signal, line.client.query('begin read only'))
        await this.set(line, {
          statement_timeout: String(Math.max(1, Math.ceil(timeoutMs))), query_group: labelText(label, mark), TimeZone: 'UTC', DateStyle: 'ISO, YMD', extra_float_digits: '2',
          // our own texts name everything as it is written there. In the text of a person it is as Redshift is set up
          ...(!isWritten && { enable_case_sensitive_identifier: 'true' }), ...this.path,
        }, signal)
        return line
      } catch (error) {
        signal.throwIfAborted()
        const failure = failureOf(error)
        if (!isLost(failure)) {
          this.takeBack(line)
          throw failure
        }
        line.isGone = true
        line.destroy()
        if (!wasOpen && attempt >= 3) throw new SqlFailure('not_sent', 'not_reachable', `The line to ${TITLE} ends as soon as it is open.`, true)
      }
    }
  }

  // --- a question ---

  /** The limit of time of a question counts the time in which a workgroup wakes up, so that is done before. A cluster that answers is awake. */
  private async wake({ withinMs, timeoutMs, label }: Sending, signal: AbortSignal): Promise<void> {
    const { cluster, workgroup = this.settings.host } = placeInAws(this.settings)
    if (cluster !== undefined || this.now - ((this.around.kept.get('awake') as number | undefined) ?? 0) < AWAKE_FOR_MS) return
    const mayWaitMs = Math.max(1_000, Math.min(WAKE_WITHIN_MS, withinMs - timeoutMs))
    await wokenUp({ title: TITLE, warehouse: workgroup, mayWaitMs }, signal, (within) => this.run({ text: WAKE, values: [] }, { rows: 1, timeoutMs: mayWaitMs, withinMs: mayWaitMs, label: { ...label, agent: null, run: null }, isCounted: false }, within))
    this.around.kept.set('awake', this.now)
  }

  /** For the readers of the catalogue. A yes is the letter "t" there. */
  private query(signal: AbortSignal): SqlConnection['query'] {
    return async (text, values) => {
      const sending: Sending = { rows: 200_000, timeoutMs: OWN_MS, withinMs: OWN_MS + WAKE_WITHIN_MS, label: this.nobody, isCounted: false }
      const begin = performance.now()
      await this.wake(sending, signal).catch((error: unknown) => { throw beforeAsking(error) })
      this.wokenMs += performance.now() - begin
      const { columns, rows } = await this.run({ text, values: values.map((value) => ({ text: String(value) })) }, sending, signal)
      return rows.map((row) => Object.fromEntries(row.map((cell, at) => [columns[at]!.name, cell])))
    }
  }

  /** What it has read, for the record. Redshift writes it down after the answer, and the answer does not wait long for it. */
  private async readBytes(mark: string, signal: AbortSignal): Promise<number | null> {
    try {
      const soon = AbortSignal.any([signal, AbortSignal.timeout(USE_WITHIN_MS)])
      // of an answer that was still known from before there are no steps, and it has read nothing
      const text = `select count(*) as n, sum(case when h.status in ('success', 'failed', 'canceled') then 0 else 1 end) as open, sum(d.read) as read from sys_query_history h left join (select query_id, sum(input_bytes) as read from sys_query_detail group by query_id) d on d.query_id = h.query_id where h.query_label like $1`
      return await looked(async () => {
        const { rows: [row] } = await this.run({ text, values: [{ text: `{"number":"${mark}"%` }] }, { rows: 1, timeoutMs: USE_WITHIN_MS, withinMs: USE_WITHIN_MS, label: this.nobody, isCounted: false }, soon)
        return row && Number(row[0]) > 0 && Number(row[1]) === 0 ? Number(row[2] ?? 0) : null
      }, soon)
    } catch {
      signal.throwIfAborted()
      return null
    }
  }

  /** Asks one question and takes its answer. */
  private async run(made: Made, sending: Sending, signal: AbortSignal, mark: string | null = null): Promise<Omit<Answer, 'used'>> {
    const line = await this.begun(sending, made.isWritten === true, mark, signal)
    const rows = new Rows(sending.rows, sending.into)
    const done = Promise.withResolvers<{ fields: pg.FieldDef[] }>()
    done.promise.catch(() => {})
    /** The work over there is over, whether well or not. */
    const over = Promise.withResolvers<void>()
    let isOver = false
    const end = () => { isOver = true; over.resolve() }
    let hasAll = false
    const query = new pg.Query({ text: made.text, values: made.values.map(({ text }) => text), rowMode: 'array', types: AS_TEXT, queryMode: 'extended' } as pg.QueryArrayConfig)
    query.on('row', (row: unknown, result: unknown) => {
      if (hasAll) return
      try {
        hasAll = !rows.add(row as Array<string | null>)
        if (hasAll) done.resolve(result as { fields: pg.FieldDef[] })
        else untilRoom(rows, (line.client as unknown as { connection: { stream: Socket } }).connection.stream)
      } catch (error) {
        hasAll = true
        done.reject(error as Error)
      }
    })
    query.on('end', (result: unknown) => (end(), done.resolve(result as { fields: pg.FieldDef[] })))
    query.on('error', (error: Error) => (end(), done.reject(error)))
    const lost = () => (end(), done.reject(Object.assign(new Error('Connection terminated'), { code: '' })))
    line.client.on('end', lost)
    const stop = () => done.reject(signal.reason as Error)
    signal.addEventListener('abort', stop, { once: true })
    try {
      signal.throwIfAborted()
      line.client.query(query)
      const { fields } = await done.promise
      const answer = { columns: fields.map(columnOf), ...rows.answer }
      return answer
    } catch (error) {
      signal.throwIfAborted()
      const failure = failureOf(error)
      if (isLost(failure)) line.isGone = true
      throw failure
    } finally {
      signal.removeEventListener('abort', stop)
      // nearly always there is one row more than the limit, and then the end
      if (!isOver && !signal.aborted) await Promise.race([over.promise, Bun.sleep(REST_MS)])
      line.client.off('end', lost)
      if (isOver) this.takeBack(line)
      else this.leave(line, over.promise)
    }
  }

  /**
   * Nobody waits for what this line works on. It is ended over another one, and a few times when the line does not say that it is over: a word that
   * comes before the question itself ends nothing. The limit of time of the question is there when this does not get through.
   */
  private leave(line: Line, over: Promise<void>): void {
    this.line = null
    line.isGone = true
    // what still comes is of no use to anybody
    ;(line.client as unknown as { connection: { stream: { pause(): void; resume(): void } } }).connection.stream.pause()
    endLater(async (late) => {
      let helper: Line | null = null
      let isOver = false
      void over.then(() => { isOver = true })
      try {
        for (let [pause, ends] = [50, 0]; !isOver && ends < MOST_ENDS; pause = Math.min(pause * 2, 1_000)) {
          if (!helper || helper.isGone) {
            const lent: Lent | null = (this.settings.sign_in ?? 'password') === 'password' ? null : await lentByAws(this.settings, this.secret, this.around, null)
            helper = await this.opened(lent?.user ?? this.settings.user!, lent?.password ?? this.secret.password, AbortSignal.any([late, AbortSignal.timeout(HELPER_MS)])).catch(() => null)
          }
          if (helper) await this.within(helper, late, helper.client.query({ text: 'select pg_cancel_backend($1)', values: [line.pid] })).then(() => { ends++ }, () => { helper!.isGone = true })
          ;(line.client as unknown as { connection: { stream: { resume(): void } } }).connection.stream.resume()
          await Promise.race([over, waited(pause, late)])
        }
      } finally {
        helper?.destroy()
        line.destroy()
      }
    })
  }
}

/** The number of our own comes first, so that a question is found by the beginning of its label. */
const labelText = (label: ReadLabel, mark: string | null): string => JSON.stringify({ ...(mark !== null && { number: mark }), ...Object.fromEntries(Object.entries(labelParts(label)).map(([name, value]) => [name, startOf(value, LONGEST_PART)])) })
/** The list of Redshift keeps 320 signs of a label. */
const LONGEST_PART = 60

const isLost = (failure: SqlFailure): boolean => failure.code === 'connection_lost'

/** On the machines that hold the rows each mistake has the same code, and its words say what it was. They hold a value, so they are not told. */
const ON_THE_MACHINES: ReadonlyArray<readonly [words: RegExp, code: string]> = [
  [/divide by zero|division by zero/i, '22012'],
  [/overflow|out of range|precision/i, '22003'],
  [/invalid digit|invalid (?:date|time|input|value|data)|error converting|can ?not (?:be )?cast|json/i, '22P02'],
]

export function failureOf(error: unknown): SqlFailure {
  if (error instanceof SqlFailure) return error
  const { code: given = '', message = '' } = (error ?? {}) as { code?: string; message?: string }
  const code = given === 'XX000' ? (ON_THE_MACHINES.find(([words]) => words.test(message))?.[1] ?? given) : given
  const line = message.replace(/\s+/g, ' ').trim()
  const no = (own: string, words: string, kind: SqlFailure['kind'] = 'refused') => new SaidNo(kind, own, words, code)
  switch (code) {
    case '57014': return no('timeout', tooSlow().message, 'not_known')
    case '42501': return no('no_access', 'The account of the connection may not read this table or one of its columns.')
    case '42P01': case '3F000': return no('no_table', `The database has no such table: ${line}.`)
    case '42703': return no('no_column', `The database has no such column: ${line}.`)
    case '42P18': return no('bad_query', `The database cannot tell the type of a parameter: ${line}. Write its type behind it, such as ":status::varchar".`)
    case '25006': return no('read_only', 'The query tried to change something. A read can change nothing.')
    case '22P02': case '22007': case '22008': case '22003': case '22018': return no('bad_input', 'A value does not fit the column that it is compared with.')
    case '40001': case '40P01': return no('conflict', 'The database ended the read because of another one.', 'not_known')
  }
  // the client has no code for a line that ended
  if (/^(?:57P|08|ECONN|EPIPE|ETIMEDOUT)/.test(code) || (code === '' && /^(?:Connection terminated|Client )/.test(message))) return new SqlFailure('not_known', 'connection_lost', `The line to ${TITLE} ended before the answer came.`)
  if (/^(?:42|0A|3F|34)/.test(code)) return no('bad_query', `The database cannot run this read: ${line}.`)
  // other errors can hold values in their words
  return no('failed', `The database could not finish this read (code ${/^[0-9A-Z_]{1,40}$/.test(code) ? code : 'unknown'}).`)
}
