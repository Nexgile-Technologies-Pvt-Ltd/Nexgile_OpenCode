/**
 * SRC-17 (#920): the rows of `publish_targets`, in the organisation's transaction.
 *
 * The credential is encrypted with the organisation's key and bound to its row, and only `credentialOf` reads the column,
 * as with the connections to document systems (knowledge/connections/store.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { PublishTarget, PublishTargetInProject, PublishTargetKind, PublishTargetProblem } from '@nexgile/platform-client'
import type { ConnectionCredential } from '../../knowledge/connections/kinds.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { TargetConfig } from './check.ts'

const LABEL = 'publish-target'

export interface TargetRow {
  id: string
  kind: PublishTargetKind
  name: string
  config: TargetConfig
  credentialExpiresAt: Date | null
  problem: PublishTargetProblem | null
  elsewhere: string[]
  lastCheckedAt: Date
  createdAt: Date
  projects: number
}

const stateOf = (row: TargetRow, now: number): PublishTarget['state'] =>
  (row.credentialExpiresAt && row.credentialExpiresAt.getTime() <= now) || row.problem === 'credential_expired' ? 'expired' : row.problem === null ? 'ok' : 'failing'

/** What people of a project are told of it. */
export const targetInProject = (row: TargetRow, now: number): PublishTargetInProject => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  state: stateOf(row, now),
  place: { name: row.config.place.name, url: row.config.place.url },
})

export const targetJson = (row: TargetRow, now: number): PublishTarget => ({
  ...targetInProject(row, now),
  tenant: row.config.tenant ?? null,
  clientId: row.config.clientId ?? null,
  address: row.config.address ?? null,
  credential: row.config.credential,
  credentialExpiresAt: row.credentialExpiresAt?.toISOString() ?? null,
  lastCheckedAt: row.lastCheckedAt.toISOString(),
  problem: row.problem,
  elsewhere: row.elsewhere,
  projects: Number(row.projects),
  createdAt: row.createdAt.toISOString(),
})

export async function listTargets(tx: OrgTx, id: string | null = null): Promise<TargetRow[]> {
  return tx.named('specs.publishing.targets')<TargetRow>`
    select t.id, t.kind, t.name, t.config, t.credential_expires_at as "credentialExpiresAt", t.problem, t.elsewhere, t.last_checked_at as "lastCheckedAt", t.created_at as "createdAt",
      (select count(*) from publish_projects p where p.org_id = t.org_id and p.target_id = t.id)::int as projects
    from publish_targets t where t.org_id = ${tx.orgId} and (${id}::uuid is null or t.id = ${id}::uuid) order by lower(t.name), t.id`
}

export const findTarget = async (tx: OrgTx, id: string): Promise<TargetRow | null> => (await listTargets(tx, id))[0] ?? null

/** The target of a project; null when it publishes nowhere. */
export async function targetOfProject(tx: OrgTx, projectId: string): Promise<TargetRow | null> {
  const [row] = await tx.named('specs.publishing.target_of')<{ id: string }>`select target_id as id from publish_projects where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ? findTarget(tx, row.id) : null
}

const encoded = async (tx: OrgTx, encrypt: EncryptForOrg, id: string, credential: ConnectionCredential) => packEncrypted(await encrypt(tx, { label: LABEL, id }, JSON.stringify(credential)))

export interface NewTarget {
  id: string
  kind: PublishTargetKind
  name: string
  config: TargetConfig
  credential: ConnectionCredential
  expiresAt: Date | null
  checkedAt: Date
  createdBy: string
}

export async function insertTarget(tx: OrgTx, encrypt: EncryptForOrg, t: NewTarget): Promise<void> {
  await tx.named('specs.publishing.target_insert')`
    insert into publish_targets (id, org_id, kind, name, config, credential_encrypted, credential_expires_at, last_checked_at, created_by)
    values (${t.id}, ${tx.orgId}, ${t.kind}, ${t.name}, ${JSON.stringify(t.config)}::text::jsonb, ${await encoded(tx, encrypt, t.id, t.credential)}, ${t.expiresAt}, ${t.checkedAt}, ${t.createdBy})`
}

/** The credential in plain text, to sign in with it now, and a mark that changes with it. */
export async function credentialOf(tx: OrgTx, decrypt: DecryptForOrg, id: string): Promise<{ credential: ConnectionCredential; mark: string } | null> {
  const [row] = await tx.named('specs.publishing.target_credential')<{ encrypted: Uint8Array; mark: string }>`
    select credential_encrypted as encrypted, encode(sha256(credential_encrypted), 'hex') as mark from publish_targets where id = ${id} and org_id = ${tx.orgId}`
  if (!row) return null
  const plain = await decrypt(tx, { label: LABEL, id }, unpackEncrypted(new Uint8Array(row.encrypted)))
  return { credential: JSON.parse(new TextDecoder().decode(plain)) as ConnectionCredential, mark: row.mark }
}

export async function storeTargetCredential(tx: OrgTx, encrypt: EncryptForOrg, id: string, set: { credential: ConnectionCredential; config: TargetConfig; expiresAt: Date | null; at: Date }): Promise<void> {
  await tx.named('specs.publishing.target_set_credential')`
    update publish_targets set credential_encrypted = ${await encoded(tx, encrypt, id, set.credential)}, credential_expires_at = ${set.expiresAt}, config = ${JSON.stringify(set.config)}::text::jsonb,
      problem = null, elsewhere = '[]'::jsonb, last_checked_at = ${set.at}, updated_at = ${set.at}
    where id = ${id} and org_id = ${tx.orgId}`
}

/** What a check, or a publication, found; nothing when the credential was changed since (`mark`). */
export async function storeTargetCheck(tx: OrgTx, id: string, mark: string, found: { problem: PublishTargetProblem | null; elsewhere: readonly string[]; config?: TargetConfig; at: Date }): Promise<boolean> {
  const rows = await tx.named('specs.publishing.target_checked')`
    update publish_targets set problem = ${found.problem}, elsewhere = ${JSON.stringify(found.elsewhere)}::text::jsonb, last_checked_at = ${found.at}, updated_at = ${found.at},
      config = coalesce(${found.config ? JSON.stringify(found.config) : null}::text::jsonb, config)
    where id = ${id} and org_id = ${tx.orgId} and encode(sha256(credential_encrypted), 'hex') = ${mark} returning 1`
  return rows.length > 0
}

export async function deleteTarget(tx: OrgTx, id: string): Promise<boolean> {
  return (await tx.named('specs.publishing.target_delete')`delete from publish_targets where id = ${id} and org_id = ${tx.orgId} returning 1`).length > 0
}
