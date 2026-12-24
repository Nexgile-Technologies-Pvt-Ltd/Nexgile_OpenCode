/**
 * Reading the XML parts of an Excel workbook, shared by the sheet artifact's import (`xlsx-import.ts`) and platform-api's
 * converter of knowledge files (DRD-3): texts, shared strings, cells as they are stored, and number formats. OOXML is
 * regular enough to read with expressions, which a workbook of 100,000 cells needs: a tree of it would not fit. Pure.
 */
import { currencyOfFormatCode } from '../../utils/currency.ts'
import type { SheetFormat } from './sheet.ts'

export function unescapeXml(text: string): string {
  if (!text.includes('&')) return text
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(Number(dec)))
    .replace(/&amp;/g, '&')
}

const codePoint = (code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : '�')

const attributes = new Map<string, RegExp>()

/** An attribute of a tag (`<c r="A1">`), by its name with the prefix. */
export function xmlAttribute(tag: string, name: string): string | undefined {
  let pattern = attributes.get(name)
  if (!pattern) attributes.set(name, (pattern = new RegExp(`\\s${name}="([^"]*)"`)))
  const m = pattern.exec(tag)
  return m ? unescapeXml(m[1]!) : undefined
}

/** The text of an `<si>` or `<is>`: every `<t>`, runs included, phonetic runs left out. */
export function richText(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  let text = ''
  for (const m of withoutPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) text += unescapeXml(m[1] ?? '')
  return text
}

/** The strings that cells of the type `s` name by their place in the list. */
export const sharedStrings = (xml: string): string[] => [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((m) => richText(m[1] ?? ''))

/** A cell as the workbook stores it; `value` is the text of `<v>`, or the text itself of a cell that holds its own. */
export interface StoredCell {
  /** Its address, such as `C7`; missing where the file leaves it out: the cell then follows the one before. */
  ref: string | undefined
  /** `n` (a number, the default), `s` (a shared string's place), `str`, `inlineStr`, `b`, `e` (an error) or `d` (a date). */
  type: string
  style: number
  value: string | undefined
  /**
   * `text` is missing in the cells a shared formula was copied to: `group` is the shared formula's number, and the first
   * cell with that number has the text. `range` is what one array formula fills.
   */
  formula: { text: string | undefined; shared: boolean; group: string | undefined; range: string | undefined } | undefined
}

function formulaOf(tag: string, text: string | undefined): NonNullable<StoredCell['formula']> {
  const type = xmlAttribute(tag, 't')
  return {
    text: text ? unescapeXml(text) : undefined,
    shared: type === 'shared',
    group: type === 'shared' ? xmlAttribute(tag, 'si') : undefined,
    range: type === 'array' ? xmlAttribute(tag, 'ref') : undefined,
  }
}

/** The cells in a piece of a sheet's XML. */
export function* storedCells(xml: string): Generator<StoredCell> {
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const tag = `<c${m[1]}>`
    const body = m[2] ?? ''
    const type = xmlAttribute(tag, 't') ?? 'n'
    const formula = /<f\b([^>]*)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body)
    const value = type === 'inlineStr' ? richText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '') : /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1]
    yield {
      ref: xmlAttribute(tag, 'r'),
      type,
      style: Number(xmlAttribute(tag, 's') ?? 0),
      value: value === undefined || type === 'inlineStr' ? value : unescapeXml(value),
      formula: formula ? formulaOf(`<f${formula[1]}>`, formula[2]) : undefined,
    }
  }
}

/** The number format of a cell's style: Excel's number of it, and its code when the workbook says one. */
export interface CellFormat {
  id: number
  code: string | undefined
}

/** The number formats of `styles.xml`, by the place a cell names (`s`). */
export function cellFormats(stylesXml: string): CellFormat[] {
  const codes = new Map<number, string>()
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(xmlAttribute(m[0], 'numFmtId'))
    const code = xmlAttribute(m[0], 'formatCode')
    if (Number.isFinite(id) && code !== undefined) codes.set(id, code)
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? ''
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(xmlAttribute(m[0], 'numFmtId') ?? 0)
    return { id, code: codes.get(id) }
  })
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

/** A number format as one of the sheet's formats. */
export function sheetFormatOf(numFmtId: number, formatCode: string | undefined): SheetFormat {
  if (numFmtId === 49 || formatCode === '@') return 'text'
  if (numFmtId === 9 || numFmtId === 10) return 'percent'
  if (BUILTIN_DATE_FORMATS.has(numFmtId)) return 'date'
  if (numFmtId >= 5 && numFmtId <= 8) return 'currency'
  if (numFmtId >= 1 && numFmtId <= 4) return 'number'
  if (numFmtId >= 37 && numFmtId <= 44) return 'number'
  if (!formatCode) return 'general'
  // Literal text and bracketed parts ([Red], [$-409]) say nothing about the kind of number.
  const code = formatCode.replace(/"[^"]*"|\\./g, '').replace(/\[[^\]]*\]/g, '')
  if (/%/.test(code)) return 'percent'
  if (currencyOfFormatCode(formatCode)) return 'currency'
  if (/[dy]|m{3,}|h:|:s/i.test(code) && !/0/.test(code)) return 'date'
  if (/[0#]/.test(code)) return 'number'
  return 'general'
}
