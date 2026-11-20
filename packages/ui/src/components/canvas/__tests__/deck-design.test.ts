import { afterEach, describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { CANVAS_THEMES, compileCanvasSpec, inferSlideLayout, SLIDE_LAYOUTS, themeLook, type ChartElement, type ShapeElement, type TextElement } from '../canvas-spec'
import { checkDeck } from '../deck-rules'
import { renderFrameSvg } from '../canvas-svg'
import { buildPptx } from '../canvas-pptx'
import { canvasFontCss, canvasFontFamilies, loadCanvasFonts, resetCanvasFontsForTests } from '../canvas-fonts'

/**
 * ART-55 (#292): designed decks. The design styles as deck themes (fonts, cards, gradients), the new
 * layouts, and the fonts carried inside each frame's SVG.
 */

const EVERY_LAYOUT = [
  { layout: 'title', kicker: 'Quarterly review', title: 'Q3: the quarter enterprise took off', subtitle: 'Revenue, customers and next steps', meta: 'Finance · 14 October 2026' },
  { layout: 'agenda', items: [{ title: 'Results', detail: 'Revenue and margin' }, 'Customers', 'Product', 'Next quarter', 'Asks'] },
  { layout: 'section', title: 'Results', subtitle: 'Faster than plan' },
  { kicker: 'Results', title: 'Revenue grew 24%', stats: [{ value: '$4.2M', label: 'Revenue', note: '+24% on Q2' }, { value: '61%', label: 'Margin' }, { value: '1.8%', label: 'Churn' }] },
  { layout: 'big-number', value: '24%', label: 'Growth on Q2', kicker: 'Headline', title: 'Two deals carried the quarter', detail: 'Acme and Globex signed in August.' },
  { kicker: 'Customers', title: 'Churn fell every month', chart: { type: 'line', labels: ['Apr', 'May', 'Jun'], series: [{ name: 'Churn', values: [3.1, 2.6, 1.8] }] } },
  { title: 'Three things shipped', cards: [{ title: 'Single sign-on', text: 'SAML and SCIM.' }, { title: 'Audit log', text: 'Every change, exportable.' }, { title: 'Faster sync', text: 'Every 5 minutes.' }] },
  { title: 'The road to launch', steps: [{ label: 'July', title: 'Beta', state: 'done' }, { label: 'October', title: 'Pricing', state: 'now' }, { label: 'December', title: 'Launch', state: 'next' }] },
  { title: 'Self-hosted halves build time', options: [{ title: 'Hosted', subtitle: '$1,900 a month', points: ['No setup'] }, { title: 'Self-hosted', subtitle: '$900 a month', recommended: true, points: ['6 minute builds'] }] },
  { title: 'Four deals could close', table: { columns: ['Account', 'Value'], rows: [['Initech', '$240k'], ['Stark', '$95k']] } },
  { layout: 'two-column', title: 'Hiring is the ask', leftTitle: 'What', left: ['Two engineers'], rightTitle: 'Why', right: ['Tickets doubled'] },
  { layout: 'quote', quote: 'The audit log was the reason we could sign.', author: 'Dana Whitfield', role: 'CIO, Globex' },
  { title: 'Next quarter', bullets: ['Close two deals', 'Hire two engineers'] },
  { layout: 'closing', subtitle: 'Questions', meta: 'finance@example.com' },
]

afterEach(() => resetCanvasFontsForTests())

describe('design styles as deck themes', () => {
  it('registers every style, light and dark, with its fonts and look', () => {
    for (const style of DESIGN_STYLES) {
      for (const name of [style.id, `${style.id}-dark`]) {
        const theme = CANVAS_THEMES[name]!
        expect(theme.style).toBe(style.id)
        expect(theme.fontFamily.startsWith(`"${style.fonts.text}"`)).toBe(true)
        expect(theme.displayFont!.startsWith(`"${style.fonts.display}"`)).toBe(true)
      }
      expect(CANVAS_THEMES[style.id]!.background).toBe(style.light.paper)
      expect(CANVAS_THEMES[`${style.id}-dark`]!.background).toBe(style.dark.paper)
    }
  })

  it('gives the plain themes a derived look', () => {
    const look = themeLook(CANVAS_THEMES.light!)
    expect(look.displayFont).toBe(CANVAS_THEMES.light!.fontFamily)
    expect(look.heroFrom).toMatch(/^#[0-9A-F]{6}$/)
    expect(look.shadow).toBe(false)
  })

  it('keeps a style base under a custom theme', () => {
    const canvas = compileCanvasSpec({ theme: { base: 'editorial', accent: '#0F766E' }, slides: [{ layout: 'title', title: 'Deck' }] }, 'slides')
    expect(canvas.theme.accent).toBe('#0F766E')
    expect(canvas.theme.displayFont).toBe(CANVAS_THEMES.editorial!.displayFont)
    expect(canvas.theme.heroFrom).toBe(CANVAS_THEMES.editorial!.heroFrom)
  })

  it('draws titles in the display face and body text in the text face', () => {
    const canvas = compileCanvasSpec({ theme: 'studio', slides: [{ title: 'Revenue grew 24%', bullets: ['One'] }] }, 'slides')
    const texts = canvas.frames[0]!.elements.filter((el): el is TextElement => el.type === 'text')
    expect(texts.find(t => t.paragraphs[0]!.text === 'Revenue grew 24%')!.fontFamily).toBe(CANVAS_THEMES.studio!.displayFont)
    expect(texts.find(t => t.bullets)!.fontFamily).toBeUndefined()
    expect(texts.find(t => t.bullets)!.bulletColor).toBe(CANVAS_THEMES.studio!.accent)
  })
})

describe('the new layouts', () => {
  it('infers each from its fields', () => {
    expect(inferSlideLayout({ cards: [] })).toBe('cards')
    expect(inferSlideLayout({ steps: [] })).toBe('timeline')
    expect(inferSlideLayout({ options: [] })).toBe('comparison')
    expect(inferSlideLayout({ items: [] })).toBe('agenda')
    expect(inferSlideLayout({ table: {} })).toBe('table')
    expect(inferSlideLayout({ value: '24%', text: 'detail' })).toBe('big-number')
    expect(SLIDE_LAYOUTS).toContain('closing')
  })

  it('keeps every deck rule in every theme, every layout included', () => {
    for (const theme of Object.keys(CANVAS_THEMES)) {
      const spec = { theme, footer: 'Footer', slides: EVERY_LAYOUT }
      const check = checkDeck(spec)
      expect({ theme, findings: check.findings }).toEqual({ theme, findings: [] })
      expect(check.faces.length).toBeLessThanOrEqual(2)
    }
  })

  it('numbers section slides and draws the title slide on the gradient', () => {
    const canvas = compileCanvasSpec({ theme: 'aurora', slides: [{ layout: 'title', title: 'Deck' }, { layout: 'section', title: 'One' }, { layout: 'section', title: 'Two' }] }, 'slides')
    const hero = canvas.frames[0]!.elements[0] as ShapeElement
    expect(hero.gradient).toEqual({ from: CANVAS_THEMES.aurora!.heroFrom!, to: CANVAS_THEMES.aurora!.heroTo!, angle: 35 })
    const numbers = canvas.frames.slice(1).map(f => (f.elements.find(el => el.type === 'text') as TextElement).paragraphs[0]!.text)
    expect(numbers).toEqual(['01', '02'])
  })

  it('reads a slide chart\'s "type" as its kind', () => {
    const canvas = compileCanvasSpec({ slides: [{ title: 'Churn', chart: { type: 'line', labels: ['A', 'B'], values: [1, 2] } }] }, 'slides')
    expect((canvas.frames[0]!.elements.find(el => el.type === 'chart') as ChartElement).chart).toBe('line')
  })

  it('reports what a layout is missing', () => {
    expect(() => compileCanvasSpec({ slides: [{ layout: 'cards', title: 'X' }] }, 'slides')).toThrow('the cards layout needs "cards"')
    expect(() => compileCanvasSpec({ slides: [{ layout: 'comparison', options: [{ title: 'One' }] }] }, 'slides')).toThrow('two to four')
    expect(() => compileCanvasSpec({ slides: [{ layout: 'big-number', title: 'X' }] }, 'slides')).toThrow('"value"')
  })
})

describe('drawing and PowerPoint', () => {
  const canvas = compileCanvasSpec({ theme: 'studio', slides: EVERY_LAYOUT }, 'slides')

  it('draws gradients, shadows, weights, capitals and bullet colours in the SVG', () => {
    const svg = canvas.frames.map(frame => renderFrameSvg(frame, { fontFamily: canvas.theme.fontFamily, palette: canvas.theme.palette })).join('')
    expect(svg).toContain('<linearGradient id="grad-f0-l0"')
    expect(svg).toContain('filter="url(#shadow-soft)"')
    expect(svg).toContain('text-transform:uppercase')
    expect(svg).toContain('letter-spacing:0.12em')
    expect(svg).toContain(`font-weight:${CANVAS_THEMES.studio!.displayWeight}`)
    expect(svg).toContain(`color:${CANVAS_THEMES.studio!.accent}">&#8226;`)
  })

  it('writes them as native PowerPoint', () => {
    const files = unzipSync(buildPptx(canvas, { now: new Date('2026-11-20T00:00:00Z') }))
    const slide1 = strFromU8(files['ppt/slides/slide1.xml']!)
    expect(slide1).toContain('<a:gradFill rotWithShape="1">')
    expect(slide1).toContain('cap="all"')
    const slide4 = strFromU8(files['ppt/slides/slide4.xml']!)
    expect(slide4).toContain('<a:outerShdw')
    const theme = strFromU8(files['ppt/theme/theme1.xml']!)
    expect(theme).toContain('<a:majorFont><a:latin typeface="Bricolage Grotesque"/>')
    expect(theme).toContain('<a:minorFont><a:latin typeface="Public Sans"/>')
  })
})

describe('kit fonts inside the SVG', () => {
  const canvas = compileCanvasSpec({ theme: 'editorial', slides: [{ layout: 'title', title: 'Deck' }] }, 'slides')

  it('names the kit families the canvas draws with', () => {
    expect(canvasFontFamilies(canvas)).toEqual(['Fraunces', 'Source Serif 4'])
    expect(canvasFontFamilies(compileCanvasSpec({ theme: 'light', slides: [{ layout: 'title', title: 'Deck' }] }, 'slides'))).toEqual([])
  })

  it('reads each upright file once and puts its rule in the frame', async () => {
    const read: string[] = []
    const css = await loadCanvasFonts(canvas, async file => {
      read.push(file)
      return new Uint8Array([1, 2, 3]).buffer
    })
    await loadCanvasFonts(canvas, async file => {
      read.push(file)
      return new Uint8Array([1]).buffer
    })
    expect(read).toEqual(['fraunces-latin-wght-normal.woff2', 'source-serif-4-latin-wght-normal.woff2'])
    expect(css).toContain('@font-face{font-family:"Fraunces";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,AQID) format("woff2")}')
    const svg = renderFrameSvg(canvas.frames[0]!, { fontFamily: canvas.theme.fontFamily, fontFaceCss: canvasFontCss(canvas) })
    expect(svg).toContain('<defs><style>@font-face{font-family:"Fraunces"')
  })

  it('falls back quietly when a font cannot be read, and tries again later', async () => {
    expect(await loadCanvasFonts(canvas, async () => { throw new Error('no kit') })).toBe('')
    expect(await loadCanvasFonts(canvas, async () => new Uint8Array([1]).buffer)).toContain('Fraunces')
  })

  it('never puts markup into the SVG', () => {
    const svg = renderFrameSvg(canvas.frames[0]!, { fontFamily: 'Arial', fontFaceCss: '</style><script>alert(1)</script>' })
    expect(svg).not.toContain('<script>')
  })
})
