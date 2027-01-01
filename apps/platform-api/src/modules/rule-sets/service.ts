/**
 * The rules of the sets themselves (CTL-6, docs/cloud/rule-sets.md): who may make, change and give one is the action `rules.manage`; each change stands in the
 * audit log, and holds as soon as it commits: what the platform decides reads the sets again each time, and the runners hear of it with their next heartbeat.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { RULE_KINDS, RULE_SET_LIMITS as L, type ReadySet, type RightId, type RuleKind, type RulePlaceRef, type RuleSet, type SetRules } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { setChangesPlaces } from '../../relay/systems/store.ts'
import { deleteRulesOfSet } from '../message-rules/service.ts'
import type { Actor } from '../orgs/store.ts'
import { beyond, countSets, deleteSetRow, getSet, holdSet, insertPlace, insertSet, openedBySet, placesThere, refKey, removePlace, saveSet, type SetRow } from './store.ts'

export interface RuleSetsEnv {
  audit: AuditSink
  now: () => number
}
/** Who asks: the person or token for the records. */
export interface RuleActor extends Actor {
  /** Null for a service token, which is nobody. */
  personId: string | null
}

const missing = (): ApiError => new ApiError('not_found', 'There is no such set of rules.')
const nameTaken = (): ApiError => new ApiError('conflict', 'There is a set with this name already.', { details: { reason: 'name_taken' } })

type RuleAction = 'rule_set.created' | 'rule_set.changed' | 'rule_set.deleted' | 'rule_set.given' | 'rule_set.taken'
const record = <A extends RuleAction>(env: RuleSetsEnv, tx: OrgTx, actor: RuleActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target: { type: 'rule_set', id },
      outcome: 'success',
      details,
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
    },
    tx,
  )

async function held(tx: OrgTx, id: string, expectedVersion: number | null, hold: 'share' | 'change'): Promise<SetRow & { stored: unknown }> {
  const set = await holdSet(tx, id, hold)
  if (!set) throw missing()
  if (expectedVersion !== null && set.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: set.version } })
  return set
}

/** Two people who take the same name at the same moment: the second one hears that there is one. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw sqlState(error) === '23505' ? nameTaken() : error
  }
}

const answer = async (tx: OrgTx, id: string): Promise<RuleSet> => {
  const set = await getSet(tx, id)
  if (!set) throw missing()
  return set
}

/** The kinds in a fixed order, so that two writings of the same rules are the same text. */
const ordered = (rules: SetRules): Record<string, unknown> => Object.fromEntries(RULE_KINDS.flatMap((kind) => (rules[kind] === undefined ? [] : [[kind, rules[kind]]])))
const kindsOf = (rules: SetRules): RuleKind[] => RULE_KINDS.filter((kind) => rules[kind] !== undefined)

export async function createSet(env: RuleSetsEnv, tx: OrgTx, actor: RuleActor, body: { name: string; description: string; ready: ReadySet | null; rules: SetRules }): Promise<RuleSet> {
  await tx.named('rule_sets.lock')`select pg_advisory_xact_lock(hashtextextended(${`rule-sets:${tx.orgId}`}, 0))`
  if ((await countSets(tx)) >= L.sets) throw new ApiError('limit_reached', `An organisation can have at most ${L.sets} sets of rules. Delete one that nobody needs.`, { details: { limit: 'rule_sets', max: L.sets } })
  const id = Bun.randomUUIDv7()
  const name = body.name.normalize('NFC')
  await named(() => insertSet(tx, { id, name, description: body.description, ready: body.ready, rules: ordered(body.rules) }, actor.personId, new Date(env.now())))
  await record(env, tx, actor, 'rule_set.created', id, { set: name, kinds: kindsOf(body.rules) })
  return answer(tx, id)
}

