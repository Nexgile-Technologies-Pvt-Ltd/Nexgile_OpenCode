/**
 * RUL-2: a person says that a rule of a feature document is right (`feature_rules.confirmed_*`, migration 0224).
 *
 * - `confirmRule` (`PUT …/documents/:documentId/rules/:ruleId/confirmation`): who may edit the document, or could were it
 *   not approved, confirms the words they saw. It is kept with who, when and these words. Once the rule has other words,
 *   in anything but spaces and case, it is no longer confirmed and says so (`rule-certainty.ts`); the same words again,
 *   by an undo or a restored version, are confirmed again.
 * - `unconfirmRule` (`DELETE`) takes it back.
 * - **Only a person confirms.** The routes take a browser session: an API token or a coding agent's sign-in gets 401. The
 *   service refuses every actor but a person (403), so no automation or agent job reaches it either, and the agents' tools
 *   refuse the state `confirmed` in what they are given (`NamedRuleState` in the platform client's mcp-tools.ts).
 * - **In a repository**: the features' `sources.json` holds each confirmation with a seal of this installation
 *   (`sealConfirmation`), for anybody who can push could write one. An import takes over only what the seal shows was
 *   confirmed here, in the same organisation, for a feature of the same name and these words, and never one that somebody
 *   took back since.
 *
 * Events: `specs.rule.confirmed`, `specs.rule.unconfirmed`, with ids only. Kill switch `specs.rule_certainty`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { ConfirmedRule, ConfirmRuleBody, SPECS_FEATURE_RULE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { Principal } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { documentActionsOf } from './authz.ts'
import { featureWithRules, type FeatureDocumentRow } from './feature-rules.ts'
import { actorOf, documentResource, OWN_AUDIT, specsContext, traceProject, WRITES } from './http.ts'
import { certaintyOf, countsOf, rulesOfFeature, wordingKey } from './rule-certainty.ts'
import { answerByConfirming } from './rule-checks/store.ts'
import type { SpecsChangeActor } from './store.ts'

/** 403 without the right to say that a rule holds: who edits the document, also while it is approved. */
async function checkRight(tx: OrgTx, principal: Principal, actor: SpecsChangeActor, documentId: string): Promise<void> {
  if (actor.source !== 'person' || !actor.userId) throw new ApiError('forbidden', 'Only a person confirms a rule.')
  const access = await documentActionsOf(tx, principal, documentId)
  if (!access) throw new ApiError('not_found')
  if (!access.actions.has('specs.document.edit') && !(access.locked && access.actions.has('specs.suggestion.decide'))) throw new ApiError('forbidden')
}

interface LockedRule {
  text: string
  textKey: string
  gone: boolean
  confirmedKey: string | null
  /** DPH-1: the title of a requirement whose criteria say what holds. */
  hasCriteria: boolean
}

async function lockRule(tx: OrgTx, documentId: string, ruleId: string): Promise<LockedRule> {
  const [rule] = await tx.named('specs.rule_confirmations.lock')<LockedRule>`
    select text, text_key as "textKey", gone_at is not null as gone, confirmed_key as "confirmedKey", has_criteria as "hasCriteria"
    from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and id = ${ruleId} for no key update`
  if (!rule) throw new ApiError('not_found')
  return rule
}

const event = (doc: Pick<FeatureDocumentRow, 'id' | 'projectId'>, ruleId: string, actor: SpecsChangeActor | null, verb: 'specs.rule.confirmed' | 'specs.rule.unconfirmed', imported = false) => ({
  projectId: doc.projectId,
  verb,
  objectType: 'feature_rule',
  objectId: ruleId,
  documentId: doc.id,
  data: { project_id: doc.projectId, document_id: doc.id, ...(imported ? { imported: true as const } : {}) },
  ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
})

