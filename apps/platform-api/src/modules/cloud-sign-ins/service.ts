/**
 * The rules of the sign-ins themselves (MCH-13, docs/cloud/cloud-sign-in.md): whoever may manage the organisation's secrets makes and changes them, because each
 * one stands in the place of a saved key. Each change is in the audit log and holds as soon as it commits: the platform reads them again for every token.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { audienceOf, CLOUD_SIGN_IN_LIMITS as L, type CloudSettings, type CloudSignIn } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { RuleActor } from '../rule-sets/service.ts'
import { countSignIns, deleteSignIn, holdSignIn, insertSignIn, listSignIns, missingPlace, otherAudiences, type Places, placesOf, putPlaces, saveSignIn, type SignInRow } from './store.ts'

export interface SignInsEnv {
  audit: AuditSink
  now: () => number
}
export interface SignInChange extends Places {
  name: string
  settings: CloudSettings
  audience: string
  minutes: number
  outside: boolean
}

export const noSignIn = (): ApiError => new ApiError('not_found', 'There is no such sign-in.')
const nameTaken = (): ApiError => new ApiError('conflict', 'There is a sign-in with this name already.', { details: { reason: 'name_taken' } })

/** As much of an audience as the audit log takes. */
export const audienceSaid = (audience: string): string => audience.slice(0, 200)

type SignInAction = 'cloud_sign_in.created' | 'cloud_sign_in.changed' | 'cloud_sign_in.deleted' | 'cloud_sign_in.checked'
export const record = <A extends SignInAction>(env: SignInsEnv, tx: OrgTx, actor: RuleActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target: { type: 'cloud_sign_in', id },
      outcome: 'success',
      details,
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
    },
    tx,
  )

async function held(tx: OrgTx, id: string, expectedVersion: number): Promise<SignInRow> {
  const row = await holdSignIn(tx, id)
  if (!row) throw noSignIn()
  if (row.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: row.version } })
  return row
}

export async function signInOf(tx: OrgTx, id: string, now: number): Promise<CloudSignIn> {
  const [one] = await listSignIns(tx, now, id)
  if (!one) throw noSignIn()
  return one
}

/** Two people who take the same name at the same moment: the second one hears that there is one. A place that goes at the same moment is not there. */
async function written(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    if (sqlState(error) === '23505') throw nameTaken()
    if (sqlState(error) === '23503') throw placeGone()
    throw error
  }
}
/** Its number is not said: it may be another organisation's, and an answer names nothing of those. */
const placeGone = (which?: { kind: string }): ApiError => new ApiError('not_found', 'One of them is not there any more.', { details: { reason: 'place_not_found', ...(which && { kind: which.kind }) } })

const wordsOf = (to: SignInChange) => ({ name: to.name, settings: to.settings, audience: to.audience, minutes: to.minutes, outside: to.outside })
const once = (ids: readonly string[]): string[] => [...new Set(ids)].sort()

/** One after the other in an organisation: they are counted, and an audience can belong to one alone. */
const lockSignIns = (tx: OrgTx) => tx.named('cloud_sign_ins.lock')`select pg_advisory_xact_lock(hashtextextended(${`cloud-sign-ins:${tx.orgId}`}, 0))`

/**
 * Amazon cannot look at the sets of rules, so there a role for them takes every subject of the organisation, and only the audience says that the rules held. A
 * token of another sign-in for the same audience would open it too.
 */
async function ownAudience(tx: OrgTx, id: string, to: SignInChange): Promise<void> {
  const audience = audienceOf(to)
  if (audience === null) return
  const isOwn = (cloud: string, forRules: boolean) => cloud === 'aws' && forRules
  const other = (await otherAudiences(tx, id)).find((one) => one.audience === audience && (isOwn(one.cloud, one.forRules) || isOwn(to.settings.cloud, to.ruleSetIds.length > 0)))
  if (other) throw new ApiError('conflict', `The sign-in "${other.name}" is for this audience already. One for sets of rules at Amazon needs an audience of its own.`, { details: { reason: 'audience_taken', name: other.name } })
}

async function place(tx: OrgTx, id: string, to: Places): Promise<void> {
  const gone = await missingPlace(tx, to)
  if (gone) throw placeGone(gone)
  await putPlaces(tx, id, to)
}

export async function createSignIn(env: SignInsEnv, tx: OrgTx, actor: RuleActor, body: SignInChange): Promise<CloudSignIn> {
  await lockSignIns(tx)
  if ((await countSignIns(tx)) >= L.signIns) throw new ApiError('limit_reached', `An organisation can have at most ${L.signIns} sign-ins. Remove one that nobody needs.`, { details: { limit: 'cloud_sign_ins', max: L.signIns } })
  const id = Bun.randomUUIDv7()
  const places = { repositoryIds: once(body.repositoryIds), ruleSetIds: once(body.ruleSetIds) }
  await ownAudience(tx, id, body)
  await written(async () => {
    await insertSignIn(tx, id, wordsOf(body), actor.personId, new Date(env.now()))
    await place(tx, id, places)
  })
  await record(env, tx, actor, 'cloud_sign_in.created', id, { sign_in: body.name, cloud: body.settings.cloud, minutes: body.minutes, outside: body.outside, repositories: places.repositoryIds.length, rule_sets: places.ruleSetIds.length })
  return signInOf(tx, id, env.now())
}

/** The fields in a fixed order, so that two writings of the same names are the same text. */
const text = (settings: CloudSettings): string => JSON.stringify(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))

export async function updateSignIn(env: SignInsEnv, tx: OrgTx, actor: RuleActor, id: string, { expectedVersion, ...to }: SignInChange & { expectedVersion: number }): Promise<CloudSignIn> {
  await lockSignIns(tx)
  const was = await held(tx, id, expectedVersion)
  const before = await placesOf(tx, id)
  const places = { repositoryIds: once(to.repositoryIds), ruleSetIds: once(to.ruleSetIds) }
  const changed = [
    ...(was.name === to.name ? [] : ['name' as const]),
    ...(text(was.settings) === text(to.settings) ? [] : ['settings' as const]),
    ...(was.audience === to.audience ? [] : ['audience' as const]),
    ...(was.minutes === to.minutes ? [] : ['minutes' as const]),
    ...(was.outside === to.outside ? [] : ['outside' as const]),
    ...(JSON.stringify(before) === JSON.stringify(places) ? [] : ['places' as const]),
  ]
  if (changed.length === 0) return signInOf(tx, id, env.now())
  await ownAudience(tx, id, to)
  await written(async () => {
    await saveSignIn(tx, id, wordsOf(to), actor.personId, new Date(env.now()))
    await place(tx, id, places)
  })
  await record(env, tx, actor, 'cloud_sign_in.changed', id, { sign_in: to.name, ...(was.name !== to.name && { sign_in_before: was.name }), changed, cloud: to.settings.cloud, minutes: to.minutes, outside: to.outside, repositories: places.repositoryIds.length, rule_sets: places.ruleSetIds.length })
  return signInOf(tx, id, env.now())
}

export async function removeSignIn(env: SignInsEnv, tx: OrgTx, actor: RuleActor, id: string, expectedVersion: number): Promise<void> {
  const was = await held(tx, id, expectedVersion)
  await deleteSignIn(tx, id)
  await record(env, tx, actor, 'cloud_sign_in.deleted', id, { sign_in: was.name, cloud: was.settings.cloud })
}
