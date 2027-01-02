/** How the closed process hears its work: pieces over its standard input, each with its length and its kind in front. It answers with lines of JSON. */
import type { ColumnType } from './types.ts'

/** What a piece is. */
export const FRAME = { tables: 1, rows: 2, end: 3, statements: 4 } as const
export type FrameKind = (typeof FRAME)[keyof typeof FRAME]
const HEAD = 5

export interface GivenColumn {
  name: string
  type: ColumnType
}
/** The tables of a question, before their first row. */
export interface TablesFrame {
  tables: Array<{ name: string[]; columns: GivenColumn[] }>
  /** The answers of all statements have so many bytes at the most. */
  mostAnswerBytes: number
  /** In which zone a day begins for a `timestamptz`. */
  zone: string
}
export interface StatementFrame {
  sql: string
  values: Array<string | null>
  limit: number
}
export interface StatementsFrame {
  /** They change the tables, before the questions: a column that is made out of others. Each of these lists is about a table of its own. */
  ofEach: Array<Array<Omit<StatementFrame, 'limit'>>>
  /** After those, one after the other. */
  first: Array<Omit<StatementFrame, 'limit'>>
  questions: StatementFrame[]
  /** Asked after them, for so long at the most, and not when all statements took `until` already. One without an answer takes nothing from the others. */
  also?: { questions: StatementFrame[]; mostMs: number; until: number }
}

/** What is known of a table when its last row is there. `digits`: for each column, in their order, how many stand before the point and behind it. Null: it is not of the type `number`. */
export interface TableFacts {
  rows: number
  digits: ReadonlyArray<readonly [before: number, behind: number] | null>
}
export interface SaidAnswer {
  columns: Array<{ name: string; type: string }>
  rows: Array<Array<string | null>>
  more: boolean
  /** With `more`: the first row behind them, by which one knows whether the last place is shared. */
  next?: Array<string | null>
}
export type SaidNo = { no: 'numbers' | 'too_much' | 'too_much_answer' | 'broken' } | { no: 'broken_table'; table: number; column: string } | { no: 'bad_statement'; said: string }
export type SaidFacts = { facts: TableFacts[] } | SaidNo
export type SaidAnswers = { answers: SaidAnswer[]; also: Array<SaidAnswer | null>; ms: number; memoryBytes: number } | SaidNo
/** `walls`: which ones of the system stand, beside those of DuckDB. */
export interface SaidReady {
  ready: true
  walls: string[]
}

export function frame(kind: FrameKind, body: Uint8Array = new Uint8Array(0), table = 0): Uint8Array {
  const all = new Uint8Array(HEAD + 2 + body.length)
  const view = new DataView(all.buffer)
  view.setUint32(0, body.length + 2, true)
  view.setUint8(4, kind)
  view.setUint16(HEAD, table, true)
  all.set(body, HEAD + 2)
  return all
}

/** The pieces, one after the other, out of what comes over the line. */
export async function* framesOf(line: AsyncIterable<Uint8Array>): AsyncGenerator<{ kind: FrameKind; table: number; body: Uint8Array }> {
  const head = new Uint8Array(HEAD + 2)
  let filled = 0
  let body: Uint8Array | null = null
  for await (const piece of line) {
    for (let at = 0; at < piece.length || (body !== null && filled === body.length); ) {
      if (body === null) {
        const some = piece.subarray(at, at + head.length - filled)
        head.set(some, filled)
        filled += some.length
        at += some.length
        if (filled < head.length) break
        body = new Uint8Array(new DataView(head.buffer).getUint32(0, true) - 2)
        filled = 0
      } else {
        const some = piece.subarray(at, at + body.length - filled)
        body.set(some, filled)
        filled += some.length
        at += some.length
      }
      if (body !== null && filled === body.length) {
        yield { kind: head[4] as FrameKind, table: new DataView(head.buffer).getUint16(HEAD, true), body }
        body = null
        filled = 0
      }
    }
  }
}
