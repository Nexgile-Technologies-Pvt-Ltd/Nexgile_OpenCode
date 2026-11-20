import { describe, expect, it } from 'bun:test'
import { ARTIFACT_COLOR_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { artifactThumbnailPage, THUMBNAIL_PAGE } from '../thumbnail-source'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Quarterly plan', subtitle: 'Q3' }, { title: 'Second' }] })
const DATA = JSON.stringify({
  title: 'Signups',
  tiles: [
    { kind: 'kpi', label: 'Signups in June', table: 'monthly', column: 'n', agg: 'last' },
    { kind: 'chart', chart: 'line', title: 'Signups by month', takeaway: 'Up.', table: 'monthly', x: 'month', y: ['n'], xLabel: 'Month', yLabel: 'Signups' },
  ],
  data: { tables: { monthly: { columns: ['month', 'n'], rows: [['Jan', 120], ['Feb', 180]] } } },
})
const DESIGN = JSON.stringify({ width: 800, height: 500, elements: [{ type: 'text', x: 40, y: 40, text: 'Pricing page' }] })
const SHEET = JSON.stringify({ columns: [{ key: 'item', label: 'Item' }, { key: 'cost', label: 'Cost', type: 'currency' }], rows: [{ item: 'Flights <direct>', cost: 420 }] })
const BOARD = JSON.stringify({ title: 'Retro', items: [{ id: 'f1', type: 'frame', label: 'Went well' }, { id: 's1', type: 'sticky', text: 'Feature flags' }] })

describe('artifact thumbnail pages (ART-28)', () => {
  it('builds a fixed-size page with no network for every captured type', () => {
    const pages = { svg: SVG, slides: DECK, design: DESIGN, data: DATA, sheet: SHEET, mermaid: 'flowchart LR\n A --> B', whiteboard: BOARD } as const
    for (const [type, content] of Object.entries(pages)) {
      const html = artifactThumbnailPage(type as keyof typeof pages, content, 'light')!
      expect(html).toContain("default-src 'none'")
      expect(html).toContain(`width: ${THUMBNAIL_PAGE.width}px; height: ${THUMBNAIL_PAGE.height}px`)
      expect(html).not.toMatch(/https?:\/\//)
    }
    expect(artifactThumbnailPage('doc', '# x', 'light')).toBeUndefined()
    expect(artifactThumbnailPage('code', 'x', 'light')).toBeUndefined()
    expect(artifactThumbnailPage('html', '<p>x</p>', 'light')).toBeUndefined()
  })

  it('draws each type from its content, escaped, on the scheme\'s paper', () => {
    expect(artifactThumbnailPage('svg', SVG, 'dark')).toContain('data:image/svg+xml;base64,')
    expect(artifactThumbnailPage('svg', SVG, 'dark')).toContain(ARTIFACT_COLOR_TOKENS.dark.paper)
    expect(artifactThumbnailPage('slides', DECK, 'light')).toContain('<img src="data:image/svg+xml')
    const data = artifactThumbnailPage('data', DATA, 'light')!
    expect(data).toContain('Signups in June')
    expect(data).toContain('180')
    expect(data).toContain('Signups by month')
    const sheet = artifactThumbnailPage('sheet', SHEET, 'light')!
    expect(sheet).toContain('Flights &lt;direct&gt;')
    expect(sheet).toContain('420')
    const board = artifactThumbnailPage('whiteboard', BOARD, 'dark')!
    expect(board).toContain('Feature flags')
    expect(board).toContain('Retro')
    // Mermaid draws with the kit's library, inlined by the thumbnailer
    expect(artifactThumbnailPage('mermaid', 'flowchart LR\n A --> B', 'dark')).toContain('kit:mermaid.js')
    expect(artifactThumbnailPage('mermaid', 'flowchart LR\n A --> B', 'dark')).toContain("theme: 'dark'")
  })

  it('throws on content it cannot read, so the card keeps its placeholder', () => {
    expect(() => artifactThumbnailPage('data', '{ nope', 'light')).toThrow()
    expect(() => artifactThumbnailPage('slides', JSON.stringify({ slides: [] }), 'light')).toThrow()
  })

  it('draws the stored forms: a sheet\'s computed cells (ART-43) and a board\'s nodes (ART-50)', () => {
    const cells = JSON.stringify({ sheets: [{ name: 'Plan', cells: { A1: { v: 'Step' }, B1: { v: 'Days' }, A2: { v: 'Build <it>' }, B2: { v: 3 }, B3: { f: 'B2*2' }, C2: { v: 0.25, fmt: 'percent' } } }] })
    const sheet = artifactThumbnailPage('sheet', cells, 'light')!
    expect(sheet).toContain('>A</th>')
    expect(sheet).toContain('>C</th>')
    expect(sheet).toContain('Build &lt;it&gt;')
    expect(sheet).toContain('>6</td>')
    expect(sheet).toContain('25%')
    expect(() => artifactThumbnailPage('sheet', JSON.stringify({ sheets: [] }), 'light')).toThrow()

    const nodes = JSON.stringify({ title: 'Release', nodes: [{ id: 'a', kind: 'sticky', x: 0, y: 0, w: 160, h: 120, text: 'Idea' }, { id: 'b', kind: 'text', x: 200, y: 0, w: 220, h: 48, text: 'Ship it' }, { id: 'c', kind: 'frame', x: 0, y: 200, w: 480, h: 360, text: 'Later' }], edges: [] })
    const board = artifactThumbnailPage('whiteboard', nodes, 'light')!
    expect(board).toContain('Idea')
    expect(board).toContain('Ship it')
    expect(board).not.toContain('Later')
  })
})
