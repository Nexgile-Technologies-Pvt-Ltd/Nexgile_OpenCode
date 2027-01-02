/**
 * SRC-2 (#893): the rows of `knowledge_connections`, in the organisation's transaction.
 *
 * The credential is encrypted with the organisation's key (PLT-09, `{ label: 'knowledge-connection', id: <connection> }`,
 * which binds it to its row) and decrypted only by `credentialOf`, to sign in. No other function reads the column, so no
 * answer, log line or audit row can hold it. The names, addresses and tenants in a row are the customer's: an Owner or
 * Admin sees them, a log line and an audit row have ids and codes only.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeConnection, KnowledgeConnectionKind, KnowledgeConnectionProblem, KnowledgeConnectionState, KnowledgeValidityColumns } from '@nexgile/platform-client'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import { isQuiet, relayJson, relaysOf, type RelayRow } from '../../relay/store.ts'
import { forgetSourceOwners } from '../owners/store.ts'
import { ownersOn } from '../owners/switch.ts'
import { syncSoon } from '../sync.ts'
import { toolJson, toolRows, type ToolRow } from '../systems/store.ts'
import { validityOn } from '../validity/switch.ts'
import { careOn, endedAfter, endedAt, isReadAsThere, READABLE_AFTER_END_DAYS } from './access.ts'
import { driveAddress } from './google-drives.ts'
import type { ConnectionConfig, ConnectionCredential, StoredPlace } from './kinds.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const CREDENTIAL_LABEL = 'knowledge-connection'

/** What the column holds. `expired` is not stored: the end date says it. */
export type StoredState = Exclude<KnowledgeConnectionState, 'expired'>

export interface ConnectionRow {
  id: string
  kind: KnowledgeConnectionKind
  name: string
  config: ConnectionConfig
  credentialExpiresAt: Date | null
  state: StoredState
  lastCheckedAt: Date | null
  lastErrorCode: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  sourceCount: number
  fileCount: number
  /** TRC-4: null while the kill switch is off. */
  validFromColumn: string | null
  validToColumn: string | null
  validFiles: number
  /** TRC-5: null while the kill switch is off. */
  ownerColumn: string | null
  /** SRC-9: since when the document system lets it in no more; null while it does. */
  accessEndedAt: Date | null
  /** SRC-9: whether files of it are read by whom the document system names. */
  readAsThere: boolean
  /** SRC-9: `specs.knowledge_connection_care` is on, so they are read for some days after the access ended. */
  cared: boolean
  /** SRC-9: the member who looks after it; null: nobody does. */
  responsibleId: string | null
  responsibleName: string | null
  /** SRC-10: of a connection of the kind `relay`. */
  relay?: RelayRow
  /** Of a connection of the kind `mcp`. */
  tools?: ToolRow[]
}

/** SRC-9: when the files close that are read by whom the document system names, for an access that ends at `end`; null: none do. */
export const filesCloseAt = (row: Pick<ConnectionRow, 'readAsThere'>, end: Date): Date | null => (row.readAsThere ? new Date(end.getTime() + READABLE_AFTER_END_DAYS * 86_400_000) : null)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function stateOf(row: Pick<ConnectionRow, 'state' | 'credentialExpiresAt' | 'lastErrorCode'>, now: number): KnowledgeConnectionState {
  if (row.state === 'paused') return 'paused'
  return (row.credentialExpiresAt && row.credentialExpiresAt.getTime() <= now) || row.lastErrorCode === 'credential_expired' ? 'expired' : row.state
}

