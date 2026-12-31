/**
 * The rules for messages themselves (CTL-13, docs/cloud/message-rules.md): who may make and change one is the action `rules.manage`, and each change stands in the
 * audit log with the name of the rule and what kind it is, never with a word or a pattern that it looks for: those can be as secret as what they find.
 */
import { randomBytes } from 'node:crypto'
import { sqlState, type OrgTx } from '@nexgile/db'
import { whyNoPattern } from '@nexgile/agent-spec/content-rules'
import { MESSAGE_RULE_LIMITS as L, type MessageRuleAction, type MessageRuleMade, type MessageRulesForAll, type MessageRuleWhat } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { NexgileEnv } from '../../config.ts'
import { OLD_SECRET_MS } from '../../cowork/threads/api/callbacks.ts'
import { ApiError } from '../../http/errors.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { RuleActor } from '../rule-sets/service.ts'
import { serviceAddress } from './service-call.ts'
import { bytesOfRules, countRules, deleteRuleRow, deleteRuleRowsOfSet, getRule, holdRule, insertRule, readForAll, renewSecret, type RuleRow, saveForAll, saveRule, type SealedSecret, type ServiceRow, setIsThere, whatIn } from './store.ts'

export const SECRET_LABEL = 'message-rule-secret'
export const OLD_SECRET_LABEL = 'message-rule-old-secret'

export interface MessageRulesEnv {
  env: NexgileEnv
  audit: AuditSink
  now: () => number
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

const missing = (): ApiError => new ApiError('not_found', 'There is no such rule.')
const isOther = (currentVersion: number): ApiError => new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion } })
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

type RuleAction = 'message_rule.created' | 'message_rule.changed' | 'message_rule.deleted' | 'message_rule.secret_renewed' | 'message_rules.changed_for_all'
const record = <A extends RuleAction>(env: Pick<MessageRulesEnv, 'audit'>, tx: OrgTx, actor: RuleActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target: action === 'message_rules.changed_for_all' ? { type: 'organization', id } : { type: 'message_rule', id },
      outcome: 'success',
      details,
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
    },
    tx,
  )

/** Two people who take the same name at the same moment: the second one hears that there is one. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw sqlState(error) === '23505' ? new ApiError('conflict', 'There is a rule with this name already.', { details: { reason: 'name_taken' } }) : error
  }
}

/** What a program of the contract cannot say: whether a pattern is one that ends in time, and whether an address can be called. */
function checked(env: MessageRulesEnv, what: MessageRuleWhat, path: string): MessageRuleWhat {
  if (what.kind === 'pattern') {
    const why = whyNoPattern(what.pattern)
    if (why) throw invalid(`${path}.pattern`, why)
  }
  return what.kind === 'service' ? { ...what, url: serviceAddress(env.env, what.url, `${path}.url`) } : what
}

async function sealed(env: MessageRulesEnv, tx: OrgTx, id: string): Promise<{ secret: string; stored: SealedSecret }> {
  const secret = `whsec_${randomBytes(32).toString('base64')}`
  return { secret, stored: { sealed: packEncrypted(await env.encryptForOrg(tx, { label: SECRET_LABEL, id }, secret)), ends: secret.slice(-4) } }
}
/** The secrets that sign a call now: that of today, and for a day the one of before. */
export async function secretsOf(env: Pick<MessageRulesEnv, 'decryptForOrg'>, tx: OrgTx, rule: Pick<ServiceRow, 'id' | 'secret' | 'oldSecret' | 'oldUntil'>, now: number): Promise<string[]> {
  const open = async (label: string, stored: Uint8Array) => new TextDecoder().decode(await env.decryptForOrg(tx, { label, id: rule.id }, unpackEncrypted(stored)))
  const secrets = [await open(SECRET_LABEL, rule.secret)]
  if (rule.oldSecret && rule.oldUntil && rule.oldUntil.getTime() > now) secrets.push(await open(OLD_SECRET_LABEL, rule.oldSecret))
  return secrets
}

