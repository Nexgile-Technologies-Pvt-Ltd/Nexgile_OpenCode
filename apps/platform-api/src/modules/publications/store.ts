/**
 * The rows of published creations (SHW-3, migration 0748): every query of the module, in the caller's transaction. Each runs under the organisation's
 * row-level security (`Db.withOrg`), except the one that finds a page by its address, before the organisation is known (`publications.door`), and the
 * sweep's (`publications.sweep`; both in SYSTEM_DB_USES.md).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import {
  PUBLICATION_LIMITS, PUBLICATION_RULES, type PublicationAudience, type PublicationNeed, type PublicationRules, type PublicationVersion, type PublishedRow,
} from '@nexgile/platform-client'
import type { PublicationsRows } from '@nexgile/platform-client/internal'
import { standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'

/** Rows of ended pages are kept this long, without their files and what visitors wrote. */
export const PUBLICATION_KEPT_MS = 30 * 86_400_000

export interface PublicationRow {
  id: string
  workspaceId: string | null
  creationId: string
  title: string
  type: string
  address: Uint8Array
  audience: PublicationAudience
  visitorsWrite: boolean
  asksModel: boolean
  version: number
  declares: string[]
  needs: PublicationNeed[]
  rowsRev: number
  createdBy: string | null
  createdByName: string | null
  /** Who made it, in the organisation now; null: they left. */
  maker: Standing | null
  makerIsBarred: boolean
  createdAt: Date
  publishedAt: Date
  expiresAt: Date
  endedAt: Date | null
  revision: number
  people: Array<{ userId: string; displayName: string | null }>
  visitors: number
  linkVisits: number
  openedAt: Date | null
}

const date = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)))
const dateOrNull = (value: unknown): Date | null => (value === null || value === undefined ? null : date(value))
type Raw = Record<string, unknown>

/** `workspace_id`: none as soon as its workspace is being deleted, whose row stays for a while. */
const columns = (tx: OrgTx) => tx.fragment`p.id, (select w.id from workspaces w where w.id = p.workspace_id and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted') as workspace_id, p.creation_id, p.title, p.type, p.address_encrypted, p.audience, p.visitors_write, p.asks_model, p.version, p.rows_rev::text as rows_rev,
  p.created_by, p.created_at, p.published_at, p.expires_at, p.ended_at, p.revision, p.link_visits,
  (select array_to_json(v.declares) from publication_versions v where v.org_id = p.org_id and v.publication_id = p.id and v.n = p.version) as declares,
  (select array_to_json(v.needs) from publication_versions v where v.org_id = p.org_id and v.publication_id = p.id and v.n = p.version) as needs,
  (select u.display_name from users u where u.id = p.created_by) as created_by_name,
  (select coalesce(u.disabled_at, u.suspended_at, u.deleted_at) is not null from users u where u.id = p.created_by) as maker_is_barred,
  (select ${standingOfRow(tx)} from memberships m where m.org_id = p.org_id and m.user_id = p.created_by) as maker,
  (select coalesce(json_agg(json_build_object('userId', u.id, 'displayName', u.display_name) order by u.display_name, u.id), '[]') from publication_people n join users u on u.id = n.user_id
    where n.org_id = p.org_id and n.publication_id = p.id) as people,
  (select count(*)::int from publication_visitors s where s.org_id = p.org_id and s.publication_id = p.id) as visitors,
  greatest(p.link_visited_at, (select max(s.last_at) from publication_visitors s where s.org_id = p.org_id and s.publication_id = p.id)) as opened_at`

const listOf = <T>(value: unknown): T[] => (typeof value === 'string' ? (JSON.parse(value) as T[]) : ((value as T[] | null) ?? []))

