/**
 * A design artifact's content as the artifact tools see it (ART-42, #275): the format check
 * `create_artifact`/`update_artifact` run, and `update_artifact` edits that address one frame by
 * its id, so a version changes only the frames an edit names.
 *
 *   { "old": "frames.post-2.elements[name=headline].fontSize", "new": "96" }   set one value (JSON)
 *   { "old": "frames.post-2", "new": "{ \"name\": \"Story\", … }" }             replace the frame
 *   { "old": "frames.post-2", "new": "" }                                       remove it
 *   { "old": "frames.post-4", "new": "{ … }" }                                  add a frame (a new id)
 *
 * Pure and browser-safe. Model-facing messages, so English.
 */

import { applyDesignFrameEdits, designFrameId, type DesignEditResult, type DesignFrameEdit } from './edits.ts'

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** At most this many frames in one design. */
export const DESIGN_MAX_FRAMES = 50

const FRAME_PATH = /^\s*frames\.([A-Za-z0-9_-]{1,64})(?:\.(.+?))?\s*$/

/** Whether an `update_artifact` edit's `old` addresses a frame (`frames.post-2…`) rather than quoting text. */
export function isDesignFramePath(old: string): boolean {
  return FRAME_PATH.test(old)
}

/** Reads design content: JSON with a `frames` array of frame objects with unique ids, or one frame's `elements`. */
export function parseDesignContent(content: string): { ok: true; spec: Json } | { ok: false; error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch (error) {
    return { ok: false, error: `not JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!isObject(raw)) return { ok: false, error: 'the design is a JSON object with "frames"' }
  if (raw.frames === undefined) {
    if (Array.isArray(raw.elements)) return { ok: true, spec: raw }
    return { ok: false, error: 'the design has no "frames" array' }
  }
  if (!Array.isArray(raw.frames) || raw.frames.length === 0) return { ok: false, error: '"frames" is a non-empty array of frames' }
  if (raw.frames.length > DESIGN_MAX_FRAMES) return { ok: false, error: `at most ${DESIGN_MAX_FRAMES} frames in one design` }
  const seen = new Set<string>()
  for (let i = 0; i < raw.frames.length; i++) {
    const frame = raw.frames[i]
    if (!isObject(frame)) return { ok: false, error: `frames[${i}] is not an object` }
    if (frame.id !== undefined && (typeof frame.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(frame.id))) {
      return { ok: false, error: `frames[${i}].id is letters, digits, - and _ (at most 64)` }
    }
    if (frame.elements !== undefined && !Array.isArray(frame.elements)) return { ok: false, error: `frames[${i}].elements is not an array` }
    const id = designFrameId(frame, i)
    if (seen.has(id)) return { ok: false, error: `two frames have the id "${id}"` }
    seen.add(id)
  }
  return { ok: true, spec: raw }
}

/** A value from an edit's `new`: JSON when it reads as JSON, else the text itself. */
function valueOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * The agent's `update_artifact` edits on a design, addressed by frame. Null when no edit addresses a
 * frame (they are text edits of the JSON); an error when only some do or one does not apply.
 */
export function applyDesignToolEdits(spec: Json, edits: readonly { old: string; new: string }[]): DesignEditResult | null {
  const frameEdits = edits.filter((e) => isDesignFramePath(e.old))
  if (frameEdits.length === 0) return null
  if (frameEdits.length !== edits.length) {
    return { ok: false, error: 'mix of frame edits (old "frames.<id>…") and text edits; on a design, give every edit by frame' }
  }
  const frames = Array.isArray(spec.frames) ? (spec.frames as unknown[]) : []
  const ids = new Set(frames.map(designFrameId))
  const resolved: DesignFrameEdit[] = []
  for (const edit of edits) {
    const match = FRAME_PATH.exec(edit.old)!
    const id = match[1]!
    const path = match[2]
    if (path !== undefined) {
      resolved.push({ frame: id, set: { [path]: valueOf(edit.new) } })
      continue
    }
    if (edit.new.trim() === '') {
      resolved.push({ frame: id, remove: true })
      ids.delete(id)
      continue
    }
    const frame = valueOf(edit.new)
    if (!isObject(frame)) return { ok: false, error: `${edit.old}: new is a frame object in JSON, or "" to remove the frame` }
    if (ids.has(id)) resolved.push({ frame: id, replace: frame })
    else {
      resolved.push({ add: { ...frame, id } })
      ids.add(id)
    }
  }
  return applyDesignFrameEdits(spec, resolved)
}
