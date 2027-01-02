/**
 * What people do with the Runtime for real work that Nexgile runs for them (RDY-6): order it, change it, take its export and end it. What then happens to it is steps.ts: here is only written down what is
 * wanted, in the transaction of the request, and a job looks at it at once.
 */
import { randomBytes } from 'node:crypto'
import type { JobQueue, OrgTx } from '@nexgile/db'
import {
  STUDIO_HOSTED_LIMITS as L, STUDIO_HOSTED_PARTS, STUDIO_HOSTED_STEPS, STUDIO_RUNTIME_LIMITS, type StudioHosted, type StudioHostedExport, type StudioHostedKey, type StudioHostedKeys, type StudioHostedLook, type StudioHostedOrder, type StudioHostedSettings,
  type StudioHostedSetSettings, type StudioHostedSignIn, type StudioHostedSize, type StudioHostedStep,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../../audit/catalogue.ts'
import type { AuditSink } from '../../../audit/sink.ts'
import { ApiError } from '../../../http/errors.ts'
import type { StudioActor } from '../../projects/service.ts'
import { countRuntimes } from '../../runtimes/store.ts'
import { newLabel } from '../service.ts'
import { type HostedUsed, tooMuchFor } from '../watch/used.ts'
import { windowsOfState } from '../watch/windows.ts'
import { ownAddresses, readAddress } from './addresses.ts'
import { exportPathOf, proofOf, tell } from './call.ts'
import { type HostedSecrets, hashOf, isOwnKeyId, type KeyKind, listKeyOf, newSecrets, openDoorKey, openSecrets, OwnKeyAway, sealSecrets, type SecretsEnv, withNewKey } from './keys.ts'
import { addressIn, addressOfHosted, type HostedConfig, type HostedRegion, isHostedFor, regionOf, SIGN_IN_BACK } from './settings.ts'
import { firstSettings, specOf } from './spec.ts'
import { exportKeyOf } from './buckets.ts'
import { lastExport } from './copies/store.ts'
import type { HostedReach } from './steps.ts'
import { countHosted, edit, findDomain, findHosted, type FormerSignIn, type HostedRow, insertHosted, isOpen, keyOf, listAddresses, lockAndCountHosted, lockOpenHosted, readHosted, seesRuntime } from './store.ts'

export const HOSTED_STEP_JOB = 'studio.hosted.step'
export const HOSTED_DOMAIN_JOB = 'studio.hosted.domain'
/** Its name among the Runtimes of the organisation, which nobody changes. */
export const HOSTED_RUNTIME_NAME = 'Runtime hosted by Nexgile'
/** An address of the export works for so long. */
const EXPORT_SECONDS = 600

export interface HostedServiceEnv extends SecretsEnv {
  config: HostedConfig
  reach: ReadonlyMap<string, HostedReach>
  studioAddress: string
  audit: AuditSink
  queue: JobQueue
  now(): number
}

export interface HostedRights {
  /** An Owner: what costs money, and what ends it. */
  order: boolean
  manage: boolean
}

export const refuse = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
export const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
export const none = () => new ApiError('not_found', 'There is no Runtime that Nexgile runs for this organisation.')

export const personOf = (id: string | null, name: string | null) => (id ? { id, name: name?.slice(0, 200) ?? null } : null)
const iso = (at: Date | null): string | null => at?.toISOString() ?? null

const DONE: Readonly<Record<StudioHostedStep, (row: HostedRow) => Date | null>> = {
  ordered: (row) => row.createdAt, machine: (row) => row.machineAt, database: (row) => row.databaseAt, keys: (row) => row.keysAt, sign_in: (row) => row.signInAt, administrator: (row) => row.administratorAt, release: (row) => row.releaseAt,
}

async function hostedJson({ config, studioAddress, now }: Pick<HostedServiceEnv, 'config' | 'studioAddress' | 'now'>, tx: OrgTx, row: HostedRow): Promise<StudioHosted> {
  const region = regionOf(config, row.region)
  const isGone = row.state === 'ended'
  const [domain, allowed] = isGone ? [null, []] : [await findDomain(tx, row.id), await listAddresses(tx, row.id)]
  const address = region ? addressOfHosted(region, row.label, domain) : ''
  const { signIn, proof } = row
  const isLeaving = row.leaveAskedAt !== null && (row.state === 'leaving' || row.state === 'ending')
  return {
    id: row.id, state: row.state, region: { code: row.region, name: region?.name ?? row.region }, size: row.size, steps: STUDIO_HOSTED_STEPS.map((step) => ({ step, doneAt: iso(DONE[step](row)) })), edits: row.edits,
    orderedBy: personOf(row.orderedBy, row.orderedByName), orderedAt: row.createdAt.toISOString(), readyAt: iso(row.readyAt), address, redirectAddress: address && `${address}${SIGN_IN_BACK}`,
    key: { kind: row.keyKind, provider: row.keyProvider, id: row.keyId, renewedAt: row.keyAt.toISOString() },
    signIn: signIn && { issuer: signIn.issuer, clientId: signIn.clientId, hasSecret: signIn.hasSecret, groupsClaim: signIn.groupsClaim, trustAddresses: signIn.trustAddresses ?? false, formerly: stillFound(signIn.formerly, new Date(now())) },
    goesOutFrom: [...(region?.goesOutFrom ?? [])],
    addresses: allowed.map((one) => ({ address: one.address, note: one.note, addedBy: personOf(one.addedBy, one.addedByName), addedAt: one.addedAt.toISOString() })),
    ownAddresses: isGone || !region ? [] : ownAddresses({ studioAddress, region, signIn }),
    domain: domain && region && {
      name: domain.name, state: domain.state, target: new URL(addressIn(region, row.label)).hostname, problem: domain.problem, lookedAt: iso(domain.lookedAt), validUntil: iso(domain.validUntil),
    },
    version: row.version, runtimeId: (await seesRuntime(tx, row.runtimeId)) ? row.runtimeId : null, takesOver: row.state === 'ready' && (row.told < row.generation || row.machineSize !== row.size), problem: row.problem, stopped: row.stopped, refused: row.refused,
    leaving: isLeaving
      ? {
          askedBy: personOf(row.leaveAskedBy, row.leaveAskedByName), askedAt: row.leaveAskedAt!.toISOString(),
          export: row.state === 'leaving' && row.exportAt ? { madeAt: row.exportAt.toISOString(), bytes: row.exportBytes!, files: row.exportFiles!, sha256: row.exportSha256! } : null, deletesAt: iso(row.deleteAt),
        }
      : null,
    ended: row.endedWhy ? { why: row.endedWhy, by: personOf(row.endedBy, row.endedByName) } : null,
    deleted: row.endedAt && proof ? { at: row.endedAt.toISOString(), parts: STUDIO_HOSTED_PARTS.flatMap((part) => (proof[part] ? [{ part, goneAt: proof[part] }] : [])) } : null,
  }
}

/** Whether this organisation can order one here. */
export async function isHostedOffered(config: HostedConfig | null, tx: OrgTx): Promise<boolean> {
  if (!config) return false
  const [org] = await tx.named('studio.hosted.slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return isHostedFor(config, org!.slug)
}

export async function lookAtHosted(env: Pick<HostedServiceEnv, 'config' | 'studioAddress' | 'now'>, tx: OrgTx, may: HostedRights, isOffered = true): Promise<StudioHostedLook> {
  const row = await findHosted(tx)
  const regions: StudioHostedLook['offer']['regions'] = []
  for (const { code, name, most, goesOutFrom } of isOffered ? env.config.regions : []) regions.push({ code, name, isFull: (await countHosted(tx, code)) >= most, goesOutFrom: [...goesOutFrom] })
  return {
    hosted: row && (await hostedJson(env, tx, row)),
    offer: {
      regions, ownDomains: env.config.certificates !== null,
      // whoever cannot choose a key has no use for the names of our logins
      keyProviders: (may.order ? (env.config.ownKeys?.providers ?? []) : []).map((provider) => ({ provider, login: env.config.ownKeys!.logins[provider]! })),
    },
    may,
  }
}

const inRecord = (address: string): { host: string; port: number } => {
  const [host, port] = address.split(':') as [string, string | undefined]
  return { host, port: Number(port ?? 443) }
}

export function record<A extends AuditAction>(env: Pick<HostedServiceEnv, 'audit'>, tx: OrgTx, actor: StudioActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_hosted', id }, outcome: 'success', ...actor.meta, details }, tx)
}

/** A job looks at it as soon as this transaction ends. */
export const hurry = (env: Pick<HostedServiceEnv, 'queue'>, tx: OrgTx, id: string) => env.queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: id } }, tx)
const hurryDomain = (env: Pick<HostedServiceEnv, 'queue'>, tx: OrgTx, id: string) => env.queue.enqueue({ kind: HOSTED_DOMAIN_JOB, orgId: tx.orgId, payload: { hosted_id: id } }, tx)

