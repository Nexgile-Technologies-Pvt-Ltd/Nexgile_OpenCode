/**
 * The address of a task (AUT-1): `…/api/v1/starts/nxs_…`, one for a task. Whoever knows it can start the task and nothing else, so it is a
 * secret: it is shown once, when it is made, only its SHA-256 is kept, and a new one ends the old at once. Its first 16 bytes are the
 * organisation's id: it is looked up inside its own organisation, and one with another organisation's id in front finds nothing.
 *
 * What a message starts runs with the rights of who made the address. When that person may not start tasks in the workspace any more, the
 * messages wait and the page says why, until somebody who may makes the address new (start.ts).
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { TASK_START_SECRET, type TaskAddress, type UpdateTaskAddressBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { auditedBy, type Actor, type TaskStartsEnv } from './env.ts'
import { planStart } from './start.ts'
import { iso, mayGoAtOnce, readAddress, readTask, type AddressRow, type TaskKey } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const SIGNING_LABEL = 'cowork-task-start'

export function newSecret(orgId: string): string {
  if (!UUID.test(orgId)) throw new TypeError('task starts: not an organisation id')
  return `nxs_${Buffer.concat([Buffer.from(orgId.replaceAll('-', ''), 'hex'), randomBytes(24)]).toString('base64url')}`
}

/** The organisation a secret says it is of; null for anything that is none. */
export function orgOfSecret(secret: string): string | null {
  if (!TASK_START_SECRET.test(secret)) return null
  const hex = Buffer.from(secret.slice(4), 'base64url').toString('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const secretHash = (secret: string): string => createHash('sha256').update(secret).digest('hex')

export const addressJson = (a: AddressRow): TaskAddress => ({
  ends: a.ends,
  madeAt: iso(a.madeAt),
  madeBy: a.madeBy ? { id: a.madeBy, name: a.madeByName ?? '' } : null,
  lastUsedAt: a.lastUsedAt && iso(a.lastUsedAt),
  fields: a.settings.fields,
  idFrom: a.settings.idFrom,
  signature: a.signingSince ? { ends: a.signingEnds ?? '', since: iso(a.signingSince) } : null,
  version: a.version,
})

type Changes = 'workspace.task_address_made' | 'workspace.task_address_changed' | 'workspace.task_address_removed'
async function audited(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, action: Changes, details: Record<string, unknown>): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      ...auditedBy(actor),
      target: { type: 'workspace', id: key.workspaceId },
      outcome: 'success',
      details: { task_id: key.taskId, ...details },
    },
    tx,
  )
}

/** The task's address, new or in the place of the one made at `seen`. The secret is known only to this answer. */
export async function makeAddress(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, seen: string | null): Promise<{ address: AddressRow; secret: string }> {
  // the task's row, so that two who make the first one are one after the other
  if (!(await readTask(tx, key, { lock: true }))) throw new ApiError('not_found')
  const there = await readAddress(tx, key, { lock: true })
  if ((there ? iso(there.madeAt) : null) !== (seen === null ? null : iso(new Date(seen)))) {
    throw new ApiError('stale', 'Another address was made since you opened this page. Nothing was changed.', { details: { field: 'madeAt' } })
  }
  const secret = newSecret(tx.orgId)
  // whole milliseconds, and another one than before: `madeAt` names the address
  const now = new Date(Math.max(Math.floor(env.now()), there ? new Date(there.madeAt).getTime() + 1 : 0))
  if (there) {
    // the same row, with its fields and its signature: only the secret is another one
    await tx.named('cowork.task_address_renew')`
      update cowork_task_starts set secret_hash = ${secretHash(secret)}, ends = ${secret.slice(-4)}, made_by = ${actor.userId}, made_at = ${now}, last_used_at = null, version = version + 1, updated_at = ${now}
      where org_id = ${tx.orgId} and id = ${there.id}`
    const atOnce = new Date(env.now())
    if (await mayGoAtOnce(tx, key.workspaceId, atOnce)) await planStart(tx, env, key.workspaceId, atOnce)
  } else {
    await tx.named('cowork.task_address_make')`
      insert into cowork_task_starts (id, org_id, workspace_id, task_id, kind, settings, secret_hash, ends, made_by, made_at, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${key.workspaceId}, ${key.taskId}, 'address', ${{ fields: null, idFrom: null }}::jsonb, ${secretHash(secret)}, ${secret.slice(-4)}, ${actor.userId}, ${now}, ${now}, ${now})`
  }
  await audited(tx, env, actor, key, 'workspace.task_address_made', { replaced: there !== null })
  return { address: (await readAddress(tx, key))!, secret }
}

