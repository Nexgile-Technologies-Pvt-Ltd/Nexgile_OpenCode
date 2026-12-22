/**
 * Made-up Excel files for the converter's tests (DRD-3): `excelFile` packs sheets of values as Excel does, with the texts
 * in the list of shared strings. Run it to write the files of `fixtures/` again:
 * `bun apps/platform-api/src/knowledge/__tests__/excel-file.ts`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { columnLetter } from '@nexgile/shared/artifact-types/sheet'

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

export const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

/** A cell that is written as given: its attributes beside `r`, and its inside. */
export interface CellXml {
  attributes: string
  inside: string
}
/** null is a blank cell. */
export type Value = string | number | boolean | null | CellXml
/** A text that stands in the cell itself, not in the list of shared strings. */
export const inline = (text: string): CellXml => ({ attributes: 't="inlineStr"', inside: `<is><t>${escaped(text)}</t></is>` })
export const error = (code: string): CellXml => ({ attributes: 't="e"', inside: `<v>${code}</v>` })
/** A formula with the result Excel stored, or without one. */
export const formula = (code: string, result?: number): CellXml => ({ attributes: '', inside: `<f>${escaped(code)}</f>${result === undefined ? '' : `<v>${result}</v>`}` })

export interface SheetParts {
  name: string
  /** The rows from the first on; an empty list is a row without cells. */
  rows: Value[][]
  /** Merged areas, such as `A1:C1`. */
  merged?: string[]
}
export interface ExcelParts {
  sheets: SheetParts[]
  /** Files of the package that take the place of others, by their path; null leaves one out. */
  files?: Record<string, string | null>
}

const xml = (text: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`

export function excelFile({ sheets, files = {} }: ExcelParts): Uint8Array {
  const strings: string[] = []
  const place = (text: string) => (strings.includes(text) ? strings.indexOf(text) : strings.push(text) - 1)
  const cellXml = (value: Value, ref: string): string => {
    if (value === null) return ''
    if (typeof value === 'string') return `<c r="${ref}" t="s"><v>${place(value)}</v></c>`
    if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
    if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`
    return `<c r="${ref}" ${value.attributes}>${value.inside}</c>`
  }
  const sheetXml = ({ rows, merged = [] }: SheetParts) =>
    [
      `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>`,
      ...rows.map((values, r) => `<row r="${r + 1}">${values.map((value, c) => cellXml(value, `${columnLetter(c)}${r + 1}`)).join('')}</row>`),
      '</sheetData>',
      merged.length > 0 ? `<mergeCells count="${merged.length}">${merged.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '',
      '</worksheet>',
    ].join('')
  const parts: Record<string, string | null> = {
    ...Object.fromEntries(sheets.map((sheet, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)])),
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${escaped(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`,
    'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${strings.map((text) => `<si><t xml:space="preserve">${escaped(text)}</t></si>`).join('')}</sst>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="styles" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="strings" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${TYPE}.sharedStrings+xml"/></Types>`,
    ...files,
  }
  // a fixed time, so that the same workbook gives the same bytes
  return zipSync(Object.fromEntries(Object.entries(parts).flatMap(([path, text]) => (text === null ? [] : [[path, strToU8(xml(text))]]))), { mtime: '2026-01-01T00:00:00' })
}

/** The workbooks in `fixtures/`, by their name. */
export const EXCEL_FIXTURES: Record<string, () => Uint8Array> = {
  // the first row has no limit: its days and rate must not move to the left
  'excel-blanks.xlsx': () =>
    excelFile({
      sheets: [
        {
          name: 'Rates',
          rows: [
            ['Country', 'Limit', 'Days', 'Rate'],
            ['France', null, 14, 0.1],
            ['Germany', 500, 30, 0.05],
            ['Spain', 700, null, 0.2],
          ],
        },
      ],
    }),
  'excel-empty-sheet.xlsx': () => excelFile({ sheets: [{ name: 'Draft', rows: [] }, { name: 'Fees', rows: [['Port', 'Fee'], ['Oslo', 4711]] }] }),
  'excel-two-tables.xlsx': () =>
    excelFile({
      sheets: [
        {
          name: 'Terms',
          rows: [['Terms of 2026'], [], ['Plan', 'Seats'], ['Team', 50], [], ['Port', 'Opens', 'Note'], ['Oslo', '08:00', 'Closed on Sundays']],
        },
      ],
    }),
}

if (import.meta.main) for (const [name, make] of Object.entries(EXCEL_FIXTURES)) writeFileSync(join(import.meta.dir, 'fixtures', name), make())