/** The one of now, for a change of it. `was`: what the person saw. */
export async function hold(tx: OrgTx, was: number | null): Promise<HostedRow> {
  const row = await lockOpenHosted(tx)
  if (!row) throw none()
  if (!isOpen(row)) throw refuse('leaving', 'It ends. Nothing about it can be changed any more.')
  if (was !== null && row.edits !== was) throw refuse('changed', 'Somebody else changed it meanwhile. Look at it again.')
  return row
}

// ── the customer's own key ───────────────────────────────────────────────────

/** Whether it can be used, both ways, before anything depends on it. */
async function checkKey({ config, ownKeys }: Pick<HostedServiceEnv, 'config' | 'ownKeys'>, key: StudioHostedKey, isLocal: boolean): Promise<KeyKind> {
  if (key.kind === 'ours') return key
  if (!config.ownKeys?.providers.includes(key.provider)) throw wrong('key.provider', 'is not offered here')
  if (!isOwnKeyId(key.provider, key.id, isLocal)) throw wrong('key.id', 'is not the name of a key in that cloud')
  const probe = randomBytes(32)
  try {
    const own = ownKeys(key)
    const back = await own.unwrap(await own.wrap(probe, 'nexgile hosted key check'), 'nexgile hosted key check')
    if (!probe.equals(back)) throw new Error('another text came back')
  } catch (err) {
    throw wrong('key.id', `cannot be used: ${String((err as { code?: unknown }).code ?? 'it does not answer').slice(0, 100)}. Allow the login of Nexgile to encrypt and to decrypt with it`)
  }
  return key
}

