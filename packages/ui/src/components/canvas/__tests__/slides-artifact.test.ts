import { describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import type { ArtifactTheme } from '@nexgile/shared/design-system/browser'
import { CANVAS_THEMES, compileCanvasSpec, type TextElement } from '../canvas-spec'
import { checkDeck, contrastRatio, deckCheckText, DECK_MAX_FACES, parseColour } from '../deck-rules'
import { applyCanvasEdits, CanvasEditError, deckSlideIds } from '../slide-edits'
import { canvasThemeFromArtifactTheme, hexColour } from '../design-theme'
import { buildPptx } from '../canvas-pptx'
import { renderFrameSvg } from '../canvas-svg'
import { buildCanvasPrintHtml } from '../canvas-export'

/**
 * ART-33 (#266): slides as an artifact. Deck rules (ported from the Coding Agent's deckRules.ts and
 * adapted to canvas JSON), slide ids and slide-targeted edits, the design system's theme, PDF pages.
 */

/** The deck of canvas-outputs.e2e.ts: a title slide, bullets, a chart. */
const DECK = {
  title: 'Launch plan',
  theme: 'light',
  footer: 'Nexgile',
  slides: [
    { layout: 'title', title: 'Launch plan', subtitle: 'November 2026', notes: 'Open with the customer story.' },
    { title: 'Highlights', bullets: ['Beta signups doubled', 'Two design partners', { text: 'Globex and Initech', level: 2 }] },
    { title: 'Signups by week', chart: { chart: 'bar', labels: ['W1', 'W2', 'W3'], series: [{ name: 'Signups', values: [120, 180, 260] }], showValues: true }, notes: 'Growth came from the waitlist.' },
  ],
}

const rules = (spec: unknown) => checkDeck(spec).findings.map(finding => finding.rule)

describe('deck rules', () => {
  it('finds nothing on the e2e deck, and says what it measured', () => {
    const check = checkDeck(DECK)
    expect(check.findings).toEqual([])
    expect(check.slides).toBe(3)
    expect(check.faces).toEqual(['Arial'])
    expect(check.lowestContrast).toBeGreaterThanOrEqual(4.5)
    expect(deckCheckText(1, check)).toStartWith('Deck check of version 1: 3 slides, no findings (1 font faces, lowest contrast ')
  })

  it('a deck with 6 font faces gets the faces finding, naming them', () => {
    const fonts = ['Inter', 'Fraunces', 'Lora', 'Roboto Mono', 'Bebas Neue']
    const spec = {
      slides: [
        { layout: 'title', title: 'Fonts', subtitle: 'Too many' },
        { title: 'Faces', elements: fonts.map((font, i) => ({ type: 'text', x: 100, y: 200 + i * 60, w: 600, h: 50, text: font, fontSize: 24, fontFamily: `${font}, sans-serif` })) },
      ],
    }
    const check = checkDeck(spec)
    expect(check.faces).toHaveLength(6)
    const faces = check.findings.filter(finding => finding.rule === 'faces')
    expect(faces).toHaveLength(1)
    expect(faces[0]!.message).toBe(`The deck uses 6 font faces (Arial, Inter, Fraunces, Lora, Roboto Mono, Bebas Neue); use at most ${DECK_MAX_FACES}: one display face and one text face, as the design system sets them.`)
    // Four faces in all is within the rule; a family counts once whatever its case
    const four = { ...spec, slides: [spec.slides[0], { ...spec.slides[1], elements: spec.slides[1]!.elements!.slice(0, 3).concat([{ type: 'text', x: 100, y: 500, w: 600, h: 50, text: 'again', fontSize: 24, fontFamily: 'inter' }]) }] }
    expect(rules(four)).not.toContain('faces')
  })

  it('wants a title slide first', () => {
    expect(rules({ slides: [{ title: 'Highlights', bullets: ['One'] }] })).toEqual(['title-slide'])
    expect(rules({ slides: [{ layout: 'section', title: 'Part one' }] })).toEqual([])
  })

  it('one idea a slide: one heading, at most 6 points', () => {
    const points = Array.from({ length: 7 }, (_, i) => `Point ${i + 1}`)
    const check = checkDeck({ slides: [{ layout: 'title', title: 'Deck' }, { id: 'busy', title: 'Busy', bullets: points }] })
    expect(check.findings).toEqual([
      { rule: 'one-idea', slide: 2, slideId: 'busy', message: 'Slide 2 has 7 points (at most 6): keep one idea per slide and split the rest onto slides of their own.' },
    ])
    const twoHeadings = { slides: [{ layout: 'title', title: 'Deck' }, { title: 'One', elements: [{ type: 'text', x: 100, y: 400, w: 800, h: 80, text: 'Two', fontSize: 40, bold: true }] }] }
    expect(rules(twoHeadings)).toEqual(['one-idea'])
  })

  it('at most about 40 words of body text a slide; the title, footer and number do not count', () => {
    const body = Array.from({ length: 41 }, (_, i) => `word${i}`).join(' ')
    const check = checkDeck({ footer: 'A footer of several words here', slides: [{ layout: 'title', title: 'Deck' }, { title: 'A long title of many words that do not count', text: body }] })
    expect(check.findings.map(f => [f.rule, f.slideId])).toEqual([['words', 'slide-2']])
    expect(check.findings[0]!.message).toContain('41 words of body text')
    expect(rules({ slides: [{ layout: 'title', title: 'Deck' }, { title: 'Short', text: body.split(' ').slice(0, 40).join(' ') }] })).toEqual([])
  })

  it('finds text under 4.5:1 on what is behind it: the slide, a filled shape, its own fill', () => {
    const spec = {
      slides: [
        { layout: 'title', title: 'Deck' },
        {
          title: 'Contrast',
          elements: [
            { type: 'text', x: 100, y: 250, w: 400, h: 50, text: 'pale', fontSize: 24, color: '#BBBBBB' },
            { type: 'shape', shape: 'rect', x: 600, y: 250, w: 500, h: 200, fill: '#111111' },
            { type: 'text', x: 650, y: 300, w: 400, h: 50, text: 'on the card', fontSize: 24, color: '#FFFFFF' },
            { type: 'text', x: 100, y: 400, w: 400, h: 60, text: 'own fill', fontSize: 24, color: '#777777', fill: '#888888' },
          ],
        },
      ],
    }
    const check = checkDeck(spec)
    expect(check.findings.map(f => f.rule)).toEqual(['contrast', 'contrast'])
    expect(check.findings[0]!.message).toContain('"pale" is #BBBBBB on #FFFFFF, a contrast of 1.9:1')
    expect(check.findings[1]!.message).toContain('"own fill" is #777777 on #888888')
  })

  it('keeps text inside the safe area', () => {
    const spec = { slides: [{ layout: 'title', title: 'Deck' }, { title: 'Edge', elements: [{ type: 'text', x: 4, y: 300, w: 300, h: 40, text: 'At the edge', fontSize: 24 }] }] }
    const check = checkDeck(spec)
    expect(check.findings).toEqual([
      { rule: 'safe-area', slide: 2, slideId: 'slide-2', message: 'Slide 2: "At the edge" reaches outside the safe area: keep text 22 px from every edge of the 1280×720 slide.' },
    ])
  })

  it('every built-in layout keeps every rule in every built-in theme', () => {
    for (const theme of Object.keys(CANVAS_THEMES)) {
      const spec = {
        theme,
        footer: 'Footer',
        slides: [
          { layout: 'title', title: 'Deck', subtitle: 'Sub' },
          { layout: 'section', title: 'Part', subtitle: 'Why' },
          { title: 'Bullets', bullets: ['One', 'Two'] },
          { layout: 'two-column', title: 'Cols', left: ['A'], right: ['B'], leftTitle: 'L', rightTitle: 'R' },
          { layout: 'quote', quote: 'Short quote.', author: 'Someone' },
          { layout: 'stats', title: 'Stats', stats: [{ value: '24%', label: 'Growth' }] },
          { title: 'Chart', chart: { labels: ['A'], values: [1] } },
        ],
      }
      expect({ theme, findings: checkDeck(spec).findings }).toEqual({ theme, findings: [] })
    }
  })

  it('reads colours as the reference does', () => {
    expect(parseColour('#0f766e')).toEqual([15, 118, 110, 1])
    expect(parseColour('rgb(15 118 110 / 50%)')).toEqual([15, 118, 110, 0.5])
    expect(parseColour('hsl(0 0% 100%)')).toEqual([255, 255, 255, 1])
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5)
  })
})

