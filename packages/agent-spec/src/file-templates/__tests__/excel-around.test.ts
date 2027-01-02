/** What stands around the cells of a workbook and knows them by heart: the printed page, tables, pivot tables, text boxes and rules. */
import { describe, expect, test } from 'bun:test'
import { excelFile, textCell } from '../blank.ts'
import { readTemplate } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import type { Json } from '../../schema/values.ts'
import { cellsOf, fields, fill, list, partsOf, problemsOf, text, whole, WRITING } from './office.ts'

const TYPE = fields({ name: text, year: whole, lines: list(fields({ part: text, pieces: whole })), 'remark?': text })
const line = (part: string, pieces: number) => ({ part, pieces })
const DATA = { name: 'R&D 7', year: 2027, lines: [line('P-1', 3), line('P-2', 5), line('P-3', 1)] }
const row = (number: number, ...words: Array<string | null>) => `<row r="${number}">${words.map((one, column) => (one === null ? '' : textCell(`${String.fromCharCode(65 + column)}${number}`, one))).join('')}</row>`
const SHEET = 'xl/worksheets/sheet1.xml'
const sheetOf = (file: OfficeFile, data: Json = DATA) => partsOf(fill('xlsx', file, data, TYPE))[SHEET]!.replaceAll('&quot;', '"')

describe('the head and the foot of the printed page', () => {
  const page = (edges: string) => excelFile([{ name: 'Offer', rows: row(1, 'x'), tail: `<headerFooter>${edges}</headerFooter>` }])
  const filled = (edges: string, data: Json = DATA) => /<headerFooter>(.*)<\/headerFooter>/.exec(sheetOf(page(edges), data))![1]

  test('have their values, and the codes of Excel stay codes', () => {
    expect(filled('<oddHeader>&amp;L{{name}}&amp;C&amp;"Arial,Bold"Offer&amp;R&amp;P / &amp;N</oddHeader><oddFooter>&amp;C{{#lines}}{{part}}, {{/lines}}end</oddFooter>'))
      // an & in a value would begin a code
      .toBe('<oddHeader>&amp;LR&amp;&amp;D 7&amp;C&amp;"Arial,Bold"Offer&amp;R&amp;P / &amp;N</oddHeader><oddFooter>&amp;CP-1, P-2, P-3, end</oddFooter>')
  })
  test('keep the size of their letters apart from a number behind it', () => {
    expect(filled('<firstFooter>&amp;C&amp;12{{year}}</firstFooter><evenFooter>&amp;12{{name}}</evenFooter>')).toBe('<firstFooter>&amp;C&amp;12 2027</firstFooter><evenFooter>&amp;12R&amp;&amp;D 7</evenFooter>')
  })
  test('hold 255 signs, as Excel does', () => {
    const template = readTemplate('xlsx', page('<oddFooter>&amp;C{{name}}</oddFooter>').bytes())
    expect(template.fill({ ...DATA, name: 'x'.repeat(253) }, TYPE, WRITING)).toMatchObject({ ok: true })
    expect(template.fill({ ...DATA, name: 'x'.repeat(254) }, TYPE, WRITING)).toMatchObject({ ok: false, message: 'With these values the foot of the printed page of the sheet “Offer” would have 256 characters, and Excel allows 255.' })
  })
  test('say a mistake at their place', () => {
    expect(problemsOf('xlsx', page('<oddFooter>&amp;C{{#lines}}{{part}}</oddFooter>'))).toEqual(['Offer, the foot of the printed page | {{#lines}} has no end. Write {{/lines}} behind the part.'])
  })
})

describe('a table of Excel', () => {
  const withTable = (heads: [string, string], ref = 'A1:B2'): OfficeFile => {
    const file = excelFile([{ name: 'Offer', rows: row(1, ...heads) + row(2, '{{#lines}}{{part}}', '{{pieces}}{{/lines}}'), tail: '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>' }])
    const columns = heads.map((name, index) => `<tableColumn id="${index + 1}" name="${name}"/>`).join('')
    file.add('xl/tables/table1.xml', `<table id="1" name="Lines" displayName="Lines" ref="${ref}"><autoFilter ref="${ref}"/><tableColumns count="2">${columns}</tableColumns></table>`, { type: 'spreadsheetml.table+xml', kind: 'table', of: SHEET })
    return file
  }
  const tableOf = (file: OfficeFile, data: Json = DATA) => partsOf(fill('xlsx', file, data, TYPE))['xl/tables/table1.xml']!

  test('grows with its rows, and calls its columns as their cells do', () => {
    const xml = tableOf(withTable(['Part of {{name}}', '{{year}}']))
    expect(xml).toContain('ref="A1:B4"')
    expect(xml).toContain('<tableColumn id="1" name="Part of R&amp;D 7"/><tableColumn id="2" name="2027"/>')
    // the cell with the name is a text, or Excel repairs the file
    expect(cellsOf(fill('xlsx', withTable(['Part', '{{year}}']), DATA, TYPE)).B1).toBe('"2027"')
  })
  test('cannot have two columns with one name, or one without', () => {
    const say = (heads: [string, string], data: Json) => readTemplate('xlsx', withTable(heads).bytes()).fill(data, TYPE, WRITING)
    expect(say(['{{name}}', 'Pieces'], { ...DATA, name: 'pieces' })).toMatchObject({ ok: false, message: 'Two columns of the table at Offer!B1 would have the name “Pieces”, and Excel allows each name once.' })
    expect(say(['{{name}}', 'Pieces'], { ...DATA, name: '' })).toMatchObject({ ok: false, message: 'The column of the table at Offer!A1 would have no name, and Excel needs one.' })
  })
  test('keeps one row when its list is empty', () => {
    expect(tableOf(withTable(['Part', 'Pieces']), { ...DATA, lines: [] })).toContain('ref="A1:B2"')
  })
  test('is left out with the part of the sheet in which it stands', () => {
    const file = withTable(['Part', 'Pieces'], 'A3:B4')
    file.write(SHEET, file.text(SHEET).replace(/<sheetData>.*<\/sheetData>/, () => `<sheetData>${row(1, 'x')}${row(2, '{{#remark}}')}${row(3, 'Part', 'Pieces')}${row(4, 'a', 'b')}${row(5, '{{/remark}}')}</sheetData>`))
    const without = partsOf(fill('xlsx', file, DATA, TYPE))
    expect(Object.keys(without)).not.toContain('xl/tables/table1.xml')
    expect(without[SHEET]).not.toContain('tablePart')
    const withIt = partsOf(fill('xlsx', file, { ...DATA, remark: 'yes' }, TYPE))
    expect(withIt['xl/tables/table1.xml']).toContain('ref="A2:B3"')
    expect(withIt[SHEET]).toContain('<tableParts count="1">')
  })
})

