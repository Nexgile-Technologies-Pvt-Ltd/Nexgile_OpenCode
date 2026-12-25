/** Text for what is new in a file: two spaces for each level, fields in the order of the schema, and short groups on one line. */
import { namesInOrder, schemaInside, type Schema } from './order.ts'
import { fitsInLines, inLines, onOneLine } from './scalar.ts'

const WIDTH = 100
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isSimple = (value: unknown) => typeof value !== 'object' || value === null

/** A value on one line, as it stands inside `{ }` and `[ ]`. */
export function inFlow(value: unknown, schema: Schema | undefined): string {
  if (Array.isArray(value)) return `[${value.map((item, index) => inFlow(item, schemaInside(schema, value, index))).join(', ')}]`
  if (!isGroup(value)) return onOneLine(value, true)
  const names = namesInOrder(schema, value)
  return names.length === 0 ? '{}' : `{ ${names.map((name) => `${onOneLine(name, true)}: ${inFlow(value[name], schemaInside(schema, value, name))}`).join(', ')} }`
}

/** The text of an item that stood somewhere else in the file before, with its own lines of comments above and below it. */
export type Moved = (value: unknown, schema: Schema | undefined, column: number) => { text: string; head: string[]; tail: string[] } | null
export interface Style {
  moved: Moved
  /** Whether a text of several lines may stand below "|". Otherwise it stands in quotes on one line. */
  lines: boolean
}
const USUAL: Style = { moved: () => null, lines: true }

/** Whether a value stands behind its name on the same line: a single value, an empty group, or a short one of single values. */
function onNameLine(value: unknown, schema: Schema | undefined, column: number, style: Style): string | null {
  if (typeof value === 'string' && style.lines && fitsInLines(value)) return null
  if (isSimple(value)) return onOneLine(value, false)
  const inner = Array.isArray(value) ? value : Object.values(value as object).filter((item) => item !== undefined)
  if (inner.length > 0 && !inner.every((item) => isSimple(item) && !(style.lines && typeof item === 'string' && item.includes('\n')))) return null
  // Between brackets a reference needs quotes. On lines of their own they are easier to read, and a change is one line.
  if (!Array.isArray(value) && inner.some((item) => typeof item === 'string' && onOneLine(item, true) !== onOneLine(item, false))) return null
  const text = inFlow(value, schema)
  return inner.length === 0 || text.length + column <= WIDTH ? text : null
}

/** `name: value` at a column. The first line has no spaces before it. */
export function freshField(name: string, value: unknown, schema: Schema | undefined, column: number, comment = '', style = USUAL): string {
  const start = `${onOneLine(name, false)}:`
  const line = onNameLine(value, schema, column + start.length + 1, style)
  if (line !== null) return `${start} ${line}${comment}`
  if (typeof value === 'string') return `${start} ${inLines(value, column, 2, comment)}`
  return `${start}${comment}\n${' '.repeat(column + 2)}${freshBlock(value, schema, column + 2, style)}`
}

/** `- value` at a column. */
export function freshItem(value: unknown, schema: Schema | undefined, column: number, comment = '', style = USUAL): string {
  if (typeof value === 'string' && style.lines && fitsInLines(value)) return `- ${inLines(value, column, 2, comment)}`
  if (isSimple(value) || Object.keys(value as object).length === 0) return `- ${isSimple(value) ? onOneLine(value, false) : inFlow(value, schema)}${comment}`
  const line = onNameLine(value, schema, column + 2, style)
  // A step and a row have many fields, a source or a condition few: those stand on one line.
  if (line !== null && (Array.isArray(value) || Object.keys(value as object).length <= 3)) return `- ${line}${comment}`
  return `-${comment ? `${comment}\n${' '.repeat(column + 2)}` : ' '}${freshBlock(value, schema, column + 2, style)}`
}

/** A group or a list, with each field or item on a line of its own. The first line has no spaces before it. */
export function freshBlock(value: unknown, schema: Schema | undefined, column: number, style = USUAL): string {
  const lines = Array.isArray(value)
    ? value.flatMap((item, index) => {
        const inner = schemaInside(schema, value, index)
        const known = style.moved(item, inner, column)
        // Each line gets the spaces of this column when the lines are joined.
        const lines = (own: string[]) => own.map((line) => line.slice(Math.min(column, /^ */.exec(line)![0].length)))
        return known ? [...lines(known.head), known.text, ...lines(known.tail)] : [freshItem(item, inner, column, '', style)]
      })
    : namesInOrder(schema, value as Record<string, unknown>).map((name) => freshField(name, (value as Record<string, unknown>)[name], schemaInside(schema, value, name), column, '', style))
  return lines.join(`\n${' '.repeat(column)}`)
}
