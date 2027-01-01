/**
 * The files in which something is written that has no template: a page for a text, slides, and a sheet for rows. They are templates too, so all
 * files are written in one way. A company puts its own in their place (`files.look` of an area), with the same marks.
 */
import { startOf } from '../cut/index.ts'
import { lettersOf } from './excel-rows.ts'
import { OfficeFile } from './office-file.ts'
import { escapeXml } from './xml-map.ts'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const [RELATIONS, OFFICE, TYPES] = ['http://schemas.openxmlformats.org/package/2006/relationships', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://schemas.openxmlformats.org/package/2006/content-types']
const relations = (all: Readonly<Record<string, readonly [kind: string, target: string]>>): string =>
  `${XML}<Relationships xmlns="${RELATIONS}">${Object.entries(all).map(([id, [kind, target]]) => `<Relationship Id="${id}" Type="${OFFICE}/${kind}" Target="${target}"/>`).join('')}</Relationships>`
const types = (all: Readonly<Record<string, string>>): string =>
  `${XML}<Types xmlns="${TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(all).map(([name, type]) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>`

/** Letters that every Office has. Liberation Sans has the same widths, so a page breaks at the same places where Arial is missing. */
const FONT = 'Arial'
const DARK = '1F2937'

// --- Word -----------------------------------------------------------------------------------------------------------------------------------

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}"`
const HEADINGS = [[32, 360, 120], [28, 320, 100], [24, 280, 80], [22, 240, 80], [22, 200, 60], [22, 200, 60]] as const
const wordStyles = (language: string) => `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${escapeXml(language)}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
  + HEADINGS.map(([size, before, after], index) => `<w:style w:type="paragraph" w:styleId="Heading${index + 1}"><w:name w:val="heading ${index + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${index}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${DARK}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`).join('')
  + '</w:styles>'
const field = (code: string) => `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`

/** `body`: paragraphs and tables of Word. A4, with the number of the page at its foot. */
export function wordFile(body: string, { language = 'en-US' }: { language?: string } = {}): OfficeFile {
  return OfficeFile.of({
    '[Content_Types].xml': types({ 'word/document.xml': 'wordprocessingml.document.main', 'word/styles.xml': 'wordprocessingml.styles', 'word/footer1.xml': 'wordprocessingml.footer' }),
    '_rels/.rels': relations({ rId1: ['officeDocument', 'word/document.xml'] }),
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels': relations({ rId1: ['styles', 'styles.xml'], rId2: ['footer', 'footer1.xml'] }),
    'word/styles.xml': wordStyles(language),
    'word/footer1.xml': `${XML}<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${field('PAGE')}<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve"> / </w:t></w:r>${field('NUMPAGES')}</w:p></w:ftr>`,
  })
}
/** The place in which a text without a template is written. A letter head of a company has it too. */
export const TEXT = 'text'
export const blankWord = (language?: string): OfficeFile => wordFile(`<w:p><w:r><w:t>{{free ${TEXT}}}</w:t></w:r></w:p>`, language ? { language } : {})

// --- Excel ----------------------------------------------------------------------------------------------------------------------------------

const S = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"`
/** The names of a sheet that Excel takes: 31 signs, and none of those that a formula reads. */
export const sheetName = (text: string): string => startOf(text.replace(/[[\]:*?/\\\u0000-\u001f]+/g, ' ').replace(/^'+|(?<!')'+$/g, '').replace(/\s+/g, ' ').trim(), 31).trim() || 'Sheet1'
/** The formats of a sheet for rows, in this order: a text, a heading, an amount with two decimals. */
const EXCEL_STYLES = `${XML}<styleSheet ${S}><fonts count="2"><font><sz val="11"/><name val="${FONT}"/><family val="2"/></font><font><b/><sz val="11"/><name val="${FONT}"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
const [HEADING, AMOUNT] = [1, 2]

export interface SheetToWrite {
  name: string
  /** The inside of `<sheetData>`. */
  rows: string
  /** Before the rows, and behind them. */
  head?: string
  tail?: string
}
export function excelFile(sheets: readonly SheetToWrite[], names = ''): OfficeFile {
  const each = (write: (sheet: SheetToWrite, number: number) => string) => sheets.map((sheet, index) => write(sheet, index + 1)).join('')
  return OfficeFile.of({
    '[Content_Types].xml': types({ 'xl/workbook.xml': 'spreadsheetml.sheet.main', 'xl/styles.xml': 'spreadsheetml.styles', ...Object.fromEntries(sheets.map((_, index) => [`xl/worksheets/sheet${index + 1}.xml`, 'spreadsheetml.worksheet'])) }),
    '_rels/.rels': relations({ rId1: ['officeDocument', 'xl/workbook.xml'] }),
    'xl/workbook.xml': `${XML}<workbook ${S}><sheets>${each(({ name }, number) => `<sheet name="${escapeXml(name)}" sheetId="${number}" r:id="rId${number}"/>`)}</sheets>${names === '' ? '' : `<definedNames>${names}</definedNames>`}</workbook>`,
    'xl/_rels/workbook.xml.rels': relations({ ...Object.fromEntries(sheets.map((_, index) => [`rId${index + 1}`, ['worksheet', `worksheets/sheet${index + 1}.xml`] as const])), [`rId${sheets.length + 1}`]: ['styles', 'styles.xml'] }),
    'xl/styles.xml': EXCEL_STYLES,
    ...Object.fromEntries(sheets.map(({ rows, head = '', tail = '' }, index) => [`xl/worksheets/sheet${index + 1}.xml`, `${XML}<worksheet ${S}>${head}<sheetData>${rows}</sheetData>${tail}</worksheet>`])),
  })
}
export const textCell = (at: string, text: string, style = 0): string => `<c r="${at}"${style > 0 ? ` s="${style}"` : ''} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`

export interface Column {
  /** The name of the field in each row. */
  field: string
  heading: string
  isAmount: boolean
  /** How many signs wide. */
  width: number
}
/** What the rows are called in the data that fills it. */
export const ROWS = 'rows'
/** One sheet: the headings stay in view, and each of them can filter. */
export function sheetForRows(name: string, columns: readonly Column[]): OfficeFile {
  const last = lettersOf(columns.length)
  const quoted = `'${escapeXml(name).replaceAll("'", "''")}'`
  return excelFile([{
    name,
    head: `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${columns.map(({ width }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`,
    rows: `<row r="1">${columns.map(({ heading }, index) => textCell(`${lettersOf(index + 1)}1`, heading, HEADING)).join('')}</row>`
      + `<row r="2">${columns.map(({ field: one, isAmount }, index) => textCell(`${lettersOf(index + 1)}2`, `${index === 0 ? `{{#${ROWS}}}` : ''}{{${one}}}${index === columns.length - 1 ? `{{/${ROWS}}}` : ''}`, isAmount ? AMOUNT : 0)).join('')}</row>`,
    tail: `<autoFilter ref="A1:${last}2"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/>`,
  }], `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${quoted}!$A$1:$${last}$2</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${quoted}!$1:$1</definedName>`)
}
