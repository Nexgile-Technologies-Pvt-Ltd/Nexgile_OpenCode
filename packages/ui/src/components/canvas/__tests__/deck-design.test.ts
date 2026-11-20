import { afterEach, describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { CANVAS_THEMES, compileCanvasSpec, DECK_MOTIFS, inferSlideLayout, SLIDE_LAYOUTS, themeLook, TITLE_COMPOSITIONS, type ChartElement, type ShapeElement, type TextElement } from '../canvas-spec'
import { checkDeck, DECK_SAFE_MARGIN_RATIO } from '../deck-rules'
import { renderFrameSvg } from '../canvas-svg'
import { buildPptx, pptxTypeface } from '../canvas-pptx'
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
  { title: 'Three asks of the board', style: 'cards', bullets: ['Approve two hires', { text: 'Fund the EU region', level: 1 }, { text: '$400k over two quarters', level: 2 }, 'Sign off on pricing'] },
  { layout: 'title', composition: 'split', kicker: 'Board update', title: 'A year of enterprise', subtitle: 'What changed and what is next', meta: 'November 2026' },
  { layout: 'title', composition: 'full-bleed', kicker: 'Launch', title: 'Northwind 3.0', subtitle: 'Faster, safer, cheaper to run', meta: 'Product · 2027' },
  { layout: 'title', composition: 'center', title: 'Centred title', subtitle: 'For a short talk' },
  { layout: 'image', title: 'The new console', image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', caption: 'Live since October' },
  { layout: 'blank', title: 'Free layout', elements: [{ type: 'text', x: 80, y: 200, w: 600, h: 60, text: 'A line of our own' }] },
  { layout: 'closing', subtitle: 'Questions', meta: 'finance@example.com' },
]

/** A 1×1 PNG, so a composition that takes an image can be drawn without the file system. */
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** Every text box of a frame (text elements and labelled shapes) with its box. */
function textBoxes(frame: { elements: unknown[] }) {
  return (frame.elements as Array<TextElement | ShapeElement | { type: string }>).flatMap(el => {
    if (el.type === 'text') {
      const t = el as TextElement
      const text = t.paragraphs.map(p => p.text).join('\n')
      return text.trim() ? [{ text, x: t.x, y: t.y, w: t.w, h: t.h }] : []
    }
    if (el.type === 'shape' && (el as ShapeElement).text?.trim()) {
      const sh = el as ShapeElement
      return [{ text: sh.text!, x: sh.x, y: sh.y, w: sh.w, h: sh.h }]
    }
    return []
  })
}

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
    // The fixture deck uses every layout there is
    expect(new Set(EVERY_LAYOUT.map(slide => inferSlideLayout(slide)))).toEqual(new Set(SLIDE_LAYOUTS))
  })

  it('keeps every deck rule in every theme, every layout included', () => {
    for (const theme of Object.keys(CANVAS_THEMES)) {
      const spec = { theme, footer: 'Footer', slides: EVERY_LAYOUT }
      const check = checkDeck(spec)
      expect({ theme, findings: check.findings }).toEqual({ theme, findings: [] })
      expect(check.faces.length).toBeLessThanOrEqual(2)
    }
  })

  it('compiles each layout on its own, inside the 3% safe area and with no deck finding, in every style', () => {
    const titleSlide = { layout: 'title', title: 'Deck', subtitle: 'A subtitle' }
    for (const theme of Object.keys(CANVAS_THEMES)) {
      for (const slide of EVERY_LAYOUT) {
        const spec = { theme, slides: [titleSlide, slide] }
        const canvas = compileCanvasSpec(spec, 'slides')
        const frame = canvas.frames[1]!
        const margin = Math.round(Math.min(frame.width, frame.height) * DECK_SAFE_MARGIN_RATIO)
        const outside = textBoxes(frame).filter(b => b.x < margin || b.y < margin || b.x + b.w > frame.width - margin || b.y + b.h > frame.height - margin)
        const label = `${theme} ${String((slide as Record<string, unknown>).layout ?? inferSlideLayout(slide))} ${String((slide as Record<string, unknown>).composition ?? (slide as Record<string, unknown>).style ?? '')}`
        expect({ label, outside }).toEqual({ label, outside: [] })
        expect(textBoxes(frame).length).toBeGreaterThan(0)
        expect({ label, findings: checkDeck(spec).findings }).toEqual({ label, findings: [] })
      }
    }
  })

  it('draws every motif in every title composition and on section slides, clear of the text', () => {
    for (const motif of DECK_MOTIFS) {
      for (const base of ['studio', 'midnight', 'light']) {
        const slides = [
          ...TITLE_COMPOSITIONS.map(composition => ({ layout: 'title', composition, kicker: 'Kicker', title: 'A title of some length', subtitle: 'A subtitle', meta: 'Meta' })),
          { layout: 'section', title: 'A section' },
          { layout: 'closing', title: 'Thank you', meta: 'hello@example.com' },
        ]
        const spec = { theme: { base, motif }, slides }
        expect({ motif, base, findings: checkDeck(spec).findings }).toEqual({ motif, base, findings: [] })
        const canvas = compileCanvasSpec(spec, 'slides')
        expect(canvas.theme.motif ?? 'mesh').toBe(motif)
        // A motif adds decoration on the editorial title slide (none adds nothing)
        const shapes = canvas.frames[0]!.elements.filter(el => el.type === 'shape').length
        if (motif === 'none') expect(shapes).toBe(2)
        else expect(shapes).toBeGreaterThan(3)
      }
    }
  })

  it('takes each style\'s motif', () => {
    for (const style of DESIGN_STYLES) expect(themeLook(CANVAS_THEMES[style.id]!).motif).toBe(style.motif)
    expect(themeLook(CANVAS_THEMES.light!).motif).toBe('mesh')
  })

  it('composes title slides three ways (and centred)', () => {
    const one = (slide: Record<string, unknown>) => compileCanvasSpec({ theme: 'studio', slides: [{ layout: 'title', title: 'Deck', ...slide }] }, 'slides').frames[0]!
    const editorial = one({})
    expect((editorial.elements[0] as ShapeElement).gradient?.from).toBe(CANVAS_THEMES.studio!.heroFrom!)
    expect(textBoxes(editorial)[0]!.x).toBe(80)
    const split = one({ composition: 'split' })
    const panel = split.elements[0] as ShapeElement
    expect(panel.x).toBe(768)
    expect(panel.fill).toBe(CANVAS_THEMES.studio!.accent)
    expect(textBoxes(split).every(b => b.x + b.w <= 768)).toBe(true)
    const splitImage = one({ composition: 'split', image: PIXEL })
    expect(splitImage.elements[0]).toMatchObject({ type: 'image', x: 768, fit: 'cover' })
    const bleed = one({ composition: 'full-bleed' })
    expect((bleed.elements[0] as ShapeElement).w).toBe(1280)
    expect((bleed.elements[0] as ShapeElement).fill).toBe(CANVAS_THEMES.studio!.accent)
    const bleedTitle = bleed.elements.find(el => el.type === 'text') as TextElement
    expect(bleedTitle.color).toBe(CANVAS_THEMES.studio!.onAccent)
    expect(bleedTitle.fontSize).toBe(96)
    const bleedImage = one({ composition: 'full-bleed', image: PIXEL })
    expect(bleedImage.elements[0]).toMatchObject({ type: 'image', w: 1280, h: 720 })
    expect(bleedImage.elements[1]).toMatchObject({ type: 'shape', fill: '#0B0B0F', opacity: 0.6 })
    const centre = one({ align: 'center' })
    expect((centre.elements.find(el => el.type === 'text') as TextElement).align).toBe('center')
    expect(one({ composition: 'Full Bleed' }).elements[0]).toMatchObject({ w: 1280, fill: CANVAS_THEMES.studio!.accent })
  })

  it('gives a long meta line two lines above the bottom margin, not one cut short', () => {
    const meta = '120-person software company · Decision requested: approve a 1 March pilot'
    for (const composition of TITLE_COMPOSITIONS) {
      const frame = compileCanvasSpec({ theme: 'executive', slides: [{ layout: 'title', composition, title: 'A four-day week, tested not assumed', meta }] }, 'slides').frames[0]!
      const box = textBoxes(frame).find(b => b.text === meta)!
      if (composition !== 'center') expect(box.h).toBeGreaterThanOrEqual(2 * 18 * 1.3)
      expect(box.y + box.h).toBeLessThanOrEqual(720 - Math.round(720 * DECK_SAFE_MARGIN_RATIO))
    }
  })

  it('draws bullets as numbered cards on request', () => {
    const canvas = compileCanvasSpec({ theme: 'studio', slides: [{ title: 'Asks', numbered: true, bullets: ['One', { text: 'detail', level: 2 }, 'Two', 'Three'] }] }, 'slides')
    const texts = canvas.frames[0]!.elements.filter((el): el is TextElement => el.type === 'text').map(t => t.paragraphs.map(p => p.text).join('|'))
    expect(texts).toEqual(expect.arrayContaining(['01', 'One', 'detail', '02', 'Two', '03', 'Three']))
    expect(canvas.frames[0]!.elements.filter(el => el.type === 'shape' && (el as ShapeElement).fill === CANVAS_THEMES.studio!.card).length).toBe(3)
    expect(() => compileCanvasSpec({ slides: [{ title: 'X', style: 'cards', bullets: ['Only one'] }] }, 'slides')).toThrow('two to six')
  })

  it('measures text on a gradient against the stop that reads worse', () => {
    const spec = {
      theme: 'light',
      slides: [
        { layout: 'title', title: 'Deck' },
        { title: 'On a gradient', elements: [
          { type: 'shape', x: 100, y: 300, w: 600, h: 200, fill: '#FFFFFF', gradient: { from: '#FFFFFF', to: '#333333' } },
          { type: 'text', x: 120, y: 320, w: 560, h: 160, text: 'Dark text', color: '#111111' },
        ] },
      ],
    }
    const canvas = compileCanvasSpec(spec, 'slides')
    expect((canvas.frames[1]!.elements.find(el => el.type === 'shape' && (el as ShapeElement).gradient) as ShapeElement).gradient).toBeDefined()
    const findings = checkDeck(spec).findings.filter(f => f.rule === 'contrast')
    expect(findings).toHaveLength(1)
    expect(findings[0]!.message).toContain('#111111 on #333333')
  })

  it('draws a two-column side given as an object, as a model writes it', () => {
    const canvas = compileCanvasSpec({ theme: 'executive', slides: [{ layout: 'two-column', title: 'Evidence', left: { title: 'The trial', bullets: ['61 companies', '56 kept it'] }, right: { heading: 'For us', text: 'Our risk is coverage.' } }] }, 'slides')
    const texts = canvas.frames[0]!.elements.filter((el): el is TextElement => el.type === 'text').map(t => t.paragraphs.map(p => p.text).join('|'))
    expect(texts).toEqual(expect.arrayContaining(['The trial', '61 companies|56 kept it', 'For us', 'Our risk is coverage.']))
  })

  it('names content a layout does not draw, so it is not lost without a word', () => {
    const spec = { theme: 'studio', slides: [
      { layout: 'title', title: 'Deck', image: PIXEL },
      { layout: 'closing', title: 'The ask', bullets: ['One', 'Two'] },
      { layout: 'section', title: 'Part', stats: [{ value: '1' }] },
      { layout: 'title', composition: 'split', title: 'Deck', image: PIXEL },
    ] }
    const unused = checkDeck(spec).findings.filter(f => f.rule === 'unused')
    expect(unused.map(f => [f.slide, f.message.match(/"(\w+)"/)![1]])).toEqual([[1, 'image'], [2, 'bullets'], [3, 'stats']])
    expect(unused[1]!.message).toBe('Slide 2: the closing layout does not draw "bullets", so it is not on the slide. Move it to a layout that draws it (bullets, image, chart) or to the slide\'s notes.')
    expect(unused[0]!.message).toContain('"composition": "split" or "full-bleed"')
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
    expect(theme).toContain('<a:majorFont><a:latin typeface="Bricolage Grotesque" pitchFamily="34" charset="0"/>')
    expect(theme).toContain('<a:minorFont><a:latin typeface="Public Sans" pitchFamily="34" charset="0"/>')
  })

  it('names each face with a fallback of its class', () => {
    expect(pptxTypeface(CANVAS_THEMES.editorial!.displayFont!)).toBe('typeface="Fraunces" pitchFamily="18" charset="0"')
    expect(pptxTypeface(CANVAS_THEMES.studio!.fontFamily)).toBe('typeface="Public Sans" pitchFamily="34" charset="0"')
    expect(pptxTypeface('"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace')).toBe('typeface="JetBrains Mono" pitchFamily="49" charset="0"')
    expect(pptxTypeface('Arial, Helvetica, sans-serif')).toBe('typeface="Arial" pitchFamily="34" charset="0"')
    expect(pptxTypeface('Brand')).toBe('typeface="Brand"')
  })

  it('writes a deck of every layout that opens: every slide, every text', () => {
    for (const theme of ['studio', 'editorial-dark', 'light']) {
      const deck = compileCanvasSpec({ theme, footer: 'Q3 review', slides: EVERY_LAYOUT }, 'slides')
      const files = unzipSync(buildPptx(deck, { now: new Date('2026-11-20T00:00:00Z') }))
      const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      expect(slides).toHaveLength(EVERY_LAYOUT.length)
      const presentation = strFromU8(files['ppt/presentation.xml']!)
      expect(presentation.match(/<p:sldId /g)).toHaveLength(EVERY_LAYOUT.length)
      const types = strFromU8(files['[Content_Types].xml']!)
      expect(types.match(/presentationml\.slide\+xml/g)).toHaveLength(EVERY_LAYOUT.length)
      deck.frames.forEach((frame, i) => {
        const xml = strFromU8(files[`ppt/slides/slide${i + 1}.xml`]!)
        const runs = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")).join('\n')
        for (const box of textBoxes(frame)) {
          for (const line of box.text.split('\n')) expect({ slide: i + 1, line, found: runs.includes(line) }).toEqual({ slide: i + 1, line, found: true })
        }
      })
    }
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
