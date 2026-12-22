/**
 * What an import does with one file (SPC-13 step 4.3), pure. `theirs` is the repository's text, `mine` the document's
 * Markdown here and `base` the text both held at the last sync (`spec_sync_states.base_markdown`), or null when the
 * document was never synced with this repository:
 *
 * - `theirs` equals `mine`, or only `mine` changed since `base`: `unchanged` (nothing to apply);
 * - `tasks.md` whose repository side changed only check marks (and `_Branch:_` lines) since `base`, or, without a base,
 *   differs from `mine` only so: `tasks_status_only`, the repository's state of each changed task written over the
 *   text here (`specTaskStatusEdits`, parents recomputed), so an edit made here meanwhile stays; when both sides
 *   changed the same task's mark differently the file goes to the three-way merge instead. This comes before
 *   `fast_forward`, so a tick reads as task states only whether or not `tasks.md` changed here;
 * - only `theirs` changed since `base`: `fast_forward` (the repository's text);
 * - both changed: `merge3Chunks(base, mine, theirs)`, `merged` when no region conflicts, else `conflict` with the
 *   chunks; without a base the whole file is one conflicting region.
 *
 * An API contract (DSI-1) is planned by these rules as text: what the merged text says is checked by the spec's Checks.
 *
 * A `conflict` is resolved per file: one side for every region (`take`), a side per region in order (`regions`), or
 * the whole text (`text`, which must hold no conflict markers).
 */
import { SPEC_DOCUMENT_MAX_BYTES, type SpecImportChunk, type SpecImportResolution } from '@nexgile/platform-client'
import { hasConflictMarkers, merge3Chunks } from '@nexgile/shared/artifacts/merge3'
import { applySpecTextEdits, parseTasks, specTaskMeta, specTaskStatusEdits, specTaskTextWithoutStatus, type SpecTask, type SpecTaskStatusUpdate } from '@nexgile/spec-model/grammar'
import { ApiError } from '../../http/errors.ts'

export type FilePlan =
  | { status: 'unchanged' }
  | { status: 'fast_forward' | 'tasks_status_only' | 'merged'; text: string }
  | { status: 'conflict'; chunks: SpecImportChunk[] }

export interface PlanInput {
  base: string | null
  mine: string
  theirs: string
  /** The document kind (`tasks` gets the check mark rule). */
  kind: string
}

export function planFile({ base, mine, theirs, kind }: PlanInput): FilePlan {
  if (theirs === mine) return { status: 'unchanged' }
  if (base !== null && theirs === base) return { status: 'unchanged' }
  // before fast_forward: a tick in the repository reads as task states only, also when nothing changed here
  if (kind === 'tasks') {
    const merged = tasksStatusMerge(base, mine, theirs)
    if (merged !== null) return merged === mine ? { status: 'unchanged' } : { status: 'tasks_status_only', text: merged }
  }
  if (base !== null && mine === base) return { status: 'fast_forward', text: theirs }
  if (base === null) return { status: 'conflict', chunks: [{ kind: 'conflict', mine, theirs, base: null }] }
  const chunks = merge3Chunks(base, mine, theirs)
  if (!chunks.some((c) => c.kind === 'conflict')) return { status: 'merged', text: chunks.map((c) => (c.kind === 'merged' ? c.text : '')).join('') }
  return { status: 'conflict', chunks: chunks.map((c) => (c.kind === 'merged' ? c : { kind: 'conflict', mine: c.mine, theirs: c.theirs, base: c.base })) }
}

const branchOf = (t: SpecTask) => specTaskMeta(t, 'branch')[0]?.trim() || undefined

/**
 * `mine` with the repository's check marks of the tasks it changed (see the file comment), or null when the repository
 * changed more than marks, or both sides changed one task's mark differently.
 */
export function tasksStatusMerge(base: string | null, mine: string, theirs: string): string | null {
  const ref = base ?? mine
  if (specTaskTextWithoutStatus(theirs) !== specTaskTextWithoutStatus(ref)) return null
  const refTasks = new Map(parseTasks(ref).tasks.map((t) => [t.id, t]))
  const mineTasks = base === null ? refTasks : new Map(parseTasks(mine).tasks.map((t) => [t.id, t]))
  const updates: SpecTaskStatusUpdate[] = []
  for (const t of parseTasks(theirs).tasks) {
    if (!t.leaf) continue
    const r = refTasks.get(t.id)
    if (!r || (r.state === t.state && branchOf(r) === branchOf(t))) continue
    const m = mineTasks.get(t.id)
    if (base !== null && m && m.state !== r.state && m.state !== t.state) return null
    const branch = branchOf(t)
    updates.push({ id: t.id, state: t.state, ...(branch ? { branch } : {}) })
  }
  if (updates.length === 0) return mine
  // a task removed here stays removed (`missing`)
  return applySpecTextEdits(mine, specTaskStatusEdits(mine, updates).edits)
}

/** The number of conflicting regions of a plan's chunks. */
export const conflictCount = (chunks: readonly SpecImportChunk[]) => chunks.filter((c) => c.kind === 'conflict').length

/** The text of a resolved `conflict` (see the file comment); 422 `unresolved_conflicts` naming `path` when it does not resolve. */
export function resolveConflict(path: string, chunks: readonly SpecImportChunk[], resolution: SpecImportResolution, maxBytes: number = SPEC_DOCUMENT_MAX_BYTES): string {
  if ('text' in resolution) {
    if (hasConflictMarkers(resolution.text)) throw unresolved([path], 'The resolved text still holds conflict markers.', 'markers')
    if (Buffer.byteLength(resolution.text, 'utf8') > maxBytes) throw unresolved([path], 'The resolved text is larger than a document can be.', 'too_large')
    return resolution.text
  }
  const sides = 'take' in resolution ? null : resolution.regions
  const regions = conflictCount(chunks)
  if (sides && sides.length !== regions) throw unresolved([path], `The file has ${regions} conflicting regions; a side was given for ${sides.length}.`, 'regions')
  let i = 0
  return chunks
    .map((c) => {
      if (c.kind === 'merged') return c.text
      const side = sides ? sides[i++]! : (resolution as { take: 'mine' | 'theirs' }).take
      return c[side]
    })
    .join('')
}

/** 422 `unresolved_conflicts`: the paths whose conflicts have no (usable) resolution. */
export function unresolved(paths: readonly string[], message = 'Resolve every conflict before applying the import.', reason = 'missing'): ApiError {
  return new ApiError('unresolved_conflicts', message, { details: { paths: paths.slice(0, 100), reason } })
}
