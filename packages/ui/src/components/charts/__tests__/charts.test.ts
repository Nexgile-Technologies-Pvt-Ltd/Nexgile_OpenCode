import { describe, expect, it } from 'bun:test'
import { CHART_KINDS, ChartSpecError, chartTable, formatChartValue, parseChartSpec, toCsv } from '../chart-spec'
import { chartSvgDocument, renderChartSvg } from '../chart-svg'
import { CHART_MIN_CONTRAST, CHART_PALETTES, CHART_PAPER, chartPalette, contrastOn, paletteProblems } from '../chart-palette'
import { appendSeriesPoints, checkDashboard, compileDataArtifact, dashboardCheckText, dashboardRows, DataArtifactError, storePointLabel } from '../data-artifact'
import { compileCanvasSpec, type ChartElement } from '../../canvas/canvas-spec'
import { chartSpecOfElement, renderFrameSvg } from '../../canvas/canvas-svg'

/** ART-34 (#267): one chart system, the data artifact and the dashboard rules. */

const STYLE = { fontFamily: 'Arial, sans-serif', fontSize: 14, textColor: '#374151', gridColor: '#E5E7EB', palette: CHART_PALETTES.light }

/** The scripted dashboard of the e2e: 3 KPIs, a line chart and a bar chart over one table. */
export const DASHBOARD = {
  title: 'Signups',
  tiles: [
    { kind: 'kpi', label: 'Signups in June', table: 'monthly', column: 'signups', agg: 'last', delta: '+18%', source: 'signups.csv', asOf: '2026-07-01T09:00:00Z' },
    { kind: 'kpi', label: 'Signups this year', table: 'monthly', column: 'signups', agg: 'sum', source: 'signups.csv', asOf: '2026-07-01T09:00:00Z' },
    { kind: 'kpi', label: 'Paid conversion', value: '4.2%', delta: '-0.3 pt' },
    { kind: 'chart', id: 'trend', chart: 'line', title: 'Signups by month', takeaway: 'Up every month since February.', table: 'monthly', x: 'month', y: ['signups'], xLabel: 'Month', yLabel: 'Signups', source: 'signups.csv' },
    { kind: 'chart', id: 'plans', chart: 'bar', title: 'Signups by plan', takeaway: 'Team grows fastest.', table: 'monthly', x: 'month', y: ['free', 'team'], xLabel: 'Month', yLabel: 'Signups' },
    { kind: 'table', title: 'Monthly', table: 'monthly' },
  ],
  data: {
    tables: {
      monthly: {
        columns: ['month', 'signups', 'free', 'team'],
        rows: [['Jan', 120, 100, 20], ['Feb', 110, 90, 20], ['Mar', 150, 115, 35], ['Apr', 190, 140, 50], ['May', 230, 165, 65], ['Jun', 272, 190, 82]],
      },
    },
  },
}

