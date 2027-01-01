/**
 * SRC-6 (#908): who may read a file that was copied from a document system, as it is stored
 * (docs/adr/0026-who-may-read-a-copied-file.md, migration 0270). The check itself is in the database: the policy
 * `source_readers` and `knowledge_readable()`, under every query of a file.
 *
 * - **A source's rule** (`KnowledgeReadersRule`): `source`: who may open the file there; `people`: those an Admin chose;
 *   `everyone`: who may read the place it is copied to. A script's source has none (null), and everyone of the place reads.
 * - **A file's access**: `open` (everyone of its place), `mirrored` (those of one list) or `unknown` (nobody). A file of a
 *   source with the rule `source` starts `unknown`, in the transaction that stores it, so nobody reads it before its
 *   permissions are there.
 * - **Principals**: a person of the source has an address and a sign-in name, by which people here are matched, and no
 *   name: it is not needed, and it is somebody's data. A group has its name and its people. `everyone` (SRC-7) is whoever sees
 *   the place of the file: what is open there without an account.
 * - **Lists**: files with the same readers name one list. A list has layers, and a reader needs a place in each. It never
 *   changes: a file whose readers changed gets another one, so a query sees the old readers or the new ones.
 * - A file attached to a copied email (DRD-11) has the access of that email, always.
 *
 * Everything here is written with every file in sight (`platform`), by the sync and by who may manage connections: what it
 * changes is who reads, never what they are shown.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileReaders, KnowledgeReadersRule } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { endedAt, keepsReaders } from '../connections/access.ts'
import type { GroupProblem, SourcePrincipal } from '../connectors/readers.ts'
import { isShared } from '../shared/rule.ts'
import { API_SOURCE } from '../source-kind.ts'

/** Who may read a file: the principals' ids of each layer. No layer, or one with nobody in it, lets nobody in. */
export type ReaderLayers = ReadonlyArray<readonly string[]>

/** Why nobody reads a file (`access_reason`). */
export const NOT_READ_YET = 'not_read_yet'
export const SOURCE_GONE = 'source_gone'
export const CHECK_FAILED = 'check_failed'
/** SRC-9: the source lets us in no more, and the days it may stay so are over (`connections/access.ts`). */
export const ACCESS_ENDED = 'access_ended'
/** A file whose permissions nobody could read for so long has no readers any more (step 7 of the story). */
export const CLOSED_AFTER_HOURS = 24

/** `checkedAt`: as of when the readers hold (now, when it is left out), where they are those of the source. */
export type FileAccess = { state: 'open' } | { state: 'mirrored'; listId: string; checkedAt?: Date | null } | { state: 'unknown'; reason: string }

/** The rule of a source that a connection keeps: one without a word is as strict as the one that is asked for first. */
export const ruleOf = (rule: KnowledgeReadersRule | null): KnowledgeReadersRule => rule ?? 'source'

export const OPEN_FILE: FileAccess = { state: 'open' }
const NOT_YET: FileAccess = { state: 'unknown', reason: NOT_READ_YET }

/** The group of the people an Admin chose for a source. */
const CHOSEN = 'nexgile:chosen'
const memberId = (userId: string) => `nexgile:user:${userId}`

/** Rows of one statement. */
const PRINCIPALS_AT_ONCE = 5_000
/** From so many principals on, the connection plans its statements anew (`storePrincipals`). */
const MANY_PRINCIPALS = 1_000

const uuids = (ids: Iterable<string>) => textArray([...new Set(ids)])

// ── principals ───────────────────────────────────────────────────────────────

/**
 * Stores the principals, or what changed about them; their ids here by the ids there. A person whose address was not asked
 * for (`undefined`) keeps the one that is known.
 */
