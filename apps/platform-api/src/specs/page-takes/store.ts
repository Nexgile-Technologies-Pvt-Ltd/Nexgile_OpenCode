/** The rows of `page_takes` and `page_take_pages` (migration `page_takes`), and a press as people see it. */
import type { OrgTx } from '@nexgile/db'
import { PAGE_TAKE_LIMITS, VERSION_LIMITS, type AgentChatApplied, type AgentChatDocumentType, type FindingKind, type PageStaysReason, type PageTake, type PageTakePage, type PageTakeState, type TakenPageState } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'

/** How long a press can be taken back. */
export const UNDO_MS = PAGE_TAKE_LIMITS.undoHours * 3_600_000
/** How long a page says that it was taken back, also in another tab. */
const TOLD_MS = 10 * 60_000

export interface TakeRow {
  id: string
  projectId: string
  takenBy: string | null
  /** The person takes the pages along with their flags. */
  withFlags: boolean
  state: PageTakeState
  createdAt: Date
  workedAt: Date
  doneAt: Date | null
}

/** What was there before a page and belongs to it now: a feature that was at the top of the tree, or a design that was of no feature. */
export interface Drawn {
  id: string
  what: 'child' | 'design'
  position: string | null
}

export interface TakePageRow {
  id: string
  takeId: string
  messageId: string | null
  proposalId: string
  documentType: AgentChatDocumentType
  title: string
  /** The page was there: words of it are changed, by these suggestions. */
  isChange: boolean
  suggestionIds: string[]
  /** The press made them, so they go with it. */
  byPress: boolean
  state: TakenPageState
  problem: PageTakePage['problem']
  flag: { kind: FindingKind; text: string } | null
  stays: PageStaysReason[]
  documentId: string | null
  specId: string | null
  revision: number | null
  folders: string[]
  drawn: Drawn[]
  takenAt: Date | null
  settledAt: Date | null
}

const TAKE = (tx: OrgTx) => tx.fragment`t.id, t.project_id as "projectId", t.taken_by as "takenBy", t.with_flags as "withFlags", t.state, t.created_at as "createdAt", t.worked_at as "workedAt", t.done_at as "doneAt"`
const PAGE = (tx: OrgTx) => tx.fragment`
  p.id, p.take_id as "takeId", p.message_id as "messageId", p.proposal_id as "proposalId", p.document_type as "documentType", p.title, p.is_change as "isChange", p.suggestion_ids as "suggestionIds", p.by_press as "byPress", p.state, p.problem, p.flag, p.stays, p.document_id as "documentId",
  p.spec_id as "specId", p.revision::float8 as revision, p.folders, p.drawn, p.taken_at as "takenAt", p.settled_at as "settledAt"`

