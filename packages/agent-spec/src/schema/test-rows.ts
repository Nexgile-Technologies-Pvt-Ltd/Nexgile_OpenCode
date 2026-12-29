/** Rows in a test: those that a table holds when it begins, and those that have to come back for a question (docs/agents/tests.md, "The rows that have to come back"). */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema } from './text.ts'

/** One value of a row, as a table holds it. A longer text says nothing more in a test. */
const CellSchema = z.union([z.string().max(PACKAGE_LIMITS.value), z.number(), z.boolean(), z.null()], { error: 'A value of a row is a text, a number, true, false or null for nothing.' })

export const MadeUpRowSchema = z.record(FieldNameSchema, CellSchema)
export type MadeUpRow = z.infer<typeof MadeUpRowSchema>

/** What stands below `start` for a connection to a database, or to the tables of the package: the rows of each business object. */
export const MadeUpRowsSchema = z.record(IdSchema, z.array(MadeUpRowSchema).max(PACKAGE_LIMITS.testRows))
export type MadeUpRows = z.infer<typeof MadeUpRowsSchema>

/** What a question has to give. */
export const RowsBackSchema = z
  .array(z.array(CellSchema).min(1).max(PACKAGE_LIMITS.testColumns))
  .max(PACKAGE_LIMITS.testRows)
  .describe('The rows that a question of the agent has to give for this answer, each as the list of its values: [["Bonn", "1200.50"]]. A row may hold more, such as a number of the customer. [] means that nothing is found.')
export type RowsBack = z.infer<typeof RowsBackSchema>
