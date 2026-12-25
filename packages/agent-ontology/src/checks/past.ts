/**
 * Past cases for a rule, out of one file for all rules: a column belongs to a field when it has its name. What a person decided then is there
 * too, when a column has the name of a field of the output.
 *
 * The values are the real ones, because a rule decides about them. They stay here: what the checks say names the row and the column.
 */
import { guessWriting, proposeReading, readCell, type PastFile, type PastRow, type Writing } from '@nexgile/agent-spec/make-tests'
import { checkData, type AgentPackage, type DataSchema, type Rule } from '@nexgile/agent-spec/schema'
import type { Json } from '@nexgile/agent-spec/expr'

/** So many past cases are tried for each rule. */
export const CASES = 200

export type Values = { [name: string]: Json }
export type RuleShape = Pick<Rule, 'id' | 'input' | 'output'>

export interface CaseOfRule {
  /** Its row in the file. */
  row: number
  input: Values
  /** What a person decided. Empty when the file does not say it. */
  decided: Values
  /** Year-month-day. */
  day: string | null
}

/** Why a row is no case: the column that cannot be read or is empty. */
export interface NoCase {
  row: number
  column: string
}

export interface PastCases {
  /** Fields that the rule needs and for which the file has no column. Then there is no case. */
  missing: string[]
  /** Up to `CASES`: the newest ones when the file has the day of the decision, and otherwise some from every part of it. */
  cases: CaseOfRule[]
  /** Rows that were tried and are no case. */
  unreadable: NoCase[]
  /** The case in one row, also when it is none of `cases`. */
  at(row: number): CaseOfRule | null
}

const DAY: DataSchema = { type: 'string', format: 'date' }

/** Gives the cases of each rule. The file is looked at once. */
export function pastCases(file: PastFile): (rule: RuleShape) => PastCases {
  const columns = new Map(file.columns.map((name, index) => [name, index]))
  const writing = guessWriting(file.rows.flatMap(({ cells }) => cells))
  const day = proposeReading({ rules: {} } as AgentPackage, file, { kind: 'rule', id: '' }).day
  const cell = (row: PastRow, name: string) => row.cells[columns.get(name)!]
  const dayOf = (row: PastRow): string | null => {
    const read = day === undefined ? null : readCell(cell(row, day), DAY, writing)
    return read && 'value' in read && typeof read.value === 'string' ? read.value : null
  }
  const rows = inOrder(file.rows, dayOf)
  const byPlace = new Map(file.rows.map((row) => [row.place, row]))

  return (rule) => {
    const { input, decision } = proposeReading({ rules: { [rule.id]: rule } } as unknown as AgentPackage, file, { kind: 'rule', id: rule.id })
    const [from, of] = [columnsIn(input), columnsIn(decision)]
    const missing = (rule.input.required ?? []).filter((name) => !Object.hasOwn(from, name))
    // the amount that came in is no decision about the amount that goes out
    const decided = Object.entries(of).filter(([, column]) => !Object.values(from).includes(column))
    /** Something that has to be there has no value in this row. */
    const columnOfMissing = (values: Values) => Object.entries(from).find(([name]) => !Object.hasOwn(values, name))?.[1] ?? Object.values(from)[0]!
    const read = (row: PastRow): CaseOfRule | NoCase => {
      const values: Values = {}
      for (const [name, column] of Object.entries(from)) {
        const found = readCell(cell(row, column), rule.input.properties[name]!, writing)
        if (!('value' in found)) return { row: row.place, column }
        if (found.value !== undefined) values[name] = found.value
      }
      const [wrong] = checkData(rule.input, values)
      if (wrong) return { row: row.place, column: from[String(wrong.path[0])] ?? columnOfMissing(values) }
      return { row: row.place, input: values, decided: readDecision(rule, row, decided, writing, cell), day: dayOf(row) }
    }
    const isCase = (one: CaseOfRule | NoCase): one is CaseOfRule => 'input' in one
    const [cases, unreadable]: [CaseOfRule[], NoCase[]] = [[], []]
    // a rule that knows nothing about its case, although the file has cases, would pass without having been tried
    if (missing.length === 0 && Object.keys(from).length > 0) {
      for (const row of rows) {
        if (cases.length >= CASES) break
        const one = read(row)
        if (isCase(one)) cases.push(one)
        else unreadable.push(one)
      }
    }
    return {
      missing, cases, unreadable,
      at(place) {
        const row = byPlace.get(place)
        const one = row && read(row)
        return one && isCase(one) ? one : null
      },
    }
  }
}

const columnsIn = (fields: Record<string, { column: string } | { always: unknown }>): Record<string, string> => Object.fromEntries(Object.entries(fields).flatMap(([name, from]) => ('column' in from ? [[name, from.column]] : [])))

/** A decision that nobody can read is left out: it says nothing about the rule. */
function readDecision({ output }: RuleShape, row: PastRow, decided: [string, string][], writing: Writing, cell: (row: PastRow, name: string) => Json | undefined): Values {
  return Object.fromEntries(decided.flatMap(([name, column]) => {
    const found = readCell(cell(row, column), output.properties[name]!, writing)
    return 'value' in found && found.value !== undefined ? [[name, found.value]] : []
  }))
}

/** The rows in the order in which they are tried. */
function inOrder(rows: readonly PastRow[], dayOf: (row: PastRow) => string | null): PastRow[] {
  const days = new Map(rows.map((row) => [row, dayOf(row)]))
  if ([...days.values()].some((day) => day !== null)) return [...rows].sort((a, b) => { const [one, other] = [days.get(a) ?? '', days.get(b) ?? '']; return one === other ? a.place - b.place : one < other ? 1 : -1 })
  const step = Math.max(1, rows.length / CASES)
  const first = new Set(Array.from({ length: Math.min(CASES, rows.length) }, (_, index) => Math.floor(index * step)))
  return [...[...first].map((index) => rows[index]!), ...rows.filter((_, index) => !first.has(index))]
}