export async function storePrincipals(tx: OrgTx, sourceId: string, principals: readonly SourcePrincipal[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const all = [...new Map(principals.map((p) => [p.externalId, p])).values()].sort((a, b) => (a.externalId < b.externalId ? -1 : 1))
  for (let at = 0; at < all.length; at += PRINCIPALS_AT_ONCE) {
    const rows = all.slice(at, at + PRINCIPALS_AT_ONCE).map((p) => ({
      id: Bun.randomUUIDv7(),
      external_id: p.externalId,
      kind: p.kind,
      asked: p.kind !== 'person' || p.address !== undefined,
      name: p.kind === 'group' ? (p.name?.slice(0, 500) || null) : null,
      address: p.kind === 'person' ? p.address?.trim().slice(0, 320) || null : null,
      sign_in: p.kind === 'person' ? p.signIn?.trim().slice(0, 320) || null : null,
    }))
    const stored = await tx.named('knowledge.readers.principals')<{ id: string; externalId: string }>`
      with given as (
        select * from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as x (id uuid, external_id text, kind text, asked boolean, name text, address citext, sign_in citext)
      ), known as (
        insert into knowledge_principals as p (id, org_id, source_id, external_id, kind) select id, ${tx.orgId}, ${sourceId}, external_id, kind from given where not asked order by external_id
        on conflict (org_id, source_id, external_id) do update set kind = excluded.kind returning p.id, p.external_id
      ), told as (
        insert into knowledge_principals as p (id, org_id, source_id, external_id, kind, name, address, sign_in, read_at)
        select id, ${tx.orgId}, ${sourceId}, external_id, kind, name, address, sign_in, case when kind <> 'group' then now() end from given where asked order by external_id
        on conflict (org_id, source_id, external_id) do update set kind = excluded.kind, name = excluded.name, address = excluded.address, sign_in = excluded.sign_in, read_at = excluded.read_at
        returning p.id, p.external_id
      )
      select id, external_id as "externalId" from known union all select id, external_id from told`
    for (const row of stored) ids.set(row.externalId, row.id)
  }
  // Each member of a group, and each reader of a list, is checked against this table by a plan that the connection keeps.
  // One from when the table was small reads all of it: 50,000 people took a minute, more than a statement may. And one that is made
  // anew does so too when PostgreSQL counted the table before these rows were in it (migration 0743)
  if (all.length >= MANY_PRINCIPALS) {
    await tx.named('knowledge.readers.counted')`select count_knowledge_principals()`
    await tx.named('knowledge.readers.plan_anew')`discard plans`
  }
  return ids
}

/** After the members of groups are stored, `count` in all: PostgreSQL is told of many, else it goes on holding the table to be as small as it was (migration 0743). */
export async function countMembers(tx: OrgTx, count: number): Promise<void> {
  if (count >= MANY_PRINCIPALS) await tx.named('knowledge.readers.members_counted')`select count_knowledge_principal_members()`
}

/** The people of a group, all of them as of `at`: who is not named is not in it any more, and holds nothing by it from now on. `problem`: why they are not known. */
export async function storeMembers(tx: OrgTx, groupId: string, memberIds: Iterable<string>, at: Date, problem: GroupProblem | null = null): Promise<void> {
  const ids = uuids(memberIds)
  await tx.named('knowledge.readers.members_gone')`
    delete from knowledge_principal_members where org_id = ${tx.orgId} and group_id = ${groupId} and not member_id = any(${ids}::uuid[])`
  await tx.named('knowledge.readers.members')`
    insert into knowledge_principal_members (org_id, group_id, member_id) select ${tx.orgId}, ${groupId}, m.id from unnest(${ids}::uuid[]) as m (id) on conflict do nothing`
  await tx.named('knowledge.readers.members_read')`update knowledge_principals set members_read_at = ${at}, members_problem = ${problem}::text where org_id = ${tx.orgId} and id = ${groupId}`
}

// ── lists ────────────────────────────────────────────────────────────────────

/** The same readers in the same layers, whatever the order they came in and however often one was named. */
function digestOf(layers: ReaderLayers): { layers: string[][]; digest: Uint8Array } {
  const sets = layers.map((ids) => [...new Set(ids)].sort())
  // a layer that is there twice lets the same people in
  const distinct = [...new Map(sets.map((ids) => [ids.join(','), ids])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, ids]) => ids)
  return { layers: distinct, digest: new Uint8Array(createHash('sha256').update(JSON.stringify(distinct)).digest()) }
}

