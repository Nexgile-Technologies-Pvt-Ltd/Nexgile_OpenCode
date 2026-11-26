/**
 * Deck rules for `slides` artifacts (ART-33, #266), checked on every create and update.
 *
 * Ported from the Coding Agent's `src/services/artifacts/deckRules.ts` (AR-11.2, feat/artifacts
 * ad19fd5): the same limits (at most 4 font faces, text contrast of 4.5:1, text on the canvas's
 * safe area) and its colour and contrast arithmetic. The reference measures HTML decks; OpenCode's
 * decks are canvas JSON (`canvas-spec.ts` stays the one compiler), so the rules read the compiled
 * frames, with the spec for what only it says (the first slide's layout). The issue adds three
 * rules of Claude's deck guide: a title slide, one idea per slide, at most ~40 words of body text.
 *
 * Findings are returned to the agent with the version, as the page contract's are (ART-19): the
 * version is saved whatever they say, and the agent gets one fix pass.
 *
 * Pure and browser-safe.
 */

import {
  compileCanvasSpec,
  inferSlideLayout,
  primaryFontName,
  slideIdOf,
  type CanvasElement,
  type CanvasFrame,
  type CompiledCanvas,
  type SlideLayout,
} from './canvas-spec'
import { fixPassText, type ArtifactCheckPass } from '@nexgile/shared/artifacts/fix-passes'

/** The most font faces one deck uses (reference `SLIDE_MAX_FACES`). */
export const DECK_MAX_FACES = 4
/** The lowest contrast between a slide's text and what is behind it (WCAG AA, reference `SLIDE_MIN_CONTRAST`). */
export const DECK_MIN_CONTRAST = 4.5
/** The most words of body text on one slide (its title, footer and slide number apart). */
export const DECK_MAX_BODY_WORDS = 40
/** The most top-level bullet points on one slide before it holds more than one idea. */
export const DECK_MAX_POINTS = 6
/** The safe area: text keeps this share of the slide's shorter side from every edge. */
export const DECK_SAFE_MARGIN_RATIO = 0.03
/** The most elements one slide holds (reference `SLIDE_MAX_ELEMENTS`). */
export const DECK_MAX_ELEMENTS = 200
/** The most characters of speaker notes one slide has (reference `SLIDE_MAX_NOTES`). */
export const DECK_MAX_NOTES = 4000
/** Text at least this size and bold is a heading. */
const HEADING_MIN_SIZE = 34

export type DeckRule = 'faces' | 'title-slide' | 'one-idea' | 'words' | 'contrast' | 'safe-area' | 'elements' | 'notes' | 'unused'

/** The content fields a slide can hold, each with the layouts that draw it. A field on any other layout is never drawn. */
const CONTENT_FIELDS: Record<string, readonly SlideLayout[]> = {
  bullets: ['bullets', 'image', 'chart'],
  points: ['bullets'],
  body: ['bullets', 'big-number'],
  text: ['bullets', 'big-number', 'quote'],
  left: ['two-column'],
  right: ['two-column'],
  chart: ['chart'],
  image: ['image', 'title', 'closing'],
  stats: ['stats'],
  items: ['agenda'],
  agenda: ['agenda'],
  cards: ['cards'],
  features: ['cards'],
  steps: ['timeline'],
  milestones: ['timeline'],
  options: ['comparison'],
  table: ['table'],
  value: ['big-number'],
  quote: ['quote'],
  caption: ['image', 'big-number'],
  detail: ['big-number'],
}

export interface DeckFinding {
  rule: DeckRule
  /** 1-based slide number; absent for a finding about the whole deck. */
  slide?: number
  /** The slide's id (`slides[n].id`, else `slide-<n>`), which `update_artifact` edits target. */
  slideId?: string
  message: string
}

export interface DeckCheck {
  slides: number
  /** The font faces the deck draws with, first family of each stack, in the order met. */
  faces: string[]
  /** The lowest text contrast found, rounded down to one decimal; undefined with no text. */
  lowestContrast?: number
  findings: DeckFinding[]
}

// ── Colours (reference deckRules.ts) ─────────────────────────────────────────

export type Rgba = [r: number, g: number, b: number, a: number]