describe('the labels of the x axis', () => {
  const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']
  const drawn = (labels: string[], width: number) => {
    const { svg } = renderChartSvg(parseChartSpec({ kind: 'line', labels, series: [{ name: 'acme', values: labels.map((_, i) => 60 + i) }] }), { x: 0, y: 0, w: width, h: 260 }, STYLE)
    return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]!).filter(text => /[a-z-]/i.test(text))
  }

  it('never lie on one another, whatever the width and the number of days', () => {
    const wrong: string[] = []
    for (const width of [240, 278, 320, 390, 640, 1100]) {
      for (const count of [2, 7, 12, 30, 60, 90, 366]) {
        for (const say of [(day: Date) => day.toISOString().slice(0, 10), (day: Date) => day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })]) {
          const labels = Array.from({ length: count }, (_, at) => say(new Date(Date.UTC(2026, 10, 30 + at))))
          const { svg } = renderChartSvg(parseChartSpec({ kind: 'stacked-bar', labels, series: [{ name: 'acme', values: labels.map(() => 1) }] }), { x: 0, y: 0, w: width, h: 220 }, STYLE)
          const drawn = [...svg.matchAll(/<text x="([\d.]+)"[^>]*text-anchor="middle"[^>]*>([^<]*)</g)].map(([, x, text]) => ({ x: Number(x), text: text! })).filter(({ text }) => /2026|2027|…/.test(text))
          if (drawn.length === 0) wrong.push(`${width} ${count}: no label`)
          // a letter is a little over half as wide as it is high
          for (const [at, { x, text }] of drawn.entries()) if (at > 0 && x - drawn[at - 1]!.x < ((text.length + drawn[at - 1]!.text.length) / 2) * STYLE.fontSize * 0.5) wrong.push(`${width} ${count}: ${drawn[at - 1]!.text} | ${text}`)
        }
      }
    }
    expect(wrong).toEqual([])
  })
  it('in a narrow chart, are fewer whole dates and not six times "2026-1…"', () => {
    expect(drawn(days, 900)).toEqual(days)
    const narrow = drawn(days, 400)
    expect(narrow.length).toBeGreaterThan(1)
    expect(narrow.length).toBeLessThan(days.length)
    for (const label of narrow) expect(days).toContain(label)
  })

  it('are never cut in the middle of a number, which would say another day', () => {
    const dates = Array.from({ length: 12 }, (_, at) => `Dec ${at + 5}, 2026`)
    const wrong: string[] = []
    for (let width = 200; width < 1200; width += 7) {
      for (const label of drawn(dates, width).filter(text => text.startsWith('Dec'))) {
        const said = label.replace('…', '')
        if (!dates.some(one => one.startsWith(said) && !(/\d$/.test(said) && /^\d/.test(one.slice(said.length))))) wrong.push(`${width}: ${label}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('stay cut where they can still be told apart', () => {
    expect(drawn(['Customer service', 'Operations', 'Billing team'], 300)).toHaveLength(3)
  })
})

describe('chart spec', () => {
  it('reads every kind, common spellings, and numbers written as strings', () => {
    for (const kind of CHART_KINDS) expect(parseChartSpec({ kind, values: [1, 2] }).kind).toBe(kind)
    expect(parseChartSpec({ chart: 'doughnut', values: [1] }).kind).toBe('donut')
    expect(parseChartSpec({ type: 'stacked', values: [1] }).kind).toBe('stacked-bar')
    const spec = parseChartSpec({ kind: 'line', labels: ['a'], series: [{ name: 'S', values: ['1,200', 'x'], color: '#abc' }], xLabel: 'Week', yLabel: 'Users', unit: '%' })
    expect(spec.series[0]).toEqual({ name: 'S', values: [1200, 0], color: '#AABBCC' })
    expect(spec.labels).toEqual(['a', '2'])
    expect([spec.xLabel, spec.yLabel, spec.unit]).toEqual(['Week', 'Users', '%'])
  })

  it('refuses a chart without values, naming where', () => {
    expect(() => parseChartSpec({ kind: 'bar' }, 'tiles[2]')).toThrow(new ChartSpecError('a chart needs "series" (or "values")', 'tiles[2]'))
    expect(() => parseChartSpec({ series: [{ name: 'x' }] })).toThrow('chart.series[0]: each series needs a "values" array')
  })

  it('formats values with their unit, and writes CSV that a spreadsheet will not run', () => {
    expect(formatChartValue(1234)).toBe('1234')
    expect(formatChartValue(25_000, 'users')).toBe('25K users')
    expect(formatChartValue(4.25, '%')).toBe('4.25%')
    const table = chartTable(parseChartSpec({ labels: ['a,b', 'c'], series: [{ name: '=SUM(A1)', values: [1, 2] }], xLabel: 'Label' }))
    expect(toCsv(table)).toBe(`Label,'=SUM(A1)\r\n"a,b",1\r\nc,2\r\n`)
    // for a spreadsheet of a region that writes 4,5
    expect(toCsv({ columns: ['Label', 'Users'], rows: [['a', 1.5], ['b', -2]] }, 'semicolon')).toBe('Label;Users\r\na;"1,5"\r\nb;-2\r\n')
  })
})

describe('the chart renderer', () => {
  const box = { x: 0, y: 0, w: 600, h: 300 }

  it('draws each kind flat (no gradients, no 3D) and reports a target per value', () => {
    for (const kind of CHART_KINDS) {
      const spec = parseChartSpec({ kind, labels: ['A', 'B', 'C'], series: [{ name: 'One', values: [3, 5, 2] }, { name: 'Two', values: [1, 2, 4] }], x: [1, 2, 3] })
      const { svg, targets } = renderChartSvg(spec, box, STYLE)
      expect(svg).not.toContain('Gradient')
      expect(svg).not.toContain('filter')
      const expected = kind === 'pie' || kind === 'donut' ? 3 : 6
      expect({ kind, targets: targets.length }).toEqual({ kind, targets: expected })
    }
  })

  it('labels the axes, and a hidden series leaves the drawing and the scale', () => {
    const spec = parseChartSpec({ kind: 'bar', labels: ['A', 'B'], series: [{ name: 'Small', values: [1, 2] }, { name: 'Big', values: [100, 200] }], xLabel: 'Quarter', yLabel: 'Revenue ($K)' })
    const all = renderChartSvg(spec, box, STYLE)
    expect(all.svg).toContain('>Quarter</text>')
    expect(all.svg).toContain('>Revenue ($K)</text>')
    expect(all.svg).toContain('>200</text>')
    const some = renderChartSvg(spec, box, STYLE, { hidden: new Set(['Big']) })
    expect(some.targets.map(t => t.series)).toEqual(['Small', 'Small'])
    expect(some.svg).not.toContain('>200</text>')
  })

  it('stacks bars, negatives down', () => {
    const spec = parseChartSpec({ kind: 'stacked-bar', labels: ['A'], series: [{ name: 'Up', values: [5] }, { name: 'More', values: [3] }, { name: 'Down', values: [-2] }] })
    const { targets } = renderChartSvg(spec, box, STYLE)
    const [up, more, down] = targets
    expect(more!.box.y + more!.box.h).toBeCloseTo(up!.box.y, 1)
    expect(down!.box.y).toBeGreaterThan(up!.box.y + up!.box.h - 1)
  })

  it('escapes every string from the spec', () => {
    const spec = parseChartSpec({ title: '<script>', labels: ['"a"&'], values: [1] })
    const doc = chartSvgDocument(spec, 400, 300, STYLE)
    expect(doc).not.toContain('<script>')
    expect(doc).toContain('&lt;script&gt;')
    expect(doc).toContain('&quot;a&quot;&amp;')
  })

  it("a slide's chart element is drawn by the same renderer (snapshot comparison)", () => {
    const canvas = compileCanvasSpec({ slides: [{ title: 'Signups', chart: { chart: 'bar', labels: ['W1', 'W2', 'W3'], series: [{ name: 'Signups', values: [120, 180, 260] }], showValues: true, yLabel: 'Signups' } }] }, 'slides')
    const el = canvas.frames[0]!.elements.find(e => e.type === 'chart') as ChartElement
    const shared = renderChartSvg(chartSpecOfElement(el), { x: el.x, y: el.y, w: el.w, h: el.h }, {
      fontFamily: canvas.theme.fontFamily, fontSize: el.fontSize, textColor: el.textColor, gridColor: el.gridColor, palette: canvas.theme.palette, slicesFromPalette: true,
    }).svg
    const slide = renderFrameSvg(canvas.frames[0]!, { fontFamily: canvas.theme.fontFamily, palette: canvas.theme.palette })
    expect(slide).toContain(shared)
    expect(shared).toMatchSnapshot()
  })
})

describe('the palette', () => {
  it('keeps 3:1 against the paper in light and dark', () => {
    for (const scheme of ['light', 'dark'] as const) {
      expect({ scheme, problems: paletteProblems(CHART_PALETTES[scheme], CHART_PAPER[scheme]) }).toEqual({ scheme, problems: [] })
      for (const colour of chartPalette(scheme, ['#FDE68A', '#0F766E', '#5EEAD4'])) {
        expect(contrastOn(colour, CHART_PAPER[scheme])).toBeGreaterThanOrEqual(CHART_MIN_CONTRAST)
      }
    }
  })

  it("puts the design system's colours first where they keep 3:1, and skips the rest", () => {
    expect(chartPalette('light', ['#9a3412', '#FDE68A']).slice(0, 2)).toEqual(['#9A3412', '#0B6B63'])
    expect(chartPalette('dark', ['#334155', '#5EEAD4'])[0]).toBe('#5EEAD4')
    expect(chartPalette('light')).toHaveLength(8)
  })
})

describe('the data artifact', () => {
  it('compiles the scripted dashboard: 3 KPIs in one row, the charts bound to the table', () => {
    const data = compileDataArtifact(DASHBOARD)
    expect(dashboardRows(data.tiles).map(row => row.map(t => t.kind))).toEqual([['kpi', 'kpi', 'kpi'], ['chart'], ['chart'], ['table']])
    const [june, year, conversion] = data.tiles
    expect(june).toMatchObject({ kind: 'kpi', value: '272', number: 272, delta: '+18%', tone: 'up' })
    expect(year).toMatchObject({ value: '1,072' })
    expect(conversion).toMatchObject({ value: '4.2%', tone: 'down' })
    const trend = data.tiles[3]!
    expect(trend.kind === 'chart' && trend.spec).toMatchObject({ kind: 'line', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], series: [{ name: 'signups', values: [120, 110, 150, 190, 230, 272] }], xLabel: 'Month' })
    expect(checkDashboard(data)).toEqual([])
    expect(dashboardCheckText(1, data, [])).toBe('Dashboard check of version 1: 3 KPIs, 2 charts, 1 tables, no findings. Do not check the dashboard further unless the person asks.')
  })

  it('reads rows written as objects, and a chart bound to a data-store series', () => {
    const data = compileDataArtifact({
      tiles: [{ kind: 'chart', chart: 'line', series: 'daily', title: 'Daily', takeaway: 'Flat.', xLabel: 'Day', yLabel: 'Runs' }, { kind: 'table', table: 't' }],
      data: { tables: { t: [{ a: 1, b: 'x' }, { a: 2, c: true }] }, series: { daily: [{ t: 'Mon', v: 3 }, { t: 'Tue', v: 4 }] } },
    })
    expect(data.tables.t).toEqual({ columns: ['a', 'b', 'c'], rows: [[1, 'x', ''], [2, '', 'true']] })
    const chart = data.tiles[0]!
    expect(chart.kind === 'chart' && chart.spec.series[0]!.values).toEqual([3, 4])
  })

  it('appending points to a series (write_artifact_data) adds them to the chart', () => {
    const content = { tiles: [{ kind: 'chart', chart: 'line', series: 'daily', title: 'D', takeaway: 'T', xLabel: 'x', yLabel: 'y' }], data: { series: { daily: [{ t: 'Mon', v: 3 }] } } }
    const next = appendSeriesPoints(content, 'daily', [{ t: 'Tue', v: 5 }])
    const chart = compileDataArtifact(next).tiles[0]!
    expect(chart.kind === 'chart' && chart.spec.labels).toEqual(['Mon', 'Tue'])
    expect(appendSeriesPoints(content, 'daily', [{ t: 'Tue', v: 5 }, { t: 'Wed', v: 6 }], 2).data).toEqual({ series: { daily: [{ t: 'Tue', v: 5 }, { t: 'Wed', v: 6 }] } })
  })

  it('keeps where each number comes from and when, and drops a time it cannot read', () => {
    const [june, , conversion, trend] = compileDataArtifact(DASHBOARD).tiles
    expect(june).toMatchObject({ source: 'signups.csv', asOf: '2026-07-01T09:00:00Z' })
    expect(conversion!.source).toBeUndefined()
    expect(trend).toMatchObject({ kind: 'chart', binding: 'monthly', source: 'signups.csv' })
    const bad = compileDataArtifact({ tiles: [{ kind: 'kpi', label: 'x', value: 1, asOf: 'yesterday' }] }).tiles[0]!
    expect(bad.asOf).toBeUndefined()
  })

  it('names the tile and the column a binding misses', () => {
    expect(() => compileDataArtifact({ tiles: [{ kind: 'chart', table: 'nope', x: 'a', y: 'b' }] })).toThrow(DataArtifactError)
    expect(() => compileDataArtifact({ ...DASHBOARD, tiles: [{ kind: 'kpi', table: 'monthly', column: 'Signups' }] })).toThrow('tiles[0].column: table "monthly" has no column "Signups" (its columns are month, signups, free, team)')
  })
})

