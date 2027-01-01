/**
 * CTL-8 (#2388): secrets of one person in a workspace that several people share (docs/cloud/personal-secrets.md).
 *
 * - Each person has their own, by name, in each organisation: for every workspace that they work in, or for some workspaces and repositories, with an end if
 *   they like. Nobody reads the value again, they themselves neither.
 * - The organisation says whether there are any, for which names, and whose value counts when both have the name (`PersonalSecretRules`).
 * - Administrators see names, people and age. They can end one, and read none.
 * - What commands get is in delivery.ts.
 */
import type { OrgTx } from '@nexgile/db'
import {
  canWorkInWorkspaces,
  type MyPersonalSecrets,
  PERSONAL_SECRET_LIMITS as L,
  type PersonalSecret,
  type PersonalSecretList,
  personalSecretNameProblem,
  type PersonalSecretRules,
  type PersonalSecretState,
  type PutPersonalSecretBody,
  type SetPersonalSecretRulesBody,
} from '@nexgile/platform-client'
import { matchesGlob } from '@nexgile/shared/managed-settings/match'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted } from '../../notifications/email-data.ts'
import type { RuleActor } from '../rule-sets/service.ts'
import * as store from './store.ts'

/** The label of `personal_secrets.value_encrypted`, whose id is the row's. */
export const PERSONAL_SECRET_LABEL = 'personal-secret'

export interface PersonalSecretsEnv {
  audit: AuditSink
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  now(): number
}

type Verb = 'personal_secret.created' | 'personal_secret.changed' | 'personal_secret.deleted' | 'personal_secret.rules_changed'

const record = <V extends Verb>(env: PersonalSecretsEnv, tx: OrgTx, actor: RuleActor, action: V, target: { type: 'personal_secret' | 'user' | 'organization'; id: string }, details: AuditDetailsOf<V>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target,
      outcome: 'success',
      details: details as never,
      requestId: actor.requestId,
      ip: actor.ip,
      userAgent: actor.userAgent,
    },
    tx,
  )

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const changedMeanwhile = (what: string) => new ApiError('conflict', `Somebody changed ${what} meanwhile. Look at it again.`, { details: { reason: 'changed_meanwhile' } })
const once = (ids: readonly string[]): string[] => [...new Set(ids)].sort()

/** Whether the organisation lets people have a secret of this name. */
export const isNameAllowed = (rules: Pick<PersonalSecretRules, 'names'>, name: string): boolean => rules.names.length === 0 || rules.names.some((pattern) => matchesGlob(pattern, name))

type Stated = Pick<store.OwnRow, 'name' | 'everywhere' | 'endsAt' | 'isShared'> & { places: number }
function stateOf(row: Stated, rules: PersonalSecretRules, now: number): PersonalSecretState {
  if (row.endsAt && row.endsAt.getTime() <= now) return 'ended'
  if (!isNameAllowed(rules, row.name)) return 'name_not_allowed'
  if (!row.everywhere && row.places === 0) return 'nowhere'
  return row.isShared && rules.wins === 'organization' ? 'organization_wins' : 'counts'
}
const iso = (at: Date | null): string | null => at?.toISOString() ?? null

const ownJson = ({ usedAt, isShared, ...row }: store.OwnRow, rules: PersonalSecretRules, now: number): PersonalSecret => ({
  ...row,
  endsAt: iso(row.endsAt),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  lastUsedAt: iso(usedAt),
  alsoOfOrganization: isShared,
  state: stateOf({ ...row, isShared, places: row.workspaces.length + row.repositories.length }, rules, now),
})

// ── the person themselves ────────────────────────────────────────────────────

const mayHaveOwn = async (tx: OrgTx, userId: string): Promise<boolean> => canWorkInWorkspaces(await standingIn(tx, userId))

export async function mySecrets(env: PersonalSecretsEnv, tx: OrgTx, userId: string): Promise<MyPersonalSecrets> {
  const now = env.now()
  const { allowed, names, wins, ...rest } = await store.rulesOf(tx)
  const rows = await store.ownSecrets(tx, userId, new Date(now))
  return { items: rows.map((row) => ownJson(row, { allowed, names, wins, ...rest }, now)), rules: { allowed, names, wins }, mayAdd: await mayHaveOwn(tx, userId), limit: L.perPerson }
}