async function answer(tx: OrgTx, documentId: string, ruleId: string): Promise<ConfirmedRule> {
  const rows = await rulesOfFeature(tx, documentId)
  const row = rows.find((r) => r.id === ruleId)
  if (!row) throw new ApiError('conflict', 'This rule is no longer in the text.', { details: { reason: 'not_in_text' } })
  return { ruleId, certainty: certaintyOf(row), counts: countsOf(rows) }
}

/**
 * Confirms the rule in its present words in a person's name. `actor`: who made the change, null for the platform itself (RUL-3: a correction that
 * landed). `expert`: the name of somebody without an account who said so in a table, for whom the person vouches (EAS-6).
 */
export async function writeConfirmation(tx: OrgTx, events: SpecsEventContext, doc: Pick<FeatureDocumentRow, 'id' | 'projectId'>, ruleId: string, personId: string, actor: SpecsChangeActor | null, now: Date, expert?: string): Promise<void> {
  await tx.named('specs.rule_confirmations.confirm')`
    update feature_rules set confirmed_at = ${now}, confirmed_by = ${personId}, confirmed_expert = ${expert ?? null}, confirmed_text = text, confirmed_key = text_key, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${ruleId}`
  await recordSpecsEvent(tx, events, event(doc, ruleId, actor, 'specs.rule.confirmed'))
}

export async function takeConfirmationBack(tx: OrgTx, events: SpecsEventContext, doc: Pick<FeatureDocumentRow, 'id' | 'projectId'>, ruleId: string, actor: SpecsChangeActor | null, now: Date): Promise<void> {
  await tx.named('specs.rule_confirmations.unconfirm')`
    update feature_rules set confirmed_at = null, confirmed_by = null, confirmed_expert = null, confirmed_text = null, confirmed_key = null, unconfirmed_at = ${now}, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${ruleId}`
  await recordSpecsEvent(tx, events, event(doc, ruleId, actor, 'specs.rule.unconfirmed'))
}

/** A person says that the rule is right in the words they saw. The same words again keep who said it first. */
export async function confirmRule(tx: OrgTx, events: SpecsEventContext, principal: Principal, actor: SpecsChangeActor, documentId: string, ruleId: string, body: ConfirmRuleBody, now: Date): Promise<{ projectId: string; confirmed: ConfirmedRule }> {
  await checkRight(tx, principal, actor, documentId)
  const doc = await featureWithRules(tx, documentId, now)
  const rule = await lockRule(tx, doc.id, ruleId)
  if (rule.gone) throw new ApiError('conflict', 'This rule is no longer in the text.', { details: { reason: 'not_in_text' } })
  if (rule.hasCriteria) throw new ApiError('conflict', 'The criteria of this requirement say what holds. Confirm them.', { details: { reason: 'has_criteria' } })
  if (wordingKey(body.text) !== rule.textKey) throw new ApiError('conflict', 'This rule has other words by now. Read them, then confirm it.', { details: { reason: 'reworded' } })
  if (rule.confirmedKey !== rule.textKey) await writeConfirmation(tx, events, doc, ruleId, actor.userId, actor, now)
  // RUL-3: what waited for them about this rule is answered
  await answerByConfirming(tx, ruleId, actor.userId, now)
  return { projectId: doc.projectId, confirmed: await answer(tx, doc.id, ruleId) }
}

/** Takes a confirmation back, also one of an earlier wording. Twice is fine. */
export async function unconfirmRule(tx: OrgTx, events: SpecsEventContext, principal: Principal, actor: SpecsChangeActor, documentId: string, ruleId: string, now: Date): Promise<{ projectId: string; confirmed: ConfirmedRule }> {
  await checkRight(tx, principal, actor, documentId)
  const doc = await featureWithRules(tx, documentId, now)
  const rule = await lockRule(tx, doc.id, ruleId)
  if (rule.confirmedKey !== null) await takeConfirmationBack(tx, events, doc, ruleId, actor, now)
  return { projectId: doc.projectId, confirmed: await answer(tx, doc.id, ruleId) }
}

// ── in a repository ─────────────────────────────────────────────────────────