describe('dashboard rules', () => {
  const chart = (extra: Record<string, unknown>) => ({ kind: 'chart', chart: 'line', title: 'T', takeaway: 'K', xLabel: 'x', yLabel: 'y', labels: ['a', 'b'], ...extra })

  it('a chart with 10 series gets the series finding', () => {
    const series = Array.from({ length: 10 }, (_, i) => ({ name: `S${i + 1}`, values: [i, i + 1] }))
    const findings = checkDashboard(compileDataArtifact({ tiles: [chart({ id: 'busy', series })] }))
    expect(findings).toEqual([
      { rule: 'series', tileId: 'busy', message: 'Chart "T" has 10 series; a chart shows at most 8: keep the largest and group the rest as "Other", or split it into small multiples.' },
    ])
  })

  it('at most 4 KPIs in a row', () => {
    const kpis = Array.from({ length: 5 }, (_, i) => ({ kind: 'kpi', label: `K${i}`, value: i }))
    expect(checkDashboard(compileDataArtifact({ tiles: kpis })).map(f => [f.rule, f.tileId])).toEqual([['kpis', 'tile-5']])
    expect(checkDashboard(compileDataArtifact({ tiles: [...kpis.slice(0, 4), chart({ values: [1, 2] }), kpis[4]] }))).toEqual([])
  })

  it('every chart has a title, a takeaway and labelled axes (a pie needs no axes)', () => {
    const findings = checkDashboard(compileDataArtifact({ tiles: [{ kind: 'chart', chart: 'bar', values: [1] }, { kind: 'chart', chart: 'pie', title: 'Share', takeaway: 'Even.', labels: ['a'], values: [1] }] }))
    expect(findings.map(f => f.rule)).toEqual(['chart-title', 'takeaway', 'axes'])
    expect(findings[2]!.message).toBe('Chart tile-1 has no x and y axis title: label each axis with what it measures and its unit (xLabel, yLabel).')
  })
})