export async function updateSet(
  env: RuleSetsEnv,
  tx: OrgTx,
  actor: RuleActor,
  id: string,
  to: { expectedVersion: number; name?: string | undefined; description?: string | undefined; rules?: SetRules | undefined },
): Promise<RuleSet> {
  const was = await held(tx, id, to.expectedVersion, 'change')
  const name = to.name?.normalize('NFC') ?? was.name
  const rules = to.rules ?? was.rules
  const before = ordered(was.rules)
  const after = ordered(rules)
  const changed = RULE_KINDS.filter((kind) => JSON.stringify(before[kind]) !== JSON.stringify(after[kind]))
  const description = to.description ?? was.description
  if (name === was.name && description === was.description && changed.length === 0) return answer(tx, id)
  // a set that somebody gave a name of their own is no ready one any more; what a newer version wrote stays in the row
  await named(() => saveSet(tx, { id, name, description, ready: name === was.name ? was.ready : null, rules: { ...after, ...beyond(was.stored) } }, actor.personId, new Date(env.now())))
  await record(env, tx, actor, 'rule_set.changed', id, { set: name, ...(name !== was.name && { set_before: was.name }), kinds: changed })
  return answer(tx, id)
}

const countOf = (set: RuleSet): number => Object.values(set.places.counts).reduce((sum, n) => sum + n, 0)

export async function deleteSet(env: RuleSetsEnv, tx: OrgTx, actor: RuleActor, id: string, { expectedVersion, evenInUse }: { expectedVersion: number; evenInUse: boolean }): Promise<void> {
  const set = await held(tx, id, expectedVersion, 'change')
  const places = countOf(await answer(tx, id))
  if (places > 0 && !evenInUse) throw new ApiError('conflict', 'This set holds somewhere. Say that it may be deleted anyway.', { details: { reason: 'rule_set_in_use', places } })
  await deleteRulesOfSet(env, tx, actor, id)
  await setChangesPlaces(tx, id)
  await deleteSetRow(tx, id)
  await record(env, tx, actor, 'rule_set.deleted', id, { set: set.name, places })
}

/**
 * Two things come with a set besides its rules: systems in the company's network (for its repositories and workspaces), and sign-ins to a cloud account. Who gives such a
 * set to a further place opens them there, so they need the right to do that too. Taking a set away opens nothing.
 */
async function mustMayOpen(tx: OrgTx, id: string, to: readonly RulePlaceRef[], may: (right: RightId) => boolean): Promise<void> {
  const opens = await openedBySet(tx, id)
  const needed: RightId[] = []
  if (opens.systems && to.some(({ kind }) => kind === 'repository' || kind === 'workspace')) needed.push('organisation.change')
  if (opens.signIns) needed.push('secrets.manage')
  const lacked = needed.filter((right) => !may(right))
  if (lacked.length > 0) throw new AuthzRefusal('rules.manage', 'right_missing', 'forbidden', { message: 'This set also opens systems of your network or a cloud account. Giving it needs the right to do that, too.', details: { reason: 'right_missing', rights: lacked } })
}

/** `may`: whether whoever asks has this right as well. */
export async function giveSet(env: RuleSetsEnv, tx: OrgTx, actor: RuleActor, id: string, to: readonly RulePlaceRef[], may: (right: RightId) => boolean): Promise<number> {
  const set = await held(tx, id, null, 'share')
  await mustMayOpen(tx, id, to, may)
  const at = new Date(env.now())
  // always in the same order: two who give the same set to the same places at once wait for each other once
  const each = [...new Map(to.map((ref) => [`${ref.kind}:${refKey(ref)}`, ref])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, ref]) => ref)
  for (const kind of new Set(each.map((ref) => ref.kind))) {
    const wanted = each.filter((ref) => ref.kind === kind)
    const there = await placesThere(tx, kind, wanted)
    const gone = wanted.find((ref) => !there.has(refKey(ref)))
    if (gone) throw new ApiError('not_found', 'One of them is not there any more.', { details: { reason: 'place_not_found', kind, id: gone.id } })
  }
  let given = 0
  for (const ref of each) {
    if (!(await insertPlace(tx, id, ref, actor.personId, at))) continue
    given++
    await record(env, tx, actor, 'rule_set.given', id, { set: set.name, kind: ref.kind, to: refKey(ref) })
  }
  if (given > 0) await setChangesPlaces(tx, id)
  return given
}

export async function takeSet(env: RuleSetsEnv, tx: OrgTx, actor: RuleActor, id: string, placeId: string): Promise<void> {
  const set = await held(tx, id, null, 'share')
  const gone = await removePlace(tx, id, placeId)
  if (!gone) throw new ApiError('not_found', 'It does not have this set any more.', { details: { reason: 'place_gone' } })
  await setChangesPlaces(tx, id)
  await record(env, tx, actor, 'rule_set.taken', id, { set: set.name, kind: gone.kind, from: gone.id })
}