export async function readTake(tx: OrgTx, id: string, { lock = false }: { lock?: boolean } = {}): Promise<TakeRow | null> {
  const [row] = await tx.named('specs.page_takes.read')<TakeRow>`select ${TAKE(tx)} from page_takes t where t.org_id = ${tx.orgId} and t.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** Where somebody pressed. `sentIn`: on the pages of this project that were sent to them. */
export type TakeOf = { chatId: string } | { runId: string } | { sentIn: string }

/** The newest press of this person there that they may still want to see or take back. */
export async function lastTake(tx: OrgTx, userId: string, of: TakeOf, now: Date): Promise<TakeRow | null> {
  const where = 'chatId' in of ? tx.fragment`t.chat_id = ${of.chatId}` : 'runId' in of ? tx.fragment`t.run_id = ${of.runId}` : tx.fragment`t.is_sent and t.project_id = ${of.sentIn}`
  const [row] = await tx.named('specs.page_takes.last')<TakeRow>`
    select ${TAKE(tx)} from page_takes t where t.org_id = ${tx.orgId} and ${where} and t.taken_by = ${userId}
      and (t.done_at is null or t.done_at > ${new Date(now.getTime() - UNDO_MS)}) and (t.undone_at is null or t.undone_at > ${new Date(now.getTime() - TOLD_MS)}) order by t.created_at desc, t.id desc limit 1`
  return row ?? null
}

export async function readTakePages(tx: OrgTx, takeId: string): Promise<TakePageRow[]> {
  return tx.named('specs.page_takes.pages')<TakePageRow>`select ${PAGE(tx)} from page_take_pages p where p.org_id = ${tx.orgId} and p.take_id = ${takeId} order by p.position`
}

/** The next one that has to be made (the first that waits), or taken back (the last that is there: a page goes before the one that it is under). */
export async function nextPage(tx: OrgTx, takeId: string, state: 'waiting' | 'taken'): Promise<TakePageRow | null> {
  const [row] = await tx.named('specs.page_takes.next')<TakePageRow>`
    select ${PAGE(tx)} from page_take_pages p where p.org_id = ${tx.orgId} and p.take_id = ${takeId} and p.state = ${state}
    order by case when ${state} = 'waiting' then p.position else -p.position end limit 1`
  return row ?? null
}

/** How long a server has a change for itself without a word of it. */
export const HELD_MS = 60_000

/** Has a change for this server alone for a while. `busy`: another one is at it. Null: it is done. */
export async function claimPage(tx: OrgTx, id: string, state: TakenPageState, me: string, now: Date): Promise<TakePageRow | 'busy' | null> {
  const page = await holdPage(tx, id, state)
  if (!page) return null
  const mine = await tx.named('specs.page_takes.claim')`
    update page_take_pages set held_by = ${me}, held_until = ${new Date(now.getTime() + HELD_MS)} where org_id = ${tx.orgId} and id = ${id} and (held_by is null or held_by = ${me} or held_until < ${now}) returning id`
  return mine.length === 0 ? 'busy' : page
}

export async function letGoOfPage(tx: OrgTx, id: string, me: string): Promise<void> {
  await tx.named('specs.page_takes.let_go')`update page_take_pages set held_by = null, held_until = null where org_id = ${tx.orgId} and id = ${id} and held_by = ${me}`
}

/** The page with its row held; null when another server did it meanwhile. */
export async function holdPage(tx: OrgTx, id: string, state: TakenPageState): Promise<TakePageRow | null> {
  const [row] = await tx.named('specs.page_takes.hold')<TakePageRow>`select ${PAGE(tx)} from page_take_pages p where p.org_id = ${tx.orgId} and p.id = ${id} and p.state = ${state} for update`
  return row ?? null
}

export async function pageTaken(tx: OrgTx, page: TakePageRow, made: { documentId: string; specId: string | null; revision: number | null; folders: readonly string[]; drawn: readonly Drawn[]; isHeard?: boolean }, now: Date): Promise<void> {
  await tx.named('specs.page_takes.taken')`
    update page_take_pages set state = 'taken', problem = null, flag = null, document_id = ${made.documentId}, spec_id = ${made.specId}, revision = ${made.revision}, folders = ${uuidArray(made.folders)}::uuid[],
      drawn = ${JSON.stringify(made.drawn)}::text::jsonb, taken_at = greatest(${now}::timestamptz, clock_timestamp()), settled_at = ${made.isHeard ? now : null}
    where org_id = ${tx.orgId} and id = ${page.id}`
  await touchTake(tx, page.takeId, now)
}

/** The search and the counts know the page. */
export async function pageSettled(tx: OrgTx, id: string, now: Date): Promise<void> {
  await tx.named('specs.page_takes.settled')`update page_take_pages set settled_at = ${now} where org_id = ${tx.orgId} and id = ${id} and settled_at is null`
}

/** It is not made: it got a flag, or it cannot be. One that another server made meanwhile stays made. */
export async function pageLeft(tx: OrgTx, page: Pick<TakePageRow, 'id' | 'takeId'>, why: { flag: NonNullable<TakePageRow['flag']> } | { problem: NonNullable<TakePageRow['problem']> }, now: Date): Promise<void> {
  const [state, flag, problem] = 'flag' in why ? ['flagged', why.flag, null] : ['failed', null, why.problem]
  await tx.named('specs.page_takes.left')`
    update page_take_pages set state = ${state}, flag = ${flag === null ? null : JSON.stringify(flag)}::text::jsonb, problem = ${problem === null ? null : JSON.stringify(problem)}::text::jsonb
    where org_id = ${tx.orgId} and id = ${page.id} and state = 'waiting'`
  await touchTake(tx, page.takeId, now)
}

export async function pageBack(tx: OrgTx, page: Pick<TakePageRow, 'id' | 'takeId'>, stays: readonly PageStaysReason[], now: Date): Promise<void> {
  await tx.named('specs.page_takes.back')`
    update page_take_pages set state = ${stays.length > 0 ? 'stays' : 'back'}, stays = array(select jsonb_array_elements_text((${{ v: stays }}::jsonb) -> 'v')), back_at = ${stays.length > 0 ? null : now}
    where org_id = ${tx.orgId} and id = ${page.id}`
  await touchTake(tx, page.takeId, now)
}

/** The server got on with it. */
export async function touchTake(tx: OrgTx, id: string, now: Date): Promise<void> {
  await tx.named('specs.page_takes.touch')`update page_takes set worked_at = greatest(worked_at, ${now}) where org_id = ${tx.orgId} and id = ${id}`
}

/** Always later than before, also by a clock that is behind: `changedAt` of an answer says which of two is the newer one. */
export async function setTakeState(tx: OrgTx, id: string, state: PageTakeState, now: Date): Promise<void> {
  await tx.named('specs.page_takes.state')`
    update page_takes set state = ${state}, worked_at = greatest(${now}::timestamptz, worked_at + interval '1 millisecond'),
      done_at = case when ${state} = 'working' then null when ${state} = 'done' then ${now}::timestamptz else done_at end, undone_at = case when ${state} = 'undone' then ${now}::timestamptz end
    where org_id = ${tx.orgId} and id = ${id}`
}

type Place = NonNullable<AgentChatApplied['created']>

/** Where the documents are now, those that are still there. */
async function placesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Omit<Place, 'type'> & { title: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.page_takes.places')<Omit<Place, 'type'> & { title: string }>`
    select d.id, d.spec_id as "specId", s.slug as "specSlug", d.name, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return new Map(rows.map((r) => [r.id, r]))
}

