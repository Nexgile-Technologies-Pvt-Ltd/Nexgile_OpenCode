/** The results of formulas, for whoever looks into a workbook without Excel. What Excel and LibreOffice show stands beside each of them. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { excelFile } from '../blank.ts'
import { FUNCTIONS } from '../excel-functions.ts'
import { type Around, type Held, resultsOf } from '../excel-results.ts'
import { decimal, fields, fill, list, partsOf, text, WRITING } from './office.ts'

type Sheet = Record<string, Held>
const cell = (at: string, held: Held) => ({ column: at.charCodeAt(0) - 64, row: Number(at.slice(1)), ...(typeof held === 'string' && held.startsWith('=') ? { formula: held.slice(1) } : { held }) })
/** By the address of its cell. A formula that has no result is not there. */
function work(first: Sheet, others: Record<string, Sheet> = {}, around: Around = {}, hidden: readonly number[] = []): Record<string, Held> {
  const sheets = [['Data', first] as const, ...Object.entries(others)].map(([name, cells]) => ({ name, cells: Object.entries(cells).map(([at, held]) => cell(at, held)), ...(name === 'Data' && { hidden: new Set(hidden) }) }))
  return Object.fromEntries([...resultsOf(sheets, around)[0]!].map(([{ row, column }, result]) => [`${String.fromCharCode(64 + column)}${row}`, result]))
}
const VALUES: Sheet = { A1: 10, A2: 2.5, A3: -4, A4: null, A5: 'ten', A6: true, B1: 3, B2: 0.1, B3: 0.2, B4: 'Köln', B5: 'KÖLN' }
const one = (formula: string, more: Record<string, Sheet> = {}, around: Around = {}): Held | undefined => work({ ...VALUES, H1: `=${formula}` }, more, around).H1