describe('slide ids and slide-targeted edits', () => {
  const content = JSON.stringify({ ...DECK, slides: [{ ...DECK.slides[0], id: 'intro' }, ...DECK.slides.slice(1)] }, null, 2)

  it('names each slide by its own id, else slide-<n>; the compiled frames carry the same ids', () => {
    expect(deckSlideIds(JSON.parse(content))).toEqual(['intro', 'slide-2', 'slide-3'])
    expect(compileCanvasSpec(JSON.parse(content), 'slides').frames.map(f => f.id)).toEqual(['intro', 'slide-2', 'slide-3'])
  })

  it("changes slide 2's title only, though the words occur on another slide too", () => {
    const next = applyCanvasEdits(content, [{ slide: 'slide-2', old: 'Highlights', new: 'Q1 highlights' }])
    const spec = JSON.parse(next)
    expect(spec.slides[1].title).toBe('Q1 highlights')
    expect(spec.slides[0]).toEqual(JSON.parse(content).slides[0])
    expect(compileCanvasSpec(spec, 'slides').frames[1]!.name).toBe('Q1 highlights')
    // The same words on two slides: only the named slide changes
    const twice = JSON.stringify({ slides: [{ layout: 'title', title: 'Plan' }, { title: 'Plan' }] })
    expect(JSON.parse(applyCanvasEdits(twice, [{ slide: 'slide-2', old: 'Plan', new: 'Roadmap' }])).slides.map((s: { title: string }) => s.title)).toEqual(['Plan', 'Roadmap'])
  })

  it('matches a slide edit as JSON too, and words with quotes as written', () => {
    const next = applyCanvasEdits(content, [{ slide: 'slide-3', old: '"showValues": true', new: '"showValues": false' }])
    expect(JSON.parse(next).slides[2].chart.showValues).toBe(false)
    const quoted = JSON.stringify({ slides: [{ title: 'Say "hi"' }] })
    expect(JSON.parse(applyCanvasEdits(quoted, [{ slide: 'slide-1', old: 'Say "hi"', new: 'Say "hello"' }])).slides[0].title).toBe('Say "hello"')
  })

  it('refuses an unknown slide, missing or repeated text, and an edit that breaks the slide, changing nothing', () => {
    const fail = (edits: Parameters<typeof applyCanvasEdits>[1]) => {
      try {
        applyCanvasEdits(content, edits)
      } catch (error) {
        return error instanceof CanvasEditError ? error.code : 'other'
      }
      return 'applied'
    }
    expect(fail([{ slide: 'slide-9', old: 'x', new: 'y' }])).toBe('unknown_slide')
    expect(fail([{ slide: 'slide-2', old: 'Nowhere', new: 'y' }])).toBe('not_found')
    expect(fail([{ old: 'Launch plan', new: 'y' }])).toBe('ambiguous')
    expect(fail([{ slide: 'slide-2', old: '"title": "Highlights",', new: '"title": ' }])).toBe('breaks_slide')
    expect(fail([{ slide: 'slide-2', old: 'Highlights', new: 'Better' }])).toBe('applied')
  })
})

