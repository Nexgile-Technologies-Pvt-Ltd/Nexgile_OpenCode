/**
 * The rows of the shared chats (SHW-4, migration 0754, docs/cloud/share-a-chat.md): every query of the module, in the organisation's transaction
 * (`Db.withOrg`), except the sweep's.
 *
 * Who may read a chat is asked anew each time (`placeOf`): the person themselves or a group they are in now, until the day that was named, and
 * only while whoever shared it with them may work in the workspace. The text of a chat is sealed with the organisation's key.
 */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import {
  mayThere, NOTHING_HIDDEN, placeIn, SHARED_CHAT_LIMITS, type SharedChat, type SharedChatCan, SharedChatEntry, type SharedChatHides, SharedChatNow, type SharedChatPerson, type SharedChatReader, type SharedChatRule,
  type SharedChatTo, type SharedChatWhom, withoutBidiControls, type WorkspaceRole,
} from '@nexgile/platform-client'
import type { RunnerSharedChatTell } from '@nexgile/platform-client/internal'
import { standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import { foldedName } from '../../modules/orgs/store.ts'
import { mayThereRow } from '../../modules/runners/access.ts'
import { uuidArray } from '../../notifications/preferences.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { beginsWith, folded, foldedIn, holdsWords } from '../../text-search/looked-for.ts'

/** The notification of the database when something of a shared chat changed: its id. */
export const SHARED_CHATS_CHANNEL = 'shared_chats'
/** A page that has not asked for so long is closed. */
export const READS_KEPT_MS = 45_000
export const NOW_LABEL = 'shared-chat-now'
export const ENTRY_LABEL = 'shared-chat-entry'
export const WORDS_LABEL = 'shared-chat-words'

export interface Sealing {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

const seal = async (tx: OrgTx, by: Sealing, label: string, id: string, value: unknown): Promise<Uint8Array> => packEncrypted(await by.encryptForOrg(tx, { label, id }, JSON.stringify(value)))
const unseal = async (tx: OrgTx, by: Sealing, label: string, id: string, stored: Uint8Array): Promise<unknown> => JSON.parse(new TextDecoder().decode(await by.decryptForOrg(tx, { label, id }, unpackEncrypted(stored)))) as unknown

export const tellReaders = (tx: OrgTx, ids: string | readonly string[]) => tx.named('shared_chats.notify')`select pg_notify(${SHARED_CHATS_CHANNEL}, id) from unnest(${uuidArray([ids].flat())}::text[]) id`

// ── a shared chat ───────────────────────────────────────────────────────────

export interface SharedChatRow {
  id: string
  workspaceId: string
  chatId: string
  title: string
  hides: SharedChatHides
  revision: number
  n: number
  total: number
  createdAt: Date
}

const columns = (tx: OrgTx) => tx.fragment`s.id, s.workspace_id as "workspaceId", s.chat_id as "chatId", s.title, s.hides, s.revision, s.n::float8 as n, s.total, s.created_at as "createdAt"`
/** Its workspace is there and stays. */
const isThere = (tx: OrgTx) => tx.fragment`w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'`

const find = async (tx: OrgTx, where: SqlFragment, isLocked: boolean): Promise<SharedChatRow | null> => {
  const [row] = await tx.named('shared_chats.find')<SharedChatRow>`
    select ${columns(tx)} from shared_chats s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
    where s.org_id = ${tx.orgId} and ${where} and ${isThere(tx)} ${isLocked ? tx.fragment`for update of s` : tx.fragment``}`
  return row ?? null
}
export const findOne = (tx: OrgTx, id: string, isLocked = false) => find(tx, tx.fragment`s.id = ${id}`, isLocked)
export const findOfChat = (tx: OrgTx, workspaceId: string, chatId: string, isLocked = false) => find(tx, tx.fragment`s.workspace_id = ${workspaceId} and s.chat_id = ${chatId}`, isLocked)

/** One change at a time of what is shared of a workspace, also of its first one. */
export const lockWorkspace = (tx: OrgTx, workspaceId: string) => tx.named('shared_chats.lock')`select pg_advisory_xact_lock(hashtextextended(${`shared_chats:${workspaceId}`}, 0))`

export async function countOfWorkspace(tx: OrgTx, workspaceId: string): Promise<number> {
  const [row] = await tx.named('shared_chats.count')<{ n: number }>`select count(*)::int as n from shared_chats where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
  return row?.n ?? 0
}

export async function insertChat(tx: OrgTx, chat: { id: string; workspaceId: string; chatId: string; title: string; hides: SharedChatHides | undefined; by: string; at: Date }): Promise<void> {
  await tx.named('shared_chats.insert')`
    insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
    values (${chat.id}, ${tx.orgId}, ${chat.workspaceId}, ${chat.chatId}, ${withoutBidiControls(chat.title)}, ${JSON.stringify(chat.hides ?? NOTHING_HIDDEN)}::text::jsonb, ${chat.by}, ${chat.at}, ${chat.at})`
}

export async function countChange(tx: OrgTx, ids: string | readonly string[]): Promise<void> {
  await tx.named('shared_chats.changed')`update shared_chats set revision = revision + 1 where org_id = ${tx.orgId} and id = any(${uuidArray([ids].flat())}::uuid[])`
}

/**
 * Leaves out other things from now on. What is hidden by this is gone from the copy in the same moment, without the workspace: each of these entries
 * becomes one that says that something was left out. What is shown again comes with the runner.
 */
export async function writeHides(tx: OrgTx, by: Sealing, chat: SharedChatRow, hides: SharedChatHides): Promise<void> {
  await tx.named('shared_chats.hides')`update shared_chats set hides = ${JSON.stringify(hides)}::text::jsonb, revision = revision + 1, n = n + 1 where org_id = ${tx.orgId} and id = ${chat.id}`
  const gone = hides.steps.filter((id) => !chat.hides.steps.includes(id))
  const [until] = hides.until && hides.until !== chat.hides.until
    ? await tx.named('shared_chats.hides_until')<{ place: number }>`select place from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chat.id} and entry_id = ${hides.until}`
    : []
  const rows = await tx.named('shared_chats.hides_rows')<{ id: string; entry_id: string }>`
    select id, entry_id from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chat.id}
      and (entry_id in (select jsonb_array_elements_text(${JSON.stringify(gone)}::text::jsonb)) or place <= ${until?.place ?? -1} or (${hides.files && !chat.hides.files} and has_change))`
  for (const row of rows) {
    const entry: SharedChatEntry = { id: row.entry_id, type: 'left_out', at: 0, content: '', why: 'author' }
    // the mark of no entry that a runner sends: it sends the right one with its next call
    await tx.named('shared_chats.hides_row')`
      update shared_chat_entries set body_encrypted = ${await seal(tx, by, ENTRY_LABEL, row.id, entry)}, digest = 'left-out', file_keys = '{}', has_change = false, n = ${chat.n + 1} where org_id = ${tx.orgId} and id = ${row.id}`
  }
}

export type EndedChat = Pick<SharedChatRow, 'id' | 'workspaceId' | 'chatId'>

/** Chats that are not shared any more: their rows go at once, their files with them. Answers those that were shared until now; with a new rule of the organisation that can be thousands. */
export async function deleteChats(tx: OrgTx, objects: { delete(tx: OrgTx, orgId: string, objectId: string): Promise<void> }, ids: readonly string[]): Promise<EndedChat[]> {
  if (ids.length === 0) return []
  const these = uuidArray(ids)
  // always in the same order, so that two who end the same chats do not wait for each other
  const chats = await tx.named('shared_chats.ending')<EndedChat>`
    select id, workspace_id as "workspaceId", chat_id as "chatId" from shared_chats where org_id = ${tx.orgId} and id = any(${these}::uuid[]) order by id for update`
  const files = await tx.named('shared_chats.files_of')<{ objectId: string }>`select object_id as "objectId" from shared_chat_files where org_id = ${tx.orgId} and shared_chat_id = any(${these}::uuid[])`
  await tx.named('shared_chats.delete')`delete from shared_chats where org_id = ${tx.orgId} and id = any(${these}::uuid[])`
  for (const { objectId } of files) await objects.delete(tx, tx.orgId, objectId)
  await tellReaders(tx, chats.map((c) => c.id))
  return chats
}

// ── with whom ───────────────────────────────────────────────────────────────

interface PersonRow {
  id: string
  sharedChatId: string
  userId: string | null
  groupId: string | null
  directoryGroupId: string | null
  name: string | null
  people: number | null
  can: SharedChatCan
  until: Date | null
  givenBy: string
  givenByName: string | null
  givenAt: Date
}

/** Whoever shared it (`p`, of the chat `s`) may work in its workspace, and the day that was named is not over. */
const counts = (tx: OrgTx, at: Date) => tx.fragment`(p.until is null or p.until > ${at}) and exists (
  select 1 from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
  where a.org_id = p.org_id and a.workspace_id = s.workspace_id and a.user_id = p.given_by and ${mayThereRow(tx, 'cowork.threads.start')})`

const isFor = (tx: OrgTx, userId: string | SqlFragment) => tx.fragment`(p.user_id = ${userId}
  or exists (select 1 from org_group_members g where g.org_id = p.org_id and g.group_id = p.group_id and g.user_id = ${userId})
  or exists (select 1 from org_directory_members d join org_directory_people dp on dp.org_id = d.org_id and dp.id = d.person_id
      join memberships dm on dm.org_id = dp.org_id and dm.user_id = dp.user_id
    where d.org_id = p.org_id and d.group_id = p.directory_group_id and dp.user_id = ${userId}))`

/** With whom these chats are shared, first those who were there first. Only what counts now. */
export async function peopleOf(tx: OrgTx, chatIds: readonly string[], at: Date): Promise<Map<string, SharedChatPerson[]>> {
  if (chatIds.length === 0) return new Map()
  const rows = await tx.named('shared_chats.people')<PersonRow>`
    select p.id, p.shared_chat_id as "sharedChatId", p.user_id as "userId", p.group_id as "groupId", p.directory_group_id as "directoryGroupId", p.can, p.until, p.given_by as "givenBy", p.given_at as "givenAt",
      coalesce((select nullif(trim(u.display_name), '') from users u where u.id = p.user_id), (select g.name::text from org_groups g where g.id = p.group_id), (select g.display_name::text from org_directory_groups g where g.id = p.directory_group_id)) as name,
      case when p.group_id is not null then (select count(*)::int from org_group_members g where g.org_id = p.org_id and g.group_id = p.group_id)
        when p.directory_group_id is not null then (select count(distinct dm.user_id)::int from org_directory_members d join org_directory_people dp on dp.org_id = d.org_id and dp.id = d.person_id
          join memberships dm on dm.org_id = dp.org_id and dm.user_id = dp.user_id where d.org_id = p.org_id and d.group_id = p.directory_group_id) end as people,
      (select nullif(trim(u.display_name), '') from users u where u.id = p.given_by) as "givenByName"
    from shared_chat_people p join shared_chats s on s.org_id = p.org_id and s.id = p.shared_chat_id
    where p.org_id = ${tx.orgId} and p.shared_chat_id = any(${`{${chatIds.join(',')}}`}::uuid[]) and ${counts(tx, at)}
    order by p.given_at, p.id`
  const out = new Map<string, SharedChatPerson[]>()
  for (const row of rows) out.set(row.sharedChatId, [...(out.get(row.sharedChatId) ?? []), personJson(row)])
  return out
}

const cutName = (name: string | null): string | null => name?.slice(0, 200) ?? null
const toOf = ({ userId, groupId, directoryGroupId }: Pick<PersonRow, 'userId' | 'groupId' | 'directoryGroupId'>): SharedChatTo => (userId ? { userId } : groupId ? { groupId } : { directoryGroupId: directoryGroupId! })
const personJson = (row: PersonRow): SharedChatPerson => ({
  id: row.id, to: toOf(row), name: cutName(row.name), people: row.people, can: row.can, until: row.until?.toISOString() ?? null,
  givenBy: row.givenBy, givenByName: cutName(row.givenByName), givenAt: row.givenAt.toISOString(),
})

export const idOf = (to: SharedChatTo): string => ('userId' in to ? to.userId : 'groupId' in to ? to.groupId : to.directoryGroupId)
export const kindOf = (to: SharedChatTo): 'person' | 'group' | 'directory_group' => ('userId' in to ? 'person' : 'groupId' in to ? 'group' : 'directory_group')

/** Whether the organisation has this person or group. */
export async function isInOrg(tx: OrgTx, to: SharedChatTo): Promise<boolean> {
  const id = idOf(to)
  const rows = 'userId' in to
    ? await tx.named('shared_chats.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${id} for share`
    : 'groupId' in to
      ? await tx.named('shared_chats.is_group')`select 1 from org_groups where org_id = ${tx.orgId} and id = ${id} for share`
      : await tx.named('shared_chats.is_directory_group')`select 1 from org_directory_groups where org_id = ${tx.orgId} and id = ${id} for share`
  return rows.length > 0
}

