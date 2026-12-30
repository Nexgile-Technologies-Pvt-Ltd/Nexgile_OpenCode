/**
 * Reads and writes the part of an Excel workbook that the made-up Microsoft 365 needs (BAS-3, #1982; ACT-1, #2135): sheets, values, formulas,
 * the formats of numbers, how cells look, widths, merged areas, protection, tables with their filters, names, comments and charts. Pictures and
 * all the rest are lost when it writes: it is for made-up files, never for a real one.
 *
 * The parts of a file: https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500 and
 * https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx (comments with answers).
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { chartIn, chartXml, type Chart } from './xlsx-chart.ts'

export type Value = string | number | boolean | null
/** How a cell looks, apart from the format of its number. Never changed in place. */
export interface Look { bold?: boolean; italic?: boolean; underline?: 'Single' | 'Double'; color?: string; size?: number; font?: string; fill?: string; horizontal?: string; vertical?: string; wrap?: boolean }
export interface Cell { value: Value; formula: string | null; format: string | null; look?: Look }
/** `hash`: with a password. Only a person who knows it can end the protection. `allows`: what is possible all the same, such as `sort`. */
export interface Protection { hash: string | null; allows: string[] }
export interface Sheet {
  name: string
  hidden: boolean
  cells: Map<string, Cell>
  /** Of columns and rows, in points. */
  widths?: Map<number, number>
  heights?: Map<number, number>
  merged?: Place[]
  protection?: Protection
  charts?: Chart[]
}
/** Rows and columns count from 0; `bottom` and `right` are inside. */
export interface Place { top: number; left: number; bottom: number; right: number }
/** Which rows a table shows: by the number of a column. Some values, or one or two conditions such as ">5". */
export interface Filter { values?: string[]; first?: string; second?: string; both?: boolean }
export interface Table { id: number; name: string; sheet: Sheet; place: Place; header: boolean; totals: boolean; style?: string; banded?: boolean; filters?: Map<number, Filter> }
export interface Name { name: string; /** Only in this sheet. */ sheet: Sheet | null; value: string; comment: string; hidden: boolean }
export interface Comment { id: string; sheet: Sheet; at: string; author: string; text: string; time: string; replies: { id: string; author: string; text: string; time: string }[] }
export interface Workbook { sheets: Sheet[]; tables: Table[]; names?: Name[]; comments?: Comment[] }
export type { Chart }

export const escaped = (text: string) => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
export const plain = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, ten?: string, hex?: string, name?: string) => (ten ? String.fromCodePoint(Number(ten)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }) as Record<string, string>)[name!] ?? all))
export const attribute = (tag: string, name: string): string | null => {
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
/** Whole columns or whole rows: "Unbounded Range" of https://learn.microsoft.com/en-us/graph/api/resources/excel#unbounded-range */
export const isWhole = ({ top, left, bottom, right }: Place) => (top === 0 && bottom === 1_048_575) || (left === 0 && right === 16_383)
/** As Excel writes it: `A:F`, `2:2` or `A1:C3`. */
export const addressShown = (place: Place): string => (place.top === 0 && place.bottom === 1_048_575 ? `${columnName(place.left)}:${columnName(place.right)}` : place.left === 0 && place.right === 16_383 ? `${place.top + 1}:${place.bottom + 1}` : addressOf(place))
/** `A1:C3`, `$A$1`, `C3`, `A:F` or `2:2`; null for anything else. */
export function placeOf(address: string): Place | null {
  // "C:C", "A:F" and "2:2": whole columns and whole rows
  const [, from, to] = /^\$?([A-Z]{1,3}):\$?([A-Z]{1,3})$/i.exec(address.trim()) ?? []
  const [, first, last] = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(address.trim()) ?? []
  if (from !== undefined) return placeOf(`${from}1:${to}1048576`)
  if (first !== undefined) return placeOf(`A${first}:XFD${last}`)
  const found = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(address.trim())
  if (!found) return null
  const [a, b] = [{ column: columnOf(found[1]!), row: Number(found[2]) - 1 }, { column: columnOf(found[3] ?? found[1]!), row: Number(found[4] ?? found[2]) - 1 }]
  const place = { top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column) }
  return place.top < 0 || place.bottom >= 1_048_576 || place.right >= 16_384 ? null : place
}
export const cellKey = (row: number, column: number) => `${row},${column}`

