/**
 * The rows of a part from a source that gives only so many of them at once (docs/agents/questions-across.md). Whoever asks a source keeps its limits for every single question, so a part with
 * more rows is asked for in portions, one after the other.
 *
 * A portion begins behind the last line of the one before, and not behind a number of lines. So each row that stays as it is comes exactly once, whatever is written into the source in between.
 * For that no two lines may be the same: rows that are come once, with how many there are of them.
 */
import type { Portion, WrittenQuestion } from '@nexgile/agent-ontology/questions'
import type { CheckedColumn, CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Row } from '../join/index.ts'
import type { PlanPart } from '../plan/types.ts'

/** What a source gave for one portion. */
export interface Portioned {
  written: Pick<WrittenQuestion, 'read' | 'mark'>
  /** As its database gave them, in the order of `written.names`. At most `portion.lines`. */
  cells: ReadonlyArray<ReadonlyArray<string | null>>
  /** There are more. */
  isCut: boolean
}

const HOW_MANY: CheckedColumn = { title: 'rows', isOwnTitle: false, how: null, unit: null, digits: null, isPersonal: false, number: null, kind: 'whole', from: { formula: { kind: 'call', name: 'count', args: [], from: 0, to: 0 } } }
/** Rows go on in pieces of about this size. */
const PIECE = 10_000

/**
 * `lines`: so many a question to this source may have. `ask` gets what has to be asked, which is not always the question of the part. Of a part that is asked for its first lines alone there is one
 * question without a portion, because its order is another one: `lines` has to be enough for it.
 */
export async function* inPortions({ asks, isFirstLines }: Pick<PlanPart, 'asks' | 'isFirstLines'>, lines: number, ask: (asks: CheckedQuestion, portion: Portion | null) => Promise<Portioned>): AsyncGenerator<Row[]> {
  if (isFirstLines) {
    const { written, cells } = await ask(asks, null)
    yield cells.map((one) => written.read(one))
    return
  }
  const question: CheckedQuestion = asks.isGrouped ? asks : { ...asks, isGrouped: true, columns: [...asks.columns, HOW_MANY] }
  let behind: Portion['behind']
  for (;;) {
    const { written, cells, isCut } = await ask(question, { lines, ...(behind && { behind }) })
    if (asks.isGrouped) { if (cells.length > 0) yield cells.map((one) => written.read(one)) } else yield* eachOf(cells.map((one) => written.read(one)))
    const last = cells.at(-1)
    if (!isCut || last === undefined) return
    behind = written.mark(last)
  }
}

function* eachOf(lines: ReadonlyArray<Array<string | null>>): Generator<Row[]> {
  let piece: Row[] = []
  for (const line of lines) {
    const row = line.slice(0, -1)
    for (let left = Number(line.at(-1)); left > 0; left--) {
      piece.push(row)
      if (piece.length === PIECE) { yield piece; piece = [] }
    }
  }
  if (piece.length > 0) yield piece
}
