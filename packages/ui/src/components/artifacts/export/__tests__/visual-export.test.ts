/**
 * ART-36 (#269): the drawn exports, from the viewer's own renderers. The host is faked: a PNG of
 * the size asked, a PDF naming the page mode, a fixed Mermaid drawing.
 */

import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { buildVisualExport, EXPORT_PNG_SCALE, svgDocumentSize, type VisualExportHost } from '../visual-export'

const FIXTURES = join(import.meta.dir, '../../../../../../../apps/electron/e2e/fixtures/artifacts')
const fixture = (file: string) => readFileSync(join(FIXTURES, file), 'utf8')

function fakeHost() {
  const calls: { rasterize: Array<{ width: number; height: number; scale: number; svg: string; within?: number }>; print: Array<{ html: string; cssPageSize: boolean }>; mermaid: string[] } = { rasterize: [], print: [], mermaid: [] }
  const host: VisualExportHost = {
    async rasterize(svg, width, height, scale, within) {
      calls.rasterize.push({ svg, width, height, scale, ...(within !== undefined && { within }) })
      // A PNG header with the size drawn
      const bytes = new Uint8Array(24)
      bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      new DataView(bytes.buffer).setUint32(16, Math.round(width * scale))
      new DataView(bytes.buffer).setUint32(20, Math.round(height * scale))
      return bytes
    },
    async printPdf(html, options) {
      calls.print.push({ html, cssPageSize: options.cssPageSize })
      return new TextEncoder().encode('%PDF-1.7')
    },
    async renderMermaid(source) {
      calls.mermaid.push(source)
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"></svg>', width: 300, height: 200 }
    },
  }
  return { host, calls }
}

