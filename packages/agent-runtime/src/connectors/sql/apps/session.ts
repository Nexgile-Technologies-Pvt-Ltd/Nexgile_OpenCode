/**
 * A system that is no database, asked like one (ACR-8). A statement is taken apart into what the system can do itself and the rest (reading.ts). The system says how many
 * records there are before one of them is read, and a question that needs too many calls or records is not asked. What comes back lies in memory until the
 * engine has worked out the answer, and then it is gone.
 */
import { type AppService, SqlFailed, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import type { AccountReport, Around, Column, Question, RawAnswer, ReadRequest, Session, TablePath, Taken } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows, tooLarge } from '../guard.ts'
import { ALWAYS, ANY_VALUE, type App, type AppField, type AppTable, both, type Cell, hasCellForm, NEVER, strangeCell, type Sums, type Test, type Wanted } from './app.ts'
import { callsOf, MOST_CALLS, tooManyCalls } from './client.ts'
import { fitting, isTooFine } from './conditions.ts'
import { type EngineTable, engineType, sumType, type WorkOut } from './engine.ts'
import { type Link, type Reading, readingOf, type Scan } from './reading.ts'
import { checkNames, kindOf, textOf } from './text.ts'
import { identsIn, isPart, type Json, low, treeOf } from './tree.ts'

/** So many records are read for one question, in all of its tables together. */
export const MOST_RECORDS = 10_000
/** What the objects are like is asked for again after this time. */
const KNOWN_MS = 10 * 60_000
/** How many there were is taken for the question itself, when it comes right after the estimate. */
const COUNTED_MS = 60_000
const AT_ONCE = 4
/** An answer lies in memory until the engine has it. */
const MOST_BYTES = 64 * 1024 * 1024
/** What a field takes in an answer, when nobody knows more. */
const BYTES_OF_A_FIELD = 24

export interface AppSessionOptions {
  app: App
  around: Pick<Around, 'now' | 'kept'>
  workOut: WorkOut
  /** In which zone a day begins. */
  zone: string
  /** The limits of the connection. */
  mostCalls?: number | undefined
  mostRecords?: number | undefined
  /** The time of one question, for whoever asks without one. */
  readMs: number
}
interface Known { at: number; table: Promise<AppTable | null> }
/** How one table of a statement is read. */
interface Step {
  scan: Scan
  /** Several with keys of another table, or one. */
  parts: Array<{ where: string | null; /** So many are read at the most. */ records: number | null; /** So many there are, when the system was asked for it and says it. */ counted?: number | null }>
}
interface Planned { reading: Reading; steps: Step[]; links: Map<Scan, Link>; /** So many calls in all, with those that it took until now. */ needs: number }

/** What the map calls each kind. */
const KINDS_OF_A_MAP = { text: 'text', whole: 'integer', decimal: 'decimal', double: 'decimal', yes_no: 'boolean', day: 'date', clock: 'time', moment: 'moment', local: 'moment' } as const
const number = (count: number): string => count.toLocaleString('en-US')
const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)

export class AppSession implements Session {
  usable = true
  private readonly app: App
  private readonly known: Map<string, Known>
  private readonly counted: Map<string, { at: number; records: number | null }>

  constructor(private readonly options: AppSessionOptions) {
    const { app, around: { kept } } = options
    this.app = app
    // what the sessions of one connection share
    const shared = <T>(name: string): Map<string, T> => { const map = (kept.get(name) as Map<string, T> | undefined) ?? new Map<string, T>(); kept.set(name, map); return map }
    this.known = shared('tables')
    this.counted = shared('counted')
  }

  destroy(): void {
    this.usable = false
  }

  // --- a question ---

