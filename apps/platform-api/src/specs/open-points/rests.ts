/**
 * What rests on an open point (REG-4), three levels down: the places of documents that name it as their source (TRC-1's
 * `requirement_sources`), the designs that name those requirements, and the work items that build them. And the other
 * way round: the assumptions a work item rests on, for its Context and before it is run in the cloud.
 *
 * - A place counts while its document is live and the place is in its text. Specs and whole documents a point concerns
 *   (`open_point_links`) are not among them: nobody said which of their requirements rest on it.
 * - A design is the spec's design document or a system design document: its places that name the point themselves, and
 *   its sections that name one of the requirements (`sectionsNaming`).
 * - A work item is one of the spec whose linked requirements include one of the places (`sameRequirement`: a criterion
 *   of the requirement, or the requirement it is in). A canceled one builds nothing.
 *
 * Read by everyone who can view the project, as documents and work items are.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, openPointKey, type OpenPointDocument, type OpenPointState, type RestingItem, type RestingPlace, type WorkItemAssumption } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { compareAnchorIds, kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model'
import { sameRequirement, sectionsNaming } from '@nexgile/spec-model/point-changes'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { pointDocuments } from './store.ts'

const MAX = OPEN_POINT_LIMITS.restsOnIt
const DESIGNS: readonly SpecDocumentKind[] = ['design', 'system_design']
export const isDesign = (kind: SpecDocumentKind): boolean => DESIGNS.includes(kind)
/** Designs read for the sections that name a requirement. */
const DESIGNS_READ = 100

export interface PlaceRow {
  id: string
  documentId: string
  specId: string | null
  kind: SpecDocumentKind
  approved: boolean
  anchor: string
  text: string
  /** The place says what holds already: its source is the point's outcome. */
  changed: boolean
}

/** The places that name the point as their source, document by document in the order of the text's IDs. */
export async function placesOn(tx: OrgTx, pointId: string): Promise<PlaceRow[]> {
  const rows = await tx.named('specs.open_points.resting_places')<PlaceRow>`
    select r.id, r.document_id as "documentId", d.spec_id as "specId", d.kind, d.lock = 'approved' as approved, r.anchor, r.anchor_text as text, r.kind = 'statement' as changed
    from requirement_sources r
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where r.org_id = ${tx.orgId} and r.ref_id = ${pointId} and r.kind in ('open_point', 'statement') and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
      and (d.spec_id is null or s.deleted_at is null)
    order by d.spec_id nulls last, d.kind, d.id, r.id`
  // one place once: a place whose suggestion was accepted has the outcome beside the point for a moment
  const seen = new Map<string, PlaceRow>()
  for (const row of rows) {
    const key = `${row.documentId} ${row.anchor}`
    const there = seen.get(key)
    if (!there || (there.changed && !row.changed)) seen.set(key, row)
  }
  const order = new Map([...new Set(rows.map((r) => r.documentId))].map((id, i) => [id, i]))
  return [...seen.values()].sort((a, b) => order.get(a.documentId)! - order.get(b.documentId)! || compareAnchorIds(a.anchor, b.anchor))
}

/** The requirement IDs of places, as a work item names them: criteria and requirements, not headings. */
const requirementIdsOf = (places: readonly Pick<PlaceRow, 'anchor'>[]): string[] => [...new Set(places.filter((p) => kindOfAnchorId(p.anchor) !== 'heading').map((p) => writtenAnchorId(p.anchor).id))]

interface ItemRow {
  id: string
  number: number
  projectKey: string
  title: string
  status: string
  statusName: string | null
  specId: string
  requirementIds: string[]
}

/** The work items that build one of the places, by number. */
export async function itemsOn(tx: OrgTx, places: readonly PlaceRow[]): Promise<RestingItem[]> {
  const bySpec = new Map<string, string[]>()
  for (const specId of new Set(places.flatMap((p) => (p.specId ? [p.specId] : [])))) {
    const ids = requirementIdsOf(places.filter((p) => p.specId === specId))
    if (ids.length > 0) bySpec.set(specId, ids)
  }
  if (bySpec.size === 0) return []
  const rows = await tx.named('specs.open_points.resting_items')<ItemRow>`
    select w.id, w.number, p.key as "projectKey", w.title, w.status, (select s.name from spec_work_item_statuses s where s.org_id = w.org_id and s.id = w.status_id) as "statusName", w.spec_id as "specId",
      w.requirement_ids::text[] as "requirementIds"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where w.org_id = ${tx.orgId} and w.spec_id = any(${uuidArray([...bySpec.keys()])}::uuid[]) and w.status <> 'canceled' and cardinality(w.requirement_ids) > 0
    order by w.number`
  const out: RestingItem[] = []
  for (const row of rows) {
    const requirements = row.requirementIds.filter((id) => bySpec.get(row.specId)!.some((anchor) => sameRequirement(id, anchor)))
    if (requirements.length === 0) continue
    out.push({ id: row.id, key: `${row.projectKey}-${row.number}`, title: row.title, status: row.statusName, category: row.status as RestingItem['category'], specId: row.specId, requirements })
    if (out.length >= MAX) break
  }
  return out
}

