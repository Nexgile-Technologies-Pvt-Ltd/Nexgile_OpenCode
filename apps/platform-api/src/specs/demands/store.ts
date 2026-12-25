/**
 * The lists of demands of a project and what they hold (SCP-1): rows, queries and the answers of the API. What changes
 * them is in `lists.ts` (a list and the versions of its source), `finds.ts` (what somebody found in a section) and
 * `answers.ts` (decisions and answers).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { CONTROL_LIMITS, DEMAND_LIMITS, DEMAND_WORKBOOK_MEDIA_TYPE, type ClauseDelivery, type ContractClause, type Demand, type DemandList, type DemandListKind, type DemandPage, type DemandQuery, type DemandRequirement, type DemandSection, type DemandState } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { deliveriesOf, NOT_STARTED, type Delivery } from './delivery.ts'

export const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`

/** A list, and the project whose answers, requirements and proofs are meant. */
export type ListOf = Pick<ListRow, 'id' | 'projectId'>

export interface ListRow {
  id: string
  /** The project that was asked: the list's own, or one that uses a list of the organisation (SCP-7). */
  projectId: string
  /** SCP-7: the project uses this list of the organisation; it changes nothing but its own answers. */
  isUsed: boolean
  name: string
  kind: DemandListKind
  edition: number
  editionStartedAt: Date
  comparedAt: Date | null
  sameCount: number
  /** SCP-2: for named people alone (`people.ts`). */
  isLimited: boolean
  /** The files every version of its source was read from. */
  fileIds: string[]
  sourceUrl: string | null
  sourceOn: string | null
  revision: number
  createdAt: Date
  updatedAt: Date
}

const LIST_COLUMNS = (tx: OrgTx, projectId: string) =>
  tx.fragment`l.id, ${projectId}::uuid as "projectId", l.project_id <> ${projectId}::uuid as "isUsed", l.name, l.kind, l.source_url as "sourceUrl", l.source_on::text as "sourceOn", l.edition, l.edition_started_at as "editionStartedAt", l.compared_at as "comparedAt",
    l.same_count as "sameCount", l.is_limited as "isLimited", l.file_ids::text[] as "fileIds", l.revision, l.created_at as "createdAt", l.updated_at as "updatedAt"`

export const staleList = (revision: number) => new ApiError('stale_revision', 'Somebody changed this list since you opened it: look at it again, then save.', { details: { revision } })

/** The project's own lists, and the ones of the organisation it uses. */
const listsOf = (tx: OrgTx, projectId: string) => tx.fragment`(l.project_id = ${projectId}
  or exists (select 1 from demand_list_projects u where u.org_id = l.org_id and u.list_id = l.id and u.project_id = ${projectId}))`

/** A list of the project, or null; `forUpdate` keeps others from changing what it holds until the end of the transaction. */
export async function findList(tx: OrgTx, projectId: string, listId: string, forUpdate = false): Promise<ListRow | null> {
  const [row] = forUpdate
    ? await tx.named('specs.demands.list_lock')<ListRow>`select ${LIST_COLUMNS(tx, projectId)} from demand_lists l where l.org_id = ${tx.orgId} and ${listsOf(tx, projectId)} and l.id = ${listId} for update of l`
    : await tx.named('specs.demands.list_get')<ListRow>`select ${LIST_COLUMNS(tx, projectId)} from demand_lists l where l.org_id = ${tx.orgId} and ${listsOf(tx, projectId)} and l.id = ${listId}`
  return row ?? null
}

export async function requireList(tx: OrgTx, projectId: string, listId: string, forUpdate = false): Promise<ListRow> {
  const list = await findList(tx, projectId, listId, forUpdate)
  if (!list) throw new ApiError('not_found')
  return list
}

/** SCP-7: a list that is changed itself, not only its answers: the organisation's own is not a project's to change. */
export async function requireOwnList(tx: OrgTx, projectId: string, listId: string): Promise<ListRow> {
  const list = await requireList(tx, projectId, listId, true)
  if (list.isUsed) throw notTheProjects()
  return list
}
export const notTheProjects = () => new ApiError('forbidden', "This list is the organisation's: only its Owners and Admins change it.")

