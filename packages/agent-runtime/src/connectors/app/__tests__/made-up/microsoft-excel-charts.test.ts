/** Charts of a workbook at the made-up Microsoft 365 (ACT-1): which one is meant, how it looks, its picture, another kind of it, and what puts it back. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const rows = [['Item', 'Plan', 'Real'], ['Rent', 1200, 1200], ['Power', 310.5, 280], ['Travel', 90, 140.25]]
const APRIL = { April: { rows }, Report: { rows: [['Report']] } }
const WITH = { April: { rows, charts: { Costs: { kind: 'ColumnClustered', data: 'A1:C4', title: 'Costs' } } }, Report: { rows: [['Report']] } }
const TWO = { ...WITH, Report: { rows: [], charts: { Costs: { kind: 'Pie', data: 'April!A1:B4' }, Share: { kind: 'Doughnut', data: 'April!A1:B4', title: null } } } }

describe('list-charts', () => {
  test('gives those of all sheets or of one, with title and series', async () => {
    await w.book(TWO)
    expect(await w.out('list-charts', { file })).toEqual([
      { sheet: 'April', chart: 'Costs', title: 'Costs', series: ['Plan', 'Real'] }, { sheet: 'Report', chart: 'Costs', title: 'Chart Title', series: ['Plan'] }, { sheet: 'Report', chart: 'Share', title: '', series: ['Plan'] },
    ])
    expect((await w.out('list-charts', { file, sheet: 'report' })).map(({ chart }: any) => chart)).toEqual(['Costs', 'Share'])
    await w.says('list-charts', { sheet: 'May' }, 'no sheet "May"', 'refused')
    await w.book(APRIL)
    expect(await w.out('list-charts', { file })).toEqual([])
  })
  test('sixty charts: the first fifty in full, the others by name, and it says so', async () => {
    await w.book({ April: { rows, charts: Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`C${at + 1}`, { data: 'A1:B4' }])) } })
    const { output, notes, more } = (await w.done('list-charts', { file })) as any
    expect([output.length, output[49], output[50], more ?? false]).toEqual([60, { sheet: 'April', chart: 'C50', title: 'Chart Title', series: ['Plan'] }, { sheet: 'April', chart: 'C51' }, false])
    expect(JSON.stringify(notes)).toContain('first 50')
  }, 20_000)
})

describe('read-chart-as-picture', () => {
  test('a picture of the wanted width', async () => {
    await w.book(WITH)
    const outcome = (await w.done('read-chart-as-picture', { file, width: 480 })) as any
    expect(outcome.output).toMatchObject({ sheet: 'April', chart: 'Costs', name: 'Costs.png' })
    const [{ mediaType, bytes }] = outcome.files
    const picture = Buffer.from(await new Response(bytes).arrayBuffer())
    expect([mediaType, picture.subarray(1, 4).toString(), picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual(['image/png', 'PNG', 480, 288])
  })
  test('says which one is meant when it is not clear', async () => {
    await w.book(TWO)
    await w.says('read-chart-as-picture', {}, 'There are several charts, so say which one is meant: "Costs", "Costs", "Share"', 'refused')
    await w.says('read-chart-as-picture', { chart: 'Costs' }, 'Several sheets have a chart "Costs", so say in "sheet" which one is meant: "April", "Report"', 'refused')
    await w.says('read-chart-as-picture', { chart: 'Sales' }, 'This workbook has no chart "Sales". It has', 'refused')
    await w.says('read-chart-as-picture', { sheet: 'April', chart: 'Share' }, 'The sheet "April" has no chart "Share". It has "Costs"', 'refused')
    expect((await w.out('read-chart-as-picture', { file, sheet: 'Report', chart: 'share' })).chart).toBe('Share')
    await w.book(APRIL)
    await w.says('read-chart-as-picture', {}, 'This workbook has no chart', 'refused')
  })
  test('a name that no file can have', async () => {
    await w.book({ April: { rows, charts: { 'Plan/Real: "Q1"?': { data: 'A1:C4' }, '***': { data: 'A1:C4' } } } })
    expect((await w.out('read-chart-as-picture', { file, chart: 'Plan/Real: "Q1"?' })).name).toBe('Plan Real Q1.png')
    expect((await w.out('read-chart-as-picture', { file, chart: '***' })).name).toBe('Chart.png')
  })
})

describe('make-chart', () => {
  const KINDS = { columns: 'ColumnClustered', stacked_columns: 'ColumnStacked', share_columns: 'ColumnStacked100', bars: 'BarClustered', stacked_bars: 'BarStacked', share_bars: 'BarStacked100', line: 'Line', line_with_points: 'LineMarkers', area: 'Area', stacked_area: 'AreaStacked', pie: 'Pie', ring: 'Doughnut', points: 'XYScatter' }
  test('knows each kind that it offers', async () => {
    expect((w.app.actions['make-chart']!.input as any).properties.kind.enum).toEqual(Object.keys(KINDS))
    await w.book(APRIL)
    for (const kind of Object.keys(KINDS)) await w.out('make-chart', { file, range: 'April!A1:C4', kind, name: kind })
    expect(Object.fromEntries(Object.values(await w.charts()).map(({ name, kind }) => [name, kind]))).toEqual(KINDS)
  }, 20_000)
  test('with everything that can be said, on another sheet, and taken back again', async () => {
    await w.book(APRIL)
    const input = { file, range: 'April!A1:C4', kind: 'columns', by: 'rows', sheet: 'Report', place: 'C2:H16', name: 'Costs of April', title: 'Costs <in> "April" & May', legend: 'right', valueAxis: { title: 'EUR', from: '0', to: '1500.5', step: '250' }, categoryAxis: { title: 'Kind of cost' } }
    const { output } = await w.done('make-chart', input)
    expect(output).toEqual({ sheet: 'Report', chart: 'Costs of April' })
    expect(await w.charts()).toEqual({ 'Report, Costs of April': {
      name: 'Costs of April', kind: 'ColumnClustered', source: 'April!A1:C4', by: 'Rows', title: { text: 'Costs <in> "April" & May', visible: true, overlay: false }, legend: { visible: true, position: 'Right', overlay: false },
      value: { least: 0, most: 1500.5, step: 250, title: 'EUR' }, category: { least: null, most: null, step: null, title: 'Kind of cost' }, left: 96, top: 15, width: 288, height: 225, series: {},
    } })
    expect(w.asked.filter((one) => one.endsWith('/createSession'))).toHaveLength(1)
    await w.undone('make-chart', input, output)
    expect(await w.charts()).toEqual({})
    expect(await w.raw('April', 'A1:C4')).toEqual(rows)
  })
  test('no title and no legend, and the name that Excel gives', async () => {
    await w.book(WITH)
    expect(await w.out('make-chart', { file, range: 'April!A1:B4', kind: 'pie', title: '', legend: 'none' })).toEqual({ sheet: 'April', chart: 'Chart 2' })
    expect((await w.charts())['April, Chart 2']).toMatchObject({ kind: 'Pie', title: { visible: false }, legend: { visible: false } })
  })
  test('nothing is made when something is wrong', async () => {
    await w.book({ ...WITH, Closed: { rows, protected: true } })
    const good = { range: 'April!A1:C4', kind: 'columns' }
    await w.says('make-chart', { ...good, range: 'May!A1:B2' }, 'the worksheet "May"', 'refused')
    await w.says('make-chart', { ...good, sheet: 'May' }, 'no sheet "May"')
    await w.says('make-chart', { ...good, range: 'April!A1:?' }, 'April!A1:?')
    await w.says('make-chart', { ...good, place: 'E2' }, '"E2" is no place for a chart')
    await w.says('make-chart', { ...good, place: 'here' }, '"here" is no place for a chart')
    await w.says('make-chart', { ...good, name: 'costs' }, 'has a chart "costs" already')
    await w.says('make-chart', { ...good, valueAxis: { from: 'nothing' } }, '"from" of "valueAxis"')
    await w.says('make-chart', { ...good, valueAxis: { from: '10', to: '10' } }, '"from" of "valueAxis" has to be below "to"')
    await w.says('make-chart', { ...good, valueAxis: { step: '0' } }, '"step" of "valueAxis" has to be above 0')
    await w.says('make-chart', { range: 'April!A1:B4', kind: 'ring', categoryAxis: { title: 'x' } }, 'has no axes')
    await w.says('make-chart', { ...good, sheet: 'Closed' }, 'The sheet "Closed" is protected')
    expect(Object.keys(await w.charts())).toEqual(['April, Costs'])
  })
  test('a colleague makes one at the same moment: nobody guesses which one is ours', async () => {
    await w.book(APRIL)
    const { call, written } = w.callOf('make-chart', { file, range: 'April!A1:C4', kind: 'line' })
    let isLost = false
    w.onTheWay(async ([, url], send) => {
      const answer = await send()
      if (isLost || !url.pathname.endsWith('/charts/add')) return answer
      isLost = true
      throw new TypeError('The line broke.')
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    await w.theirs('POST', 'worksheets/April/charts/add', { type: 'Pie', sourceData: 'April!A1:B4', seriesBy: 'Auto' })
    const again = (await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })) as any
    expect([again.kind, again.message]).toEqual(['not_known', expect.stringContaining('nobody can say which one is from here: "Chart 1", "Chart 2"')])
    expect(Object.keys(await w.charts())).toHaveLength(2)
  })
  test.each([
    ['make-chart', { range: 'April!A1:C4', kind: 'line', title: 'Costs' }, 'April, Chart 1'],
    ['change-chart', { chart: 'Costs', kind: 'line', range: 'April!A1:C4', title: 'Costs' }, 'April, Costs'],
  ] as const)('%s is cut off after the new chart is there: the next call goes on with exactly this one, also when a colleague makes another', async (action, input, wanted) => {
    await w.book(action === 'make-chart' ? APRIL : WITH)
    const before = Object.keys(await w.charts()).length
    const { call, written } = w.callOf(action, { file, ...input })
    let isMade = false
    w.onTheWay(async ([, url], send) => {
      if (isMade) throw new TypeError('The line broke.')
      const answer = await send()
      isMade = url.pathname.endsWith('/charts/add')
      return answer
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    await w.theirs('POST', 'worksheets/April/charts/add', { type: 'Pie', sourceData: 'April!A1:B4', seriesBy: 'Auto' })
    const again = (await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })) as any
    expect(again.kind).toBe('done')
    const charts = await w.charts()
    // one of ours, and the one of the colleague as they made it
    expect(Object.keys(charts)).toHaveLength(before + (action === 'make-chart' ? 2 : 1))
    expect(Object.entries(charts).filter(([, { title }]: any) => title?.text === 'Costs').map(([name]) => name)).toEqual([wanted])
  })
  test('one with a name that somebody gave it is never taken for ours', async () => {
    await w.book(APRIL)
    const { call } = w.callOf('make-chart', { file, range: 'April!A1:C4', kind: 'line', name: 'Costs' })
    const { value } = (await w.theirs('POST', 'worksheets/April/charts/add', { type: 'Pie', sourceData: 'April!A1:B4', seriesBy: 'Auto' })) as any ?? {}
    await w.theirs('PATCH', `worksheets/April/charts/${encodeURIComponent(value?.name ?? 'Chart 1')}`, { name: 'Plan of Mia' })
    // the call before was cut off before it made anything
    expect(((await w.connector.write({ ...call, memory: { ...call.memory!, known: { charts: [] } } })) as any).kind).toBe('done')
    expect(Object.keys(await w.charts()).sort()).toEqual(['April, Costs', 'April, Plan of Mia'])
  })
})

describe('change-chart', () => {
  test('each part of its looks, and back again', async () => {
    await w.book(WITH)
    const before = await w.charts()
    const cases: JsonObject[] = [
      { title: 'Costs in April' }, { title: '' }, { legend: 'top' }, { legend: 'none' }, { valueAxis: { title: 'EUR', from: '0', to: '2000', step: '500' } }, { valueAxis: { to: '2000' } }, { categoryAxis: { title: 'Item' } },
      { series: [{ series: 'real', name: 'Paid' }] }, { place: 'E2:L18' }, { name: 'April' }, { title: 'All', legend: 'corner', name: 'All', series: [{ series: 'Plan', name: 'P' }, { series: 'Real', name: 'R' }], place: 'A20:D30' },
    ]
    for (const wish of cases) {
      const input = { file, chart: 'Costs', ...wish }
      const { output } = (await w.done('change-chart', input)) as any
      expect({ wish, isChanged: JSON.stringify(await w.charts()) !== JSON.stringify(before) }).toEqual({ wish, isChanged: true })
      expect(Object.keys(output.before).sort()).toEqual(Object.keys(wish).map((name) => (name === 'place' ? 'box' : name)).sort())
      await w.undone('change-chart', input, output)
      const after = await w.charts()
      // a series that got its old name back has it as its own name now, and no longer from its cell
      const { series, source, ...others } = after['April, Costs']!
      expect({ wish, after: others }).toEqual({ wish, after: (({ series: _, source: __, ...rest }) => rest)(before['April, Costs']!) } as any)
      expect(source).toBe(wish.series === undefined && Object.keys(series).length === 0 ? 'April!A1:C4' : source)
      expect(Object.values(after['April, Costs']!.series).every((name) => ['Plan', 'Real'].includes(name))).toBe(true)
    }
  }, 30_000)
  test('another kind is a new chart that has everything else of the old one', async () => {
    await w.book(WITH)
    const looks = { title: 'Costs in April', legend: 'left', valueAxis: { title: 'EUR', from: '0' }, categoryAxis: { title: 'Item' }, series: [{ series: 'Real', name: 'Paid' }], place: 'E2:L18' }
    await w.done('change-chart', { file, ...looks })
    const old = (await w.charts())['April, Costs']!
    const input = { file, chart: 'Costs', kind: 'line', was: 'columns', range: 'April!A1:C4' }
    const { output } = (await w.done('change-chart', input)) as any
    expect(output).toEqual({ sheet: 'April', chart: 'Costs', before: { kind: 'columns', range: 'April!A1:C4' } })
    expect(await w.charts()).toEqual({ 'April, Costs': { ...old, kind: 'Line' } })
    await w.undone('change-chart', input, output)
    expect(await w.charts()).toEqual({ 'April, Costs': old })
    // a ring has no axes, and they are not missed
    expect((await w.done('change-chart', { file, kind: 'ring', range: 'April!A1:C4', title: 'Ring', name: 'Ring' })).output).toEqual({ sheet: 'April', chart: 'Ring', before: { title: 'Costs in April', name: 'Costs', lost: true } })
    expect((await w.charts())['April, Ring']).toMatchObject({ kind: 'Doughnut', legend: { position: 'Left' }, title: { text: 'Ring' }, left: old.left, top: old.top })
    expect((await w.done('change-chart', { file, kind: 'columns', range: 'April!A1:C4' })).kind).toBe('done')
    expect(Object.keys(await w.charts())).toEqual(['April, Ring'])
  })
  test('other cells: it says that nobody can put the old ones back', async () => {
    await w.book(WITH)
    const input = { file, range: 'April!A1:B3', by: 'rows' }
    const { output } = (await w.done('change-chart', input)) as any
    expect(output.before).toEqual({ lost: true })
    expect((await w.charts())['April, Costs']).toMatchObject({ source: 'April!A1:B3', by: 'Rows', kind: 'ColumnClustered' })
    expect((await w.undone('change-chart', input, output, 'ask')).message).toContain('nobody can put that back')
  })
  test('says what is wrong before anything is changed', async () => {
    await w.book(TWO)
    const before = await w.charts()
    const at = { sheet: 'April', chart: 'Costs' }
    await w.says('change-chart', at, 'Say what is to change')
    await w.says('change-chart', { title: 'x' }, 'several charts')
    await w.says('change-chart', { ...at, kind: 'line' }, 'Name them in "range"')
    await w.says('change-chart', { ...at, title: 'x', was: 'line' }, '"was" says which kind the chart has now')
    await w.says('change-chart', { ...at, series: [{ series: 'Left', name: 'x' }] }, 'no series "Left". It has "Plan", "Real"')
    await w.says('change-chart', { ...at, series: [{ series: 'Plan', name: 'x' }, { series: 'plan', name: 'y' }] }, 'The series "Plan" is there twice')
    await w.says('change-chart', { sheet: 'Report', chart: 'Costs', name: 'SHARE' }, 'has a chart "SHARE" already')
    await w.says('change-chart', { sheet: 'Report', chart: 'Costs', valueAxis: { from: '1' } }, 'has no axes')
    await w.says('change-chart', { ...at, kind: 'pie', range: 'April!A1:B4', valueAxis: { from: '1' } }, 'has no axes')
    await w.says('change-chart', { ...at, title: 'x', place: 'B2' }, 'no place for a chart')
    expect(await w.charts()).toEqual(before)
    // its name in other letters is no clash with itself
    expect((await w.done('change-chart', { file, ...at, name: 'COSTS' })).output).toEqual({ sheet: 'April', chart: 'COSTS', before: { name: 'Costs' } })
  })
  test('somebody deleted it in the meantime', async () => {
    await w.book(WITH)
    const { call, written } = w.callOf('change-chart', { file, title: 'x', legend: 'top' })
    let isBroken = false
    w.onTheWay(async ([, url, init], send) => {
      isBroken ||= init.method === 'PATCH' && url.pathname.endsWith('/legend')
      if (!isBroken) return send()
      throw new TypeError('The line broke.')
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    await w.theirs('DELETE', 'worksheets/April/charts/Costs')
    const again = (await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })) as any
    expect([again.kind, again.message]).toEqual(['not_known', expect.stringContaining('Somebody has deleted the chart "Costs"')])
  })
})

describe('delete-chart', () => {
  test('shows which one goes, and leaves the cells', async () => {
    await w.book(TWO)
    expect(await w.shown('delete-chart', { file, sheet: 'April', chart: 'costs' })).toEqual({ parts: [{ title: 'April, Costs', text: 'Costs\nPlan, Real' }], facts: [{ kind: 'stands_in', value: file }] })
    expect(await w.out('delete-chart', { file, sheet: 'April', chart: 'costs' })).toEqual({ sheet: 'April', chart: 'Costs' })
    expect(Object.keys(await w.charts())).toEqual(['Report, Costs', 'Report, Share'])
    expect(await w.raw('April', 'A1:C4')).toEqual(rows)
    await w.says('delete-chart', { chart: 'Sales' }, 'no chart "Sales"')
  })
})