  async read({ question, limit, person, timeoutMs, taken, into }: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    const { app, options: { workOut, zone, mostCalls = MOST_CALLS } } = this
    if (person?.hasRowRules) throw refused('no_row_rules', `${app.title} does not know for whom it is read, so its rules about rows cannot be used. Name the field with the person in the call ("person: { column: … }"), or connect it with each person's own sign-in.`)
    const begun = performance.now()
    return this.within(signal, timeoutMs, async (inTime) => {
      app.client.begin(mostCalls, taken)
      const statement = await this.textOf(question, limit, inTime)
      await this.hasItsNames(statement, limit, inTime)
      let planned = await this.planned(statement, limit, inTime, true)
      let tables = await this.rowsOf(planned, inTime)
      if (tables === null) {
        // more groups than the system gives at once: every record is read, when there are not too many
        planned = await this.planned(statement, limit, inTime, false)
        tables = (await this.rowsOf(planned, inTime))!
      }
      const records = tables.reduce((sum, { rows }) => sum + rows.length, 0)
      const { calls, bytes } = app.client
      const left = Math.max(1_000, timeoutMs - (performance.now() - begun))
      const { columns, rows, more } = await workOut({ sql: planned.reading.sql, tables, limit, zone, timeoutMs: left }, inTime)
      if (question.kind === 'query' && !question.isRead) checkNames(columns.map(({ name }) => name))
      const given = new Rows(limit, into)
      for (const row of rows) given.add(row)
      const answer = given.answer
      return {
        columns: question.kind === 'table' ? this.named(question, columns) : columns,
        rows: answer.rows, more: more || answer.more, behindSeconds: null,
        notes: [`${app.title} was asked ${calls === 1 ? 'once' : `${number(calls)} times`} and gave ${records === 1 ? 'one row' : `${number(records)} rows`} for this answer.`, ...(app.client.notes ?? [])],
        used: { statedBytes: null, readBytes: bytes, ms: Math.round(performance.now() - begun), calls },
      }
    })
  }

  /** What the question would read, by the number of records that the system counts for it. None of them is read. */
  estimate(question: Extract<Question, { kind: 'query' }>, _tables: readonly TablePath[], signal: AbortSignal, _person?: string, taken: Taken = { calls: 0, needs: null }): Promise<number | null> {
    const { app, options: { mostCalls = MOST_CALLS, readMs } } = this
    return this.within(signal, readMs, async (inTime) => {
      app.client.begin(mostCalls, taken)
      // the number of rows that will be asked for is known only then, and it can only be smaller
      const most = this.mostRecords - 1
      const { steps, needs } = await this.planned(await this.textOf(question, most, inTime), most, inTime, true)
      taken.needs = needs
      const sizes = steps.map(({ scan, parts }) => (parts.some(({ records }) => records === null) ? null : parts.reduce((sum, { records }) => sum + records! * bytesOf(scan), 0)))
      return sizes.some((size) => size === null) ? null : sizes.reduce<number>((sum, size) => sum + size!, 0)
    })
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    const { app, options: { workOut, zone, readMs } } = this
    return this.within(signal, readMs, async (inTime) => {
      app.client.begin()
      const reading = await this.readingOf(await this.textOf(question, 1, inTime), 1, inTime, true)
      const { columns } = await workOut({ sql: reading.sql, tables: reading.scans.map((scan) => this.tableOf(scan, [])), limit: 1, zone, timeoutMs: readMs }, inTime)
      return question.kind === 'table' ? this.named(question, columns) : columns
    })
  }

  private named({ columns: asked }: Extract<Question, { kind: 'table' }>, columns: readonly Column[]): Column[] {
    return columns.map((column, at) => ({ ...column, name: asked[at]![0] }))
  }

  private async textOf(question: Question, limit: number, signal: AbortSignal): Promise<string> {
    const { app, options: { zone } } = this
    if (question.kind === 'query') return textOf(question, limit, zone, () => { throw new Error('not reached') })
    const [name, schema = null] = [...question.table].reverse() as [string, string?]
    const table = await this.table({ schema, name }, signal)
    if (table === null) throw noTable(app.title, question.table.join('.'))
    const names = new Set(table.fields.map((field) => low(field.name)))
    const missing = [...question.columns.map(([, column]) => column), ...question.where.map(({ column }) => column), ...question.order.map(({ column }) => column)].filter((column) => !names.has(low(column)))
    if (missing.length > 0) throw refused('no_column', `"${table.name}" has no field ${[...new Set(missing)].map((column) => `"${column}"`).join(', ')}, or the account may not read it.`)
    return textOf(question, limit, zone, () => table)
  }

