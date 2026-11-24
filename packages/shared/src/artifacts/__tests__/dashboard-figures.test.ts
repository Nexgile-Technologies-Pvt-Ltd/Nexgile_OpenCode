/**
 * ART-62 (#304): the dashboard check names a figure the person gave that no tile, chart or table
 * shows. A live run (23 Nov 2026) made the shop dashboard without "conversion rate 3.2%", another
 * without "12,480 orders".
 */
import { describe, expect, it } from 'bun:test'
import { checkDashboard, compileDataArtifact, missingRequestFigures, requestFigures } from '../data.ts'

const SHOP = 'Make a dashboard of our online shop for November: 12,480 orders, conversion rate 3.2%, average order $46, refunds 1.1%. Orders per week: 2,900, 3,050, 3,180, 3,350. Sales by category: Shoes 41%, Bags 33%, Hats 26%.'

describe('requestFigures', () => {
  it('reads the figures of a request, as written, once each', () => {
    expect(requestFigures(SHOP).map(f => f.text)).toEqual(['12,480', '3.2%', '$46', '1.1%', '2,900', '3,050', '3,180', '3,350', '41%', '33%', '26%'])
  })

  it('a percentage may be shown as a fraction, a magnitude in full', () => {
    expect(requestFigures('churn 3.2%')[0]!.values).toEqual([3.2, 0.032])
    expect(requestFigures('revenue grew to $2.4M')[0]).toEqual({ text: '$2.4M', values: [2.4, 2_400_000] })
    expect(requestFigures('£18 and €1,200.50')[1]).toEqual({ text: '€1,200.50', values: [1200.5] })
  })

  it('a magnitude written as a word or bn/mn is a magnitude too, so the figure in full counts as shown', () => {
    expect(requestFigures('revenue of $4.5 million')[0]).toEqual({ text: '$4.5 million', values: [4.5, 4_500_000] })
    expect(requestFigures('a budget of 2 billion and 1.2bn and 3mn and 7 thousand').map(f => f.values.at(-1))).toEqual([2_000_000_000, 1_200_000_000, 3_000_000, 7_000])
    const compiled = compileDataArtifact({ title: 'Revenue', tiles: [{ kind: 'kpi', label: 'Revenue', value: '$4,500,000' }], data: { tables: {} } })
    expect(missingRequestFigures('Make a dashboard: revenue of $4.5 million.', compiled)).toEqual([])
  })

  it('leaves out small plain numbers, years and words that only start with a magnitude letter', () => {
    expect(requestFigures('a 6-slide deck for 14 March 2026 over 30 days, 12 months')).toEqual([])
    expect(requestFigures('5 bags and 250 visitors').map(f => f.text)).toEqual(['250'])
  })
})

describe('missingRequestFigures', () => {
  const weekly = { columns: ['week', 'orders'], rows: [['W1', 2900], ['W2', 3050], ['W3', 3180], ['W4', 3350]] }
  const categories = { columns: ['category', 'share'], rows: [['Shoes', 0.41], ['Bags', 0.33], ['Hats', 0.26]] }
  const base = [
    { kind: 'kpi', label: 'Orders', table: 'weekly', column: 'orders', agg: 'sum' },
    { kind: 'kpi', label: 'Average order', value: '$46' },
    { kind: 'kpi', label: 'Refunds', value: 1.1, unit: '%' },
    { kind: 'chart', chart: 'line', title: 'Orders per week', takeaway: 'Up each week.', table: 'weekly', x: 'week', y: ['orders'], xLabel: 'Week', yLabel: 'Orders' },
    { kind: 'chart', chart: 'donut', title: 'Sales by category', takeaway: 'Shoes lead.', table: 'categories', x: 'category', y: ['share'] },
  ]
  const board = (tiles: object[]) => compileDataArtifact({ title: 'Shop', tiles, data: { tables: { weekly, categories } } })

  it('finds the figure left out; a sum a KPI works out, a fraction and a chart point count as shown', () => {
    expect(missingRequestFigures(SHOP, board(base))).toEqual(['3.2%'])
    expect(missingRequestFigures(SHOP, board([...base, { kind: 'kpi', label: 'Conversion', value: '3.2%' }]))).toEqual([])
  })

  it('a figure in a note or takeaway counts too', () => {
    const tiles = [...base.slice(0, 3), { ...base[3]!, takeaway: 'Conversion held at 3.2% all month.' }, base[4]!]
    expect(missingRequestFigures(SHOP, board(tiles))).toEqual([])
  })

  it('checkDashboard reports it as one finding, only with the request', () => {
    const compiled = board(base)
    expect(checkDashboard(compiled).map(f => f.rule)).toEqual([])
    const findings = checkDashboard(compiled, SHOP)
    expect(findings.map(f => f.rule)).toEqual(['figures'])
    expect(findings[0]!.message).toContain('"3.2%"')
  })
})
