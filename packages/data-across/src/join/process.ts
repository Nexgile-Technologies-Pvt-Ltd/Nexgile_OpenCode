/**
 * The closed process (docs/agents/questions-across.md): it gets the rows of a question over its input, works out what one or more statements ask of them, says it, and ends. Nobody else is in it, it
 * reaches nothing, and nothing of it is kept: no file, no log, no process that lives on. Rows come piece by piece, so a source may be slow, and a large table never lies in this program as
 * a whole.
 *
 * It takes SQL that a program of ours has written or checked. All the same, whatever a statement says, it finds nothing but these tables (`lock.ts`).
 */
import { fileURLToPath } from 'node:url'
import { placesFor, type Talk, talkingProcess, type TalkingProcess } from '@nexgile/agent-runtime/own-process'
import { FRAME, frame, type SaidAnswer, type SaidAnswers, type SaidFacts, type SaidNo, type StatementsFrame, type TableFacts, type TablesFrame } from './frames.ts'
import { type ColumnType, isColumnType } from './types.ts'

export type { TableFacts } from './frames.ts'
export type { ColumnType } from './types.ts'

/** A row: one text for each column, as the source writes it. */
export type Row = ReadonlyArray<string | null>
export interface ClosedTable {
  /** With the name of a schema in front, when there is one. */
  name: string | readonly [schema: string, name: string]
  columns: ReadonlyArray<{ name: string; type: ColumnType }>
  /** Pieces of rows, as they come. When it throws, the question ends with that error. When the question ends before, it is told (`return`). */
  rows: Iterable<readonly Row[]> | AsyncIterable<readonly Row[]>
}
export interface ClosedStatement {
  sql: string
  /** The values of `$1`, `$2`, … Each is a text beside the statement. */
  values?: ReadonlyArray<string | null>
  /** The most rows of its answer. */
  limit: number
}
/**
 * `ofEach` and then `first`: statements that make the tables ready for the questions, such as a column that is worked out of others. Nothing can change them after that. Each list of `ofEach` is about
 * one table that no other list names, so those of small tables are worked out side by side.
 */
export interface ClosedWork {
  ofEach?: ReadonlyArray<ReadonlyArray<Omit<ClosedStatement, 'limit'>>>
  first?: ReadonlyArray<Omit<ClosedStatement, 'limit'>>
  questions: readonly ClosedStatement[]
  /** What is good to know beside the answer: asked after the questions, and where it has none in `mostMs` together, the answer stays. */
  also?: { questions: readonly ClosedStatement[]; mostMs: number }
}
export type ClosedStatements = readonly ClosedStatement[] | ((facts: readonly TableFacts[]) => ClosedWork)

export interface ClosedUse {
  /** That came in. */
  rows: number
  bytes: number
  /** The time of the statements, and what DuckDB held in its memory for them. */
  ms: number
  memoryBytes: number
}
/**
 * - `too_many_rows`: more than one question may bring.
 * - `too_much`: it needed more memory than it may. `too_long`: more time. `too_much_answer`: the answer itself is too large.
 * - `no_room`, `stopped`, `broken`: this machine cannot do it now, and later it can.
 * - `numbers`: one has more digits than the 38 that are kept exactly, or a result would.
 * - `broken_table`: a column of `table` holds something that is not of its type.
 * - `bad_statement`: DuckDB does not take the statement. `said` has its words, which are about the statement and never about a row.
 */
export type ClosedFailure =
  | { ok: false; why: 'too_many_rows' | 'too_much' | 'too_long' | 'too_much_answer' | 'no_room' | 'stopped' | 'broken' | 'numbers' }
  | { ok: false; why: 'broken_table'; table: string; column: string }
  | { ok: false; why: 'bad_statement'; said: string }
export type ClosedAnswer = { ok: true; answers: SaidAnswer[]; also: Array<SaidAnswer | null>; used: ClosedUse } | ClosedFailure

export interface ClosedOptions {
  /** So many are open at the same time, and two fewer of those whose rows still come from a source. The others wait in their order. */
  atOnce?: number
  /** So many have begun before somebody asks. */
  ready?: number
  /** Of its own work. While it waits for the rows of a source, the time stands still. */
  mostMs?: number
  mostWithWaitingMs?: number
  /** Of the whole process, in bytes. */
  mostMemory?: number
  /** Of all tables of a question together. */
  mostRows?: number
  mostAnswerBytes?: number
}
export interface ClosedQuestion {
  tables: readonly ClosedTable[]
  statements: ClosedStatements
  /** In which zone a day begins for a `timestamptz`, such as `Europe/Berlin`. UTC when nobody says it. */
  zone?: string
}
export interface ClosedProcess {
  /** Rejects when the signal ends it, and with the error of a table whose rows do not come. */
  ask(question: ClosedQuestion, options?: { signal?: AbortSignal }): Promise<ClosedAnswer>
  /** Lets a process begin that waits for the next question. The first question does it too. */
  warm(): void
  /** Ends those that wait. */
  rest(): void
  /** Questions that have a process, questions that wait for one, and processes that wait for a question. For the one who runs this. */
  now(): { atWork: number; waiting: number; ready: number }
  /** Why it cannot work on this machine, in a sentence for the one who runs it, or null. */
  problem(): Promise<string | null>
}

