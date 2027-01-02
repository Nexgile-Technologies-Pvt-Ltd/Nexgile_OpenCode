/** NXT-1: the rows of the lists, their entries, what an organisation allows and the people's own accounts (docs/specs/outside-actions.md). Nothing here calls another system. */
import type { OrgTx } from '@nexgile/db'
import type { OutsideActionKind, OutsideActionReason, OutsideActionState, OutsideContent, OutsideListFrom, OutsideListState, OutsideSource } from '@nexgile/platform-client'
import type { TargetThere } from './content.ts'

export interface ListRow {
  id: string
  projectId: string
  from: OutsideListFrom
  title: string
  ask: string | null
  fileId: string | null
  runId: string | null
  itemKey: string | null
  pointId: string | null
  pointNumber: number | null
  chatId: string | null
  state: OutsideListState
  problem: string | null
  jobId: string | null
  rest: Array<{ words: string; why: string }>
  askedBy: string | null
  askedByName: string | null
  createdAt: Date
}
export interface SourceThere {
  from: OutsideSource
  name: string
  second?: number | null
  heading?: string | null
  fileId?: string | null
  url?: string | null
}
export interface ActionRow {
  id: string
  projectId: string
  listId: string
  position: number
  kind: OutsideActionKind
  connectionId: string | null
  system: string
  target: TargetThere
  content: OutsideContent
  /** What stands there, as it was last read: what `content` changes of it. */
  base: Partial<OutsideContent>
  short: string
  why: string
  quote: string | null
  source: SourceThere
  ifNothing: string | null
  askedThere: boolean
  state: OutsideActionState
  reason: OutsideActionReason | null
  words: string | null
  version: number
  changedBy: string | null
  changedByName: string | null
  changedAt: Date | null
  approvedBy: string | null
  approvedByName: string | null
  approvedAt: Date | null
  approvedVersion: number | null
  approvedDigest: string | null
  accountName: string | null
  attemptAt: Date | null
  looks: number
  lookAt: Date | null
  doneAt: Date | null
  result: { key: string | null; url: string | null; isAsSeen: boolean | null } | null
  /** What stood there before it was written over, and the ids of what looked the same before. */
  before: { title?: string; text?: string; status?: { id: string; name: string }; same?: string[] } | null
  backBy: string | null
  backByName: string | null
  backAt: Date | null
  createdAt: Date
}
export interface AccountRow {
  id: string
  connectionId: string
  userId: string
  credential: Uint8Array
  accountId: string
  accountName: string
  expiresAt: Date | null
  endedAt: Date | null
  addedAt: Date
}

/** Times to the millisecond, which is what a `Date` holds. */
export const nowOf = (now: number): Date => new Date(Math.floor(now))
const idList = (ids: readonly string[]) => `{${ids.join(',')}}`

// ── lists ────────────────────────────────────────────────────────────────────

const listColumns = (tx: OrgTx) => tx.fragment`
  l.id, l.project_id as "projectId", l.made_from as "from", l.title, l.ask, l.file_id as "fileId", l.run_id as "runId", p.key || '-' || w.number as "itemKey", l.point_id as "pointId", o.number as "pointNumber",
  l.chat_id as "chatId", l.state, l.problem, l.agent_job_id as "jobId", l.rest, l.asked_by as "askedBy", left(u.display_name, 200) as "askedByName", l.created_at as "createdAt"
  from outside_action_lists l join spec_projects p on p.org_id = l.org_id and p.id = l.project_id
  left join work_item_runs r on r.org_id = l.org_id and r.id = l.run_id left join work_items w on w.org_id = r.org_id and w.id = r.work_item_id
  left join open_points o on o.org_id = l.org_id and o.id = l.point_id left join users u on u.id = l.asked_by`