describe('live data (write_artifact_data)', () => {
  const LIVE = {
    title: 'Daily signups',
    tiles: [{ kind: 'chart', chart: 'line', title: 'Signups per day', takeaway: 'Rising.', series: 'daily', seriesName: 'Signups', xLabel: 'Day', yLabel: 'Signups' }],
    data: { series: { daily: [{ t: '2026-11-17', v: 12 }, { t: '2026-11-18', v: 15 }] } },
  }
  const DAY = (d: string) => Date.parse(`${d}T00:00:00Z`)

  it('labels a store point by its UTC day, with the time when not midnight', () => {
    expect(storePointLabel(DAY('2026-11-19'))).toBe('2026-11-19')
    expect(storePointLabel(Date.parse('2026-11-19T14:30:00Z'))).toBe('2026-11-19 14:30')
  })

  it("lays the store's points over the content's series: same label replaces, new ones follow", () => {
    const chart = (store?: Parameters<typeof compileDataArtifact>[2]) => {
      const tile = compileDataArtifact(LIVE, undefined, store).tiles[0]!
      if (tile.kind !== 'chart') throw new Error('not a chart')
      return { labels: tile.spec.labels, values: tile.spec.series[0]!.values }
    }
    expect(chart()).toEqual({ labels: ['2026-11-17', '2026-11-18'], values: [12, 15] })
    expect(chart({ series: { daily: [{ t: DAY('2026-11-18'), v: 16 }, { t: DAY('2026-11-19'), v: 21 }] } })).toEqual({
      labels: ['2026-11-17', '2026-11-18', '2026-11-19'],
      values: [12, 16, 21],
    })
    // Another series in the store does not touch this one
    expect(chart({ series: { weekly: [{ t: DAY('2026-11-19'), v: 99 }] } }).values).toEqual([12, 15])
  })

  it('a chart bound to a series only the store will hold draws empty until a point arrives', () => {
    const empty = { ...LIVE, data: {} }
    const tile = compileDataArtifact(empty).tiles[0]!
    expect(tile.kind === 'chart' && tile.spec.series[0]!.values).toEqual([])
    if (tile.kind === 'chart') expect(() => renderChartSvg(tile.spec, { x: 0, y: 0, w: 400, h: 240 }, { fontFamily: 'sans-serif', fontSize: 12, textColor: '#333333', gridColor: '#dddddd', palette: chartPalette('light') })).not.toThrow()
    const filled = compileDataArtifact(empty, undefined, { series: { daily: [{ t: DAY('2026-11-19'), v: 3 }] } }).tiles[0]!
    expect(filled.kind === 'chart' && filled.spec.labels).toEqual(['2026-11-19'])
  })
})