/** The project's lists with a section nobody read, the newest first, for an agent that is not told which one. */
export async function unreadLists(tx: OrgTx, projectId: string): Promise<ListRow[]> {
  return tx.named('specs.demands.newest_unread')<ListRow>`
    select ${LIST_COLUMNS(tx, projectId)} from demand_lists l where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      and exists (select 1 from demand_sections s where s.org_id = l.org_id and s.list_id = l.id and s.edition = l.edition and s.read_at is null)
    order by l.edition_started_at desc, l.id desc limit ${DEMAND_LIMITS.listsPerProject}`
}

/** The project's lists, its own and those of the organisation it uses, the newest first; with a kind, only those. */
export async function newestLists(tx: OrgTx, projectId: string, kind?: DemandListKind): Promise<ListRow[]> {
  return tx.named('specs.demands.newest')<ListRow>`
    select ${LIST_COLUMNS(tx, projectId)} from demand_lists l where l.org_id = ${tx.orgId} and ${listsOf(tx, projectId)} ${kind ? tx.fragment`and l.kind = ${kind}` : tx.fragment``}
    order by l.edition_started_at desc, l.id desc limit ${DEMAND_LIMITS.listsPerProject + CONTROL_LIMITS.usedListsPerProject}`
}

export interface ListPerson {
  userId: string
  name: string | null
}

/** The people of limited lists, by name; a list without any is for everybody. */
export async function peopleOf(tx: OrgTx, listIds: readonly string[]): Promise<Map<string, ListPerson[]>> {
  const out = new Map<string, ListPerson[]>()
  if (listIds.length === 0) return out
  const rows = await tx.named('specs.demands.people')<ListPerson & { listId: string }>`
    select m.list_id as "listId", m.user_id as "userId", case when o.user_id is not null then left(u.display_name, 200) end as name
    from demand_list_members m
    left join memberships o on o.org_id = m.org_id and o.user_id = m.user_id
    left join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and m.list_id = any(${uuids(listIds)}::uuid[]) order by name nulls last, m.user_id`
  for (const { listId, ...person } of rows) out.set(listId, [...(out.get(listId) ?? []), person])
  return out
}

export interface ListHead {
  id: string
  name: string
  kind: DemandListKind
  revision: number
  isLimited: boolean
  isHidden: boolean
}

/** Every list of a project, also those the person may not open: what may be known of them. */
export const listHeads = (tx: OrgTx, projectId: string) =>
  tx.named('specs.demands.heads')<ListHead>`select id, name, kind, revision, is_limited as "isLimited", is_hidden as "isHidden" from demand_list_heads(${projectId}::uuid) order by name, id`

/** How far the reading of a list's edition is, and how many demands and changes wait for a person (or for the comparison). */
export async function demandProgress(tx: OrgTx, list: Pick<ListRow, 'id' | 'edition'>): Promise<{ read: number; total: number; waiting: number }> {
  const [row] = await tx.named('specs.demands.progress')<{ read: number; total: number; waiting: number }>`
    select count(s.read_at)::int as read, count(*)::int as total,
      (select count(*)::int from demands d where d.org_id = ${tx.orgId} and d.list_id = ${list.id} and (d.pending is not null or d.status = 'found')) as waiting
    from demand_sections s where s.org_id = ${tx.orgId} and s.list_id = ${list.id} and s.edition = ${list.edition}`
  return row ?? { read: 0, total: 0, waiting: 0 }
}

interface SectionTotals {
  listId: string
  total: number
  read: number
  places: number
}
interface DemandTotals extends Record<DemandState, number> {
  listId: string
  listed: number
  waiting: number
  found: number
  changed: number
  renumbered: number
  added: number
  dropped: number
  linked: number
  proposed: number
}

/** Whether a requirement of the project stands with the demand `d`. */
const hasRequirement = (tx: OrgTx, projectId: string, status: 'proposed' | 'accepted') => tx.fragment`exists (select 1 from demand_requirements r
  where r.org_id = d.org_id and r.demand_id = d.id and r.project_id = ${projectId} and r.status = ${status} and r.anchor_gone_at is null)`

