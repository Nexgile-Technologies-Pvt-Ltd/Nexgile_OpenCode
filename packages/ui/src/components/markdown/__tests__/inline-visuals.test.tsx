import { describe, it, expect } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'
import { MarkdownBlockSaveContext } from '../save-as-artifact'

const fence = (kind: string, body: unknown) => `Here it is:\n\n\`\`\`${kind}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\`\n`

const render = (markdown: string, mode: 'minimal' | 'full' = 'minimal', host = false) =>
  renderToStaticMarkup(
    host ? (
      <MarkdownBlockSaveContext.Provider value={() => {}}>
        <Markdown mode={mode}>{markdown}</Markdown>
      </MarkdownBlockSaveContext.Provider>
    ) : (
      <Markdown mode={mode}>{markdown}</Markdown>
    ),
  )

describe('inline visual fences (ART-48)', () => {
  it('draws a timeline of eight events as one list item each', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ time: `Day ${i + 1}`, title: `Event ${i + 1}`, tone: i % 2 ? 'good' : 'bad' }))
    for (const mode of ['minimal', 'full'] as const) {
      const html = render(fence('timeline', { title: 'Release', items }), mode)
      expect(html).toContain('data-testid="inline-timeline"')
      expect(html.match(/<li /g)).toHaveLength(8)
      expect(html).toContain('data-ca-block-type="timeline"')
      expect(html).toContain('aria-label="Release"')
    }
  })

  it('draws a table with its columns and numbers aligned right', () => {
    const html = render(fence('table', { columns: ['Plan', 'Price'], rows: [['Basic', 9], ['Pro', 29]] }))
    expect(html).toContain('data-testid="inline-table"')
    expect(html).toContain('>Plan</th>')
    expect(html).toContain('text-right tabular-nums">29</td>')
  })

  it('draws a chart block with the chart kind', () => {
    const html = render(fence('chart', { type: 'doughnut', labels: ['A', 'B'], datasets: [{ data: [1, 2] }] }))
    expect(html).toContain('data-testid="inline-chart"')
    expect(html).toContain('data-chart-kind="donut"')
  })

  it('shows the error with the source for a block that is not in its form', () => {
    const html = render(fence('chart', '{"labels": ["A"], "datasets": [{"data": [1, 2]}]'))
    expect(html).toContain('data-testid="inline-visual-error"')
    expect(html).toContain('inlineVisual.invalid')
    expect(html).toContain('datasets')
    const invalid = render(fence('timeline', '{"items": [}'))
    expect(invalid).toContain('data-testid="inline-visual-error"')
  })

  it('offers Save as artifact only in a chat answer, as a block of its kind', () => {
    for (const [kind, body] of [['table', { columns: ['A'], rows: [[1]] }], ['chart', { labels: ['a'], datasets: [{ data: [1] }] }], ['timeline', { items: [{ title: 'x' }] }]] as const) {
      const md = fence(kind, body)
      expect(render(md)).not.toContain('block-save-artifact')
      const html = render(md, 'minimal', true)
      expect(html).toContain('data-testid="block-save-artifact"')
      expect(html).toContain(`data-block-kind="${kind}"`)
    }
    // An invalid block has nothing to save
    expect(render(fence('chart', '{"labels":'), 'minimal', true)).not.toContain('block-save-artifact')
  })
})
