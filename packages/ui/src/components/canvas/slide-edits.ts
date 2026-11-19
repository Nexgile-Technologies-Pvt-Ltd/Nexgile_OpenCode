/**
 * Edits to a deck's canvas JSON (ART-33, #266): `update_artifact`'s `edits` (`{ old, new }`, as
 * ART-13 takes them) may name one slide by its id, and then match only inside that slide's object.
 * "Change slide 2's title" is `{ slide: "slide-2", old: "Roadmap", new: "Q1 roadmap" }`, which
 * cannot touch the same words on another slide.
 *
 * Every edit's `old` must occur exactly once where it is looked for, and the slide must still be a
 * JSON object afterwards; a failed edit leaves the content as it was (all or none).
 *
 * Pure and browser-safe.
 */

import { slideIdOf } from './canvas-spec'

export interface CanvasEdit {
  /** The text to replace; must occur once in the slide (with `slide`) or in the whole content. */
  old: string
  new: string
  /** A slide's id (`"id"` in the spec, else `slide-<n>`): the edit matches only inside that slide's object. */
  slide?: string
}

export type CanvasEditErrorCode = 'invalid_json' | 'no_slides' | 'unknown_slide' | 'not_found' | 'ambiguous' | 'breaks_slide'

export class CanvasEditError extends Error {
  constructor(readonly code: CanvasEditErrorCode, message: string, readonly edit?: number) {
    super(message)
    this.name = 'CanvasEditError'
  }
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The ids of a deck's slides, in order (what `update_artifact` edits and deck findings name). */
export function deckSlideIds(spec: unknown): string[] {
  const slides = Array.isArray(spec) ? spec : isObject(spec) && Array.isArray(spec.slides) ? spec.slides : []
  return slides.map((slide, index) => slideIdOf(slide, index))
}

function occurrences(text: string, part: string): number {
  if (!part) return 0
  let count = 0
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) count++
  return count
}

/** Replaces the one occurrence of `old`; refuses none or several. */
function replaceOnce(text: string, edit: CanvasEdit, index: number, where: string): string {
  const found = occurrences(text, edit.old)
  if (found === 0) throw new CanvasEditError('not_found', `Edit ${index + 1}: "${edit.old.slice(0, 80)}" is not in ${where}.`, index)
  if (found > 1) throw new CanvasEditError('ambiguous', `Edit ${index + 1}: "${edit.old.slice(0, 80)}" occurs ${found} times in ${where}; include more of the text around it.`, index)
  return text.replace(edit.old, () => edit.new)
}

/**
 * Applies `edits` to a deck's content (its JSON text) in order. An edit with `slide` is matched in
 * that slide's object as JSON (`JSON.stringify(slide, null, 2)`, and, for a plain value such as a
 * title, its words alone), so the agent can quote either. Returns the new content, pretty-printed
 * when any slide was edited.
 */
export function applyCanvasEdits(content: string, edits: readonly CanvasEdit[]): string {
  let text = content
  edits.forEach((edit, index) => {
    if (!edit.slide) {
      text = replaceOnce(text, edit, index, 'the deck')
      return
    }
    let spec: unknown
    try {
      spec = JSON.parse(text)
    } catch (error) {
      throw new CanvasEditError('invalid_json', `The deck is not valid JSON (${error instanceof Error ? error.message : 'parse error'}).`, index)
    }
    const slides = Array.isArray(spec) ? spec : isObject(spec) && Array.isArray(spec.slides) ? spec.slides : undefined
    if (!slides) throw new CanvasEditError('no_slides', 'The deck has no "slides" array to edit.', index)
    const ids = slides.map((slide, at) => slideIdOf(slide, at))
    const at = ids.indexOf(edit.slide)
    if (at === -1) {
      throw new CanvasEditError('unknown_slide', `Edit ${index + 1}: no slide has the id "${edit.slide}" (the deck's slides are ${ids.join(', ')}).`, index)
    }
    const where = `slide "${edit.slide}"`
    const before = JSON.stringify(slides[at], null, 2)
    // The slide as JSON; when the words are not there as written (quotes, escapes), as a JSON string's contents.
    const quoted = (value: string) => JSON.stringify(value).slice(1, -1)
    let after: string
    if (occurrences(before, edit.old) > 0) {
      after = replaceOnce(before, edit, index, where)
    } else {
      after = replaceOnce(before, { ...edit, old: quoted(edit.old), new: quoted(edit.new) }, index, where)
    }
    let slide: unknown
    try {
      slide = JSON.parse(after)
    } catch {
      throw new CanvasEditError('breaks_slide', `Edit ${index + 1} leaves ${where} not valid JSON; quote whole values.`, index)
    }
    if (!isObject(slide)) throw new CanvasEditError('breaks_slide', `Edit ${index + 1} leaves ${where} not a JSON object.`, index)
    slides[at] = slide
    text = JSON.stringify(spec, null, 2)
  })
  return text
}
