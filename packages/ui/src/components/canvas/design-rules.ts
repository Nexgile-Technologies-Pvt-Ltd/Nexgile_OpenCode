/**
 * The Design type's measurable rules (ART-42, #275), ported from the Coding Agent's
 * `designRules.ts` (AR-11.4) and adapted from HTML artboards to the canvas engine's frames:
 *
 *  - `safe-area`: text that runs into the frame's outer margin (5% of its short side), where
 *    platforms crop and covers sit.
 *  - `text-size`: text under the smallest size the frame's size reads at (a 1080×1080 post is
 *    seen on a phone at a third of its size, so its text is at least 20 px).
 *  - `text-fit`: a text box too short for its words, so whole lines are cut off (the box hides
 *    what does not fit). The lines are estimated from the box's width and a narrow average
 *    glyph, and a line counts as shown when three quarters of it is, so a finding means a line is surely hidden.
 *  - `contrast`: text on its ground under WCAG AA (4.5:1, 3:1 for large text).
 *  - `fonts`: more than three font faces in the design.
 *  - `alt`: an image with no alt text.
 *
 * Like the reference, the measure reads the design as written (the compiled frames) and draws
 * nothing; the agent's tool result ends with `designCheckText`, the version is saved either way,
 * and the agent gets one fix pass. Pure and browser-safe.
 */

import type { CanvasElement, CanvasFrame, CompiledCanvas, ShapeElement, TextElement } from './canvas-spec'
import { primaryFontName } from './canvas-spec'
import { fixPassText, type ArtifactCheckPass } from '@nexgile/shared/artifacts/fix-passes'

export type DesignRuleKind = 'safe-area' | 'text-size' | 'text-fit' | 'contrast' | 'fonts' | 'alt'

export interface DesignRuleFinding {
  kind: DesignRuleKind
  /** The frame's id, when the finding is about one frame */
  frameId?: string
  /** The element's name or id, when it is about one element */
  element?: string
  /** One line for the model and the viewer: the rule, what breaks it, and where. */
  text: string
}

/** The lowest contrast of text on its ground (WCAG AA) and of large text. */
export const DESIGN_MIN_CONTRAST = 4.5
export const DESIGN_MIN_CONTRAST_LARGE = 3
/** At most this many font faces in one design. */
export const DESIGN_MAX_FONT_FACES = 3
/** The safe area's margin, as a share of the frame's short side. */
export const DESIGN_SAFE_MARGIN = 0.05

/**
 * The smallest text a frame reads at, by its short side: social posts and stories (≥ 1000)
 * 20 px, pages, slides and A4 (≥ 600) 14 px, phones and small banners 12 px.
 */
export function minTextSize(frame: Pick<CanvasFrame, 'width' | 'height'>): number {
  const short = Math.min(frame.width, frame.height)
  if (short >= 1000) return 20
  if (short >= 600) return 14
  return 12
}

export function safeMargin(frame: Pick<CanvasFrame, 'width' | 'height'>): number {
  return Math.round(Math.min(frame.width, frame.height) * DESIGN_SAFE_MARGIN)
}

// ── Colour ───────────────────────────────────────────────────────────────────

function rgba(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '')
  const r = Number.parseInt(h.slice(0, 2), 16)
  const g = Number.parseInt(h.slice(2, 4), 16)
  const b = Number.parseInt(h.slice(4, 6), 16)
  const a = h.length >= 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1
  return [r, g, b, a]
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** `top` drawn with its alpha over the opaque `bottom`. */
function over(top: string, bottom: string): string {
  const [r, g, b, a] = rgba(top)
  const [r2, g2, b2] = rgba(bottom)
  const mix = (x: number, y: number) => Math.round(x * a + y * (1 - a)).toString(16).padStart(2, '0')
  return `#${mix(r, r2)}${mix(g, g2)}${mix(b, b2)}`.toUpperCase()
}

