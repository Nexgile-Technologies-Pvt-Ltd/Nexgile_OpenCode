import { describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import {
  CanvasSpecError,
  collectImageSources,
  compileCanvasSpec,
  fileStem,
  inferSlideLayout,
  isCanvasSourceRef,
  normalizeColor,
  parseCanvasBlock,
  resolveTheme,
  type ChartElement,
  type TextElement,
} from '../canvas-spec'
import { axisTicks, compactNumber, renderElementSvg, renderFrameSvg } from '../canvas-svg'
import { buildPptx, rasterTargets } from '../canvas-pptx'

const DECK = {
  title: 'Q3 Review',
  footer: 'Acme',
  slides: [
    { layout: 'title', title: 'Q3 Review', subtitle: 'Numbers', notes: 'Say hi\nthen start' },
    { title: 'Highlights', bullets: ['Up 24%', { text: 'Enterprise', level: 2 }] },
    { title: 'Revenue', chart: { chart: 'bar', labels: ['Q1', 'Q2'], series: [{ name: '2026', values: [1, 2] }] } },
    { layout: 'stats', title: 'Numbers', stats: [{ value: '$1M', label: 'ARR' }] },
    { title: 'Table', elements: [{ type: 'table', x: 10, y: 10, w: 400, h: 200, columns: ['A', 'B'], rows: [['1', 2]] }] },
  ],
}

function opts() {
  return { fontFamily: 'Arial, sans-serif' }
}

describe('canvas spec', () => {
  it('compiles a deck into 16:9 frames with layouts expanded into elements', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    expect(canvas.kind).toBe('slides')
    expect(canvas.title).toBe('Q3 Review')
    expect(canvas.frames).toHaveLength(5)
    for (const frame of canvas.frames) {
      expect(frame.width).toBe(1280)
      expect(frame.height).toBe(720)
    }
    const title = canvas.frames[0]!
    expect(title.notes).toBe('Say hi\nthen start')
    expect(title.elements.some(el => el.type === 'text' && el.paragraphs[0]?.text === 'Q3 Review')).toBe(true)
    // Title slides carry no footer or slide number; content slides do.
    expect(title.elements.some(el => el.type === 'text' && el.paragraphs[0]?.text === 'Acme')).toBe(false)
    const bullets = canvas.frames[1]!.elements.find((el): el is TextElement => el.type === 'text' && el.bullets)!
    expect(bullets.paragraphs).toEqual([{ text: 'Up 24%', level: 1 }, { text: 'Enterprise', level: 2 }])
    expect(canvas.frames[1]!.elements.some(el => el.type === 'text' && el.paragraphs[0]?.text === '2')).toBe(true)
    const chart = canvas.frames[2]!.elements.find((el): el is ChartElement => el.type === 'chart')!
    expect(chart.series[0]!.values).toEqual([1, 2])
    expect(canvas.frames[4]!.elements.find(el => el.type === 'table')).toMatchObject({ columns: ['A', 'B'], rows: [['1', '2']] })
  })

  it('infers layouts from the fields a slide has', () => {
    expect(inferSlideLayout({ title: 'Hi' })).toBe('title')
    expect(inferSlideLayout({ title: 'Hi', bullets: [] })).toBe('bullets')
    expect(inferSlideLayout({ chart: {} })).toBe('chart')
    expect(inferSlideLayout({ bullets: [], chart: {} })).toBe('chart')
    expect(inferSlideLayout({ left: [], right: [] })).toBe('two-column')
    expect(inferSlideLayout({ quote: 'x' })).toBe('quote')
    expect(inferSlideLayout({ title: 'x', elements: [{}] })).toBe('blank')
    expect(inferSlideLayout({ layout: 'section', title: 'x' })).toBe('section')
  })

  it('uses 4:3 sizes, themes and custom theme overrides', () => {
    const canvas = compileCanvasSpec({ aspectRatio: '4:3', theme: { base: 'dark', accent: '#e11d48' }, slides: [{ title: 'x' }] }, 'slides')
    expect(canvas.frames[0]).toMatchObject({ width: 1024, height: 768, background: '#0F172A' })
    expect(canvas.theme.accent).toBe('#E11D48')
    expect(resolveTheme('ocean').name).toBe('ocean')
    expect(resolveTheme('nope').name).toBe('light')
    // Unsafe font strings are dropped, not passed into CSS/XML.
    expect(resolveTheme({ fontFamily: 'x;}<script>' }).fontFamily).toBe(resolveTheme('light').fontFamily)
  })

  it('compiles designs from frames, presets or a single flat frame', () => {
    const multi = compileCanvasSpec({ frames: [{ name: 'Post', preset: 'social-square', elements: [{ type: 'shape', shape: 'ellipse', x: 1, y: 2, w: 3, h: 4 }] }, { width: 300, height: 200 }] }, 'design')
    expect(multi.frames.map(f => [f.name, f.width, f.height])).toEqual([['Post', 1080, 1080], ['Frame 2', 300, 200]])
    const flat = compileCanvasSpec({ title: 'Banner', width: 1200, height: 630, elements: [] }, 'design')
    expect(flat.frames).toHaveLength(1)
    expect(flat.frames[0]).toMatchObject({ width: 1200, height: 630 })
  })

  it('accepts only hex colors', () => {
    expect(normalizeColor('#abc')).toBe('#AABBCC')
    expect(normalizeColor('#11223344')).toBe('#11223344')
    expect(normalizeColor('transparent')).toBe('#00000000')
    expect(normalizeColor('red')).toBeUndefined()
    expect(normalizeColor('url(javascript:alert(1))')).toBeUndefined()
    const canvas = compileCanvasSpec({ frames: [{ elements: [{ type: 'text', text: 'x', color: '"><script>' }] }] }, 'design')
    expect((canvas.frames[0]!.elements[0] as TextElement).color).toBe(canvas.theme.foreground)
  })

  it('reports problems with their JSON path', () => {
    const bad = (spec: unknown, kind: 'slides' | 'design') => {
      try {
        compileCanvasSpec(spec, kind)
      } catch (error) {
        expect(error).toBeInstanceOf(CanvasSpecError)
        return (error as Error).message
      }
      throw new Error('expected an error')
    }
    expect(bad({ slides: [] }, 'slides')).toContain('"slides" must be a non-empty array')
    expect(bad({ slides: [{ elements: [{ type: 'circle' }] }] }, 'slides')).toBe('slides[0].elements[0]: unknown element type "circle" (use text, shape, image, chart or table)')
    expect(bad({ frames: [{ elements: [{ type: 'chart', x: 0 }] }] }, 'design')).toContain('frames[0].elements[0]: charts need')
    expect(bad({ slides: [{ layout: 'stats' }] }, 'slides')).toContain('stats')
    expect(() => parseCanvasBlock('{ "slides": [', 'slides')).toThrow('invalid JSON')
  })

  it('treats { src } as a reference to a spec file', () => {
    const ref = parseCanvasBlock('{ "src": "/tmp/deck.json", "title": "Deck" }', 'slides')
    expect(isCanvasSourceRef(ref)).toBe(true)
    expect(ref).toEqual({ src: '/tmp/deck.json', title: 'Deck' })
  })

  it('lists local images to resolve and makes safe file names', () => {
    const canvas = compileCanvasSpec({ frames: [{ elements: [{ type: 'image', src: '/a.png' }, { type: 'image', src: 'data:image/png;base64,AA==' }] }] }, 'design')
    expect(collectImageSources(canvas)).toEqual(['/a.png'])
    expect(fileStem('Q3 Review: Draft/1')).toBe('Q3-Review-Draft-1')
    expect(fileStem('***')).toBe('canvas')
  })
})