/** The lists of a project (or one of them) as the API answers them, the newest first, with the project's answers. File names only for who may open them. */
export async function listJson(tx: OrgTx, userId: string, projectId: string, listId?: string): Promise<DemandList[]> {
  const of = listsOf(tx, projectId)
  const only = listId === undefined ? tx.fragment`` : tx.fragment`and l.id = ${listId}`
  const lists = await tx.named('specs.demands.lists')<ListRow & { isOrganisations: boolean }>`
    select ${LIST_COLUMNS(tx, projectId)}, (select p.kind = 'org_knowledge' from spec_projects p where p.org_id = l.org_id and p.id = l.project_id) as "isOrganisations"
    from demand_lists l where l.org_id = ${tx.orgId} and ${of} ${only} order by l.created_at desc, l.id desc`
  if (lists.length === 0) return []
  const sections = await tx.named('specs.demands.section_totals')<SectionTotals>`
    select l.id as "listId", count(s.id)::int as total, count(s.read_at)::int as read, coalesce(sum(s.places), 0)::int as places
    from demand_lists l join demand_sections s on s.org_id = l.org_id and s.list_id = l.id and s.edition = l.edition
    where l.org_id = ${tx.orgId} and ${of} ${only} group by l.id`
  const demands = await tx.named('specs.demands.demand_totals')<DemandTotals>`
    select l.id as "listId",
      count(*) filter (where d.status = 'listed')::int as listed,
      count(*) filter (where d.pending is not null)::int as waiting,
      count(*) filter (where d.edition = l.edition and d.section_id is not null and d.status in ('found', 'listed'))::int as found,
      count(*) filter (where d.status = 'listed' and coalesce(a.state, 'open') = 'open')::int as open,
      count(*) filter (where d.status = 'listed' and a.state = 'met')::int as met,
      count(*) filter (where d.status = 'listed' and a.state = 'partly_met')::int as partly_met,
      count(*) filter (where d.status = 'listed' and a.state = 'refused')::int as refused,
      count(*) filter (where d.status = 'listed' and a.state = 'not_a_demand')::int as not_a_demand,
      count(*) filter (where d.status = 'listed' and ${hasRequirement(tx, projectId, 'accepted')})::int as linked,
      coalesce(sum((select count(*) from demand_requirements r where r.org_id = d.org_id and r.demand_id = d.id and r.project_id = ${projectId} and r.status = 'proposed' and r.anchor_gone_at is null))
        filter (where d.status in ('found', 'listed')), 0)::int as proposed,
      count(*) filter (where d.pending = 'change' or (d.change = 'changed' and d.change_edition = l.edition))::int as changed,
      count(*) filter (where d.pending = 'number' or (d.change = 'renumbered' and d.change_edition = l.edition))::int as renumbered,
      count(*) filter (where l.edition > 1 and (d.pending = 'add' or (d.change = 'new' and d.change_edition = l.edition)))::int as added,
      count(*) filter (where d.pending = 'drop' or (d.change = 'dropped' and d.change_edition = l.edition))::int as dropped
    from demand_lists l join demands d on d.org_id = l.org_id and d.list_id = l.id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${projectId}
    where l.org_id = ${tx.orgId} and ${of} ${only} group by l.id`
  const files = await tx.named('specs.demands.files')<{ listId: string; fileId: string; version: number; isWorkbook: boolean }>`
    select s.list_id as "listId", s.file_id as "fileId", max(s.file_version)::int as version,
      exists (select 1 from knowledge_versions v where v.org_id = ${tx.orgId} and v.file_id = s.file_id and v.version = max(s.file_version) and v.content_type = ${DEMAND_WORKBOOK_MEDIA_TYPE}) as "isWorkbook"
    from demand_sections s
    join demand_lists l on l.org_id = s.org_id and l.id = s.list_id and l.edition = s.edition
    where l.org_id = ${tx.orgId} and ${of} ${only} and s.file_id is not null
    group by s.list_id, s.file_id order by min(s.position)`
  const readable = await readableKnowledgeFiles(tx, userId, files.map((f) => f.fileId), { countingIn: projectId })
  const people = await peopleOf(tx, lists.filter((l) => l.isLimited).map((l) => l.id))
  const delivery = await deliveryCounts(tx, projectId, lists.filter((l) => l.kind === 'contract').map((l) => l.id))
  const sectionsOf = new Map(sections.map((s) => [s.listId, s]))
  const demandsOf = new Map(demands.map((d) => [d.listId, d]))
  return lists.map((l): DemandList => {
    const s = sectionsOf.get(l.id)
    const d = demandsOf.get(l.id)
    return {
      id: l.id,
      projectId: l.projectId,
      isOrganisations: l.isOrganisations,
      name: l.name,
      kind: l.kind,
      edition: l.edition,
      editionStartedAt: l.editionStartedAt.toISOString(),
      files: files
        .filter((f) => f.listId === l.id)
        .map(({ fileId, version, isWorkbook }) => ({ fileId, name: readable.get(fileId)?.name ?? null, version, isNewer: (readable.get(fileId)?.currentVersion ?? version) > version, isWorkbook })),
      sections: { total: s?.total ?? 0, read: s?.read ?? 0 },
      places: s?.places ?? 0,
      found: d?.found ?? 0,
      counts: {
        listed: d?.listed ?? 0,
        waiting: d?.waiting ?? 0,
        open: d?.open ?? 0,
        met: d?.met ?? 0,
        partly_met: d?.partly_met ?? 0,
        refused: d?.refused ?? 0,
        not_a_demand: d?.not_a_demand ?? 0,
        linked: d?.linked ?? 0,
        proposed: d?.proposed ?? 0,
      },
      comparison:
        l.edition === 1
          ? null
          : { ready: l.comparedAt !== null, same: l.sameCount, changed: d?.changed ?? 0, renumbered: d?.renumbered ?? 0, added: d?.added ?? 0, dropped: d?.dropped ?? 0 },
      delivery: delivery.get(l.id) ?? null,
      people: l.isLimited ? (people.get(l.id) ?? []) : null,
      sourceUrl: l.sourceUrl,
      sourceOn: l.sourceOn,
      revision: l.revision,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    }
  })
}