export async function findList(tx: OrgTx, projectId: string, listId: string): Promise<ListRow | null> {
  const [row] = await tx.named('specs.outside_actions.list')<ListRow>`select ${listColumns(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.id = ${listId}`
  return row ?? null
}
/** Its row lock, which everything takes that writes into the list. */
export async function lockList(tx: OrgTx, listId: string): Promise<boolean> {
  return (await tx.named('specs.outside_actions.lock_list')`select 1 from outside_action_lists where org_id = ${tx.orgId} and id = ${listId} for update`).length > 0
}
export async function listOfJob(tx: OrgTx, jobId: string): Promise<ListRow | null> {
  const [row] = await tx.named('specs.outside_actions.list_of_job')<ListRow>`select ${listColumns(tx)} where l.org_id = ${tx.orgId} and l.agent_job_id = ${jobId}`
  return row ?? null
}
/** The list that was made from the same thing before. */
export async function listFrom(tx: OrgTx, projectId: string, of: { fileId?: string; runId?: string; pointId?: string }): Promise<ListRow | null> {
  const [row] = await tx.named('specs.outside_actions.list_from')<ListRow>`
    select ${listColumns(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      and (l.file_id = ${of.fileId ?? null}::uuid or l.run_id = ${of.runId ?? null}::uuid or l.point_id = ${of.pointId ?? null}::uuid) order by l.created_at desc, l.id desc limit 1`
  return row ?? null
}
/** The newest first; `before`: what is older than this list. A list goes with the file that it was made from: then the time in its id says when it was made (#2538). */
export async function listsOf(tx: OrgTx, projectId: string, before: string | null, limit: number): Promise<ListRow[]> {
  const made = before === null ? null : Number.parseInt(before.replaceAll('-', '').slice(0, 12), 16)
  return tx.named('specs.outside_actions.lists')<ListRow>`
    select ${listColumns(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      and (${before}::uuid is null or (l.created_at, l.id) < (coalesce((select b.created_at from outside_action_lists b where b.org_id = ${tx.orgId} and b.project_id = ${projectId} and b.id = ${before}::uuid),
        to_timestamp(${made}::float8 / 1000)), ${before}::uuid))
    order by l.created_at desc, l.id desc limit ${limit}`
}
export async function insertList(tx: OrgTx, l: Pick<ListRow, 'id' | 'projectId' | 'from' | 'title' | 'ask' | 'fileId' | 'runId' | 'pointId' | 'chatId' | 'askedBy'>, now: Date): Promise<void> {
  await tx.named('specs.outside_actions.insert_list')`
    insert into outside_action_lists (id, org_id, project_id, made_from, title, ask, file_id, run_id, point_id, chat_id, state, asked_by, created_at, updated_at)
    values (${l.id}, ${tx.orgId}, ${l.projectId}, ${l.from}, ${l.title}, ${l.ask}, ${l.fileId}, ${l.runId}, ${l.pointId}, ${l.chatId}, 'looking', ${l.askedBy}, ${now}, ${now})`
}
export async function updateList(tx: OrgTx, id: string, l: { state: OutsideListState; problem: string | null; jobId: string | null; rest?: ListRow['rest']; askedBy?: string }, now: Date): Promise<void> {
  await tx.named('specs.outside_actions.update_list')`
    update outside_action_lists set state = ${l.state}, problem = ${l.problem}, agent_job_id = ${l.jobId}, rest = coalesce(${l.rest ? JSON.stringify(l.rest) : null}::text::jsonb, rest), asked_by = coalesce(${l.askedBy ?? null}::uuid, asked_by), updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${id}`
}

export interface Counts {
  entries: number
  waiting: number
  working: number
  done: number
  notDone: number
  leftOut: number
}
/** The copies of pages that entries of these lists name. */
export async function pagesOfLists(tx: OrgTx, listIds: readonly string[]): Promise<string[]> {
  if (listIds.length === 0) return []
  return (await tx.named('specs.outside_actions.pages_of_lists')<{ id: string }>`
    select distinct f.id from outside_actions a cross join lateral (values (a.target ->> 'fileId'), (a.source ->> 'fileId')) as f (id) where a.org_id = ${tx.orgId} and a.list_id = any(${idList(listIds)}::uuid[]) and f.id is not null`).map((r) => r.id)
}
/** `without`: entries that name one of these files are not counted. */
export async function countsOf(tx: OrgTx, listIds: readonly string[], without: readonly string[] = []): Promise<Map<string, Counts>> {
  if (listIds.length === 0) return new Map()
  const rows = await tx.named('specs.outside_actions.counts')<Counts & { listId: string }>`
    select list_id as "listId", count(*)::int as entries, count(*) filter (where state = 'waiting')::int as waiting, count(*) filter (where state in ('approved', 'doing', 'going_back'))::int as working,
      count(*) filter (where state in ('done', 'back'))::int as done, count(*) filter (where state in ('failed', 'unsure'))::int as "notDone", count(*) filter (where state = 'left_out')::int as "leftOut"
    from outside_actions where org_id = ${tx.orgId} and list_id = any(${idList(listIds)}::uuid[])
      and (cardinality(${idList(without)}::text[]) = 0 or not (coalesce(target ->> 'fileId', '') = any(${idList(without)}::text[]) or coalesce(source ->> 'fileId', '') = any(${idList(without)}::text[]))) group by list_id`
  return new Map(rows.map(({ listId, ...counts }) => [listId, counts]))
}

// ── entries ──────────────────────────────────────────────────────────────────