function rowFrom(r: Raw): PublicationRow {
  return {
    id: r.id as string, workspaceId: (r.workspace_id as string | null) ?? null, creationId: r.creation_id as string, title: r.title as string, type: r.type as string, address: r.address_encrypted as Uint8Array,
    audience: r.audience as PublicationAudience, visitorsWrite: r.visitors_write as boolean, asksModel: r.asks_model as boolean, version: Number(r.version),
    declares: listOf<string>(r.declares), needs: listOf<PublicationNeed>(r.needs), rowsRev: Number(r.rows_rev),
    createdBy: (r.created_by as string | null) ?? null, createdByName: (r.created_by_name as string | null) ?? null, maker: (r.maker as Standing | null) ?? null, makerIsBarred: r.maker_is_barred === true,
    createdAt: date(r.created_at), publishedAt: date(r.published_at), expiresAt: date(r.expires_at), endedAt: dateOrNull(r.ended_at), revision: Number(r.revision),
    people: listOf(r.people), visitors: Number(r.visitors), linkVisits: Number(r.link_visits), openedAt: dateOrNull(r.opened_at),
  }
}
const one = (rows: unknown): PublicationRow | null => {
  const row = (rows as Raw[])[0]
  return row ? rowFrom(row) : null
}

/** One creation is published one step after the other, so that two who press at once see each other. */
export async function lockCreation(tx: OrgTx, workspaceId: string, creationId: string): Promise<void> {
  await tx.named('publications.lock')`select pg_advisory_xact_lock(hashtextextended(${`publications:${workspaceId}:${creationId}`}, 0))`
}

export async function findPublication(tx: OrgTx, id: string, { lock = false } = {}): Promise<PublicationRow | null> {
  if (lock) await tx.named('publications.find_lock')`select 1 from publications where org_id = ${tx.orgId} and id = ${id} for update`
  return one(await tx.named('publications.find')`select ${columns(tx)} from publications p where p.org_id = ${tx.orgId} and p.id = ${id}`)
}

export async function publicationOf(tx: OrgTx, workspaceId: string, creationId: string): Promise<PublicationRow | null> {
  return one(await tx.named('publications.of_creation')`
    select ${columns(tx)} from publications p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.creation_id = ${creationId} and p.ended_at is null`)
}

export async function countOpen(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('publications.count')<{ n: number }>`select count(*)::int as n from publications where org_id = ${tx.orgId} and ended_at is null`
  return row?.n ?? 0
}

export interface NewPublication {
  id: string
  workspaceId: string
  creationId: string
  title: string
  type: string
  hash: Uint8Array
  address: Uint8Array
  audience: PublicationAudience
  visitorsWrite: boolean
  asksModel: boolean
  version: number
  createdBy: string
  at: Date
  expiresAt: Date
}

export async function insertPublication(tx: OrgTx, p: NewPublication): Promise<void> {
  await tx.named('publications.insert')`
    insert into publications (org_id, id, workspace_id, creation_id, title, type, address_hash, address_encrypted, audience, visitors_write, asks_model, version, created_by, created_at, published_at, expires_at)
    values (${tx.orgId}, ${p.id}, ${p.workspaceId}, ${p.creationId}, ${p.title}, ${p.type}, ${p.hash}, ${p.address}, ${p.audience}, ${p.visitorsWrite}, ${p.asksModel}, ${p.version}, ${p.createdBy}, ${p.at}, ${p.at}, ${p.expiresAt})`
}

export interface PublicationChange {
  audience: PublicationAudience
  visitorsWrite: boolean
  asksModel: boolean
  version: number
  expiresAt: Date
}

export async function changePublication(tx: OrgTx, id: string, to: PublicationChange): Promise<void> {
  await tx.named('publications.change')`
    update publications set audience = ${to.audience}, visitors_write = ${to.visitorsWrite}, asks_model = ${to.asksModel}, version = ${to.version}, expires_at = ${to.expiresAt}, revision = revision + 1
    where org_id = ${tx.orgId} and id = ${id}`
}