  private async readingOf(statement: string, limit: number, signal: AbortSignal, addsUp: boolean): Promise<Reading> {
    const { app, options: { zone, around } } = this
    const names = tablesIn(await treeOf(statement))
    const tables = new Map(await eachOf([...names.values()], async (name) => [keyOf(name), await this.table(name, signal)] as const))
    return readingOf(statement, {
      app, zone, now: around.now(), most: limit + 1, addsUp,
      tableOf: (name) => {
        const table = tables.get(keyOf(name))
        if (!table) throw noTable(app.title, [...(name.schema === null ? [] : [name.schema]), name.name].join('.'))
        return table
      },
    })
  }

  /** A mistake in a name is told before anything is asked. */
  private async hasItsNames(statement: string, limit: number, signal: AbortSignal): Promise<void> {
    const { app, options: { workOut, zone, readMs } } = this
    const { sql, scans, unknown } = await this.readingOf(statement, limit, signal, true)
    if (unknown.length === 0) return
    await workOut({ sql, tables: scans.map((scan) => this.tableOf(scan, [])), limit: 1, zone, timeoutMs: readMs }, signal).catch((error: unknown) => {
      if (!(error instanceof SqlFailure) || error.kind !== 'refused') throw error
      const tables = [...new Set(scans.map(({ table }) => `"${table.name}"`))]
      throw refused('no_column', `There is no field ${unknown.map((name) => `"${name}"`).join(', ')} in ${tables.join(' or ')} of ${app.title}, or the account may not read it.`)
    })
  }

  // --- what it takes ---

  private async planned(statement: string, limit: number, signal: AbortSignal, addsUp: boolean): Promise<Planned> {
    const reading = await this.readingOf(statement, limit, signal, addsUp)
    const { app } = this
    const steps = await eachOf(reading.scans.filter(({ isIdle }) => !isIdle), async (scan): Promise<Step> => {
      const where = this.whereOf(scan, scan.test)
      if (where === NEVER) return { scan, parts: [{ where, records: 0 }] }
      if (scan.sums) return { scan, parts: [{ where, records: 1 }] }
      // the first ones are so many at the most, and for a single call nobody has to count them
      if (scan.top && app.callsFor(scan.table, scan.top.rows) <= 1) return { scan, parts: [{ where, records: scan.top.rows }] }
      const records = await this.count(scan.table, where, signal)
      return { scan, parts: [{ where, records: scan.top && (records === null || records > scan.top.rows) ? scan.top.rows : records, counted: records }] }
    })
    const links = new Map<Scan, Link>()
    const needed = app.client.calls + steps.reduce((sum, step) => sum + this.callsOf(step), 0)
    if (needed <= this.mostCalls && recordsIn(steps) <= this.mostRecords) return { reading, steps, links, needs: needed }
    // a large table beside a small one: the keys of the small one say which of its records are of use
    for (const step of [...steps].sort((a, b) => recordsIn([b]) - recordsIn([a]))) {
      const link = reading.links.find(({ from, to }) => to.scan === step.scan && !to.scan.top && !to.scan.sums && !links.has(from.scan) && recordsIn(steps.filter(({ scan }) => scan === from.scan)) * 10 < recordsIn([step]))
      if (link && step.scan.top === null && app.worded(step.scan.table, { field: link.to.field, is: 'in', values: [ANY_VALUE[link.to.field.type]] }) !== null) links.set(step.scan, link)
    }
    const others = steps.filter(({ scan }) => !links.has(scan))
    const calls = app.client.calls + others.reduce((sum, step) => sum + this.callsOf(step), 0)
    if (calls + links.size > this.mostCalls || recordsIn(others) > this.mostRecords) throw this.tooMuch(calls, others)
    // how many keys the small ones have is known only when they are there
    return { reading, steps, links, needs: this.mostCalls }
  }

