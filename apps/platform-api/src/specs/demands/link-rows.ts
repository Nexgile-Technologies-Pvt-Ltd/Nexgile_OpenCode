/**
 * What a change of a document does to the demands its requirements answer (SCP-1), in the transaction of that change.
 * Apart from `links.ts` (the service and its routes), so that the co-editing service can use it without them, as
 * `source-rows.ts` is for TRC-1.
 *
 * A link follows its place through the document's text. When the place goes (the requirement, or its whole document, is
 * deleted), every demand that was met or partly met with it is open again and says why. When the place comes back with
 * its words (an undo, a cut and paste, a restored spec), so does the state, unless somebody answered meanwhile.
 *
 * Locks, always in this order: the document's row, the demands' rows, the links' and answers' rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, kindOfAnchorId, sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model'
import { recordSpecsEvent, type SpecsEvent, type SpecsEventContext } from '../activity.ts'

interface LinkRow {
  id: string
  projectId: string
  demandId: string
  isAccepted: boolean
  anchor: string
  text: string
  gone: boolean
}

const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`

/** The requirement a demand lost, for the note at its answer. */
export const lostRequirement = (link: Pick<LinkRow, 'anchor' | 'text'>): string =>
  Array.from((kindOfAnchorId(link.anchor) === 'heading' ? link.text : `${writtenAnchorId(link.anchor).id} ${link.text}`).trim()).slice(0, 480).join('')

/**
 * Demands that lost a requirement are open again, with the note `requirement_gone`; `from` are the states this is for.
 * One that is refused, or no demand, rests on no requirement and stays as it is.
 */
export async function reopenDemands(tx: OrgTx, lost: ReadonlyArray<Pick<LinkRow, 'projectId' | 'demandId' | 'anchor' | 'text'>>, from: ReadonlyArray<'met' | 'partly_met'>): Promise<string[]> {
  if (lost.length === 0) return []
  const one = new Map(lost.map((l) => [`${l.projectId} ${l.demandId}`, { project: l.projectId, demand: l.demandId, detail: lostRequirement(l) }]))
  const rows = await tx.named('specs.demands.requirement_gone')<{ id: string }>`
    update demand_answers a set state = 'open', reopened_from = a.state, note = 'requirement_gone', note_detail = c.detail, revision = a.revision + 1, updated_at = now()
    from jsonb_to_recordset((${{ v: [...one.values()] }}::jsonb) -> 'v') as c(project uuid, demand uuid, detail text)
    where a.org_id = ${tx.orgId} and a.project_id = c.project and a.demand_id = c.demand and a.state = any(${`{${from.join(',')}}`}::text[])
    returning a.demand_id as id`
  return rows.map((r) => r.id)
}

/** Demands whose requirement is there again are as they were before it went, once none of theirs is missing. */
async function restoreDemands(tx: OrgTx, back: readonly LinkRow[]): Promise<string[]> {
  if (back.length === 0) return []
  const rows = await tx.named('specs.demands.requirement_back')<{ id: string }>`
    update demand_answers a set state = a.reopened_from, reopened_from = null, note = null, note_detail = null, revision = a.revision + 1, updated_at = now()
    where a.org_id = ${tx.orgId} and a.demand_id = any(${uuids(back.map((l) => l.demandId))}::uuid[]) and a.project_id = any(${uuids(back.map((l) => l.projectId))}::uuid[])
      and a.state = 'open' and a.note = 'requirement_gone' and a.reopened_from is not null
      and not exists (select 1 from demand_requirements r where r.org_id = a.org_id and r.project_id = a.project_id and r.demand_id = a.demand_id and r.status = 'accepted' and r.anchor_gone_at is not null)
    returning a.demand_id as id`
  return rows.map((r) => r.id)
}

export interface ChangedText {
  documentId: string
  kind: SpecDocumentKind
  /** The text before; null for a document that comes back. */
  previous: string | null
  /** The text now; null for a document that is deleted. */
  markdown: string | null
}

