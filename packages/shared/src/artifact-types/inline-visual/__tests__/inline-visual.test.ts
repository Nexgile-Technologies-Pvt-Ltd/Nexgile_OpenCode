/**
 * Visuals inside a reply (ART-48, #281): the form a `chart`, `table` or `timeline` block is read
 * in, ported from the Coding Agent's inline-visual.spec.ts.
 */
import { describe, expect, it } from 'bun:test'
import {
  inlineChartToChartSpec,
  INLINE_VISUALS_GUIDANCE,
  INLINE_VISUAL_MAX_SOURCE,
  canonicalInlineVisual,
  inlineChartLabelLines,
  inlineChartSidewaysHeight,
  inlineVisualTitle,
  parseInlineVisual,
  parseInlineVisualResult,
  type InlineChart,
} from '../inline-visual.ts'

const chart = (json: unknown): InlineChart => {
  const visual = parseInlineVisual('chart', JSON.stringify(json))
  if (visual?.kind !== 'chart') throw new Error('not a chart')
  return visual.chart
}

describe('parseInlineVisual', () => {
  it('reads a chart, a table and a timeline in their form', () => {
    expect(parseInlineVisual('chart', '{"type":"line","title":"Runs","labels":["Mon",2],"datasets":[{"label":"ms","data":[1.5,null]}]}')).toEqual({
      kind: 'chart',
      chart: { type: 'line', title: 'Runs', labels: ['Mon', '2'], datasets: [{ label: 'ms', data: [1.5, null] }] },
    })
    expect(parseInlineVisual('table', '{"columns":["File",2026],"rows":[["a.ts",3],[null]]}')).toEqual({
      kind: 'table',
      table: { columns: ['File', '2026'], rows: [['a.ts', 3], [null]] },
    })
    expect(parseInlineVisual('timeline', '{"items":[{"time":2025,"title":"Shipped","tone":"good","text":"v1"}]}')).toEqual({
      kind: 'timeline',
      timeline: { items: [{ time: '2025', title: 'Shipped', tone: 'good', text: 'v1' }] },
    })
  })

  it('draws a bar chart when the type is left out', () => {
    expect(chart({ labels: ['only'], datasets: [{ data: [3] }] })).toEqual({ type: 'bar', labels: ['only'], datasets: [{ data: [3] }] })
  })

  it('is not a visual for another language, text that is not JSON, or JSON not in the form', () => {
    expect(parseInlineVisual('mermaid', '{"labels":["a"],"datasets":[{"data":[1]}]}')).toBeUndefined()
    expect(parseInlineVisual('chart', '{"labels":["a"],"datasets":[{"data":[1]}]')).toBeUndefined()
    expect(parseInlineVisual('chart', '{"labels":["a","b"],"datasets":[{"data":[1]}]}')).toBeUndefined()
    expect(parseInlineVisual('chart', '{"type":"radar","labels":["a"],"datasets":[{"data":[1]}]}')).toBeUndefined()
    expect(parseInlineVisual('table', '{"columns":["a"],"rows":[["x","y"]]}')).toBeUndefined()
    expect(parseInlineVisual('table', '{"columns":["a"],"rows":[[{"html":"<b>x</b>"}]]}')).toBeUndefined()
    expect(parseInlineVisual('timeline', '{"items":[]}')).toBeUndefined()
    expect(parseInlineVisual('timeline', '{"items":[{"title":"x","tone":"red"}]}')).toBeUndefined()
    expect(parseInlineVisual('chart', 42)).toBeUndefined()
  })

  it('keeps a visual short: a longer block, more series than colours, or a pie of more slices is refused', () => {
    expect(parseInlineVisual('table', JSON.stringify({ columns: ['a'], rows: [['x'.repeat(INLINE_VISUAL_MAX_SOURCE)]] }))).toBeUndefined()
    const seven = Array.from({ length: 7 }, (_, n) => `s${n}`)
    expect(parseInlineVisual('chart', JSON.stringify({ labels: ['a'], datasets: seven.map((label) => ({ label, data: [1] })) }))).toBeUndefined()
    expect(parseInlineVisual('chart', JSON.stringify({ type: 'pie', labels: seven, datasets: [{ data: seven.map(() => 1) }] }))).toBeUndefined()
    expect(parseInlineVisual('chart', JSON.stringify({ type: 'pie', labels: seven.slice(0, 6), datasets: [{ data: [1, 2, 3, 4, 5, 6] }] }))).toBeDefined()
  })

  it('gives the title, trimmed, and one canonical text whatever the spacing', () => {
    const a = parseInlineVisual('table', '{"title":"  Failing  ","columns":["a"],"rows":[["x"]]}')!
    const b = parseInlineVisual('table', '{ "rows": [ [ "x" ] ], "title": "  Failing  ", "columns": [ "a" ] }')!
    expect(inlineVisualTitle(a)).toBe('Failing')
    expect(canonicalInlineVisual(a)).toBe(canonicalInlineVisual(b))
    expect(inlineVisualTitle(parseInlineVisual('timeline', '{"items":[{"title":"x"}]}')!)).toBeUndefined()
  })

  it('reads every example the model is shown', () => {
    const blocks = [...INLINE_VISUALS_GUIDANCE.matchAll(/```(\w+)\n([\s\S]*?)\n```/g)]
    expect(blocks.map(([, kind]) => kind)).toEqual(['chart', 'table', 'timeline'])
    for (const [, kind, source] of blocks) expect(parseInlineVisual(kind, source)).toBeDefined()
    expect(INLINE_VISUALS_GUIDANCE).toStartWith('## Inline visuals')
  })
})