export const STYLE = 'TableStyleMedium2'
/** What a protected sheet can allow, by the names of a file. */
export const PROTECTED = ['autoFilter', 'deleteColumns', 'deleteRows', 'formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertHyperlinks', 'insertRows', 'pivotTables', 'sort']
const titled = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1)
const small = (word: string) => word.slice(0, 1).toLowerCase() + word.slice(1)
const SIGNS: Record<string, string> = { equal: '=', notEqual: '<>', greaterThan: '>', greaterThanOrEqual: '>=', lessThan: '<', lessThanOrEqual: '<=' }
function filterIn(xml: string): Filter {
  const [first, second] = [...xml.matchAll(/<customFilter\s[^>]*>/g)].map(([tag]) => `${SIGNS[attribute(tag, 'operator') ?? 'equal']}${attribute(tag, 'val')}`)
  if (first !== undefined) return { first, ...(second !== undefined && { second, both: /<customFilters\s[^>]*and="1"/.test(xml) }) }
  return { values: [...(/<filters\s[^>]*blank="1"/.test(xml) ? [''] : []), ...[...xml.matchAll(/<filter\s[^>]*>/g)].map(([tag]) => attribute(tag, 'val') ?? '')] }
}
function filterXml(at: number, { values, first, second, both }: Filter): string {
  const one = (criterion: string) => {
    const [, sign = '=', value = ''] = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(criterion)!
    return `<customFilter operator="${Object.keys(SIGNS).find(name => SIGNS[name] === sign)}" val="${escaped(value)}"/>`
  }
  const kept = (values ?? []).filter(value => value !== '')
  return `<filterColumn colId="${at}">${first === undefined ? `<filters${values?.includes('') ? ' blank="1"' : ''}>${kept.map(value => `<filter val="${escaped(value)}"/>`).join('')}</filters>` : `<customFilters${both ? ' and="1"' : ''}>${one(first)}${second === undefined ? '' : one(second)}</customFilters>`}</filterColumn>`
}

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
  const inside = (name: string, one: string) => [...(new RegExp(`<${name}[\\s>].*?</${name}>`, 's').exec(styles)?.[0] ?? '').matchAll(new RegExp(`<${one}(?:\\s[^>]*?)?(?:/>|>(.*?)</${one}>)`, 'gs'))].map(([, inner]) => inner ?? '')
  const color = (xml: string, tag: string) => new RegExp(`<${tag}\\s[^>]*rgb="(?:[0-9A-F]{2})?([0-9A-F]{6})"`, 'i').exec(xml)?.[1]?.toUpperCase()
  const fonts = inside('fonts', 'font').map((xml): Look => {
    const [size, font, line, tint] = [/<sz\s[^>]*val="([\d.]+)"/.exec(xml)?.[1], /<name\s[^>]*val="([^"]+)"/.exec(xml)?.[1], /<u(?:\s[^>]*val="(\w+)")?\s*\/>/.exec(xml), color(xml, 'color')]
    return {
      ...(/<b\s*\/>/.test(xml) && { bold: true }), ...(/<i\s*\/>/.test(xml) && { italic: true }), ...(line && { underline: line[1] === 'double' ? ('Double' as const) : ('Single' as const) }),
      ...(tint && { color: `#${tint}` }), ...(size && Number(size) !== 11 && { size: Number(size) }), ...(font && font !== 'Calibri' && { font: plain(font) }),
    }
  })
  const fills = inside('fills', 'fill').map((xml): Look => {
    const tint = /patternType="solid"/.test(xml) ? color(xml, 'fgColor') : undefined
    return tint ? { fill: `#${tint}` } : {}
  })
  const looks = [...(/<cellXfs.*?<\/cellXfs>/s.exec(styles)?.[0] ?? '').matchAll(/<xf\s[^>]*?(?:\/>|>(.*?)<\/xf>)/gs)].map(([tag, inner]): { format: string | null; look: Look | null } => {
    const id = Number(attribute(tag, 'numFmtId') ?? 0)
    const place = /<alignment\s[^>]*>/.exec(inner ?? '')?.[0]
    const [across, down] = [place && attribute(place, 'horizontal'), place && attribute(place, 'vertical')]
    const look: Look = { ...fonts[Number(attribute(tag, 'fontId') ?? 0)], ...fills[Number(attribute(tag, 'fillId') ?? 0)], ...(across && { horizontal: titled(across) }), ...(down && { vertical: titled(down) }), ...(place && attribute(place, 'wrapText') === '1' && { wrap: true }) }
    return { format: own.get(id) ?? FORMATS[id] ?? null, look: Object.keys(look).length === 0 ? null : look }
  })
  const people = new Map([...(text('xl/persons/person.xml') ?? '').matchAll(/<person\s[^>]*>/g)].map(([tag]) => [attribute(tag, 'id') ?? '', attribute(tag, 'displayName') ?? '']))
  const out: Workbook = { sheets: [], tables: [] }
  const files = relations('xl/workbook.xml')
  for (const [tag] of book.matchAll(/<sheet\s[^>]*>/g)) {
    const file = files.get(attribute(tag, 'r:id') ?? '')
    const content = file === undefined ? null : text(file)
    if (file === undefined || content === null) continue
    const sheet: Sheet = { name: attribute(tag, 'name') ?? '', hidden: (attribute(tag, 'state') ?? 'visible') !== 'visible', cells: new Map() }
    out.sheets.push(sheet)
    for (const [column] of content.matchAll(/<col\s[^>]*>/g)) {
      const width = Number(attribute(column, 'width'))
      for (let n = Number(attribute(column, 'min')); n <= Math.min(Number(attribute(column, 'max')), 16_384) && attribute(column, 'customWidth') === '1'; n++) (sheet.widths ??= new Map()).set(n - 1, Math.round((width * 7 + 5) * 75) / 100)
    }
    for (const [row] of content.matchAll(/<row\s[^>]*>/g)) if (attribute(row, 'customHeight') === '1') (sheet.heights ??= new Map()).set(Number(attribute(row, 'r')) - 1, Number(attribute(row, 'ht')))
    const merged = [...content.matchAll(/<mergeCell\s[^>]*>/g)].flatMap(([tag]) => placeOf(attribute(tag, 'ref') ?? '') ?? [])
    if (merged.length > 0) sheet.merged = merged
    const held = /<sheetProtection\s[^>]*>/.exec(content)?.[0]
    // in the file, "0" beside the name of something means that it is not forbidden
    if (held && attribute(held, 'sheet') === '1') sheet.protection = { hash: attribute(held, 'password') ?? attribute(held, 'hashValue'), allows: PROTECTED.filter(name => attribute(held, name) === '0') }
    for (const [, tags, inner] of content.matchAll(/<c(\s[^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const place = placeOf(attribute(tags!, 'r') ?? '')
      if (!place) continue
      const { format = null, look = null } = looks[Number(attribute(tags!, 's') ?? 0)] ?? {}
      const type = attribute(tags!, 't')
      const v = /<v(?:\s[^>]*)?>(.*?)<\/v>/s.exec(inner ?? '')?.[1]
      const formula = /<f(?:\s[^>]*)?>(.*?)<\/f>/s.exec(inner ?? '')?.[1]
      const value: Value = type === 'inlineStr' ? [...(inner ?? '').matchAll(/<t(?:\s[^>]*)?>(.*?)<\/t>/gs)].map(([, t]) => plain(t!)).join('') : v === undefined ? null : type === 's' ? (words[Number(v)] ?? null) : type === 'b' ? v === '1' : type === 'str' || type === 'e' || type === 'd' ? plain(v) : Number(v)
      if (value !== null || formula !== undefined || format !== null || look !== null) sheet.cells.set(cellKey(place.top, place.left), { value, formula: formula === undefined ? null : `=${plain(formula)}`, format, ...(look && { look }) })
    }
    for (const target of relations(file).values()) {
      const xml = text(target) ?? ''
      if (/\/tables\//.test(target)) {
        const table = /<table\s[^>]*>/.exec(xml)?.[0]
        const place = table && placeOf(attribute(table, 'ref') ?? '')
        if (!table || !place) continue
        const info = /<tableStyleInfo\s[^>]*>/.exec(xml)?.[0]
        const [style, banded] = [info && attribute(info, 'name'), info && attribute(info, 'showRowStripes')]
        const filters = new Map([...xml.matchAll(/<filterColumn\s[^>]*?(?:\/>|>(.*?)<\/filterColumn>)/gs)].map(([tag, inner]): [number, Filter] => [Number(attribute(tag, 'colId')), filterIn(inner ?? '')]))
        out.tables.push({
          id: Number(attribute(table, 'id')), name: attribute(table, 'displayName') ?? '', sheet, place, header: attribute(table, 'headerRowCount') !== '0', totals: (attribute(table, 'totalsRowCount') ?? '0') !== '0',
          ...(style && style !== STYLE && { style }), ...(banded === '0' && { banded: false }), ...(filters.size > 0 && { filters }),
        })
      } else if (/\/drawings\//.test(target)) {
        const charts = relations(target)
        for (const [, anchor] of xml.matchAll(/<xdr:absoluteAnchor>(.*?)<\/xdr:absoluteAnchor>/gs)) {
          const chart = text(charts.get(/<c:chart\s[^>]*r:id="([^"]+)"/.exec(anchor!)?.[1] ?? '') ?? '')
          if (chart !== null) (sheet.charts ??= []).push(chartIn(anchor!, chart))
        }
      } else if (/\/threadedComments\//.test(target)) {
        for (const [tag, inner] of xml.matchAll(/<threadedComment\s[^>]*>(.*?)<\/threadedComment>/gs)) {
          const said = { id: attribute(tag, 'id') ?? '', author: people.get(attribute(tag, 'personId') ?? '') ?? '', text: plain(/<text>(.*?)<\/text>/s.exec(inner!)?.[1] ?? ''), time: attribute(tag, 'dT') ?? '' }
          const parent = attribute(tag, 'parentId')
          if (parent === null) (out.comments ??= []).push({ ...said, sheet, at: attribute(tag, 'ref') ?? 'A1', replies: [] })
          else out.comments?.find(({ id }) => id === parent)?.replies.push(said)
        }
      }
    }
  }
  const names = [...book.matchAll(/<definedName\s([^>]*)>(.*?)<\/definedName>/gs)].flatMap(([tag, , value]): Name[] => {
    const name = attribute(tag, 'name') ?? ''
    const only = attribute(tag, 'localSheetId')
    return name.startsWith('_xlnm.') ? [] : [{ name, sheet: only === null ? null : (out.sheets[Number(only)] ?? null), value: `=${plain(value!)}`, comment: attribute(tag, 'comment') ?? '', hidden: attribute(tag, 'hidden') === '1' }]
  })
  if (names.length > 0) out.names = names
  return out.sheets.length === 0 ? null : out
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const relationsXml = (all: readonly [type: string, target: string][]) => `<Relationships xmlns="${PACKAGE}/relationships">${all.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type.includes('/') ? type : `${OFFICE}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`

/** Each different one once, with its number. */
class Once {
  readonly all: string[] = []
  constructor(...first: string[]) {
    this.all.push(...first)
  }
  of(xml: string): number {
    const at = this.all.indexOf(xml)
    return at >= 0 ? at : this.all.push(xml) - 1
  }
}
const MICROSOFT = 'http://schemas.microsoft.com/office/2017/10/relationships'
const CONTENT = 'application/vnd.openxmlformats-officedocument'

export function writeWorkbook(book: Workbook): Uint8Array {
  const parts: Record<string, string> = {}
  const types: [string, string][] = [['/xl/workbook.xml', `${CONTENT}.spreadsheetml.sheet.main+xml`], ['/xl/styles.xml', `${CONTENT}.spreadsheetml.styles+xml`]]
  const put = (path: string, type: string, xml: string) => {
    parts[path] = xml
    types.push([`/${path}`, type])
  }
  const formats = new Once()
  const fonts = new Once('<font><sz val="11"/><name val="Calibri"/></font>')
  const fills = new Once('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>')
  const styles = new Once('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>')
  const known = new Map<string, number>()
  const styleOf = ({ format, look = {} }: Cell): number => {
    const key = JSON.stringify([format, look])
    const before = known.get(key)
    if (before !== undefined) return before
    const { bold, italic, underline, color, size, font, fill, horizontal, vertical, wrap } = look
    const number = format === null ? 0 : 164 + formats.of(format)
    const letters = fonts.of(`<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}${underline ? (underline === 'Double' ? '<u val="double"/>' : '<u/>') : ''}<sz val="${size ?? 11}"/>${color ? `<color rgb="FF${color.slice(1)}"/>` : ''}<name val="${escaped(font ?? 'Calibri')}"/></font>`)
    const ground = fill ? fills.of(`<fill><patternFill patternType="solid"><fgColor rgb="FF${fill.slice(1)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
    const place = horizontal || vertical || wrap ? `<alignment${horizontal ? ` horizontal="${small(horizontal)}"` : ''}${vertical ? ` vertical="${small(vertical)}"` : ''}${wrap ? ' wrapText="1"' : ''}/>` : ''
    const made = styles.of(`<xf numFmtId="${number}" fontId="${letters}" fillId="${ground}" borderId="0" xfId="0"${number ? ' applyNumberFormat="1"' : ''}${letters ? ' applyFont="1"' : ''}${ground ? ' applyFill="1"' : ''}${place ? ` applyAlignment="1">${place}</xf>` : '/>'}`)
    known.set(key, made)
    return made
  }
  const people = [...new Set((book.comments ?? []).flatMap(({ author, replies }) => [author, ...replies.map(one => one.author)]))]
  const personOf = (author: string) => `{00000000-0000-4000-9000-${String(people.indexOf(author) + 1).padStart(12, '0')}}`
  let charts = 0
  for (const [i, sheet] of book.sheets.entries()) {
    const rows = new Map<number, [number, Cell][]>([...(sheet.heights?.keys() ?? [])].map(row => [row, []]))
    for (const [key, cell] of sheet.cells) {
      const [row, column] = key.split(',').map(Number) as [number, number]
      const held = rows.get(row)
      if (held) held.push([column, cell])
      else rows.set(row, [[column, cell]])
    }
    const tables = book.tables.filter(t => t.sheet === sheet)
    const hidden = new Set(tables.flatMap(table => hiddenRows(table)))
    for (const row of hidden) if (!rows.has(row)) rows.set(row, [])
    const data = [...rows].sort((a, b) => a[0] - b[0]).map(([row, cells]) => `<row r="${row + 1}"${sheet.heights?.has(row) ? ` ht="${sheet.heights.get(row)}" customHeight="1"` : ''}${hidden.has(row) ? ' hidden="1"' : ''}>${cells.sort((a, b) => a[0] - b[0]).map(([column, cell]) => {
      const { value, formula } = cell
      const style = cell.format === null && !cell.look ? 0 : styleOf(cell)
      const at = `${columnName(column)}${row + 1}"${style === 0 ? '' : ` s="${style}"`}`
      const f = formula === null ? '' : `<f>${escaped(formula.replace(/^=/, ''))}</f>`
      if (value === null) return `<c r="${at}>${f}</c>`
      if (typeof value === 'number') return `<c r="${at}>${f}<v>${value}</v></c>`
      if (typeof value === 'boolean') return `<c r="${at} t="b">${f}<v>${value ? 1 : 0}</v></c>`
      return f ? `<c r="${at} t="str">${f}<v>${escaped(value)}</v></c>` : `<c r="${at} t="inlineStr"><is><t xml:space="preserve">${escaped(value)}</t></is></c>`
    }).join('')}</row>`).join('')
    const said = (book.comments ?? []).filter(one => one.sheet === sheet)
    const drawn = sheet.charts ?? []
    const links: [type: string, target: string][] = [
      ...tables.map((t): [string, string] => ['table', `../tables/table${t.id}.xml`]),
      ...(drawn.length > 0 ? [['drawing', `../drawings/drawing${i + 1}.xml`] as [string, string]] : []),
      ...(said.length > 0 ? [['comments', `../comments${i + 1}.xml`], [`${MICROSOFT}/threadedComment`, `../threadedComments/threadedComment${i + 1}.xml`]] as [string, string][] : []),
    ]
    const columns = [...(sheet.widths ?? [])].sort((a, b) => a[0] - b[0]).map(([column, width]) => `<col min="${column + 1}" max="${column + 1}" width="${Number(((width / 0.75 - 5) / 7).toFixed(6))}" customWidth="1"/>`).join('')
    const held = sheet.protection && `<sheetProtection${sheet.protection.hash === null ? '' : ` password="${escaped(sheet.protection.hash)}"`} sheet="1" objects="1" scenarios="1"${sheet.protection.allows.map(name => ` ${name}="0"`).join('')}/>`
    const merged = sheet.merged?.length ? `<mergeCells count="${sheet.merged.length}">${sheet.merged.map(place => `<mergeCell ref="${addressOf(place)}"/>`).join('')}</mergeCells>` : ''
    put(`xl/worksheets/sheet${i + 1}.xml`, `${CONTENT}.spreadsheetml.worksheet+xml`, `<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE}">${columns && `<cols>${columns}</cols>`}<sheetData>${data}</sheetData>${held ?? ''}${merged}${drawn.length === 0 ? '' : `<drawing r:id="rId${tables.length + 1}"/>`}${tables.length === 0 ? '' : `<tableParts count="${tables.length}">${tables.map((_t, n) => `<tablePart r:id="rId${n + 1}"/>`).join('')}</tableParts>`}</worksheet>`)
    if (links.length > 0) parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relationsXml(links)
    if (drawn.length > 0) {
      const files = drawn.map(chart => ({ chart, ...chartXml(chart, book), file: `chart${++charts}.xml` }))
      put(`xl/drawings/drawing${i + 1}.xml`, `${CONTENT}.drawing+xml`, `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${files.map(({ anchor }, n) => anchor(`rId${n + 1}`)).join('')}</xdr:wsDr>`)
      parts[`xl/drawings/_rels/drawing${i + 1}.xml.rels`] = relationsXml(files.map(({ file }) => ['chart', `../charts/${file}`]))
      for (const { file, space } of files) put(`xl/charts/${file}`, `${CONTENT}.drawingml.chart+xml`, space)
    }
    if (said.length > 0) {
      const all = said.flatMap(one => [{ ...one, parent: null as string | null }, ...one.replies.map(reply => ({ ...reply, at: one.at, parent: one.id }))])
      put(`xl/threadedComments/threadedComment${i + 1}.xml`, 'application/vnd.ms-excel.threadedcomments+xml', `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">${all.map(one => `<threadedComment ref="${one.at}" dT="${one.time}" personId="${personOf(one.author)}" id="${one.id}"${one.parent === null ? '' : ` parentId="${one.parent}"`}><text>${escaped(one.text)}</text></threadedComment>`).join('')}</ThreadedComments>`)
      // a program that knows no answers reads them here
      put(`xl/comments${i + 1}.xml`, `${CONTENT}.spreadsheetml.comments+xml`, `<comments xmlns="${MAIN}"><authors>${said.map(one => `<author>tc=${one.id}</author>`).join('')}</authors><commentList>${said.map((one, n) => `<comment ref="${one.at}" authorId="${n}" shapeId="0"><text><t xml:space="preserve">${escaped([`${one.author}: ${one.text}`, ...one.replies.map(reply => `${reply.author}: ${reply.text}`)].join('\n'))}</t></text></comment>`).join('')}</commentList></comments>`)
    }
    for (const table of tables) {
      const { place, style = STYLE, banded = true, filters = new Map<number, Filter>() } = table
      const filter = table.header ? `<autoFilter ref="${addressOf({ ...place, bottom: place.bottom - (table.totals ? 1 : 0) })}"${filters.size === 0 ? '/>' : `>${[...filters].sort((a, b) => a[0] - b[0]).map(([at, one]) => filterXml(at, one)).join('')}</autoFilter>`}` : ''
      put(`xl/tables/table${table.id}.xml`, `${CONTENT}.spreadsheetml.table+xml`, `<table xmlns="${MAIN}" id="${table.id}" name="${escaped(table.name)}" displayName="${escaped(table.name)}" ref="${addressOf(place)}"${table.header ? '' : ' headerRowCount="0"'}${table.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>${filter}<tableColumns count="${place.right - place.left + 1}">${columnsOf(table).map((name, n) => `<tableColumn id="${n + 1}" name="${escaped(name)}"/>`).join('')}</tableColumns><tableStyleInfo name="${escaped(style)}" showFirstColumn="0" showLastColumn="0" showRowStripes="${banded ? 1 : 0}" showColumnStripes="0"/></table>`)
    }
  }
  const names = (book.names ?? []).map(({ name, sheet, value, comment, hidden }) => `<definedName name="${escaped(name)}"${sheet ? ` localSheetId="${book.sheets.indexOf(sheet)}"` : ''}${comment ? ` comment="${escaped(comment)}"` : ''}${hidden ? ' hidden="1"' : ''}>${escaped(value.replace(/^=/, ''))}</definedName>`).join('')
  parts['xl/workbook.xml'] = `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${book.sheets.map((s, i) => `<sheet name="${escaped(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${names && `<definedNames>${names}</definedNames>`}</workbook>`
  if (people.length > 0) put('xl/persons/person.xml', 'application/vnd.ms-excel.person+xml', `<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">${people.map(name => `<person displayName="${escaped(name)}" id="${personOf(name)}" userId="${escaped(name)}" providerId="None"/>`).join('')}</personList>`)
  parts['xl/_rels/workbook.xml.rels'] = relationsXml([...book.sheets.map((_s, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml'], ...(people.length > 0 ? [[`${MICROSOFT}/person`, 'persons/person.xml'] as [string, string]] : [])])
  const list = (tag: string, { all }: Once) => `<${tag} count="${all.length}">${all.join('')}</${tag}>`
  parts['xl/styles.xml'] = `<styleSheet xmlns="${MAIN}">${formats.all.length === 0 ? '' : `<numFmts count="${formats.all.length}">${formats.all.map((format, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escaped(format)}"/>`).join('')}</numFmts>`}${list('fonts', fonts)}${list('fills', fills)}<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', styles)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  parts['_rels/.rels'] = relationsXml([['officeDocument', 'xl/workbook.xml']])
  parts['[Content_Types].xml'] = `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('')}</Types>`
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`)])))
}

/** The names of the columns: the first row, or `Column1` and so on. */
export function columnsOf(table: Table): string[] {
  return Array.from({ length: table.place.right - table.place.left + 1 }, (_x, i) => (table.header ? String(table.sheet.cells.get(cellKey(table.place.top, table.place.left + i))?.value ?? `Column${i + 1}`) : `Column${i + 1}`))
}
/** The first and the last row below the head and above the sums. An empty table has one empty row in Excel. */
export const bodyOf = (table: Table): Place => ({ ...table.place, top: table.place.top + (table.header ? 1 : 0), bottom: table.place.bottom - (table.totals ? 1 : 0) })
/** The rows that the filters of a table hide, counted in the sheet. */
export function hiddenRows(table: Table): number[] {
  if (!table.filters?.size) return []
  const { top, bottom, left } = bodyOf(table)
  const out: number[] = []
  for (let row = top; row <= bottom; row++) if ([...table.filters].some(([at, filter]) => !passes(filter, table.sheet.cells.get(cellKey(row, left + at))?.value ?? ''))) out.push(row)
  return out
}
function passes({ values, first, second, both }: Filter, value: Value): boolean {
  if (first === undefined) return (values ?? []).some(one => one.toLowerCase() === String(value).toLowerCase())
  const meets = (criterion: string): boolean => {
    const [, sign = '=', asked = ''] = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(criterion)!
    const isNumber = asked.trim() !== '' && !Number.isNaN(Number(asked))
    if (isNumber && typeof value !== 'number') return sign === '<>'
    if (!isNumber && (sign === '=' || sign === '<>')) {
      // "*" stands for any signs and "?" for one
      const same = new RegExp(`^${asked.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 'is').test(String(value))
      return same === (sign === '=')
    }
    const by = isNumber ? Number(value) - Number(asked) : String(value).toLowerCase().localeCompare(asked.toLowerCase())
    return { '=': by === 0, '<>': by !== 0, '<': by < 0, '<=': by <= 0, '>': by > 0, '>=': by >= 0 }[sign]!
  }
  return second === undefined ? meets(first) : both ? meets(first) && meets(second) : meets(first) || meets(second)
}