  private get mostCalls(): number {
    return Math.min(MOST_CALLS, this.options.mostCalls ?? MOST_CALLS)
  }

  private get mostRecords(): number {
    return Math.min(MOST_RECORDS, this.options.mostRecords ?? MOST_RECORDS)
  }

  private tooMuch(calls: number, steps: readonly Step[]): SqlFailure {
    const { title } = this.app
    const orSum = this.app.sums ? ', or ask for a sum in place of each record' : ''
    const largest = [...steps].sort((a, b) => recordsIn([b]) - recordsIn([a]))[0]
    const of = largest ? ` of "${largest.scan.table.name}"` : ''
    if (calls > this.mostCalls) return tooManyCalls(title, this.mostCalls, `This question needs ${callsOf(calls)} to ${title}, for ${number(recordsIn(steps))} records, most of them${of}. It was not asked.`)
    return refused('needs_calls', `This question needs ${number(recordsIn(steps))} records of ${title}, most of them${of}, and the connection allows ${number(this.mostRecords)} for one question. It was not asked. Say more in WHERE, such as a shorter time${orSum}.`)
  }

  private whereOf({ table }: Scan, test: Test | null): string | null {
    const where = test === null ? null : (this.app.worded(table, test)?.text ?? null)
    return where === ALWAYS ? null : where
  }

  private callsOf({ scan, parts }: Step): number {
    return parts.reduce((sum, { records }) => sum + (scan.sums ? (records === 0 ? 0 : (this.app.callsToSum?.(scan.sums) ?? 1)) : records === null ? 1 : records === 0 ? 0 : this.app.callsFor(scan.table, records)), 0)
  }

  private async count(table: AppTable, where: string | null, signal: AbortSignal): Promise<number | null> {
    if (where === NEVER) return 0
    const now = this.options.around.now().getTime()
    const key = countedAs(table, where)
    const known = this.counted.get(key)
    if (known && now - known.at < COUNTED_MS) return known.records
    for (const [other, { at }] of this.counted) if (now - at >= COUNTED_MS) this.counted.delete(other)
    const records = await this.app.count({ table, where }, signal)
    this.counted.set(key, { at: now, records })
    return records
  }

  // --- the rows ---

  /** Null: a sum has more groups than the system gives. */
  private async rowsOf({ reading, steps, links }: Planned, signal: AbortSignal): Promise<EngineTable[] | null> {
    const { app } = this
    const rows = new Map<Scan, readonly Cell[][]>()
    let isTooMany = false
    await eachOf(steps.filter(({ scan }) => !links.has(scan)), async (step) => {
      const { scan, parts: [part] } = step
      if (!scan.sums) return void rows.set(scan, await this.fetched([step], signal))
      const sums = part!.where === NEVER ? ofNothing(scan.sums) : await app.sums!({ table: scan.table, where: part!.where }, scan.sums, signal)
      if (sums === null) isTooMany = true
      else {
        this.look([...scan.sums.by, ...scan.sums.of.map(summed)], sums)
        rows.set(scan, sums)
      }
    })
    if (isTooMany) return null
    let read = [...rows.values()].reduce((sum, { length }) => sum + length, 0)
    for (const [scan, { from, to }] of links) {
      const at = from.scan.fields.indexOf(from.field)
      const told = [...new Set((rows.get(from.scan) ?? []).map((row) => row[at] ?? null).filter((key) => key !== null))]
      const fitted = told.map((key) => fitting(to.field, { is: 'text', value: key }, this.options))
      if (fitted.some((key) => key === null)) throw this.tooMuch(app.client.calls, [{ scan, parts: steps.find((step) => step.scan === scan)!.parts }])
      // 1.5 is the number of no customer
      const keys = [...new Set((fitted as string[]).filter((key) => !isTooFine(to.field, key)))]
      const groups = Array.from({ length: Math.ceil(keys.length / app.keysAtOnce) }, (_, index) => keys.slice(index * app.keysAtOnce, (index + 1) * app.keysAtOnce))
      const parts = await eachOf(groups, async (values) => {
        const where = this.whereOf(scan, both(scan.test, { field: to.field, is: 'in', values }))
        const records = await this.count(scan.table, where, signal)
        return { where, records, counted: records }
      })
      const step: Step = { scan, parts }
      const calls = app.client.calls + this.callsOf(step)
      if (calls > this.mostCalls || read + recordsIn([step]) > this.mostRecords) throw this.tooMuch(calls, [step])
      rows.set(scan, await this.fetched([step], signal))
      read += rows.get(scan)!.length
    }
    return reading.scans.map((scan) => this.tableOf(scan, rows.get(scan) ?? []))
  }

