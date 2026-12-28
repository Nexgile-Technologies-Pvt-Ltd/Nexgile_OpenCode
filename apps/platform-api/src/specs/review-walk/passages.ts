/** RVW-5: where the findings of a walk stand in the text now. */
import type { SpecAnchor } from '@nexgile/spec-editor'
import { changeOf } from '../comment-kinds.ts'
import type { readLiveDocument } from '../collab/index.ts'
import type { StoredQuestion, WalkedThread } from './store.ts'

type ReadLive = typeof readLiveDocument
type Finding = Pick<WalkedThread, 'id' | 'documentId' | 'anchor' | 'offer' | 'other'>

const rangeOf = (thread: Pick<Finding, 'anchor'>): SpecAnchor | null => (thread.anchor.type === 'range' ? (thread.anchor as unknown as SpecAnchor) : null)

/** The other place of a finding when it is words of a document, which can be changed instead. */
export function otherOf(thread: Finding): { documentId: string; anchor: SpecAnchor } | null {
  const { other } = thread
  if (other?.type !== 'document' || !other.range || other.quote === null) return null
  // the words as they were quoted, as an offer for that place has them
  return changeOf({ ...thread, other: { ...other, offer: { change: 'delete', text: '', label: '-' } } }, 'there')
}

/** The place of each finding in the text, for their order. */
export async function positionsOf(read: ReadLive, orgId: string, documentId: string, threads: readonly Finding[]): Promise<Map<string, number>> {
  const ranges = threads.flatMap((t) => { const anchor = rangeOf(t); return anchor ? [{ id: t.id, anchor }] : [] })
  if (ranges.length === 0) return new Map()
  const found = await read(orgId, documentId, ({ doc, adapter, kind }) => adapter.resolveAnchors(doc, kind, ranges.map((r) => r.anchor)))
  return new Map(ranges.flatMap(({ id }, i) => { const at = found?.[i]; return at ? [[id, at.from] as const] : [] }))
}

/**
 * Each passage as it stands now: the same one while its words are unchanged, else the words that are there today. Null: they are gone, or
 * grew longer than a passage may be.
 */
export async function passagesNow(read: ReadLive, orgId: string, documentId: string, anchors: readonly SpecAnchor[]): Promise<(SpecAnchor | null)[]> {
  if (anchors.length === 0) return []
  const now = await read(orgId, documentId, ({ doc, adapter, kind }) => {
    const same = adapter.unchangedPassages(doc, kind, anchors)
    const places = adapter.passagesNow(doc, kind, anchors)
    return anchors.map((anchor, i) => {
      if (same[i]) return anchor
      const at = places[i]
      if (!at) return null
      try {
        return adapter.anchorAt(doc, kind, at.from, at.to)
      } catch (err) {
        if (err instanceof RangeError) return null
        throw err
      }
    })
  })
  return now ?? anchors.map(() => null)
}

/** The questions whose passage says something else by now, so that their answers fit no more. */
export async function oldQuestions(read: ReadLive, orgId: string, documentId: string, questions: readonly StoredQuestion[]): Promise<Set<string>> {
  const placed = questions.flatMap((q) => (q.anchor ? [{ id: q.threadId, anchor: q.anchor }] : []))
  if (placed.length === 0) return new Set()
  const same = await read(orgId, documentId, ({ doc, adapter, kind }) => adapter.unchangedPassages(doc, kind, placed.map((q) => q.anchor)))
  return new Set(placed.filter((_, i) => !same?.[i]).map((q) => q.id))
}