/** How many clauses of contracts name something to deliver, and how far they are. One that is refused, or no clause after all, is not to be delivered. */
async function deliveryCounts(tx: OrgTx, projectId: string, listIds: readonly string[]): Promise<Map<string, NonNullable<DemandList['delivery']>>> {
  const out = new Map(listIds.map((id) => [id, { total: 0, not_started: 0, in_work: 0, done: 0, accepted: 0 }]))
  if (listIds.length === 0) return out
  const clauses = await tx.named('specs.demands.deliverables')<{ id: string; listId: string; isAccepted: boolean }>`
    select d.id, d.list_id as "listId", a.accepted_on is not null as "isAccepted" from demands d
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${projectId}
    where d.org_id = ${tx.orgId} and d.list_id = any(${uuids(listIds)}::uuid[]) and d.status = 'listed' and ${toDeliver(tx)}`
  const work = await deliveriesOf(tx, projectId, clauses.filter((c) => !c.isAccepted).map((c) => c.id))
  for (const { id, listId, isAccepted } of clauses) {
    const counts = out.get(listId)!
    counts.total++
    counts[isAccepted ? 'accepted' : (work.get(id) ?? NOT_STARTED).state]++
  }
  return out
}

// ── sections ────────────────────────────────────────────────────────────────

export interface SectionRow {
  id: string
  edition: number
  position: number
  fileId: string | null
  fileVersion: number
  title: string
  headingPath: string[]
  hash: string
  places: number
  readBy: 'agent' | 'person' | 'same' | null
  readAt: Date | null
  found: number
  declined: number
}

