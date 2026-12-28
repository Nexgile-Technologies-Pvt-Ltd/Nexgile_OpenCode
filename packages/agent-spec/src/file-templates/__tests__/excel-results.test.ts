/** The results of formulas, for whoever looks into a workbook without Excel. What Excel and LibreOffice show stands beside each of them. */
import { describe, expect, test } from 'bun:test'
import { excelFile } from '../blank.ts'
import { type Held, resultsOf } from '../excel-results.ts'
import { decimal, fields, fill, list, partsOf, text, WRITING } from './office.ts'

type Sheet = Record<string, Held>
const cell = (at: string, held: Held) => ({ column: at.charCodeAt(0) - 64, row: Number(at.slice(1)), ...(typeof held === 'string' && held.startsWith('=') ? { formula: held.slice(1) } : { held }) })
/** By the address of its cell. A formula that has no result is not there. */
function work(first: Sheet, others: Record<string, Sheet> = {}): Record<string, Held> {
  const sheets = [['Data', first] as const, ...Object.entries(others)].map(([name, cells]) => ({ name, cells: Object.entries(cells).map(([at, held]) => cell(at, held)) }))
  return Object.fromEntries([...resultsOf(sheets)[0]!].map(([{ row, column }, result]) => [`${String.fromCharCode(64 + column)}${row}`, result]))
}
const VALUES: Sheet = { A1: 10, A2: 2.5, A3: -4, A4: null, A5: 'ten', A6: true, B1: 3, B2: 0.1, B3: 0.2, B4: 'Köln', B5: 'KÖLN' }
const one = (formula: string, more: Record<string, Sheet> = {}): Held | undefined => work({ ...VALUES, H1: `=${formula}` }, more).H1

describe('a result', () => {
  test.each<[string, Held]>([
    ['1+2*3', 7], ['(1+2)*3', 9], ['2^3^2', 64], ['-2^2', 4], ['10%', 0.1], ['200%%', 0.02], ['1.5e2+.5', 150.5], ['--3', 3], ['+A1', 10], ['A1 - B1', 7], ['$A$1*B$1', 30],
    // an empty cell is nothing, and true is one
    ['A4+1', 1], ['A6+1', 2], ['A4', 0], ['A4&"x"', 'x'], ['A6&""', 'TRUE'], ['A1&" of "&A2', '10 of 2.5'], ['"say ""hi"""', 'say "hi"'],
    ['A1>A2', true], ['A1=10', true], ['A1<>10', false], ['A2<=2.5', true], ['A4=0', true], ['A4=""', true], ['B4=B5', true], ['A5=A1', false], ['1=1=TRUE', true],
    ['SUM(A1:A6)', 8.5], ['SUM(A1:B2,1)', 16.6], ['SUM(B2:B1)', 3.1], ['PRODUCT(A1:A3)', -100], ['SUMPRODUCT(A1:A3,B1:B3)', 29.45], ['AVERAGE(A1:A5)', 17 / 6], ['MIN(A1:A6)', -4], ['MAX(A1:A6,99)', 99], ['MIN(A4:A5)', 0], ['MAX(A4)', 0],
    ['COUNT(A1:A6)', 3], ['COUNTA(A1:A6)', 5], ['ABS(A3)', 4], ['ROUND(2.675,2)', 2.68], ['ROUND(-2.5,0)', -3], ['ROUND(1234.5,-2)', 1200], ['ROUNDUP(1.01,1)', 1.1], ['ROUNDDOWN(-1.99,0)', -1],
    ['IF(A1>5,"many","few")', 'many'], ['IF(A1<5,1)', false], ['if(true,sum(a1:a2),0)', 12.5], ['IF(A1<5,NOW(),A2)', 2.5], ['AND(A1>5,A2>5)', false], ['OR(A1>5,A2>5)', true], ['NOT(A6)', false],
    // what is left of two almost equal numbers is nothing
    ['B2+B3-0.3', 0], ['1-0.9-0.1', 0],
  ])('=%s is %p', (formula, result) => {
    const found = one(formula)
    if (typeof result === 'number') expect(found as number).toBeCloseTo(result, 12)
    else expect(found).toBe(result)
  })

  test.each([
    'TODAY()', 'VLOOKUP(A1,A1:B3,2)', 'Total*2', 'SUM(Lines[Price])', 'SUM(A:A)', 'SUM([1]Data!A1)', '{1,2}', 'A1:A3', 'A1:A3*2', 'Other!A1', '#REF!+1', '', '1+', '(1', 'SUM(1', 'SUM(1))', '1 2', 'A1048577x', 'ROUND(1)', 'ROUND(1,0.5)', 'IF(A1)',
    // Excel shows an error, or something that its language decides
    'A1/0', 'A1/A4', 'A5+1', '-A5', 'AVERAGE(A4:A5)', 'AVERAGE(A4)=1', 'SUM("ten")', '10^400', 'B4<B5', 'SUMPRODUCT(A1:A3,B1:B2)', '1/3&""',
  ])('=%s has none', (formula) => expect(one(formula)).toBeUndefined())

  test('needs those of others, whatever stands first, and one without a result takes it from those that need it', () => {
    expect(work({ A1: '=A2*2', A2: '=A3+1', A3: 4, A4: '=SUM(A1:A3)', A5: '=TODAY()', A6: '=A5+1', A7: '=IF(TRUE,A1,A6)', A8: '=SUM(A1:A6)' })).toEqual({ A1: 10, A2: 5, A4: 19, A7: 10 })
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