describe('buildVisualExport', () => {
  it('slides for one page: each gets its share of the bytes, and brings its words; what the host drew says its type', async () => {
    const { host, calls } = fakeHost()
    const content = JSON.stringify({ slides: [
      { title: 'Orders  this week', bullets: ['Monday', 'Tuesday'], notes: 'Say hello first' },
      { layout: 'table', title: 'Table', columns: ['Day', 'Orders'], rows: [['Mon', '12']] },
      { layout: 'chart', title: 'Chart', chart: { type: 'bar', labels: ['Mon', 'Tue'], series: [{ name: 'Orders', values: [12, 14] }] } },
    ] })
    const drawn = await buildVisualExport({ type: 'slides', name: 'Week', content, format: 'png', pictureBytes: 3_000 }, host)
    expect(calls.rasterize.map(({ within }) => within)).toEqual([1_000, 1_000, 1_000])
    expect(drawn.map(({ mime }) => mime)).toEqual(['image/png', 'image/png', 'image/png'])
    expect(drawn[0]!.words).toContain('Orders this week')
    expect(drawn[0]!.words).toContain('Tuesday')
    expect(drawn[0]!.words).not.toContain('hello')
    expect(drawn[1]!.words).toContain('Mon, 12')
    expect(drawn[2]!.words).toContain('Orders: Mon 12, Tue 14')
    const webp = await buildVisualExport({ type: 'slides', name: 'Week', content, format: 'png', pictureBytes: 3_000 }, { ...host, rasterize: async () => new TextEncoder().encode('RIFF....WEBP') })
    expect(webp.map(({ mime }) => mime)).toEqual(['image/webp', 'image/webp', 'image/webp'])
    // Without it nothing is different
    calls.rasterize = []
    const [plain] = await buildVisualExport({ type: 'slides', name: 'Week', content, format: 'png' }, host)
    expect(Object.keys(plain!).sort()).toEqual(['bytes', 'mime', 'name'])
    expect('within' in calls.rasterize[0]!).toBe(false)
  })

  it('slides: a PPTX with a slide per slide, a PDF a page each, a PNG per slide', async () => {
    const content = fixture('deck.json')
    const slides = (JSON.parse(content) as { slides: unknown[] }).slides.length
    const { host, calls } = fakeHost()
    const [pptx] = await buildVisualExport({ type: 'slides', name: 'Q3 review', content, format: 'pptx' }, host)
    expect(pptx!.name).toBe('Q3 review.pptx')
    const parts = Object.keys(unzipSync(pptx!.bytes))
    expect(parts.filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p))).toHaveLength(slides)

    const [pdf] = await buildVisualExport({ type: 'slides', name: 'Q3 review', content, format: 'pdf' }, host)
    expect(pdf!.mime).toBe('application/pdf')
    expect(calls.print.at(-1)!.cssPageSize).toBe(true)
    expect(calls.print.at(-1)!.html.match(/<section class="f0">/g)).toHaveLength(slides)

    const pngs = await buildVisualExport({ type: 'slides', name: 'Q3 review', content, format: 'png' }, host)
    expect(pngs.map(f => f.name)).toEqual(Array.from({ length: slides }, (_, i) => `Q3 review - slide ${i + 1}.png`))
    expect(calls.rasterize.at(-1)!.scale).toBe(EXPORT_PNG_SCALE)
  })

  it('design: an SVG and a PNG per frame, a PDF a page each, and a PPTX', async () => {
    const content = fixture('design.json')
    const { host, calls } = fakeHost()
    const [pdf] = await buildVisualExport({ type: 'design', name: 'Landing', content, format: 'pdf' }, host)
    expect(pdf).toMatchObject({ name: 'Landing.pdf', mime: 'application/pdf' })
    expect(calls.print.at(-1)!.cssPageSize).toBe(true)
    const frames = (JSON.parse(content) as { frames: unknown[] }).frames.length
    expect(calls.print.at(-1)!.html.match(/<section class="f\d+">/g)).toHaveLength(frames)
    const svgs = await buildVisualExport({ type: 'design', name: 'Landing', content, format: 'svg' }, host)
    expect(svgs.length).toBeGreaterThan(0)
    for (const file of svgs) expect(new TextDecoder().decode(file.bytes)).toMatch(/^<svg[\s>]/)
    const pngs = await buildVisualExport({ type: 'design', name: 'Landing', content, format: 'png' }, host)
    expect(pngs).toHaveLength(svgs.length)
    const [pptx] = await buildVisualExport({ type: 'design', name: 'Landing', content, format: 'pptx' }, host)
    expect(strFromU8(unzipSync(pptx!.bytes)['ppt/presentation.xml']!)).toContain('sldIdLst')
  })

  it('data: a PNG and an SVG per chart, drawn with their titles', async () => {
    const content = fixture('data.json')
    const { host, calls } = fakeHost()
    const svgs = await buildVisualExport({ type: 'data', name: 'Build health', content, format: 'svg' }, host)
    expect(svgs.map(f => f.name)).toEqual(['Build health - Build time per run.svg'])
    expect(new TextDecoder().decode(svgs[0]!.bytes)).toContain('<title>Build time per run</title>')
    const pngs = await buildVisualExport({ type: 'data', name: 'Build health', content, format: 'png' }, host)
    expect(pngs).toHaveLength(1)
    expect(calls.rasterize.at(-1)).toMatchObject({ width: 960, height: 540 })
  })

  it('whiteboard: SVG, PNG and a PDF of one page its own size', async () => {
    const content = fixture('whiteboard.json')
    const { host, calls } = fakeHost()
    const [svg] = await buildVisualExport({ type: 'whiteboard', name: 'Retro', content, format: 'svg' }, host)
    expect(svg!.name).toBe('Retro.svg')
    await buildVisualExport({ type: 'whiteboard', name: 'Retro', content, format: 'png' }, host)
    await buildVisualExport({ type: 'whiteboard', name: 'Retro', content, format: 'pdf' }, host)
    expect(calls.print.at(-1)!.cssPageSize).toBe(true)
  })

  it('svg and mermaid: PNG at twice the drawing, Mermaid drawn by the host', async () => {
    const { host, calls } = fakeHost()
    const [png] = await buildVisualExport({ type: 'svg', name: 'Logo', content: fixture('logo.svg'), format: 'png' }, host)
    expect(png!.mime).toBe('image/png')
    const size = svgDocumentSize(fixture('logo.svg'))
    expect(calls.rasterize.at(-1)).toMatchObject({ width: size.width, height: size.height, scale: 2 })
    const [svg] = await buildVisualExport({ type: 'mermaid', name: 'Flow', content: fixture('flow.mmd'), format: 'svg' }, host)
    expect(svg!.name).toBe('Flow.svg')
    expect(calls.mermaid).toEqual([fixture('flow.mmd')])
    await buildVisualExport({ type: 'mermaid', name: 'Flow', content: fixture('flow.mmd'), format: 'png' }, host)
    expect(calls.rasterize.at(-1)).toMatchObject({ width: 300, height: 200 })
  })

  it('doc and html PDFs print the document the server built; a broken source says what is wrong', async () => {
    const { host, calls } = fakeHost()
    await buildVisualExport({ type: 'doc', name: 'Notes', content: '# Notes', format: 'pdf', document: '<!doctype html><p>x</p>' }, host)
    expect(calls.print.at(-1)).toEqual({ html: '<!doctype html><p>x</p>', cssPageSize: false })
    await expect(buildVisualExport({ type: 'doc', name: 'Notes', content: '# Notes', format: 'pdf' }, host)).rejects.toThrow('No document to print')
    await expect(buildVisualExport({ type: 'slides', name: 'Deck', content: '{oops', format: 'pdf' }, host)).rejects.toThrow('The deck cannot be read')
    await expect(buildVisualExport({ type: 'code', name: 'x', content: '', format: 'png' }, host)).rejects.toThrow('does not export to png')
  })
})
