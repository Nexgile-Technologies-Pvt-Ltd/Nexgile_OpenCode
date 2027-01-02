/**
 * What the warehouses that are asked over HTTP have in common. There is no line that stands open and no transaction: a session is one turn at
 * the warehouse, and each question has a number there by which it is ended.
 *
 * A question costs money, so it is asked once. It is asked again only when it is proven that it did not run.
 */
import { type Asked, ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { WAKE_WITHIN_MS, type ReadUse, type RowsInto } from '../../../contracts/index.ts'
import type { AccountReport, Column, Question, RawAnswer, ReadLabel, ReadRequest, Session, TablePath } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { checkNames, columnsOf, queryText, tableText, type Dialect, type Made, type TableColumn } from '../plain.ts'
import { checkWords, type Words } from '../words.ts'
import { beforeAsking } from './asked.ts'

/** What the warehouse has said no with. The readers of the catalogue know an error by the code of the warehouse. */
export class SaidNo extends SqlFailure {
  constructor(kind: SqlFailure['kind'], code: string, message: string, readonly own: string, mayPass = false) {
    super(kind, code, message, mayPass)
  }
}

export interface Sending {
  /** The most rows of the answer. One more is asked for, so that it is known whether there are more. */
  rows: number
  /** The warehouse ends the question after this time. */
  timeoutMs: number
  /** So long somebody waits for the answer, with the time in which the warehouse wakes up. */
  withinMs: number
  label: ReadLabel
  /** Whether somebody wants to know what it took. The warehouse is asked for it on its own. */
  isCounted: boolean
  /** `ReadRequest.into` */
  into?: RowsInto
}

export interface Answer {
  columns: Column[]
  /** Each value in the form that `toJson` (values.ts) reads. */
  rows: Array<Array<string | null>>
  more: boolean
  used: ReadUse
  /** As in `RawAnswer`. */
  hides?: RawAnswer['hides']
}

/** A table as it is really called there, with its columns by their names there. */
export interface TableAt {
  path: string[]
  columns: TableColumn[]
}

export type { Asked }
/** The addresses at which a service says what is in it. */
export interface Service {
  place(): { database: string; schema: string | null }
  ask(asked: Asked, signal: AbortSignal): Promise<unknown>
}

/** One client for one warehouse. Everything rejects with a `SqlFailure`, and with the reason of `signal`. */
export interface Warehouse {
  readonly title: string
  readonly dialect: Dialect
  readonly words: Words
  /** Runs one text. Whatever happens on the way, the question does not go on over there when this is over. */
  ask(made: Made, sending: Sending, signal: AbortSignal): Promise<Answer>
  /** `isFresh`: what is known from before does not hold any more. */
  tableAt(name: readonly string[], signal: AbortSignal, isFresh: boolean): Promise<TableAt>
  account(signal: AbortSignal, isThorough?: boolean): Promise<AccountReport>
  tryToWrite(table: string, signal: AbortSignal): Promise<boolean>
  change(statement: string, signal: AbortSignal): Promise<void>
  /** `Session.estimate`. */
  estimate?(made: Made, label: ReadLabel, signal: AbortSignal): Promise<number | null>
  /** The columns of an answer, from a service that says them without running the question. */
  columnsOf?(made: Made, signal: AbortSignal): Promise<Column[]>
  service?: Service
  /** How a value of the answer is read back, where `Dialect.given` has written it in another form. */
  back?(column: TableColumn): ((text: string) => string) | null
  /** Ends the line to it, for a warehouse that is not asked over HTTP. */
  close?(): void
}

type TableQuestion = Extract<Question, { kind: 'table' }>

export class WarehouseSession implements Session {
  usable = true
  readonly service?: Service

  /** `readMs`: so long the warehouse works on one question. `zone`: of times without one. */
  constructor(
    private readonly warehouse: Warehouse,
    private readonly own: { zone: string; readMs: number; area: string },
  ) {
    const { service } = warehouse
    if (service) this.service = { place: () => service.place(), ask: (asked, signal) => service.ask(asked, signal).catch(forReaders) }
  }

  destroy(): void {
    this.usable = false
    this.warehouse.close?.()
  }

  /** No run asks. */
  private get nobody(): ReadLabel {
    return { area: this.own.area, agent: null, run: null }
  }

  async read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    try {
      return await this.answerTo(request, signal)
    } catch (error) {
      // nobody asks once more with an account that is not taken: the next session signs in anew
      if (error instanceof SqlFailure && error.code === 'no_login') this.usable = false
      throw error
    }
  }

  private async answerTo(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    const { question, person, limit, timeoutMs, withinMs = timeoutMs, label = this.nobody } = request
    const { title, words, dialect } = this.warehouse
    if (person?.hasRowRules) throw new SqlFailure('refused', 'no_row_rules', `${title} does not know for whom it is read, so its rules about rows cannot be used. Name the column with the person in the call ("person: { column: … }"), or use ":for_person" in the query.`)
    const sending: Sending = { rows: limit, timeoutMs, withinMs, label, isCounted: true, ...(request.into && { into: request.into }) }
    if (question.kind === 'table') {
      return await this.withTable(question, limit, signal, async (made, described) => {
        const { rows, more, used, hides } = await this.warehouse.ask(made, sending, signal)
        const back = described.map((column) => this.warehouse.back?.(column) ?? null)
        return {
          columns: question.columns.map(([name], index) => ({ name, kind: described[index]!.kind, ...(described[index]!.compared && { compared: described[index]!.compared }) })),
          rows: back.some((one) => one !== null) ? rows.map((row) => row.map((cell, index) => (cell === null ? null : (back[index]?.(cell) ?? cell)))) : rows,
          more, used, ...(hides && { hides }), behindSeconds: null,
        }
      })
    }
    if (!question.isRead) checkWords(question.parts, words)
    const { columns, rows, more, used, hides } = await this.warehouse.ask(queryText(dialect, question), sending, signal)
    if (!question.isRead) checkNames(columns.map(({ name }) => name))
    return { columns, rows, more, used, ...(hides && { hides }), behindSeconds: null }
  }

  inspect(signal: AbortSignal, isThorough = false): Promise<AccountReport> {
    return this.warehouse.account(signal, isThorough)
  }

  async catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = this.own.readMs): Promise<Array<Record<string, unknown>>> {
    try {
      const { columns, rows } = await this.warehouse.ask({ text, values: values.map((value) => ({ text: String(value) })) }, { rows: MOST_CATALOGUE_ROWS, timeoutMs, withinMs: timeoutMs + WAKE_WITHIN_MS, label: this.nobody, isCounted: false }, signal)
      return rows.map((row) => Object.fromEntries(row.map((cell, index) => [columns[index]!.name, cell])))
    } catch (error) {
      return forReaders(error)
    }
  }

  async estimate(question: Extract<Question, { kind: 'query' }>, _tables: readonly TablePath[], signal: AbortSignal): Promise<number | null> {
    const { dialect, words } = this.warehouse
    if (!question.isRead) checkWords(question.parts, words)
    try {
      return (await this.warehouse.estimate?.(queryText(dialect, question), this.nobody, signal)) ?? null
    } catch (error) {
      if (error instanceof SqlFailure && error.code === 'no_login') this.usable = false
      // nothing was read for it
      throw beforeAsking(error)
    }
  }

  async describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    const { dialect, words } = this.warehouse
    const sending: Sending = { rows: 1, timeoutMs: this.own.readMs, withinMs: this.own.readMs + WAKE_WITHIN_MS, label: this.nobody, isCounted: false }
    if (question.kind === 'table') return await this.withTable(question, 1, signal, (_, described) => Promise.resolve(question.columns.map(([name], index) => ({ name, kind: described[index]!.kind }))))
    checkWords(question.parts, words)
    const made = queryText(dialect, question)
    if (this.warehouse.columnsOf) return await this.warehouse.columnsOf(made, signal)
    // a comment at its end must not hide the bracket
    const { columns } = await this.warehouse.ask({ ...made, text: `select * from (${made.text.replace(/;\s*$/, '')}\n) described limit 0` }, sending, signal)
    return columns
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.warehouse.tryToWrite(table, signal)
  }

  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.warehouse.change(statement, signal)
  }

  /** The columns of a table are kept for a while. When the table has changed since, they are asked for once more. */
  private async withTable<T>(question: TableQuestion, limit: number, signal: AbortSignal, work: (made: Made, described: TableColumn[]) => Promise<T>): Promise<T> {
    const names = columnsOf(question)
    for (const isFresh of [false, true]) {
      try {
        const { path, columns } = await this.warehouse.tableAt(question.table, signal, isFresh).catch(sayBefore)
        const described = new Map(names.map((name) => [name, columnIn(columns, name)]))
        const missing = names.filter((name) => described.get(name) === undefined)
        if (missing.length > 0) throw new SqlFailure('refused', 'no_column', `The table has no column ${missing.map((name) => `"${name}"`).join(', ')}, or the account may not read it.`)
        const known = described as Map<string, TableColumn>
        return await work(tableText(this.warehouse.dialect, { ...question, table: path }, limit, known, this.own.zone), question.columns.map(([, column]) => known.get(column)!))
      } catch (error) {
        if (isFresh || !(error instanceof SqlFailure) || !['no_column', 'no_table'].includes(error.code)) throw error
      }
    }
    throw new Error('not reached')
  }
}

/** As the readers of the catalogue know what went wrong. */
function forReaders(error: unknown): never {
  if (error instanceof SaidNo) throw new SqlFailed(error.own, error.message)
  if (error instanceof SqlFailure && (error.code === 'connection_lost' || error.kind === 'not_sent')) throw new ConnectionLost(error.message, { cause: error })
  if (error instanceof SqlFailure) throw new SqlFailed(error.code, error.message)
  throw error
}

const sayBefore = (error: unknown): never => { throw beforeAsking(error) }
const MOST_CATALOGUE_ROWS = 200_000

/** By its name as it is written, and else without a look at its capitals, when that is only one. */
export function columnIn(columns: readonly TableColumn[], name: string): TableColumn | undefined {
  const exact = columns.find((column) => column.name === name)
  if (exact) return exact
  const same = columns.filter((column) => column.name.toLowerCase() === name.toLowerCase())
  return same.length === 1 ? same[0] : undefined
}