describe('parseInlineVisualResult', () => {
  it('says why a block is not a visual', () => {
    expect(parseInlineVisualResult('chart', '{"labels":')).toMatchObject({ ok: false, error: expect.stringContaining('not JSON') })
    expect(parseInlineVisualResult('chart', '{"labels":["a","b"],"datasets":[{"data":[1]}]}')).toEqual({ ok: false, error: 'chart: one value per label in every dataset' })
    expect(parseInlineVisualResult('timeline', '{"items":[]}')).toMatchObject({ ok: false, error: expect.stringContaining('items') })
    expect(parseInlineVisualResult('table', '{"columns":["a"],"rows":[["x"]]}')).toMatchObject({ ok: true })
  })
})

describe('labels beside horizontal bars', () => {
  it('wraps long labels on whole words and grows the chart with them', () => {
    expect(inlineChartLabelLines('packages/shared/src/agent spec file name')).toEqual(['packages/shared/src/agent', 'spec file name'])
    expect(inlineChartLabelLines('short')).toEqual(['short'])
    const c = chart({ horizontal: true, labels: ['a', 'b'], datasets: [{ data: [1, 2] }] })
    expect(inlineChartSidewaysHeight(c)).toBe(48 + 2 * 24)
  })
})

describe('inlineChartToChartSpec', () => {
  it('maps a doughnut to a donut and datasets to named series', () => {
    const visual = parseInlineVisual('chart', '{"type":"doughnut","title":" Share ","labels":["A","B"],"datasets":[{"data":[1,2]}]}')
    expect(visual?.kind).toBe('chart')
    if (visual?.kind !== 'chart') return
    expect(inlineChartToChartSpec(visual.chart)).toEqual({ kind: 'donut', title: 'Share', labels: ['A', 'B'], series: [{ name: 'Share', values: [1, 2] }] })
  })

  it('keeps horizontal bars and numbers unnamed series', () => {
    const visual = parseInlineVisual('chart', '{"horizontal":true,"labels":["A"],"datasets":[{"label":"x","data":[1]},{"data":[null]}]}')
    if (visual?.kind !== 'chart') throw new Error('not a chart')
    expect(inlineChartToChartSpec(visual.chart)).toEqual({ kind: 'bar', horizontal: true, labels: ['A'], series: [{ name: 'x', values: [1] }, { name: 'Series 2', values: [null] }] })
  })
})