/** The designs: places that name the point themselves, and the sections that name one of its requirements. */
async function designsOn(tx: OrgTx, places: readonly PlaceRow[]): Promise<Array<Pick<PlaceRow, 'documentId' | 'anchor' | 'text' | 'approved' | 'changed'>>> {
  const out: Array<Pick<PlaceRow, 'documentId' | 'anchor' | 'text' | 'approved' | 'changed'>> = places.filter((p) => isDesign(p.kind))
  const specs = new Map<string, string[]>()
  for (const specId of new Set(places.flatMap((p) => (p.specId ? [p.specId] : [])))) specs.set(specId, requirementIdsOf(places.filter((p) => p.specId === specId && !isDesign(p.kind))))
  const wanted = [...specs].filter(([, ids]) => ids.length > 0).map(([id]) => id)
  if (wanted.length === 0) return out
  const rows = await tx.named('specs.open_points.resting_designs')<{ id: string; specId: string; markdown: string; approved: boolean }>`
    select id, spec_id as "specId", markdown, lock = 'approved' as approved from spec_documents
    where org_id = ${tx.orgId} and spec_id = any(${uuidArray(wanted)}::uuid[]) and kind = 'design' and deleted_at is null order by spec_id, id limit ${DESIGNS_READ}`
  const seen = new Set(out.map((p) => `${p.documentId} ${p.anchor}`))
  for (const row of rows) {
    for (const section of sectionsNaming(row.markdown, 'design', specs.get(row.specId)!)) {
      if (!seen.has(`${row.id} ${section.id}`)) out.push({ documentId: row.id, anchor: section.id, text: section.text, approved: row.approved, changed: false })
    }
  }
  return out
}

/** Everything that rests on a point, for its page. */
export async function restsOn(tx: OrgTx, pointId: string): Promise<{ requirements: RestingPlace[]; designs: RestingPlace[]; items: RestingItem[] }> {
  const places = await placesOn(tx, pointId)
  if (places.length === 0) return { requirements: [], designs: [], items: [] }
  const designs = await designsOn(tx, places)
  const documents = await pointDocuments(tx, [...places, ...designs].map((p) => p.documentId))
  const json = (p: Pick<PlaceRow, 'documentId' | 'anchor' | 'text' | 'approved' | 'changed'>): RestingPlace[] => {
    const d = documents.get(p.documentId)
    if (!d) return []
    const document: OpenPointDocument = { id: d.id, kind: d.kind, name: d.name, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle }
    return [{ document, anchor: p.anchor, text: p.text, approved: p.approved, changed: p.changed }]
  }
  return {
    requirements: places.filter((p) => !isDesign(p.kind)).flatMap(json).slice(0, MAX),
    designs: designs.flatMap(json).slice(0, MAX),
    items: await itemsOn(tx, places),
  }
}

/** The assumptions a work item rests on that somebody still has to look at: open ones, and wrong ones its requirements still name. */
export async function assumptionsOfItem(tx: OrgTx, item: { specId: string | null; requirementIds: readonly string[] }): Promise<WorkItemAssumption[]> {
  if (!item.specId || item.requirementIds.length === 0) return []
  const rows = await tx.named('specs.open_points.of_item')<{ number: number; title: string; state: OpenPointState; anchor: string }>`
    select p.number, p.title, p.state, r.anchor
    from requirement_sources r
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and d.spec_id = ${item.specId}
    join open_points p on p.org_id = r.org_id and p.id = r.ref_id and p.kind = 'assumption' and p.state in ('open', 'wrong')
    where r.org_id = ${tx.orgId} and r.kind = 'open_point' and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
    order by p.number`
  const out = new Map<number, WorkItemAssumption>()
  for (const row of rows) {
    if (kindOfAnchorId(row.anchor) === 'heading' || !item.requirementIds.some((id) => sameRequirement(id, writtenAnchorId(row.anchor).id))) continue
    out.set(row.number, { number: row.number, key: openPointKey(row.number), title: row.title, state: row.state as WorkItemAssumption['state'] })
  }
  return [...out.values()].slice(0, 50)
}
