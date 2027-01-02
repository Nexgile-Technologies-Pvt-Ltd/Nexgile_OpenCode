/** Charts in PowerPoint, Word and Excel (`office-charts.ts`): the numbers that a chart was drawn from are its text. */
import { describe, expect, test } from 'bun:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { convertDocx } from '../docx.ts'
import { chartsWithoutNumbers } from '../office-charts.ts'
import { convertPptx } from '../pptx.ts'
import { convertXlsx } from '../xlsx.ts'
import { ZipParts } from '../zip-parts.ts'
import { axis, chart, names, newerChart, numbers, series, sheetWithCharts, slideWithCharts, wordWithChart } from '../testing/chart-file.ts'

const REGIONS = names(['North', 'South'])
const FEES = chart({ barChart: series('2026', { cat: REGIONS, val: numbers([1200.5, 3]) }) }, { text: 'Fees by region' })
/** The text of a slide with these charts, below its title. */
const onSlide = (...charts: string[]) => convertPptx(slideWithCharts(...charts)).markdown.replace('## Slide 1: Results', '').trim()
const tableOf = (...lines: string[]) => lines.map((line) => `| ${line} |`).join('\n')
const without = (bytes: Uint8Array) => chartsWithoutNumbers(bytes, new ZipParts(bytes).names)
/** The file with another text in one of its parts. */
const changed = (bytes: Uint8Array, path: string, change: (text: string) => string) => {
  const parts = unzipSync(bytes)
  return zipSync({ ...parts, [path]: strToU8(change(strFromU8(parts[path]!))) })
}