/** A version came out: what the creation is called now, and when. */
export async function versionOut(tx: OrgTx, id: string, of: { title: string; type: string; at: Date }): Promise<void> {
  await tx.named('publications.version_out')`update publications set title = ${of.title}, type = ${of.type}, published_at = ${of.at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function changeAddress(tx: OrgTx, id: string, hash: Uint8Array, address: Uint8Array): Promise<void> {
  await tx.named('publications.address')`update publications set address_hash = ${hash}, address_encrypted = ${address} where org_id = ${tx.orgId} and id = ${id}`
}

/** Ids as PostgreSQL writes an array. Each was checked to be one. */
const idList = (ids: readonly string[]): string => `{${ids.join(',')}}`

export async function setPeople(tx: OrgTx, id: string, people: readonly string[], at: Date): Promise<void> {
  await tx.named('publications.people_clear')`delete from publication_people where org_id = ${tx.orgId} and publication_id = ${id} and not (user_id = any(${idList(people)}::uuid[]))`
  if (people.length > 0) {
    await tx.named('publications.people_add')`
      insert into publication_people (org_id, publication_id, user_id, created_at) select ${tx.orgId}, ${id}, unnest(${idList(people)}::uuid[]), ${at} on conflict do nothing`
  }
}

/** Ends it for everybody, and takes away what was kept with it. The files that are to be deleted; null: it had ended before. */
export async function markEnded(tx: OrgTx, id: string, at: Date, reason: 'person' | 'expired'): Promise<{ files: string[] } | null> {
  const ended = await tx.named('publications.end')`update publications set ended_at = ${at}, end_reason = ${reason}, revision = revision + 1, rows_bytes = 0 where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning 1`
  if (ended.length === 0) return null
  await tx.named('publications.end_rows')`delete from publication_rows where org_id = ${tx.orgId} and publication_id = ${id}`
  await tx.named('publications.end_people')`delete from publication_people where org_id = ${tx.orgId} and publication_id = ${id}`
  const files = await tx.named('publications.end_versions')<{ id: string }>`delete from publication_versions where org_id = ${tx.orgId} and publication_id = ${id} returning object_id as id`
  return { files: files.map((file) => file.id) }
}

// ── versions ─────────────────────────────────────────────────────────────────

export interface VersionRow extends PublicationVersion {
  objectId: string
  sha256: string
}

export async function versionsOf(tx: OrgTx, id: string): Promise<VersionRow[]> {
  const rows = await tx.named('publications.versions')<Raw>`
    select v.n, v.size_bytes, v.sha256, v.object_id, v.published_by, u.display_name, v.published_at from publication_versions v left join users u on u.id = v.published_by
    where v.org_id = ${tx.orgId} and v.publication_id = ${id} order by v.n desc`
  return rows.map((r) => ({
    n: Number(r.n), sizeBytes: Number(r.size_bytes), sha256: r.sha256 as string, objectId: r.object_id as string,
    publishedBy: r.published_by ? { userId: r.published_by as string, displayName: (r.display_name as string | null) ?? null } : null, publishedAt: date(r.published_at).toISOString(),
  }))
}

export interface NewVersion { n: number; objectId: string; sizeBytes: number; sha256: string; declares: readonly string[]; needs: readonly string[]; by: string; at: Date }

/** The files that are not needed any more: of the same version that was published before, and of the oldest ones above the limit. */
export async function putVersion(tx: OrgTx, id: string, v: NewVersion): Promise<string[]> {
  const words = (list: readonly string[]) => `{${list.map((word) => `"${word.replace(/[^a-z_]/g, '')}"`).join(',')}}`
  const before = await tx.named('publications.version_before')<{ id: string }>`delete from publication_versions where org_id = ${tx.orgId} and publication_id = ${id} and n = ${v.n} returning object_id as id`
  await tx.named('publications.version_put')`
    insert into publication_versions (org_id, publication_id, n, object_id, size_bytes, sha256, declares, needs, published_by, published_at)
    values (${tx.orgId}, ${id}, ${v.n}, ${v.objectId}, ${v.sizeBytes}, ${v.sha256}, ${words(v.declares)}::text[], ${words(v.needs)}::text[], ${v.by}, ${v.at})`
  const old = await tx.named('publications.versions_over')<{ id: string }>`
    delete from publication_versions where org_id = ${tx.orgId} and publication_id = ${id} and n in (
      select n from publication_versions where org_id = ${tx.orgId} and publication_id = ${id} order by published_at desc, n desc offset ${PUBLICATION_LIMITS.versions})
    returning object_id as id`
  return [...before, ...old].map((file) => file.id)
}

export async function fileOf(tx: OrgTx, id: string, n: number): Promise<{ objectId: string; sizeBytes: number } | null> {
  const [row] = await tx.named('publications.file')<{ objectId: string; sizeBytes: number }>`
    select object_id as "objectId", size_bytes as "sizeBytes" from publication_versions where org_id = ${tx.orgId} and publication_id = ${id} and n = ${n}`
  return row ?? null
}

// ── the lists ────────────────────────────────────────────────────────────────

const pattern = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`

export interface ListedRow extends PublicationRow { workspaceName: string | null }

export async function listPublications(tx: OrgTx, of: { at: Date; createdBy: string | null; search: string | null; before: { at: Date; id: string } | null; limit: number }): Promise<{ rows: ListedRow[]; total: number }> {
  const like = of.search === null ? null : pattern(of.search)
  const found = tx.fragment`p.org_id = ${tx.orgId} and p.ended_at is null and p.expires_at > ${of.at} and (${of.createdBy}::uuid is null or p.created_by = ${of.createdBy}::uuid)
    and (${like}::text is null or p.title ilike ${like} or exists (select 1 from users u where u.id = p.created_by and u.display_name ilike ${like}))`
  const rows = await tx.named('publications.list')<Raw>`
    select ${columns(tx)}, (select w.name from workspaces w where w.id = p.workspace_id and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted') as workspace_name from publications p
    where ${found} and (${of.before?.id ?? null}::uuid is null or (p.published_at, p.id) < (${of.before?.at ?? null}::timestamptz, ${of.before?.id ?? null}::uuid))
    order by p.published_at desc, p.id desc limit ${of.limit}`
  const [all] = await tx.named('publications.list_count')<{ total: number }>`select count(*)::int as total from publications p where ${found}`
  return { rows: rows.map((r) => ({ ...rowFrom(r), workspaceName: (r.workspace_name as string | null) ?? null })), total: all?.total ?? 0 }
}

// ── the organisation's rules ─────────────────────────────────────────────────

export interface KeptRules {
  rules: PublicationRules
  /** 0: the usual ones. */
  revision: number
}

export async function readRules(tx: OrgTx): Promise<KeptRules> {
  const [row] = await tx.named('publications.rules')<PublicationRules & { revision: number }>`select reach, days, asks_model as "asksModel", revision from publication_rules where org_id = ${tx.orgId}`
  if (!row) return { rules: PUBLICATION_RULES, revision: 0 }
  const { revision, ...rules } = row
  return { rules, revision }
}

export async function writeRules(tx: OrgTx, rules: PublicationRules, by: string, at: Date): Promise<void> {
  await tx.named('publications.rules_save')`
    insert into publication_rules (org_id, reach, days, asks_model, updated_at, updated_by) values (${tx.orgId}, ${rules.reach}, ${rules.days}, ${rules.asksModel}, ${at}, ${by})
    on conflict (org_id) do update set reach = excluded.reach, days = excluded.days, asks_model = excluded.asks_model, revision = publication_rules.revision + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
}

export async function lockRules(tx: OrgTx): Promise<void> {
  await tx.named('publications.rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`publication-rules:${tx.orgId}`}, 0))`
}

/** Pages that are out and for one of these audiences. */
export async function countFor(tx: OrgTx, audiences: readonly PublicationAudience[], at: Date): Promise<number> {
  if (audiences.length === 0) return 0
  const [row] = await tx.named('publications.count_for')<{ n: number }>`
    select count(*)::int as n from publications where org_id = ${tx.orgId} and ended_at is null and expires_at > ${at} and audience = any(${`{${audiences.join(',')}}`}::text[])`
  return row?.n ?? 0
}

/** No page of the organisation is out longer than this from now on. Its `revision` stays: who changes something else of it meanwhile takes nothing back. */
export async function capExpiry(tx: OrgTx, until: Date): Promise<void> {
  await tx.named('publications.cap')`update publications set expires_at = ${until} where org_id = ${tx.orgId} and ended_at is null and expires_at > ${until}`
}

export async function membersAmong(tx: OrgTx, userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return []
  const rows = await tx.named('publications.members')<{ userId: string }>`select user_id as "userId" from memberships where org_id = ${tx.orgId} and user_id = any(${idList(userIds)}::uuid[])`
  return rows.map((row) => row.userId)
}

// ── visitors ─────────────────────────────────────────────────────────────────

/** Whose page an address opens, for somebody whose organisation is not known yet. One that is suspended or being deleted shows nothing. */
export async function publicationByAddress(tx: Tx, hash: Uint8Array): Promise<{ orgId: string; id: string } | null> {
  const [row] = await tx.named('publications.by_address')<{ orgId: string; id: string }>`
    select p.org_id as "orgId", p.id from publications p join organizations o on o.id = p.org_id
    where p.address_hash = ${hash} and p.ended_at is null and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`
  return row ?? null
}

/** Null for a personal space, whose name is only a word for its owner. */
export async function organisationName(tx: OrgTx): Promise<string | null> {
  const [row] = await tx.named('publications.organisation')<{ name: string }>`select name from organizations where id = ${tx.orgId} and not personal`
  return row?.name ?? null
}

export async function countPerson(tx: OrgTx, id: string, userId: string, at: Date): Promise<void> {
  await tx.named('publications.visit_person')`
    insert into publication_visitors (org_id, publication_id, user_id, first_at, last_at) values (${tx.orgId}, ${id}, ${userId}, ${at}, ${at})
    on conflict (org_id, publication_id, user_id) do update set last_at = greatest(publication_visitors.last_at, excluded.last_at), visits = publication_visitors.visits + 1`
}
export async function countLink(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('publications.visit_link')`update publications set link_visits = link_visits + 1, link_visited_at = greatest(link_visited_at, ${at}) where org_id = ${tx.orgId} and id = ${id}`
}

// ── what is kept with a page ─────────────────────────────────────────────────

/** `withNames`: who wrote each row, for people of the organisation. */
export async function readRows(tx: OrgTx, id: string, withNames: boolean): Promise<Array<{ name: string; rows: PublishedRow[] }>> {
  const rows = await tx.named('publications.rows')<Raw>`
    select r.collection, r.id, r.data, r.updated_at, r.written_by, case when ${withNames} then (select u.display_name from users u where u.id = r.user_id) end as person
    from publication_rows r where r.org_id = ${tx.orgId} and r.publication_id = ${id} and r.data is not null order by r.collection collate "C", r.n, r.id collate "C"`
  const collections = new Map<string, PublishedRow[]>()
  for (const r of rows) {
    const name = r.collection as string
    const list = collections.get(name) ?? []
    collections.set(name, list)
    list.push({ id: r.id as string, data: r.data as PublishedRow['data'], updatedAt: date(r.updated_at).toISOString(), by: r.written_by as 'agent' | 'user', person: r.person ? { name: (r.person as string).slice(0, 200) } : null })
  }
  return [...collections].map(([name, rows]) => ({ name, rows }))
}

export interface KeptRow { data: unknown; bytes: number; n: number }

/** Locks the page, so that writers come one after the other. Null: it ended meanwhile. */
export async function lockRows(tx: OrgTx, id: string): Promise<{ rev: number; bytes: number; rows: number; collections: string[] } | null> {
  const [page] = await tx.named('publications.rows_lock')<{ rev: string; bytes: number }>`select rows_rev::text as rev, rows_bytes as bytes from publications where org_id = ${tx.orgId} and id = ${id} and ended_at is null for update`
  if (!page) return null
  const there = await tx.named('publications.rows_count')<{ collection: string; rows: number }>`
    select collection, count(*)::int as rows from publication_rows where org_id = ${tx.orgId} and publication_id = ${id} and data is not null group by collection`
  return { rev: Number(page.rev), bytes: page.bytes, rows: there.reduce((sum, one) => sum + one.rows, 0), collections: there.map((one) => one.collection) }
}

export async function readRow(tx: OrgTx, id: string, collection: string, rowId: string): Promise<KeptRow | null> {
  const [row] = await tx.named('publications.row')<{ data: unknown; bytes: number; n: string }>`
    select data, bytes, n::text as n from publication_rows where org_id = ${tx.orgId} and publication_id = ${id} and collection = ${collection} and id = ${rowId} and data is not null`
  return row ? { ...row, n: Number(row.n) } : null
}

export async function putRow(tx: OrgTx, id: string, row: { collection: string; id: string; n: number; json: string; bytes: number; userId: string | null; at: Date }): Promise<void> {
  await tx.named('publications.row_put')`
    insert into publication_rows (org_id, publication_id, collection, id, n, data, bytes, is_visitors, updated_at, written_by, user_id)
    values (${tx.orgId}, ${id}, ${row.collection}, ${row.id}, ${row.n}, ${row.json}::text::jsonb, ${row.bytes}, true, ${row.at}, 'user', ${row.userId})
    on conflict (org_id, publication_id, collection, id) do update set data = excluded.data, bytes = excluded.bytes, is_visitors = true, updated_at = excluded.updated_at, written_by = 'user', user_id = excluded.user_id`
}

/** One that came with the creation is remembered as deleted, so that the next version does not bring it back. */
export async function dropRow(tx: OrgTx, id: string, collection: string, rowId: string, at: Date): Promise<void> {
  await tx.named('publications.row_drop')`
    update publication_rows set data = null, bytes = 0, is_visitors = true, updated_at = ${at}, user_id = null where org_id = ${tx.orgId} and publication_id = ${id} and collection = ${collection} and id = ${rowId}`
}

export async function rowsChanged(tx: OrgTx, id: string, to: { rev: number; bytes: number }): Promise<void> {
  await tx.named('publications.rows_changed')`update publications set rows_rev = ${to.rev}, rows_bytes = ${to.bytes} where org_id = ${tx.orgId} and id = ${id}`
}

/** What the creation keeps now takes the place of what it kept when it was published before. What visitors wrote, changed or deleted stays. */
export async function bringRows(tx: OrgTx, id: string, collections: PublicationsRows, at: Date): Promise<void> {
  const rows = collections.flatMap(({ name, rows }) => rows.map((row, i) => ({ collection: name, id: row.id, n: i, data: row.data, updated_at: row.updatedAt, written_by: row.by, bytes: Buffer.byteLength(JSON.stringify(row.data)) })))
  await tx.named('publications.rows_clear')`delete from publication_rows where org_id = ${tx.orgId} and publication_id = ${id} and not is_visitors`
  if (rows.length > 0) {
    await tx.named('publications.rows_bring')`
      insert into publication_rows (org_id, publication_id, collection, id, n, data, bytes, is_visitors, updated_at, written_by)
      select ${tx.orgId}, ${id}, r.collection, r.id, r.n - 1000000, r.data, r.bytes, false, coalesce(r.updated_at, ${at}), r.written_by
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(collection text, id text, n bigint, data jsonb, bytes integer, updated_at timestamptz, written_by text)
      where r.data is not null
      on conflict do nothing`
  }
  await tx.named('publications.rows_brought')`
    update publications p set rows_rev = p.rows_rev + 1, rows_bytes = (select coalesce(sum(r.bytes), 0)::int from publication_rows r where r.org_id = p.org_id and r.publication_id = p.id)
    where p.org_id = ${tx.orgId} and p.id = ${id}`
}

// ── the sweep ────────────────────────────────────────────────────────────────

export async function overduePublications(tx: Tx, at: Date): Promise<Array<{ orgId: string; id: string }>> {
  return tx.named('publications.overdue')<{ orgId: string; id: string }>`select org_id as "orgId", id from publications where ended_at is null and expires_at <= ${at} order by expires_at limit 500`
}

export async function deleteOldPublications(tx: Tx, at: Date): Promise<number> {
  const rows = await tx.named('publications.delete_old')`delete from publications where ended_at < ${new Date(at.getTime() - PUBLICATION_KEPT_MS)} returning 1`
  return rows.length
}