/**
 * People, groups and groups of the directory whose name has the words, those that begin with them first. Members do not see each other's e-mail addresses, so
 * one finds a person only when it is typed whole. `besides`: whoever looks.
 */
export async function findWhom(tx: OrgTx, words: string, besides: string): Promise<SharedChatWhom> {
  const name = tx.fragment`coalesce(f.name, '')`
  const rows = await tx.named('shared_chats.whom')<{ kind: 'person' | 'group' | 'directory_group'; id: string; name: string | null; people: number | null }>`
    select f.kind, f.id::text as id, f.name, f.people from (
      select 'person' as kind, u.id, nullif(trim(u.display_name), '') as name, lower(u.primary_email::text) as email, null::int as people
      from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and u.deleted_at is null and u.id <> ${besides}
      union all
      select 'group', g.id, g.name::text, null, (select count(*)::int from org_group_members gm where gm.org_id = g.org_id and gm.group_id = g.id) from org_groups g where g.org_id = ${tx.orgId}
      union all
      select 'directory_group', g.id, g.display_name::text, null, (
        select count(distinct dm.user_id)::int from org_directory_members d join org_directory_people dp on dp.org_id = d.org_id and dp.id = d.person_id
          join memberships dm on dm.org_id = dp.org_id and dm.user_id = dp.user_id where d.org_id = g.org_id and d.group_id = g.id) from org_directory_groups g where g.org_id = ${tx.orgId}
    ) f where (${folded(words).trim() !== ''} and ${holdsWords(tx, name, words)}) or f.email = ${words.trim().toLowerCase()}
    order by ${beginsWith(tx, name, words)} desc, ${foldedIn(tx, name)}, f.id limit ${SHARED_CHAT_LIMITS.found + 1}`
  const toOne = ({ kind, id }: { kind: string; id: string }): SharedChatTo => (kind === 'person' ? { userId: id } : kind === 'group' ? { groupId: id } : { directoryGroupId: id })
  return { found: rows.slice(0, SHARED_CHAT_LIMITS.found).map((row) => ({ to: toOne(row), name: cutName(row.name), people: row.people })), hasMore: rows.length > SHARED_CHAT_LIMITS.found }
}