/** A colour, read; undefined for anything else (a gradient, a colour name but white and black). */
export function parseColour(value: string): Rgba | undefined {
  const text = value.trim().toLowerCase()
  if (text === 'white') return [255, 255, 255, 1]
  if (text === 'black') return [0, 0, 0, 1]
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map(digit => digit + digit).join('') : hex
    const channel = (at: number) => parseInt(full.slice(at, at + 2), 16)
    return [channel(0), channel(2), channel(4), full.length === 8 ? channel(6) / 255 : 1]
  }
  const call = /^(rgba?|hsla?)\((.*)\)$/.exec(text)
  if (!call) return undefined
  const parts = call[2]!.replace('/', ' ').split(/[\s,]+/).filter(Boolean)
  if (parts.length < 3) return undefined
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number(parts[3])
  if (call[1]!.startsWith('rgb')) {
    const channel = (part: string) => (part.endsWith('%') ? (Number.parseFloat(part) / 100) * 255 : Number(part))
    const rgb = parts.slice(0, 3).map(channel)
    return rgb.some(Number.isNaN) || Number.isNaN(alpha) ? undefined : [rgb[0]!, rgb[1]!, rgb[2]!, alpha]
  }
  const h = (((Number.parseFloat(parts[0]!) % 360) + 360) % 360) / 360
  const s = Number.parseFloat(parts[1]!) / 100
  const l = Number.parseFloat(parts[2]!) / 100
  if ([h, s, l, alpha].some(Number.isNaN)) return undefined
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255, alpha]
}