describe('the design system as the deck theme', () => {
  const theme: ArtifactTheme = {
    level: 'code',
    light: { accent: '#0f766e', paper: 'hsl(40 33% 98%)', ink: '222 47% 11%' },
    dark: { paper: '#0b1220', ink: '#e2e8f0', accent: '#5eead4' },
    extra: ['#b45309'],
    fonts: { text: { stack: ['Inter', 'sans-serif'], kitFamily: 'IBM Plex Sans', inKit: false }, display: { stack: ['Fraunces'], kitFamily: 'Fraunces', inKit: true } },
  }

  it('maps roles to the canvas theme in hex, with the kit family after the brand font', () => {
    const light = canvasThemeFromArtifactTheme(theme, 'light')
    expect(light.accent).toBe('#0F766E')
    expect(light.background).toBe(hexColour('hsl(40 33% 98%)')!)
    expect(light.foreground).toBe(hexColour('hsl(222 47% 11%)')!)
    expect(light.fontFamily).toBe("Inter, 'IBM Plex Sans', sans-serif")
    expect(light.palette.slice(0, 2)).toEqual(['#0F766E', '#B45309'])
    const dark = canvasThemeFromArtifactTheme(theme, 'dark')
    expect([dark.background, dark.foreground, dark.accent]).toEqual(['#0B1220', '#E2E8F0', '#5EEAD4'])
  })

  it('a deck without a theme takes it; a deck that names one keeps its own', () => {
    const defaultTheme = canvasThemeFromArtifactTheme(theme, 'light')
    const plain = compileCanvasSpec({ slides: DECK.slides }, 'slides', undefined, { defaultTheme })
    expect(plain.theme.accent).toBe('#0F766E')
    expect(plain.frames[0]!.background).toBe(defaultTheme.background)
    expect(renderFrameSvg(plain.frames[1]!, { fontFamily: plain.theme.fontFamily })).toContain("font-family:Inter, 'IBM Plex Sans', sans-serif")
    expect(compileCanvasSpec(DECK, 'slides', undefined, { defaultTheme }).theme.accent).toBe(CANVAS_THEMES.light!.accent)
    // and the themed deck keeps the deck rules
    expect(checkDeck({ slides: DECK.slides }, plain).findings).toEqual([])
  })
})