const answer = async (env: MessageRulesEnv, tx: OrgTx, id: string, secret: string | null = null): Promise<MessageRuleMade> => {
  const rule = await getRule(tx, id, new Date(env.now()))
  if (!rule) throw missing()
  return { rule, secret }
}

const setThere = async (tx: OrgTx, setId: string | null): Promise<void> => {
  if (setId !== null && !(await setIsThere(tx, setId))) throw new ApiError('not_found', 'There is no such set of rules.', { details: { reason: 'set_not_found' } })
}

/** After a rule was written: together they have to fit into what a workspace gets. */
const fits = async (tx: OrgTx): Promise<void> => {
  if ((await bytesOfRules(tx)) > L.allBytes) throw new ApiError('limit_reached', `What all rules for messages look for may take ${L.allBytes / 1024 / 1024} MB at most. Use fewer or shorter words.`, { details: { limit: 'message_rules_bytes', max: L.allBytes } })
}

export async function createRule(env: MessageRulesEnv, tx: OrgTx, actor: RuleActor, body: { name: string; what: MessageRuleWhat; then: MessageRuleAction | null; on: boolean; setId: string | null }): Promise<MessageRuleMade> {
  const what = checked(env, body.what, 'body.what')
  await tx.named('message_rules.lock')`select pg_advisory_xact_lock(hashtextextended(${`message-rules:${tx.orgId}`}, 0))`
  if ((await countRules(tx)) >= L.rules) throw new ApiError('limit_reached', `An organisation can have at most ${L.rules} rules for messages. Delete one that nobody needs.`, { details: { limit: 'message_rules', max: L.rules } })
  await setThere(tx, body.setId)
  const id = Bun.randomUUIDv7()
  const name = body.name.normalize('NFC')
  const own = what.kind === 'service' ? await sealed(env, tx, id) : null
  await named(() => insertRule(tx, { id, name, what, then: body.then, on: body.on, setId: body.setId }, own?.stored ?? null, actor.personId, new Date(env.now())))
  await fits(tx)
  await record(env, tx, actor, 'message_rule.created', id, { rule: name, kind: what.kind, then: body.then, on: body.on, set: body.setId })
  return answer(env, tx, id, own?.secret)
}

async function held(tx: OrgTx, id: string, expectedVersion: number): Promise<Omit<RuleRow, 'what'> & { what: MessageRuleWhat }> {
  const row = await holdRule(tx, id)
  // what a newer version wrote cannot be changed by this one: it would lose what it says
  const what = whatIn(row?.what)
  if (!row || !what) throw missing()
  if (row.version !== expectedVersion) throw isOther(row.version)
  return { ...row, what }
}

export async function updateRule(
  env: MessageRulesEnv, tx: OrgTx, actor: RuleActor, id: string,
  to: { expectedVersion: number; name?: string | undefined; looks?: { what: MessageRuleWhat; then: MessageRuleAction | null } | undefined; on?: boolean | undefined; setId?: string | null | undefined },
): Promise<MessageRuleMade> {
  const was = await held(tx, id, to.expectedVersion)
  const next = {
    id,
    name: to.name?.normalize('NFC') ?? was.name,
    what: to.looks ? checked(env, to.looks.what, 'body.looks.what') : was.what,
    then: to.looks ? to.looks.then : was.then,
    on: to.on ?? was.on,
    setId: to.setId === undefined ? was.setId : to.setId,
  }
  const changed = [
    ...(next.name !== was.name ? (['name'] as const) : []),
    ...(canonical(next.what) !== canonical(was.what) ? (['what'] as const) : []),
    ...(next.then !== was.then ? (['then'] as const) : []),
    ...(next.on !== was.on ? (['on'] as const) : []),
    ...(next.setId !== was.setId ? (['set'] as const) : []),
  ]
  if (changed.length === 0) return answer(env, tx, id)
  if (next.setId !== was.setId) await setThere(tx, next.setId)
  // a service that moves gets another secret: the one of before may be known where it was
  const moves = next.what.kind === 'service' && !(was.what.kind === 'service' && URL.parse(was.what.url)?.host === URL.parse(next.what.url)?.host)
  const own = moves ? await sealed(env, tx, id) : null
  await named(() => saveRule(tx, next, own ? own.stored : next.what.kind === 'service' ? undefined : null, actor.personId, new Date(env.now())))
  if (to.looks) await fits(tx)
  await record(env, tx, actor, 'message_rule.changed', id, { rule: next.name, ...(next.name !== was.name && { rule_before: was.name }), kind: next.what.kind, then: next.then, on: next.on, set: next.setId, changed })
  return answer(env, tx, id, own?.secret)
}

