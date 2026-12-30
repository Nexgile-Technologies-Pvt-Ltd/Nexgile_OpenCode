/** What a sheet beside a chat holds (TLK-1, docs/agents/sheets.md). A version is always whole: whoever goes back to it has all of it. */
import { z } from 'zod'
import { SHEET_KINDS } from '../schema/agents.ts'

export { SHEET_KINDS, type SheetKind } from '../schema/agents.ts'

export const SHEET_LIMITS = {
  /** Bytes of one version, with all that belongs to it. */
  bytes: 2 * 1024 * 1024,
  title: 200,
  rows: 10_000,
  columns: 40,
  /** Letters of one cell. */
  cell: 2_000,
  /** Lines, or sorts of columns, that one chart shows beside each other. */
  lines: 12,
  /** Cells of one sheet that people have changed. */
  byHand: 1_000,
  /** Letters of the text of a diagram. */
  diagram: 50_000,
  /** Sheets of one conversation. */
  sheets: 50,
  /** Versions of one sheet. */
  versions: 200,
} as const

/** `day`: 2026-01-31, `month`: 2026-01, `quarter`: 2026-Q1, `time`: a moment, `flag`: true or false. A number is a decimal with a point. */
export const COLUMN_KINDS = ['text', 'number', 'flag', 'day', 'week', 'month', 'quarter', 'year', 'time'] as const
export type ColumnKind = (typeof COLUMN_KINDS)[number]
/** What is worked out of the lines that belong together. */
export const WAYS_OF_COUNTING = ['sum', 'average', 'count', 'least', 'most'] as const
export type WayOfCounting = (typeof WAYS_OF_COUNTING)[number]

/** The colours that a chart knows, by names that everybody uses. Each is one of the theme, so that it can be read in the dark too. */
export const SHEET_COLOURS = ['green', 'orange', 'blue', 'yellow', 'pink', 'purple', 'red', 'grey'] as const
export type SheetColour = (typeof SHEET_COLOURS)[number]
export const CHART_FORMS = ['columns', 'bars', 'line', 'area', 'pie', 'points'] as const
export type ChartForm = (typeof CHART_FORMS)[number]

const CellSchema = z.string().max(SHEET_LIMITS.cell).nullable()
export type Cell = z.infer<typeof CellSchema>
const ColumnSchema = z.strictObject({
  title: z.string().min(1).max(SHEET_LIMITS.title),
  kind: z.enum(COLUMN_KINDS),
  /** `EUR`, `%`, `kg` */
  unit: z.string().max(40).optional(),
  how: z.enum(WAYS_OF_COUNTING).optional(),
})
export type SheetColumn = z.infer<typeof ColumnSchema>

/** Where the numbers come from: what the run has read. `receipt` is the number of the observation in the record. */
const SourceSchema = z.strictObject({ title: z.string(), place: z.string().nullable(), at: z.string(), receipt: z.string().nullable(), number: z.int().nullable() })
export type SheetSource = z.infer<typeof SourceSchema>

/** A cell that a person has changed. `row`: `keysOf` of the lines as they were read. The lines themselves stay as they were read. */
const HandCellSchema = z.strictObject({ row: z.string(), column: z.string(), was: CellSchema, is: CellSchema })
export type HandCell = z.infer<typeof HandCellSchema>

const DataSchema = z.strictObject({
  columns: z.array(ColumnSchema).min(1).max(SHEET_LIMITS.columns),
  rows: z.array(z.array(CellSchema)).max(SHEET_LIMITS.rows),
  sources: z.array(SourceSchema).max(20),
  byHand: z.array(HandCellSchema).max(SHEET_LIMITS.byHand).optional(),
  /** So many lines of the source are not here, because only the first ones were asked for. */
  leftOut: z.int().min(0).optional(),
  /** The numbers were typed out of a text by the agent, and each one was found in what it had read. */
  isTyped: z.boolean().optional(),
})
export type SheetData = z.infer<typeof DataSchema>

const ChartSchema = z.strictObject({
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
export type Chart = z.infer<typeof ChartSchema>

/** Something that a page wanted and did not get: `script`, and the first letters of it. */
const RefusedSchema = z.strictObject({ what: z.enum(['script', 'address', 'form', 'frame', 'link', 'style', 'other']), text: z.string().max(200), times: z.int().min(1) })
export type Refused = z.infer<typeof RefusedSchema>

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
export type SheetContent = z.infer<typeof SheetContentSchema>
export type ContentOf<Kind extends SheetContent['kind']> = Extract<SheetContent, { kind: Kind }>

export const isSheetKind = (kind: string): kind is SheetContent['kind'] => (SHEET_KINDS as readonly string[]).includes(kind)
export const isAmountColumn = ({ kind }: Pick<SheetColumn, 'kind'>): boolean => kind === 'number'

/** The kinds whose content is one text that a person can change. */
export type TextOfSheet = Exclude<SheetContent['kind'], 'chart' | 'table' | 'picture'>
export const hasText = (kind: SheetContent['kind']): kind is TextOfSheet => kind === 'page' || kind === 'document' || kind === 'diagram' || kind === 'code'

/** The text of a sheet as its source has it, and null for one of numbers or a picture. */
export function textOfSheet(content: SheetContent): string | null {
  return content.kind === 'page' ? content.html : 'text' in content ? content.text : null
}

/** What makes a line of a table that one and no other: what stands in the columns that hold no number. The second line with the same words is `#2`. */
export function keysOf({ columns, rows }: Pick<SheetData, 'columns' | 'rows'>): string[] {
  const named = columns.flatMap((column, at) => (isAmountColumn(column) ? [] : [at]))
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const key = JSON.stringify(named.map((at) => row[at] ?? null))
    const times = (seen.get(key) ?? 0) + 1
    seen.set(key, times)
    return times === 1 ? key : `${key}#${times}`
  })
}

/** The lines with what people have changed by hand, and which cells those are: `<line>:<column>`. */
export function linesOf(data: SheetData): { rows: Cell[][]; byHand: ReadonlyMap<string, HandCell> } {
  const changed = data.byHand ?? []
  if (changed.length === 0) return { rows: data.rows, byHand: new Map() }
  const lineOf = new Map(keysOf(data).map((key, at) => [key, at]))
  const rows = data.rows.map((row) => row)
  const byHand = new Map<string, HandCell>()
  for (const cell of changed) {
    const [line, column] = [lineOf.get(cell.row), data.columns.findIndex(({ title }) => title === cell.column)]
    if (line === undefined || column < 0) continue
    if (rows[line] === data.rows[line]) rows[line] = [...data.rows[line]!]
    rows[line]![column] = cell.is
    byHand.set(`${line}:${column}`, cell)
  }
  return { rows, byHand }
}
