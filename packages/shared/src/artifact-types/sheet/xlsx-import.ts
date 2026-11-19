/**
 * An Excel workbook as sheet artifact content (ART-44, #277: Save as artifact on an `.xlsx`):
 * every sheet's values and formulas, the number formats a sheet knows (number, currency,
 * percent, date, text), column widths and frozen panes. Best effort: what a sheet artifact has
 * no place for (charts, images, merged cells, fonts and fills, conditional formats, comments) is
 * dropped and named in `dropped`, so the person is told.
 *
 * Reads the workbook's XML parts directly (OOXML is regular enough for that), so it runs in the
 * app and on the server alike. Pure.
 */

import { strFromU8, unzipSync } from 'fflate'
import { cellKey, parseCellKey, SHEET_MAX_COLS, SHEET_MAX_ROWS } from './refs.ts'
import type { SheetCell, SheetContent, SheetFormat, SheetTab } from './sheet.ts'

export interface XlsxImport {
  content: SheetContent
  /** What the workbook had that the sheet does not keep, in plain words (English, for the note) */
  dropped: string[]
}

export class XlsxImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XlsxImportError'
  }
}

const MAX_SHEETS = 50
/** Column width in Excel characters to pixels, as `sheetToXlsxSpec` divides by 7 */
const PX_PER_CHAR = 7

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return m ? unescapeXml(m[1]!) : undefined
}

/** The text of an `<si>` or `<is>`: every `<t>`, runs included, phonetic runs left out. */
function richText(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  let text = ''
  for (const m of withoutPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) text += unescapeXml(m[1] ?? '')
  return text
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
  if (/[$€£¥₹]/.test(formatCode)) return 'currency'
  if (/[dy]|m{3,}|h:|:s/i.test(code) && !/0/.test(code)) return 'date'
  if (/[0#]/.test(code)) return 'number'
  return 'general'
}

interface WorkbookSheet {
  name: string
  path: string
}

function workbookSheets(files: Record<string, Uint8Array>): WorkbookSheet[] {
  const workbook = files['xl/workbook.xml']
  if (!workbook) throw new XlsxImportError('The file is not an Excel workbook (no xl/workbook.xml).')
  const rels = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : ''
  const targets = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
  }
  const sheets: WorkbookSheet[] = []
  for (const m of strFromU8(workbook).matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name')
    const rid = attr(m[0], 'r:id')
    const path = rid ? targets.get(rid) : undefined
    if (name && path && files[path]) sheets.push({ name, path })
  }
  return sheets
}

function styleFormats(files: Record<string, Uint8Array>): SheetFormat[] {
  const styles = files['xl/styles.xml'] ? strFromU8(files['xl/styles.xml']) : ''
  const codes = new Map<number, string>()
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'))
    const code = attr(m[0], 'formatCode')
    if (Number.isFinite(id) && code !== undefined) codes.set(id, code)
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? ''
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0)
    return sheetFormatOf(id, codes.get(id))
  })
}