/** The same whatever the order in which the fields were written. */
const canonical = (what: MessageRuleWhat): string => JSON.stringify(Object.entries(what).sort(([a], [b]) => (a < b ? -1 : 1)))

export async function deleteRule(env: MessageRulesEnv, tx: OrgTx, actor: RuleActor, id: string, expectedVersion: number): Promise<void> {
  const row = await holdRule(tx, id)
  if (!row) throw missing()
  if (row.version !== expectedVersion) throw isOther(row.version)
  await deleteRuleRow(tx, id)
  await record(env, tx, actor, 'message_rule.deleted', id, { rule: row.name })
}

/** A set of rules is deleted (CTL-6), and the rules that hold only with it go too: each is told like one that somebody deletes by itself. */
export async function deleteRulesOfSet(env: Pick<MessageRulesEnv, 'audit'>, tx: OrgTx, actor: RuleActor, setId: string): Promise<void> {
  for (const { id, name } of await deleteRuleRowsOfSet(tx, setId)) await record(env, tx, actor, 'message_rule.deleted', id, { rule: name })
}

/** The one of before signs too for a day, so that the service has time to take the new one. */
export async function newSecret(env: MessageRulesEnv, tx: OrgTx, actor: RuleActor, id: string, expectedVersion: number): Promise<MessageRuleMade> {
  const rule = await held(tx, id, expectedVersion)
  if (rule.what.kind !== 'service') throw new ApiError('conflict', 'Only a rule with a service of your own has a secret.', { details: { reason: 'no_service' } })
  const [row] = await tx.named('message_rules.secret')<{ secret: Uint8Array }>`select secret_encrypted as secret from org_message_rules where org_id = ${tx.orgId} and id = ${id}`
  const old = new TextDecoder().decode(await env.decryptForOrg(tx, { label: SECRET_LABEL, id }, unpackEncrypted(row!.secret)))
  const own = await sealed(env, tx, id)
  const at = env.now()
  await renewSecret(tx, id, own.stored, packEncrypted(await env.encryptForOrg(tx, { label: OLD_SECRET_LABEL, id }, old)), new Date(at + OLD_SECRET_MS), actor.personId, new Date(at))
  await record(env, tx, actor, 'message_rule.secret_renewed', id, { rule: rule.name })
  return answer(env, tx, id, own.secret)
}

export async function setForAll(env: MessageRulesEnv, tx: OrgTx, actor: RuleActor, to: { expectedVersion: number; contact: string; exceptions: string[]; excerpts: boolean }): Promise<MessageRulesForAll> {
  const was = await readForAll(tx, true)
  if (was.version !== to.expectedVersion) throw isOther(was.version)
  const next: MessageRulesForAll = { contact: to.contact, exceptions: to.exceptions, excerpts: to.excerpts, version: was.version }
  const changed = (['contact', 'exceptions', 'excerpts'] as const).filter((key) => JSON.stringify(was[key]) !== JSON.stringify(next[key]))
  if (changed.length === 0) return was
  // nobody had set anything, and somebody else was first
  if (!(await saveForAll(tx, next, actor.personId, new Date(env.now())))) throw isOther((await readForAll(tx)).version)
  await record(env, tx, actor, 'message_rules.changed_for_all', tx.orgId, { changed, exceptions: next.exceptions.length, excerpts: next.excerpts })
  return readForAll(tx)
}


