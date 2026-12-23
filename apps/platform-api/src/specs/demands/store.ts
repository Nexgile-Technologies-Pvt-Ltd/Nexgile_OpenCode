/**
 * The lists of demands of a project and what they hold (SCP-1): rows, queries and the answers of the API. What changes
 * them is in `lists.ts` (a list and the versions of its source), `finds.ts` (what somebody found in a section) and
 * `answers.ts` (decisions and answers).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { Demand, DemandList, DemandListKind, DemandPage, DemandQuery, DemandSection, DemandState } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'

export interface ListRow {
  id: string
  projectId: string
  name: string
  kind: DemandListKind
  edition: number
  editionStartedAt: Date
  comparedAt: Date | null
  sameCount: number
  revision: number
  createdAt: Date
  updatedAt: Date
}

const LIST_COLUMNS = (tx: OrgTx) =>
  tx.fragment`l.id, l.project_id as "projectId", l.name, l.kind, l.edition, l.edition_started_at as "editionStartedAt", l.compared_at as "comparedAt",
    l.same_count as "sameCount", l.revision, l.created_at as "createdAt", l.updated_at as "updatedAt"`

/** A list of the project, or null; `forUpdate` keeps others from changing what it holds until the end of the transaction. */
export async function findList(tx: OrgTx, projectId: string, listId: string, forUpdate = false): Promise<ListRow | null> {
  const [row] = forUpdate
    ? await tx.named('specs.demands.list_lock')<ListRow>`select ${LIST_COLUMNS(tx)} from demand_lists l where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.id = ${listId} for update of l`
    : await tx.named('specs.demands.list_get')<ListRow>`select ${LIST_COLUMNS(tx)} from demand_lists l where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.id = ${listId}`
  return row ?? null
}

export async function requireList(tx: OrgTx, projectId: string, listId: string, forUpdate = false): Promise<ListRow> {
  const list = await findList(tx, projectId, listId, forUpdate)
  if (!list) throw new ApiError('not_found')
  return list
}

/** The project's newest list with a section nobody read, for an agent that is not told which one. */
export async function newestUnread(tx: OrgTx, projectId: string): Promise<ListRow | null> {
  const [row] = await tx.named('specs.demands.newest_unread')<ListRow>`
    select ${LIST_COLUMNS(tx)} from demand_lists l where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      and exists (select 1 from demand_sections s where s.org_id = l.org_id and s.list_id = l.id and s.edition = l.edition and s.read_at is null)
    order by l.edition_started_at desc, l.id desc limit 1`
  return row ?? null
}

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
}