export async function putMine(env: PersonalSecretsEnv, tx: OrgTx, actor: RuleActor, name: string, body: PutPersonalSecretBody): Promise<PersonalSecret> {
  const { userId } = actor
  const problem = personalSecretNameProblem(name)
  if (problem) throw invalid('params.name', problem)
  if (!(await mayHaveOwn(tx, userId))) throw new AuthzRefusal('cowork.threads.start', 'role', 'forbidden', { message: 'You work in no workspace of this organisation, so no command of yours could use it.', details: { reason: 'works_nowhere' } })
  const rules = await store.rulesOf(tx)
  if (!rules.allowed) throw new ApiError('forbidden', 'Your organisation allows no secrets of one person.', { details: { reason: 'not_allowed' } })
  if (!isNameAllowed(rules, name)) throw new ApiError('forbidden', `Your organisation allows only these names: ${rules.names.join(', ')}.`, { details: { reason: 'name_not_allowed', names: rules.names } })

  const now = new Date(env.now())
  const endsAt = body.endsAt === null ? null : new Date(body.endsAt)
  await store.lockOwn(tx, userId)
  const was = await store.findOwn(tx, userId, name)
  if ((was?.version ?? null) !== body.expectedVersion) throw changedMeanwhile(`your secret ${name}`)
  if (endsAt && endsAt <= now) throw invalid('body.endsAt', 'must be in the future')
  const [workspaceIds, repositoryIds] = [once(body.workspaceIds ?? []), once(body.repositoryIds ?? [])]
  const wrong = await store.wrongPlace(tx, userId, workspaceIds, repositoryIds)
  // whose it is, or was, is not said
  if (wrong) throw new ApiError('not_found', wrong === 'workspaceIds' ? 'You do not work in one of these workspaces (any more).' : 'One of these repositories is not there any more.', { details: { reason: 'place_not_found', kind: wrong === 'workspaceIds' ? 'workspace' : 'repository' } })

  const bytes = body.value === undefined ? null : new TextEncoder().encode(body.value)
  const amount = await store.amountOf(tx, userId)
  if (!was && amount.n >= L.perPerson) throw new ApiError('limit_reached', `You can have at most ${L.perPerson} secrets of your own. Delete one that you do not need.`, { details: { limit: 'personal_secrets', max: L.perPerson } })
  if (bytes && amount.bytes - (was?.bytes ?? 0) + bytes.length > L.bytesPerPerson) {
    throw new ApiError('limit_reached', `All your secrets together can have at most ${L.bytesPerPerson / 1024} KiB, because each command gets them all.`, { details: { limit: 'personal_secrets_bytes', max: L.bytesPerPerson } })
  }
  const id = was?.id ?? Bun.randomUUIDv7()
  const value = bytes && { sealed: packEncrypted(await env.encryptForOrg(tx, { label: PERSONAL_SECRET_LABEL, id }, bytes)), bytes: bytes.length }
  bytes?.fill(0)
  const to = { everywhere: body.everywhere, endsAt, at: now }
  if (was) await store.changeOwn(tx, id, { ...to, value })
  else await store.insertOwn(tx, { ...to, id, userId, name, value: value! })
  await store.putPlaces(tx, id, workspaceIds, repositoryIds)
  await record(env, tx, actor, was ? 'personal_secret.changed' : 'personal_secret.created', { type: 'personal_secret', id }, {
    label: name, everywhere: body.everywhere, workspaces: workspaceIds.length, repositories: repositoryIds.length, ends: endsAt !== null, new_value: value !== null,
  })
  const [row] = await store.ownSecrets(tx, userId, now, name)
  return ownJson(row!, rules, now.getTime())
}

export async function deleteMine(env: PersonalSecretsEnv, tx: OrgTx, actor: RuleActor, name: string): Promise<void> {
  const gone = await store.deleteOwn(tx, { userId: actor.userId, name })
  if (!gone) throw new ApiError('not_found', 'You have no secret of this name.')
  await record(env, tx, actor, 'personal_secret.deleted', { type: 'user', id: actor.userId }, { label: name, reason: 'person', count: 1 })
}

// ── administrators ───────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function placeIn(cursor: string | undefined): readonly [string, string] | null {
  if (!cursor) return null
  try {
    const parts: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(parts) && parts.length === 2 && typeof parts[0] === 'string' && !parts[0].includes('\0') && typeof parts[1] === 'string' && UUID.test(parts[1])) return [parts[0], parts[1]]
  } catch {
    // said below
  }
  throw invalid('query.cursor', 'is not a cursor of this list')
}

export async function listOfAll(env: PersonalSecretsEnv, tx: OrgTx, { q, limit, cursor }: { q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<PersonalSecretList> {
  const now = env.now()
  const rules = await store.rulesOf(tx)
  const { rows, total } = await store.listAll(tx, { q, limit: limit + 1, after: placeIn(cursor), now: new Date(now) })
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return {
    items: items.map(({ userId, personName, email, isShared, usedAt, ...row }) => ({
      ...row,
      person: { id: userId, name: personName, email },
      endsAt: iso(row.endsAt),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lastUsedAt: iso(usedAt),
      state: stateOf({ ...row, isShared, places: row.workspaces + row.repositories }, rules, now),
    })),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([last.name, last.id])).toString('base64url') : null,
    total,
  }
}

export async function endOne(env: PersonalSecretsEnv, tx: OrgTx, actor: RuleActor, id: string): Promise<void> {
  const gone = await store.deleteOwn(tx, { id })
  if (!gone) throw new ApiError('not_found')
  await record(env, tx, actor, 'personal_secret.deleted', { type: 'user', id: gone.userId }, { label: gone.name, reason: 'administrator', count: 1 })
}

export async function setRules(env: PersonalSecretsEnv, tx: OrgTx, actor: RuleActor, { expectedVersion, ...body }: SetPersonalSecretRulesBody): Promise<PersonalSecretRules> {
  const was = await store.rulesOf(tx)
  const to = { ...body, names: [...new Set(body.names)] }
  if (was.version !== expectedVersion) throw changedMeanwhile('these rules')
  if (was.allowed === to.allowed && was.wins === to.wins && JSON.stringify(was.names) === JSON.stringify(to.names)) return was
  if (!(await store.putRules(tx, to, expectedVersion, actor.personId, new Date(env.now())))) throw changedMeanwhile('these rules')
  await record(env, tx, actor, 'personal_secret.rules_changed', { type: 'organization', id: tx.orgId }, { allowed: to.allowed, patterns: to.names.slice(0, L.patterns), wins: to.wins, allowed_was: was.allowed, patterns_were: was.names.slice(0, L.patterns), wins_was: was.wins })
  return store.rulesOf(tx)
}
