/** OLD-7: the rows of what was published of an old system, and of its files (docs/specs/publish-old-system.md). */
import type { OrgTx } from '@nexgile/db'
import type { OldSystemFileRules, OldSystemForm, OldSystemHolds, OldSystemPublicationFailure, OldSystemPublicationState } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { StoredSnapshot, RuleChange } from './compare.ts'

/** Against the publication before with the same choice: how many rules are different, and the first of them, by id. */
export interface StoredChanges {
  since: string
  counts: Record<RuleChange['change'], number>
  first: RuleChange[]
}

export interface PublicationRow {
  id: string
  projectId: string
  systemId: string
  number: number
  rules: OldSystemFileRules
  /** In the order of their ids; null: all. */
  areas: string[] | null
  forms: OldSystemForm[]
  state: OldSystemPublicationState
  failure: OldSystemPublicationFailure | null
  failureRuleId: string | null
  isWhole: boolean | null
  documentIds: string[]
  fileIds: string[]
  check: string | null
  madeAt: Date | null
  holds: OldSystemHolds | null
  changes: StoredChanges | null
  requestedBy: string | null
  createdAt: Date
  finishedAt: Date | null
  expiresAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", system_id as "systemId", number, rules, areas, forms, state, failure, failure_rule_id as "failureRuleId", is_whole as "isWhole", document_ids as "documentIds", file_ids as "fileIds",
  check_number as "check", made_at as "madeAt", holds, changes, requested_by as "requestedBy", created_at as "createdAt", finished_at as "finishedAt", expires_at as "expiresAt"`

export interface FileRow {
  id: string
  publicationId: string
  form: OldSystemForm
  objectId: string
  name: string
  bytes: number
  sha256: string
}

/** One that is not finished after this long never will be: its job is dead. */
export const LOST_AFTER_MS = 3_600_000

/** One publishing of a system is begun, or finished, at a time. */
export async function lockPublications(tx: OrgTx, systemId: string): Promise<void> {
  await tx.named('specs.old_system_files.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.old_system_files:${tx.orgId}:${systemId}`}, 0))`
}

/** The newest first. */
export const listPublications = (tx: OrgTx, systemId: string, limit: number): Promise<PublicationRow[]> =>
  tx.named('specs.old_system_files.list')<PublicationRow>`select ${COLUMNS(tx)} from old_system_publications where org_id = ${tx.orgId} and system_id = ${systemId} order by number desc limit ${limit}`

export async function readPublication(tx: OrgTx, id: string): Promise<PublicationRow | null> {
  const [row] = await tx.named('specs.old_system_files.get')<PublicationRow>`select ${COLUMNS(tx)} from old_system_publications where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** Those that are asked for and not made yet. */
export const openPublications = (tx: OrgTx, systemId: string, since: Date): Promise<PublicationRow[]> =>
  tx.named('specs.old_system_files.open')<PublicationRow>`
    select ${COLUMNS(tx)} from old_system_publications where org_id = ${tx.orgId} and system_id = ${systemId} and state in ('waiting', 'working') and created_at > ${since} order by number desc`

/** For the step of the old system: whether files are being made, and the newest ones that are. */
export async function publishedOf(tx: OrgTx, systemId: string, at: Date): Promise<{ isMaking: boolean; newest: { number: number; at: string; rules: number; confirmed: number } | null }> {
  const making = await openPublications(tx, systemId, new Date(at.getTime() - LOST_AFTER_MS))
  const [newest] = await tx.named('specs.old_system_files.newest')<{ number: number; at: Date; holds: OldSystemHolds }>`
    select number, created_at as at, holds from old_system_publications where org_id = ${tx.orgId} and system_id = ${systemId} and state = 'ready' order by number desc limit 1`
  return { isMaking: making.length > 0, newest: newest ? { number: newest.number, at: newest.at.toISOString(), rules: newest.holds.rules, confirmed: newest.holds.confirmed } : null }
}