/** The lists of a project (or one of them) as the API answers them, the newest first. File names only for who may open them. */
export async function listJson(tx: OrgTx, userId: string, projectId: string, listId?: string): Promise<DemandList[]> {
  const only = listId === undefined ? tx.fragment`` : tx.fragment`and l.id = ${listId}`
  const lists = await tx.named('specs.demands.lists')<ListRow>`
    select ${LIST_COLUMNS(tx)} from demand_lists l where l.org_id = ${tx.orgId} and l.project_id = ${projectId} ${only} order by l.created_at desc, l.id desc`
  if (lists.length === 0) return []
  const sections = await tx.named('specs.demands.section_totals')<SectionTotals>`
    select l.id as "listId", count(s.id)::int as total, count(s.read_at)::int as read, coalesce(sum(s.places), 0)::int as places
    from demand_lists l join demand_sections s on s.org_id = l.org_id and s.list_id = l.id and s.edition = l.edition
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} ${only} group by l.id`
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
      count(*) filter (where d.pending = 'change' or (d.change = 'changed' and d.change_edition = l.edition))::int as changed,
      count(*) filter (where d.pending = 'number' or (d.change = 'renumbered' and d.change_edition = l.edition))::int as renumbered,
      count(*) filter (where l.edition > 1 and (d.pending = 'add' or (d.change = 'new' and d.change_edition = l.edition)))::int as added,
      count(*) filter (where d.pending = 'drop' or (d.change = 'dropped' and d.change_edition = l.edition))::int as dropped
    from demand_lists l join demands d on d.org_id = l.org_id and d.list_id = l.id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = l.project_id
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} ${only} group by l.id`
  const files = await tx.named('specs.demands.files')<{ listId: string; fileId: string; version: number }>`
    select s.list_id as "listId", s.file_id as "fileId", max(s.file_version)::int as version from demand_sections s
    join demand_lists l on l.org_id = s.org_id and l.id = s.list_id and l.edition = s.edition
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} ${only} and s.file_id is not null
    group by s.list_id, s.file_id order by min(s.position)`
  const readable = await readableKnowledgeFiles(tx, userId, files.map((f) => f.fileId))
  const sectionsOf = new Map(sections.map((s) => [s.listId, s]))
  const demandsOf = new Map(demands.map((d) => [d.listId, d]))
  return lists.map((l): DemandList => {
    const s = sectionsOf.get(l.id)
    const d = demandsOf.get(l.id)
    return {
      id: l.id,
      projectId: l.projectId,
      name: l.name,
      kind: l.kind,
      edition: l.edition,
      editionStartedAt: l.editionStartedAt.toISOString(),
      files: files
        .filter((f) => f.listId === l.id)
        .map(({ fileId, version }) => ({ fileId, name: readable.get(fileId)?.name ?? null, version, isNewer: (readable.get(fileId)?.currentVersion ?? version) > version })),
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
      },
      comparison:
        l.edition === 1
          ? null
          : { ready: l.comparedAt !== null, same: l.sameCount, changed: d?.changed ?? 0, renumbered: d?.renumbered ?? 0, added: d?.added ?? 0, dropped: d?.dropped ?? 0 },
      revision: l.revision,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    }
  })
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
  revision: number | null
  answeredAt: Date | null
}

const DEMANDS = (tx: OrgTx) => tx.fragment`
  select d.id, d.list_id as "listId", d.section_id as "sectionId", d.edition, d.position, d.number, d.body, d.kind, d.heading_path as "headingPath", d.file_id as "fileId",
    d.file_version as "fileVersion", d.sheet_row as "row", d.status, d.pending, d.replaces, o.number as "replacesNumber", o.body as "replacesBody", d.change,
    d.change_edition as "changeEdition", d.previous_number as "previousNumber", d.previous_body as "previousBody", d.source, d.updated_at as "updatedAt",
    a.state, a.answer, a.reason, a.owner_user_id as "ownerUserId", (select u.display_name from users u where u.id = a.owner_user_id) as "ownerName",
    a.due_on::text as "dueOn", a.note, a.note_detail as "noteDetail", a.revision, a.updated_at as "answeredAt"
  from demands d
  join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
  left join demands o on o.org_id = d.org_id and o.id = d.replaces
  left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = l.project_id`

export function demandJson(d: DemandRow): Demand {
  const at = d.answeredAt && d.answeredAt > d.updatedAt ? d.answeredAt : d.updatedAt
  return {
    id: d.id,
    listId: d.listId,
    sectionId: d.sectionId,
    number: d.number,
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
    dueOn: d.dueOn,
    note: d.note,
    noteDetail: d.noteDetail,
    revision: d.revision ?? 0,
    updatedAt: at.toISOString(),
  }
}

const cursorOf = (d: DemandRow) => Buffer.from(`${d.position}.${d.id}`, 'utf8').toString('base64url')
function readCursor(cursor: string): { position: number; id: string } {
  const [, position, id] = /^(\d{1,9})\.([0-9a-f-]{36})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8')) ?? []
  if (position === undefined || id === undefined) throw new ApiError('validation_failed', 'This place in the list is not known.', { details: [{ path: 'query.cursor', code: 'custom', message: 'is not a cursor of this list' }] })
  return { position: Number(position), id }
}

const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

/** The conditions of a query on `d` (a demand) and `a` (its answer). */
function conditions(tx: OrgTx, query: Omit<DemandQuery, 'limit' | 'cursor'>): SqlFragment {
  const { view, state, kind, change, sectionId, ownerUserId, q } = query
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
    ${ownerUserId ? tx.fragment`and a.owner_user_id = ${ownerUserId}` : none}
    ${q ? tx.fragment`and (d.body ilike ${like(q)} or d.number ilike ${like(q)} or a.answer ilike ${like(q)})` : none}`
}

/** One page of a list's demands in the order of the source, with how many the query finds in all. */
export async function demandPage(tx: OrgTx, listId: string, { limit, cursor, ...query }: DemandQuery): Promise<DemandPage> {
  const where = conditions(tx, query)
  const after = cursor === undefined ? null : readCursor(cursor)
  const rows = await tx.named('specs.demands.page')<DemandRow>`
    ${DEMANDS(tx)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} ${where}
    ${after ? tx.fragment`and (d.position, d.id) > (${after.position}, ${after.id}::uuid)` : tx.fragment``}
    order by d.position, d.id limit ${limit + 1}`
  const [count] = await tx.named('specs.demands.count')<{ n: number }>`
    select count(*)::int as n from demands d
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = l.project_id
    where d.org_id = ${tx.orgId} and d.list_id = ${listId} ${where}`
  const items = rows.slice(0, limit)
  return { items: items.map(demandJson), total: count?.n ?? 0, nextCursor: rows.length > limit ? cursorOf(items.at(-1)!) : null }
}

/** Demands of a list by id, locked until the end of the transaction. */
export async function lockDemands(tx: OrgTx, listId: string, ids: readonly string[]): Promise<DemandRow[]> {
  const wanted = `{${ids.join(',')}}`
  // locked first, then read: a statement that waited for the lock reads the answer beside it as it was before the wait
  await tx.named('specs.demands.lock')`select id from demands where org_id = ${tx.orgId} and list_id = ${listId} and id = any(${wanted}::uuid[]) order by position, id for update`
  return tx.named('specs.demands.locked')<DemandRow>`${DEMANDS(tx)} where d.org_id = ${tx.orgId} and d.list_id = ${listId} and d.id = any(${wanted}::uuid[]) order by d.position, d.id`
}

export async function requireDemand(tx: OrgTx, listId: string, demandId: string): Promise<DemandRow> {
  const [row] = await lockDemands(tx, listId, [demandId])
  if (!row) throw new ApiError('not_found')
  return row
}
