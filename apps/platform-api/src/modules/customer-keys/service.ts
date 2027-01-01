/**
 * The key of a customer, from naming it to giving it back (CTL-9, docs/cloud/customer-keys.md): `named` (it does nothing yet), `moving_in`, `in_use`, `moving_out`.
 *
 * Whatever changes what an organisation can read is done with a key that was tried a moment before, and each change by a person names the version that they saw:
 * of two who press at once, one is told. The customer's cloud is never asked inside a transaction.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import { type CustomerKeyPage, type CustomerKeySettings, customerKeySubject, type KeyCheck, type KeyMove } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { isPublicIssuer } from '../cloud-sign-ins/check.ts'
import { fixIdentityName, identityName } from '../cloud-sign-ins/names.ts'
import { identityIssuer } from '../cloud-sign-ins/tokens.ts'
import { ORG_KEY_ROTATED, type OrgKeyring } from '../keys/crypto.ts'
import type { RuleActor } from '../rule-sets/service.ts'
import { type CustomerKeyAt, CustomerKeyError } from './cloud.ts'
import type { HeldCustomerKeys } from './held.ts'
import { KINDS } from './kinds.ts'
import { type LockEnv, startAgain, unlockIn } from './lock.ts'
import { openNewest, rewrapDataKeys } from './rewrap.ts'
import { type CustomerKeyRow, customerKeyOf, customerKeyRow, deleteCustomerKey, putCustomerKey, saveAnswer, saveCheck, setState } from './store.ts'

export const MOVE_JOB = 'customer_keys.move'

export interface KeysEnv extends LockEnv {
  db: Db
  queue: JobQueue
  keyring: OrgKeyring
  held: HeldCustomerKeys
  config: Parameters<typeof identityIssuer>[0]
  /** Whether the switch is on for an organisation. */
  isOffered(orgId: string): boolean
}

const noKey = (): ApiError => new ApiError('not_found', 'This organisation has not named a key of its own.')
const changed = (currentVersion: number | null): ApiError => new ApiError('conflict', 'Somebody changed the key a moment ago. Look at it again.', { details: { reason: 'version_conflict', currentVersion } })
const notNow = (reason: 'key_in_use' | 'key_not_in_use' | 'key_moving' | 'key_locked', message: string): ApiError => new ApiError('conflict', message, { details: { reason } })
/** The page shows the check beside it: which step failed, and what the cloud said. */
const doesNotWork = (check: KeyCheck): ApiError =>
  new ApiError('conflict', 'The key does not work yet, so nothing was changed.', { details: { reason: 'key_check_failed', step: check.failed!.step, fault: check.failed!.fault, said: check.failed!.said } })

/** As the audit log has it, whose texts end at 200 characters: the end says more than the beginning. */
const shortName = ({ key }: CustomerKeySettings): string => (key.length > 200 ? `…${key.slice(-199)}` : key)

type KeyAction = 'customer_key.named' | 'customer_key.removed' | 'customer_key.checked' | 'customer_key.used' | 'customer_key.returned' | 'customer_key.changed'
const record = <A extends KeyAction>(env: KeysEnv, tx: OrgTx, actor: RuleActor, action: A, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    { action, orgId: tx.orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details, ip: actor.ip, userAgent: actor.userAgent, requestId: actor.requestId },
    tx,
  )

export async function customerKeyPage(env: Pick<KeysEnv, 'config' | 'isOffered'>, tx: OrgTx): Promise<CustomerKeyPage> {
  const issuer = identityIssuer(env.config)
  const { name } = await identityName(tx)
  return { organizationId: tx.orgId, issuer, subject: customerKeySubject(name), isPublic: isPublicIssuer(issuer), isOffered: env.isOffered(tx.orgId), key: await customerKeyOf(tx), kinds: KINDS.map(({ kind, isUnder, why }) => ({ kind, isUnder, why })) }
}

const text = (settings: CustomerKeySettings): string => JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))
const look = (env: KeysEnv, orgId: string) => env.db.withOrg(orgId, (tx) => customerKeyPage(env, tx), { name: 'customer_keys.page' })
const rowNow = (env: KeysEnv, orgId: string) => env.db.withOrg(orgId, (tx) => customerKeyRow(tx), { name: 'customer_keys.row' })

/** The row as the caller saw it, held until the transaction ends. */
async function held(tx: OrgTx, version: number): Promise<CustomerKeyRow> {
  const row = await customerKeyRow(tx, true)
  if (!row) throw noKey()
  if (row.version !== version) throw changed(row.version)
  return row
}