const MB = 1024 * 1024
/** The limits of a question, where nobody says other ones. They are measured in docs/agents/questions-across.md. */
export const CLOSED_LIMITS = { atOnce: 10, ready: 1, mostMs: 20_000, mostWithWaitingMs: 10 * 60_000, mostMemory: 1024 * MB, mostRows: 6_000_000, mostAnswerBytes: 32 * MB } as const satisfies Required<ClosedOptions>
/**
 * So many of those open at the same time are only for a question whose rows are here. One whose rows still come holds its place while its sources work, and a source that knows no SQL needs a closed
 * process for that: if all places were with such questions, they would wait for each other.
 */
const ONLY_FOR_ROWS_THAT_ARE_HERE = 2
/** What Bun and the program of DuckDB need beside the rows. */
const FOR_THE_PROGRAM = 250 * MB

/** So many rows go over in one piece, or fewer when they are long. */
const PIECE_ROWS = 20_000
const PIECE_LETTERS = 4 * MB

class TooManyRows extends Error {}
/** The process has said that it cannot go on. */
class SaidItCannot extends Error {
  constructor(readonly said: SaidNo) {
    super(said.no)
  }
}

export function closedProcess(options: ClosedOptions = {}): ClosedProcess {
  const { atOnce, ready, mostMs, mostWithWaitingMs, mostMemory, mostRows, mostAnswerBytes } = { ...CLOSED_LIMITS, ...options }
  const workers: TalkingProcess = talkingProcess({
    child: fileURLToPath(new URL('./child.ts', import.meta.url)), atOnce, ready, mostMs, mostWithWaitingMs, mostMemory, longestLine: 4 * mostAnswerBytes + MB,
    // DuckDB's package writes a moment in the zone of the process, whatever the connection is set to: the same text on every machine
    env: { TZ: 'UTC', MOST_MEMORY: `${Math.max(64, Math.floor((mostMemory - FOR_THE_PROGRAM) / MB))}MB` },
  })

  const ofSources = placesFor(Math.max(1, atOnce - ONLY_FOR_ROWS_THAT_ARE_HERE))

  return {
    async ask({ tables, statements, zone = 'UTC' }, { signal } = {}) {
      const named = tables.map(checked)
      if (!isZone(zone)) throw new Error('This is no zone of the clock.')
      const isOfSources = tables.some(({ rows }) => Symbol.asyncIterator in rows)
      if (isOfSources) await ofSources.enter(signal)
      try {
        const answer = await workers.talk(async (talk): Promise<Extract<ClosedAnswer, { ok: true }>> => {
          const begin: TablesFrame = { tables: named, mostAnswerBytes, zone }
          await talk.send(frame(FRAME.tables, encoder.encode(JSON.stringify(begin))))
          const given = { rows: 0, bytes: 0, mostRows }
          await Promise.all(tables.map((table, at) => sendRows(talk, table, at, given)))
          await talk.send(frame(FRAME.end))
          const { facts } = heard<SaidFacts>(await talk.hear())
          const { ofEach = [], first = [], questions, also }: ClosedWork = typeof statements === 'function' ? statements(facts) : { questions: statements }
          const asked: StatementsFrame = { ofEach: ofEach.map((one) => one.map(changing)), first: first.map(changing), questions: questions.map(framed), ...(also && also.questions.length > 0 && { also: { questions: also.questions.map(framed), mostMs: also.mostMs, until: 0.75 * mostMs } }) }
          await talk.send(frame(FRAME.statements, encoder.encode(JSON.stringify(asked))))
          const { answers, also: others, ms, memoryBytes } = heard<SaidAnswers>(await talk.hear())
          return { ok: true, answers, also: others, used: { rows: given.rows, bytes: given.bytes, ms, memoryBytes } }
        }, signal && { signal })
        return answer.ok ? answer.value : answer
      } catch (error) {
        if (error instanceof TooManyRows) return { ok: false, why: 'too_many_rows' }
        if (!(error instanceof SaidItCannot)) throw error
        const { said } = error
        if (said.no === 'broken_table') return { ok: false, why: 'broken_table', table: named[said.table]!.name.join('.'), column: said.column }
        return said.no === 'bad_statement' ? { ok: false, why: 'bad_statement', said: said.said } : { ok: false, why: said.no }
      } finally {
        if (isOfSources) ofSources.leave()
      }
    },
    warm: () => workers.warm(),
    rest: () => workers.rest(),
    now() {
      const { waiting, ...now } = workers.now()
      return { ...now, waiting: waiting + ofSources.now().waiting }
    },
    async problem() {
      const { ok } = await workers.talk(async () => {})
      return ok ? null : `The program that puts the parts of several sources together does not start on this machine (${process.platform}, ${process.arch}). It needs the library of DuckDB for this processor, and a system that lets a program give up its files and connections.`
    },
  }
}