describe('canvas SVG', () => {
  it('renders frames as standalone SVG with escaped text', () => {
    const canvas = compileCanvasSpec({ frames: [{ width: 400, height: 300, background: '#112233', elements: [{ type: 'text', text: '<b>&"x"</b>', x: 0, y: 0, w: 100, h: 50 }] }] }, 'design')
    const svg = renderFrameSvg(canvas.frames[0]!, opts())
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"')).toBe(true)
    expect(svg).toContain('fill="#112233"')
    expect(svg).toContain('&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;')
    expect(svg).not.toContain('<b>')
  })

  it('draws charts, shapes, tables and a placeholder for missing images', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    expect(renderFrameSvg(canvas.frames[2]!, opts())).toContain('<rect')
    const pie = compileCanvasSpec({ frames: [{ elements: [{ type: 'chart', chart: 'donut', labels: ['a', 'b'], values: [1, 3], x: 0, y: 0, w: 300, h: 300 }] }] }, 'design')
    expect(renderFrameSvg(pie.frames[0]!, opts())).toContain('<path d="M')
    expect(renderFrameSvg(canvas.frames[4]!, opts())).toContain('<table')
    const img = compileCanvasSpec({ frames: [{ elements: [{ type: 'image', src: '/missing.png' }, { type: 'shape', shape: 'arrow', x: 0, y: 0, w: 50, h: 0 }] }] }, 'design')
    const svg = renderFrameSvg(img.frames[0]!, { ...opts(), missingImageLabel: 'Image not found' })
    expect(svg).toContain('Image not found')
    expect(svg).toContain('marker-end="url(#arrow-')
    // An image whose data is not a safe data:image URL is never embedded.
    const unsafe = renderFrameSvg(img.frames[0]!, { ...opts(), images: new Map([['/missing.png', 'javascript:alert(1)']]) })
    expect(unsafe).not.toContain('javascript:')
  })

  it('renders one element at the origin for rasterizing', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    const chart = canvas.frames[2]!.elements.find(el => el.type === 'chart')!
    const svg = renderElementSvg(chart, opts())
    expect(svg).toContain(`width="${Math.round(chart.w * 100) / 100}"`)
  })

  it('picks readable axis ticks and compact labels', () => {
    expect(axisTicks(0, 186)).toEqual([0, 50, 100, 150, 200])
    expect(axisTicks(-5, 5)[0]).toBeLessThanOrEqual(-5)
    expect(compactNumber(1234)).toBe('1234')
    expect(compactNumber(25_000)).toBe('25K')
    expect(compactNumber(2_500_000)).toBe('2.5M')
  })
})