  private async fetched(steps: readonly Step[], signal: AbortSignal): Promise<Cell[][]> {
    const all: Cell[][] = []
    for (const { scan, parts } of steps) {
      for (const { where, records, counted = null } of parts) {
        if (records === 0) continue
        const wanted: Wanted = { table: scan.table, where, top: scan.top, fields: fieldsOf(scan) }
        const before = all.length
        for await (const page of this.app.pages(wanted, signal)) {
          this.look(wanted.fields, page)
          for (const row of page) all.push(row)
          // there are more now than there were a moment ago
          if (all.length > this.mostRecords) throw this.tooMuch(this.app.client.calls, [{ scan, parts: [{ where, records: all.length }] }])
          if (this.app.client.bytes > MOST_BYTES) throw tooLarge()
        }
        if (counted !== null && this.app.countsHidden !== true) await this.isAll({ table: scan.table, where, most: scan.top?.rows ?? Number.POSITIVE_INFINITY }, all.length - before, counted, signal)
      }
    }
    return all
  }

  /** A service that stops in the middle and says nothing of it would make each sum too small, and one that gives a record twice too large. */
  private async isAll({ table, where, most }: { table: AppTable; where: string | null; most: number }, given: number, counted: number, signal: AbortSignal): Promise<void> {
    if (given === counted || (given >= most && given < counted)) return
    this.counted.delete(countedAs(table, where))
    const now = await this.count(table, where, signal)
    if (now === null) return
    // some can have come or gone in the meantime, so what it gave is between the two counts
    if (given > Math.max(counted, now)) throw refused('bad_answer', `${this.app.title} says that ${number(Math.max(counted, now))} records of "${table.name}" fit, and gave ${number(given)}. Some of them would count twice, so there is no answer.`)
    if (given < Math.min(counted, now, most)) throw refused('bad_answer', `${this.app.title} says that ${number(Math.min(counted, now))} records of "${table.name}" fit, and gave ${number(given)}. What is worked out of a part of them would be wrong, so there is no answer. Say more in WHERE, so that fewer fit.`)
  }

  /** What is no value of its field would be in the words of a mistake of the engine, and a number of it in none. */
  private look(fields: ReadonlyArray<Pick<AppField, 'name' | 'type' | 'digits'>>, rows: readonly Cell[][]): void {
    for (const row of rows) for (const [at, field] of fields.entries()) if (!hasCellForm(field, row[at] ?? null)) throw strangeCell(this.app.title, field)
  }