export async function putPerson(tx: OrgTx, chatId: string, to: SharedChatTo, { can, until, by, at }: { can: SharedChatCan; until: Date | null; by: string; at: Date }): Promise<void> {
  const [user, group, directory] = ['userId' in to ? to.userId : null, 'groupId' in to ? to.groupId : null, 'directoryGroupId' in to ? to.directoryGroupId : null]
  // one whose time is over, or whose sharer lost the workspace, begins anew
  await tx.named('shared_chats.person_before')`
    delete from shared_chat_people where org_id = ${tx.orgId} and shared_chat_id = ${chatId} and coalesce(user_id, group_id, directory_group_id) = ${idOf(to)}::uuid`
  await tx.named('shared_chats.person_put')`
    insert into shared_chat_people (id, org_id, shared_chat_id, user_id, group_id, directory_group_id, can, until, given_by, given_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${chatId}, ${user}, ${group}, ${directory}, ${can}, ${until}, ${by}, ${at})`
}

export async function deletePerson(tx: OrgTx, chatId: string, personId: string): Promise<SharedChatTo | null> {
  const [row] = await tx.named('shared_chats.person_delete')<PersonRow>`
    delete from shared_chat_people where org_id = ${tx.orgId} and shared_chat_id = ${chatId} and id = ${personId}
    returning user_id as "userId", group_id as "groupId", directory_group_id as "directoryGroupId"`
  return row ? toOf(row) : null
}