test('a pivot table that counts rows with places stands empty until Excel makes it anew, and remembers no place', () => {
  const file = excelFile([{ name: 'Lines', rows: row(1, 'Part') + row(2, '{{#lines}}{{part}}', '{{/lines}}') }, { name: 'Sums', rows: row(1, 'By part') + row(3, 'Part', 'Pieces') + row(4, '{{#lines}}{{part}}', 'x') + row(9, 'below') }])
  file.add('xl/pivotTables/pivotTable1.xml', '<pivotTableDefinition><location ref="A3:B5"/></pivotTableDefinition>', { type: 'spreadsheetml.pivotTable+xml', kind: 'pivotTable', of: 'xl/worksheets/sheet2.xml' })
  file.add('xl/pivotCache/pivotCacheDefinition1.xml', '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:A2" sheet="Lines"/></cacheSource><cacheFields><sharedItems><s v="{{#lines}}{{part}}"/><s v="fixed"/></sharedItems></cacheFields></pivotCacheDefinition>', { type: 'spreadsheetml.pivotCacheDefinition+xml', kind: 'pivotCacheDefinition', of: 'xl/pivotTables/pivotTable1.xml' })
  const written = fill('xlsx', file, DATA, TYPE)
  expect(cellsOf(written, 2)).toEqual({ A1: '"By part"', A9: '"below"' })
  const cache = partsOf(written)['xl/pivotCache/pivotCacheDefinition1.xml']!
  expect(cache).toContain('<s v="part"/><s v="fixed"/>')
  expect(cache).toContain('ref="A1:A4"')
  expect(cache).toContain('refreshOnLoad="1"')
})

test('a text box has its values, and one that shows a cell shows it at once', () => {
  const box = (inside: string, attributes = '') => `<xdr:twoCellAnchor><xdr:from><xdr:row>1</xdr:row></xdr:from><xdr:sp${attributes}><xdr:txBody><a:bodyPr/><a:p>${inside}</a:p></xdr:txBody></xdr:sp></xdr:twoCellAnchor>`
  const file = excelFile([{ name: 'Offer', rows: row(1, '{{#lines}}{{part}}', '{{/lines}}') + row(2, '{{name}}') }])
  file.add('xl/drawings/drawing1.xml', `<xdr:wsDr xmlns:xdr="xdr" xmlns:a="a">${box('<a:r><a:t>For {{name}}</a:t></a:r>')}${box('<a:fld id="{1}" type="TxLink"><a:rPr b="1"/><a:pPr/><a:t>{{name}}</a:t></a:fld>', ' textlink="Offer!$A$2"')}</xdr:wsDr>`, { type: 'drawing+xml', kind: 'drawing', of: SHEET })
  const xml = partsOf(fill('xlsx', file, DATA, TYPE))['xl/drawings/drawing1.xml']!
  expect([...xml.matchAll(/<a:t>([^<]*)/g)].map(([, words]) => words)).toEqual(['For R&amp;D 7', 'R&amp;D 7'])
  expect(xml).toContain('textlink="Offer!$A$4"')
  expect(xml).toContain('<xdr:row>3</xdr:row>')
})

test('rules for rows that are all left out go with them, and the others stay', () => {
  const rule = (at: string) => `<dataValidation type="list" sqref="${at}"><formula1>"a,b"</formula1></dataValidation>`
  const file = excelFile([{ name: 'Offer', rows: row(1, 'x') + row(2, '{{#remark}}') + row(3, '{{remark}}') + row(4, '{{/remark}}') + row(5, 'y'),
    tail: `<autoFilter ref="A3:B3"/><conditionalFormatting sqref="A3"><cfRule type="expression" priority="1"><formula>A3&gt;1</formula></cfRule></conditionalFormatting><dataValidations count="2">${rule('A3')}${rule('A5')}</dataValidations><hyperlinks><hyperlink ref="A3" location="Offer!A1"/></hyperlinks><ignoredErrors><ignoredError sqref="A3" numberStoredAsText="1"/></ignoredErrors>` }])
  expect(sheetOf(file).replace(/^.*<\/sheetData>/s, '')).toBe(`<dataValidations count="1">${rule('A2')}</dataValidations></worksheet>`)
  const withAll = sheetOf(file, { ...DATA, remark: 'late' }).replace(/^.*<\/sheetData>/s, '')
  for (const one of ['<autoFilter ref="A2:B2"/>', '<conditionalFormatting sqref="A2">', '<dataValidations count="2">', '<hyperlink ref="A2"', '<ignoredError sqref="A2"']) expect(withAll).toContain(one)
})