/** The list of these readers, made when the source has none like it. */
export async function readerList(tx: OrgTx, sourceId: string, layers: ReaderLayers): Promise<FileAccess> {
  // nobody: a list without a layer would have to be read as one that asks for nothing
  const { layers: distinct, digest } = digestOf(layers.length > 0 ? layers : [[]])
  const [made] = await tx.named('knowledge.readers.list')<{ id: string }>`
    insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${sourceId}, ${digest}, ${distinct.length})
    on conflict (org_id, source_id, digest) do nothing returning id`
  if (!made) {
    const [there] = await tx.named('knowledge.readers.list_like')<{ id: string }>`
      select id from knowledge_reader_lists where org_id = ${tx.orgId} and source_id = ${sourceId} and digest = ${digest}`
    if (!there) throw new Error('knowledge readers: a list is neither new nor there')
    return { state: 'mirrored', listId: there.id }
  }
  const rows = distinct.flatMap((ids, i) => ids.map((id) => ({ layer: i + 1, id })))
  if (rows.length > 0) {
    await tx.named('knowledge.readers.list_people')`
      insert into knowledge_list_readers (org_id, list_id, layer, principal_id)
      select ${tx.orgId}, ${made.id}, x.layer, x.id from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as x (layer smallint, id uuid)`
  }
  return { state: 'mirrored', listId: made.id }
}