export async function insertPublication(tx: OrgTx, p: Pick<PublicationRow, 'id' | 'projectId' | 'systemId' | 'rules' | 'areas' | 'forms' | 'isWhole' | 'createdAt' | 'expiresAt'> & { requestedBy: string }): Promise<PublicationRow> {
  const [row] = await tx.named('specs.old_system_files.insert')<PublicationRow>`
    insert into old_system_publications (id, org_id, project_id, system_id, number, rules, areas, forms, is_whole, requested_by, created_at, expires_at)
    values (${p.id}, ${tx.orgId}, ${p.projectId}, ${p.systemId}, (select coalesce(max(number), 0) + 1 from old_system_publications where org_id = ${tx.orgId} and system_id = ${p.systemId}),
      ${p.rules}, ${p.areas === null ? null : uuidArray(p.areas)}::uuid[], ${textArray(p.forms)}::text[], ${p.isWhole}, ${p.requestedBy}, ${p.createdAt}, ${p.expiresAt})
    returning ${COLUMNS(tx)}`
  return row!
}

/** Takes it to make it; null when it is gone, or made by an earlier run. */
export async function takePublication(tx: OrgTx, id: string): Promise<PublicationRow | null> {
  const [row] = await tx.named('specs.old_system_files.take')<PublicationRow>`
    update old_system_publications set state = 'working' where org_id = ${tx.orgId} and id = ${id} and state in ('waiting', 'working') returning ${COLUMNS(tx)}`
  return row ?? null
}

/** When this content was published first; null: never before. */
export async function madeFirst(tx: OrgTx, systemId: string, check: string): Promise<Date | null> {
  const [row] = await tx.named('specs.old_system_files.made_first')<{ at: Date | null }>`
    select min(made_at) as at from old_system_publications where org_id = ${tx.orgId} and system_id = ${systemId} and check_number = ${check}`
  return row?.at ?? null
}

/** The newest one that is ready with the same choice, for the same readers, with what its rules were. */
export async function publicationBefore(tx: OrgTx, p: Pick<PublicationRow, 'systemId' | 'rules' | 'areas' | 'requestedBy'>, isWhole: boolean): Promise<{ id: string; createdAt: Date; check: string; changes: StoredChanges | null; snapshot: StoredSnapshot | null } | null> {
  const [row] = await tx.named('specs.old_system_files.before')<{ id: string; createdAt: Date; check: string; changes: StoredChanges | null; snapshot: StoredSnapshot | null }>`
    select id, created_at as "createdAt", check_number as "check", changes, snapshot from old_system_publications
    where org_id = ${tx.orgId} and system_id = ${p.systemId} and state = 'ready' and rules = ${p.rules} and areas is not distinct from ${p.areas === null ? null : uuidArray(p.areas)}::uuid[]
      and is_whole = ${isWhole} and (${isWhole} or requested_by = ${p.requestedBy}::uuid)
    order by number desc limit 1`
  return row ?? null
}

export interface Made {
  isWhole: boolean
  documentIds: readonly string[]
  fileIds: readonly string[]
  check: string
  madeAt: Date
  holds: OldSystemHolds
  changes: StoredChanges | null
  snapshot: StoredSnapshot
}