/** A confirmation as the features' `sources.json` holds it. */
export interface SealedConfirmation {
  /** The rule's id when its line has one; a rule without is found by its words. */
  rule?: string | undefined
  /** The words that were confirmed. */
  text: string
  at: string
  /** The person, by the id of their account: a name is never written. */
  by?: string | undefined
  seal: string
}

const SEAL_PREFIX = 'nexgile rule confirmation\n'
const macOf = (key: Uint8Array, orgId: string, feature: string, c: Omit<SealedConfirmation, 'seal'>): Buffer =>
  createHmac('sha256', key).update(SEAL_PREFIX + JSON.stringify([1, orgId.toLowerCase(), feature, wordingKey(c.text), new Date(c.at).toISOString(), c.by?.toLowerCase() ?? '']), 'utf8').digest()

/** The seal that says this installation holds this confirmation: who, when, which words, of which feature and organisation. */
export const sealConfirmation = (key: Uint8Array, orgId: string, feature: string, c: Omit<SealedConfirmation, 'seal'>): SealedConfirmation => ({ ...c, seal: macOf(key, orgId, feature, c).toString('base64url') })

export function isSealed(keys: readonly Uint8Array[], orgId: string, feature: string, c: SealedConfirmation): boolean {
  if (Number.isNaN(Date.parse(c.at))) return false
  const given = Buffer.from(c.seal, 'base64url')
  return given.length === 32 && keys.some((key) => timingSafeEqual(given, macOf(key, orgId, feature, c)))
}

/** The confirmations of the project's features, by the feature's name; a feature where one was taken back is there with none. */
export async function exportConfirmations(tx: OrgTx, projectId: string, key: Uint8Array): Promise<Map<string, SealedConfirmation[]>> {
  const rows = await tx.named('specs.rule_confirmations.export')<{ feature: string; ref: string | null; text: string | null; at: Date | null; by: string | null }>`
    select d.name as feature, r.ref, r.confirmed_text as text, r.confirmed_at as at, r.confirmed_by as by
    from feature_rules r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null and d.name is not null
      and r.gone_at is null and (r.confirmed_at is not null or r.unconfirmed_at is not null)
    order by d.name, r.position, r.id`
  const out = new Map<string, SealedConfirmation[]>()
  for (const r of rows) {
    const list = out.get(r.feature) ?? []
    if (r.at && r.text !== null) list.push(sealConfirmation(key, tx.orgId, r.feature, { ...(r.ref ? { rule: r.ref } : {}), text: r.text, at: r.at.toISOString(), ...(r.by ? { by: r.by } : {}) }))
    out.set(r.feature, list)
  }
  return out
}

interface RuleHere {
  id: string
  ref: string | null
  textKey: string
  confirmedAt: Date | null
  unconfirmedAt: Date | null
}

/** Which of a file's confirmations a feature takes over, with their rules: sealed here, of a rule in its text, and newer than what is known of it. */
function planConfirmations(rules: readonly RuleHere[], entries: readonly SealedConfirmation[]): Array<{ rule: RuleHere; entry: SealedConfirmation }> {
  const taken = new Set<RuleHere>()
  return entries.flatMap((entry) => {
    const key = wordingKey(entry.text)
    const free = rules.filter((r) => !taken.has(r))
    // by its id, whatever its words are now; else by its words (a rule without an id, or one that got its id since)
    const rule = free.find((r) => entry.rule !== undefined && r.ref === entry.rule.toUpperCase()) ?? free.find((r) => r.textKey === key)
    if (!rule) return []
    taken.add(rule)
    const at = Date.parse(entry.at)
    return (rule.confirmedAt && rule.confirmedAt.getTime() >= at) || (rule.unconfirmedAt && rule.unconfirmedAt.getTime() >= at) ? [] : [{ rule, entry }]
  })
}

