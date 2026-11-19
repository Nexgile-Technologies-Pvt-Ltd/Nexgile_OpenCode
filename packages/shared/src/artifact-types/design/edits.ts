/**
 * Frame-targeted edits of a design artifact (ART-42, #275): the agent changes one frame by its
 * id, never rewrites the whole design, so a version changes only the frames the edit names.
 *
 *   { "frame": "post-2", "set": { "elements[name=headline].fontSize": 96 } }
 *   { "frame": "frame-3", "replace": { "name": "Story", "width": 1080, … } }
 *   { "add": { "id": "post-4", … }, "after": "post-3" }
 *   { "frame": "post-1", "remove": true }
 *
 * A frame's id is its `"id"` in the spec, else `frame-N` by its place (as the compiler names it).
 * Paths in `set` are dot segments with `[n]` (an index) or `[name=x]` (the element named x);
 * a value of `null` deletes the key. Pure and browser-safe.
 */

type Json = Record<string, unknown>

export type DesignFrameEdit =
  | { frame: string; set: Record<string, unknown> }
  | { frame: string; replace: Json }
  | { frame: string; remove: true }
  | { add: Json; after?: string }

export type DesignEditResult = { ok: true; spec: Json; changedFrames: string[] } | { ok: false; error: string }

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The id the compiler gives the frame at `index`. */
export function designFrameId(frame: unknown, index: number): string {
  const id = isObject(frame) ? frame.id : undefined
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : `frame-${index + 1}`
}

/** The spec's frames as an array (a single-frame spec with top-level elements becomes one frame). */
function framesOf(spec: Json): Json[] | undefined {
  return Array.isArray(spec.frames) ? (spec.frames as Json[]) : undefined
}

type Segment = { key: string } | { index: number } | { name: string }

function parsePath(path: string): Segment[] | undefined {
  const out: Segment[] = []
  const re = /([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]|\[name=([A-Za-z0-9_-]+)\]|(\.)/gy
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(path))) {
    if (m.index !== last) return undefined
    last = re.lastIndex
    if (m[1]) out.push({ key: m[1] })
    else if (m[2]) out.push({ index: Number(m[2]) })
    else if (m[3]) out.push({ name: m[3] })
  }
  return last === path.length && out.length > 0 ? out : undefined
}

/** A deep copy of `target` with `path` set to `value` (deleted for null); undefined when the path does not resolve. */
function setPath(target: Json, path: Segment[], value: unknown): Json | undefined {
  const clone = structuredClone(target)
  let node: unknown = clone
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]!
    const lastSeg = i === path.length - 1
    if ('key' in seg) {
      if (!isObject(node)) return undefined
      if (lastSeg) {
        if (value === null) delete node[seg.key]
        else node[seg.key] = value
        return clone
      }
      if (node[seg.key] === undefined) node[seg.key] = 'index' in path[i + 1]! || 'name' in path[i + 1]! ? [] : {}
      node = node[seg.key]
    } else {
      if (!Array.isArray(node)) return undefined
      const index = 'index' in seg ? seg.index : node.findIndex((item) => isObject(item) && item.name === seg.name)
      if (index < 0 || index > node.length) return undefined
      if (lastSeg) {
        if (value === null) node.splice(index, 1)
        else node[index] = value
        return clone
      }
      if (node[index] === undefined) return undefined
      node = node[index]
    }
  }
  return undefined
}

/** Applies edits in order; any edit that does not resolve refuses the whole set. */
export function applyDesignFrameEdits(spec: Json, edits: readonly DesignFrameEdit[]): DesignEditResult {
  const frames = framesOf(spec)
  if (!frames) return { ok: false, error: 'the design has no "frames" array; write it with "frames" to edit frames by id' }
  let next = frames.slice()
  const changed = new Set<string>()
  const indexOf = (id: string) => next.findIndex((f, i) => designFrameId(f, i) === id)

  for (const edit of edits) {
    if ('add' in edit) {
      if (!isObject(edit.add)) return { ok: false, error: '"add" is a frame object' }
      const at = edit.after === undefined ? next.length : indexOf(edit.after) + 1
      if (edit.after !== undefined && at === 0) return { ok: false, error: `no frame with id "${edit.after}"` }
      // A frame added before others would renumber their default ids: give it, and them, ids.
      const added = edit.add
      next.splice(at, 0, added)
      changed.add(designFrameId(added, at))
      continue
    }
    const index = indexOf(edit.frame)
    if (index < 0) return { ok: false, error: `no frame with id "${edit.frame}" (frames: ${next.map(designFrameId).join(', ')})` }
    if ('remove' in edit) {
      next.splice(index, 1)
      changed.add(edit.frame)
      continue
    }
    if ('replace' in edit) {
      if (!isObject(edit.replace)) return { ok: false, error: '"replace" is a frame object' }
      const id = (next[index] as Json).id
      next[index] = id !== undefined && edit.replace.id === undefined ? { ...edit.replace, id } : edit.replace
      changed.add(edit.frame)
      continue
    }
    let frame = next[index] as Json
    for (const [rawPath, value] of Object.entries(edit.set)) {
      const path = parsePath(rawPath)
      if (!path) return { ok: false, error: `"${rawPath}" is not a path like elements[name=headline].fontSize` }
      if ('key' in path[0]! && path[0].key === 'id') return { ok: false, error: 'a frame keeps its id' }
      const updated = setPath(frame, path, value)
      if (!updated) return { ok: false, error: `"${rawPath}" does not exist in frame "${edit.frame}"` }
      frame = updated
    }
    next[index] = frame
    changed.add(edit.frame)
  }

  // Frames whose default id would shift (one added or removed before them) keep the id they had.
  const before = frames.map(designFrameId)
  next = next.map((frame, i) => {
    const original = frames.indexOf(frame)
    if (original >= 0 && designFrameId(frame, i) !== before[original]) return { ...frame, id: before[original] }
    return frame
  })
  return { ok: true, spec: { ...spec, frames: next }, changedFrames: [...changed] }
}

/** The ids of frames whose JSON differs between two versions (for the version note and tests). */
export function changedDesignFrames(a: Json, b: Json): string[] {
  const fa = framesOf(a) ?? []
  const fb = framesOf(b) ?? []
  const byId = new Map(fa.map((f, i) => [designFrameId(f, i), JSON.stringify(f)]))
  const out: string[] = []
  fb.forEach((f, i) => {
    const id = designFrameId(f, i)
    if (byId.get(id) !== JSON.stringify(f)) out.push(id)
    byId.delete(id)
  })
  return [...out, ...byId.keys()]
}