function luminance([r, g, b]: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** WCAG's contrast ratio of `text` on `ground`, a text colour with alpha laid over its ground first. */
export function contrastRatio(text: Rgba, ground: Rgba): number {
  const a = text[3]
  const over: Rgba = [text[0] * a + ground[0] * (1 - a), text[1] * a + ground[1] * (1 - a), text[2] * a + ground[2] * (1 - a), 1]
  const [light, dark] = [luminance(over), luminance(ground)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

// ── Reading a slide ──────────────────────────────────────────────────────────

interface SlideText {
  text: string
  fontSize: number
  bold: boolean
  bullets: boolean
  points: number
  color: string
  fill?: string
  font?: string
  box: { x: number; y: number; w: number; h: number }
  opacity: number
}

function textsOf(frame: CanvasFrame): SlideText[] {
  const out: SlideText[] = []
  for (const el of frame.elements) {
    if (el.type === 'text') {
      const text = el.paragraphs.map(p => p.text).join('\n')
      if (!text.trim()) continue
      out.push({
        text,
        fontSize: el.fontSize,
        bold: el.bold,
        bullets: el.bullets,
        points: el.bullets ? el.paragraphs.filter(p => p.level <= 1 && p.text.trim()).length : 0,
        color: el.color,
        ...(el.fill && { fill: el.fill }),
        ...(el.fontFamily && { font: el.fontFamily }),
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
        opacity: el.opacity,
      })
    } else if (el.type === 'shape' && el.text?.trim()) {
      out.push({
        text: el.text,
        fontSize: el.fontSize,
        bold: el.bold,
        bullets: false,
        points: 0,
        color: el.textColor,
        ...(el.fill && { fill: el.fill }),
        ...(el.fontFamily && { font: el.fontFamily }),
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
        opacity: el.opacity,
      })
    }
  }
  return out
}

/**
 * The grounds behind a box: the topmost filled shape (or filled text box) under its centre drawn
 * before it, else the slide's background. A gradient gives both its stops, so contrast is measured
 * against the stop that reads worse (the darker stop under light text, the lighter under dark).
 */
function groundsBehind(frame: CanvasFrame, box: SlideText['box'], own?: string): string[] {
  if (own && parseColour(own)?.[3] !== 0) return [own]
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  let ground = [frame.background]
  for (const el of frame.elements as CanvasElement[]) {
    const fill = el.type === 'shape' || el.type === 'text' ? el.fill : undefined
    if (!fill || parseColour(fill)?.[3] === 0) continue
    if (el.type === 'shape' && (el.shape === 'line' || el.shape === 'arrow')) continue
    if (cx >= el.x && cx <= el.x + el.w && cy >= el.y && cy <= el.y + el.h) {
      if (el.x === box.x && el.y === box.y && el.w === box.w && el.h === box.h && el.type === 'text') continue
      ground = el.type === 'shape' && el.gradient ? [el.gradient.from, el.gradient.to] : [fill]
    }
  }
  return ground
}

const words = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length

/** The family a font stack draws with: its first, unquoted. */
function faceOf(stack: string): string {
  return stack.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || primaryFontName(stack)
}

// ── The check ────────────────────────────────────────────────────────────────

/**
 * Checks a deck spec (the `slides` artifact's content, as the agent wrote it). A spec that does
 * not compile is the caller's error to report; this only measures a deck that renders.
 */
export function checkDeck(spec: unknown, compiled: CompiledCanvas = compileCanvasSpec(spec, 'slides')): DeckCheck {
  const rawSlides: unknown[] = Array.isArray(spec) ? spec : Array.isArray((spec as { slides?: unknown })?.slides) ? (spec as { slides: unknown[] }).slides : []
  const findings: DeckFinding[] = []
  const faces: string[] = []
  const addFace = (stack: string | undefined) => {
    if (!stack) return
    const face = faceOf(stack)
    if (!faces.some(known => known.toLowerCase() === face.toLowerCase())) faces.push(face)
  }
  addFace(compiled.theme.fontFamily)
  let lowest: number | undefined

  const first = rawSlides[0]
  const firstLayout = first && typeof first === 'object' && !Array.isArray(first) ? inferSlideLayout(first as Record<string, unknown>) : undefined
  if (compiled.frames.length > 0 && firstLayout !== 'title' && firstLayout !== 'section') {
    findings.push({
      rule: 'title-slide',
      slide: 1,
      slideId: slideIdOf(first, 0),
      message: 'The deck has no title slide: make slide 1 a "title" layout with the deck\'s title and a subtitle.',
    })
  }

  compiled.frames.forEach((frame, index) => {
    const n = index + 1
    const slideId = frame.id
    const texts = textsOf(frame)
    for (const text of texts) addFace(text.font)

    // One idea: one heading and a handful of points
    // A big bold figure ("24%", "$1M") is a stat, not a heading
    const headings = texts.filter(text => text.bold && text.fontSize >= HEADING_MIN_SIZE && /\p{L}{2}/u.test(text.text))
    const points = texts.reduce((sum, text) => sum + text.points, 0)
    if (headings.length > 1 || points > DECK_MAX_POINTS) {
      findings.push({
        rule: 'one-idea',
        slide: n,
        slideId,
        message: headings.length > 1
          ? `Slide ${n} has ${headings.length} headings: keep one idea per slide and split the rest onto slides of their own.`
          : `Slide ${n} has ${points} points (at most ${DECK_MAX_POINTS}): keep one idea per slide and split the rest onto slides of their own.`,
      })
    }

    // Body words: everything but the largest heading, the footer and the slide number (14 px and under)
    const title = headings.sort((a, b) => b.fontSize - a.fontSize)[0] ?? texts.filter(t => t.fontSize >= HEADING_MIN_SIZE).sort((a, b) => b.fontSize - a.fontSize)[0]
    const bodyWords = texts.filter(text => text !== title && text.fontSize > 14).reduce((sum, text) => sum + words(text.text), 0)
    if (bodyWords > DECK_MAX_BODY_WORDS) {
      findings.push({
        rule: 'words',
        slide: n,
        slideId,
        message: `Slide ${n} has ${bodyWords} words of body text (about ${DECK_MAX_BODY_WORDS} at most): say less on the slide and move the rest to its speaker notes.`,
      })
    }

    // Contrast of every text on what is behind it
    for (const text of texts) {
      const fg = parseColour(text.color)
      if (!fg) continue
      let ratio: number | undefined
      let worst = ''
      for (const ground of groundsBehind(frame, text.box, text.fill)) {
        const bg = parseColour(ground)
        if (!bg) continue
        const r = contrastRatio([fg[0], fg[1], fg[2], fg[3] * text.opacity], [bg[0], bg[1], bg[2], 1])
        if (ratio === undefined || r < ratio) {
          ratio = r
          worst = ground
        }
      }
      if (ratio === undefined) continue
      lowest = lowest === undefined ? ratio : Math.min(lowest, ratio)
      if (ratio < DECK_MIN_CONTRAST) {
        findings.push({
          rule: 'contrast',
          slide: n,
          slideId,
          message: `Slide ${n}: "${text.text.slice(0, 40)}" is ${text.color} on ${worst}, a contrast of ${Math.floor(ratio * 10) / 10}:1 (at least ${DECK_MIN_CONTRAST}:1).`,
        })
      }
    }

    if (frame.elements.length > DECK_MAX_ELEMENTS) {
      findings.push({
        rule: 'elements',
        slide: n,
        slideId,
        message: `Slide ${n} has ${frame.elements.length} elements; a slide holds at most ${DECK_MAX_ELEMENTS}. One idea a slide: split it, or draw a chart in place of many shapes.`,
      })
    }
    if ((frame.notes?.length ?? 0) > DECK_MAX_NOTES) {
      findings.push({
        rule: 'notes',
        slide: n,
        slideId,
        message: `Slide ${n}'s notes are ${frame.notes!.length} characters; a slide's notes are at most 4,000. Shorten them.`,
      })
    }

    // Content the layout does not draw: say so, or it is lost without a word
    const raw = rawSlides[index]
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const fields = raw as Record<string, unknown>
      const layout = inferSlideLayout(fields)
      if ((layout === 'title' || layout === 'closing') && fields.image !== undefined && !/^(split|full[-\s_]?bleed|full)$/i.test(String(fields.composition ?? fields.variant ?? '').trim())) {
        findings.push({
          rule: 'unused',
          slide: n,
          slideId,
          message: `Slide ${n}: a ${layout} slide draws its "image" only with "composition": "split" or "full-bleed"; set one, or drop the image.`,
        })
      }
      for (const [field, layouts] of Object.entries(CONTENT_FIELDS)) {
        if (fields[field] === undefined || layouts.includes(layout)) continue
        findings.push({
          rule: 'unused',
          slide: n,
          slideId,
          message: `Slide ${n}: the ${layout} layout does not draw "${field}", so it is not on the slide. Move it to a layout that draws it (${layouts.join(', ')}) or to the slide's notes.`,
        })
      }
    }

    // Safe area: no text box closer to an edge than the margin
    const margin = Math.round(Math.min(frame.width, frame.height) * DECK_SAFE_MARGIN_RATIO)
    for (const text of texts) {
      const { x, y, w, h } = text.box
      if (x < margin || y < margin || x + w > frame.width - margin || y + h > frame.height - margin) {
        findings.push({
          rule: 'safe-area',
          slide: n,
          slideId,
          message: `Slide ${n}: "${text.text.slice(0, 40)}" reaches outside the safe area: keep text ${margin} px from every edge of the ${frame.width}×${frame.height} slide.`,
        })
      }
    }
  })

  if (faces.length > DECK_MAX_FACES) {
    findings.unshift({
      rule: 'faces',
      message: `The deck uses ${faces.length} font faces (${faces.join(', ')}); use at most ${DECK_MAX_FACES}: one display face and one text face, as the design system sets them.`,
    })
  }

  return {
    slides: compiled.frames.length,
    faces,
    ...(lowest !== undefined && { lowestContrast: Math.floor(lowest * 10) / 10 }),
    findings,
  }
}

/**
 * What the agent is told with the version (reference `deckCheckText`). `pass` is which of the
 * turn's writes of the deck this is: the first is asked for one fixing update; the fix pass only
 * for its contrast findings (one more pass); a later write's findings only stay, so a deck no
 * longer reaches version 8 chasing its own check (the audit's board review).
 */
export function deckCheckText(version: number, check: DeckCheck, options: { pass?: ArtifactCheckPass } = {}): string {
  if (check.findings.length === 0) {
    return `Deck check of version ${version}: ${check.slides} slides, no findings (${check.faces.length} font faces${check.lowestContrast !== undefined ? `, lowest contrast ${check.lowestContrast}:1` : ''}). Do not check the deck further unless the person asks.`
  }
  const lines = check.findings.map(finding => `- [${finding.rule}${finding.slideId ? ` ${finding.slideId}` : ''}] ${finding.message}`)
  const count = `${check.findings.length} finding${check.findings.length === 1 ? '' : 's'}`
  const pass = options.pass ?? 'first'
  if (pass === 'first') return `Deck check of version ${version}: ${count}. The version is saved; fix these in one update:\n${lines.join('\n')}`
  const kinds = check.findings.map(finding => ({ kind: finding.rule }))
  const next = pass === 'fix' && kinds.some(finding => finding.kind === 'contrast')
    ? fixPassText(kinds)
    : 'These findings stay on this fix pass: tell the person about them in one line instead of another update, and never update the deck again only for them.'
  return `Deck check of version ${version}: ${count}. The version is saved.\n${lines.join('\n')}\n${next}`
}