const rulesHere = (tx: OrgTx, documentId: string) => tx.named('specs.rule_confirmations.here')<RuleHere & { text: string }>`
  select id, ref, text, coalesce(text_key, '') as "textKey", confirmed_at as "confirmedAt", unconfirmed_at as "unconfirmedAt"
  from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and gone_at is null order by position, id`

/** How many confirmations an import would add to a feature: `rules` as the repository's text has them, matched to what is known here. */
export async function countImportable(tx: OrgTx, keys: readonly Uint8Array[], feature: { id: string | null; name: string }, rules: ReadonlyArray<{ ref: string | null; text: string }>, entries: readonly SealedConfirmation[]): Promise<number> {
  const sealed = entries.filter((e) => isSealed(keys, tx.orgId, feature.name, e))
  if (sealed.length === 0) return 0
  const known = feature.id ? await rulesHere(tx, feature.id) : []
  const planned = rules.map((r, i): RuleHere => {
    const textKey = wordingKey(r.text)
    const same = known.find((k) => r.ref !== null && k.ref === r.ref) ?? known.find((k) => wordingKey(k.text) === textKey)
    return { id: String(i), ref: r.ref, textKey, confirmedAt: same?.confirmedAt ?? null, unconfirmedAt: same?.unconfirmedAt ?? null }
  })
  return planConfirmations(planned, sealed).length
}

/** Takes over the sealed confirmations of a feature that was just imported. Answers how many. */
export async function importConfirmations(tx: OrgTx, events: SpecsEventContext, keys: readonly Uint8Array[], actor: SpecsChangeActor, feature: { id: string; name: string }, entries: readonly SealedConfirmation[], now: Date): Promise<number> {
  const sealed = entries.filter((e) => isSealed(keys, tx.orgId, feature.name, e))
  if (sealed.length === 0) return 0
  const doc = await featureWithRules(tx, feature.id, now)
  const plan = planConfirmations(await rulesHere(tx, doc.id), sealed)
  if (plan.length === 0) return 0
  const people = [...new Set(plan.flatMap(({ entry }) => (entry.by ? [entry.by.toLowerCase()] : [])))]
  const members = new Set(
    (await tx.named('specs.rule_confirmations.people')<{ id: string }>`
      select user_id as id from memberships where org_id = ${tx.orgId} and user_id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: people }}::jsonb) -> 'v')))`).map((m) => m.id),
  )
  for (const { rule, entry } of plan) {
    const by = entry.by && members.has(entry.by.toLowerCase()) ? entry.by.toLowerCase() : null
    await tx.named('specs.rule_confirmations.take_over')`
      update feature_rules set confirmed_at = ${new Date(entry.at)}, confirmed_by = ${by}, confirmed_expert = null, confirmed_text = ${entry.text}, confirmed_key = ${wordingKey(entry.text)}, updated_at = ${now}
      where org_id = ${tx.orgId} and id = ${rule.id}`
    await recordSpecsEvent(tx, events, event(doc, rule.id, actor, 'specs.rule.confirmed', true))
  }
  return plan.length
}

// ── the routes ──────────────────────────────────────────────────────────────

type R = Pick<typeof SPECS_FEATURE_RULE_ROUTES, 'specs.featureRules.confirm' | 'specs.featureRules.unconfirm'>

export function ruleConfirmationHandlers(deps: AppDeps): Handlers<R> {
  const now = () => new Date(deps.now())
  return {
    'specs.featureRules.confirm': {
      // `specs.document.edit`, or on an approved document who could edit it otherwise: `checkRight`
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, confirmed } = await confirmRule(orgScope(ctx).tx, specsContext(deps, ctx), ctx.principal, actorOf(ctx), params.documentId, params.ruleId, body, now())
        traceProject(ctx, projectId)
        return confirmed
      },
    },

    'specs.featureRules.unconfirm': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { projectId, confirmed } = await unconfirmRule(orgScope(ctx).tx, specsContext(deps, ctx), ctx.principal, actorOf(ctx), params.documentId, params.ruleId, now())
        traceProject(ctx, projectId)
        return confirmed
      },
    },
  }
}