/** Reads `bytes` (an .xlsx file) as sheet content. Throws `XlsxImportError` for a file that is not one. */
export function xlsxToSheetContent(bytes: Uint8Array): XlsxImport {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new XlsxImportError('The file is not an Excel workbook (it is not a zip package).')
  }
  const shared = files['xl/sharedStrings.xml']
    ? [...strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((m) => richText(m[1] ?? ''))
    : []
  const formats = styleFormats(files)
  const dropped = new Set<string>()
  const list = workbookSheets(files)
  if (list.length === 0) throw new XlsxImportError('The workbook has no sheets.')
  if (list.length > MAX_SHEETS) dropped.add(`sheets after the first ${MAX_SHEETS}`)
  if (Object.keys(files).some((k) => k.startsWith('xl/charts/'))) dropped.add('charts')
  if (Object.keys(files).some((k) => k.startsWith('xl/media/'))) dropped.add('images')
  if (Object.keys(files).some((k) => /^xl\/(comments|threadedComments)/.test(k))) dropped.add('comments')

  const usedNames = new Set<string>()
  const sheets: SheetTab[] = list.slice(0, MAX_SHEETS).map(({ name, path }) => {
    const xml = strFromU8(files[path]!)
    let sheetName = name.slice(0, 31)
    for (let n = 2; usedNames.has(sheetName.toLowerCase()); n += 1) sheetName = `${name.slice(0, 27)} (${n})`
    usedNames.add(sheetName.toLowerCase())
    if (/<mergeCell\b/.test(xml)) dropped.add('merged cells (each keeps its top-left value)')
    if (/<conditionalFormatting\b/.test(xml)) dropped.add('conditional formatting')
    if (/<dataValidation\b/.test(xml)) dropped.add('data validation')

    const cells: Record<string, SheetCell> = {}
    let sharedFormulas = false
    for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${m[1]}>`
      const body = m[2] ?? ''
      const ref = attr(tag, 'r')
      const at = ref ? parseCellKey(ref) : undefined
      if (!at) continue
      if (at.row >= SHEET_MAX_ROWS || at.col >= SHEET_MAX_COLS) {
        dropped.add('cells past the sheet size limit')
        continue
      }
      const type = attr(tag, 't') ?? 'n'
      const style = Number(attr(tag, 's') ?? 0)
      const fmt = formats[style] ?? 'general'
      const formulaTag = /<f\b([^>]*)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body)
      const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
      const cell: SheetCell = {}
      if (formulaTag && formulaTag[2]) cell.f = unescapeXml(formulaTag[2])
      else if (formulaTag && /\st="shared"/.test(formulaTag[1]!)) sharedFormulas = true
      if (cell.f === undefined) {
        if (type === 's' && value !== undefined) cell.v = shared[Number(value)] ?? ''
        else if (type === 'inlineStr') cell.v = richText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '')
        else if (type === 'str' && value !== undefined) cell.v = unescapeXml(value)
        else if (type === 'b' && value !== undefined) cell.v = value === '1'
        else if (type === 'e') cell.v = value ? unescapeXml(value) : ''
        else if (value !== undefined && value !== '' && Number.isFinite(Number(value))) cell.v = Number(value)
      }
      if (fmt !== 'general') cell.fmt = fmt
      if (cell.v === undefined && cell.f === undefined) continue
      cells[cellKey(at.row, at.col)] = cell
    }
    if (sharedFormulas) dropped.add('shared formulas copied across cells (their computed values are kept)')

    const tab: SheetTab = { name: sheetName, cells }
    const widths: Record<string, number> = {}
    for (const c of xml.matchAll(/<col\b[^>]*>/g)) {
      const min = Number(attr(c[0], 'min'))
      const max = Math.min(Number(attr(c[0], 'max')), min + 50)
      const width = Number(attr(c[0], 'width'))
      if (!attr(c[0], 'customWidth') || !Number.isFinite(width) || !Number.isFinite(min)) continue
      for (let col = min; col <= max && col <= SHEET_MAX_COLS; col += 1) {
        const px = Math.round(Math.min(2_000, Math.max(16, width * PX_PER_CHAR)))
        widths[cellKey(0, col - 1).replace(/\d+$/, '')] = px
      }
    }
    if (Object.keys(widths).length > 0) tab.colWidths = widths
    const pane = /<pane\b[^>]*>/.exec(xml)?.[0]
    if (pane && /state="frozen(?:Split)?"/.test(pane)) {
      const rows = Math.min(100, Math.max(0, Math.round(Number(attr(pane, 'ySplit') ?? 0))))
      const cols = Math.min(26, Math.max(0, Math.round(Number(attr(pane, 'xSplit') ?? 0))))
      if (rows > 0 || cols > 0) tab.frozen = { rows, cols }
    }
    return tab
  })

  return { content: { sheets }, dropped: [...dropped] }
}