/** What waits of somebody who may not write there any more does not reach the chat. */
export async function dropWordsOfOthers(tx: OrgTx, chatId: string, at: Date): Promise<void> {
  const rows = await tx.named('shared_chats.words_people')<{ userId: string }>`select distinct user_id as "userId" from shared_chat_words where org_id = ${tx.orgId} and shared_chat_id = ${chatId}`
  for (const { userId } of rows) {
    if ((await placeOf(tx, chatId, userId, at))?.can === 'write') continue
    await tx.named('shared_chats.words_drop')`delete from shared_chat_words where org_id = ${tx.orgId} and shared_chat_id = ${chatId} and user_id = ${userId}`
  }
}

// ── what somebody may do in one ─────────────────────────────────────────────

export interface SharedPlace {
  can: SharedChatCan
  /** It is shared to write, and their roles in the organisation let them start no work. */
  isKeptByRole: boolean
  /** They may have files changed that the chat changed. */
  mayChange: boolean
  until: Date | null
  givenBy: string
  givenByName: string | null
  givenAt: Date
}

interface PlaceRow {
  can: SharedChatCan
  until: Date | null
  givenBy: string
  givenByName: string | null
  givenAt: Date
  who: Standing
  most: SharedChatRule | null
}

/** The most that any of the ways gives: through a group and in person. Null: it is not shared with them, or not any more. */
export async function placeOf(tx: OrgTx, chatId: string, userId: string, at: Date): Promise<SharedPlace | null> {
  const rows = await tx.named('shared_chats.place')<PlaceRow>`
    select p.can, p.until, p.given_by as "givenBy", p.given_at as "givenAt", ${standingOfRow(tx, tx.fragment`me`)} as who,
      (select nullif(trim(u.display_name), '') from users u where u.id = p.given_by) as "givenByName", (select r.most from shared_chat_rules r where r.org_id = p.org_id) as most
    from shared_chat_people p join shared_chats s on s.org_id = p.org_id and s.id = p.shared_chat_id
      join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
      join memberships me on me.org_id = p.org_id and me.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.shared_chat_id = ${chatId} and ${isThere(tx)} and ${isFor(tx, userId)} and ${counts(tx, at)}
    order by p.can = 'write' desc, p.until desc nulls first, p.given_at`
  const [best] = rows
  if (!best || best.most === 'nobody') return null
  // as far as they could go in a workspace where they were an editor
  const place = placeIn('editor', best.who)
  const isToWrite = best.can === 'write' && best.most !== 'read'
  const can = isToWrite && mayThere(place, 'cowork.threads.start') ? 'write' : 'read'
  return { can, isKeptByRole: isToWrite && can === 'read', mayChange: mayThere(place, 'cowork.files.change'), until: best.until, givenBy: best.givenBy, givenByName: cutName(best.givenByName), givenAt: best.givenAt }
}

/** Whether they may write in one of the chats of this workspace that are shared one by one: what they ask for there is work of theirs, which their budget pays. */
export async function writesIn(tx: OrgTx, workspaceId: string, userId: string, at: Date): Promise<boolean> {
  const [chat] = await tx.named('shared_chats.writes_in')<{ id: string }>`
    select s.id from shared_chat_people p join shared_chats s on s.org_id = p.org_id and s.id = p.shared_chat_id
    where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and p.can = 'write' and ${isFor(tx, userId)} and ${counts(tx, at)} limit 1`
  // what the organisation's rule and their roles leave of it is the same for each of them
  return chat !== undefined && (await placeOf(tx, chat.id, userId, at))?.can === 'write'
}

/** What a chat is called for somebody with whom it is shared now, as one value of a query; null for everybody else, and while it has no name for its readers. */
export const titleForReader = (tx: OrgTx, userId: string, at: Date, chat: { workspaceId: SqlFragment; chatId: SqlFragment }) => tx.fragment`(
  select nullif(s.title, '') from shared_chats s where s.org_id = ${tx.orgId} and s.workspace_id = ${chat.workspaceId} and s.chat_id = ${chat.chatId}
    and exists (select 1 from shared_chat_people p where p.org_id = s.org_id and p.shared_chat_id = s.id and ${isFor(tx, userId)} and ${counts(tx, at)}))`

// ── lists ───────────────────────────────────────────────────────────────────

export interface ListedRow {
  id: string
  title: string
  createdAt: Date
  changedAt: Date
  isWorking: boolean
  isAsking: boolean
  workspaceId: string
  workspaceName: string
  chatId: string
  us: string
  /** The person's place in the workspace; null: none. */
  role: WorkspaceRole | null
  who: Standing
}

/**
 * The shared chats of one kind, those that were shared last first. `with_me`: shared with the person, by somebody else. `by_me`: those of which they
 * shared something with somebody. `all`: every one, for administrators.
 */
