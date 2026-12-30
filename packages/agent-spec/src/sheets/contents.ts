/** What a sheet beside a chat holds (TLK-1, docs/agents/sheets.md). A version is always whole: whoever goes back to it has all of it. */
import type { z } from 'zod'
import { SHEET_KINDS } from '../schema/sheet-kinds.ts'
import type { CellSchema, ChartSchema, ColumnSchema, DataSchema, HandCellSchema, RefusedSchema, SheetContentSchema, SourceSchema } from './schema.ts'

export { SHEET_KINDS, type SheetKind } from '../schema/sheet-kinds.ts'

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
/** The second and the third thing with the same colour are darker, and lighter where the page is dark: so much of the colour is left, the rest is that of the words. */
export const SHADES = { 1: 0.55, 2: 0.3 } as const
export type Shade = keyof typeof SHADES
export const CHART_FORMS = ['columns', 'bars', 'line', 'area', 'pie', 'points'] as const
export type ChartForm = (typeof CHART_FORMS)[number]

export type Cell = z.infer<typeof CellSchema>
export type SheetColumn = z.infer<typeof ColumnSchema>
export type SheetSource = z.infer<typeof SourceSchema>
export type HandCell = z.infer<typeof HandCellSchema>
export type SheetData = z.infer<typeof DataSchema>
export type Chart = z.infer<typeof ChartSchema>
export type Refused = z.infer<typeof RefusedSchema>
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

/** A page of an agent as it is shown and saved: one that says nothing about its letters gets plain ones, and whatever the page says itself wins. What is kept stays as it was written. */
export const shownPage = (html: string): string => html.replace('<head>', '<head><style>:where(html){font-family:system-ui,sans-serif;line-height:1.5}</style>')