/** Sections of a list's edition in their order, with how many demands each has. */
export async function sectionRows(tx: OrgTx, listId: string, edition: number, which: { ids?: readonly string[]; unread?: true; limit?: number } = {}): Promise<SectionRow[]> {
  const ids = which.ids === undefined ? tx.fragment`` : tx.fragment`and s.id = any(${`{${which.ids.join(',')}}`}::uuid[])`
  const unread = which.unread ? tx.fragment`and s.read_at is null` : tx.fragment``
  return tx.named('specs.demands.sections')<SectionRow>`
    select s.id, s.edition, s.position, s.file_id as "fileId", s.file_version as "fileVersion", s.title, s.heading_path as "headingPath", s.text_hash as hash, s.places,
      s.read_by as "readBy", s.read_at as "readAt",
      (select count(*)::int from demands d where d.org_id = s.org_id and d.section_id = s.id and d.status in ('found', 'listed')) as found,
      (select count(*)::int from demands d where d.org_id = s.org_id and d.section_id = s.id and d.status = 'declined') as declined
    from demand_sections s where s.org_id = ${tx.orgId} and s.list_id = ${listId} and s.edition = ${edition} ${ids} ${unread}
    order by s.position limit ${which.limit ?? 100_000}`
}

export const sectionJson = (s: SectionRow): DemandSection => ({
  id: s.id,
  position: s.position,
  fileId: s.fileId,
  title: s.title,
  headingPath: s.headingPath,
  places: s.places,
  found: s.found,
  declined: s.declined,
  readBy: s.readBy,
  readAt: s.readAt?.toISOString() ?? null,
})

// ── demands ─────────────────────────────────────────────────────────────────

export interface DemandRow {
  id: string
  listId: string
  sectionId: string | null
  edition: number
  position: number
  number: string | null
  title: string | null
  body: string
  kind: Demand['kind']
  headingPath: string[]
  fileId: string | null
  fileVersion: number | null
  row: number | null
  status: Demand['status']
  pending: Demand['pending']
  replaces: string | null
  replacesNumber: string | null
  replacesBody: string | null
  change: Demand['change']
  changeEdition: number | null
  previousNumber: string | null
  previousBody: string | null
  source: Demand['source']
  updatedAt: Date
  state: DemandState | null
  answer: string | null
  reason: string | null
  ownerUserId: string | null
  ownerName: string | null
  dueOn: string | null
  note: Demand['note']
  noteDetail: string | null
  stateBy: string | null
  stateByName: string | null
  stateAt: Date | null
  recheckAt: Date | null
  revision: number | null
  answeredAt: Date | null
  listKind: DemandListKind
  projectId: string
  deliverable: string | null
  acceptance: string | null
  hasPenalty: boolean | null
  /** The day the source gives, until the demand is accepted. */
  sourceDueOn: string | null
  acceptedOn: string | null
  acceptedProof: string | null
  acceptedByName: string | null
}

/** Demands with the answers of a project. */
const DEMANDS = (tx: OrgTx, projectId: string) => tx.fragment`
  select d.id, d.list_id as "listId", d.section_id as "sectionId", d.edition, d.position, d.number, d.title, d.body, d.kind, d.heading_path as "headingPath", d.file_id as "fileId",
    d.file_version as "fileVersion", d.sheet_row as "row", d.status, d.pending, d.replaces, o.number as "replacesNumber", o.body as "replacesBody", d.change,
    d.change_edition as "changeEdition", d.previous_number as "previousNumber", d.previous_body as "previousBody", d.source, d.updated_at as "updatedAt",
    a.state, a.answer, a.reason, a.owner_user_id as "ownerUserId", (select u.display_name from users u where u.id = a.owner_user_id) as "ownerName",
    a.due_on::text as "dueOn", a.note, a.note_detail as "noteDetail", a.state_by as "stateBy", (select u.display_name from users u where u.id = a.state_by) as "stateByName", a.state_at as "stateAt", a.recheck_at as "recheckAt",
    a.revision, a.updated_at as "answeredAt", l.kind as "listKind",
    d.deliverable, d.acceptance, d.has_penalty as "hasPenalty", d.due_on::text as "sourceDueOn", a.accepted_on::text as "acceptedOn", a.accepted_proof as "acceptedProof",
    (select left(u.display_name, 200) from users u where u.id = a.accepted_by) as "acceptedByName"
  from demands d
  join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
  left join demands o on o.org_id = d.org_id and o.id = d.replaces
  left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${projectId}`

