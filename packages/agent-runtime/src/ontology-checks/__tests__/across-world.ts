/** The made-up trading company (`figures`) as the parts of a question: each table as if it came from a source of its own. */
import { type CheckedQuestion, rowsFor } from '@nexgile/agent-spec/asked'
import type { Part, Row } from '@nexgile/data-across/join'
import type { FigureRows, FigureTable } from '../../testing/figures.ts'
import { MAP } from './asked-world.ts'

export function partOf(rows: FigureRows, id: FigureTable, roles: string[] = ['finance-lead']): Part {
  const object = MAP.objects[id]!
  const names = Object.keys(object.fields)
  return {
    id, name: `the table ${id}`, fields: object.fields, zone: object.questions!.time_zone ?? 'UTC', timesBy: 'UTC', seen: rowsFor(object, roles)!.where,
    rows: [rows[id].map((row): Row => names.map((name) => (row[name] === null ? null : String(row[name]))))],
  }
}
/** Each table that one of these questions needs, once. */
export const partsFor = (rows: FigureRows, questions: readonly CheckedQuestion[], roles?: string[]): Part[] =>
  [...new Set(questions.flatMap(({ tables }) => tables.map(({ id }) => id)))].map((id) => partOf(rows, id as FigureTable, roles))
