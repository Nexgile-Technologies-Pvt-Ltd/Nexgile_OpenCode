/**
 * The variants of a decision table: one basis, and for a region, a customer or a plan what is different there. A variant says only that: single
 * cells, rows of its own, rows that it leaves out. Everything else comes from the basis, so a change of the basis reaches all of them.
 *
 * Each variant has a state and an approval of its own, and an owner when somebody else answers for it than for the basis. What the basis says about
 * a variant is its name, its values and its owner: whoever approves the basis decides for whom a variant holds, and who approves it.
 */
import { z } from 'zod'
import { ApprovedSchema, ENTRY_STATES, SourceSchema } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { CellSchema, RowSchema, scalar } from './rows.ts'
import { FieldNameSchema, IdSchema, OwnerSchema, text, TitleSchema } from './text.ts'
import { JsonSchema } from './values.ts'

/** What the table without its variants is called where a test or a page names a variant. */
export const BASIS = 'basis'

/** How deep the field may lie that chooses the variant: `order.customer.address.country`. */
export const FIELDS_OF_CHOICE = 4

const cells = z.record(FieldNameSchema, CellSchema.nullable())
const results = z.record(FieldNameSchema, JsonSchema)

const ChangedRowSchema = z
  .strictObject({
    when: cells.describe('The conditions that are different, by the input. null: it can be anything here.').optional(),
    then: results.describe('The results that are different, by the field of the output. null: the row does not give it here.').optional(),
    note: text({ max: PACKAGE_LIMITS.reason }).describe('Why it is different, for people.').optional(),
    basis: z
      .strictObject({ when: cells.describe('Its conditions, by the input.').optional(), then: results.describe('Its results, by the field of the output.').optional() })
      .describe('What the basis said in these cells when this was written. When it says something else now, Studio and the check name the cell, so that somebody looks whether the own value still holds.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value.when ?? {}).length + Object.keys(value.then ?? {}).length === 0 && value.note === undefined) ctx.addIssue({ code: 'custom', message: 'Say what is different in this row: "when" or "then". Without it, the row is that of the basis, and needs no entry here.' })
  })
  .meta({ id: 'ChangedRow' })
export type ChangedRow = z.infer<typeof ChangedRowSchema>

const OwnRowSchema = RowSchema.extend({ before: IdSchema.describe('The row of the basis above which it stands. Without it, it stands at the end.').optional() }).meta({ id: 'OwnRow' })
export type OwnRow = z.infer<typeof OwnRowSchema>

const ChangedOtherwiseSchema = z
  .strictObject({ then: results.describe('The results that are different.'), basis: z.strictObject({ then: results.describe('Its results, by the field of the output.') }).describe('What the basis said there when this was written.').optional() })
  .meta({ id: 'ChangedOtherwise' })

export const VariantSchema = z
  .strictObject({
    id: IdSchema.refine((id) => id !== BASIS, { error: '"basis" is the name of the table without its variants. Give this variant another one.' }).describe('The name of the variant, so that a run can say which one decided.'),
    title: TitleSchema,
    values: z.array(scalar).min(1).max(PACKAGE_LIMITS.choices).describe('The values of the field "by" for which it holds. Large and small letters are the same.'),
    note: text({ max: PACKAGE_LIMITS.reason }).describe('A sentence about this variant for people.').optional(),
    cells: z.record(IdSchema, ChangedRowSchema).describe('What is different in the rows of the basis, by the id of the row.').optional(),
    rows: z.array(OwnRowSchema).min(1).max(PACKAGE_LIMITS.rows).describe('Rows that only this variant has.').optional(),
    without: z.array(IdSchema).min(1).max(PACKAGE_LIMITS.rows).describe('The rows of the basis that this variant does not have.').optional(),
    otherwise: ChangedOtherwiseSchema.nullable().describe('What is different when no row fits. null: this variant has no "otherwise", so a case without a row is an error.').optional(),
    owner: OwnerSchema.describe('Who approves this variant. Without it, the owner of the rule.').optional(),
    source: SourceSchema.describe('Where this variant comes from, when it is not where the rule comes from.').optional(),
    state: z.enum(ENTRY_STATES).describe('Only an approved variant may lead to an action.'),
    approved: ApprovedSchema.describe('Who approved this variant. Written by the program, not by hand.').optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.rows?.forEach(({ id }, index) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in the rows.`, path: ['rows', index, 'id'] })
      seen.add(id)
    })
    value.without?.forEach((id, index) => {
      if (value.without!.indexOf(id) !== index) ctx.addIssue({ code: 'custom', message: `The row "${id}" stands there twice.`, path: ['without', index] })
      if (Object.hasOwn(value.cells ?? {}, id)) ctx.addIssue({ code: 'custom', message: `This variant leaves the row "${id}" out, and says under "cells" what is different in it. Take one of the two out.`, path: ['cells', id] })
    })
  })
  .meta({ id: 'Variant' })
export type Variant = z.infer<typeof VariantSchema>

export const VariantsSchema = z
  .strictObject({
    by: z
      .string()
      .regex(/^[^.\s]+(?:\.[^.\s]+){0,3}$/, { error: `Name the field of the input that chooses the variant, such as "region" or "customer.plan". It lies at most ${FIELDS_OF_CHOICE} names deep.` })
      .max(FIELDS_OF_CHOICE * (PACKAGE_LIMITS.fieldName + 1))
      .describe('The field of the input that chooses the variant: "region", or "customer.plan" for a field inside another one.'),
    when_none: z
      .enum(['basis', 'refuse'])
      .describe('What happens when no variant has the value, and when the value is missing. "basis": the basis decides. "refuse": the table decides nothing, and the run says why. "basis" when nothing is written.')
      .optional(),
    of: z.array(VariantSchema).min(1).max(PACKAGE_LIMITS.variants).describe('The variants.'),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.of.forEach(({ id }, index) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in the variants.`, path: ['of', index, 'id'] })
      seen.add(id)
    })
  })
  .meta({ id: 'Variants' })
export type Variants = z.infer<typeof VariantsSchema>