  private tableOf(scan: Scan, rows: readonly Cell[][]): EngineTable {
    const { app } = this
    const { table: { name }, sums, columns } = scan
    const fields: readonly AppField[] = sums ? sums.by : fieldsOf(scan)
    const places = columns.map(({ from }) => (from === null ? -1 : 'field' in from ? fields.indexOf(from.field) : fields.length + sums!.of.findIndex((one) => one === from.sum)))
    // rows of another shape would put values under the names of others
    const wide = fields.length + (sums?.of.length ?? 0)
    if (rows.some((row) => row.length !== wide)) throw new SqlFailure('refused', 'bad_answer', `${app.title} gave another number of fields for "${name}" than was asked for.`)
    // "count(*)" looks at no field, and a table has one
    if (columns.length === 0) return { name: scan.name, columns: [{ name: 'nx_row', type: 'BOOLEAN' }], rows: rows.map(() => ['true']) }
    return {
      name: scan.name,
      columns: columns.map(({ name: column, from }) => {
        const field = scan.table.fields.find((one) => one.name === column)
        if (from !== null && 'sum' in from) return { name: column, type: from.sum.how === 'records' || from.sum.how === 'filled' ? 'BIGINT' : from.sum.how === 'sum' ? sumType(from.sum.field) : engineType(from.sum.field, app.ignoresCase) }
        return { name: column, type: engineType(from?.field ?? field!, app.ignoresCase) }
      }),
      rows: rows.map((row) => places.map((place) => (place < 0 ? null : (row[place] ?? null)))),
    }
  }

  // --- what there is ---

  private table(name: { schema: string | null; name: string }, signal: AbortSignal): Promise<AppTable | null> {
    const now = this.options.around.now().getTime()
    const key = keyOf(name)
    const known = this.known.get(key)
    if (known && now - known.at < KNOWN_MS) return known.table
    const table = this.app.object(name, signal)
    this.known.set(key, { at: now, table })
    // one that was not there can be there in a moment, and a failure is no answer
    table.then((found) => { if (found === null) this.known.delete(key) }, () => this.known.delete(key))
    return table
  }

  inspect(signal: AbortSignal, isThorough = false): Promise<AccountReport> {
    return this.within(signal, this.options.readMs, (inTime) => { this.app.client.begin(); return this.app.account(inTime, isThorough) })
  }

  /** For the person whose sign-in it is. An answer that is none is no reason to refuse them. */
  async whoAmI(signal: AbortSignal): Promise<string | null> {
    const { app, options: { readMs } } = this
    const name = await this.within(signal, readMs, (inTime) => { app.client.begin(); return app.whoAmI?.(inTime) ?? Promise.resolve(null) }).catch((error: unknown) => { signal.throwIfAborted(); if (error instanceof SqlFailure) return null; throw error })
    return startOfMaybe(name?.trim(), 300) || null
  }

  /** Nothing here can write, so nothing is tried. What the account may do is said by the system (`account`). */
  tryToWrite(): Promise<boolean> {
    return Promise.resolve(false)
  }

  change(): Promise<never> {
    return Promise.reject(refused('read_only', `Nothing is ever changed in ${this.app.title} over this connection.`))
  }