/** What the pages hold together: criteria, and the files of the code that their rules rest on, each once. */
async function heldBy(tx: OrgTx, ids: readonly string[]): Promise<{ criteria: number; files: number }> {
  if (ids.length === 0) return { criteria: 0, files: 0 }
  const [row] = await tx.named('specs.page_takes.holds')<{ criteria: number; files: number }>`
    select (select coalesce(sum(criterion_count), 0)::int from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])) as criteria,
      (select count(distinct (c.repository, c.path))::int from requirement_sources r join requirement_source_code c on c.org_id = r.org_id and c.source_id = r.id
       where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray(ids)}::uuid[]) and r.kind = 'code' and r.removed_at is null) as files`
  return row!
}

export async function takeJson(tx: OrgTx, take: TakeRow, now: Date): Promise<PageTake> {
  const rows = await readTakePages(tx, take.id)
  const there = rows.filter((p) => p.state === 'taken' || p.state === 'stays')
  const places = await placesOf(tx, there.flatMap((p) => p.documentId ?? []))
  const counts = { waiting: 0, taken: 0, flagged: 0, failed: 0, back: 0, stays: 0 }
  for (const p of rows) counts[p.state]++
  const shown = there.filter((p) => !p.isChange && p.documentId !== null && places.has(p.documentId))
  const until = take.doneAt === null ? null : new Date(take.doneAt.getTime() + UNDO_MS)
  return {
    id: take.id,
    projectId: take.projectId,
    state: take.state,
    changedAt: take.workedAt.toISOString(),
    readAt: new Date().toISOString(),
    startedAt: take.createdAt.toISOString(),
    doneAt: take.doneAt?.toISOString() ?? null,
    undoUntil: take.state === 'done' && counts.taken > 0 && until !== null && until > now ? until.toISOString() : null,
    counts,
    holds: { ...(await heldBy(tx, shown.map((p) => p.documentId!))), designs: shown.filter((p) => p.documentType === 'system_design').length },
    pages: rows.map((p) => {
      const place = p.documentId === null || !there.includes(p) ? undefined : places.get(p.documentId)
      const { title, ...at } = place ?? { title: p.title }
      return { messageId: p.messageId, proposalId: p.proposalId, documentType: p.documentType, title, isChange: p.isChange, state: p.state, problem: p.problem, flag: p.flag, created: place ? ({ type: p.documentType, ...at } as Place) : null, stays: p.stays }
    }),
  }
}

/** After a chat or a page was deleted for good: what a press still says of a page that nothing leads to any more, its title and its flag, goes too. */
export async function forgetTakenPages(tx: OrgTx): Promise<void> {
  await tx.named('specs.page_takes.forget')`delete from page_take_pages where org_id = ${tx.orgId} and message_id is null and document_id is null`
}

/**
 * For the history of a page (`v`, the version that its text came with): with how many others one press took it over, and the names of the first
 * of them. Only pages that are still there, and that the reader may see. Null when it came alone.
 */
export const TAKEN_WITH = (tx: OrgTx) => tx.fragment`
  case when v.revision is null and v.created_by is not null and 'agent' = any(v.sources) then (
    select jsonb_build_object('others', count(*)::int, 'names', to_jsonb((array_agg(coalesce(os.title, od.title) order by o.position))[1:${VERSION_LIMITS.takenWithNames}]))
    from page_take_pages p join page_take_pages o on o.org_id = p.org_id and o.take_id = p.take_id and o.id <> p.id and o.state in ('taken', 'stays') and not o.is_change
      join spec_documents od on od.org_id = o.org_id and od.id = o.document_id and od.deleted_at is null left join specs os on os.org_id = od.org_id and os.id = od.spec_id
    where p.org_id = v.org_id and p.document_id = v.document_id and p.state in ('taken', 'stays') and not p.is_change and os.deleted_at is null having count(*) > 0
  ) end`