const actionColumns = (tx: OrgTx) => tx.fragment`
  a.id, a.project_id as "projectId", a.list_id as "listId", a.position, a.kind, a.connection_id as "connectionId", a.system, a.target, a.content, a.base, a.short, a.why, a.quote, a.source,
  a.if_nothing as "ifNothing", a.asked_there as "askedThere", a.state, a.reason, a.words, a.version, a.changed_by as "changedBy", left(c.display_name, 200) as "changedByName", a.changed_at as "changedAt",
  a.approved_by as "approvedBy", left(y.display_name, 200) as "approvedByName", a.approved_at as "approvedAt", a.approved_version as "approvedVersion", encode(a.approved_digest, 'hex') as "approvedDigest",
  a.account_name as "accountName", a.attempt_at as "attemptAt", a.looks, a.look_at as "lookAt", a.done_at as "doneAt", a.result, a.before, a.back_by as "backBy", left(b.display_name, 200) as "backByName", a.back_at as "backAt",
  a.created_at as "createdAt"
  from outside_actions a left join users c on c.id = a.changed_by left join users y on y.id = a.approved_by left join users b on b.id = a.back_by`

export async function actionsOf(tx: OrgTx, listId: string): Promise<ActionRow[]> {
  return tx.named('specs.outside_actions.entries')<ActionRow>`select ${actionColumns(tx)} where a.org_id = ${tx.orgId} and a.list_id = ${listId} order by a.position`
}
export async function findActions(tx: OrgTx, listId: string, ids: readonly string[]): Promise<ActionRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.outside_actions.some')<ActionRow>`select ${actionColumns(tx)} where a.org_id = ${tx.orgId} and a.list_id = ${listId} and a.id = any(${idList(ids)}::uuid[]) order by a.position`
}
/** One, with its row lock: of two that write into it the second waits, and reads what the first wrote. */
export async function lockAction(tx: OrgTx, id: string): Promise<ActionRow | null> {
  await tx.named('specs.outside_actions.lock')`select 1 from outside_actions where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('specs.outside_actions.one')<ActionRow>`select ${actionColumns(tx)} where a.org_id = ${tx.orgId} and a.id = ${id}`
  return row ?? null
}

export type NewAction = Pick<ActionRow, 'kind' | 'connectionId' | 'system' | 'target' | 'content' | 'base' | 'short' | 'why' | 'quote' | 'source' | 'ifNothing' | 'askedThere'>
export async function insertActions(tx: OrgTx, list: Pick<ListRow, 'id' | 'projectId'>, from: number, rows: readonly NewAction[], now: Date): Promise<void> {
  if (rows.length === 0) return
  const given = rows.map((r, i) => ({ id: Bun.randomUUIDv7(), position: from + i, kind: r.kind, connection_id: r.connectionId, system: r.system, target: r.target, content: r.content, base: r.base, short: r.short, why: r.why, quote: r.quote, source: r.source, if_nothing: r.ifNothing, asked_there: r.askedThere }))
  await tx.named('specs.outside_actions.insert')`
    insert into outside_actions (id, org_id, project_id, list_id, position, kind, connection_id, system, target, content, base, short, why, quote, source, if_nothing, asked_there, state, created_at, updated_at)
    select g.id, ${tx.orgId}, ${list.projectId}, ${list.id}, g.position, g.kind, g.connection_id, g.system, g.target, g.content, g.base, g.short, g.why, g.quote, g.source, g.if_nothing, g.asked_there, 'waiting', ${now}, ${now}
    from jsonb_to_recordset(${JSON.stringify(given)}::text::jsonb) as g (id uuid, position int, kind text, connection_id uuid, system text, target jsonb, content jsonb, base jsonb, short text, why text, quote text, source jsonb, if_nothing text, asked_there boolean)`
}

/** Writes an entry as it is in `a`; the caller holds its lock. */
export async function writeAction(tx: OrgTx, a: ActionRow, now: Date): Promise<void> {
  const json = (value: unknown) => (value === null ? null : JSON.stringify(value))
  await tx.named('specs.outside_actions.write')`
    update outside_actions set connection_id = ${a.connectionId}, system = ${a.system}, target = ${json(a.target)}::text::jsonb, content = ${json(a.content)}::text::jsonb, base = ${json(a.base)}::text::jsonb, state = ${a.state}, reason = ${a.reason}, words = ${a.words},
      version = ${a.version}, changed_by = ${a.changedBy}, changed_at = ${a.changedAt}, approved_by = ${a.approvedBy}, approved_at = ${a.approvedAt}, approved_version = ${a.approvedVersion},
      approved_digest = decode(${a.approvedDigest}::text, 'hex'), account_name = ${a.accountName}, attempt_at = ${a.attemptAt}, looks = ${a.looks}, look_at = ${a.lookAt}, done_at = ${a.doneAt},
      result = ${json(a.result)}::text::jsonb, before = ${json(a.before)}::text::jsonb, back_by = ${a.backBy}, back_at = ${a.backAt}, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${a.id}`
}
/** Leaves entries out that wait, or brings them back; answers how many. */
export async function leaveOut(tx: OrgTx, listId: string, ids: readonly string[], out: boolean, now: Date): Promise<number> {
  const rows = await tx.named('specs.outside_actions.leave_out')`
    update outside_actions set state = ${out ? 'left_out' : 'waiting'}, updated_at = ${now}
    where org_id = ${tx.orgId} and list_id = ${listId} and id = any(${idList(ids)}::uuid[]) and state = ${out ? 'waiting' : 'left_out'} returning 1`
  return rows.length
}

// ── what an organisation allows ──────────────────────────────────────────────

export interface KindRow {
  kind: OutsideActionKind
  allowedBy: string | null
  allowedByName: string | null
  allowedAt: Date
}
export async function kindRows(tx: OrgTx): Promise<KindRow[]> {
  return tx.named('specs.outside_actions.kinds')<KindRow>`
    select k.kind, k.allowed_by as "allowedBy", left(u.display_name, 200) as "allowedByName", k.allowed_at as "allowedAt" from outside_action_kinds k left join users u on u.id = k.allowed_by where k.org_id = ${tx.orgId}`
}
export async function setKinds(tx: OrgTx, kinds: readonly OutsideActionKind[], by: string, now: Date): Promise<void> {
  const list = kinds.join(',')
  await tx.named('specs.outside_actions.kinds_less')`delete from outside_action_kinds where org_id = ${tx.orgId} and kind <> all(string_to_array(${list}, ','))`
  await tx.named('specs.outside_actions.kinds_more')`
    insert into outside_action_kinds (org_id, kind, allowed_by, allowed_at) select ${tx.orgId}, k, ${by}, ${now} from unnest(string_to_array(${list}, ',')) as k where k <> '' on conflict (org_id, kind) do nothing`
}

// ── a person's own accounts ──────────────────────────────────────────────────

const accountColumns = (tx: OrgTx) => tx.fragment`
  id, connection_id as "connectionId", user_id as "userId", credential_encrypted as credential, account_id as "accountId", account_name as "accountName", expires_at as "expiresAt", ended_at as "endedAt", added_at as "addedAt" from outside_action_accounts`
export async function accountsOfPerson(tx: OrgTx, userId: string): Promise<AccountRow[]> {
  return tx.named('specs.outside_actions.accounts')<AccountRow>`select ${accountColumns(tx)} where org_id = ${tx.orgId} and user_id = ${userId}`
}
export async function accountOf(tx: OrgTx, connectionId: string, userId: string): Promise<AccountRow | null> {
  const [row] = await tx.named('specs.outside_actions.account')<AccountRow>`select ${accountColumns(tx)} where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId}`
  return row ?? null
}
/** Whose this account of the other system is here, when it is somebody else's. */
export async function otherOwner(tx: OrgTx, connectionId: string, accountId: string, userId: string): Promise<boolean> {
  const rows = await tx.named('specs.outside_actions.account_owner')`
    select 1 from outside_action_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId} and account_id = ${accountId} and user_id <> ${userId}
    union all select 1 from tracker_people t join knowledge_connections c on c.org_id = t.org_id and c.id = ${connectionId} and t.address = c.config ->> 'address' where t.org_id = ${tx.orgId} and t.account_id = ${accountId} and t.user_id <> ${userId}`
  return rows.length > 0
}
/** Instead of the one before. The id is a new one: the credential is sealed with it. */
export async function keepAccount(tx: OrgTx, a: Omit<AccountRow, 'endedAt'>): Promise<void> {
  await dropAccount(tx, a.connectionId, a.userId)
  await tx.named('specs.outside_actions.keep_account')`
    insert into outside_action_accounts (org_id, id, connection_id, user_id, credential_encrypted, account_id, account_name, expires_at, added_at)
    values (${tx.orgId}, ${a.id}, ${a.connectionId}, ${a.userId}, ${a.credential}, ${a.accountId}, ${a.accountName}, ${a.expiresAt}, ${a.addedAt})`
}
export async function dropAccount(tx: OrgTx, connectionId: string, userId: string): Promise<boolean> {
  return (await tx.named('specs.outside_actions.drop_account')`delete from outside_action_accounts where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} returning 1`).length > 0
}
/** The other system does not take it any more; one that was given anew meanwhile stays. */
export async function endAccount(tx: OrgTx, id: string, now: Date): Promise<void> {
  await tx.named('specs.outside_actions.end_account')`update outside_action_accounts set ended_at = ${now} where org_id = ${tx.orgId} and id = ${id} and ended_at is null`
}