describe('a chart on a slide', () => {
  test('is its title and the table of its numbers, as they are shown', () => {
    const text = onSlide(chart(
      { barChart: series('2025', { cat: REGIONS, val: numbers([1200.5, null], '#,##0.00') }) + series('2026', { cat: REGIONS, val: numbers([0.25, '#N/A'], '0%') }) },
      { text: 'Fees & ports', axes: axis('cat', 'b', 'Region') + axis('val', 'l', 'EUR thousand') },
    ))
    expect(text).toBe(`Chart "Fees & ports" (bars; EUR thousand):\n\n${tableOf('Region | 2025 | 2026', '--- | --- | ---', 'North | 1,200.50 | 25%', 'South |  | #N/A')}`)
  })

  test('a chart of bars and lines, with an axis on each side', () => {
    const text = onSlide(chart(
      { barChart: series('Trips', { cat: REGIONS, val: numbers([1, 2]) }), lineChart: series('Share', { cat: REGIONS, val: numbers([0.5, 1], '0%') }) },
      { axes: axis('cat', 'b') + axis('val', 'l', 'Trips') + axis('val', 'r', 'Share') + axis('cat', 'b', 'Not shown', '<c:delete val="1"/>') },
    ))
    expect(text).toBe(`Chart (bars and lines; Trips, Share):\n\n${tableOf(' | Trips | Share', '--- | --- | ---', 'North | 1 | 50%', 'South | 2 | 100%')}`)
  })

  test('names in two rows: the outer one counts until the next, and begins the inner ones anew', () => {
    const level = (...points: Array<[number, string]>) => `<c:lvl>${points.map(([place, name]) => `<c:pt idx="${place}"><c:v>${name}</c:v></c:pt>`).join('')}</c:lvl>`
    const rows = `<c:multiLvlStrRef><c:f>A</c:f><c:multiLvlStrCache><c:ptCount val="4"/>${level([0, 'Jan'], [1, 'Feb'], [2, 'Jan'])}${level([0, 'Q1'])}${level([0, '2025'], [2, '2026'])}</c:multiLvlStrCache></c:multiLvlStrRef>`
    const text = onSlide(chart({ barChart: series('Trips', { cat: rows, val: numbers([1, 2, 3, 4]) }) }))
    expect(text).toEndWith(tableOf('2025, Q1, Jan | 1', '2025, Q1, Feb | 2', '2026, Jan | 3', '2026 | 4'))
  })

  test('points and bubbles: each series has places of its own, and the axis below names them', () => {
    const at = (x: number[], y: number[], more = {}) => ({ xVal: numbers(x), yVal: numbers(y), ...more })
    const points = chart({ scatterChart: series('Run 1', at([1.5, 2], [10, 11])) + series('Run 2', at([3], [12])) }, { text: 'Measured', axes: axis('val', 'l', 'Load') + axis('val', 'b', 'Hours') })
    expect(onSlide(points)).toBe(`Chart "Measured" (points; Load):\n\n${tableOf('Hours | Run 1', '--- | ---', '1.5 | 10', '2 | 11')}\n\n${tableOf('Hours | Run 2', '--- | ---', '3 | 12')}`)
    expect(onSlide(chart({ bubbleChart: series('Cities', at([1], [2], { bubbleSize: numbers([30]) })) }))).toEndWith(tableOf(' | Cities | Size', '--- | --- | ---', '1 | 2 | 30'))
  })

  test('series and points without a name are counted, and a day is a day', () => {
    const days = numbers([46_023, 46_054], 'yyyy-mm-dd')
    expect(onSlide(chart({ lineChart: series('', { cat: days, val: numbers([5, 6]) }) }))).toEndWith(tableOf(' | Value', '--- | ---', '2026-01-01 | 5', '2026-02-01 | 6'))
    expect(onSlide(chart({ lineChart: series('', { val: numbers([5]) }) + series('', { val: numbers([6]) }) }))).toEndWith(tableOf(' | Series 1 | Series 2', '--- | --- | ---', '1 | 5 | 6'))
    const in1904 = chart({ lineChart: series('', { cat: numbers([44_561], 'yyyy-mm-dd'), val: numbers([5]) }) }, { more: '<c:date1904 val="1"/>' })
    expect(onSlide(in1904)).toContain('| 2026-01-01 | 5 |')
  })

  test('a format that hides the number on the bar does not hide it here', () => {
    expect(onSlide(chart({ pieChart: series('Share', { cat: REGIONS, val: numbers([5, 0], '0;;;') }) }))).toEndWith(tableOf('North | 5', 'South | 0'))
  })

  test('a long chart is cut, and says so', () => {
    const text = onSlide(chart({ lineChart: series('Load', { val: numbers(Array.from({ length: 1700 }, (_, i) => i)) }) }, { text: 'Long' }))
    expect(text).toStartWith('Chart "Long" (lines), the first 500 of 1,700 points:')
    expect(text).toEndWith('| 500 | 499 |')
  })

  test('the newer kinds, and not the sentence that older programs show in their place', () => {
    const text = onSlide(newerChart('waterfall', 'From plan to result', [['Plan', 'Delay', 'Result']], [1000, -200, 800], { hidden: 'Not shown' }))
    expect(text).toBe(`Chart "From plan to result" (waterfall):\n\n${tableOf(' | Change', '--- | ---', 'Plan | 1,000', 'Delay | \\-200', 'Result | 800')}`)
    expect(onSlide(newerChart('treemap', 'Parts', [['Bolt', 'Nut', 'Oil'], ['Steel', null, 'Other']], [1, 2, 3], { type: 'size' }))).toEndWith(tableOf('Steel, Bolt | 1', 'Steel, Nut | 2', 'Other, Oil | 3'))
  })

  test('one without numbers, one of an unknown kind and a broken one say nothing, and are counted', () => {
    const charts = [chart({ barChart: series('2026', { val: '<c:numRef><c:f>Sheet1!$B$2</c:f></c:numRef>' }) }), chart({ newKind: series('2026', { val: numbers([1]) }) }), '<c:chartSpace', FEES]
    const file = slideWithCharts(...charts)
    expect(convertPptx(file).markdown.match(/Chart /g)).toHaveLength(1)
    expect(without(file)).toBe(3)
  })
})

describe('a chart in a Word file', () => {
  test('stands where it is drawn', async () => {
    expect((await convertDocx(wordWithChart(FEES))).markdown).toBe(`Before it.\n\nChart "Fees by region" (bars):\n\n${tableOf(' | 2026', '--- | ---', 'North | 1200.5', 'South | 3')}\n\nAfter it.`)
  })

  test('two in one group are both read', async () => {
    expect((await convertDocx(changed(wordWithChart(FEES), 'word/document.xml', (text) => text.replace(/<a:graphic .*?<\/a:graphic>/, (one) => `<wpg:wgp xmlns:wpg="urn:group">${one}${one}</wpg:wgp>`)))).markdown.match(/Chart "Fees by region"/g)).toHaveLength(2)
  })

  test('a newer one is its numbers, and not the sentence for older programs', async () => {
    const { markdown } = await convertDocx(wordWithChart(newerChart('funnel', 'Offers', [['Sent', 'Won']], [100, 20])))
    expect(markdown).toContain(tableOf('Sent | 100', 'Won | 20'))
    expect(markdown).not.toContain('available')
  })
})

