/**
 * `ontology/rules/<id>.yaml`: a rule of the company. It is decided in exactly one of three ways: by an expression for each field of the
 * output, by a decision table, or by a person, when nobody could write it down exactly.
 */
import { z } from 'zod'
import { ObjectDataSchema } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { FITS, givesOf, hasOrder, rowOf } from './fits.ts'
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
  then: z.record(FieldNameSchema, JsonSchema).describe('The output of the rule when this row fits. Of a list the fields of one item, and nothing when the rows are counted.'),
  note: text({ max: PACKAGE_LIMITS.reason }).describe('A sentence about this row for people.').optional(),
})
export type Row = z.infer<typeof RowSchema>

export const TableSchema = z
  .strictObject({
    fits: z
      .enum(FITS)
      .describe(
        'What happens when several rows fit. "one": exactly one row fits, and two are an error. "any": all of them give the same. "first": the first row that fits. "priority": the one with the most important output, as "order" says. "list": a list of what they give, "list_by_row" in the order of the rows, "list_by_priority" the most important first. "sum", "smallest" and "largest": one number out of theirs. "count": how many they are. "one" when nothing is written.',
      )
      .optional(),
    order: z
      .record(FieldNameSchema, z.array(scalar).min(1).max(PACKAGE_LIMITS.choices))
      .describe('For "priority" and "list_by_priority": the values of a result, the most important first. With several results, the one further left counts first.')
      .optional(),
    rows: z.array(RowSchema).min(1).max(PACKAGE_LIMITS.rows).describe('The rows, from top to bottom.'),
    otherwise: z.record(FieldNameSchema, JsonSchema).describe('What a row would give when no row fits. Without it, that is an error, an empty list, or 0.').optional(),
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
    version: z.int().min(1).max(10_000).describe('Which version of a table in the library of the organisation this is. The rule has the same id there. Without it, the rule is one of this package alone.').optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    const ways = (['expressions', 'table', 'decided_by'] as const).filter((way) => value[way] !== undefined)
    if (ways.length !== 1) ctx.addIssue({ code: 'custom', message: `A rule is decided in exactly one way: "expressions", "table" or "decided_by". ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map((way) => `"${way}"`).join(' and ')}.`}` })
    if (value.version !== undefined && !value.table) ctx.addIssue({ code: 'custom', message: 'Only a decision table comes from the library. Take "version" out.', path: ['version'] })
    const known = (names: string[], side: 'input' | 'output', path: (string | number)[]) => {
      for (const name of names) if (!Object.hasOwn(value[side].properties, name)) ctx.addIssue({ code: 'custom', message: `There is no field "${name}" in the ${side} of this rule.`, path: [...path, name] })
    }
    if (value.expressions) {
      if (Object.keys(value.expressions).length === 0) ctx.addIssue({ code: 'custom', message: 'Write an expression for at least one field of the output.', path: ['expressions'] })
      known(Object.keys(value.expressions), 'output', ['expressions'])
    }
    if (value.table) {
      const { fits = 'one', order } = value.table
      const gives = givesOf(value)
      if ('problem' in gives) ctx.addIssue({ code: 'custom', message: gives.problem, path: ['output'] })
      const { properties } = rowOf(value)
      const given = (names: string[], path: (string | number)[]) => {
        for (const name of names) if (!Object.hasOwn(properties, name)) ctx.addIssue({ code: 'custom', message: fits === 'count' ? 'With "fits: count" the rows are counted, and give nothing. Write "then: {}".' : `There is no field "${name}" in the output of this rule.`, path: [...path, name] })
      }
      if (hasOrder(fits) && Object.keys(order ?? {}).length === 0) ctx.addIssue({ code: 'custom', message: `With "fits: ${fits}" the table has to say what is more important. Write "order" with the values of a result, the most important first: { level: [high, low] }.`, path: ['table', order ? 'order' : 'fits'] })
      if (!hasOrder(fits) && order) ctx.addIssue({ code: 'custom', message: 'Only "fits: priority" and "fits: list_by_priority" look at "order". Take it out, or say one of them.', path: ['table', 'order'] })
      for (const [name, values] of Object.entries(order ?? {})) {
        values.forEach((one, index) => {
          if (values.indexOf(one) !== index) ctx.addIssue({ code: 'custom', message: `"${String(one)}" stands there twice.`, path: ['table', 'order', name, index] })
        })
      }
      given(Object.keys(order ?? {}), ['table', 'order'])
      if (fits === 'count' && value.table.otherwise) ctx.addIssue({ code: 'custom', message: 'With "fits: count" the rule gives 0 when no row fits. Take "otherwise" out.', path: ['table', 'otherwise'] })
      const seen = new Set<string>()
      value.table.rows.forEach((row, index) => {
        if (seen.has(row.id)) ctx.addIssue({ code: 'custom', message: `The id "${row.id}" is there twice in the rows.`, path: ['table', 'rows', index, 'id'] })
        seen.add(row.id)
        known(Object.keys(row.when), 'input', ['table', 'rows', index, 'when'])
        given(Object.keys(row.then), ['table', 'rows', index, 'then'])
      })
      if (fits !== 'count') given(Object.keys(value.table.otherwise ?? {}), ['table', 'otherwise'])
    }
  })
  .meta({ id: 'Rule', title: 'Rule' })
export type Rule = z.infer<typeof RuleSchema>