  /** A number of the checks of the map, in the SQL of `QUESTION_SQL`. */
  async catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = this.options.readMs): Promise<Array<Record<string, unknown>>> {
    // every second part is the number of a place
    const parts = text.split(/\$(\d+)/).map((part, at) => (at % 2 === 0 ? part : { parameter: part }))
    const question: Question = { kind: 'query', parts, values: new Map(values.map((value, at) => [String(at + 1), value])) }
    try {
      const { columns, rows } = await this.read({ question, person: null, limit: MOST_RECORDS, timeoutMs, withinMs: timeoutMs, label: { area: '', agent: null, run: null } }, signal)
      return rows.map((row) => Object.fromEntries(columns.map(({ name }, at) => [name, row[at] ?? null])))
    } catch (error) {
      throw error instanceof SqlFailure ? new SqlFailed(error.code, error.message) : error
    }
  }

  readonly service: NonNullable<Session['service']> = {
    place: () => ({ database: this.app.title, schema: this.app.schema }),
    ask: ({ path, body = {} }, signal) => {
      const answer = this.answers[path as keyof AppService] as ((sent: object, signal: AbortSignal) => Promise<unknown>) | undefined
      if (!answer) return Promise.reject(new Error(`Nothing of ${this.app.title} is at "${path}".`))
      return this.within(signal, 60_000, (inTime) => { this.app.client.begin(); return answer(body, inTime) }).catch((error: unknown) => { throw error instanceof SqlFailure ? new SqlFailed(error.code, error.message) : error })
    },
  }

  /** For the reader of the map and its checks (`from-sql/documents.ts`). */
  private readonly answers: { [Path in keyof AppService]: (sent: AppService[Path]['sent'], signal: AbortSignal) => Promise<AppService[Path]['answer']> } = {
    '/account': async (_, signal) => {
      const { version, refusal, canChange } = await this.app.account(signal, false)
      return { name: version, tooMuch: [refusal, canChange === null ? null : `The account can change something (${canChange}).`].filter((one) => one !== null) }
    },
    '/tables': async (_, signal) => ({ tables: (await this.app.objects(signal)).map(({ schema, name, about }) => ({ schema, name, kind: 'table' as const, ...(about !== null && { comment: about }) })) }),
    '/table': async ({ table }, signal) => { const found = await this.table(table, signal); return found && this.described(found) },
    '/described': async ({ tables }, signal) => ({ tables: (await (this.app.several?.(tables, signal) ?? eachOf(tables, (table) => this.app.object(table, signal)))).filter((table) => table !== null).map((table) => this.described(table)) }),
    '/find': async ({ names }, signal) => ({
      found: await eachOf(names, async (parts) => {
        const [name, schema = null] = [...parts].reverse() as [string, string?]
        const found = await this.table({ schema, name }, signal)
        return found && { schema: found.schema, name: found.name, readable: true }
      }),
    }),
    '/rows': async ({ table: name, columns, rows: most }, signal) => {
      const { table, fields } = await this.fieldsIn(name, columns, signal)
      const rows = await this.some({ table, where: null, fields, top: { order: [], rows: most + 1 } }, most + 1, signal)
      return { rows: rows.slice(0, most), all: rows.length <= most }
    },
    '/number': () => Promise.resolve(null),
    '/found': async ({ table: name, columns, keys }, signal) => {
      const { table, fields } = await this.fieldsIn(name, columns, signal)
      const words = (key: readonly Cell[]): string => JSON.stringify(key.map((value, at) => (this.app.ignoresCase && !fields[at]!.keepsCase ? (value?.toLowerCase() ?? null) : value)))
      const counts = new Map<string, number>()
      for (let from = 0; from < keys.length; from += this.app.keysAtOnce) {
        const some = keys.slice(from, from + this.app.keysAtOnce)
        const where = this.app.worded(table, { all: fields.map((field, at): Test => ({ field, is: 'in', values: [...new Set(some.flatMap((key) => key[at] ?? []))] })) })?.text
        if (where === undefined) throw refused('needs_key', `${this.app.title} cannot search "${table.name}" by ${columns.join(', ')}.`)
        for (const row of await this.some({ table, where, fields, top: null }, MOST_RECORDS, signal)) counts.set(words(row), (counts.get(words(row)) ?? 0) + 1)
      }
      return { counts: keys.map((key) => counts.get(words(key)) ?? 0) }
    },
  }

  private async fieldsIn(name: { schema: string; name: string }, columns: readonly string[], signal: AbortSignal): Promise<{ table: AppTable; fields: AppField[] }> {
    const table = await this.table(name, signal)
    if (table === null) throw noTable(this.app.title, name.name)
    const fields = columns.map((column) => table.fields.find((field) => field.name === column))
    if (!fields.every((field) => field !== undefined)) throw refused('no_column', `"${table.name}" has no field ${columns.filter((_, at) => fields[at] === undefined).join(', ')}.`)
    return { table, fields }
  }

  private async some(wanted: Wanted, most: number, signal: AbortSignal): Promise<Cell[][]> {
    const all: Cell[][] = []
    if (wanted.where === NEVER) return all
    for await (const page of this.app.pages(wanted, signal)) {
      this.look(wanted.fields, page)
      for (const row of page) all.push(row)
      if (all.length >= most) break
    }
    return all.slice(0, most)
  }

  private described({ schema, name, about, fields, key }: AppTable): TableDescription {
    return {
      schema, name, kind: 'table', ...(about !== null && { comment: about }),
      columns: fields.map((field) => ({ name: field.name, type: field.said, kind: KINDS_OF_A_MAP[field.type], nullable: !key.includes(field.name), ...(field.choices && { choices: [...field.choices] }), ...(field.about !== null && { comment: field.about }) })),
      primaryKey: [...key], uniqueKeys: [],
      // one that leads to several objects is no key of one of them
      foreignKeys: fields.flatMap(({ name: column, to }) => (to?.length === 1 ? [{ name: column, columns: [column], to: { schema, name: to[0]!.table }, toColumns: [to[0]!.field] }] : [])),
      rows: { count: null, how: 'unknown' }, readable: true,
    }
  }

  /** The work, within its time. */
  private async within<T>(signal: AbortSignal, ms: number, work: (inTime: AbortSignal) => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    const late = AbortSignal.timeout(ms)
    try {
      return await work(AbortSignal.any([signal, late]))
    } catch (error) {
      signal.throwIfAborted()
      if (late.aborted) throw new SqlFailure('not_known', 'timeout', `${this.app.title} did not answer within ${Math.round(ms / 1000)} seconds. Ask for fewer records, or for a sum in place of each record.`)
      // nobody asks once more with an account that is not taken: the next session signs in anew
      if (error instanceof SqlFailure && error.code === 'no_login') this.usable = false
      throw error
    }
  }
}