describe('canvas PowerPoint export', () => {
  const now = new Date('2026-11-09T00:00:00Z')

  it('writes a package with one slide per frame, notes and native shapes', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    const files = unzipSync(buildPptx(canvas, { now }))
    const names = Object.keys(files)
    expect(names[0]).toBe('[Content_Types].xml')
    for (const part of ['ppt/presentation.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/notesMasters/notesMaster1.xml', 'docProps/core.xml']) {
      expect(names).toContain(part)
    }
    expect(names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(5)
    const pres = strFromU8(files['ppt/presentation.xml']!)
    expect(pres).toContain('<p:sldSz cx="12192000" cy="6858000"/>')
    const types = strFromU8(files['[Content_Types].xml']!)
    expect(types).toContain('/ppt/slides/slide5.xml')
    expect(types).toContain('/ppt/notesSlides/notesSlide1.xml')
    expect(strFromU8(files['ppt/notesSlides/notesSlide1.xml']!)).toContain('<a:t>Say hi</a:t>')
    const bullets = strFromU8(files['ppt/slides/slide2.xml']!)
    expect(bullets).toContain('<a:buChar char="•"/>')
    expect(bullets).toContain('<a:t>Up 24%</a:t>')
    expect(strFromU8(files['ppt/slides/slide5.xml']!)).toContain('<a:tbl>')
    expect(strFromU8(files['docProps/core.xml']!)).toContain('<dc:title>Q3 Review</dc:title>')
  })

  it('embeds rasters for charts and images as pictures', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    const targets = rasterTargets(canvas)
    expect(targets.map(t => t.type)).toEqual(['chart'])
    const png = new Uint8Array([137, 80, 78, 71])
    const files = unzipSync(buildPptx(canvas, { now, rasters: new Map([[targets[0]!.id, png]]) }))
    expect(files['ppt/media/image1.png']).toEqual(png)
    expect(strFromU8(files['ppt/slides/slide3.xml']!)).toContain('<p:pic>')
    expect(strFromU8(files['ppt/slides/_rels/slide3.xml.rels']!)).toContain('../media/image1.png')
  })

  it('scales design frames of other sizes into the first frame size and escapes text', () => {
    const canvas = compileCanvasSpec({ title: 'A & B', frames: [
      { width: 1000, height: 500, elements: [] },
      { width: 500, height: 500, elements: [{ type: 'text', text: 'x < y', x: 0, y: 0, w: 500, h: 100 }] },
    ] }, 'design')
    const files = unzipSync(buildPptx(canvas, { now }))
    expect(strFromU8(files['ppt/presentation.xml']!)).toContain('<p:sldSz cx="9525000" cy="4762500"/>')
    const slide2 = strFromU8(files['ppt/slides/slide2.xml']!)
    expect(slide2).toContain('<a:t>x &lt; y</a:t>')
    // 500px frame centered in a 1000px-wide slide: offset 250px = 2381250 EMU.
    expect(slide2).toContain('<a:off x="2381250" y="0"/>')
    expect(strFromU8(files['docProps/core.xml']!)).toContain('A &amp; B')
  })
})