/** The one of this program. */
const shared = closedProcess()
export const askClosed: ClosedProcess['ask'] = (question, options) => shared.ask(question, options)
export const closedNow: ClosedProcess['now'] = () => shared.now()

const encoder = new TextEncoder()
const changing = ({ sql, values = [] }: Omit<ClosedStatement, 'limit'>): StatementsFrame['first'][number] => ({ sql, values: [...values] })
const framed = ({ sql, values = [], limit }: ClosedStatement): StatementsFrame['questions'][number] => ({ sql, values: [...values], limit })

/** A name of the list of zones, and nothing else, because it stands in a statement there. */
function isZone(zone: string): boolean {
  try {
    return /^[A-Za-z][\w+\-/]*$/.test(zone) && new Intl.DateTimeFormat('en', { timeZone: zone }) !== null
  } catch {
    return false
  }
}

function checked({ name, columns }: ClosedTable): TablesFrame['tables'][number] {
  if (columns.length === 0) throw new Error('A table of a question has at least one column.')
  for (const { type } of columns) if (!isColumnType(type)) throw new Error(`"${String(type)}" is no type of a column here.`)
  // capitals make no other name there
  if (new Set(columns.map((column) => column.name.toLowerCase())).size < columns.length) throw new Error('The columns of a table have different names, also when capitals do not count.')
  return { name: typeof name === 'string' ? [name] : [...name], columns: columns.map(({ name: column, type }) => ({ name: column, type })) }
}

function heard<T extends object>(line: string): Exclude<T, SaidNo> {
  const said = JSON.parse(line) as T
  if ('no' in said) throw new SaidItCannot(said as unknown as SaidNo)
  return said as Exclude<T, SaidNo>
}

/** All rows of a table, in pieces that are worth their way. */
async function sendRows(talk: Talk, { rows, columns }: ClosedTable, at: number, given: { rows: number; bytes: number; mostRows: number }): Promise<void> {
  const width = columns.length
  const empty = (): Array<Array<string | null>> => Array.from({ length: width }, () => [])
  let [piece, count, letters] = [empty(), 0, 0]
  const send = async (): Promise<void> => {
    if (count === 0) return
    const body = encoder.encode(textOfPiece(piece))
    given.bytes += body.length
    ;[piece, count, letters] = [empty(), 0, 0]
    await talk.send(frame(FRAME.rows, body, at))
  }
  const source = Symbol.asyncIterator in rows ? rows[Symbol.asyncIterator]() : rows[Symbol.iterator]()
  let isOver = false
  try {
    for (;;) {
      // the process can be gone while a source is slow, and then nobody waits for that source
      const next = await Promise.race([source.next(), talk.gone])
      if (next.done) break
      if ((given.rows += next.value.length) > given.mostRows) throw new TooManyRows()
      for (const row of next.value) {
        if (row.length !== width) throw new Error('A row has as many values as its table has columns.')
        for (let column = 0; column < width; column++) {
          const value = row[column]!
          piece[column]!.push(value)
          letters += value === null ? 4 : value.length
        }
        if (++count >= PIECE_ROWS || letters >= PIECE_LETTERS) await send()
      }
    }
    isOver = true
    await send()
  } finally {
    // it need not go on, and nobody waits until it has understood that
    if (!isOver) void Promise.resolve(source.return?.()).catch(() => {})
  }
}

/** Half a sign, as SQL Server can keep one, is no text of UTF-8 and would spoil its piece. It becomes the sign for "unreadable", as with every driver. */
const HALF_SIGN = /\\ud[89a-f]/i
function textOfPiece(piece: ReadonlyArray<ReadonlyArray<string | null>>): string {
  const text = JSON.stringify(piece)
  return HALF_SIGN.test(text) ? JSON.stringify(piece.map((column) => column.map((value) => value?.toWellFormed() ?? null))) : text
}