export async function listChats(tx: OrgTx, which: 'with_me' | 'by_me' | 'all', userId: string, page: { at: Date; readsAllOf: ((workspaceId: SqlFragment) => SqlFragment) | null; words?: string | undefined; after: { us: string; id: string } | null; limit: number }): Promise<{ rows: ListedRow[]; total: number }> {
  const mine = which === 'all'
    ? tx.fragment`exists (select 1 from shared_chat_people p where p.org_id = s.org_id and p.shared_chat_id = s.id and ${counts(tx, page.at)})`
    : tx.fragment`exists (select 1 from shared_chat_people p where p.org_id = s.org_id and p.shared_chat_id = s.id and ${counts(tx, page.at)} and ${which === 'by_me' ? tx.fragment`p.given_by = ${userId}` : tx.fragment`${isFor(tx, userId)} ${page.readsAllOf === null ? tx.fragment`` : tx.fragment`and ${page.readsAllOf(tx.fragment`s.workspace_id`)}`}`})`
  const where = tx.fragment`s.org_id = ${tx.orgId} and ${isThere(tx)} and ${mine} and ${holdsWords(tx, tx.fragment`s.title`, page.words)}`
  const rows = await tx.named('shared_chats.list')<ListedRow>`
    select s.id, s.title, s.created_at as "createdAt", s.changed_at as "changedAt", s.is_working as "isWorking", s.is_asking as "isAsking", s.workspace_id as "workspaceId", w.name as "workspaceName", s.chat_id as "chatId",
      (extract(epoch from s.created_at) * 1000000)::bigint::text as us, (select a.role from workspace_access a where a.org_id = s.org_id and a.workspace_id = s.workspace_id and a.user_id = ${userId}) as role,
      (select ${standingOfRow(tx)} from memberships m where m.org_id = s.org_id and m.user_id = ${userId}) as who
    from shared_chats s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
    where ${where} and (${page.after?.us ?? null}::bigint is null
      or (s.created_at, s.id) < (to_timestamp(0) + ${page.after?.us ?? null}::bigint * interval '1 microsecond', ${page.after?.id ?? null}::uuid))
    order by s.created_at desc, s.id desc limit ${page.limit}`
  const [count] = await tx.named('shared_chats.list_total')<{ n: number }>`select count(*)::int as n from shared_chats s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id where ${where}`
  return { rows, total: count?.n ?? 0 }
}

// ── who reads along ─────────────────────────────────────────────────────────

/** Notes that somebody has the page open, a few times in a minute. True: they came just now. */
export async function noteReading(tx: OrgTx, chatId: string, userId: string, at: Date): Promise<boolean> {
  const [row] = await tx.named('shared_chats.reading')<{ isNew: boolean }>`
    insert into shared_chat_reads (org_id, shared_chat_id, user_id, since, last_at) values (${tx.orgId}, ${chatId}, ${userId}, ${at}, ${at})
    on conflict (shared_chat_id, user_id) do update set last_at = excluded.last_at,
      since = case when shared_chat_reads.last_at < ${new Date(at.getTime() - READS_KEPT_MS)} then excluded.since else shared_chat_reads.since end
    where shared_chat_reads.last_at < ${new Date(at.getTime() - READS_KEPT_MS / 3)}
    returning since = last_at as "isNew"`
  return row?.isNew ?? false
}

export async function readersOf(tx: OrgTx, chatId: string, at: Date): Promise<SharedChatReader[]> {
  const rows = await tx.named('shared_chats.readers')<{ userId: string; name: string | null; since: Date }>`
    select r.user_id as "userId", nullif(trim(u.display_name), '') as name, r.since from shared_chat_reads r join users u on u.id = r.user_id
    where r.org_id = ${tx.orgId} and r.shared_chat_id = ${chatId} and r.last_at >= ${new Date(at.getTime() - READS_KEPT_MS)}
      and exists (select 1 from shared_chat_people p join shared_chats s on s.org_id = p.org_id and s.id = p.shared_chat_id
        where p.org_id = r.org_id and p.shared_chat_id = r.shared_chat_id and ${isFor(tx, tx.fragment`r.user_id`)} and ${counts(tx, at)})
    order by r.since, r.user_id limit 50`
  return rows.map(({ userId, name, since }) => ({ userId, name: cutName(name), since: since.toISOString() }))
}

export const sharedChatJson = (row: SharedChatRow, people: SharedChatPerson[], reading: SharedChatReader[]): SharedChat => ({
  id: row.id, workspaceId: row.workspaceId, chatId: row.chatId, title: row.title, people, hides: row.hides, revision: row.revision, createdAt: row.createdAt.toISOString(), reading,
})

// ── the copy ────────────────────────────────────────────────────────────────

export interface ReadCopy {
  title: string
  n: number
  total: number
  isAwake: boolean
  /** These are the last entries, and what the reader had is over. */
  isWhole: boolean
  /** Nothing changed since `after`. */
  isSame: boolean
  entries: Array<{ place: number; entry: SharedChatEntry }>
}

export type Part = { after: number } | { before: number } | 'last'

/**
 * With `after` what changed since. The last entries instead when more of them changed than one answer holds, and for a state that this
 * copy never had (its database is an older one).
 */
