/**
 * Reads and writes the part of an Excel workbook that the made-up Microsoft 365 needs (BAS-3, #1982): sheets, values, formulas, the
 * formats of numbers and tables. Colours, widths, charts and pictures are lost when it writes: it is for made-up files, never for a real one.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

export type Value = string | number | boolean | null
export interface Cell { value: Value; formula: string | null; format: string | null }
export interface Sheet { name: string; hidden: boolean; cells: Map<string, Cell> }
/** Rows and columns count from 0; `bottom` and `right` are inside. */
export interface Place { top: number; left: number; bottom: number; right: number }
export interface Table { id: number; name: string; sheet: Sheet; place: Place; header: boolean; totals: boolean }
export interface Workbook { sheets: Sheet[]; tables: Table[] }

const escaped = (text: string) => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
const plain = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, ten?: string, hex?: string, name?: string) => (ten ? String.fromCodePoint(Number(ten)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }) as Record<string, string>)[name!] ?? all))
const attribute = (tag: string, name: string): string | null => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return found ? plain(found[1]!) : null
}

/** The numbers that a file writes for the formats that Excel brings along; the rest stands in the file. */
const FORMATS: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'm/d/yyyy', 20: 'h:mm', 22: 'm/d/yyyy h:mm', 49: '@' }

export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}
const columnOf = (name: string) => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
export const addressOf = (place: Place): string => {
  const [first, last] = [`${columnName(place.left)}${place.top + 1}`, `${columnName(place.right)}${place.bottom + 1}`]
  return first === last ? first : `${first}:${last}`
}
/** `A1:C3`, `$A$1` or `C3`; null for anything else. */
export function placeOf(address: string): Place | null {
  const found = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(address.trim())
  if (!found) return null
  const [a, b] = [{ column: columnOf(found[1]!), row: Number(found[2]) - 1 }, { column: columnOf(found[3] ?? found[1]!), row: Number(found[4] ?? found[2]) - 1 }]
  const place = { top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column) }
  return place.top < 0 || place.bottom >= 1_048_576 || place.right >= 16_384 ? null : place
}
export const cellKey = (row: number, column: number) => `${row},${column}`

