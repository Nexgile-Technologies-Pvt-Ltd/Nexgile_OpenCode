/** Templates of Excel: a cell keeps the kind of its value, and everything that names a row still names the right one after a list was written. */
import { describe, expect, test } from 'bun:test'
import { excelFile, textCell } from '../blank.ts'
import { checkPlaces, readTemplate } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import { mapXml } from '../xml-map.ts'
import type { ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/values.ts'
import { cellsOf, date, decimal, fields, fill, GERMAN, list, money, partsOf, problemsOf, text, time, whole, WRITING, yes } from './office.ts'

/** Rows of cells as a person sees them: a text, a number, or `=` and a formula. `null` is no cell. */
const rows = (all: ReadonlyArray<ReadonlyArray<string | number | null>>, from = 1): string => all.map((cells, index) => {
  const number = from + index
  return cells.length === 0 ? '' : `<row r="${number}" spans="1:9">${cells.map((cell, column) => {
    const at = `${String.fromCharCode(65 + column)}${number}`
    if (cell === null) return ''
    if (typeof cell === 'number') return `<c r="${at}"><v>${cell}</v></c>`
    return cell.startsWith('=') ? `<c r="${at}" t="str"><f>${cell.slice(1).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</f><v>old</v></c>` : textCell(at, cell)
  }).join('')}</row>`
}).join('')
const book = (all: Parameters<typeof rows>[0], more: { head?: string; tail?: string; names?: string } = {}): OfficeFile => excelFile([{ name: 'Lines', rows: rows(all), ...more }], more.names)
const TYPE = fields({ number: text, lines: list(fields({ part: text, pieces: whole, price: money, 'note?': text, serials: list(text) })), none: list(fields({ part: text })), 'remark?': text, isLate: yes, day: date, at: time, weight: decimal, letter: text })
const line = (part: string, pieces: number, price: string, more = {}) => ({ part, pieces, price, serials: [], ...more })
const DATA: Json = { number: '0471', lines: [line('P-1', 3, '10.50'), line('P-2', 5, '2.00', { note: 'late', serials: ['a', 'b'] }), line('P-3', 1, '7.25')], none: [], isLate: true, day: '2026-12-28', at: '2026-12-28T17:30:00Z', weight: '1234567890123456.5', letter: '- a\n- **b**' }
const cells = (all: Parameters<typeof rows>[0], data = DATA, type: ExprType = TYPE, writing = WRITING) => cellsOf(fill('xlsx', book(all), data, type, writing))

describe('a cell with a place', () => {
  test('keeps the kind of its value', () => {
    expect(cells([['{{number}}', '{{isLate}}', '{{day}}', '{{at}}', '{{weight}}']])).toEqual({ A1: '"0471"', B1: 'yes/no 1', C1: '46384', D1: '46384.77083333', E1: '"1234567890123456.5"' })
    expect(cells([['{{#lines}}{{pieces}}', '{{price}}', '{{@number}}{{/lines}}']])).toMatchObject({ A1: '3', B1: '10.50', C1: '1', A3: '1', B3: '7.25', C3: '3' })
  })

  test('with a day or a moment shows one, unless the cell says how', () => {
    const file = book([['{{day}}', '{{at}}']])
    file.write('xl/styles.xml', file.text('xl/styles.xml').replace('<fonts', '<numFmts count="2"><numFmt numFmtId="170" formatCode="dd/mm/yy"/><numFmt numFmtId="171" formatCode="&quot;day&quot; 0"/></numFmts><fonts').replace('</cellXfs>', '<xf numFmtId="170" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="171" fontId="1" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'))
    file.write('xl/worksheets/sheet1.xml', file.text('xl/worksheets/sheet1.xml').replace(/<sheetData>.*<\/sheetData>/, `<sheetData><row r="1">${['A1', 'B1', 'C1', 'D1'].map((at, index) => textCell(at, '{{day}}', [0, 3, 4, 5][index])).join('')}</row></sheetData>`))
    const written = fill('xlsx', file, DATA, TYPE, GERMAN)
    const formats = [...partsOf(written)['xl/styles.xml']!.matchAll(/<xf [^>]*numFmtId="(\d+)"[^>]*xfId/g)].map(([, id]) => id)
    const styles = [...partsOf(written)['xl/worksheets/sheet1.xml']!.matchAll(/<c r="\w+" s="(\d+)"/g)].map(([, style]) => formats[Number(style)])
    // the second says it itself, the third holds an amount of days, and the last one is a text
    expect(styles).toEqual(['14', '170', '14', '49'])
    expect(cellsOf(written)).toEqual({ A1: '46384', B1: '46384', C1: '46384', D1: '"28.12.2026"' })
    expect(partsOf(written)['xl/styles.xml']).toContain('<cellXfs count="8">')
  })

  test('in a workbook that counts from 1904 counts from there, and a day before Excel counts is a text', () => {
    const file = book([['{{day}}']])
    file.write('xl/workbook.xml', file.text('xl/workbook.xml').replace('<sheets>', '<workbookPr date1904="1"/><sheets>'))
    expect(cellsOf(fill('xlsx', file, DATA, TYPE))).toEqual({ A1: '44922' })
    expect(cells([['{{day}}']], { ...(DATA as object), day: '1899-05-01' })).toEqual({ A1: '"1899-05-01"' })
  })

  test.each([
    ['=HYPERLINK("http://x.test","y")'], ['{{number}} {{#lines}}'], ['</t></is></c><c r="Z9"><v>1</v></c>'], ['+1'], ['@SUM(A1)'], ['_x0041_ and _x000D_'],
  ])('with the text %s holds this text', (value) => {
    const written = partsOf(fill('xlsx', book([['{{number}}', 'No. {{number}}']]), { ...(DATA as object), number: value }, TYPE))['xl/worksheets/sheet1.xml']!
    expect(written).not.toContain('<f')
    const read = (at: string) => new RegExp(`<c r="${at}"[^>]*t="inlineStr"><is><t xml:space="preserve">([^<]*)</t></is></c>`).exec(written)?.[1]
    const said = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('_x0', '_x005F_x0')
    expect([read('A1'), read('B1')]).toEqual([said, `No. ${said}`])
  })

  test('between words is a text, in the letters that stood there', () => {
    expect(cells([['No. {{number}} of {{day}}{{#remark}}, {{remark}}{{/remark}}{{^remark}}.{{/remark}}']], DATA, TYPE, GERMAN)).toEqual({ A1: '"No. 0471 of 28.12.2026."' })
    const file = book([['x']])
    const bold = '<rPr><b/></rPr>'
    file.write('xl/worksheets/sheet1.xml', file.text('xl/worksheets/sheet1.xml').replace(/<c r="A1".*?<\/c>/, `<c r="A1" t="inlineStr"><is><r><t>No. {{nu</t></r><r>${bold}<t>mber}} and</t></r><r>${bold}<t xml:space="preserve"> {{day}}</t></r></is></c>`))
    expect(partsOf(fill('xlsx', file, DATA, TYPE))['xl/worksheets/sheet1.xml']).toContain(`<is><r><t xml:space="preserve">No. </t></r><r><t xml:space="preserve">0471</t></r><r>${bold}<t xml:space="preserve"> and</t></r><r>${bold}<t xml:space="preserve"> </t></r><r>${bold}<t xml:space="preserve">2026-12-28</t></r></is>`)
  })

  test('is empty without a value, and the check does not ask for a condition around it', () => {
    expect(cells([['{{#lines}}{{part}}', '{{note}}', '{{#note}}{{note}}{{/note}}{{/lines}}']])).toEqual({ A1: '"P-1"', A2: '"P-2"', B2: '"late"', C2: '"late"', A3: '"P-3"' })
    const places = (cell: string) => checkPlaces(readTemplate('xlsx', book([[cell]]).bytes()).places, TYPE).map(({ code }) => code)
    expect([places('{{remark}}'), places('No. {{remark}}')]).toEqual([[], ['may_be_missing']])
  })

  test('breaks its lines when its text has several, and what somebody wrote freely is lines without letters', () => {
    const written = fill('xlsx', book([['{{free letter}}']]), DATA, TYPE)
    expect(cellsOf(written)).toEqual({ A1: '"• a\\n• b"' })
    expect(partsOf(written)['xl/styles.xml']).toMatch(/<xf [^>]*applyAlignment="1"[^>]*><alignment wrapText="1" vertical="top"\/><\/xf><\/cellXfs>/)
  })

  test('takes no text that is longer than Excel allows', () => {
    expect(readTemplate('xlsx', book([['{{number}}']]).bytes()).fill({ ...(DATA as object), number: 'x'.repeat(32_768) }, TYPE, WRITING)).toEqual({ ok: false, message: 'The text for Lines!A1 has 32,768 characters, and a cell of Excel holds 32,767.' })
  })

  test('of a text that many cells share changes only this one', () => {
    const file = book([])
    file.add('xl/sharedStrings.xml', '<sst count="3" uniqueCount="2"><si><t>{{number}}</t></si><si><r><t>Old </t></r><r><t>text</t></r><rPh sb="0" eb="1"><t>x</t></rPh></si></sst>', { type: 'spreadsheetml.sharedStrings+xml', kind: 'sharedStrings', of: 'xl/workbook.xml' })
    file.write('xl/worksheets/sheet1.xml', file.text('xl/worksheets/sheet1.xml').replace('<sheetData>', '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'))
    const written = fill('xlsx', file, DATA, TYPE)
    expect(cellsOf(written)).toEqual({ A1: '"0471"', B1: '1' })
    // no cell names the text with the place any more, and whoever searches the file does not find it
    expect(partsOf(written)['xl/sharedStrings.xml']).toBe(file.text('xl/sharedStrings.xml').replace('<t>{{number}}</t>', '<t/>'))
  })
})

describe('a list', () => {
  test('repeats its row, and the formulas in it and below it mean the right rows', () => {
    expect(cells([['Part', 'Pieces', 'Price', 'Total', 'Share'], ['{{#lines}}{{part}}', '{{pieces}}', '{{price}}', '=B2*C2', '=D2/D$3', '{{/lines}}'], ['Sum', '=SUM(B2)', null, '=SUM(D2:D2)']])).toEqual({
      A1: '"Part"', B1: '"Pieces"', C1: '"Price"', D1: '"Total"', E1: '"Share"',
      A2: '"P-1"', B2: '3', C2: '10.50', D2: '=B2*C2', E2: '=D2/D$5', A3: '"P-2"', B3: '5', C3: '2.00', D3: '=B3*C3', E3: '=D3/D$5', A4: '"P-3"', B4: '1', C4: '7.25', D4: '=B4*C4', E4: '=D4/D$5',
      A5: '"Sum"', B5: '=SUM(B2:B4)', D5: '=SUM(D2:D4)',
    })
  })

  test('of several rows repeats all of them, also those that are empty, and rows with marks alone go', () => {
    expect(cells([['{{#lines}}'], ['{{part}}'], [], ['{{pieces}}'], ['{{/lines}}'], ['=COUNTA(A1:A5)']])).toEqual({ A1: '"P-1"', A3: '3', A4: '"P-2"', A6: '5', A7: '"P-3"', A9: '1', A10: '=COUNTA(A1:A9)' })
  })

  test('in a list has its own sums', () => {
    expect(cells([['{{#lines}}{{part}}'], ['{{#serials}}{{.}}', '{{@number}}{{/serials}}'], ['=COUNTA(A2)', '{{/lines}}'], ['=SUM(A3)']])).toEqual({
      A1: '"P-1"', A3: '=COUNTA(A2)', A4: '"P-2"', A5: '"a"', B5: '1', A6: '"b"', B6: '2', A7: '=COUNTA(A5:A6)', A8: '"P-3"', A10: '=COUNTA(A9)', A11: '=SUM(A3:A10)',
    })
  })

  test('without an entry leaves one empty row, so that a sum is zero and a table keeps its place', () => {
    expect(cells([['Part'], ['{{#none}}{{part}}', 'pcs', '=A2', '{{/none}}'], ['=SUM(A2)']])).toEqual({ A1: '"Part"', A3: '=SUM(A2)' })
  })

  test('and a condition around rows takes them away, and a formula that needs them stops the file', () => {
    expect(cells([['{{^isLate}}In time{{/isLate}}'], ['{{#remark}}'], ['{{remark}}'], ['{{/remark}}'], ['end']])).toEqual({ A2: '"end"' })
    expect(readTemplate('xlsx', book([['{{#remark}}{{remark}}', '{{/remark}}'], ['=LEN(A1)']]).bytes()).fill(DATA, TYPE, WRITING)).toEqual({ ok: false, message: 'The formula in Lines!A2 names A1, and with these values that row is left out.' })
  })

  test('stops at the last row that Excel has', () => {
    const entries = Array.from({ length: 1_050 }, () => 'x')
    const type = fields({ a: list(text), b: list(text) })
    expect(readTemplate('xlsx', book([['{{#a}}'], ['{{#b}}'], [1], ['{{/b}}'], ['{{/a}}']]).bytes()).fill({ a: entries, b: entries }, type, WRITING)).toMatchObject({ ok: false, message: expect.stringContaining('would have more than 1,048,576 rows') })
  })
})

describe('what stands around the rows', () => {
  const LIST = [['Part', 'Pieces'], ['{{#lines}}{{part}}', '{{pieces}}{{/lines}}'], ['=SUM(B2)'], ['end']]
  const sheet = (more: Parameters<typeof book>[1], all: Parameters<typeof rows>[0] = LIST) => partsOf(fill('xlsx', book(all, more), DATA, TYPE))['xl/worksheets/sheet1.xml']!

  test('moves with them: merged cells, rules, filters, links and breaks', () => {
    const xml = sheet({
      head: '<dimension ref="A1:B4"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/><selection activeCell="B4" sqref="B4:C4"/></sheetView></sheetViews>',
      tail: '<autoFilter ref="A1:B2"/><mergeCells count="3"><mergeCell ref="C2:D2"/><mergeCell ref="A4:B4"/><mergeCell ref="F1:F4"/></mergeCells><conditionalFormatting sqref="B2 B4"><cfRule type="expression" priority="1"><formula>$B2&gt;B$3</formula></cfRule></conditionalFormatting>'
        + '<dataValidations count="1"><dataValidation type="list" sqref="B2"><formula1>$A$4:$A$9</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A2" r:id="rId9"/><hyperlink ref="A4" location="Lines!A1"/></hyperlinks><rowBreaks count="1"><brk id="4" max="9"/></rowBreaks>',
    })
    for (const part of ['<dimension ref="A1:B6"/>', 'topLeftCell="A2"', '<selection activeCell="B6" sqref="B6"/>', '<autoFilter ref="A1:B4"/>', '<mergeCells count="5"><mergeCell ref="C2:D2"/><mergeCell ref="C3:D3"/><mergeCell ref="C4:D4"/><mergeCell ref="A6:B6"/><mergeCell ref="F1:F6"/></mergeCells>',
      '<conditionalFormatting sqref="B2:B4 B6"><cfRule type="expression" priority="1"><formula>$B2&gt;B$5</formula>', '<dataValidation type="list" sqref="B2:B4"><formula1>$A$6:$A$11</formula1>',
      '<hyperlink ref="A2" r:id="rId9"/><hyperlink ref="A3" r:id="rId9"/><hyperlink ref="A4" r:id="rId9"/><hyperlink ref="A6" location="Lines!A1"/>', '<brk id="6" max="9"/>']) expect(xml).toContain(part)
  })

  test('moves in the extensions of newer versions too', () => {
    const xml = sheet({ tail: '<extLst><ext><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule><xm:f>$B2&gt;B$3</xm:f></x14:cfRule><xm:sqref>B2</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>' })
    expect(xml).toContain('<xm:f>$B2&gt;B$5</xm:f></x14:cfRule><xm:sqref>B2:B4</xm:sqref>')
  })

  test('a row finds its height again, unless somebody has set it', () => {
    const file = book([])
    file.write('xl/worksheets/sheet1.xml', file.text('xl/worksheets/sheet1.xml').replace('<sheetData>', `<sheetData>${[' ht="15"', ' ht="30" customHeight="1"'].map((height, index) => `<row r="${index + 1}"${height}>${textCell(`A${index + 1}`, '{{number}}')}</row>`).join('')}<row r="3" ht="15"><c r="A3"><v>1</v></c></row>`))
    expect(partsOf(fill('xlsx', file, DATA, TYPE))['xl/worksheets/sheet1.xml']!.match(/<row [^>]*>/g)).toEqual(['<row r="1">', '<row r="2" ht="30" customHeight="1">', '<row r="3" ht="15">'])
  })

  test('other sheets, names, tables, charts, notes and pivot tables find the rows again', () => {
    const file = excelFile([{ name: "Ada's lines", rows: rows(LIST) }, { name: 'Sum', rows: rows([["=SUM('Ada''s lines'!B2)+A2"], [7]]) }], `<definedName name="Pieces">'Ada''s lines'!$B$2:$B$2</definedName><definedName name="Rate">0.19</definedName>`)
    const add = (name: string, xml: string, type: string, kind: string) => file.add(name, xml, { type, kind, of: 'xl/worksheets/sheet1.xml' })
    add('xl/tables/table1.xml', '<table id="1" ref="A1:B2"><autoFilter ref="A1:B2"/></table>', 'spreadsheetml.table+xml', 'table')
    add('xl/drawings/drawing1.xml', '<xdr:wsDr><xdr:from><xdr:row>3</xdr:row></xdr:from><xdr:to><xdr:row>5</xdr:row></xdr:to></xdr:wsDr>', 'drawing+xml', 'drawing')
    add('xl/comments1.xml', '<comments><comment ref="A4" authorId="0"/></comments>', 'spreadsheetml.comments+xml', 'comments')
    add('xl/drawings/vmlDrawing1.vml', '<xml><x:ClientData><x:Anchor>1, 15, 3, 10, 3, 5, 6, 4</x:Anchor><x:Row>3</x:Row></x:ClientData></xml>', 'vmlDrawing', 'vmlDrawing')
    file.add('xl/charts/chart1.xml', "<c:chartSpace><c:numRef><c:f>'Ada''s lines'!$B$2:$B$2</c:f><c:numCache><c:v>1</c:v></c:numCache></c:numRef></c:chartSpace>", { type: 'drawingml.chart+xml', kind: 'chart', of: 'xl/drawings/drawing1.xml' })
    file.add('xl/pivotCache/pivotCacheDefinition1.xml', '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:B2" sheet="Ada\'s lines"/></cacheSource></pivotCacheDefinition>', { type: 'spreadsheetml.pivotCacheDefinition+xml', kind: 'pivotCacheDefinition', of: 'xl/workbook.xml' })
    file.add('xl/calcChain.xml', '<calcChain><c r="A3" i="1"/></calcChain>', { type: 'spreadsheetml.calcChain+xml', kind: 'calcChain', of: 'xl/workbook.xml' })
    const written = fill('xlsx', file, DATA, TYPE)
    const parts = partsOf(written)
    expect(cellsOf(written, 2)).toEqual({ A1: "=SUM('Ada''s lines'!B2:B4)+A2", A2: '7' })
    expect(parts['xl/workbook.xml']).toContain(`<definedName name="Pieces">'Ada''s lines'!$B$2:$B$4</definedName><definedName name="Rate">0.19</definedName></definedNames><calcPr fullCalcOnLoad="1"/></workbook>`)
    expect(parts['xl/tables/table1.xml']).toBe('<table id="1" ref="A1:B4"><autoFilter ref="A1:B4"/></table>')
    expect(parts['xl/drawings/drawing1.xml']).toBe('<xdr:wsDr><xdr:from><xdr:row>5</xdr:row></xdr:from><xdr:to><xdr:row>7</xdr:row></xdr:to></xdr:wsDr>')
    expect(parts['xl/comments1.xml']).toContain('ref="A6"')
    expect(parts['xl/drawings/vmlDrawing1.vml']).toContain('<x:Anchor>1, 15, 5, 10, 3, 5, 8, 4</x:Anchor><x:Row>5</x:Row>')
    expect(parts['xl/charts/chart1.xml']).toBe("<c:chartSpace><c:numRef><c:f>'Ada''s lines'!$B$2:$B$4</c:f></c:numRef></c:chartSpace>")
    expect(parts['xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<pivotCacheDefinition refreshOnLoad="1"><cacheSource type="worksheet"><worksheetSource ref="A1:B4"')
    // the order in which Excel calculated before
    expect(Object.keys(parts)).not.toContain('xl/calcChain.xml')
    expect(parts['[Content_Types].xml']! + parts['xl/_rels/workbook.xml.rels']!).not.toContain('calcChain')
  })

  test('formulas that share one are written out, and one over several cells keeps them', () => {
    const file = book([])
    const shared = (at: string, inside: string) => `<c r="${at}"><f t="shared" ${inside}</c>`
    file.write('xl/worksheets/sheet1.xml', file.text('xl/worksheets/sheet1.xml').replace('<sheetData>', `<sheetData>${rows([['{{#lines}}{{part}}', '{{pieces}}{{/lines}}']])}<row r="2">${shared('C2', 'ref="C2:C3" si="0">A2*2</f>')}</row><row r="3">${shared('C3', 'si="0"/>')}<c r="D3"><f t="array" ref="D3:D4">A3:A4*2</f></c></row>`))
    const written = fill('xlsx', file, DATA, TYPE)
    expect(cellsOf(written)).toMatchObject({ C4: '=A4*2', C5: '=A5*2', D5: '=A5:A6*2' })
    expect(partsOf(written)['xl/worksheets/sheet1.xml']).toContain('<f t="array" ref="D5:D6">')
  })
})

test('a workbook without places stays as it is, byte for byte in each of its parts', () => {
  const file = book([['x', '=A1&"y"'], [1]])
  expect(partsOf(fill('xlsx', file, DATA, TYPE))).toEqual(partsOf(file.bytes()))
})

test('a text of XML that Excel would read stays well formed, whatever the formula says', () => {
  const xml = partsOf(fill('xlsx', book([['{{number}}'], ['=IF(A1<>"&",A1>1,"")']]), DATA, TYPE))['xl/worksheets/sheet1.xml']!
  expect(mapXml(xml)).not.toBeNull()
  expect(xml).toContain('<f>IF(A1&lt;&gt;&quot;&amp;&quot;,A1&gt;1,&quot;&quot;)</f>')
})

test.each([
  [[['{{#lines}}{{part}}', '{{/lines}}', '{{#none}}', '{{/none}}']], 'Lines!C1 | {{#none}} stands in the same row as the end of {{#lines}}, and a row can be repeated for only one of them. Write one below the other, or on a sheet of its own.'],
  [[['{{#lines}}'], ['{{part}}']], 'Lines!A1 | {{#lines}} has no end. Write {{/lines}} behind the part.'],
  [[['{{part 1}}']], 'Lines!A1 | {{part 1}} is no place. A name has no spaces, only letters a to z, digits and underscores.'],
])('what is wrong is said with its cell: %p', (all, problem) => {
  expect(problemsOf('xlsx', book(all))).toEqual([problem])
})

test('a place in a rule, in a note at a cell, in a formula or in the name of a sheet is said, because nobody fills it', () => {
  const rule = '<dataValidations count="1"><dataValidation type="list" sqref="A1" prompt="{{number}}"><formula1>"a,b"</formula1></dataValidation></dataValidations>'
  expect(problemsOf('xlsx', book([['x']], { tail: rule }))).toEqual(['Lines | {{number}} stands in a rule of the sheet, such as one for a format or for what may be typed, where no place is filled. Write it into a cell, and the name of that cell into the rule.'])
  const noted = book([['x']])
  noted.add('xl/comments1.xml', '<comments><commentList><comment ref="A1"><text><t>{{number}}</t></text></comment></commentList></comments>', { type: 'spreadsheetml.comments+xml', kind: 'comments', of: 'xl/worksheets/sheet1.xml' })
  expect(problemsOf('xlsx', noted)).toEqual([' | {{number}} stands in a part of the file in which no place is filled: a note at a cell. Write it into the text.'])
  expect(problemsOf('xlsx', book([['="No. {{number}}"&B1']]))).toEqual(['Lines!A1 | {{number}} stands in a formula, where no place is filled. Write it into a cell of its own, and the name of that cell into the formula.'])
  expect(problemsOf('xlsx', excelFile([{ name: '{{number}}', rows: rows([['x']]) }]))).toEqual([' | {{number}} stands in the name of a sheet, or in a name that somebody has given to cells, where no place is filled. Give it a name that is always the same.'])
})