export async function readCopy(tx: OrgTx, by: Sealing, chatId: string, part: Part): Promise<ReadCopy | null> {
  const [row] = await tx.named('shared_chats.copy')<{ title: string; n: number; total: number; isAwake: boolean }>`
    select s.title, s.n::float8 as n, s.total, w.state = 'running' as "isAwake" from shared_chats s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
    where s.org_id = ${tx.orgId} and s.id = ${chatId}`
  if (!row) return null
  let after = part !== 'last' && 'after' in part && part.after <= row.n ? part.after : null
  if (after === row.n) return { title: row.title, n: row.n, total: row.total, isAwake: row.isAwake, isWhole: false, isSame: true, entries: [] }
  if (after !== null) {
    const [changed] = await tx.named('shared_chats.copy_changed')<{ n: number }>`select count(*)::int as n from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chatId} and n > ${after}`
    if ((changed?.n ?? 0) > SHARED_CHAT_LIMITS.page) after = null
  }
  const before = part !== 'last' && 'before' in part ? Math.min(part.before, row.total) : row.total
  const rows = await tx.named('shared_chats.copy_entries')<{ id: string; place: number; body: Uint8Array }>`
    select id, place, body_encrypted as body from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chatId}
      and ${after === null ? tx.fragment`place >= ${before - SHARED_CHAT_LIMITS.page} and place < ${before}` : tx.fragment`n > ${after}`}
    order by place desc limit ${SHARED_CHAT_LIMITS.page}`
  const entries: ReadCopy['entries'] = []
  for (const { id, place, body } of rows.reverse()) entries.push({ place, entry: SharedChatEntry.parse(await unseal(tx, by, ENTRY_LABEL, id, body)) })
  return { title: row.title, n: row.n, total: row.total, isAwake: row.isAwake, isWhole: after === null && !(part !== 'last' && 'before' in part), isSame: false, entries }
}

/** What the chat does and asks now. Null: its workspace has told nothing yet. */
export async function nowOf(tx: OrgTx, by: Sealing, chatId: string): Promise<SharedChatNow | null> {
  const [row] = await tx.named('shared_chats.now')<{ now: Uint8Array | null }>`select now_encrypted as now from shared_chats where org_id = ${tx.orgId} and id = ${chatId}`
  return row?.now ? SharedChatNow.parse(await unseal(tx, by, NOW_LABEL, chatId, row.now)) : null
}

export async function copyForRunner(tx: OrgTx, chatId: string): Promise<{ entries: Array<{ id: string; digest: string }>; files: string[] }> {
  const entries = await tx.named('shared_chats.copy_marks')<{ id: string; digest: string }>`
    select entry_id as id, digest from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chatId} order by place`
  const files = await tx.named('shared_chats.copy_files')<{ key: string }>`select key from shared_chat_files where org_id = ${tx.orgId} and shared_chat_id = ${chatId}`
  return { entries: entries.map(({ id, digest }) => ({ id, digest })), files: files.map(({ key }) => key) }
}

/** Takes one call of the runner. False: it does not go on from the copy that is here, or what is left out has changed since. The row is locked by the caller. */
export async function takeCopy(tx: OrgTx, by: Sealing, chat: SharedChatRow, told: RunnerSharedChatTell, at: Date): Promise<boolean> {
  if (told.after !== chat.n || told.revision !== chat.revision) return false
  const changes = [...new Map(told.changes.map((change) => [change.place, change])).values()].filter(({ place }) => place < told.total)
  const n = chat.n + 1
  for (const { place, digest, entry } of changes) {
    // one at a place keeps its row's id, which is part of how it is sealed
    const [row] = await tx.named('shared_chats.entry_id')<{ id: string }>`select id from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chat.id} and place = ${place}`
    const id = row?.id ?? Bun.randomUUIDv7()
    const keys = [...new Set((entry.files ?? []).flatMap(({ key }) => (key ? [key] : [])))]
    await tx.named('shared_chats.entry_put')`
      insert into shared_chat_entries (id, org_id, shared_chat_id, place, entry_id, digest, n, body_encrypted, file_keys, has_change)
      values (${id}, ${tx.orgId}, ${chat.id}, ${place}, ${entry.id}, ${digest}, ${n}, ${await seal(tx, by, ENTRY_LABEL, id, entry)}, ${`{${keys.join(',')}}`}::text[], ${(entry.wrote?.length ?? 0) > 0 && entry.isWroteHidden !== true})
      on conflict (shared_chat_id, place) do update set entry_id = excluded.entry_id, digest = excluded.digest, n = excluded.n, body_encrypted = excluded.body_encrypted, file_keys = excluded.file_keys, has_change = excluded.has_change`
  }
  await tx.named('shared_chats.entries_over')`delete from shared_chat_entries where org_id = ${tx.orgId} and shared_chat_id = ${chat.id} and place >= ${told.total}`
  await tx.named('shared_chats.told')`
    update shared_chats set n = ${n}, total = ${told.total}, title = ${withoutBidiControls(told.title)}, is_working = ${told.now.isWorking}, is_asking = ${told.now.ask !== null}, now_encrypted = ${await seal(tx, by, NOW_LABEL, chat.id, told.now)},
      told_at = ${at}, changed_at = case when ${changes.length > 0} or total <> ${told.total} then ${at} else changed_at end
    where org_id = ${tx.orgId} and id = ${chat.id}`
  return true
}

// ── files ───────────────────────────────────────────────────────────────────