/** The demands that requirements of these documents answer, held in the order of every change of several demands. */
const lockDemandsOf = (tx: OrgTx, documentIds: readonly string[]) => tx.named('specs.demands.linked_demands')<{ id: string }>`
  select id from demands where org_id = ${tx.orgId} and id in (select demand_id from demand_requirements where org_id = ${tx.orgId} and document_id = any(${`{${documentIds.join(',')}}`}::uuid[]) and status <> 'declined')
  order by position, id for update`

/** The document's links follow their places from one text to another (the document's row is locked). */
export async function followDemandLinksInTx(tx: OrgTx, ctx: SpecsEventContext, who: Pick<SpecsEvent, 'source' | 'actorUserId'>, input: ChangedText): Promise<void> {
  const demands = await lockDemandsOf(tx, [input.documentId])
  if (demands.length === 0) return
  const rows = await tx.named('specs.demands.link_places')<LinkRow>`
    select id, project_id as "projectId", demand_id as "demandId", status = 'accepted' as "isAccepted", anchor, anchor_text as text, anchor_gone_at is not null as gone
    from demand_requirements where org_id = ${tx.orgId} and document_id = ${input.documentId} and status <> 'declined' order by created_at, id`
  const anchorsOf = (markdown: string | null) => (markdown === null ? [] : sourceAnchorsOf(markdown, input.kind))
  const moved = followRememberedAnchors(rows, anchorsOf(input.previous), anchorsOf(input.markdown))
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ from, to }]
  })
  if (changes.length === 0) return
  await tx.named('specs.demands.follow_links')`
    update demand_requirements r set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(r.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes.map(({ from, to }) => ({ id: from.id, ...to })) }}::jsonb) -> 'v') as c(id uuid, anchor text, text text, gone boolean)
    where r.org_id = ${tx.orgId} and r.id = c.id`
  const accepted = changes.filter(({ from }) => from.isAccepted)
  const opened = await reopenDemands(tx, accepted.filter(({ from, to }) => !from.gone && to.gone).map(({ from }) => from), ['met', 'partly_met'])
  const restored = await restoreDemands(tx, accepted.filter(({ from, to }) => from.gone && !to.gone).map(({ from }) => from))
  if (opened.length + restored.length === 0) return
  await recordSpecsEvent(tx, ctx, {
    projectId: rows[0]!.projectId,
    verb: 'specs.demands.reopened',
    objectType: 'spec_document',
    objectId: input.documentId,
    documentId: input.documentId,
    eventType: 'demand.changed',
    ...who,
    data: { project_id: rows[0]!.projectId, opened: opened.length, restored: restored.length },
  })
}

/** The documents of a spec, or one document, were deleted (`isDeleted`) or are there again: their requirements with them. */
export async function followDeletedDocuments(
  tx: OrgTx,
  ctx: SpecsEventContext,
  who: Pick<SpecsEvent, 'source' | 'actorUserId'>,
  of: { specId: string } | { documentId: string },
  isDeleted: boolean,
): Promise<void> {
  const which = 'specId' in of ? tx.fragment`d.spec_id = ${of.specId} and d.deleted_at is null` : tx.fragment`d.id = ${of.documentId}`
  const documents = await tx.named('specs.demands.linked_documents')<{ id: string; kind: SpecDocumentKind; markdown: string }>`
    select d.id, d.kind, d.markdown from spec_documents d where d.org_id = ${tx.orgId} and ${which}
      and exists (select 1 from demand_requirements r where r.org_id = d.org_id and r.document_id = d.id and r.status <> 'declined') order by d.id for no key update`
  // those of all the documents at once: document by document, two deletions would meet them in different orders
  if (documents.length > 1) await lockDemandsOf(tx, documents.map((d) => d.id))
  for (const d of documents) await followDemandLinksInTx(tx, ctx, who, { documentId: d.id, kind: d.kind, previous: isDeleted ? d.markdown : null, markdown: isDeleted ? null : d.markdown })
}
