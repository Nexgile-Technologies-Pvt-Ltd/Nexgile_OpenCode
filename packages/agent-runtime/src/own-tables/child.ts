/**
 * The process that answers one question about tables which came as files. Over the standard input come a line of JSON (`TablesAsked`) and behind it the
 * texts of the files, one after the other. The lines of the answer go to the standard output as JSON. It knows nothing but these tables, has no
 * network account and no database, and `ask.ts` ends it when it takes too long or too much memory.
 */
import { columnTypeOf, readTable } from '@nexgile/agent-spec/own-tables'
import { answerOf, type AnswerTable, type AnswerValue } from './answer.ts'
import type { TableAsked, TablesAsked, TablesSaid } from './ask.ts'

const bytes = await Bun.stdin.bytes()
const end = bytes.indexOf(10)
const text = new TextDecoder()
const { asks, asker, tables, among } = JSON.parse(text.decode(bytes.subarray(0, end))) as TablesAsked

let at = end + 1
let broken: string | null = null
const read = new Map(tables.map((table) => {
  const parts = new Map(table.parts.map((length, part) => [part + 1, text.decode(bytes.subarray(at, (at += length)))]))
  return [table.id, rowsOf(table, parts)] as const
}))

function rowsOf({ id, fields, names, zone, seen }: TableAsked, parts: Map<number, string>): AnswerTable {
  const rows: Array<Record<string, AnswerValue>> = []
  const isFlag = names.map((name) => columnTypeOf(fields[name]!) === 'boolean')
  const { problems } = readTable({ parts, fields }, (cells) => {
    const row: Record<string, AnswerValue> = {}
    for (const [place, name] of names.entries()) row[name] = isFlag[place] && cells[place] !== null ? cells[place] === 'true' : cells[place]!
    rows.push(row)
  }, names)
  if (problems.length > 0) broken ??= id
  return { fields, rows, zone, seen }
}

const said: TablesSaid = broken === null ? { lines: answerOf(asks, (id) => read.get(id)!, { today: asks.today, person: asker }, among) } : { broken }
await Bun.write(Bun.stdout, JSON.stringify(said))
