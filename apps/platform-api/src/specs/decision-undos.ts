/**
 * LIV-5: what it takes to undo a decision on suggestions (`spec_decision_undos`, docs/specs/suggestions.md#undo-a-decision).
 *
 * `decideSuggestion` and `decideSuggestions` keep, in the transaction of the decision, the places of the document that it changed, with
 * the marks that stood there (`reopenPlaces`), and the sources that waited with the suggestions. `undoDecisions` (suggestions.ts) puts
 * both back: the suggestions wait again as they did. A decision is kept for a day, and only the person who made it can undo it.
 */
import type { OrgTx } from '@nexgile/db'
import { findUndo, storedUndo, type CollabDocAdapter, type ReopenPlace, type SpecAnchor, type SpecDocumentKind, type StoredUndoPlace } from '@nexgile/spec-editor'
import type { KeptSources } from './source-undo.ts'

/** How long a decision can be undone. The retention job deletes what is older. */
export const UNDO_KEPT_MS = 86_400_000
/** The most that is kept for one decision (UTF-8 bytes): one that changes more of a document cannot be undone. */
export const UNDO_BYTES_MAX = 2_097_152

/** One place that a decision changed: what stands there, what stood there, where that is, and whose it is. */
export type KeptPlace = StoredUndoPlace & Pick<SpecAnchor, 'start' | 'end'> & { ids: string[] }

export interface KeptDecision {
  id: string
  documentId: string
  decision: 'accept' | 'reject'
  suggestionIds: string[]
  takenIds: string[]
  places: KeptPlace[]
  sources: KeptSources | null
  decidedAt: Date
}

type Live = Parameters<CollabDocAdapter['read']>[0]

/**
 * `places` of the document as the decision left it, to be stored. Null when they are not what stands there, or too much: the decision
 * stands as ever, and cannot be undone.
 */
export function keptPlaces(live: Live, adapter: CollabDocAdapter, kind: SpecDocumentKind, places: readonly ReopenPlace[] | null): KeptPlace[] | null {
  const now = adapter.read(live, kind)
  if (!places || places.some((place) => place.to > now.content.size)) return null
  const at = adapter.placesAt(live, kind, places)
  const kept = places.map((place, i) => ({ ...at[i]!, ...storedUndo(now, place), ids: place.ids }))
  return kept.every((place, i) => findUndo(now, place, places[i]!)) && Buffer.byteLength(JSON.stringify(kept), 'utf8') <= UNDO_BYTES_MAX ? kept : null
}

/** Keeps a decision, so that its person can undo it. */
export async function keepDecision(tx: OrgTx, of: { projectId: string; decidedBy: string } & Omit<KeptDecision, 'id'>): Promise<void> {
  await tx.named('specs.decision_undos.keep')`
    insert into spec_decision_undos (id, org_id, project_id, document_id, decided_by, decision, suggestion_ids, taken_ids, places, sources, decided_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${of.projectId}, ${of.documentId}, ${of.decidedBy}, ${of.decision}, ${uuidArray(of.suggestionIds)}::uuid[], ${uuidArray(of.takenIds)}::uuid[],
      (${{ v: of.places }}::jsonb) -> 'v', ${of.sources as Record<string, unknown> | null}::jsonb, ${of.decidedAt})`
}

/** The decisions of `userId` on any of `ids` in this document that can still be undone, the last one first; held until the transaction ends. */
export async function keptDecisions(tx: OrgTx, documentId: string, userId: string, ids: readonly string[], now: number): Promise<KeptDecision[]> {
  return tx.named('specs.decision_undos.read')<KeptDecision>`
    select id, document_id as "documentId", decision, to_json(suggestion_ids) as "suggestionIds", to_json(taken_ids) as "takenIds", places, sources, decided_at as "decidedAt"
    from spec_decision_undos
    where org_id = ${tx.orgId} and document_id = ${documentId} and decided_by = ${userId} and suggestion_ids && ${uuidArray(ids)}::uuid[] and decided_at > ${new Date(now - UNDO_KEPT_MS)}
    order by decided_at desc, id desc for update`
}

/**
 * The places of `kept` whose suggestions `may` all wait again. One that may not (it was decided anew) keeps its places as they are, and
 * with them every suggestion that shares one.
 */
export function wholePlaces(kept: Pick<KeptDecision, 'places'>, may: ReadonlySet<string>): KeptPlace[] {
  const stay = new Set(kept.places.flatMap((place) => place.ids.filter((id) => !may.has(id))))
  for (let size = -1; size !== stay.size; ) {
    size = stay.size
    for (const { ids } of kept.places) if (ids.some((id) => stay.has(id))) for (const id of ids) stay.add(id)
  }
  return kept.places.filter((place) => !place.ids.some((id) => stay.has(id)))
}

/** A decision whose suggestions wait again is forgotten; of one that could be undone only in part, the rest is kept. */
export async function forgetUndone(tx: OrgTx, kept: KeptDecision, undone: ReadonlySet<string>): Promise<void> {
  const left = kept.suggestionIds.filter((id) => !undone.has(id))
  if (left.length === 0) {
    await tx.named('specs.decision_undos.forget')`delete from spec_decision_undos where org_id = ${tx.orgId} and id = ${kept.id}`
    return
  }
  const places = kept.places.filter((place) => !place.ids.some((id) => undone.has(id)))
  await tx.named('specs.decision_undos.keep_rest')`
    update spec_decision_undos set suggestion_ids = ${uuidArray(left)}::uuid[], taken_ids = ${uuidArray(kept.takenIds.filter((id) => !undone.has(id)))}::uuid[], places = (${{ v: places }}::jsonb) -> 'v'
    where org_id = ${tx.orgId} and id = ${kept.id}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec_decision_undos: not an id')
  return `{${ids.join(',')}}`
}