export const connectionJson = (row: ConnectionRow, now: number): KnowledgeConnection => {
  const closes = row.accessEndedAt && row.cared ? filesCloseAt(row, row.accessEndedAt) : null
  // SRC-10: nothing tells us that a relay is gone but the time since it was heard of
  const isGone = row.relay !== undefined && row.state === 'ok' && isQuiet(row.relay, now)
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    state: isGone ? 'failing' : stateOf(row, now),
    tenant: row.config.tenant ?? null,
    clientId: row.config.clientId ?? null,
    address: row.config.address ?? null,
    account: row.config.account ?? null,
    credential: row.config.credential,
    ...(row.config.relay ? { through: row.config.relay } : {}),
    credentialExpiresAt: row.credentialExpiresAt?.toISOString() ?? null,
    places: row.config.places.map(({ ref, name, access, writable, readers, tooStrong, system, problem }) => ({ ref, name, access, writable: writable ?? false, ...(readers ? { readers } : {}), ...(tooStrong ? { tooStrong } : {}), ...(system ? { system } : {}), ...(problem ? { problem } : {}) })),
    missingRights: row.config.missingRights ?? [],
    excessRights: row.config.excessRights ?? [],
    ...(row.config.missingReaderRights ? { missingReaderRights: row.config.missingReaderRights } : {}),
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastErrorCode: isGone ? 'relay_away' : row.lastErrorCode,
    sourceCount: Number(row.sourceCount),
    fileCount: Number(row.fileCount),
    ...(row.validFromColumn || row.validToColumn ? { validityColumns: { from: row.validFromColumn, to: row.validToColumn, files: Number(row.validFiles) } } : {}),
    ...(row.ownerColumn ? { ownerColumn: row.ownerColumn } : {}),
    ...(row.accessEndedAt ? { accessEndedAt: row.accessEndedAt.toISOString() } : {}),
    ...(closes ? { filesCloseAt: closes.toISOString() } : {}),
    ...(row.config.ownAccount === undefined ? {} : { ownAccount: row.config.ownAccount }),
    responsible: row.responsibleId ? { userId: row.responsibleId, name: row.responsibleName } : null,
    ...(row.relay ? { relay: relayJson(row.relay, now) } : {}),
    ...(row.kind === 'mcp' ? { tools: (row.tools ?? []).map(toolJson) } : {}),
    // who signed in there, and whether the reader did, is routes.ts's to say
    ...(row.config.credential === 'people' ? { signIn: { mine: 'needed' as const, people: 0 } } : {}),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * SRC-9: who looks after the connection `c`: who made it, or the one it was passed on to (SGN-9, `handover_things`). One who
 * is no member any more does not.
 */
const responsibleOf = (tx: OrgTx) => tx.fragment`
  select m.user_id::text as id, case when u.deleted_at is null then u.display_name end as name
  from (select 1) one left join handover_things h on h.org_id = c.org_id and h.kind = 'connection' and h.object_id = 'knowledge:' || c.id
    join memberships m on m.org_id = c.org_id and m.user_id = case h.state when 'kept' then h.owner_user_id when 'asked' then h.from_user_id when 'left' then null when 'nobody' then null else c.created_by end
    join users u on u.id = m.user_id`

export async function listConnections(tx: OrgTx, id: string | null = null): Promise<ConnectionRow[]> {
  if (id !== null && !UUID.test(id)) return []
  // SRC-6: who manages connections is told how many files each has, whoever may read them
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.connections.list')<ConnectionRow>`
    select c.id, c.kind, c.name, c.config, c.credential_expires_at as "credentialExpiresAt", c.state, c.last_checked_at as "lastCheckedAt",
      c.last_error_code as "lastErrorCode", c.created_by as "createdBy", c.created_at as "createdAt", c.updated_at as "updatedAt",
      n.sources + t.projects + g.files + y.projects as "sourceCount", n.files + t.tickets + g.frames as "fileCount", v.*,
      ${endedAt(tx)} as "accessEndedAt", ${careOn(tx.orgId)}::boolean as cared,
      exists (select 1 from knowledge_sources s where s.org_id = c.org_id and s.connection_id = c.id and ${isReadAsThere(tx)}) as "readAsThere", r.id as "responsibleId", r.name as "responsibleName"
    from knowledge_connections c
      left join lateral (${responsibleOf(tx)}) r on true
      cross join lateral (
        select count(*)::int as sources,
          coalesce(sum((select count(*) from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.status <> 'deleted')), 0)::int as files
        from knowledge_sources s where s.org_id = c.org_id and s.connection_id = c.id and s.state <> 'preview'
      ) n
      -- JSY-1: the projects of a tracker and their tickets
      cross join lateral (
        select count(*)::int as projects, coalesce(sum((select count(*) from tracker_items i where i.org_id = p.org_id and i.tracker_id = p.id)), 0)::int as tickets
        from tracker_projects p where p.org_id = c.org_id and p.connection_id = c.id
      ) t
      -- DSI-5: the files in Figma that projects chose, and the frames that are read of them
      cross join lateral (
        select count(*)::int as files, coalesce(sum((select count(*) from figma_frames x where x.org_id = m.org_id and x.file_id = m.id)), 0)::int as frames
        from figma_files m where m.org_id = c.org_id and m.connection_id = c.id
      ) g
      -- the projects whose agent may ask an MCP server
      cross join lateral (select count(*)::int as projects from project_connected_systems y where y.org_id = c.org_id and y.connection_id = c.id) y
      cross join lateral (
        select case when ${validityOn(tx.orgId)} then c.valid_from_column end as "validFromColumn", case when ${validityOn(tx.orgId)} then c.valid_to_column end as "validToColumn",
          case when ${ownersOn(tx.orgId)} then c.owner_column end as "ownerColumn",
          (select count(*)::int from knowledge_files f join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
            where coalesce(c.valid_from_column, c.valid_to_column) is not null and s.org_id = c.org_id and s.connection_id = c.id and f.status <> 'deleted' and (f.valid_source_from is not null or f.valid_source_to is not null)) as "validFiles"
      ) v
    where c.org_id = ${tx.orgId} and (${id}::uuid is null or c.id = ${id}::uuid)
    order by ${nameOrder(tx, tx.fragment`c.name`)}, c.id`)
  const relays = rows.some((r) => r.kind === 'relay') ? await relaysOf(tx) : null
  const tools = rows.some((r) => r.kind === 'mcp') ? await toolRows(tx, id) : []
  return rows.map((row) => {
    const relay = relays?.get(row.id)
    return { ...row, ...(relay ? { relay } : {}), ...(row.kind === 'mcp' ? { tools: tools.filter((t) => t.connectionId === row.id) } : {}) }
  })
}

export async function findConnection(tx: OrgTx, id: string): Promise<ConnectionRow | null> {
  return (await listConnections(tx, id))[0] ?? null
}

/** The kind of the connection that a source is read through; null for one without, and for none. */
export async function kindOfSource(tx: OrgTx, sourceId: string): Promise<KnowledgeConnectionKind | null> {
  if (!UUID.test(sourceId)) return null
  const [row] = await tx.named('knowledge.connections.kind_of_source')<{ kind: KnowledgeConnectionKind }>`
    select c.kind from knowledge_sources s join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id where s.id = ${sourceId} and s.org_id = ${tx.orgId}`
  return row?.kind ?? null
}

/** Locks the row until the transaction ends; null when there is none. */
export async function lockConnection(tx: OrgTx, id: string): Promise<ConnectionRow | null> {
  if (!UUID.test(id)) return null
  const [row] = await tx.named('knowledge.connections.lock')`select 1 from knowledge_connections where id = ${id} and org_id = ${tx.orgId} for update`
  return row ? findConnection(tx, id) : null
}

const encoded = async (tx: OrgTx, encrypt: EncryptForOrg, id: string, credential: ConnectionCredential) => packEncrypted(await encrypt(tx, { label: CREDENTIAL_LABEL, id }, JSON.stringify(credential)))

export async function insertConnection(
  tx: OrgTx,
  encrypt: EncryptForOrg,
  row: { id: string; kind: KnowledgeConnectionKind; name: string; config: ConnectionConfig; credential: ConnectionCredential; expiresAt: Date | null; problem: KnowledgeConnectionProblem | null; checkedAt: Date; createdBy: string },
): Promise<void> {
  await tx.named('knowledge.connections.insert')`
    insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, credential_expires_at, state, last_checked_at, last_error_code, created_by)
    values (${row.id}, ${tx.orgId}, ${row.kind}, ${row.name}, ${JSON.stringify(row.config)}::text::jsonb, ${await encoded(tx, encrypt, row.id, row.credential)}, ${row.expiresAt},
      ${row.problem ? 'failing' : 'ok'}, ${row.checkedAt}, ${row.problem}, ${row.createdBy})`
}

/** The credential in plain text, to sign in with it now, and a mark that changes with it (`isSameCredential`). */
export async function credentialOf(tx: OrgTx, decrypt: DecryptForOrg, id: string): Promise<{ credential: ConnectionCredential; mark: string } | null> {
  const [row] = await tx.named('knowledge.connections.credential')<{ encrypted: Uint8Array; mark: string }>`
    select credential_encrypted as encrypted, encode(sha256(credential_encrypted), 'hex') as mark from knowledge_connections where id = ${id} and org_id = ${tx.orgId}`
  if (!row) return null
  const plain = await decrypt(tx, { label: CREDENTIAL_LABEL, id }, unpackEncrypted(new Uint8Array(row.encrypted)))
  return { credential: JSON.parse(new TextDecoder().decode(plain)) as ConnectionCredential, mark: row.mark }
}

/** Whether the stored credential is still the one that was read with this mark. */
export async function isSameCredential(tx: OrgTx, id: string, mark: string): Promise<boolean> {
  const [row] = await tx.named('knowledge.connections.same')<{ same: boolean }>`
    select encode(sha256(credential_encrypted), 'hex') = ${mark} as same from knowledge_connections where id = ${id} and org_id = ${tx.orgId}`
  return row?.same === true
}

export async function storeCredential(tx: OrgTx, encrypt: EncryptForOrg, id: string, credential: ConnectionCredential, expiresAt: Date | null): Promise<void> {
  await tx.named('knowledge.connections.set_credential')`
    update knowledge_connections set credential_encrypted = ${await encoded(tx, encrypt, id, credential)}, credential_expires_at = ${expiresAt}, updated_at = now()
    where id = ${id} and org_id = ${tx.orgId}`
}

export async function storeSettings(tx: OrgTx, id: string, set: { name: string; config: ConnectionConfig }): Promise<void> {
  await tx.named('knowledge.connections.update')`
    update knowledge_connections set name = ${set.name}, config = ${JSON.stringify(set.config)}::text::jsonb, updated_at = now() where id = ${id} and org_id = ${tx.orgId}`
}

/** What a check found. A paused connection stays paused. */
export async function storeCheck(tx: OrgTx, id: string, found: { config: ConnectionConfig; problem: KnowledgeConnectionProblem | null; at: Date }): Promise<void> {
  await tx.named('knowledge.connections.checked')`
    update knowledge_connections set config = ${JSON.stringify(found.config)}::text::jsonb, last_checked_at = ${found.at}, last_error_code = ${found.problem}, access_ended_at = ${endedAfter(tx, found.problem, found.at)},
      state = case when state = 'paused' then state else ${found.problem ? 'failing' : 'ok'} end
    where id = ${id} and org_id = ${tx.orgId}`
}

export async function storeState(tx: OrgTx, id: string, state: StoredState): Promise<void> {
  await tx.named('knowledge.connections.state')`update knowledge_connections set state = ${state}, updated_at = now() where id = ${id} and org_id = ${tx.orgId}`
}

export async function deleteConnectionRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('knowledge.connections.delete')`delete from knowledge_connections where id = ${id} and org_id = ${tx.orgId}`
}

/** Google Drive: the shared drives that the connection's sources copy from, each once. */
export async function drivesInUse(tx: OrgTx, connectionId: string): Promise<Array<{ id: string; ref: string; name: string | null }>> {
  const rows = await tx.named('knowledge.connections.drives')<{ id: string; name: string | null }>`
    select settings ->> 'driveId' as id, min(place -> 'names' ->> 0) as name from knowledge_sources
    where org_id = ${tx.orgId} and connection_id = ${connectionId} and state <> 'preview' and settings ? 'driveId' group by 1 order by 1`
  return rows.map(({ id, name }) => ({ id, ref: driveAddress(id), name }))
}

/** The found places over the ones that are chosen now: a place that was added or taken out during a check is left as it is. One that has another name there now is known by its id. */
export function mergePlaces(chosen: readonly StoredPlace[], found: readonly StoredPlace[]): StoredPlace[] {
  const byRef = new Map(found.map((p) => [p.ref.toLowerCase(), p]))
  const byId = new Map(found.flatMap((p) => (p.id === null ? [] : [[p.id, p] as const])))
  return chosen.map((p) => byRef.get(p.ref.toLowerCase()) ?? (p.id === null ? undefined : byId.get(p.id)) ?? p)
}

/** The sources of a connection, locked. One that was counted and not started (`preview`) is not one yet. */
export async function lockSourcesOf(tx: OrgTx, connectionId: string): Promise<Array<{ id: string; projectId: string | null; kind: string; name: string; state: string; files: number }>> {
  const rows = await tx.named('knowledge.connections.sources_lock')<{ id: string; projectId: string | null; kind: string; name: string; state: string }>`
    select id, project_id as "projectId", kind, name, state from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${connectionId} and state <> 'preview' order by id for no key update`
  if (rows.length === 0) return []
  const counts = await tx.readFilesAs('platform', () => tx.named('knowledge.connections.source_files')<{ id: string; files: number }>`
    select s.id, (select count(*) from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.status <> 'deleted')::int as files
    from knowledge_sources s where s.org_id = ${tx.orgId} and s.connection_id = ${connectionId}`)
  const files = new Map(counts.map((c) => [c.id, Number(c.files)]))
  return rows.map((r) => ({ ...r, files: files.get(r.id) ?? 0 }))
}

/** TRC-5: which column names who keeps a file. Whether it is another one now; then whom the old one named goes, and each source that is copied lists everything again. */
export async function storeOwnerColumn(tx: OrgTx, id: string, column: string | null, at: Date): Promise<boolean> {
  const [changed] = await tx.named('knowledge.connections.owner_column')`
    update knowledge_connections set owner_column = ${column}::text, owner_column_at = ${at}, updated_at = ${at}
    where id = ${id} and org_id = ${tx.orgId} and owner_column is distinct from ${column}::text returning id`
  if (!changed) return false
  await listAgain(tx, id, at)
  await tx.readFilesAs('platform', () => forgetSourceOwners(tx, id))
  return true
}

/** Each source that is copied lists everything again: a listing only names what changed. */
async function listAgain(tx: OrgTx, connectionId: string, at: Date): Promise<void> {
  const rows = await tx.named('knowledge.connections.list_again')<{ id: string }>`select id from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${connectionId} order by id`
  for (const { id } of rows) await syncSoon(tx, id, at, { all: true })
}

/** TRC-4: which columns hold a file's days. Whether they are others now; then each source that is copied lists everything again, or its days go. */
export async function storeValidityColumns(tx: OrgTx, id: string, columns: KnowledgeValidityColumns | null, at: Date): Promise<boolean> {
  const [from, to] = [columns?.from ?? null, columns?.to ?? null]
  const [changed] = await tx.named('knowledge.connections.validity_columns')`
    update knowledge_connections set valid_from_column = ${from}, valid_to_column = ${to}, valid_columns_at = ${at}, updated_at = ${at}
    where id = ${id} and org_id = ${tx.orgId} and (valid_from_column is distinct from ${from}::text or valid_to_column is distinct from ${to}::text) returning id`
  if (!changed) return false
  await listAgain(tx, id, at)
  if (!columns) {
    await tx.readFilesAs('platform', () => tx.named('knowledge.connections.forget_days')`
      update knowledge_files f set valid_source_from = null, valid_source_to = null,
        valid_from = case when f.valid_set_at is null then null else f.valid_from end, valid_to = case when f.valid_set_at is null then null else f.valid_to end
      from knowledge_sources s where s.id = f.source_id and s.org_id = f.org_id and s.connection_id = ${id} and f.org_id = ${tx.orgId} and (f.valid_source_from is not null or f.valid_source_to is not null)`)
  }
  return true
}