export async function updateAddress(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, body: UpdateTaskAddressBody): Promise<{ address: AddressRow; signingSecret: string | null }> {
  const there = (await readTask(tx, key)) && (await readAddress(tx, key, { lock: true }))
  if (!there) throw new ApiError('not_found')
  if (there.version !== body.version) throw new ApiError('stale', 'Somebody changed this address since you opened the page. Nothing of yours was saved.', { details: { field: 'version' } })
  const settings = { fields: body.fields === undefined ? there.settings.fields : (body.fields && [...new Set(body.fields)]), idFrom: body.idFrom === undefined ? there.settings.idFrom : body.idFrom }
  const changed = [
    ...(JSON.stringify(settings.fields) === JSON.stringify(there.settings.fields) ? [] : ['fields']),
    ...(JSON.stringify(settings.idFrom) === JSON.stringify(there.settings.idFrom) ? [] : ['id_from']),
    ...(body.signature === undefined || (body.signature === 'off' && !there.signingSince) ? [] : ['signature']),
  ]
  if (changed.length === 0) return { address: there, signingSecret: null }
  const now = new Date(env.now())
  let signingSecret: string | null = null
  if (changed.includes('signature') && body.signature) {
    const secret = body.signature === 'off' ? null : body.signature === 'new' ? `whsec_${randomBytes(32).toString('base64')}` : body.signature.secret
    if (body.signature === 'new') signingSecret = secret
    const sealed = secret === null ? null : packEncrypted(await env.encryptForOrg(tx, { label: SIGNING_LABEL, id: there.id }, secret))
    await tx.named('cowork.task_address_signature')`
      update cowork_task_starts set signing_secret_encrypted = ${sealed}, signing_ends = ${secret && secret.slice(-4)}, signing_since = ${secret && now} where org_id = ${tx.orgId} and id = ${there.id}`
  }
  await tx.named('cowork.task_address_update')`
    update cowork_task_starts set settings = ${settings}::jsonb, version = version + 1, updated_at = ${now} where org_id = ${tx.orgId} and id = ${there.id}`
  await audited(tx, env, actor, key, 'workspace.task_address_changed', { changed, signed: body.signature === undefined ? there.signingSince !== null : body.signature !== 'off' })
  return { address: (await readAddress(tx, key))!, signingSecret }
}

/** It ends at once. What came through it stays in the list, and what waits still starts. */
export async function removeAddress(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey): Promise<void> {
  const there = await readAddress(tx, key, { lock: true })
  if (!there) throw new ApiError('not_found')
  await tx.named('cowork.task_address_remove')`delete from cowork_task_starts where org_id = ${tx.orgId} and id = ${there.id}`
  await audited(tx, env, actor, key, 'workspace.task_address_removed', {})
}

/** The secret for the signatures of an address; null when it asks for none. */
export async function signingSecretOf(tx: OrgTx, env: Pick<TaskStartsEnv, 'decryptForOrg'>, address: AddressRow): Promise<string | null> {
  if (!address.signingSecret) return null
  return new TextDecoder().decode(await env.decryptForOrg(tx, { label: SIGNING_LABEL, id: address.id }, unpackEncrypted(address.signingSecret)))
}

export const urlOf = (env: Pick<TaskStartsEnv, 'publicUrl'>, secret: string): string => new URL(`/api/v1/starts/${secret}`, env.publicUrl).toString()