export async function fileOf(tx: OrgTx, chatId: string, key: string): Promise<string | null> {
  const [row] = await tx.named('shared_chats.file')<{ objectId: string }>`
    select f.object_id as "objectId" from shared_chat_files f where f.org_id = ${tx.orgId} and f.shared_chat_id = ${chatId} and f.key = ${key}
      and exists (select 1 from shared_chat_entries e where e.org_id = f.org_id and e.shared_chat_id = f.shared_chat_id and f.key = any(e.file_keys))`
  return row?.objectId ?? null
}

export async function countFiles(tx: OrgTx, chatId: string, key: string): Promise<{ count: number; isThere: boolean }> {
  const [row] = await tx.named('shared_chats.files_count')<{ count: number; isThere: boolean }>`
    select count(*)::int as count, coalesce(bool_or(key = ${key}), false) as "isThere" from shared_chat_files where org_id = ${tx.orgId} and shared_chat_id = ${chatId}`
  return row ?? { count: 0, isThere: false }
}

/** False: it was there. */
export async function insertFile(tx: OrgTx, chatId: string, key: string, objectId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('shared_chats.file_put')`
    insert into shared_chat_files (org_id, shared_chat_id, key, object_id, created_at) select ${tx.orgId}, s.id, ${key}, ${objectId}, ${at} from shared_chats s where s.org_id = ${tx.orgId} and s.id = ${chatId}
    on conflict (shared_chat_id, key) do nothing returning key`
  return rows.length > 0
}

/** Files that no entry shows any more. One that came a moment ago waits for the entry that names it. */
export async function dropFiles(tx: OrgTx, objects: { delete(tx: OrgTx, orgId: string, objectId: string): Promise<void> }, chatId: string, before: Date): Promise<number> {
  const rows = await tx.named('shared_chats.files_over')<{ objectId: string }>`
    delete from shared_chat_files f where f.org_id = ${tx.orgId} and f.shared_chat_id = ${chatId} and f.created_at < ${before}
      and not exists (select 1 from shared_chat_entries e where e.org_id = f.org_id and e.shared_chat_id = f.shared_chat_id and f.key = any(e.file_keys))
    returning f.object_id as "objectId"`
  for (const { objectId } of rows) await objects.delete(tx, tx.orgId, objectId)
  return rows.length
}

// ── messages on their way ───────────────────────────────────────────────────

export interface WordsRow {
  id: string
  sharedChatId: string
  chatId: string
  userId: string
  name: string | null
  text: string
  at: Date
}

/** `another`: the id is there, and belongs to another message. */
export async function keepWords(tx: OrgTx, by: Sealing, words: { id: string; chatId: string; userId: string; text: string; at: Date }): Promise<'kept' | 'known' | 'another'> {
  const rows = await tx.named('shared_chats.words_put')`
    insert into shared_chat_words (id, org_id, shared_chat_id, user_id, text_encrypted, created_at)
    values (${words.id}, ${tx.orgId}, ${words.chatId}, ${words.userId}, ${await seal(tx, by, WORDS_LABEL, words.id, words.text)}, ${words.at}) on conflict (id) do nothing returning id`
  if (rows.length > 0) return 'kept'
  const [same] = await tx.named('shared_chats.words_same')<{ stored: Uint8Array }>`
    select text_encrypted as stored from shared_chat_words where org_id = ${tx.orgId} and id = ${words.id} and shared_chat_id = ${words.chatId} and user_id = ${words.userId}`
  return same && (await unseal(tx, by, WORDS_LABEL, words.id, same.stored)) === words.text ? 'known' : 'another'
}

/** Messages that wait, oldest first: of a whole workspace for its runner, or of one person in one chat for their page. */
export async function waitingWords(tx: OrgTx, by: Sealing, which: { workspaceId: string } | { chatId: string; userId: string }): Promise<WordsRow[]> {
  const rows = await tx.named('shared_chats.words')<Omit<WordsRow, 'text'> & { stored: Uint8Array }>`
    select x.id, x.shared_chat_id as "sharedChatId", s.chat_id as "chatId", x.user_id as "userId", (select nullif(trim(u.display_name), '') from users u where u.id = x.user_id) as name, x.text_encrypted as stored, x.created_at as at
    from shared_chat_words x join shared_chats s on s.org_id = x.org_id and s.id = x.shared_chat_id
    where x.org_id = ${tx.orgId} and ${'workspaceId' in which ? tx.fragment`s.workspace_id = ${which.workspaceId}` : tx.fragment`s.id = ${which.chatId} and x.user_id = ${which.userId}`}
    order by x.created_at, x.id limit 100`
  const out: WordsRow[] = []
  for (const { stored, ...row } of rows) out.push({ ...row, name: cutName(row.name), text: String(await unseal(tx, by, WORDS_LABEL, row.id, stored)) })
  return out
}

export async function countWords(tx: OrgTx, chatId: string): Promise<number> {
  const [row] = await tx.named('shared_chats.words_count')<{ n: number }>`select count(*)::int as n from shared_chat_words where org_id = ${tx.orgId} and shared_chat_id = ${chatId}`
  return row?.n ?? 0
}

/** The chat has it, or there is no such chat any more. The chat of it, or null when nobody knew the message. */
export async function wordsDone(tx: OrgTx, workspaceId: string, wordsId: string): Promise<string | null> {
  const [row] = await tx.named('shared_chats.words_done')<{ id: string }>`
    delete from shared_chat_words x using shared_chats s where x.org_id = ${tx.orgId} and x.id = ${wordsId} and s.org_id = x.org_id and s.id = x.shared_chat_id and s.workspace_id = ${workspaceId} returning s.id`
  return row?.id ?? null
}