describe('fonts and pages', () => {
  it('a text element may set its own font: drawn in the SVG and written to the PowerPoint run', () => {
    const canvas = compileCanvasSpec({ slides: [{ layout: 'title', title: 'Deck' }, { title: 'Font', elements: [{ type: 'text', x: 100, y: 300, w: 500, h: 60, text: 'Brand', fontFamily: '"Fraunces", serif' }] }] }, 'slides')
    const el = canvas.frames[1]!.elements.find(e => e.type === 'text' && e.paragraphs[0]!.text === 'Brand') as TextElement
    expect(el.fontFamily).toBe('"Fraunces", serif')
    expect(renderFrameSvg(canvas.frames[1]!, { fontFamily: canvas.theme.fontFamily })).toContain("font-family:'Fraunces', serif")
    const pptx = unzipSync(buildPptx(canvas, { now: new Date(0) }))
    expect(strFromU8(pptx['ppt/slides/slide2.xml']!)).toContain('typeface="Fraunces"')
    // A font name that could escape CSS or XML is dropped
    const bad = compileCanvasSpec({ slides: [{ elements: [{ type: 'text', text: 'x', fontFamily: 'a;}</style>' }] }] }, 'slides')
    expect((bad.frames[0]!.elements[0] as TextElement).fontFamily).toBeUndefined()
  })

  it('prints one page a slide, the page the slide size, loading nothing', () => {
    const canvas = compileCanvasSpec(DECK, 'slides')
    const html = buildCanvasPrintHtml(canvas)
    expect(html.match(/<section class="f0">/g)).toHaveLength(3)
    expect(html).toContain('@page{size:13.333in 7.500in;margin:0}')
    expect(html.match(/@page f\d/g)).toHaveLength(1)
    expect(html).toContain("default-src 'none'; img-src data:")
    expect(html).not.toContain('<script')
  })

  it("prints a design's frames each on a page its own size", () => {
    const canvas = compileCanvasSpec({ title: 'Book swap', frames: [
      { id: 'poster', width: 1240, height: 1754, elements: [{ type: 'text', x: 80, y: 80, w: 800, h: 120, text: 'Book Swap' }] },
      { id: 'square', preset: 'social-square', elements: [{ type: 'text', x: 80, y: 80, w: 800, h: 120, text: 'Book Swap' }] },
      { id: 'poster-2', width: 1240, height: 1754, elements: [] },
    ] }, 'design')
    const html = buildCanvasPrintHtml(canvas)
    expect(html).toContain('@page f0{size:12.917in 18.271in;margin:0}section.f0{page:f0;width:12.917in;height:18.271in}')
    expect(html).toContain('@page f1{size:11.250in 11.250in;margin:0}section.f1{page:f1;width:11.250in;height:11.250in}')
    expect(html.match(/<section class="f\d">/g)).toEqual(['<section class="f0">', '<section class="f1">', '<section class="f0">'])
  })
})