/** Null when it is not a workbook. */
export function readWorkbook(bytes: Uint8Array): Workbook | null {
  let parts: Record<string, Uint8Array>
  try {
    parts = unzipSync(bytes)
  } catch {
    return null
  }
  const text = (name: string) => (parts[name] ? strFromU8(parts[name]!) : null)
  const relations = (of: string): Map<string, string> => {
    const [folder, file] = [of.slice(0, of.lastIndexOf('/')), of.slice(of.lastIndexOf('/') + 1)]
    return new Map([...(text(`${folder}/_rels/${file}.rels`) ?? '').matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => {
      const target = attribute(tag, 'Target') ?? ''
      return [attribute(tag, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${folder}/`).pathname.slice(1)]
    }))
  }
  const book = text('xl/workbook.xml')
  if (book === null) return null
  const words = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<si>(.*?)<\/si>/gs)].map(([, inner]) => [...inner!.replace(/<rPh.*?<\/rPh>/gs, '').matchAll(/<t(?:\s[^>]*)?>(.*?)<\/t>/gs)].map(([, t]) => plain(t!)).join(''))
  const styles = text('xl/styles.xml') ?? ''
  const own = new Map([...styles.matchAll(/<numFmt\s[^>]*>/g)].map(([tag]) => [Number(attribute(tag, 'numFmtId')), attribute(tag, 'formatCode') ?? 'General']))
  const formats = [...(/<cellXfs.*?<\/cellXfs>/s.exec(styles)?.[0] ?? '').matchAll(/<xf\s[^>]*>/g)].map(([tag]) => {
    const id = Number(attribute(tag, 'numFmtId') ?? 0)
    return own.get(id) ?? FORMATS[id] ?? null
  })
  const out: Workbook = { sheets: [], tables: [] }
  const files = relations('xl/workbook.xml')
  for (const [tag] of book.matchAll(/<sheet\s[^>]*>/g)) {
    const file = files.get(attribute(tag, 'r:id') ?? '')
    const content = file === undefined ? null : text(file)
    if (file === undefined || content === null) continue
    const sheet: Sheet = { name: attribute(tag, 'name') ?? '', hidden: (attribute(tag, 'state') ?? 'visible') !== 'visible', cells: new Map() }
    out.sheets.push(sheet)
    for (const [, tags, inner] of content.matchAll(/<c(\s[^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const place = placeOf(attribute(tags!, 'r') ?? '')
      if (!place) continue
      const format = formats[Number(attribute(tags!, 's') ?? 0)] ?? null
      const type = attribute(tags!, 't')
      const v = /<v(?:\s[^>]*)?>(.*?)<\/v>/s.exec(inner ?? '')?.[1]
      const formula = /<f(?:\s[^>]*)?>(.*?)<\/f>/s.exec(inner ?? '')?.[1]
      const value: Value = type === 'inlineStr' ? [...(inner ?? '').matchAll(/<t(?:\s[^>]*)?>(.*?)<\/t>/gs)].map(([, t]) => plain(t!)).join('') : v === undefined ? null : type === 's' ? (words[Number(v)] ?? null) : type === 'b' ? v === '1' : type === 'str' || type === 'e' || type === 'd' ? plain(v) : Number(v)
      if (value !== null || formula !== undefined || format !== null) sheet.cells.set(cellKey(place.top, place.left), { value, formula: formula === undefined ? null : `=${plain(formula)}`, format })
    }
    for (const target of relations(file).values()) {
      const table = /\/tables\//.test(target) ? /<table\s[^>]*>/.exec(text(target) ?? '')?.[0] : undefined
      const place = table && placeOf(attribute(table, 'ref') ?? '')
      if (table && place) out.tables.push({ id: Number(attribute(table, 'id')), name: attribute(table, 'displayName') ?? '', sheet, place, header: attribute(table, 'headerRowCount') !== '0', totals: (attribute(table, 'totalsRowCount') ?? '0') !== '0' })
    }
  }
  return out.sheets.length === 0 ? null : out
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const relationsXml = (all: readonly [type: string, target: string][]) => `<Relationships xmlns="${PACKAGE}/relationships">${all.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${type}" Target="${target}"/>`).join('')}</Relationships>`

export function writeWorkbook(book: Workbook): Uint8Array {
  const parts: Record<string, string> = {}
  const formats = [...new Set(book.sheets.flatMap(sheet => [...sheet.cells.values()].flatMap(cell => cell.format ?? [])))]
  const types: [string, string][] = [['/xl/workbook.xml', 'sheet.main'], ['/xl/styles.xml', 'styles']]
  for (const [i, sheet] of book.sheets.entries()) {
    const rows = new Map<number, [number, Cell][]>()
    for (const [key, cell] of sheet.cells) {
      const [row, column] = key.split(',').map(Number) as [number, number]
      rows.set(row, [...(rows.get(row) ?? []), [column, cell]])
    }
    const data = [...rows].sort((a, b) => a[0] - b[0]).map(([row, cells]) => `<row r="${row + 1}">${cells.sort((a, b) => a[0] - b[0]).map(([column, { value, formula, format }]) => {
      const at = `${columnName(column)}${row + 1}"${format === null ? '' : ` s="${formats.indexOf(format) + 1}"`}`
      const f = formula === null ? '' : `<f>${escaped(formula.replace(/^=/, ''))}</f>`
      if (value === null) return `<c r="${at}>${f}</c>`
      if (typeof value === 'number') return `<c r="${at}>${f}<v>${value}</v></c>`
      if (typeof value === 'boolean') return `<c r="${at} t="b">${f}<v>${value ? 1 : 0}</v></c>`
      return f ? `<c r="${at} t="str">${f}<v>${escaped(value)}</v></c>` : `<c r="${at} t="inlineStr"><is><t xml:space="preserve">${escaped(value)}</t></is></c>`
    }).join('')}</row>`).join('')
    const tables = book.tables.filter(t => t.sheet === sheet)
    parts[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheetData>${data}</sheetData>${tables.length === 0 ? '' : `<tableParts count="${tables.length}">${tables.map((_t, n) => `<tablePart r:id="rId${n + 1}"/>`).join('')}</tableParts>`}</worksheet>`
    types.push([`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet'])
    if (tables.length > 0) parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relationsXml(tables.map(t => ['table', `../tables/table${t.id}.xml`]))
    for (const table of tables) {
      const { place } = table
      const filter = table.header ? `<autoFilter ref="${addressOf({ ...place, bottom: place.bottom - (table.totals ? 1 : 0) })}"/>` : ''
      parts[`xl/tables/table${table.id}.xml`] = `<table xmlns="${MAIN}" id="${table.id}" name="${escaped(table.name)}" displayName="${escaped(table.name)}" ref="${addressOf(place)}"${table.header ? '' : ' headerRowCount="0"'}${table.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>${filter}<tableColumns count="${place.right - place.left + 1}">${columnsOf(table).map((name, n) => `<tableColumn id="${n + 1}" name="${escaped(name)}"/>`).join('')}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`
      types.push([`/xl/tables/table${table.id}.xml`, 'table'])
    }
  }
  parts['xl/workbook.xml'] = `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${book.sheets.map((s, i) => `<sheet name="${escaped(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`
  parts['xl/_rels/workbook.xml.rels'] = relationsXml([...book.sheets.map((_s, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']])
  parts['xl/styles.xml'] = `<styleSheet xmlns="${MAIN}">${formats.length === 0 ? '' : `<numFmts count="${formats.length}">${formats.map((format, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escaped(format)}"/>`).join('')}</numFmts>`}<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length + 1}">${[0, ...formats.map((_format, i) => 164 + i)].map(id => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0"${id === 0 ? '' : ' applyNumberFormat="1"'}/>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  parts['_rels/.rels'] = relationsXml([['officeDocument', 'xl/workbook.xml']])
  parts['[Content_Types].xml'] = `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`).join('')}</Types>`
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`)])))
}

/** The names of the columns: the first row, or `Column1` and so on. */
export function columnsOf(table: Table): string[] {
  return Array.from({ length: table.place.right - table.place.left + 1 }, (_x, i) => (table.header ? String(table.sheet.cells.get(cellKey(table.place.top, table.place.left + i))?.value ?? `Column${i + 1}`) : `Column${i + 1}`))
}
/** The first and the last row below the head and above the sums. An empty table has one empty row in Excel. */
export const bodyOf = (table: Table): Place => ({ ...table.place, top: table.place.top + (table.header ? 1 : 0), bottom: table.place.bottom - (table.totals ? 1 : 0) })
