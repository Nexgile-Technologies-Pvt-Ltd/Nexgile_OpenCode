/**
 * Made-up Excel files for the converter's tests (DRD-3): `excelFile` packs sheets of values as Excel does, with the texts
 * in the list of shared strings. Run it to write the files of `fixtures/` again:
 * `bun packages/file-readers/src/testing/excel-file.ts`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { columnLetter } from '@nexgile/sheet-cells'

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

/** A cell of a shared formula: the first one of a `group` has the text and the cells it is for, the others neither. */
export const shared = (group: number, result: number, code = '', cells = ''): CellXml => ({ attributes: '', inside: `<f t="shared"${cells && ` ref="${cells}"`} si="${group}"${code ? `>${escaped(code)}</f>` : '/>'}<v>${result}</v>` })
/** The first cell of an array formula, which fills `cells`. */
export const arrayFormula = (code: string, cells: string, result: number): CellXml => ({ attributes: '', inside: `<f t="array" ref="${cells}">${escaped(code)}</f><v>${result}</v>` })

/** A number in one of the workbook's `formats` (0 is the first). */
export const formatted = (value: number, format: number): CellXml => ({ attributes: `s="${format + 1}"`, inside: `<v>${value}</v>` })

/** A comment of the threaded kind; the id of the one it answers makes it a reply. */
export interface Thread {
  id: string
  ref: string
  text: string
  answers?: string
  resolved?: boolean
  /** Persons named in the text, each by its place and length. */
  mentions?: Array<[start: number, length: number]>
}
export interface SheetParts {
  name: string
  /** The rows from the first on; an empty list is a row without cells. */
  rows: Value[][]
  /** Merged areas, such as `A1:C1`. */
  merged?: string[]
  state?: 'hidden' | 'veryHidden'
  /** Rows by their number, and columns by theirs (1 is A). */
  hiddenRows?: number[]
  hiddenColumns?: Array<[from: number, to: number]>
  /** Notes by their cell. Excel begins each with its author's name. */
  notes?: Record<string, string>
  threads?: Thread[]
  /** What may be entered, as `<dataValidation …>` elements. */
  entryRules?: string[]
  /** Tables by their name, with their cells. */
  tables?: Record<string, string>
}
export interface ExcelParts {
  sheets: SheetParts[]
  /** The number formats of `formatted`: a code, or the number of one that Excel knows without a code. */
  formats?: Array<string | number>
  since1904?: boolean
  /** As libraries write it that calculate nothing, or as Excel does when it is told to calculate anew each time. */
  calculates?: 'library' | 'excel'
  /** Named ranges: the name with its other attributes if it has any (`Fee" hidden="1`), and what it stands for. */
  names?: Record<string, string>
  /** The addresses of the other files that formulas point to: `[1]`, `[2]`. */
  otherFiles?: string[]
  /** Files of the package that take the place of others, by their path; null leaves one out. */
  files?: Record<string, string | null>
}

const AUTHOR = 'Ada Example'
const THREADS = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments'