describe('a chart on a sheet', () => {
  const convert = (...args: Parameters<typeof sheetWithCharts>) => convertXlsx(sheetWithCharts(...args), { maxChars: 1e6 }).markdown
  const drawn = (text: string) => text.split('### Drawn on this sheet\n\n')[1]
  const bars = (cells: string, more: Record<string, string> = {}) => chart({ barChart: series('Fee', { val: numbers([7], 'General', cells), ...more }) }, { text: 'Fees' })

  test('says which cells it shows, because the sheets have the numbers', () => {
    expect(drawn(convert([bars('Fees!$B$2:$B$3', { cat: names(['Kiel'], 'Fees!$A$2:$A$3') })]))).toBe('Chart "Fees" (bars) shows Fee = Fees!$B$2:$B$3 by Fees!$A$2:$A$3')
  })

  test('also in a group, and not one that somebody has hidden', () => {
    const file = sheetWithCharts([bars('Fees!$B$2')])
    const text = (change: (text: string) => string) => convertXlsx(changed(file, 'xl/drawings/drawing1.xml', change), { maxChars: 1e6 }).markdown
    expect(text((all) => all.replace('<xdr:graphicFrame>', '<xdr:grpSp><xdr:graphicFrame>').replace('</xdr:graphicFrame>', '</xdr:graphicFrame></xdr:grpSp>'))).toContain('shows Fee = Fees!$B$2')
    expect(text((all) => all.replace('name="Chart"', 'name="Chart" hidden="1"'))).not.toContain('Chart')
  })

  test('is a table where the numbers stand in another workbook, or nowhere else', () => {
    const table = `Chart "Fees" (bars):\n\n${tableOf(' | Fee', '--- | ---', '1 | 7')}`
    expect(drawn(convert([bars('[1]Rates!$B$2')]))).toBe(table)
    expect(drawn(convert([bars("'C:\\Files\\[old fees.xlsx]Rates 2025'!$B$2")]))).toBe(table)
    expect(drawn(convert([bars('')]))).toBe(table)
    expect(drawn(convert([bars('Orders[Fee]')]))).toStartWith('Chart "Fees" (bars) shows Fee = Orders\\[Fee\\]')
  })

  test('a newer chart names its cells by a hidden name of the workbook', () => {
    const waterfall = newerChart('waterfall', 'Change', [], null, { cells: '_xlchart.v1.0' })
    const text = convert([waterfall], { names: { '_xlchart.v1.0" hidden="1': 'Fees!$B$2:$B$3' } })
    expect(drawn(text)).toBe('Chart "Change" (waterfall) shows Change = Fees!$B$2:$B$3 by Sheet1!$A$2:$A$9')
    expect(text).not.toContain('Named ranges')
  })

  test('a sheet that is only a chart has its own section', () => {
    const links = (type: string, target: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/></Relationships>`
    const files = {
      'xl/_rels/workbook.xml.rels': links('chartsheet', 'chartsheets/sheet1.xml'),
      'xl/chartsheets/sheet1.xml': '<chartsheet/>',
      'xl/chartsheets/_rels/sheet1.xml.rels': links('drawing', '../drawings/drawing1.xml'),
      'xl/worksheets/_rels/sheet1.xml.rels': null,
    }
    const text = convert([bars('Fees!$B$2')], { files, sheets: [{ name: 'Fees', rows: [['Fee'], [7]] }, { name: 'Overview', rows: [], state: 'hidden' }] })
    expect(text).toEndWith('## Hidden sheet: Overview\n\nChart "Fees" (bars) shows Fee = Fees!$B$2')
  })

  test('only one without cells and without numbers is counted', () => {
    expect(without(sheetWithCharts([bars('Fees!$B$2:$B$3'), newerChart('waterfall', 'Change', [], null, { cells: '' })]))).toBe(1)
  })
})
