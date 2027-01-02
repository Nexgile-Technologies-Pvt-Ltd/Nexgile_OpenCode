/** Files that have no template: a text as a document or as slides, and rows as a table. */
import { markOffice } from '../ai-mark/index.ts'
import type { ExprType } from '../expr/index.ts'
import type { Json } from '../schema/values.ts'
import { blankWord, ROWS, sheetForRows, sheetName, TEXT, type Column } from './blank.ts'
import { isMissing, textOfValue, type Writing } from './data.ts'
import { blocksOf, plainLines } from './markdown.ts'
import type { Template, TemplateKind, Written } from './index.ts'
import { blankPowerPoint, slidesFrom } from './slides.ts'
import { openOffice } from './tidy.ts'

export type Read = (kind: TemplateKind, bytes: Uint8Array) => Template

export function writeWordText(read: Read, markdown: string, writing: Writing, look?: Uint8Array): Written {
  const template = read('docx', look ?? blankWord(writing.language).bytes())
  return template.fill({ [TEXT]: markdown }, { kind: 'object', fields: { [TEXT]: { type: { kind: 'text' } } } }, { ...writing, isByRules: true })
}

export function writeSlides(markdown: string, { mark }: Pick<Writing, 'mark'>, look?: Uint8Array): Written {
  const file = look ? openOffice(look) : blankPowerPoint()
  const written = file && slidesFrom(markdown, file)
  if (written) markOffice(written, mark)
  return written ? { ok: true, bytes: written.bytes() } : { ok: false, message: 'The presentation that says what the slides look like cannot be read.' }
}

/** What stands in the rows, in the order of their columns. */
export interface RowsToWrite {
  name: string
  rows: Json
  /** Of each row. */
  fields: ReadonlyArray<{ field: string; heading: string; type: ExprType }>
}

export function writeSheet(read: Read, { name, rows, fields }: RowsToWrite, writing: Writing): Written {
  const widthOf = (field: string, heading: string, type: ExprType): number => {
    let most = heading.length
    // the first ones say enough, and a table can have a hundred thousand
    for (const row of Array.isArray(rows) ? rows.slice(0, 500) : []) {
      const value = isObject(row) ? row[field] : undefined
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') most = Math.max(most, ...textOfValue(value, type, writing).split('\n').map((line) => line.length))
    }
    return Math.min(60, Math.max(8, most + 3))
  }
  const columns = fields.map(({ field, heading, type }): Column => ({ field, heading, isAmount: type.kind === 'money', width: widthOf(field, heading, type) }))
  const type: ExprType = { kind: 'object', fields: { [ROWS]: { type: { kind: 'list', of: { kind: 'object', fields: Object.fromEntries(fields.map(({ field, type: one }) => [field, { type: one, optional: true as const }])) } } } } }
  return read('xlsx', sheetForRows(sheetName(name), columns).bytes()).fill({ [ROWS]: rows }, type, writing)
}

const isObject = (value: Json | undefined): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** In a table that somebody opens with a double click, a text that begins like this would be calculated. */
const LIKE_A_FORMULA = /^[=+\-@\t\r]/
const IS_NUMBER = /^-?\d+(?:\.\d+)?$/

/** With the mark at its beginning by which Excel knows that the letters are UTF-8. */
export function writeCsv({ rows, fields }: RowsToWrite, writing: Writing): Written {
  // Excel splits by the sign that does not stand in the numbers of its language
  const sign = writing.between ?? (writing.language === undefined || writing.language === 'en' ? ',' : ';')
  const cell = (text: string) => {
    const safe = LIKE_A_FORMULA.test(text) && !IS_NUMBER.test(text) ? `'${text}` : text
    return /["\r\n]/.test(safe) || safe.includes(sign) ? `"${safe.replaceAll('"', '""')}"` : safe
  }
  const lines = [fields.map(({ heading }) => cell(heading)), ...(Array.isArray(rows) ? rows : []).map((row) => fields.map(({ field, type }) => {
    const value = isObject(row) ? row[field] : undefined
    if (isMissing(value)) return ''
    if (typeof value === 'object') return cell(JSON.stringify(value))
    const written = textOfValue(value, type, writing)
    // an amount of another language, such as -1.234,50, is a number too
    return typeof value === 'number' || (type.kind !== 'text' && IS_NUMBER.test(String(value))) ? quoteOnly(written, sign) : cell(written)
  }))]
  return { ok: true, bytes: new TextEncoder().encode(`\uFEFF${lines.map((cells) => cells.join(sign)).join('\r\n')}\r\n`) }
}
const quoteOnly = (text: string, sign: string): string => (text.includes(sign) ? `"${text}"` : text)

export const writePlain = (markdown: string): Written => ({ ok: true, bytes: new TextEncoder().encode(`${plainLines(blocksOf(markdown), { isEven: true })}\n`) })
