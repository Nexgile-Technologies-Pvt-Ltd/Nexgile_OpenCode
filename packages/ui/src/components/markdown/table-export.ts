/**
 * table-export.ts - Export utilities for datatable/spreadsheet blocks
 *
 * Converts column/row data to Markdown, CSV, and XLSX formats.
 * XLSX uses fflate for ZIP compression — no heavyweight spreadsheet library needed.
 */

import { zipSync } from 'fflate'
import { csvLines, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { currencyCode, currencyFormatCode, DEFAULT_CURRENCY } from '@nexgile/shared/utils/currency'

// ── Types ────────────────────────────────────────────────────────────────────

export interface ExportColumn {
  key: string
  label: string
  type?: string
  /** The money of a `currency` column, as its ISO code (`EUR`); US dollars without one. */
  currency?: string
}

/** A second sheet with words about the table: what each line is about, and the line itself. */
export interface SheetOfWords {
  /** Of both sheets. */
  names: { table: string; words: string }
  lines: ReadonlyArray<readonly [about: string, text: string]>
  /** The file opens on it: the numbers cannot be read without it. */
  isFirst?: boolean
}

// ── Markdown ─────────────────────────────────────────────────────────────────

export function tableToMarkdown(columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const headers = columns.map((c) => c.label)
  const separator = columns.map(() => '---')
  const dataRows = rows.map((row) =>
    columns.map((col) => {
      const v = row[col.key]
      if (v === null || v === undefined) return ''
      return String(v).replace(/\|/g, '\\|')
    })
  )

  const formatRow = (cells: string[]) => `| ${cells.join(' | ')} |`
  return [formatRow(headers), formatRow(separator), ...dataRows.map(formatRow)].join('\n')
}

// ── CSV (RFC 4180) ───────────────────────────────────────────────────────────

/** `separator`: for the spreadsheet of a person, `separatorOf(navigator.language)`. What is copied is for any program, and has commas. */
export function tableToCsv(columns: ExportColumn[], rows: Record<string, unknown>[], separator?: CsvSeparator): string {
  const cellOf = (value: unknown) => (value === null || value === undefined || typeof value === 'number' ? value : String(value))
  return csvLines([columns.map(({ label }) => label), ...rows.map((row) => columns.map(({ key }) => cellOf(row[key])))], separator, { keepsNumbers: true }).slice(0, -2)
}

// ── XLSX ─────────────────────────────────────────────────────────────────────

/** Signs that no XML may have, not even written as a number. Databases hold them (Access and Word write \u000b for a new line in a cell), and with one of them Excel calls the whole file damaged. */
const NO_XML = /[\u0000-\u0008\u000c\u000e-\u001f\ufffe\uffff]/g
/** A whole one, or half of one, which no file can hold. */
const TWO_PART_SIGN = /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g
/** As many signs as Excel takes in a cell; with one more it calls the file damaged too. */
const CELL_SIGNS = 32_767

function xmlEscape(s: string): string {
  return s
    .slice(0, CELL_SIGNS)
    .replace(/\u000b/g, '\n')
    .replace(NO_XML, '')
    .replace(TWO_PART_SIGN, (sign) => (sign.length === 2 ? sign : ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function colIndexToLetter(i: number): string {
  let result = ''
  let n = i
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result
    n = Math.floor(n / 26) - 1
  }
  return result
}

const contentTypes = (sheets: number) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${Array.from({ length: sheets }, (_, at) => `<Override PartName="/xl/worksheets/sheet${at + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

/** As Excel takes it: at most 31 signs, and none of those that stand in the address of a cell. */
const sheetName = (name: string): string => xmlEscape(name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31)) || 'Sheet'

const workbook = (names: readonly string[], opens: number) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView activeTab="${opens}"/></bookViews>
  <sheets>${names.map((name, at) => `<sheet name="${sheetName(name)}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`).join('')}</sheets>
</workbook>`

const workbookRels = (sheets: number) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${Array.from({ length: sheets }, (_, at) => `<Relationship Id="rId${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${at + 1}.xml"/>`).join('')}
  <Relationship Id="rId${sheets + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

// ── XLSX Styles ──────────────────────────────────────────────────────────────
//
// cellXfs index map (the `s` attribute on <c> elements):
//   0 = default
//   1 = currency    ($#,##0)
//   2 = percent +   (green 0.0%)
//   3 = percent -   (red   0.0%)
//   4 = percent 0   (0.0%)
//   5 = number      (#,##0)
//   6 = bold header
//   7 = boolean yes (green)
//   8 = boolean no  (muted gray)
//   9 = badge success (green)
//  10 = badge error   (red)
//  11 = badge default (gray)
//  12 = number with what stands behind its point (#,##0.00####)
//  13 = text over several lines
//  14 and on = the table's other currencies, in the order of `otherCurrencies`

/** How many styles every table has. */
const FIXED_STYLES = 14

const stylesXml = (currencies: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="${4 + currencies.length}">
    <numFmt numFmtId="164" formatCode="$#,##0"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
    <numFmt numFmtId="166" formatCode="#,##0"/>
    <numFmt numFmtId="167" formatCode="#,##0.00####"/>${currencies.map((currency, i) => `
    <numFmt numFmtId="${168 + i}" formatCode="${xmlEscape(currencyFormatCode(currency, { whole: true }))}"/>`).join('')}
  </numFmts>
  <fonts count="5">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><sz val="11"/><name val="Calibri"/><color rgb="FF16A34A"/></font>
    <font><sz val="11"/><name val="Calibri"/><color rgb="FFDC2626"/></font>
    <font><sz val="11"/><name val="Calibri"/><b/></font>
    <font><sz val="11"/><name val="Calibri"/><color rgb="FF737373"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="${FIXED_STYLES + currencies.length}">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="165" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>${currencies.map((_, i) => `
    <xf numFmtId="${168 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}
  </cellXfs>
</styleSheet>`

/** The currencies of a table's columns that have no fixed style. */
const otherCurrencies = (columns: ExportColumn[]): string[] =>
  [...new Set(columns.filter(col => col.type === 'currency').map(col => currencyCode(col.currency)))].filter(code => code !== DEFAULT_CURRENCY)

/** Style index constants matching cellXfs order in `stylesXml` */
const S = {
  DEFAULT: 0,
  CURRENCY: 1,
  PERCENT_POS: 2,
  PERCENT_NEG: 3,
  PERCENT_ZERO: 4,
  NUMBER: 5,
  BOLD: 6,
  BOOL_YES: 7,
  BOOL_NO: 8,
  BADGE_SUCCESS: 9,
  BADGE_ERROR: 10,
  BADGE_DEFAULT: 11,
  DECIMAL: 12,
  WRAPPED: 13,
} as const

/** Whether a number of the column has something behind its point. All of them are written the same then: as whole ones a rate of 0.93 would read 1. */
const hasParts = ({ key, type }: ExportColumn, rows: ReadonlyArray<Record<string, unknown>>): boolean => (type === 'number' || type === 'formula') && rows.some((row) => typeof row[key] === 'number' && !Number.isInteger(row[key]))

function getCellStyle(col: ExportColumn, val: unknown, currencies: string[], isOfParts: boolean): number {
  switch (col.type) {
    case 'currency': {
      const other = currencies.indexOf(currencyCode(col.currency))
      return other < 0 ? S.CURRENCY : FIXED_STYLES + other
    }
    case 'percent': {
      const n = typeof val === 'number' ? val : Number(val)
      if (isNaN(n) || n === 0) return S.PERCENT_ZERO
      return n > 0 ? S.PERCENT_POS : S.PERCENT_NEG
    }
    case 'number':
    case 'formula':
      return isOfParts ? S.DECIMAL : S.NUMBER
    case 'boolean':
      return val ? S.BOOL_YES : S.BOOL_NO
    case 'badge': {
      const s = String(val).toLowerCase()
      if (s === 'active' || s === 'passing' || s === 'success' || s === 'done') return S.BADGE_SUCCESS
      if (s === 'revoked' || s === 'failed' || s === 'error') return S.BADGE_ERROR
      return S.BADGE_DEFAULT
    }
    default:
      return S.DEFAULT
  }
}

/** A column is as wide as what stands in it, up to a line of text: in a narrower one Excel shows ##### in the place of a number. */
const widthOf = ({ key, label, type }: ExportColumn, rows: ReadonlyArray<Record<string, unknown>>): number => {
  // with what its format puts around it: the signs between the thousands, the digits behind the point, the currency
  const long = (value: unknown) => (typeof value === 'number' ? Math.ceil(String(Math.trunc(value)).length * 4 / 3) + (type === undefined || type === 'text' ? 0 : 7) : String(value ?? '').length)
  return Math.min(60, rows.reduce((most, row) => Math.max(most, long(row[key])), Math.max(8, label.length)) + 2)
}

function buildSheetXml(columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const currencies = otherCurrencies(columns)
  const ofParts = columns.map((col) => hasParts(col, rows))
  let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  xml += '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  if (columns.length > 0) xml += `<cols>${columns.map((col, at) => `<col min="${at + 1}" max="${at + 1}" width="${widthOf(col, rows)}" customWidth="1"/>`).join('')}</cols>`
  xml += '<sheetData>'

  // Header row (bold)
  xml += '<row r="1">'
  columns.forEach((col, ci) => {
    const ref = `${colIndexToLetter(ci)}1`
    xml += `<c r="${ref}" s="${S.BOLD}" t="inlineStr"><is><t>${xmlEscape(col.label)}</t></is></c>`
  })
  xml += '</row>'

  // Data rows
  rows.forEach((row, ri) => {
    const rowNum = ri + 2
    xml += `<row r="${rowNum}">`
    columns.forEach((col, ci) => {
      const ref = `${colIndexToLetter(ci)}${rowNum}`
      const val = row[col.key]
      if (val === null || val === undefined) return
      const style = getCellStyle(col, val, currencies, ofParts[ci]!)
      const sAttr = style ? ` s="${style}"` : ''

      if (typeof val === 'number' && isFinite(val)) {
        xml += `<c r="${ref}"${sAttr} t="n"><v>${val}</v></c>`
      } else if (col.type === 'boolean') {
        // Write as string "Yes"/"No" with color
        const label = val ? 'Yes' : 'No'
        xml += `<c r="${ref}"${sAttr} t="inlineStr"><is><t>${label}</t></is></c>`
      } else {
        // without `preserve` the spaces at the ends of a text are lost
        xml += `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(val))}</t></is></c>`
      }
    })
    xml += '</row>'
  })

  xml += '</sheetData></worksheet>'
  return xml
}

/** What each line is about stands beside it once, in bold. */
function wordsSheetXml(lines: SheetOfWords['lines'], isFirst: boolean): string {
  const cell = (ref: string, style: number, text: string) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView${isFirst ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews><cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="2" width="64" customWidth="1"/></cols><sheetData>${
    lines.map(([about, text], at) => `<row r="${at + 1}">${about === lines[at - 1]?.[0] ? '' : cell(`A${at + 1}`, S.BOLD, about)}${cell(`B${at + 1}`, S.WRAPPED, text)}</row>`).join('')}</sheetData></worksheet>`
}

/** The bytes of a workbook with the table on its first sheet, and with the words about it on a second one. */
export function tableXlsxBytes(columns: ExportColumn[], rows: Record<string, unknown>[], words?: SheetOfWords): Uint8Array {
  const enc = new TextEncoder()
  const sheetXml = buildSheetXml(columns, rows)
  const names = words ? [words.names.table, words.names.words] : ['Sheet1']

  return zipSync({
    '[Content_Types].xml': enc.encode(contentTypes(names.length)),
    '_rels/.rels': enc.encode(RELS),
    'xl/workbook.xml': enc.encode(workbook(names, words?.isFirst ? 1 : 0)),
    'xl/_rels/workbook.xml.rels': enc.encode(workbookRels(names.length)),
    'xl/worksheets/sheet1.xml': enc.encode(sheetXml),
    ...(words && { 'xl/worksheets/sheet2.xml': enc.encode(wordsSheetXml(words.lines, words.isFirst ?? false)) }),
    'xl/styles.xml': enc.encode(stylesXml(otherCurrencies(columns))),
  })
}

export function tableToXlsx(columns: ExportColumn[], rows: Record<string, unknown>[], filename: string): void {
  const zipData = tableXlsxBytes(columns, rows)
  const blob = new Blob([zipData.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
