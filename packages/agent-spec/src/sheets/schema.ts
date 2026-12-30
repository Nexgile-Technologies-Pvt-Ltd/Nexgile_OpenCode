/** The form of what a sheet holds, and of how somebody looks at it. Alone in a file: a page that shows sheets needs the types, and not the code that reads them. */
import { z } from 'zod'
import { CHART_FORMS, COLUMN_KINDS, SHEET_COLOURS, SHEET_LIMITS, WAYS_OF_COUNTING } from './contents.ts'

export const CellSchema = z.string().max(SHEET_LIMITS.cell).nullable()
export const ColumnSchema = z.strictObject({
  title: z.string().min(1).max(SHEET_LIMITS.title),
  kind: z.enum(COLUMN_KINDS),
  /** `EUR`, `%`, `kg` */
  unit: z.string().max(40).optional(),
  how: z.enum(WAYS_OF_COUNTING).optional(),
})

/** Where the numbers come from: what the run has read. `receipt` is the number of the observation in the record. */
export const SourceSchema = z.strictObject({ title: z.string(), place: z.string().nullable(), at: z.string(), receipt: z.string().nullable(), number: z.int().nullable() })

/** A cell that a person has changed. `row`: `keysOf` of the lines as they were read. The lines themselves stay as they were read. */
export const HandCellSchema = z.strictObject({ row: z.string(), column: z.string(), was: CellSchema, is: CellSchema })

export const DataSchema = z.strictObject({
  columns: z.array(ColumnSchema).min(1).max(SHEET_LIMITS.columns),
  rows: z.array(z.array(CellSchema)).max(SHEET_LIMITS.rows),
  sources: z.array(SourceSchema).max(20),
  byHand: z.array(HandCellSchema).max(SHEET_LIMITS.byHand).optional(),
  /** So many lines of the source are not here, because only the first ones were asked for. */
  leftOut: z.int().min(0).optional(),
  /** The numbers were typed out of a text by the agent, and each one was found in what it had read. */
  isTyped: z.boolean().optional(),
})

export const ChartSchema = z.strictObject({
  form: z.enum(CHART_FORMS),
  /** The column whose values stand along the axis. Without it, the first one that is no number. */
  along: z.string().optional(),
  /** The columns that are drawn, by their titles. Without it, all numbers. */
  show: z.array(z.string()).min(1).max(SHEET_LIMITS.lines).optional(),
  isStacked: z.boolean().optional(),
  colours: z.record(z.string(), z.enum(SHEET_COLOURS)).optional(),
  /** Whether each place has its number written at it. */
  withNumbers: z.boolean().optional(),
})

/** Something that a page wanted and did not get: `script`, and the first letters of it. */
export const RefusedSchema = z.strictObject({ what: z.enum(['script', 'address', 'form', 'frame', 'link', 'style', 'other']), text: z.string().max(200), times: z.int().min(1) })

export const SheetContentSchema = z.discriminatedUnion('kind', [
  /** `html`: already clean. `refused`: what was taken out of it. */
  z.strictObject({ kind: z.literal('page'), html: z.string(), refused: z.array(RefusedSchema).max(60) }),
  z.strictObject({ kind: z.literal('chart'), data: DataSchema, chart: ChartSchema }),
  z.strictObject({ kind: z.literal('table'), data: DataSchema }),
  z.strictObject({ kind: z.literal('document'), text: z.string() }),
  /** `drawn`: the picture as SVG. Null: it could not be drawn, and `problem` says why. */
  z.strictObject({ kind: z.literal('diagram'), text: z.string().max(SHEET_LIMITS.diagram), drawn: z.string().nullable(), problem: z.string().nullable() }),
  /** A file of the conversation. */
  z.strictObject({ kind: z.literal('picture'), file: z.string(), name: z.string(), media: z.string(), shows: z.string().max(1_000) }),
  z.strictObject({ kind: z.literal('code'), text: z.string(), language: z.string().max(40).nullable() }),
])

const word = z.string().max(200)
export const SheetViewSchema = z.strictObject({
  /** Letters that stand anywhere in the line. */
  search: word.optional(),
  /** One entry for each column that has a filter. `has`: letters in it. `from`, `to`: numbers or days, both included. `is`: one of these values, and '' for an empty cell. */
  where: z.array(z.strictObject({ column: z.string().max(SHEET_LIMITS.title), has: word.optional(), from: word.optional(), to: word.optional(), is: z.array(z.string().max(SHEET_LIMITS.cell)).min(1).max(200).optional() })).max(SHEET_LIMITS.columns).optional(),
  sort: z.strictObject({ column: z.string().max(SHEET_LIMITS.title), down: z.boolean().optional() }).optional(),
})

/** What a person has changed by hand. Only what is another one than before is in it. */
export const SheetChangeSchema = z.strictObject({
  /** The version that they had before them, and the newest one that they knew. */
  from: z.int().min(1).max(1_000),
  newest: z.int().min(1).max(1_000),
  /** An empty one takes the title away. */
  title: z.string().max(SHEET_LIMITS.title * 2).optional(),
  /** Of a page, a document, a diagram or code: the whole text. */
  text: z.string().max(SHEET_LIMITS.bytes).optional(),
  /** Of a table or a chart: the cells, by their places in the table as it is kept. `is`: as a person writes it in English or German, and empty for no value. */
  cells: z.array(z.strictObject({ line: z.int().min(0).max(SHEET_LIMITS.rows), column: z.int().min(0).max(SHEET_LIMITS.columns), is: z.string().max(SHEET_LIMITS.cell * 2) })).max(SHEET_LIMITS.byHand).optional(),
}).refine(({ text, cells }) => text === undefined || cells === undefined, { error: 'Take "text" or "cells", and not both', path: ['cells'] })