describe('a result', () => {
  test.each<[string, Held]>([
    ['1+2*3', 7], ['(1+2)*3', 9], ['2^3^2', 64], ['-2^2', 4], ['10%', 0.1], ['200%%', 0.02], ['1.5e2+.5', 150.5], ['--3', 3], ['+A1', 10], ['A1 - B1', 7], ['$A$1*B$1', 30],
    // an empty cell is nothing, and true is one
    ['A4+1', 1], ['A6+1', 2], ['A4', 0], ['A4&"x"', 'x'], ['A6&""', 'TRUE'], ['A1&" of "&A2', '10 of 2.5'], ['"say ""hi"""', 'say "hi"'],
    ['A1>A2', true], ['A1=10', true], ['A1<>10', false], ['A2<=2.5', true], ['A4=0', true], ['A4=""', true], ['B4=B5', true], ['A5=A1', false], ['1=1=TRUE', true],
    ['SUM(A1:A6)', 8.5], ['SUM(A1:B2,1)', 16.6], ['SUM(B2:B1)', 3.1], ['PRODUCT(A1:A3)', -100], ['SUMPRODUCT(A1:A3,B1:B3)', 29.45], ['AVERAGE(A1:A5)', 17 / 6], ['MIN(A1:A6)', -4], ['MAX(A1:A6,99)', 99], ['MIN(A4:A5)', 0], ['MAX(A4)', 0],
    ['COUNT(A1:A6)', 3], ['COUNTA(A1:A6)', 5], ['ABS(A3)', 4], ['ROUND(2.675,2)', 2.68], ['ROUND(-2.5,0)', -3], ['ROUND(1234.5,-2)', 1200], ['ROUNDUP(1.01,1)', 1.1], ['ROUNDDOWN(-1.99,0)', -1],
    ['IF(A1>5,"many","few")', 'many'], ['IF(A1<5,1)', false], ['if(true,sum(a1:a2),0)', 12.5], ['IF(A1<5,NOW(),A2)', 2.5], ['AND(A1>5,A2>5)', false], ['OR(A1>5,A2>5)', true], ['NOT(A6)', false],
    // whole columns and rows, as far as something stands in them
    ['SUM(A:A)', 8.5], ['SUM($A:$B)', 11.8], ['SUM(2:3)', -1.2], ['COUNTA(B:B)', 5], ['SUM(Z:Z)', 0], ['SUMIF(A:A,">0",B:B)', 3.1],
    ['COUNTIF(A1:A6,">0")', 2], ['COUNTIF(A1:A6,10)', 1], ['COUNTIF(A1:A6,"<>10")', 5], ['COUNTIF(A1:A6,"<>")', 5], ['COUNTIF(B1:B5,"köln")', 2], ['COUNTIF(B1:B5,"k*")', 2], ['COUNTIF(B1:B5,"<>k?ln")', 3], ['COUNTIF(A1:A6,">="&A2)', 2],
    ['COUNTIFS(A1:A3,">0",B1:B3,"<1")', 1], ['SUMIF(A1:A3,">0")', 12.5], ['SUMIF(A1:A3,">0",B1)', 3.1], ['SUMIFS(B1:B3,A1:A3,">0",A1:A3,"<5")', 0.1], ['AVERAGEIF(A1:A3,">0")', 6.25], ['_xlfn.MAXIFS(B1:B3,A1:A3,"<5")', 0.2], ['_xlfn.MINIFS(B1:B3,A1:A3,"<5")', 0.1],
    ['VLOOKUP(2.5,A1:B5,2,FALSE)', 0.1], ['VLOOKUP("TEN",A:B,2,0)', 'KÖLN'], ['HLOOKUP(3,A1:B3,2,FALSE)', 0.1], ['MATCH("ten",A1:A6,0)', 5], ['INDEX(B1:B5,MATCH(-4,A1:A5,0))', 0.2], ['INDEX(A1:B5,2,2)', 0.1], ['INDEX(A1:B1,2)', 3],
    ['IFERROR(A1/0,"none")', 'none'], ['IFERROR(A1/A4,0)', 0], ['IFERROR(A1,0)', 10], ['IFERROR(VLOOKUP("nix",A1:B5,2,FALSE),"-")', '-'], ['IFERROR(#REF!,1)', 1], ['_xlfn.IFNA(MATCH(99,A1:A5,0),0)', 0], ['IFERROR(AVERAGE(A4),"no")', 'no'],
    ['_xlfn.IFS(A1<5,"few",A1>5,"many")', 'many'], ['CHOOSE(2,1/0,"b")', 'b'], ['ROW()', 1], ['COLUMN()', 8], ['ROW(B5)-1', 4], ['ROWS(A1:B5)', 5], ['COLUMNS(A1:B5)', 2],
    ['MEDIAN(A1:A3)', 2.5], ['MEDIAN(1,2,3,4)', 2.5], ['LARGE(A1:A5,2)', 2.5], ['SMALL(A1:A5,1)', -4], ['INT(-2.5)', -3], ['MOD(-10,3)', 2], ['MOD(5.5,2)', 1.5], ['SQRT(16)', 4], ['POWER(2,10)', 1024], ['SIGN(A3)', -1],
    ['ISBLANK(A4)', true], ['ISNUMBER(A5)', false], ['ISTEXT(A5)', true], ['COUNTBLANK(A1:A6)', 1],
    ['LEN("four")', 4], ['TRIM("  a   b ")', 'a b'], ['UPPER("é a")', 'É A'],
    ['LOWER("ÄB")', 'äb'], ['LEFT("abc",2)', 'ab'], ['LEFT("abc")', 'a'], ['RIGHT("abc",2)', 'bc'], ['RIGHT("abc",0)', ''], ['MID("abcdef",2,3)', 'bcd'], ['REPT("ab",2)', 'abab'], ['SUBSTITUTE("a$a","a","$&")', '$&$$&'],
    ['CONCATENATE("a",A1,A6)', 'a10TRUE'], ['_xlfn.CONCAT(A1:B1,"x")', '103x'], ['_xlfn.TEXTJOIN(", ",TRUE,A4:A5,"z")', 'ten, z'], ['_xlfn.TEXTJOIN("-",FALSE,A4:A5)', '-ten'],
    ['DATE(2027,1,31)', 46_418], ['DATE(2027,13,1)', 46_753], ['DATE(2027,3,0)', 46_446], ['YEAR(46418)', 2027], ['MONTH(46418.9)', 1], ['DAY(46418)', 31], ['WEEKDAY(46418)', 1], ['WEEKDAY(46418,2)', 7],
    ['EDATE(46418,1)', 46_446], ['EOMONTH(46418,-11)', 46_081], ['_xlfn.DAYS(46418,46400.5)', 18],
    // what is left of two almost equal numbers is nothing
    ['B2+B3-0.3', 0], ['1-0.9-0.1', 0],
  ])('=%s is %p', (formula, result) => {
    const found = one(formula)
    if (typeof result === 'number') expect(found as number).toBeCloseTo(result, 12)
    else expect(found).toBe(result)
  })

  test.each([
    'TODAY()', 'VLOOKUP(A1,A1:B3,2)', 'Total*2', 'SUM(Lines[Price])', 'SUM([1]Data!A1)', '{1,2}', 'A1:A3', 'A1:A3*2', 'Other!A1', '#REF!+1', '', '1+', '(1', 'SUM(1', 'SUM(1))', '1 2', 'A1048577x', 'ROUND(1)', 'ROUND(1,0.5)', 'IF(A1)',
    // a near value in a table that has an order, a rule that means something else in another language, and what versions of Excel do not agree in
    'VLOOKUP(10,A1:B3,2,TRUE)', 'MATCH(3,A1:A3)', 'COUNTIF(A1:A6,"1/2")', 'COUNTIF(A1:A6,"1,5")', 'COUNTIF(A1:A6,">a")', 'COUNTIF(A1:A6,"")', 'COUNTIF(B:B,"<>1")', 'COUNTIF(A1:A6,TRUE)', 'UPPER("ß")', 'LEN("😀")', 'LEFT("😀",1)', 'INT(4.1*100)', '0^0', 'DATE(27,1,1)', 'YEAR(5)',
    'VLOOKUP("nix",A1:B5,2,FALSE)', 'INDEX(A1:B5,9,1)', 'INDEX(A1:B5,0,1)', 'COUNTIFS(A1:A3,1,B1:B2,1)', 'SUMIFS(A1:A2,B1:B3,1)', 'CHOOSE(3,1,2)', '_xlfn.IFS(FALSE,1)', '_xlfn.IFNA(1/0,1)', 'SQRT(-1)', 'IFERROR(NOW(),1)', 'IFERROR(A5+1,1)', 'AGGREGATE(9,5,A1:A3)', 'ROW(A1:A3)', 'XLOOKUP(1,A1:A3,B1:B3)',
    // Excel shows an error, or something that its language decides
    'A1/0', 'A1/A4', 'A5+1', '-A5', 'AVERAGE(A4:A5)', 'AVERAGE(A4)=1', 'SUM("ten")', '10^400', 'B4<B5', 'SUMPRODUCT(A1:A3,B1:B2)', '1/3&""',
  ])('=%s has none', (formula) => expect(one(formula)).toBeUndefined())

  test('needs those of others, whatever stands first, and one without a result takes it from those that need it', () => {
    expect(work({ A1: '=A2*2', A2: '=A3+1', A3: 4, A4: '=SUM(A1:A3)', A5: '=TODAY()', A6: '=A5+1', A7: '=IF(TRUE,A1,A6)', A8: '=SUM(A1:A6)' })).toEqual({ A1: 10, A2: 5, A4: 19, A7: 10 })
  })

  test('takes the columns of a table by their names, in its own row too', () => {
    const table = { name: 'Lines', sheet: 'Data', from: [1, 1], to: [5, 3], hasHead: true, hasTotals: true, columns: ['Part', 'Price [EUR]', 'Sum'] } as const
    const cells: Sheet = { A1: 'Part', B1: 'Price [EUR]', C1: 'Sum', A2: 'a', B2: 2, A3: 'b', B3: 3, A4: 'c', B4: 5, A5: 'Total' }
    const row = "=Lines[[#This Row],[Price '[EUR']]]*2"
    const at = (formula: string) => work({ ...cells, C2: row, C3: row, C4: row, C5: '=SUBTOTAL(109,Lines[Sum])', H9: `=${formula}` }, {}, { tables: [table] })
    expect(at('1')).toMatchObject({ C2: 4, C3: 6, C4: 10, C5: 20 })
    expect(([
      'SUM(Lines[Sum])', 'lines[[#totals],[sum]]', 'SUM(Lines)', 'SUM(Lines[])', 'SUM(Lines[#All])', 'SUM(Lines[#Data])', 'SUM(Lines[[#Data],[#Totals],[Sum]])', "SUM(Lines[[Price '[EUR']]:[Sum]])", 'Lines[[#Headers],[Part]]', 'ROWS(Lines)', 'INDEX(Lines[Part],2)', 'VLOOKUP("B",Lines,3,FALSE)',
    ]).map((formula) => at(formula).H9)).toEqual([20, 20, 30, 30, 50, 30, 40, 30, 'Part', 3, 'b', 6])
    for (const formula of ['Lines[Sum]', 'SUM(Lines[Nothing])', 'SUM(Others[Sum])', row.slice(1), 'SUM(Lines[[Part],[Sum]])', 'SUM(Lines[Sum)']) expect(at(formula).H9).toBeUndefined()
  })

  test('of a total leaves out the totals in between, and is not there when rows are hidden', () => {
    const cells: Sheet = { A1: 1, A2: 2, A3: '=SUBTOTAL(9,A1:A2)', A4: 4, A5: '=SUBTOTAL(9,A4)+0', A6: '=SUBTOTAL(9,A1:A5)', A7: '=SUBTOTAL(101,A1:A5)', A8: '=SUBTOTAL(3,A1:A5)', A9: '=SUBTOTAL(7,A1:A5)', B1: '=SUM(A1:A5)', B2: '=SUBTOTAL(9,1)' }
    expect(work(cells)).toEqual({ A3: 3, A5: 4, A6: 7, A7: 7 / 3, A8: 3, B1: 14 })
    // a filter hides them, and some totals leave out all hidden ones
    expect(work(cells, {}, {}, [4])).toEqual({ A3: 3 })
  })

  test('takes names that mean the same everywhere, and those of its own sheet first', () => {
    const names = [
      { name: 'Vat', sheet: null, formula: '0.19' }, { name: 'Vat', sheet: 'Data', formula: '0.07' }, { name: 'Prices', sheet: null, formula: 'Data!$A$1:$A$3' }, { name: 'All', sheet: null, formula: "'It''s two'!$A:$A" }, { name: 'Greeting', sheet: null, formula: '"Hello"' },
      { name: 'Left', sheet: null, formula: 'Data!A1' }, { name: 'Sums', sheet: null, formula: 'SUM(Data!$A$1:$A$3)' }, { name: 'Theirs', sheet: "It's two", formula: '5' },
    ]
    const others = { "It's two": { A1: 7, A2: 1 } }
    const at = (formula: string) => one(formula, others, { names })
    expect(['100*(1+Vat)', 'SUM(prices)', 'SUM(All)', 'Greeting&"!"', "'It''s two'!Theirs"].map(at)).toEqual([107, 8.5, 8, 'Hello!', 5])
    // where a name without a $ leads depends on the cell that uses it
    expect(['Left', 'Sums', 'Theirs', 'Nobody', 'Prices'].map(at)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  test('has no days in a workbook that counts them from 1904', () => {
    expect([one('YEAR(46418)', {}, { isFrom1904: true }), one('1+1', {}, { isFrom1904: true })]).toEqual([undefined, 2])
  })

  test('comes from another sheet too, whatever its name is', () => {
    const others = { "It's two": { A1: 7, A2: '=A1+Data!A1' }, Über: { A1: 1 } }
    expect([one("'It''s two'!A1", others), one("'it''s TWO'!A2", others), one("SUM('It''s two'!A1:A2)", others), one('Über!A1+1', others)]).toEqual([7, 17, 24, 2])
  })

  test('is not there for cells that need each other, and nobody waits for it', () => {
    expect(work({ A1: '=B1+1', B1: '=A1+1', C1: '=C1', D1: '=1+1' })).toEqual({ D1: 2 })
  })

  test('is there for a long way of cells, from above and from below', () => {
    const [down, up]: [Sheet, Sheet] = [{ A1: 1 }, { A5000: 1 }]
    for (let row = 2; row <= 5_000; row++) down[`A${row}`] = `=A${row - 1}+1`
    for (let row = 1; row < 5_000; row++) up[`A${row}`] = `=A${row + 1}+1`
    expect([work(down).A5000, Object.keys(work(down)).length, work(up).A1]).toEqual([5_000, 4_999, 5_000])
  })

  test('of a long column of cents is the amount, and not a little less', () => {
    const cells: Sheet = { B1: '=SUM(A1:A5000)', B2: '=SUMPRODUCT(A1:A5000)', B3: '=AVERAGE(A1:A5000)', C1: '=SUM(D1:D3)', D1: 1e308, D2: 1e308, D3: 1, C2: '=SUM(E1:E3)', E1: 1, E2: 1e20, E3: -1e20 }
    for (let row = 1; row <= 5_000; row++) cells[`A${row}`] = 0.99
    // a number that is larger than Excel knows is none
    expect(work(cells)).toEqual({ B1: 4950, B2: 4950, B3: 0.99, C2: 1 })
  })

  test('of a workbook that nobody could work out in time is left out, and the others are there', () => {
    const cells: Sheet = {}
    for (let row = 1; row <= 9_000; row++) Object.assign(cells, { [`A${row}`]: row, [`B${row}`]: `=SUM(A$1:A${row})` })
    const begun = performance.now()
    const all = work(cells)
    expect([all.B1, all.B1000, Object.hasOwn(all, 'B9000')]).toEqual([1, 500_500, false])
    expect(performance.now() - begun).toBeLessThan(5_000)
  })

  test('of a sum by a rule in each row is there for 1,000 rows, and for 20,000 nobody waits', () => {
    const rows = (count: number): Sheet => Object.fromEntries(Array.from({ length: count }, (_, index): Array<[string, Held]> => [[`A${index + 1}`, `Part ${index % 100}`], [`B${index + 1}`, 2], [`C${index + 1}`, `=SUMIF(A:A,A${index + 1},B:B)`]]).flat())
    const few = work(rows(1_000))
    expect([few.C1, few.C1000, Object.keys(few).length]).toEqual([20, 20, 1_000])
    const begun = performance.now()
    expect(Object.keys(work(rows(20_000))).length).toBeLessThan(20_000)
    expect(performance.now() - begun).toBeLessThan(5_000)
  })
})

test('a filled workbook has the results in its cells, and Excel works them out again', () => {
  const template = excelFile([{ name: 'Lines', rows:
    '<row r="1"><c r="A1" t="inlineStr"><is><t>{{#lines}}{{part}}</t></is></c><c r="B1" t="inlineStr"><is><t>{{pieces}}</t></is></c><c r="C1" t="inlineStr"><is><t>{{price}}{{/lines}}</t></is></c><c r="D1" s="1"><f>B1*C1</f><v>99</v></c><c r="E1"><f>A1&amp;" &lt;b&gt;"</f></c></row>'
    + '<row r="2"><c r="D2"><f>SUM(D1)</f><v>99</v></c><c r="E2"><f>D2&gt;20</f></c><c r="F2"><f>TODAY()</f><v>1</v></c><c r="G2"><f t="array" ref="G2">SUM(B1*C1)</f><v>1</v></c></row>' }])
  const type = fields({ lines: list(fields({ part: text, pieces: decimal, price: decimal })) })
  const file = fill('xlsx', template, { lines: [{ part: 'P-1', pieces: '3', price: '2.50' }, { part: 'P <2>', pieces: '4', price: '10.25' }] }, type, WRITING)
  const parts = partsOf(file)
  const sheet = Object.entries(parts).find(([name]) => name.includes('worksheets/'))![1]
  const at = (address: string) => new RegExp(`<c r="${address}"[^>]*?(?:/>|>.*?</c>)`).exec(sheet)?.[0]
  expect(['D1', 'D2', 'D3', 'E1', 'E2', 'E3', 'F3'].map(at)).toMatchInlineSnapshot(`
    [
      "<c r="D1" s="1"><f>B1*C1</f><v>7.5</v></c>",
      "<c r="D2" s="1"><f>B2*C2</f><v>41</v></c>",
      "<c r="D3"><f>SUM(D1:D2)</f><v>48.5</v></c>",
      "<c r="E1" t="str"><f>A1&amp;&quot; &lt;b&gt;&quot;</f><v>P-1 &lt;b&gt;</v></c>",
      "<c r="E2" t="str"><f>A2&amp;&quot; &lt;b&gt;&quot;</f><v>P &lt;2&gt; &lt;b&gt;</v></c>",
      "<c r="E3" t="b"><f>D3&gt;20</f><v>1</v></c>",
      "<c r="F3"><f>TODAY()</f></c>",
    ]
  `)
  expect(at('G3')).not.toContain('<v>')
  expect(Object.values(parts).join('')).toContain('fullCalcOnLoad="1"')
})

test('a filled workbook shows the total of a table, and what its names, its errors and its hidden rows say', () => {
  const words = (at: string, text: string) => `<c r="${at}" t="inlineStr"><is><t>${text}</t></is></c>`
  const formula = (at: string, text: string) => `<c r="${at}"><f>${text}</f><v>1</v></c>`
  const template = excelFile([
    { name: 'Offer', rows: `<row r="1">${words('A1', 'Part')}${words('B1', '{{year}}')}${words('C1', 'Sum')}</row>`
      + `<row r="2">${words('A2', '{{#lines}}{{part}}')}${words('B2', '{{pieces}}{{/lines}}')}${formula('C2', 'Lines[[#This Row],[2027]]*Price')}</row>`
      + `<row r="3">${words('A3', 'Total')}${formula('C3', 'SUBTOTAL(109,Lines[Sum])')}</row>`
      + `<row r="4">${formula('A4', 'Lines[[#Totals],[Sum]]&amp;" EUR"')}${formula('B4', 'IFERROR(C4,"none")')}<c r="C4" t="e"><v>#N/A</v></c>${formula('D4', 'SUM(C2:C4)')}</row>` },
    { name: 'Hidden', rows: `<row r="1"><c r="A1"><v>1</v></c>${formula('B1', 'SUBTOTAL(109,A1:A2)')}${formula('C1', 'SUM(A1:A2)')}</row><row r="2" hidden="1"><c r="A2"><v>2</v></c></row>` },
  ], '<definedName name="Price">2.5</definedName>')
  template.add('xl/tables/table1.xml', '<table id="1" name="Lines" displayName="Lines" ref="A1:C3" totalsRowCount="1"><autoFilter ref="A1:C2"/><tableColumns count="3"><tableColumn id="1" name="Part"/><tableColumn id="2" name="{{year}}"/><tableColumn id="3" name="Sum"/></tableColumns></table>', { type: 'spreadsheetml.table+xml', kind: 'table', of: 'xl/worksheets/sheet1.xml' })
  const type = fields({ year: text, lines: list(fields({ part: text, pieces: decimal })) })
  const parts = partsOf(fill('xlsx', template, { year: '2027', lines: [{ part: 'a', pieces: '2' }, { part: 'b', pieces: '4' }, { part: 'c', pieces: '6' }] }, type, WRITING))
  const shown = (sheet: number): Record<string, string | undefined> => Object.fromEntries([...parts[`xl/worksheets/sheet${sheet}.xml`]!.matchAll(/<c r="([A-Z]\d+)"[^>]*><f>[^<]*<\/f>(?:<v>([^<]*)<\/v>)?<\/c>/g)].map(([, at, value]) => [at, value]))
  // the cell with the error is an error in the sum too
  expect(shown(1)).toEqual({ C2: '5', C3: '10', C4: '15', C5: '30', A6: '30 EUR', B6: 'none', D6: undefined })
  expect(shown(2)).toEqual({ B1: undefined, C1: '3' })
})

test('the guide names each function whose result is known, and no other', () => {
  const guide = readFileSync(join(import.meta.dir, '../../../../../docs/agents/written-files.md'), 'utf8')
  const [table] = /\| For \| Functions \|[\s\S]*?\n\n/.exec(guide)!
  const ofTheirOwn = ['SUBTOTAL', 'IF', 'IFS', 'IFERROR', 'IFNA', 'CHOOSE', 'AND', 'OR', 'ROW', 'COLUMN']
  expect([...table.matchAll(/`([A-Z]+)`/g)].map(([, name]) => name!).sort()).toEqual([...Object.keys(FUNCTIONS), ...ofTheirOwn].sort())
})