/** A clause that hands something over, unless the project refused it. */
const toDeliver = (tx: OrgTx) => tx.fragment`d.deliverable is not null and coalesce(a.state, 'open') not in ('refused', 'not_a_demand')`

interface LinkJsonRow extends DemandRequirement {
  demandId: string
}

/** The requirements of demands, accepted ones first; a proposed one only while its place is there. */
async function requirementsFor(tx: OrgTx, projectId: string, demandIds: readonly string[]): Promise<Map<string, DemandRequirement[]>> {
  const out = new Map<string, DemandRequirement[]>()
  if (demandIds.length === 0) return out
  const rows = await tx.named('specs.demands.requirements')<LinkJsonRow>`
    select r.id, r.demand_id as "demandId", r.document_id as "documentId", t.kind as "documentKind", coalesce(s.title, t.title) as title, s.slug as "specSlug", t.name as "documentName",
      r.anchor, r.anchor_text as text, r.status, r.reason, r.quote, r.source, r.anchor_gone_at is not null as "isGone"
    from demand_requirements r
    join spec_documents t on t.org_id = r.org_id and t.id = r.document_id
    left join specs s on s.org_id = t.org_id and s.id = t.spec_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.demand_id = any(${uuids(demandIds)}::uuid[]) and (r.status = 'accepted' or (r.status = 'proposed' and r.anchor_gone_at is null))
    order by r.status, r.created_at, r.id`
  for (const { demandId, ...r } of rows) out.set(demandId, [...(out.get(demandId) ?? []), r])
  return out
}

/** Which demands a requirement answers that is there: a person accepted it, and its place is in its document. */
export async function acceptedRequirements(tx: OrgTx, projectId: string, demandIds: readonly string[]): Promise<Set<string>> {
  if (demandIds.length === 0) return new Set()
  const rows = await tx.named('specs.demands.with_requirement')<{ id: string }>`
    select distinct demand_id as id from demand_requirements
    where org_id = ${tx.orgId} and project_id = ${projectId} and demand_id = any(${uuids(demandIds)}::uuid[]) and status = 'accepted' and anchor_gone_at is null`
  return new Set(rows.map((r) => r.id))
}

/** Demands of one list as the API answers them, with the project's requirements and, for a contract, how far they are. */
export async function demandsJson(tx: OrgTx, projectId: string, rows: readonly DemandRow[]): Promise<Demand[]> {
  const requirements = await requirementsFor(tx, projectId, rows.map((d) => d.id))
  const clauses = rows.filter((d) => d.listKind === 'contract')
  const delivery = clauses.length === 0 ? new Map<string, Delivery>() : await deliveriesOf(tx, projectId, clauses.map((d) => d.id))
  return rows.map((d) => demandJson(d, requirements.get(d.id) ?? [], delivery.get(d.id) ?? NOT_STARTED))
}

const clauseJson = (d: DemandRow, delivery: Delivery): ContractClause => ({
  deliverable: d.deliverable,
  acceptance: d.acceptance,
  hasPenalty: d.hasPenalty,
  delivery: d.acceptedOn === null ? delivery.state : 'accepted',
  work: { total: delivery.total, done: delivery.done },
  accepted: d.acceptedOn === null ? null : { on: d.acceptedOn, proof: d.acceptedProof ?? '', byName: d.acceptedByName },
})

