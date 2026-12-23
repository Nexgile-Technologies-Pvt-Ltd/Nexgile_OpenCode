/** Made-up exports of configuration tables, as a person's database tool writes them. */
import { strToU8, zipSync } from 'fflate'

export const csv = (rows: ReadonlyArray<readonly unknown[]>, separator = ';') => rows.map((row) => row.map((cell) => (/[;,"\n]/.test(String(cell)) ? `"${String(cell).replaceAll('"', '""')}"` : String(cell))).join(separator)).join('\n')
export const bytesOf = (text: string) => new TextEncoder().encode(text)
/** The file of a request. */
export const fileOf = (content: string | Uint8Array, name = 't_limits.csv') => ({ name, content: Buffer.from(content as string).toString('base64') })

export const LIMITS = [
  ['CUSTOMER_TYPE', 'COUNTRY', 'MAX_AMOUNT', 'NOTE'],
  ['NEW', 'DE', '5000', 'first order'],
  ['NEW', 'FR', '4000', 'first order'],
  ['GOLD', 'DE', '20000', ''],
  ['GOLD', 'FR', '15000', ''],
] as const
/** The same table with other values: `CUSTOMER_TYPE COUNTRY` → `MAX_AMOUNT`. */
export const limitsWith = (over: Record<string, string>, leave: readonly string[] = []) =>
  LIMITS.flatMap((row, i) => {
    const key = `${row[0]} ${row[1]}`
    return i > 0 && leave.includes(key) ? [] : [i > 0 && over[key] !== undefined ? [row[0], row[1], over[key]!, row[3]] : [...row]]
  })

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
/** A workbook with these sheets; a number is stored as one. `merged`: areas of a sheet that are one cell, `A2:A4`. */
export function xlsx(sheets: Readonly<Record<string, ReadonlyArray<readonly unknown[]>>>, merged: Readonly<Record<string, readonly string[]>> = {}): Uint8Array {
  const names = Object.keys(sheets)
  const cell = (value: unknown, ref: string) => (value === '' ? '' : typeof value === 'number' ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${escape(String(value))}</t></is></c>`)
  const areas = (refs: readonly string[] = []) => (refs.length > 0 ? `<mergeCells count="${refs.length}">${refs.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '')
  const sheet = (rows: ReadonlyArray<readonly unknown[]>, name: string) =>
    `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => cell(value, `${String.fromCharCode(65 + c)}${r + 1}`)).join('')}</row>`).join('')}</sheetData>${areas(merged[name])}</worksheet>`
  const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'),
    '_rels/.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheets>${names.map((name, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="s${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    ...Object.fromEntries(names.map((name, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(sheet(sheets[name]!, name))])),
  })
}