/** False when it is gone meanwhile, with its system or its project. Only the newest of a choice keeps what its rules were. */
export async function writeReady(tx: OrgTx, p: Pick<PublicationRow, 'id' | 'projectId' | 'expiresAt'>, made: Made, files: ReadonlyArray<Omit<FileRow, 'publicationId'>>, before: string | null, at: Date): Promise<boolean> {
  const done = await tx.named('specs.old_system_files.ready')<{ id: string }>`
    update old_system_publications set state = 'ready', is_whole = ${made.isWhole}, document_ids = ${uuidArray(made.documentIds)}::uuid[], file_ids = ${uuidArray(made.fileIds)}::uuid[], check_number = ${made.check}, made_at = ${made.madeAt},
      holds = (${{ v: made.holds }}::jsonb) -> 'v', changes = nullif((${{ v: made.changes }}::jsonb) -> 'v', 'null'::jsonb), snapshot = (${{ v: made.snapshot }}::jsonb) -> 'v', finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${p.id} and state = 'working' returning id`
  if (done.length === 0) return false
  if (before !== null) await tx.named('specs.old_system_files.forget_snapshot')`update old_system_publications set snapshot = null where org_id = ${tx.orgId} and id = ${before}`
  await tx.named('specs.old_system_files.insert_files')`
    insert into old_system_publication_files (id, org_id, project_id, publication_id, form, object_id, name, size_bytes, sha256, expires_at)
    select x.id, ${tx.orgId}, ${p.projectId}, ${p.id}, x.form, x."objectId", x.name, x.bytes, x.sha256, ${p.expiresAt}
    from jsonb_to_recordset((${{ v: files }}::jsonb) -> 'v') as x(id uuid, form text, "objectId" uuid, name text, bytes bigint, sha256 text)`
  return true
}

export async function writeFailed(tx: OrgTx, id: string, failure: OldSystemPublicationFailure, ruleId: string | null, at: Date): Promise<boolean> {
  return (
    (await tx.named('specs.old_system_files.failed')`
      update old_system_publications set state = 'failed', failure = ${failure}, failure_rule_id = ${ruleId}, finished_at = ${at} where org_id = ${tx.orgId} and id = ${id} and state in ('waiting', 'working') returning id`).length > 0
  )
}

export const filesOf = async (tx: OrgTx, publicationIds: readonly string[]): Promise<FileRow[]> =>
  tx.named('specs.old_system_files.files')<FileRow>`
    select id, publication_id as "publicationId", form, object_id as "objectId", name, size_bytes::float8 as bytes, sha256 from old_system_publication_files
    where org_id = ${tx.orgId} and publication_id = any(${uuidArray(publicationIds)}::uuid[]) order by form`

/** Takes the oldest ones away beyond so many, but none that is still made; answers the objects of their files. */
export async function dropOldest(tx: OrgTx, systemId: string, keep: number): Promise<string[]> {
  const old = await tx.named('specs.old_system_files.oldest')<{ id: string }>`
    select id from old_system_publications where org_id = ${tx.orgId} and system_id = ${systemId} and state in ('ready', 'failed') order by number desc offset ${keep}`
  if (old.length === 0) return []
  const files = await filesOf(tx, old.map((p) => p.id))
  await tx.named('specs.old_system_files.drop')`delete from old_system_publications where org_id = ${tx.orgId} and id = any(${uuidArray(old.map((p) => p.id))}::uuid[])`
  return files.map((f) => f.objectId)
}

/** Files with words of a handbook file that goes; the objects of them. */
export async function dropFilesQuoting(tx: OrgTx, knowledgeFileId: string): Promise<string[]> {
  const rows = await tx.named('specs.old_system_files.drop_quoting')<{ objectId: string }>`
    delete from old_system_publication_files f using old_system_publications p
    where f.org_id = ${tx.orgId} and p.org_id = f.org_id and p.id = f.publication_id and p.file_ids @> ${uuidArray([knowledgeFileId])}::uuid[] returning f.object_id as "objectId"`
  return rows.map((r) => r.objectId)
}

export async function namesInFiles(tx: OrgTx, systemId: string): Promise<boolean> {
  const [row] = await tx.named('specs.old_system_files.names')<{ names: boolean }>`select names_in_files as names from old_systems where org_id = ${tx.orgId} and id = ${systemId}`
  return row?.names ?? false
}

/** Whether it was the other way before. */
export async function setNamesInFiles(tx: OrgTx, systemId: string, names: boolean, at: Date): Promise<boolean> {
  return (await tx.named('specs.old_system_files.set_names')`update old_systems set names_in_files = ${names}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${systemId} and names_in_files <> ${names} returning id`).length > 0
}
