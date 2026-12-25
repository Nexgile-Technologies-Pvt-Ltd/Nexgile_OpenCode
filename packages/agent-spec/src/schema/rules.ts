/**
 * `ontology/rules/<id>.yaml`: a rule of the company. It is decided in exactly one of three ways: by an expression for each field of the
 * output, by a decision table, or by a person, when nobody could write it down exactly.
 */
import { z } from 'zod'
import { ObjectDataSchema } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema, RoleSchema, text } from './text.ts'
import { DecimalSchema, ExpressionSchema, JsonSchema, jsonProblems } from './values.ts'

/** A number with a point gets the sentence about amounts, everything else this one. */
const orAmount = (sentence: string) => ({ error: (issue: { input?: unknown }) => (typeof issue.input === 'number' ? jsonProblems(issue.input)[0]?.message : undefined) ?? sentence })

const scalar = z.union([text({ max: PACKAGE_LIMITS.value }), z.boolean(), z.int()], orAmount('Write one value: a text, a whole number, true or false.'))
const bound = z.union([DecimalSchema, z.int(), text({ max: 40, lines: 'one' })], orAmount('Write an amount in quotes, a whole number or a day.'))

/** From one value to another: `{ more: "500.00", at_most: "5000.00" }`. */
export const RangeSchema = z
  .strictObject({ more: bound.optional(), at_least: bound.optional(), less: bound.optional(), at_most: bound.optional() })
  .superRefine((value, ctx) => {
    if (Object.keys(value).length === 0) ctx.addIssue({ code: 'custom', message: 'Name at least one end: "more", "at_least", "less" or "at_most".' })
    if (value.more !== undefined && value.at_least !== undefined) ctx.addIssue({ code: 'custom', message: 'Write either "more" or "at_least".', path: ['at_least'] })
    if (value.less !== undefined && value.at_most !== undefined) ctx.addIssue({ code: 'custom', message: 'Write either "less" or "at_most".', path: ['at_most'] })
  })
export type Range = z.infer<typeof RangeSchema>

/** One condition of a row. An input that a row does not name can be anything. */
export const CellSchema = z
  .union(
    [scalar, z.array(scalar).min(1).max(PACKAGE_LIMITS.choices), RangeSchema, z.strictObject({ expr: ExpressionSchema })],
    orAmount('Write a value, a list of values, a range such as { more: "500.00", at_most: "5000.00" }, or { expr: "..." }. Leave the input out when it can be anything.'),
  )
  .meta({ id: 'Cell' })
export type Cell = z.infer<typeof CellSchema>

export const RowSchema = z.strictObject({
  id: IdSchema.describe('The name of the row, so that a run can say which one decided.'),
  when: z.record(FieldNameSchema, CellSchema).describe('For each input that matters its condition. All of them have to be true.'),
  then: z.record(FieldNameSchema, JsonSchema).describe('The output of the rule when this row fits.'),
  note: text({ max: PACKAGE_LIMITS.reason }).describe('A sentence about this row for people.').optional(),
})
export type Row = z.infer<typeof RowSchema>

export const TableSchema = z
  .strictObject({
    fits: z.enum(['one', 'first']).describe('"one": exactly one row fits, and two are an error. "first": the first row that fits. "one" when nothing is written.').optional(),
    rows: z.array(RowSchema).min(1).max(PACKAGE_LIMITS.rows).describe('The rows, from top to bottom.'),
    otherwise: z.record(FieldNameSchema, JsonSchema).describe('The output when no row fits. Without it, that is an error.').optional(),
  })
  .meta({ id: 'Table' })
export type Table = z.infer<typeof TableSchema>

export const RuleSchema = z
  .strictObject({
    ...entryHead,
    input: ObjectDataSchema.describe('What the rule has to know.'),
    output: ObjectDataSchema.describe('What the rule decides.'),
    expressions: z.record(FieldNameSchema, ExpressionSchema).describe('For each field of the output its expression: { allowed: "decimal(${input.amount}) <= 500" }.').optional(),
    table: TableSchema.describe('A decision table.').optional(),
    decided_by: RoleSchema.describe('A person decides, because the rule cannot be written down exactly. The description holds its words.').optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    const ways = (['expressions', 'table', 'decided_by'] as const).filter((way) => value[way] !== undefined)
    if (ways.length !== 1) ctx.addIssue({ code: 'custom', message: `A rule is decided in exactly one way: "expressions", "table" or "decided_by". ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map((way) => `"${way}"`).join(' and ')}.`}` })
    const known = (names: string[], side: 'input' | 'output', path: (string | number)[]) => {
      for (const name of names) if (!Object.hasOwn(value[side].properties, name)) ctx.addIssue({ code: 'custom', message: `There is no field "${name}" in the ${side} of this rule.`, path: [...path, name] })
    }
    if (value.expressions) {
      if (Object.keys(value.expressions).length === 0) ctx.addIssue({ code: 'custom', message: 'Write an expression for at least one field of the output.', path: ['expressions'] })
      known(Object.keys(value.expressions), 'output', ['expressions'])
    }
    if (value.table) {
      const seen = new Set<string>()
      value.table.rows.forEach((row, index) => {
        if (seen.has(row.id)) ctx.addIssue({ code: 'custom', message: `The id "${row.id}" is there twice in the rows.`, path: ['table', 'rows', index, 'id'] })
        seen.add(row.id)
        known(Object.keys(row.when), 'input', ['table', 'rows', index, 'when'])
        known(Object.keys(row.then), 'output', ['table', 'rows', index, 'then'])
      })
      known(Object.keys(value.table.otherwise ?? {}), 'output', ['table', 'otherwise'])
    }
  })
  .meta({ id: 'Rule', title: 'Rule' })
export type Rule = z.infer<typeof RuleSchema>