/** One that is asked anew, so what the page says is what the cloud says now. */
async function keyNow(env: KeysEnv, orgId: string, settings: CustomerKeySettings): Promise<CustomerKeyAt> {
  return env.held.fresh(orgId, await fixIdentityName(env.db, orgId), settings)
}

export async function nameKey(env: KeysEnv, orgId: string, actor: RuleActor, settings: CustomerKeySettings, version: number | null, mustBeRecent: () => void): Promise<CustomerKeyPage> {
  // from here on the name may stand in the rules of a cloud
  const key = await keyNow(env, orgId, settings)
  const before = await rowNow(env, orgId)
  if ((before?.version ?? null) !== version) throw changed(before?.version ?? null)
  if (before && text(before.settings) === text(settings)) return look(env, orgId)
  if (before && before.state !== 'named') {
    mustBeRecent()
    return anotherKey(env, orgId, actor, before, key)
  }
  return env.db.withOrg(orgId, async (tx) => {
    const now = await customerKeyRow(tx, true)
    if ((now?.version ?? null) !== version || (now && now.state !== 'named')) throw changed(now?.version ?? null)
    if (!(await putCustomerKey(tx, settings, version, null, actor.personId, new Date(env.now())))) throw changed((await customerKeyRow(tx))?.version ?? null)
    await record(env, tx, actor, 'customer_key.named', { cloud: settings.cloud, resource: shortName(settings) })
    return customerKeyPage(env, tx)
  }, { name: 'customer_keys.name' })
}

/** A key that is in use goes over to another one: that one is tried first, then the data keys are opened with the old one and wrapped with the new one. */
async function anotherKey(env: KeysEnv, orgId: string, actor: RuleActor, before: CustomerKeyRow, to: CustomerKeyAt): Promise<CustomerKeyPage> {
  if (before.state !== 'in_use') throw notNow('key_moving', 'The data is being changed over. Name another key when that is done.')
  const check = await to.check()
  if (check.failed) throw doesNotWork(check)
  const from = await keyNow(env, orgId, before.settings)
  await withKey(() => rewrapDataKeys(env.db, env.keyring, orgId, {
    from, to,
    settle: async (tx) => {
      const row = await held(tx, before.version)
      if (row.state !== 'in_use') throw changed(row.version)
      const id = await putCustomerKey(tx, to.place.settings, row.version, check, actor.personId, new Date(env.now()))
      await record(env, tx, actor, 'customer_key.changed', { cloud: to.place.settings.cloud, resource: shortName(to.place.settings), resource_before: shortName(before.settings) })
      await tellKeyring(tx)
      return id
    },
  }))
  return look(env, orgId)
}

export async function removeKey(env: KeysEnv, orgId: string, actor: RuleActor, version: number): Promise<CustomerKeyPage> {
  return env.db.withOrg(orgId, async (tx) => {
    const row = await held(tx, version)
    if (row.state !== 'named') throw notNow('key_in_use', 'The data lies under this key. Change back to the key of Nexgile first.')
    await deleteCustomerKey(tx)
    await record(env, tx, actor, 'customer_key.removed', { cloud: row.settings.cloud, resource: shortName(row.settings) })
    return customerKeyPage(env, tx)
  }, { name: 'customer_keys.remove' })
}

/** **Check.** When the key opens the data again, the organisation is let in at once. */
export async function checkKey(env: KeysEnv, orgId: string, actor: RuleActor, version: number): Promise<CustomerKeyPage> {
  const row = await rowNow(env, orgId)
  if (!row) throw noKey()
  if (row.version !== version) throw changed(row.version)
  const key = await keyNow(env, orgId, row.settings)
  const check = await key.check()
  const opens = check.failed === null && (row.state === 'named' || (await opensData(env, orgId, key)))
  const { page, machines } = await env.db.withOrg(orgId, async (tx) => {
    if ((await customerKeyRow(tx, true))?.id !== row.id) throw changed(null)
    await saveCheck(tx, check)
    if (opens) await saveAnswer(tx, new Date(check.at))
    await record(env, tx, actor, 'customer_key.checked', { cloud: row.settings.cloud, result: check.failed ? check.failed.fault : 'works', step: check.failed?.step ?? null })
    const machines = opens && row.isLocked ? await unlockIn(env, tx, { type: 'user', id: actor.userId }) : null
    return { page: await customerKeyPage(env, tx), machines }
  }, { name: 'customer_keys.checked' })
  if (machines) await startAgain(env, orgId, machines)
  return page
}