/** What a sum over no record is. */
const ofNothing = ({ by, of }: Sums): Cell[][] => (by.length > 0 ? [] : [of.map(({ how }) => (how === 'records' || how === 'filled' ? '0' : null))])
const countedAs = (table: AppTable, where: string | null): string => JSON.stringify([table.schema, table.name, where])
/** What a sum is, as a field. */
const summed = (one: Sums['of'][number]): Pick<AppField, 'name' | 'type' | 'digits'> => (!('field' in one) ? { name: 'count(*)', type: 'whole' } : one.how === 'filled' ? { name: one.field.name, type: 'whole' } : one.how === 'sum' ? { name: one.field.name, type: 'double' } : one.field)
const recordsIn = (steps: readonly Step[]): number => steps.reduce((sum, { parts, scan }) => sum + (scan.sums ? 0 : parts.reduce((all, { records }) => all + (records ?? 0), 0)), 0)
const bytesOf = ({ sums, fields }: Scan): number => (sums ? 1 : Math.max(1, fields.length) * BYTES_OF_A_FIELD)
/** "How many are there" names no field, and the records have to be counted by something. */
const fieldsOf = ({ fields, table }: Scan): readonly AppField[] => (fields.length > 0 ? fields : [table.fields.find(({ name }) => name === table.key[0]) ?? table.fields[0]!])
const noTable = (title: string, name: string): SqlFailure => refused('no_table', `${title} has no object "${name}", or the account may not read it.`)
const keyOf = ({ schema, name }: { schema: string | null; name: string }): string => JSON.stringify([schema === null ? null : low(schema), low(name)])

/** Every table that stands in a statement. A name that a "with" has given is among them. */
function tablesIn(part: Json, found = new Map<string, { schema: string | null; name: string }>()): Map<string, { schema: string | null; name: string }> {
  if (Array.isArray(part)) part.forEach((one) => tablesIn(one, found))
  else if (isPart(part)) {
    const table = isPart(part.Table) && (part.Table.args ?? null) === null ? identsIn(part.Table.name) : null
    if (table) {
      const name = { schema: table.at(-2)?.value ?? null, name: table.at(-1)!.value }
      found.set(keyOf(name), name)
    }
    for (const one of Object.values(part)) tablesIn(one, found)
  }
  return found
}

/** A few at the same time. */
async function eachOf<T, U>(all: readonly T[], work: (one: T) => Promise<U>): Promise<U[]> {
  const made: U[] = []
  for (let from = 0; from < all.length; from += AT_ONCE) made.push(...(await Promise.all(all.slice(from, from + AT_ONCE).map(work))))
  return made
}
