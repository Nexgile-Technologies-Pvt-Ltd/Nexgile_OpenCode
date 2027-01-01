/**
 * OLD-7: an Excel workbook of tables, written by hand: a few XML files in a zip. No library, because all that is needed is text, numbers
 * and times in cells, and the same content has to give the same bytes (times in the zip stand still).
 *
 * - A text is never a formula: it is stored as text, and one that begins like a formula gets a leading `'`, so that it stays harmless
 *   when somebody saves the table as CSV (`spreadsheetText`).
 * - Signs that XML cannot hold are left out, and `_x0041_`, which Excel would read as a sign, stays what it says.
 * - A sheet ends at 1,048,576 rows; more go on in a second one. A cell ends at 32,767 signs: no text that is written here is as long
 *   (a rule has at most 4,000), and one that were would end with a sentence that says so.
 */
import { spreadsheetText } from '@nexgile/shared/audit/csv'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { STILL } from './words.ts'

/** `title`: large letters on one line that may run over the cells beside it; `text` the same in small ones; `free`: for the reader to fill in. */
export interface StyledCell {
  text: string
  as: 'title' | 'line' | 'free'
}
/** A whole day, as `2026-12-31`, in no time zone. */
export interface DayCell {
  day: string
}
export type Cell = string | number | Date | boolean | StyledCell | DayCell | null
export interface Column {
  title: string | null
  /** In signs. */
  width: number
  /** Nobody sees it, and it goes along when the rows are sorted. */
  isHidden?: boolean
  /** For the reader to fill in: marked by its colour, also where it is empty. */
  isFree?: boolean
  /** What an entry can be, to choose from. None has a comma: Excel takes it for the end of one. `title` and `text`: what it says of any other. */
  list?: { of: readonly string[]; title: string; text: string }
}
export interface Sheet {
  name: string
  /** Without a title the sheet has no head row and no filter: labels and texts. */
  columns: readonly Column[]
  rows: ReadonlyArray<readonly Cell[]>
}
export interface Workbook {
  title: string
  at: Date
  sheets: readonly Sheet[]
  /** What the end of a cell says whose text is too long. */
  goesOn: string
}

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const ROWS = 1_048_576
const SIGNS = 32_767

// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
const NO_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
const ENTITY: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
export const xml = (text: string): string => text.replace(NO_XML, '').replace(/[&<>"]/g, (c) => ENTITY[c]!)

function cellText(text: string, goesOn: string): string {
  const flat = spreadsheetText(text.replaceAll('\r\n', '\n').replaceAll('\r', '\n'))
  const whole = flat.length <= SIGNS ? flat : `${flat.slice(0, SIGNS - goesOn.length - 1)} ${goesOn}`
  // counted before: what follows is one sign for whoever reads it
  return xml(whole.replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_'))
}

/** "A", "Z", "AA". */
export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

const STYLE = { text: 1, head: 2, time: 3, label: 4, free: 5, title: 6, line: 7, day: 8 } as const
/** Days since the last one of 1899, as Excel counts them. */
const serial = (at: Date): number => Math.round((at.getTime() / 86_400_000 + 25_569) * 1e9) / 1e9

function cell(at: string, value: Cell, style: number, goesOn: string): string {
  if (value === null || value === '') return style === STYLE.free ? `<c r="${at}" s="${style}"/>` : ''
  if (typeof value === 'object' && 'day' in value) return `<c r="${at}" s="${STYLE.day}"><v>${serial(new Date(value.day))}</v></c>`
  if (typeof value === 'object' && 'as' in value) return cell(at, value.text, STYLE[value.as], goesOn)
  if (typeof value === 'number') return `<c r="${at}" s="${style}"><v>${value}</v></c>`
  if (typeof value === 'boolean') return `<c r="${at}" s="${style}" t="b"><v>${value ? 1 : 0}</v></c>`
  if (value instanceof Date) return `<c r="${at}" s="${STYLE.time}"><v>${serial(value)}</v></c>`
  return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${cellText(value, goesOn)}</t></is></c>`
}

/** In signs: a sheet of up to this width is made small enough for one page across (landscape), at half its size at most. */
const ACROSS = 300
const fitsAcross = (columns: readonly Column[]): boolean => columns.reduce((all, c) => all + (c.isHidden ? 0 : c.width), 0) <= ACROSS

/** What stands on each printed page of a table: its head row, and beside a part of a wider one the first column, which says what a row is. */
function printTitles({ name, columns }: Sheet, index: number): string {
  if (columns.every((c) => c.title === null)) return ''
  const sheet = `'${xml(name.replaceAll("'", "''"))}'!`
  return `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${fitsAcross(columns) ? '' : `${sheet}$A:$A,`}${sheet}$1:$1</definedName>`
}

function sheetXml({ columns, rows }: Pick<Sheet, 'columns' | 'rows'>, goesOn: string, isFirst: boolean): string {
  const hasHead = columns.some((c) => c.title !== null)
  const names = columns.map((_, i) => columnName(i))
  const row = (n: number, cells: readonly Cell[], style: (i: number) => number) => `<row r="${n}">${cells.map((c, i) => cell(`${names[i]}${n}`, c, style(i), goesOn)).join('')}</row>`
  const body = rows.map((cells, i) => row(i + (hasHead ? 2 : 1), cells, (c) => (columns[c]?.isFree ? STYLE.free : !hasHead && c === 0 ? STYLE.label : STYLE.text)))
  const lists = rows.length === 0 ? [] : columns.flatMap(({ list }, i) => (list ? [{ ...list, cells: `${names[i]}${hasHead ? 2 : 1}:${names[i]}${rows.length + (hasHead ? 1 : 0)}` }] : []))
  const last = `${names.at(-1)}${rows.length + (hasHead ? 1 : 0)}`
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    fitsAcross(columns) ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '',
    `<dimension ref="A1:${last}"/>`,
    `<sheetViews><sheetView${isFirst ? ' tabSelected="1"' : ''} workbookViewId="0">${hasHead ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>`,
    `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"${c.isHidden ? ' hidden="1"' : ''}/>`).join('')}</cols>`,
    '<sheetData>',
    ...(hasHead ? [row(1, columns.map((c) => c.title), () => STYLE.head)] : []),
    ...body,
    '</sheetData>',
    hasHead ? `<autoFilter ref="A1:${last}"/>` : '',
    lists.length === 0
      ? ''
      : `<dataValidations count="${lists.length}">${lists.map((l) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${xml(l.title)}" error="${xml(l.text)}" sqref="${l.cells}"><formula1>"${xml(l.of.join(',')).replaceAll('&quot;', '&quot;&quot;')}"</formula1></dataValidation>`).join('')}</dataValidations>`,
    '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>',
  ].join('')
}

/** Sheets that are too long go on in others: "Evidence", "Evidence 2". */
const inParts = (sheet: Sheet): Sheet[] => {
  const most = ROWS - 1
  if (sheet.rows.length <= most) return [sheet]
  return Array.from({ length: Math.ceil(sheet.rows.length / most) }, (_, i) => ({ ...sheet, name: i === 0 ? sheet.name : `${sheet.name} ${i + 1}`, rows: sheet.rows.slice(i * most, (i + 1) * most) }))
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

const STYLES = [
  `${HEAD}<styleSheet xmlns="${MAIN}">`,
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/></numFmts>',
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>',
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F2F0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF6D6"/><bgColor indexed="64"/></patternFill></fill></fills>',
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9CFA8"/></left><right style="thin"><color rgb="FFD9CFA8"/></right><top style="thin"><color rgb="FFD9CFA8"/></top><bottom style="thin"><color rgb="FFD9CFA8"/></bottom><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>',
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  // what is typed stays text, also "1/2" and "=…"
  '<xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf></cellXfs>',
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
].join('')

/** The workbook as a file. Pure: the same tables give the same bytes. */
export function writeExcel({ title, at, sheets, goesOn }: Workbook): Uint8Array<ArrayBuffer> {
  const all = sheets.flatMap(inParts)
  const files: Zippable = {}
  const add = (path: string, content: string) => (files[path] = [strToU8(content), { level: 6, mtime: STILL }])
  add(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${all.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  )
  add(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  )
  const time = at.toISOString().replace(/\.\d+Z$/, 'Z')
  add(
    'docProps/core.xml',
    `${HEAD}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${time}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${time}</dcterms:modified></cp:coreProperties>`,
  )
  const titles = all.map(printTitles).join('')
  add(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${all.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${titles && `<definedNames>${titles}</definedNames>`}</workbook>`,
  )
  add(
    'xl/_rels/workbook.xml.rels',
    `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${all.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${all.length + 1}" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
  )
  add('xl/styles.xml', STYLES)
  all.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, goesOn, i === 0)))
  return zipSync(files) as Uint8Array<ArrayBuffer>
}
