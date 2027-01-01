/**
 * How a rule decides, as cases that a person fills in (CMP-4): when the amount is at least 100, then the delivery is free. Each condition is a comparison and a value. What says
 * more, such as `10 to 20`, is written as a text, in the same short way as in a cell of a decision table of Studio.
 */
import type { Json } from '@nexgile/agent-spec/expr'
import type { Cell, DataSchema } from '@nexgile/agent-spec/schema'
import { newRowIds, readCondition, readResult, writeCondition, writeResult } from '@nexgile/agent-spec/tables'
import { amountOf } from '../../studio/ontology/questions/conditions'
import { fieldsOf, itemsOf, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import { dataFieldsOf } from './data-fields'

export interface RuleCase { id: string; when: Fields; then: Fields; note: string }
export interface RuleCases {
  rows: RuleCase[]
  /** What is decided in all other cases. Null: nothing. */
  otherwise: Fields | null
  /** When several cases fit: that may not happen, or the first one counts. */
  fits: 'one' | 'first'
}

/** Null: the rule decides in another way, for example with a calculation or a person, or its table says more than the cases show. */
export function casesOf(content: Fields): RuleCases | null {
  if (dataFieldsOf(content.input) === null || dataFieldsOf(content.output) === null) return null
  if (content.table === undefined) return content.expressions === undefined && content.decided_by === undefined ? { rows: [], otherwise: null, fits: 'one' } : null
  const { rows, otherwise, fits = 'one', ...more } = fieldsOf(content.table)
  if (Object.keys(more).length > 0 || (fits !== 'one' && fits !== 'first') || content.expressions !== undefined || content.decided_by !== undefined) return null
  return {
    rows: itemsOf(rows).map(fieldsOf).map(({ id, when, then, note }) => ({ id: textOf(id), when: fieldsOf(when), then: fieldsOf(then), note: textOf(note) })),
    otherwise: otherwise === undefined ? null : fieldsOf(otherwise), fits,
  }
}
export function withCases(content: Fields, { rows, otherwise, fits }: RuleCases): Record<string, unknown> {
  if (rows.length === 0 && otherwise === null) return withField(content, 'table', undefined)
  return { ...content, table: { fits, rows: rows.map(({ note, ...row }) => ({ ...row, ...(note !== '' && { note }) })), ...(otherwise !== null && { otherwise }) } }
}
export const newCase = ({ rows }: RuleCases): RuleCase => ({ id: newRowIds(rows.map(({ id }) => id), 1)[0]!, when: {}, then: {}, note: '' })

// --- A condition ------------------------------------------------------------------------------------------------------------------------------

export const COMPARISONS = ['is', 'isNot', 'atLeast', 'more', 'atMost', 'less'] as const
export type Comparison = (typeof COMPARISONS)[number]
/** `any`: it does not matter. `text`: in the short way of a decision table. */
export type How = 'any' | Comparison | 'text'
const ENDS = { atLeast: 'at_least', more: 'more', atMost: 'at_most', less: 'less' } as const satisfies Partial<Record<Comparison, string>>

/** What can be compared with more and less. */
export const hasLine = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.format !== undefined)
export const comparisonsFor = (schema: DataSchema): readonly Comparison[] => (schema.type === 'boolean' ? ['is'] : hasLine(schema) ? COMPARISONS : ['is', 'isNot'])

export function conditionOf(name: string, cell: unknown, schema: DataSchema): { how: How; text: string } {
  if (cell === undefined || cell === null) return { how: 'any', text: '' }
  if (typeof cell !== 'object') return { how: 'is', text: writeResult(cell as Json, schema) }
  const text = writeCondition(name, cell as Cell, schema)
  if (!Array.isArray(cell)) {
    const ends = Object.entries(cell)
    const end = (Object.keys(ENDS) as (keyof typeof ENDS)[]).find((one) => ends.length === 1 && ends[0]![0] === ENDS[one])
    if (end) return { how: end, text: writeResult(ends[0]![1] as Json, schema) }
    const [, except] = /^!= (.+)$/s.exec(text) ?? []
    const read = except === undefined ? null : readCondition(name, except, schema)
    if (read?.ok && read.cell !== null && typeof read.cell !== 'object') return { how: 'isNot', text: writeResult(read.cell, schema) }
  }
  return { how: 'text', text }
}

/** What stays as the person wrote it when nobody can read it is said by the try. Undefined: it does not matter. */
export function cellOf(name: string, how: How, text: string, schema: DataSchema): unknown {
  const plain = text.trim()
  if (how === 'any') return undefined
  if (how === 'text') { const read = readCondition(name, plain, schema); return read.ok ? read.cell ?? undefined : text }
  if (how === 'isNot') {
    const value = String(valueOf(plain, schema))
    const read = readCondition(name, `!= ${schema.type === 'string' && !hasLine(schema) ? `"${value.replaceAll('"', '""')}"` : value}`, schema)
    return read.ok ? read.cell : { expr: value }
  }
  const value = valueOf(text, schema) ?? ''
  return how === 'is' ? value : { [ENDS[how]]: value }
}

const isNumber = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')
/** How a value was read. Null: nobody can read it as what this field holds. People write amounts with commas and points, and the plain number is kept. */
function readValue(text: string, schema: DataSchema): { value: unknown } | null {
  const plain = isNumber(schema) ? (text.trim() === '' ? '' : amountOf(text)) : text
  if (plain === null) return null
  // "1.000" is said as a number with three digits behind the point, and not read as a thousand
  const read = readResult(isNumber(schema) && /\.\d{3}$/.test(plain) ? `${plain}0` : plain, schema)
  return read.ok ? { value: isNumber(schema) && typeof read.value === 'string' ? plain : read.value } : null
}
/** A value that somebody wrote. Undefined: nothing. What cannot be read stays as it is. */
export function valueOf(text: string, schema: DataSchema): unknown {
  const read = readValue(text, schema)
  return read === null ? text : read.value
}
/** What the person has to know about what they wrote: that nobody can read it, or as which number it was read. */
export function saidOf(name: string, how: How, text: string, schema: DataSchema): { wrong: 'number' | 'value' } | { as: string } | null {
  if (how === 'any' || text.trim() === '') return null
  if (how === 'text') return readCondition(name, text, schema).ok ? null : { wrong: 'value' }
  const read = readValue(text, schema)
  if (read === null) return { wrong: isNumber(schema) ? 'number' : 'value' }
  return isNumber(schema) && String(read.value) !== text.trim() ? { as: String(read.value) } : null
}
export const valueText = (value: unknown, schema: DataSchema): string => writeResult(value as Json | undefined, schema)