/** Whether the key opens what lies under it, not only what it wrapped itself a moment ago. */
async function opensData(env: KeysEnv, orgId: string, key: CustomerKeyAt): Promise<boolean> {
  try {
    await openNewest(env.db, env.keyring, orgId, key)
    return true
  } catch (error) {
    if (error instanceof CustomerKeyError) return false
    throw error
  }
}

/** Puts everything under the key. The data keys go under it now; then the work in the background takes a new one and goes through the values and the files. */
export async function useKey(env: KeysEnv, orgId: string, actor: RuleActor, version: number): Promise<CustomerKeyPage> {
  const row = await rowNow(env, orgId)
  if (!row) throw noKey()
  if (row.version !== version) throw changed(row.version)
  if (row.state === 'in_use' || row.state === 'moving_in') throw notNow('key_in_use', 'The data lies under this key already, or is on its way.')
  const to = await keyNow(env, orgId, row.settings)
  const check = await to.check()
  if (check.failed) {
    await env.db.withOrg(orgId, async (tx) => { if ((await customerKeyRow(tx, true))?.id === row.id) await saveCheck(tx, check) }, { name: 'customer_keys.checked' })
    throw doesNotWork(check)
  }
  let machines: string[] | null = null
  await withKey(() => rewrapDataKeys(env.db, env.keyring, orgId, {
    from: row.state === 'moving_out' ? to : null, to,
    settle: async (tx) => {
      await held(tx, version)
      const now = new Date(env.now())
      await saveCheck(tx, check)
      await saveAnswer(tx, now)
      await setState(tx, 'moving_in', moveOf('in', now), actor.personId, now)
      await record(env, tx, actor, 'customer_key.used', { cloud: row.settings.cloud, resource: shortName(row.settings) })
      await tellKeyring(tx)
      await startMove(env, tx, now)
      if (row.isLocked) machines = await unlockIn(env, tx, { type: 'user', id: actor.userId })
      return row.id
    },
  }))
  if (machines) await startAgain(env, orgId, machines)
  return look(env, orgId)
}

/** Brings everything back under the platform's key: the files first, and at the end the data keys, so until then the customer can still take everything away. */
export async function returnKey(env: KeysEnv, orgId: string, actor: RuleActor, version: number): Promise<CustomerKeyPage> {
  return env.db.withOrg(orgId, async (tx) => {
    const row = await held(tx, version)
    if (row.state === 'named' || row.state === 'moving_out') throw notNow('key_not_in_use', 'The data lies under the key of Nexgile already, or is on its way.')
    // what the key does not open cannot be brought back; its work in the background waits as all other work does
    if (row.isLocked) throw notNow('key_locked', 'The key does not open the data now. Switch it on in your cloud and check it, then change back.')
    const now = new Date(env.now())
    await setState(tx, 'moving_out', moveOf('out', now), actor.personId, now)
    await record(env, tx, actor, 'customer_key.returned', { cloud: row.settings.cloud, resource: shortName(row.settings) })
    await startMove(env, tx, now)
    return customerKeyPage(env, tx)
  }, { name: 'customer_keys.return' })
}

const moveOf = (way: 'in' | 'out', now: Date): KeyMove => ({ way, step: way === 'in' ? 'values' : 'files', values: 0, files: 0, filesOfAll: 0, startedAt: now.toISOString(), stuck: null })
const startMove = (env: KeysEnv, tx: OrgTx, now: Date) => env.queue.enqueue({ kind: MOVE_JOB, orgId: tx.orgId, payload: { org_id: tx.orgId, started_at: now.toISOString() }, dedupeKey: `${MOVE_JOB}:${tx.orgId}:${now.getTime()}` }, tx)
const tellKeyring = (tx: OrgTx) => tx.named('customer_keys.tell_keyring')`select pg_notify(${ORG_KEY_ROTATED}, ${tx.orgId})`

/** The key was tried a moment ago and fails now: the person hears it in the words of the check. */
async function withKey<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof CustomerKeyError) throw new ApiError('conflict', 'The key stopped working in the middle, so nothing was changed.', { details: { reason: 'key_check_failed', step: 'unwrap', fault: error.fault, said: error.said } })
    throw error
  }
}
