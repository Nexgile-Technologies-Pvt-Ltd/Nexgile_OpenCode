/**
 * A question about tables that came as files: with a package, or into a conversation (docs/agents/questions.md, "Tables from files"). It is worked out in
 * a process of its own that holds these tables and nothing else, so no question can reach other data, and a heavy one is ended without harm for the rest.
 */
import { fileURLToPath } from 'node:url'
import { type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { TableFields } from '@nexgile/agent-spec/own-tables'
import { type OwnProcess, ownProcess } from '../own-process/index.ts'
import type { AnswerAmong } from './answer.ts'

/** A question over 200,000 rows takes about a second. */
const MOST_MS = 20_000
const MOST_MEMORY = 1536 * 1024 * 1024
const AT_ONCE = 4

export interface FileTable {
  /** As the question names it. */
  id: string
  fields: TableFields
  /** By which clock a day begins. */
  zone: string
  /** Which rows the person sees. Null: every row. */
  seen: Expr | null
  /** The texts of its files, in their order. */
  files: readonly string[]
}
export interface Asker { id: string; email: string | null }

/** What the process gets of a table. `names`: the fields that the question needs. `parts`: how many bytes each file has. */
export type TableAsked = Omit<FileTable, 'files'> & { names: string[]; parts: number[] }
export interface TablesAsked { asks: CheckedQuestion; asker: Asker; tables: TableAsked[]; among: AnswerAmong | null }
/** At most one line more than the question allows. `broken`: the id of a table whose files do not hold what its fields say. */
export type TablesSaid = { lines: Array<Array<string | null>> } | { broken: string }

/** `next`: with `more`, the first line behind them. */
export type TablesAnswer = { ok: true; lines: Array<Array<string | null>>; more: boolean; next?: Array<string | null> } | { ok: false; why: 'too_much' | 'no_room' | 'broken' } | { ok: false; why: 'broken_table'; table: string }

/** Rejects when the signal ends it. `among`: for a part of a question over several sources, only the rows that belong to these keys. */
export async function askTables({ asks, asker, tables, among = null }: { asks: CheckedQuestion; asker: Asker; tables: readonly FileTable[]; among?: AnswerAmong | null }, signal?: AbortSignal, worker: OwnProcess = workers): Promise<TablesAnswer> {
  const encoder = new TextEncoder()
  const texts = tables.map(({ files }) => files.map((file) => encoder.encode(file)))
  const asked: TablesAsked = { asks, asker, among, tables: tables.map(({ files: _, ...table }, at) => ({ ...table, names: namesIn({ asks, columns: among ? [...among.columns, ...(among.moved === undefined ? [] : [among.moved])] : [] }, table), parts: texts[at]!.map(({ length }) => length) })) }
  const answer = await worker.run(Buffer.concat([encoder.encode(`${JSON.stringify(asked)}\n`), ...texts.flat()]), signal && { signal })
  if (!answer.ok) return { ok: false, why: answer.why }
  const said = JSON.parse(answer.said) as TablesSaid
  if ('broken' in said) return { ok: false, why: 'broken_table', table: said.broken }
  const next = said.lines[asks.limit]
  return { ok: true, lines: said.lines.slice(0, asks.limit), more: next !== undefined, ...(next && { next }) }
}

const workers = ownProcess({ child: fileURLToPath(new URL('./child.ts', import.meta.url)), atOnce: AT_ONCE, mostMs: MOST_MS, mostMemory: MOST_MEMORY })

/** Which fields somebody has to read for this question. A text of the question that is the name of a field by chance only costs a little. */
function namesIn({ asks, columns }: { asks: CheckedQuestion; columns: readonly string[] }, { id, fields, seen }: Omit<FileTable, 'files'>): string[] {
  const own = everyTableOf(asks).filter((table) => table.id === id).map(({ as }) => as)
  const said = new Set([...textsIn(asks), ...columns].flatMap((text) => own.flatMap((as) => (text.startsWith(`${as}.`) ? [text.slice(as.length + 1)] : []))))
  for (const text of textsIn(seen)) said.add(text)
  return Object.keys(fields).filter((name) => said.has(name))
}
function* textsIn(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) yield* textsIn(one)
}