const xml = (text: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`

export function excelFile({ sheets, formats = [], since1904 = false, calculates, names = {}, otherFiles = [], files = {} }: ExcelParts): Uint8Array {
  const strings: string[] = []
  const place = (text: string) => (strings.includes(text) ? strings.indexOf(text) : strings.push(text) - 1)
  const cellXml = (value: Value, ref: string): string => {
    if (value === null) return ''
    if (typeof value === 'string') return `<c r="${ref}" t="s"><v>${place(value)}</v></c>`
    if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
    if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`
    return `<c r="${ref}" ${value.attributes}>${value.inside}</c>`
  }
  const sheetXml = ({ rows, merged = [], hiddenRows = [], hiddenColumns = [], entryRules = [] }: SheetParts) =>
    [
      `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">`,
      hiddenColumns.length > 0 ? `<cols>${hiddenColumns.map(([from, to]) => `<col min="${from}" max="${to}" width="9" hidden="1"/>`).join('')}</cols>` : '',
      '<sheetData>',
      ...rows.map((values, r) => `<row r="${r + 1}"${hiddenRows.includes(r + 1) ? ' hidden="1"' : ''}>${values.map((value, c) => cellXml(value, `${columnLetter(c)}${r + 1}`)).join('')}</row>`),
      '</sheetData>',
      merged.length > 0 ? `<mergeCells count="${merged.length}">${merged.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '',
      entryRules.length > 0 ? `<dataValidations count="${entryRules.length}">${entryRules.join('')}</dataValidations>` : '',
      '</worksheet>',
    ].join('')
  // Excel keeps a copy of each thread among the notes, for its older versions
  const notesXml = ({ notes = {}, threads = [] }: SheetParts) => {
    const copies = threads.filter((t) => !t.answers).map((t) => `<comment ref="${t.ref}" authorId="1"><text><t>[Threaded comment]\n\nComment:\n    ${escaped(t.text)}</t></text></comment>`)
    const own = Object.entries(notes).map(([ref, text]) => `<comment ref="${ref}" authorId="0"><text><r><rPr><b/></rPr><t>${AUTHOR}:</t></r><r><t xml:space="preserve">\n${escaped(text)}</t></r></text></comment>`)
    return `<comments xmlns="${MAIN}"><authors><author>${AUTHOR}</author><author>tc={1}</author></authors><commentList>${[...own, ...copies].join('')}</commentList></comments>`
  }
  const threadXml = ({ id, ref, text, answers, resolved, mentions = [] }: Thread) =>
    `<threadedComment ref="${ref}" dT="2026-01-02T03:04:05.00" personId="{P}" id="{${id}}"${answers ? ` parentId="{${answers}}"` : ''}${resolved ? ' done="1"' : ''}><text>${escaped(text)}</text>${mentions.length > 0 ? `<mentions>${mentions.map(([start, length]) => `<mention mentionpersonId="{P}" mentionId="{M}" startIndex="${start}" length="${length}"/>`).join('')}</mentions>` : ''}</threadedComment>`
  const remarks: Record<string, string> = {}
  sheets.forEach((sheet, i) => {
    const [n, threads, tables] = [i + 1, sheet.threads ?? [], Object.entries(sheet.tables ?? {})]
    const tableLinks = tables.map(([name, cells]) => {
      remarks[`xl/tables/${name}.xml`] = `<table xmlns="${MAIN}" id="1" name="${name}" displayName="${name}" ref="${cells}"/>`
      return `<Relationship Id="${name}" Type="${REL}/table" Target="../tables/${name}.xml"/>`
    })
    if (tables.length > 0) remarks[`xl/worksheets/_rels/sheet${n}.xml.rels`] = `<Relationships xmlns="${PACKAGE}/relationships">${tableLinks.join('')}</Relationships>`
    if (!sheet.notes && !sheet.threads) return
    remarks[`xl/comments${n}.xml`] = notesXml(sheet)
    if (threads.length > 0) remarks[`xl/threadedComments/threadedComment${n}.xml`] = `<ThreadedComments xmlns="${THREADS}">${threads.map(threadXml).join('')}</ThreadedComments>`
    const threadLink = threads.length > 0 ? `<Relationship Id="threads" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment${n}.xml"/>` : ''
    remarks[`xl/worksheets/_rels/sheet${n}.xml.rels`] = `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="notes" Type="${REL}/comments" Target="../comments${n}.xml"/>${threadLink}${tableLinks.join('')}</Relationships>`
  })
  otherFiles.forEach((address, i) => {
    remarks[`xl/externalLinks/externalLink${i + 1}.xml`] = `<externalLink xmlns="${MAIN}"/>`
    remarks[`xl/externalLinks/_rels/externalLink${i + 1}.xml.rels`] = `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/externalLinkPath" Target="${escaped(address)}" TargetMode="External"/></Relationships>`
  })
  const links = otherFiles.length > 0 ? `<externalReferences>${otherFiles.map((_, i) => `<externalReference r:id="other${i + 1}"/>`).join('')}</externalReferences>` : ''
  const named = Object.entries(names)
  const namesXml = named.length > 0 ? `<definedNames>${named.map(([name, code]) => `<definedName name="${name}">${escaped(code)}</definedName>`).join('')}</definedNames>` : ''
  const codes = formats.flatMap((format, i) => (typeof format === 'string' ? [`<numFmt numFmtId="${164 + i}" formatCode="${escaped(format)}"/>`] : []))
  const stylesXml = [
    `<styleSheet xmlns="${MAIN}">`,
    codes.length > 0 ? `<numFmts count="${codes.length}">${codes.join('')}</numFmts>` : '',
    `<cellXfs count="${formats.length + 1}"><xf numFmtId="0"/>${formats.map((format, i) => `<xf numFmtId="${typeof format === 'string' ? 164 + i : format}" applyNumberFormat="1"/>`).join('')}</cellXfs></styleSheet>`,
  ].join('')
  const parts: Record<string, string | null> = {
    ...remarks,
    ...Object.fromEntries(sheets.map((sheet, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)])),
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${since1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>${sheets.map(({ name, state }, i) => `<sheet name="${escaped(name)}" sheetId="${i + 1}"${state ? ` state="${state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${links}${namesXml}${calculates ? `<calcPr calcId="${calculates === 'library' ? 124519 : 191029}" fullCalcOnLoad="1"/>` : ''}</workbook>`,
    'xl/styles.xml': stylesXml,
    'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${strings.map((text) => `<si><t xml:space="preserve">${escaped(text)}</t></si>`).join('')}</sst>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}${otherFiles.map((_, i) => `<Relationship Id="other${i + 1}" Type="${REL}/externalLink" Target="externalLinks/externalLink${i + 1}.xml"/>`).join('')}<Relationship Id="styles" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="strings" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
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
  // last year's rates come first in the file and are hidden, and so are a row and a column of this year's
  'excel-hidden.xlsx': () =>
    excelFile({
      sheets: [
        { name: 'Rates 2025', state: 'hidden', rows: [['Country', 'Limit'], ['France', 100]] },
        { name: 'Rates', rows: [['Country', 'Limit', 'Internal'], ['France', 200, 150], ['Spain', 300, 250]], hiddenRows: [3], hiddenColumns: [[3, 3]] },
        { name: 'Lists', state: 'veryHidden', rows: [['Yes'], ['No']] },
      ],
    }),
  'excel-notes.xlsx': () =>
    excelFile({
      sheets: [
        {
          name: 'Rates',
          rows: [['Country', 'Limit', 'Days'], ['France', 100, 14], ['Spain', 200, 10]],
          notes: { C3: 'Operations says 5 days, not 10' },
          threads: [
            { id: 'a', ref: 'B2', text: 'Is this per month?' },
            { id: 'b', ref: 'B2', text: 'Yes, @Ben Sample asked for it', answers: 'a', mentions: [[5, 11]] },
          ],
        },
      ],
    }),
  'excel-formulas.xlsx': () =>
    excelFile({
      sheets: [
        {
          name: 'Refunds',
          rows: [
            ['Order', 'Order value', 'Fee', 'Status'],
            ['A-1', 500, formula('IF(B2>1000,B2*FeeRate,Rates!$B$3)', 15), 'Open'],
            ['A-2', 2000, formula('IF(B3>1000,B3*FeeRate,Rates!$B$3)', 40), 'Paid'],
            ['A-3', 3000, formula('IF(B4>1000,B4*FeeRate,Rates!$B$3)'), 'Open'],
            ['Total', formula('SUM(B2:B4)', 5500)],
          ],
          entryRules: ['<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D2:D4"><formula1>"Open,Paid"</formula1></dataValidation>'],
        },
        { name: 'Rates', rows: [['Rule', 'Value'], ['Refund fee', 0.02], ['Smallest fee', 15]] },
      ],
      names: { FeeRate: 'Rates!$B$2' },
    }),
  'excel-formats.xlsx': () =>
    excelFile({
      formats: [14, 9, '"€"#,##0.00', 20, '[$-409]d\\-mmm\\-yyyy h:mm'],
      sheets: [
        {
          name: 'Rates',
          rows: [
            ['From', 'Rate', 'Fee', 'Opens', 'Changed', 'Code', 'Account'],
            [formatted(46204, 0), formatted(0.05, 1), formatted(1234.5, 2), formatted(0.604166666666667, 3), formatted(46204.375, 4), '007', 1200000000000],
          ],
        },
      ],
    }),
}

if (import.meta.main) for (const [name, make] of Object.entries(EXCEL_FIXTURES)) writeFileSync(join(import.meta.dir, '../__tests__/fixtures', name), make())