/** Its secrets, when the customer's key can be used. */
export const open = (env: SecretsEnv, tx: OrgTx, row: HostedRow): Promise<HostedSecrets> =>
  openSecrets(env, tx, row.id, keyOf(row), row.secrets!).catch((err: unknown) => {
    throw err instanceof OwnKeyAway ? refuse('key_away', 'Your own key cannot be used now, and without it nobody opens what this change needs.') : err
  })

const isLocalKeys = ({ config }: Pick<HostedServiceEnv, 'config'>): boolean => config.ownKeys?.endpoint != null

// ── ordering it ──────────────────────────────────────────────────────────────

export async function orderHosted(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, order: StudioHostedOrder): Promise<void> {
  const { config } = env
  const region = regionOf(config, order.region)
  if (!region) throw wrong('region', 'is none of those that are offered')
  if (await lockOpenHosted(tx)) throw isThere()
  const key = await checkKey(env, order.key, isLocalKeys(env))
  const at = new Date(env.now())
  const [id, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const secrets = newSecrets(at)
  const sealed = await sealSecrets(env, tx, id, key, secrets)
  // from here on one order at a time in the whole installation
  if ((await lockAndCountHosted(tx, region.code)) >= region.most) throw new ApiError('limit_reached', 'All places in this region are taken now.', { details: { limit: 'studio_hosted', max: region.most } })
  if (await lockOpenHosted(tx)) throw isThere()
  if ((await countRuntimes(tx)) >= STUDIO_RUNTIME_LIMITS.runtimes) {
    throw new ApiError('limit_reached', `An organisation can connect at most ${STUDIO_RUNTIME_LIMITS.runtimes} Runtimes. Remove one that is not used any more.`, { details: { limit: 'studio_runtimes_per_org', max: STUDIO_RUNTIME_LIMITS.runtimes } })
  }
  await tx.named('studio.hosted.runtime')`insert into studio_runtimes (id, org_id, name, created_by, created_at) values (${runtimeId}, ${tx.orgId}, ${HOSTED_RUNTIME_NAME}, ${actor.userId}, ${at})`
  await insertHosted(tx, { id, label: newLabel(), region: region.code, size: order.size, image: config.image, orderedBy: actor.userId, key, secrets: sealed, listHash: hashOf(listKeyOf(secrets)), settings: firstSettings(order), runtimeId, timeZone: order.area.timeZone }, at)
  await record(env, tx, actor, 'studio.hosted.ordered', id, { region: region.code, size: order.size, encryptedBy: key.kind, runtimeId })
  await hurry(env, tx, id)
}
const isThere = () => refuse('is_there', 'Your organisation has one already.')

export async function resizeHosted(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number, size: StudioHostedSize): Promise<void> {
  const row = await hold(tx, was)
  if (row.size === size) return
  const [watched] = await tx.named('studio.hosted.used')<{ used: HostedUsed | null }>`select used from studio_hosted_watch where org_id = ${tx.orgId} and hosted_id = ${row.id}`
  const tooMuch = tooMuchFor(size, watched?.used ?? null)
  if (tooMuch) throw refuse(`too_much_${tooMuch}`, tooMuch === 'storage' ? 'What it holds has no room in this size. Delete old runs and files in the Runtime first.' : 'More people worked with it in the last 30 days than this size has places for.')
  await edit(tx, row.id, 'set_size', new Date(env.now()), tx.fragment`size = ${size}`, false)
  await record(env, tx, actor, 'studio.hosted.resized', row.id, { size, before: row.size })
  await hurry(env, tx, row.id)
}

// ── keys ─────────────────────────────────────────────────────────────────────

const another = (secrets: HostedSecrets, at: Date): HostedSecrets => {
  if (secrets.keys.length >= L.keys) throw new ApiError('limit_reached', `It has ${L.keys} keys already, and each of them still opens what it encrypted.`, { details: { limit: 'studio_hosted_keys', max: L.keys } })
  return withNewKey(secrets, at)
}

/** Whose key it is. What is encrypted from now on gets a key that never stood anywhere without the new one. */
export async function setHostedKey(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number, wanted: StudioHostedKey): Promise<void> {
  const row = await hold(tx, was)
  const before = keyOf(row)
  if (JSON.stringify(before) === JSON.stringify(wanted.kind === 'ours' ? { kind: 'ours' } : { kind: 'own', provider: wanted.provider, id: wanted.id })) return
  const key = await checkKey(env, wanted, isLocalKeys(env))
  const at = new Date(env.now())
  const secrets = another(await open(env, tx, row), at)
  const own = key.kind === 'own' ? key : null
  await edit(tx, row.id, 'set_key', at, tx.fragment`
    secrets_encrypted = ${await sealSecrets(env, tx, row.id, key, secrets)}, key_kind = ${key.kind}, key_provider = ${own?.provider ?? null}, key_id = ${own?.id ?? null}, key_at = ${at}, key_away_at = null, key_looked_at = ${at}`, true)
  await record(env, tx, actor, 'studio.hosted.key_changed', row.id, { encryptedBy: key.kind, ...(own && { provider: own.provider }) })
  await hurry(env, tx, row.id)
}

export async function renewHostedKey(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number): Promise<void> {
  const row = await hold(tx, was)
  const at = new Date(env.now())
  const secrets = another(await open(env, tx, row), at)
  await edit(tx, row.id, 'renew_key', at, tx.fragment`secrets_encrypted = ${await sealSecrets(env, tx, row.id, keyOf(row), secrets)}, key_at = ${at}`, true)
  await record(env, tx, actor, 'studio.hosted.key_renewed', row.id, { count: secrets.keys.length })
  await hurry(env, tx, row.id)
}

// ── how people come in ───────────────────────────────────────────────────────

/** So long the people of a sign-in service of before are found by their address. Whoever was away longer is somebody new, and gets their roles by hand. */
const FOUND_DAYS = 90
/** The Runtime, too, knows a service without the slash at the end of its name. */
const bare = (issuer: string): string => issuer.replace(/\/+$/, '')
const dayOf = (at: Date): string => at.toISOString().slice(0, 10)
const stillFound = (formerly: readonly FormerSignIn[] | undefined, at: Date): FormerSignIn[] => (formerly ?? []).filter(({ until }) => until >= dayOf(at))

/** Another service gives everybody another number. As soon as anybody can have come through the one of before, the customer says whether the people of this one are the same. */
const asksForPeople = ({ signIn, signInAt }: Pick<HostedRow, 'signIn' | 'signInAt'>, issuer: string): boolean => signIn !== null && signInAt !== null && bare(signIn.issuer) !== bare(issuer)
function formerlyAfter(row: Pick<HostedRow, 'signIn' | 'signInAt'>, issuer: string, people: StudioHostedSignIn['people'], at: Date): FormerSignIn[] | undefined {
  const { signIn: before } = row
  if (!before || bare(before.issuer) === bare(issuer)) return before?.formerly
  const others = before.formerly && stillFound(before.formerly, at).filter((one) => ![before.issuer, issuer].some((known) => bare(known) === bare(one.issuer)))
  // the one of before never answered, so nobody came through it, and what was said of the ones before it holds on
  if (!asksForPeople(row, issuer)) return others
  if (people === undefined) throw wrong('people', 'says whether the people of this service are the same as those of the one before: "same" or "others"')
  return people === 'others' ? [] : [{ issuer: before.issuer, until: dayOf(new Date(at.getTime() + FOUND_DAYS * 86_400_000)) }, ...(others ?? [])].slice(0, 10)
}

export async function setHostedSignIn(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, { was, issuer, clientId, clientSecret, groupsClaim, trustAddresses, people }: StudioHostedSignIn): Promise<void> {
  const row = await hold(tx, was)
  const { signIn: before } = row
  const at = new Date(env.now())
  const formerly = formerlyAfter(row, issuer, people, at)
  const secrets = await open(env, tx, row)
  const isSame = before?.issuer === issuer
  // a secret of one service is never shown to another one
  const secret = clientSecret === undefined ? (isSame && before.clientId === clientId ? secrets.signIn : null) : clientSecret
  const signIn = { issuer, clientId, groupsClaim, trustAddresses, hasSecret: secret !== null, hosts: isSame ? before.hosts : null, scopes: isSame ? before.scopes : null, askedAt: isSame ? before.askedAt : null, ...(formerly && { formerly }) }
  await edit(tx, row.id, 'set_sign_in', at, tx.fragment`
    sign_in = ${JSON.stringify(signIn)}::text::jsonb, sign_in_at = case when ${isSame} then sign_in_at end, secrets_encrypted = ${await sealSecrets(env, tx, row.id, keyOf(row), { ...secrets, signIn: secret })}, refused = '[]', refused_settings = null, told_problem_at = null`, true)
  await record(env, tx, actor, 'studio.hosted.sign_in_changed', row.id, { host: new URL(issuer).host, ...(asksForPeople(row, issuer) && { people }) })
  await hurry(env, tx, row.id)
}

// ── what it reaches ──────────────────────────────────────────────────────────

const readOrThrow = (text: string): string => {
  const read = readAddress(text)
  if ('problem' in read) throw wrong('address', read.problem)
  return read.address
}

/** The gateways ask for the list again and again, so nothing has to be told to the machine. */
export async function allowAddress(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, text: string, note: string): Promise<void> {
  const address = readOrThrow(text)
  const row = await hold(tx, null)
  const all = await listAddresses(tx, row.id)
  if (!all.some((one) => one.address === address) && all.length >= L.addresses) throw new ApiError('limit_reached', `It can reach at most ${L.addresses} addresses.`, { details: { limit: 'studio_hosted_addresses', max: L.addresses } })
  const made = await tx.named('studio.hosted.allow')`
    insert into studio_hosted_addresses (org_id, hosted_id, address, note, added_by, added_at) values (${tx.orgId}, ${row.id}, ${address}, ${note}, ${actor.userId}, ${new Date(env.now())}) on conflict do nothing returning 1`
  if (made.length > 0) await record(env, tx, actor, 'studio.hosted.address_allowed', row.id, inRecord(address))
}

export async function disallowAddress(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, text: string): Promise<void> {
  const address = readOrThrow(text)
  const row = await hold(tx, null)
  const gone = await tx.named('studio.hosted.disallow')`delete from studio_hosted_addresses where org_id = ${tx.orgId} and hosted_id = ${row.id} and address = ${address} returning 1`
  if (gone.length > 0) await record(env, tx, actor, 'studio.hosted.address_closed', row.id, inRecord(address))
}

// ── its own name ─────────────────────────────────────────────────────────────

const isOurs = (name: string, regions: readonly HostedRegion[], studioAddress: string): boolean =>
  [...regions.map(({ address }) => address.host.replace(/:\d+$/, '')), new URL(studioAddress).hostname].some((host) => name === host || name.endsWith(`.${host}`))

export async function setHostedDomain(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number, name: string | null): Promise<void> {
  if (!env.config.certificates) throw refuse('no_domains', 'There are no own names here.')
  if (name !== null && isOurs(name, env.config.regions, env.studioAddress)) throw wrong('domain', 'is one of ours. Name one that belongs to you')
  const row = await hold(tx, was)
  const before = await findDomain(tx, row.id)
  if ((before?.name ?? null) === name) return
  const at = new Date(env.now())
  if (before) {
    await tx.named('studio.hosted.drop_challenges')`delete from studio_hosted_challenges where org_id = ${tx.orgId} and hosted_id = ${row.id}`
    await tx.named('studio.hosted.drop_domain')`delete from studio_hosted_domains where org_id = ${tx.orgId} and hosted_id = ${row.id}`
  }
  if (name !== null) await tx.named('studio.hosted.add_domain')`insert into studio_hosted_domains (org_id, hosted_id, name, created_at, next_at) values (${tx.orgId}, ${row.id}, ${name}, ${at}, ${at})`
  // people come by the address of ours again
  await edit(tx, row.id, 'set_domain', at, tx.fragment`told_problem_at = told_problem_at`, before?.state === 'used')
  await record(env, tx, actor, 'studio.hosted.domain_changed', row.id, { domain: name, before: before?.name.slice(0, 200) ?? null })
  if (name !== null) await hurryDomain(env, tx, row.id)
  await hurry(env, tx, row.id)
}

export async function lookAtHostedDomain(env: HostedServiceEnv, tx: OrgTx): Promise<void> {
  const row = await hold(tx, null)
  const looked = await tx.named('studio.hosted.look_at_domain')`update studio_hosted_domains set next_at = ${new Date(env.now())}, tries = 0 where org_id = ${tx.orgId} and hosted_id = ${row.id} returning 1`
  if (looked.length === 0) throw new ApiError('not_found', 'It has no own name.')
  await hurryDomain(env, tx, row.id)
}

/** From now on people come by it, or by the address of ours again. It is a step of its own: the sign-in service has to know the new address first. */
export async function useHostedDomain(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number, use: boolean): Promise<void> {
  const row = await hold(tx, was)
  const domain = await findDomain(tx, row.id)
  if (!domain) throw new ApiError('not_found', 'It has no own name.')
  if (use === (domain.state === 'used')) return
  if (use && domain.state !== 'ready') throw refuse('domain_not_ready', 'The name does not lead here yet, or its certificate is still being made.')
  await tx.named('studio.hosted.use_domain')`update studio_hosted_domains set state = ${use ? 'used' : 'ready'} where org_id = ${tx.orgId} and hosted_id = ${row.id}`
  await edit(tx, row.id, 'use_domain', new Date(env.now()), tx.fragment`told_problem_at = told_problem_at`, true)
  await record(env, tx, actor, 'studio.hosted.domain_used', row.id, { domain: domain.name, use })
  await hurry(env, tx, row.id)
}

// ── the customer's part of its settings ──────────────────────────────────────

const settingsJson = (row: HostedRow): StudioHostedSettings => ({ edits: row.edits, text: row.settings, refusedText: row.refusedSettings, secrets: row.secretNames })

export async function hostedSettings(tx: OrgTx): Promise<StudioHostedSettings> {
  const row = await findHosted(tx)
  if (!row || !isOpen(row)) throw none()
  return settingsJson(row)
}

/** Each in its own transaction (`OrgTx`), because the machine is asked in between. */
export type InOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>

function withSecrets(before: HostedSecrets, changes: StudioHostedSetSettings['secrets']): HostedSecrets {
  const settings = Object.fromEntries([...Object.entries(before.settings).filter(([name]) => !(name in changes)), ...Object.entries(changes).flatMap(([name, value]) => (value === null ? [] : [[name, value] as const]))].sort(([a], [b]) => (a < b ? -1 : 1)))
  if (Object.keys(settings).length > L.secrets) throw new ApiError('limit_reached', `Its settings can have at most ${L.secrets} secrets.`, { details: { limit: 'studio_hosted_secrets', max: L.secrets } })
  return { ...before, settings }
}

/** When its machine answers, it says at once what is wrong with them, and nothing changes. Else they are kept, and hold when it can begin with them. */
export async function setHostedSettings(env: HostedServiceEnv, inOrg: InOrg, actor: StudioActor, { was, text, secrets: changes }: StudioHostedSetSettings): Promise<StudioHostedSettings> {
  const { row, ask } = await inOrg('check_settings', async (tx) => {
    const row = await hold(tx, was)
    const secrets = withSecrets(await open(env, tx, row), changes)
    const reach = env.reach.get(row.region)
    if (!reach || !row.machineUrl || !row.door || !row.machineId) return { row, ask: null }
    const spec = specOf({ ...row, settings: text, generation: row.generation + 1 }, secrets, { address: addressOfHosted(reach.region, row.label, await findDomain(tx, row.id)), isPaused: false, region: reach.region, copies: reach.copies, studioAddress: env.studioAddress, code: null })
    return { row, ask: { calls: reach.calls, at: { url: row.machineUrl, door: await openDoorKey(env, tx, row.machineId, row.door) }, spec } }
  })
  const said = ask && (await tell(ask.calls, ask.at, ask.spec, true))
  if (said && said.problems.length > 0) throw new ApiError('validation_failed', 'Your Runtime cannot begin with these settings.', { details: said.problems.slice(0, 50).map(({ field, message }) => ({ path: field.slice(0, 300), message: message.slice(0, 1_000) })) })
  return inOrg('set_settings', async (tx) => {
    const now = await hold(tx, row.edits)
    const secrets = withSecrets(await open(env, tx, now), changes)
    const names = Object.keys(secrets.settings)
    await edit(tx, now.id, 'set_settings', new Date(env.now()), tx.fragment`
      settings = ${text}, secrets_encrypted = ${await sealSecrets(env, tx, now.id, keyOf(now), secrets)}, secret_names = ${JSON.stringify(names)}::text::jsonb, refused = '[]', refused_settings = null, told_problem_at = null`, true)
    await record(env, tx, actor, 'studio.hosted.settings_changed', now.id, { count: names.length })
    await hurry(env, tx, now.id)
    return settingsJson((await readHosted(tx, now.id))!)
  })
}

// ── the end ──────────────────────────────────────────────────────────────────

/** Nobody works in it any more, and everything of it goes into one file. */
export async function askToLeave(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number): Promise<void> {
  const row = await hold(tx, was)
  if (!row.readyAt) throw refuse('nothing_yet', 'It never worked, so there is nothing to export. End it at once.')
  if (row.stopped) throw refuse(row.stopped, 'It is stopped. The export can be made when it works again.')
  if (row.exportId) throw refuse('busy', 'The export of before is still being deleted. Try again in a moment.')
  const at = new Date(env.now())
  await edit(tx, row.id, 'ask_leave', at, tx.fragment`state = 'leaving', state_at = ${at}, problem = null, leave_asked_at = ${at}, leave_asked_by = ${actor.userId}, export_id = ${Bun.randomUUIDv7()}`, true)
  await windowsOfState(tx, row.id, row.state, 'leaving', at, false)
  await record(env, tx, actor, 'studio.hosted.leave_asked', row.id, { days: L.leavingDays })
  await hurry(env, tx, row.id)
}

const holdLeaving = async (tx: OrgTx): Promise<HostedRow> => {
  const row = await lockOpenHosted(tx)
  if (!row) throw none()
  if (row.state !== 'leaving') throw refuse('not_leaving', row.state === 'ending' ? 'Everything of it is being deleted.' : 'Nobody asked for its end.')
  return row
}

export async function askToStay(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, was: number): Promise<void> {
  const row = await holdLeaving(tx)
  if (row.edits !== was) throw refuse('changed', 'Somebody else changed it meanwhile. Look at it again.')
  const at = new Date(env.now())
  await edit(tx, row.id, 'ask_stay', at, tx.fragment`state = 'changing', state_at = ${at}, problem = null, leave_asked_at = null, leave_asked_by = null, delete_at = null`, true)
  await windowsOfState(tx, row.id, row.state, 'changing', at, false)
  await record(env, tx, actor, 'studio.hosted.stays', row.id, {})
  await hurry(env, tx, row.id)
}

/** Everything of it is deleted now, also when nobody took the export. */
export async function askToEnd(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<void> {
  const row = await lockOpenHosted(tx)
  if (!row || row.id !== id) {
    // it ended in the meantime
    if (await readHosted(tx, id)) return
    throw none()
  }
  if (row.state === 'ending') return
  const at = new Date(env.now())
  await edit(tx, row.id, 'ask_end', at, tx.fragment`state = 'ending', state_at = ${at}, stopped_why = null, problem = null, ended_why = 'asked', ended_by = ${actor.userId}`, false)
  if (row.readyAt) await windowsOfState(tx, row.id, row.state, 'ending', at, false)
  await record(env, tx, actor, 'studio.hosted.end_asked', row.id, { hasExport: row.exportAt !== null })
  await hurry(env, tx, row.id)
}

const made = async (tx: OrgTx): Promise<HostedRow> => {
  const row = await holdLeaving(tx)
  if (!row.exportAt) throw refuse('not_made', 'The export is still being made.')
  return row
}

/** Where the file is for the next minutes. */
export async function exportAddress(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor): Promise<StudioHostedExport> {
  const row = await made(tx)
  if (!env.reach.has(row.region)) throw none()
  const secrets = await open(env, tx, row)
  await record(env, tx, actor, 'studio.hosted.export_taken', row.id, { bytes: row.exportBytes! })
  return addressOfExport(env, tx, row, row.exportId!, secrets)
}

/** Of a file with everything that lies in the bucket of the Runtime. */
export async function addressOfExport(env: HostedServiceEnv, tx: OrgTx, row: HostedRow, exportId: string, secrets: HostedSecrets): Promise<StudioHostedExport> {
  const { region, buckets } = env.reach.get(row.region)!
  const until = Math.floor(env.now() / 1000) + EXPORT_SECONDS
  const at = (address: string): StudioHostedExport => ({ address, until: new Date(until * 1000).toISOString() })
  if (buckets && secrets.bucket) return at(buckets.address(row.id, exportKeyOf(exportId), EXPORT_SECONDS, secrets.bucket))
  // on this computer the file lies on the volume of the machine
  if (!row.machineId || !row.door) throw refuse('not_made', 'The machine with the export does not answer now.')
  return at(`${addressIn(region, row.label)}${exportPathOf(exportId)}?${new URLSearchParams({ until: String(until), proof: proofOf(await openDoorKey(env, tx, row.machineId, row.door), exportId, until) })}`)
}

/** The keys that open what is encrypted in the export: connections and secrets that people wrote into the Runtime. */
export async function exportKeys(env: HostedServiceEnv, tx: OrgTx, actor: StudioActor): Promise<StudioHostedKeys> {
  const now = await lockOpenHosted(tx)
  // one that was made while the Runtime goes on needs them as well
  const row = now && isOpen(now) && (await lastExport(tx, now.id))?.state === 'made' ? now : await made(tx)
  const { keys } = await open(env, tx, row)
  await record(env, tx, actor, 'studio.hosted.keys_taken', row.id, { count: keys.length })
  return { keys: keys.map(({ id, key }) => ({ id, key })) }
}