function demandJson(d: DemandRow, requirements: DemandRequirement[], delivery: Delivery): Demand {
  const at = d.answeredAt && d.answeredAt > d.updatedAt ? d.answeredAt : d.updatedAt
  // why it is open again; it is kept while the demand is answered, so that an undo shows it as before
  const isOpen = (d.state ?? 'open') === 'open'
  return {
    id: d.id,
    listId: d.listId,
    sectionId: d.sectionId,
    number: d.number,
    title: d.title,
    text: d.body,
    kind: d.kind,
    headingPath: d.headingPath,
    fileId: d.fileId,
    fileVersion: d.fileVersion,
    row: d.row,
    status: d.status,
    pending: d.pending,
    replaces: d.replaces === null || d.replacesBody === null ? null : { id: d.replaces, number: d.replacesNumber, text: d.replacesBody },
    change: d.change,
    changeEdition: d.changeEdition,
    previousNumber: d.previousNumber,
    previousText: d.previousBody,
    source: d.source,
    state: d.state ?? 'open',
    answer: d.answer ?? '',
    reason: d.reason ?? '',
    ownerUserId: d.ownerUserId,
    ownerName: d.ownerName === null ? null : d.ownerName.slice(0, 200),
    dueOn: d.status === 'found' ? d.sourceDueOn : d.dueOn,
    clause: d.listKind === 'contract' ? clauseJson(d, delivery) : null,
    note: isOpen ? d.note : null,
    noteDetail: isOpen ? d.noteDetail : null,
    stateBy: d.stateBy,
    stateByName: d.stateByName === null ? null : d.stateByName.slice(0, 200),
    stateAt: d.stateAt?.toISOString() ?? null,
    requirements,
    revision: d.revision ?? 0,
    updatedAt: at.toISOString(),
  }
}

export const cursorOf = (d: Pick<DemandRow, 'position' | 'id'>) => Buffer.from(`${d.position}.${d.id}`, 'utf8').toString('base64url')
export function readCursor(cursor: string): { position: number; id: string } {
  const [, position, id] = /^(\d{1,9})\.([0-9a-f-]{36})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8')) ?? []
  if (position === undefined || id === undefined) throw new ApiError('validation_failed', 'This place in the list is not known.', { details: [{ path: 'query.cursor', code: 'custom', message: 'is not a cursor of this list' }] })
  return { position: Number(position), id }
}

export const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

/** The conditions of a query on `d` (a demand) and `a` (its answer). */
function conditions(tx: OrgTx, projectId: string, query: Omit<DemandQuery, 'limit' | 'cursor' | 'delivery'>): SqlFragment {
  const { view, state, kind, change, sectionId, demandId, ownerUserId, requirement, deliverable, q } = query
  const none = tx.fragment``
  // what waits: found demands and changes, and listed ones that are gone; it stands in the list until somebody decides
  const views = {
    listed: tx.fragment`and d.status = 'listed'`,
    waiting: tx.fragment`and d.pending is not null`,
    declined: tx.fragment`and d.status = 'declined'`,
    dropped: tx.fragment`and d.status = 'dropped'`,
  }
  return tx.fragment`${views[view]}
    ${state ? tx.fragment`and coalesce(a.state, 'open') = ${state}` : none}
    ${kind ? tx.fragment`and d.kind = ${kind}` : none}
    ${change ? tx.fragment`and d.change = ${change} and d.change_edition = l.edition` : none}
    ${sectionId ? tx.fragment`and d.section_id = ${sectionId}` : none}
    ${demandId ? tx.fragment`and d.id = ${demandId}` : none}
    ${ownerUserId ? tx.fragment`and a.owner_user_id = ${ownerUserId}` : none}
    ${requirement === 'none' ? tx.fragment`and not ${hasRequirement(tx, projectId, 'accepted')} and not ${hasRequirement(tx, projectId, 'proposed')}` : requirement ? tx.fragment`and ${hasRequirement(tx, projectId, requirement === 'linked' ? 'accepted' : 'proposed')}` : none}
    ${deliverable ? tx.fragment`and ${toDeliver(tx)}` : none}
    ${allOf(tx, q ?? '')}`
}

/** Each word somewhere in the demand, its title, its answer or what it delivers: "sign-on single" finds "single sign-on". */
function allOf(tx: OrgTx, q: string): SqlFragment {
  const words = [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 20).map((w) => like(w))
  if (words.length === 0) return tx.fragment``
  return tx.fragment`and concat_ws(' ', d.number, d.title, d.body, a.answer, d.deliverable) ilike all (array(select jsonb_array_elements_text((${{ words }}::jsonb) -> 'words')))`
}