/** Lists that no file has any more. A sync that stores a file of one takes the knowledge lock, as this does. */
export async function dropUnusedLists(tx: OrgTx, sourceId: string): Promise<number> {
  const gone = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.unused')`
    delete from knowledge_reader_lists l where l.org_id = ${tx.orgId} and l.source_id = ${sourceId}
      and not exists (select 1 from knowledge_files f where f.org_id = l.org_id and f.readers_id = l.id)`)
  return gone.count ?? 0
}

// ── files ────────────────────────────────────────────────────────────────────

/** An access as the columns `access_state`, `readers_id`, `access_reason` and `access_checked_at` have it. */
export const accessColumns = (access: FileAccess) => ({
  state: access.state,
  listId: access.state === 'mirrored' ? access.listId : null,
  reason: access.state === 'unknown' ? access.reason : null,
  checkedAt: access.state === 'mirrored' ? (access.checkedAt ?? null) : null,
})

/** Gives these files, and what is attached to them, their access. Answers how many files changed. */
export async function setFileAccess(tx: OrgTx, fileIds: readonly string[], access: FileAccess): Promise<number> {
  if (fileIds.length === 0) return 0
  return write(tx, tx.fragment`f.id = any(${uuids(fileIds)}::uuid[])`, access)
}

/**
 * The same for the files of a source that nobody read the permissions of for a day: nobody may read them until somebody does.
 * SRC-9: they stay open for some days more while the source lets us in no more.
 */
export async function closeUnchecked(tx: OrgTx, sourceId: string): Promise<number> {
  const [source] = await tx.named('knowledge.readers.access_ended')<{ ended: boolean }>`
    select ${endedAt(tx)} is not null as ended from knowledge_sources s join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id where s.org_id = ${tx.orgId} and s.id = ${sourceId}`
  const unchecked = tx.fragment`f.source_id = ${sourceId} and f.access_state = 'mirrored' and f.access_checked_at < now() - make_interval(hours => ${CLOSED_AFTER_HOURS})
    and not exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and ${keepsReaders(tx)})`
  return write(tx, unchecked, { state: 'unknown', reason: source?.ended ? ACCESS_ENDED : CHECK_FAILED })
}

/** Notes as of when these files, and what is attached to them, have their readers. */
export async function noteChecked(tx: OrgTx, fileIds: readonly string[], at: Date): Promise<void> {
  if (fileIds.length === 0) return
  await tx.readFilesAs('platform', () => tx.named('knowledge.readers.checked')`
    with recursive files as (
      select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuids(fileIds)}::uuid[])
      union
      select a.id from files b join knowledge_files a on a.attached_to = b.id and a.org_id = ${tx.orgId}
    )
    update knowledge_files k set access_checked_at = ${at} from files where k.id = files.id and k.org_id = ${tx.orgId}`)
}

/** The same for every file of a source. */
const setSourceAccess = (tx: OrgTx, sourceId: string, access: FileAccess) => write(tx, tx.fragment`f.source_id = ${sourceId}`, access)

async function write(tx: OrgTx, which: ReturnType<OrgTx['fragment']>, access: FileAccess): Promise<number> {
  const { state, listId, reason, checkedAt } = accessColumns(access)
  const changed = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.set')`
    with recursive files as (
      select f.id from knowledge_files f where f.org_id = ${tx.orgId} and ${which}
      union
      select a.id from files b join knowledge_files a on a.attached_to = b.id and a.org_id = ${tx.orgId}
    )
    update knowledge_files k set access_state = ${state}, readers_id = ${listId}::uuid, access_reason = ${reason}::text,
      access_checked_at = case when ${state}::text = 'mirrored' then coalesce(${checkedAt}::timestamptz, now()) end
    from files where k.id = files.id and k.org_id = ${tx.orgId}
      and (k.access_state <> ${state} or k.readers_id is distinct from ${listId}::uuid or k.access_reason is distinct from ${reason}::text)`)
  return changed.count ?? 0
}

/** The access a new file starts with: its source's rule, or that of the email it was attached to. */
export async function accessOfNew(tx: OrgTx, of: { sourceId: string } | { attachedTo: string } | null): Promise<FileAccess> {
  if (of === null) return OPEN_FILE
  if ('attachedTo' in of) {
    const [email] = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.of_email')<{ state: FileAccess['state']; listId: string | null; reason: string | null; checkedAt: Date | null }>`
      select access_state as state, readers_id as "listId", access_reason as reason, access_checked_at as "checkedAt" from knowledge_files where id = ${of.attachedTo} and org_id = ${tx.orgId}`)
    if (!email) return NOT_YET
    if (email.state === 'open') return OPEN_FILE
    return email.state === 'mirrored' && email.listId ? { state: 'mirrored', listId: email.listId, checkedAt: email.checkedAt } : { state: 'unknown', reason: email.reason ?? NOT_READ_YET }
  }
  const [source] = await tx.named('knowledge.readers.rule')<{ kind: string; rule: KnowledgeReadersRule | null }>`
    select kind, readers_rule as rule from knowledge_sources where id = ${of.sourceId} and org_id = ${tx.orgId}`
  if (!source) return NOT_YET
  return source.kind === API_SOURCE ? OPEN_FILE : accessByRule(tx, of.sourceId, ruleOf(source.rule))
}

/** What a rule says of a file whose permissions nobody read. */
async function accessByRule(tx: OrgTx, sourceId: string, rule: KnowledgeReadersRule): Promise<FileAccess> {
  if (rule === 'everyone') return OPEN_FILE
  if (rule === 'source') return NOT_YET
  const [group] = await tx.named('knowledge.readers.chosen_group')<{ id: string }>`
    select id from knowledge_principals where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id = ${CHOSEN}`
  return group ? readerList(tx, sourceId, [[group.id]]) : NOT_YET
}

/**
 * Those of these files that some who see their place may not read, whoever asks. What is kept about one beyond the file
 * (a history, an export, a source's row) has no name of it: people read that who would not find the file. A file of a shared
 * source (SRC-8) is one of them: it may not be there for the same project tomorrow.
 */
export async function restrictedFiles(tx: OrgTx, fileIds: readonly string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.restricted_files')<{ id: string }>`
    select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuids(fileIds)}::uuid[]) and (f.access_state <> 'open' or ${isShared(tx)})`)
  return new Set(rows.map((r) => r.id))
}

/** What the page of a file says of its readers; null for a file that a person or a script added. */
export async function readersOfFile(tx: OrgTx, fileId: string): Promise<KnowledgeFileReaders | null> {
  const [file] = await tx.named('knowledge.readers.of_file')<{ rule: KnowledgeReadersRule | null; shared: boolean; kind: string; state: FileAccess['state']; people: number | null }>`
    select s.readers_rule as rule, s.shared, s.kind, f.access_state as state, case when f.readers_id is not null then knowledge_list_people(f.readers_id) end as people
    from knowledge_files f left join knowledge_files m on m.id = f.attached_to and m.org_id = f.org_id
      join knowledge_sources s on s.org_id = f.org_id and s.id = case when f.source_id is null then m.source_id else f.source_id end
    where f.id = ${fileId} and f.org_id = ${tx.orgId}`
  if (!file || file.kind === API_SOURCE) return null
  return { rule: ruleOf(file.rule), people: file.state === 'open' ? null : Number(file.people ?? 0), shared: file.shared }
}

// ── the rule of a source ─────────────────────────────────────────────────────

export type ReadersChoice = { rule: 'source' } | { rule: 'people'; people: readonly string[] } | { rule: 'everyone' }

/**
 * Stores who reads the files of a source, for the files that are here and those that come. The caller holds the knowledge
 * lock, so no file is stored by the rule of before. Answers how many files changed.
 */
export async function setReadersRule(tx: OrgTx, sourceId: string, choice: ReadersChoice): Promise<number> {
  // the permissions there are read from now on, or no more
  await tx.named('knowledge.readers.set_rule')`
    update knowledge_sources set readers_rule = ${choice.rule}, readers_next_at = case when ${choice.rule === 'source'} then now() end, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`
  await tx.readFilesAs('platform', () => tx.named('knowledge.readers.forget_checks')`
    update knowledge_files set access_checked_at = null where org_id = ${tx.orgId} and source_id = ${sourceId} and access_checked_at is not null`)
  await choosePeople(tx, sourceId, choice.rule === 'people' ? choice.people : [])
  const changed = await setSourceAccess(tx, sourceId, await accessByRule(tx, sourceId, choice.rule))
  await dropUnusedLists(tx, sourceId)
  return changed
}

/** The people an Admin chose, as one group: a change of them changes no file. */
async function choosePeople(tx: OrgTx, sourceId: string, people: readonly string[]): Promise<void> {
  const [group] = await tx.named('knowledge.readers.choose_group')<{ id: string }>`
    insert into knowledge_principals as p (id, org_id, source_id, external_id, kind) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${sourceId}, ${CHOSEN}, 'chosen')
    on conflict (org_id, source_id, external_id) do update set kind = excluded.kind returning p.id`
  const wanted = [...new Set(people)].map((userId) => ({ id: Bun.randomUUIDv7(), external_id: memberId(userId), user_id: userId }))
  await tx.named('knowledge.readers.unchoose')`
    delete from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.kind = 'member' and not p.user_id = any(${uuids(people)}::uuid[])`
  if (wanted.length === 0) return
  await tx.named('knowledge.readers.choose')`
    with member as (
      insert into knowledge_principals as p (id, org_id, source_id, external_id, kind, user_id)
      select x.id, ${tx.orgId}, ${sourceId}, x.external_id, 'member', x.user_id from jsonb_to_recordset((${{ rows: wanted }}::jsonb) -> 'rows') as x (id uuid, external_id text, user_id uuid)
      on conflict (org_id, source_id, external_id) do update set kind = excluded.kind returning p.id
    )
    insert into knowledge_principal_members (org_id, group_id, member_id) select ${tx.orgId}, ${group!.id}, id from member on conflict do nothing`
}

/** Whether some who may see the source's place may not read all of its files. */
export async function hasRestrictedReaders(tx: OrgTx, sourceId: string): Promise<boolean> {
  const [source] = await tx.named('knowledge.readers.restricted')<{ kind: string; rule: KnowledgeReadersRule | null; shared: boolean }>`
    select kind, readers_rule as rule, shared from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
  return source !== undefined && source.kind !== API_SOURCE && (source.shared || ruleOf(source.rule) !== 'everyone')
}

/** The people an Admin chose for the source, who are still members of the organisation. */
export async function chosenPeople(tx: OrgTx, sourceId: string): Promise<string[]> {
  const rows = await tx.named('knowledge.readers.chosen')<{ userId: string }>`
    select p.user_id as "userId" from knowledge_principals p join memberships m on m.org_id = p.org_id and m.user_id = p.user_id
    where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.kind = 'member' order by p.user_id`
  return rows.map((r) => r.userId)
}

/**
 * The source lets go of its files, which stay (its connection was removed): the permissions there are read by nobody any
 * more, so what was mirrored closes. The people an Admin chose, and everyone, read on.
 */
export async function closeMirrored(tx: OrgTx, sourceIds: readonly string[]): Promise<void> {
  const rows = await tx.named('knowledge.readers.mirrored_sources')<{ id: string }>`
    select id from knowledge_sources where org_id = ${tx.orgId} and id = any(${uuids(sourceIds)}::uuid[]) and kind <> ${API_SOURCE} and coalesce(readers_rule, 'source') = 'source'`
  for (const { id } of rows) await setSourceAccess(tx, id, { state: 'unknown', reason: SOURCE_GONE })
}