/** Who can start the workspace: its owner first. Names. */
export async function wakersOf(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('shared_chats.wakers')<{ name: string | null }>`
    select nullif(trim(u.display_name), '') as name from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and ${mayThereRow(tx, 'cowork.threads.start')} order by a.created_at, a.user_id limit 3`
  return rows.flatMap(({ name }) => (name ? [name.slice(0, 200)] : []))
}

// ── the runner's list ───────────────────────────────────────────────────────

export const chatsOfWorkspace = (tx: OrgTx, workspaceId: string, at: Date) => tx.named('shared_chats.of_workspace')<Pick<SharedChatRow, 'id' | 'chatId' | 'hides' | 'revision'>>`
  select s.id, s.chat_id as "chatId", s.hides, s.revision from shared_chats s
  where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and exists (select 1 from shared_chat_people p where p.org_id = s.org_id and p.shared_chat_id = s.id and ${counts(tx, at)})
  order by s.created_at, s.id limit ${SHARED_CHAT_LIMITS.perWorkspace}`

// ── the rule of the organisation ────────────────────────────────────────────

export interface RuleRow {
  most: SharedChatRule
  revision: number
  updatedAt: Date | null
  updatedByName: string | null
}

export async function readRule(tx: OrgTx): Promise<RuleRow> {
  const [row] = await tx.named('shared_chats.rule')<RuleRow>`
    select r.most, r.revision, r.updated_at as "updatedAt", (select nullif(trim(u.display_name), '') from users u where u.id = r.updated_by) as "updatedByName" from shared_chat_rules r where r.org_id = ${tx.orgId}`
  return row ? { ...row, updatedByName: cutName(row.updatedByName) } : { most: 'write', revision: 0, updatedAt: null, updatedByName: null }
}

/** False: somebody changed it since. */
export async function writeRule(tx: OrgTx, most: SharedChatRule, seen: number, by: string, at: Date): Promise<boolean> {
  const rows = seen === 0
    ? await tx.named('shared_chats.rule_first')`insert into shared_chat_rules (org_id, most, updated_at, updated_by) values (${tx.orgId}, ${most}, ${at}, ${by}) on conflict (org_id) do nothing returning org_id`
    : await tx.named('shared_chats.rule_next')`update shared_chat_rules set most = ${most}, revision = revision + 1, updated_at = ${at}, updated_by = ${by} where org_id = ${tx.orgId} and revision = ${seen} returning org_id`
  return rows.length > 0
}

/** Whoever could write only reads from now on; what they wrote and waits does not reach the chats. The chats of it. */
export async function onlyReading(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('shared_chats.only_reading')<{ id: string }>`update shared_chat_people set can = 'read' where org_id = ${tx.orgId} and can = 'write' returning shared_chat_id as id`
  await tx.named('shared_chats.words_all_over')`delete from shared_chat_words where org_id = ${tx.orgId}`
  return [...new Set(rows.map(({ id }) => id))]
}

export const allChats = (tx: OrgTx) => tx.named('shared_chats.all')<{ id: string }>`select id from shared_chats where org_id = ${tx.orgId}`

// ── what goes by itself ─────────────────────────────────────────────────────

/** The chats of the organisation that nobody reads any more: their people are gone, or their time, or the workspace.*/
export async function chatsOver(tx: OrgTx, at: Date): Promise<string[]> {
  const rows = await tx.named('shared_chats.over')<{ id: string }>`
    select s.id from shared_chats s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
    where s.org_id = ${tx.orgId} and (not (${isThere(tx)}) or not exists (select 1 from shared_chat_people p where p.org_id = s.org_id and p.shared_chat_id = s.id and ${counts(tx, at)}))
    order by s.id limit 1000`
  return rows.map((r) => r.id)
}

/** Rows of people that count no more, beside others of the same chat that do. */
export async function dropPeopleOver(tx: OrgTx, at: Date): Promise<number> {
  const rows = await tx.named('shared_chats.people_over')`
    delete from shared_chat_people p using shared_chats s where p.org_id = ${tx.orgId} and s.org_id = p.org_id and s.id = p.shared_chat_id and not (${counts(tx, at)}) returning p.id`
  return rows.length
}

/** Who shared something of which chat. */
export const givers = (tx: OrgTx) => tx.named('shared_chats.givers')<{ id: string; workspaceId: string; givenBy: string }>`
  select distinct s.id, s.workspace_id as "workspaceId", p.given_by as "givenBy" from shared_chat_people p join shared_chats s on s.org_id = p.org_id and s.id = p.shared_chat_id where p.org_id = ${tx.orgId} limit 10000`
export const takeAllOf = (tx: OrgTx, id: string, givenBy: string) => tx.named('shared_chats.take_all_of')`delete from shared_chat_people where org_id = ${tx.orgId} and shared_chat_id = ${id} and given_by = ${givenBy}`

export const orgsWithSharedChats = (db: Pick<Db, 'system'>): Promise<Array<{ orgId: string }>> =>
  db.system('shared_chats.sweep', (tx) => tx.named('shared_chats.orgs')<{ orgId: string }>`select distinct org_id as "orgId" from shared_chats`, { name: 'shared_chats.sweep_orgs' })