/** WCAG contrast ratio of two hex colours (alpha drawn over white for the ground). */
export function contrastRatio(foreground: string, background: string): number {
  const bg = over(background, '#FFFFFF')
  const fg = over(foreground, bg)
  const l1 = luminance(rgba(fg))
  const l2 = luminance(rgba(bg))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

// ── Measure ──────────────────────────────────────────────────────────────────

const NAMED = 3

function examples(items: readonly string[]): string {
  const unique = [...new Set(items)]
  const named = unique.slice(0, NAMED).join('; ')
  return unique.length > NAMED ? `${named}; and ${unique.length - NAMED} more` : named
}

function label(el: CanvasElement): string {
  if (el.name) return `"${el.name}"`
  if (el.type === 'text') {
    const words = el.paragraphs.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim()
    return words ? `"${words.length > 40 ? `${words.slice(0, 39)}…` : words}"` : el.id
  }
  if (el.type === 'shape' && el.text) return `"${el.text.slice(0, 40)}"`
  return el.id
}

interface TextBox {
  el: TextElement | ShapeElement
  index: number
  fontSize: number
  color: string
  bold: boolean
  ownFill?: string
}

function textBoxes(frame: CanvasFrame): TextBox[] {
  const out: TextBox[] = []
  frame.elements.forEach((el, index) => {
    if (el.type === 'text' && el.paragraphs.some((p) => p.text.trim() !== '')) {
      out.push({ el, index, fontSize: el.fontSize, color: el.color, bold: el.bold, ownFill: el.fill })
    } else if (el.type === 'shape' && el.text?.trim()) {
      out.push({ el, index, fontSize: el.fontSize, color: el.textColor, bold: el.bold, ownFill: el.fill })
    }
  })
  return out
}

/** What a text sits on: its own fill, else the topmost filled shape or text box under its centre, else the frame. */
function groundOf(frame: CanvasFrame, box: TextBox): { color: string; overImage: boolean } {
  if (box.ownFill && !box.ownFill.endsWith('00')) return { color: over(box.ownFill, frame.background), overImage: false }
  const cx = box.el.x + box.el.w / 2
  const cy = box.el.y + box.el.h / 2
  for (let i = box.index - 1; i >= 0; i--) {
    const under = frame.elements[i]!
    const inside = cx >= under.x && cx <= under.x + under.w && cy >= under.y && cy <= under.y + under.h
    if (!inside) continue
    if (under.type === 'image') return { color: frame.background, overImage: true }
    const fill = under.type === 'shape' && under.shape !== 'line' && under.shape !== 'arrow' ? under.fill : under.type === 'text' ? under.fill : undefined
    if (fill && !fill.endsWith('00')) return { color: over(fill, frame.background), overImage: false }
  }
  return { color: frame.background, overImage: false }
}

/**
 * The narrowest average glyph advance, in em, the estimate allows: lower-case text in a sans face
 * runs about 0.5 em a character, so 0.46 counts fewer lines than are drawn, never more.
 */
const NARROW_GLYPH = 0.46

/**
 * How many lines a text box's words take and how many its height holds. Words wrap greedily at
 * the box's inner width; a word longer than a line breaks (`overflow-wrap: break-word`).
 */
export function textFit(el: TextElement): { lines: number; room: number } {
  const glyph = el.fontSize * ((el.caps ? 0.6 : (el.weight ?? (el.bold ? 700 : 400)) >= 600 ? 0.5 : NARROW_GLYPH) + (el.tracking ?? 0))
  const width = Math.max(1, el.w - 2 * el.padding - (el.bullets ? el.fontSize * 1.2 : 0))
  const perLine = Math.max(1, Math.floor(width / glyph))
  let lines = 0
  for (const paragraph of el.paragraphs) {
    for (const part of paragraph.text.split('\n')) {
      let used = 0
      let count = 1
      for (const word of part.split(/\s+/).filter(Boolean)) {
        if (word.length > perLine) {
          count += used > 0 ? 1 : 0
          count += Math.ceil(word.length / perLine) - 1
          used = word.length % perLine || perLine
          continue
        }
        const next = used === 0 ? word.length : used + 1 + word.length
        if (next > perLine) {
          count++
          used = word.length
        } else used = next
      }
      lines += count
    }
  }
  const room = Math.floor((el.h - 2 * el.padding) / (el.fontSize * el.lineHeight) + 0.25)
  return { lines, room: Math.max(room, 0) }
}

/** `canvas`, a design as compiled from the agent's JSON, measured against the Design type's rules. */
export function measureDesignCanvas(canvas: CompiledCanvas): DesignRuleFinding[] {
  const findings: DesignRuleFinding[] = []
  const fonts = new Set<string>([primaryFontName(canvas.theme.fontFamily)])

  for (const frame of canvas.frames) {
    const where = `"${frame.name}" (${frame.width}×${frame.height})`
    const margin = safeMargin(frame)
    const minSize = minTextSize(frame)
    const outside: string[] = []
    const small: string[] = []
    const low: string[] = []
    const cut: string[] = []

    for (const box of textBoxes(frame)) {
      const el = box.el
      if (el.fontFamily) fonts.add(primaryFontName(el.fontFamily))
      if (el.type === 'text') {
        const fit = textFit(el)
        if (fit.lines > fit.room) cut.push(`${label(el)} needs about ${fit.lines} lines, its ${Math.round(el.h)} px box holds ${fit.room}`)
      }
      if (el.x < margin || el.y < margin || el.x + el.w > frame.width - margin || el.y + el.h > frame.height - margin) {
        outside.push(label(el))
      }
      if (box.fontSize < minSize) small.push(`${label(el)} at ${Math.round(box.fontSize * 10) / 10} px`)
      const ground = groundOf(frame, box)
      if (!ground.overImage) {
        const ratio = contrastRatio(box.color, ground.color)
        const large = box.fontSize >= 24 || (box.bold && box.fontSize >= 18.66)
        const needed = large ? DESIGN_MIN_CONTRAST_LARGE : DESIGN_MIN_CONTRAST
        if (ratio < needed) low.push(`${label(el)} ${box.color} on ${ground.color} is ${Math.round(ratio * 100) / 100}:1, needs ${needed}:1`)
      }
    }

    if (outside.length > 0) {
      findings.push({
        kind: 'safe-area',
        frameId: frame.id,
        text: `Safe area: text outside the ${margin} px margin on ${where}: ${examples(outside)}. Keep text at least ${margin} px from every edge, where platforms crop and overlays sit.`,
      })
    }
    if (small.length > 0) {
      findings.push({
        kind: 'text-size',
        frameId: frame.id,
        text: `Text size: under ${minSize} px on ${where}: ${examples(small)}. A frame this size is read smaller than it is drawn; set every text at least ${minSize} px.`,
      })
    }
    if (cut.length > 0) {
      findings.push({
        kind: 'text-fit',
        frameId: frame.id,
        text: `Text fit: lines cut off on ${where}: ${examples(cut)}. Make the box taller (and move what sits under it), shorten the text, or set it smaller.`,
      })
    }
    if (low.length > 0) {
      findings.push({
        kind: 'contrast',
        frameId: frame.id,
        text: `Contrast: under WCAG AA on ${where}: ${examples(low)}. Darken or lighten the text or its ground.`,
      })
    }

    const noAlt = frame.elements.filter((el) => el.type === 'image' && !el.alt?.trim()).map(label)
    if (noAlt.length > 0) {
      findings.push({
        kind: 'alt',
        frameId: frame.id,
        text: `Images: no alt text on ${where}: ${examples(noAlt)}. Give every image "alt": what it shows, in a few words.`,
      })
    }
  }

  if (fonts.size > DESIGN_MAX_FONT_FACES) {
    findings.push({
      kind: 'fonts',
      text: `Fonts: ${fonts.size} font faces (${[...fonts].join(', ')}). Use at most ${DESIGN_MAX_FONT_FACES}: one for headlines, one for text, and one more only for accents.`,
    })
  }
  return findings
}

/** How every design check in a tool's result begins. */
export function designCheckHeader(version: number): string {
  return `Design check of version ${version}:`
}

/**
 * The words the artifact tool adds to its result for version `version` of a design: the
 * frames it measured, or what breaks the rules and the one fix pass to make. The version is
 * saved either way. On the fix pass's own version (`pass` "fix") only contrast and cut-off text
 * (`text-fit`) get one more pass; on a later one (or `fixPass`) the findings only stay.
 */
export function designCheckText(
  version: number,
  canvas: CompiledCanvas,
  findings: readonly DesignRuleFinding[],
  options: { fixPass?: boolean; pass?: ArtifactCheckPass } = {},
): string {
  const pass = options.pass ?? (options.fixPass ? 'last' : 'first')
  const frames = `${canvas.frames.length} frame${canvas.frames.length === 1 ? '' : 's'}`
  if (findings.length === 0) {
    const sizes = [...new Set(canvas.frames.map((f) => `${f.width}×${f.height}`))].join(', ')
    return `${designCheckHeader(version)} ${frames} (${sizes}), no findings. Do not check the design further unless the person asks.`
  }
  return [
    `${designCheckHeader(version)} ${frames}, ${findings.length} finding${findings.length === 1 ? '' : 's'}. Version ${version} is saved as it is; nothing was blocked.`,
    ...findings.map((f) => `- ${f.text}`),
    pass === 'first'
      ? "Fix them in your next update of this design, in one pass, editing only the frames they name (by id), and keep what the person asked for in so many words."
      : pass === 'fix' && findings.some((f) => f.kind === 'contrast' || f.kind === 'text-fit')
        ? fixPassText(findings)
        : "These findings stay on this fix pass: tell the person about them in one line instead of another update. Contrast or cut-off text left here is shown on the design's card.",
  ].join('\n')
}