/** The clauses `where` finds that are as far as `wanted`; that is worked out, so it is no condition of a query. */
async function clausesAt(tx: OrgTx, listId: string, wanted: ClauseDelivery, where: SqlFragment): Promise<string[]> {
  const rows = await tx.named('specs.demands.to_deliver')<{ id: string; projectId: string; isAccepted: boolean }>`
    select d.id, l.project_id as "projectId", a.accepted_on is not null as "isAccepted" from demands d
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = l.project_id
    where d.org_id = ${tx.orgId} and d.list_id = ${listId} and l.kind = 'contract' ${where}`
  const open = rows.filter((r) => !r.isAccepted).map((r) => r.id)
  if (wanted === 'accepted' || rows.length === 0) return rows.filter((r) => r.isAccepted).map((r) => r.id)
  const work = await deliveriesOf(tx, rows[0]!.projectId, open)
  return open.filter((id) => (work.get(id) ?? NOT_STARTED).state === wanted)
}

/** One page of a list's demands in the order of the source, with how many the query finds in all. */
export async function demandPage(tx: OrgTx, { id: listId, projectId }: ListOf, { limit, cursor, delivery, ...query }: DemandQuery): Promise<DemandPage> {
  const asked = conditions(tx, projectId, query)
  const where = delivery ? tx.fragment`${asked} and d.id = any(${uuids(await clausesAt(tx, listId, delivery, asked))}::uuid[])` : asked
  const after = cursor === undefined ? null : readCursor(cursor)
  const rows = await tx.named('specs.demands.page')<DemandRow>`
    ${DEMANDS(tx, projectId)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} ${where}
    ${after ? tx.fragment`and (d.position, d.id) > (${after.position}, ${after.id}::uuid)` : tx.fragment``}
    order by d.position, d.id limit ${limit + 1}`
  const [count] = await tx.named('specs.demands.count')<{ n: number }>`
    select count(*)::int as n from demands d
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${projectId}
    where d.org_id = ${tx.orgId} and d.list_id = ${listId} ${where}`
  const items = rows.slice(0, limit)
  return { items: await demandsJson(tx, projectId, items), total: count?.n ?? 0, nextCursor: rows.length > limit ? cursorOf(items.at(-1)!) : null }
}

/** Every listed demand of a list, in the order of the source. */
export async function allDemands(tx: OrgTx, { id: listId, projectId }: ListOf): Promise<Demand[]> {
  return demandsJson(tx, projectId, await tx.named('specs.demands.all')<DemandRow>`${DEMANDS(tx, projectId)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} and d.status = 'listed' order by d.position, d.id`)
}

/** Demands of a list by id, locked until the end of the transaction. */
export async function lockDemands(tx: OrgTx, { id: listId, projectId }: ListOf, ids: readonly string[]): Promise<DemandRow[]> {
  const wanted = uuids(ids)
  // locked first, then read: a statement that waited for the lock reads the answer beside it as it was before the wait
  await tx.named('specs.demands.lock')`select id from demands where org_id = ${tx.orgId} and list_id = ${listId} and id = any(${wanted}::uuid[]) order by position, id for update`
  return tx.named('specs.demands.locked')<DemandRow>`${DEMANDS(tx, projectId)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} and d.id = any(${wanted}::uuid[]) order by d.position, d.id`
}

/** Demands of a list by id, in the order of the source. */
export async function readDemands(tx: OrgTx, { id: listId, projectId }: ListOf, ids: readonly string[]): Promise<DemandRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.demands.by_id')<DemandRow>`${DEMANDS(tx, projectId)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} and d.id = any(${uuids(ids)}::uuid[]) order by d.position, d.id`
}

export async function requireDemand(tx: OrgTx, list: ListOf, demandId: string): Promise<DemandRow> {
  const [row] = await lockDemands(tx, list, [demandId])
  if (!row) throw new ApiError('not_found')
  return row
}
