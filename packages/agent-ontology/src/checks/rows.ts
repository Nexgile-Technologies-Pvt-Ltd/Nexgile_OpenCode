/**
 * What the checks ask about the rows of a table, in one shape for every database and for records that a service answered.
 *
 * The answers are numbers. Only a few wrong rows are shown, and of them only the columns that the question names: whoever asks leaves out
 * the personal ones, so they do not leave the database.
 */
import { SqlFailed, type SqlConnection, type WhyOf } from '../from-sql/connection.ts'
import type { NotRead, TableDescription } from '../from-sql/describe.ts'
import type { Exact } from '../questions/exact.ts'
import type { NumberPipeline } from '../questions/number-pipeline.ts'
import type { NumberQuery } from '../questions/number.ts'
import type { WrittenQuestion } from '../questions/question.ts'
import type { QuestionSql } from '../questions/sql.ts'
import type { CommonKeyQuestions } from './common-keys.ts'

/** Why there is no answer. That is no answer about the entry. `too_much`: the connection does not allow a question that goes through so many documents. */
export type NoAnswer = NotRead['why'] | 'too_much'
export type Answer<T> = { ok: true; value: T } | { ok: false; why: NoAnswer }

/** Wrong rows that are shown for one question. */
export const EXAMPLES = 5

export interface FillQuestion {
  table: TableDescription
  columns: readonly string[]
  /** Columns that can say when a row was written. */
  times: readonly string[]
  /** Year-month-day. A later day than tomorrow is a plan and not the time of a row. */
  today: string
}
export interface Fill {
  /** Rows that were looked at, and whether that is every row that the account sees. */
  rows: number
  all: boolean
  /** For each column of the question, rows in which it is empty: nothing at all, or a text without a letter. Null: no right to read this column. */
  empty: (number | null)[]
  /** Two columns with the same value in each row, when there is more than one value. */
  same: [string, string][]
  /** The newest day in each of `times`, or null. */
  newest: (string | null)[]
}

/** Only rows in which another column has this value. */
export interface OnlyWhen {
  column: string
  equals: string
}

export interface TwiceQuestion {
  table: TableDescription
  columns: readonly string[]
  when?: OnlyWhen
  /** Those of them that may be shown. */
  show: readonly string[]
}
export interface Twice {
  rows: number
  all: boolean
  /** Rows that share their values with another row. */
  twice: number
  /** Rows in which one of the columns is empty. */
  empty: number
  /** One for each value that is there more than once. */
  examples: Shown[]
}
/** The columns of `show`, as texts. */
export type Shown = (string | null)[]

export interface PartnersQuestion {
  from: { table: TableDescription; columns: readonly string[] }
  to: { table: TableDescription; columns: readonly string[] }
  when?: OnlyWhen
  /** Columns of `from` that may be shown. */
  show: readonly string[]
}
export interface Partners {
  /** Rows that have a value in each of the columns. */
  rows: number
  all: boolean
  /** Rows that find at least one row, and rows that find more than one. */
  found: number
  several: number
  without: Shown[]
  withSeveral: Shown[]
}

/** What the functions of a formula come to, in one row (`writeNumber` of `../questions`). It goes through the whole table. */
export interface ValuesQuestion {
  write(sql: QuestionSql): NumberQuery
  /** For documents. */
  pipeline(): NumberPipeline
}

export interface RowQuestions {
  fill(question: FillQuestion): Promise<Answer<Fill>>
  twice(question: TwiceQuestion): Promise<Answer<Twice>>
  partners(question: PartnersQuestion): Promise<Answer<Partners>>
  number(question: ValuesQuestion): Promise<Answer<Exact | null>>
  /** For the parts of a thing. Missing where the rows are not asked in SQL. */
  keys?: CommonKeyQuestions
  /** For a number over several sources: the lines of a question of the map, as the database writes them, in the order of its `names`. Missing where the rows are not asked in SQL. */
  lines?(write: (sql: QuestionSql) => WrittenQuestion): Promise<Answer<Line[]>>
  /** No key and no value of a row may stand in a sentence. */
  showsNothing?: true
}

/** One value for each column, as a text with all its digits. */
export type Line = Array<string | null>
const inText = (value: unknown): string | null => (value === null || value === undefined ? null : String(value))

export const linesFrom = (connection: SqlConnection, sql: QuestionSql, whyOf: (error: SqlFailed) => NoAnswer | null): NonNullable<RowQuestions['lines']> => (write) => {
  const { parts, values, names } = write(sql)
  return answered(async () => (await connection.query(parts.map((one) => (typeof one === 'string' ? one : sql.place(one + 1))).join(''), values)).map((row) => names.map((name) => inText(row[name]))), whyOf)
}

/** The same for each database: how it is written lies in its `QuestionSql`. */
export const numberFrom = (connection: SqlConnection, sql: QuestionSql, whyOf: (error: SqlFailed) => NoAnswer | null) => ({ write }: ValuesQuestion): Promise<Answer<Exact | null>> => {
  const { text, values, columns, read } = write(sql)
  return answered(async () => {
    const [row] = await connection.query(text, values)
    return read(columns.map((name) => inText(row?.[name])))
  }, whyOf)
}

/** The answer, or why the database refused this question. Everything else is thrown: the connection is gone, or a query of ours is wrong. */
export async function answered<T>(work: () => Promise<T>, whyOf: (error: SqlFailed) => NoAnswer | null): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    const why = error instanceof SqlFailed ? whyOf(error) : null
    if (why === null) throw error
    return { ok: false, why }
  }
}

/** Fewer rows, for a table with very long texts that takes too much time. */
const FEW = 1_000
/** Asks about `most` rows, and when that takes too long about a few. */
export async function withFewer<T>(most: number, ask: (rows: number) => Promise<Answer<T>>): Promise<Answer<T>> {
  const answer = await ask(most)
  return !answer.ok && answer.why === 'too_slow' ? await ask(FEW) : answer
}

/** Pairs that are compared row by row. */
const PAIRS = 200
/**
 * Two columns can only say the same in each row when they are of one kind, are empty equally often and have as many letters together. That is
 * counted first, so that a table with 200 columns does not need 20,000 comparisons.
 */
export function perhapsSame(columns: readonly { name: string; kind: string; empty: number | null; letters: number | null; varies: boolean }[]): [string, string][] {
  const alike = Map.groupBy(columns.filter((one) => one.varies && one.empty !== null && one.letters !== null), ({ kind, empty, letters }) => `${kind} ${empty} ${letters}`)
  const pairs = [...alike.values()].flatMap((group) => group.flatMap((one, index) => group.slice(index + 1).map(({ name }): [string, string] => [one.name, name])))
  return pairs.slice(0, PAIRS)
}

/** The same questions, but no answer has a key or a value of a row, and the database is not asked for one. */
export function withoutExamples(rows: RowQuestions): RowQuestions {
  const without = <T extends object>(answer: Answer<T>, none: Partial<T>): Answer<T> => (answer.ok ? { ok: true, value: { ...answer.value, ...none } } : answer)
  return {
    fill: (question) => rows.fill(question),
    twice: async (question) => without(await rows.twice({ ...question, show: [] }), { examples: [] }),
    partners: async (question) => without(await rows.partners({ ...question, show: [] }), { without: [], withSeveral: [] }),
    number: (question) => rows.number(question),
    ...(rows.keys && { keys: rows.keys }),
    ...(rows.lines && { lines: rows.lines }),
    showsNothing: true,
  }
}
