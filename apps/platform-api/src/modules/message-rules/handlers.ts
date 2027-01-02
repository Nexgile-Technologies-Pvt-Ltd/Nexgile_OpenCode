/**
 * The routes of the rules for messages (CTL-13; schemas and their list: `@nexgile/platform-client` schemas/message-rules.ts; rules: service.ts), behind
 * `cloud.message_rules`.
 */
import { MESSAGE_RULE_LIMITS as L, type MESSAGE_RULE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { unpackEncrypted } from '../../notifications/email-data.ts'
import { ruleActorOf } from '../rule-sets/handlers.ts'
import { ruleSetsOn } from '../rule-sets/switch.ts'
import { EXCERPT_LABEL } from './hits.ts'
import { MessageChecks, type MessageServiceCall } from './check.ts'
import { createRule, deleteRule, type MessageRulesEnv, newSecret, setForAll, updateRule } from './service.ts'
import { listHits, listRules, notHeld, readForAll, ruleIsThere, setIsThere, setsByName } from './store.ts'
import { rulesOfSet } from './there.ts'
import { tryMessage } from './try.ts'

type Routes = typeof MESSAGE_RULE_ROUTES

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A text costs a model where a rule is about a subject, and a file has to be read first. */
const TRIES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const MANAGE = { action: 'rules.manage', orgFrom: 'params.orgId' } as const
const OWN_AUDIT = { none: 'the handler writes message_rule.* or message_rules.changed_for_all in the transaction of the change (none when nothing changed)' }

const DAY = 86_400_000

export function messageRuleHandlers(deps: AppDeps, call: MessageServiceCall = {}): { [K in keyof Routes]: HandlerDef<Routes[K]> } {
  const env: MessageRulesEnv = {
    env: deps.config.env, audit: deps.auditSink, now: deps.now,
    encryptForOrg: (tx, of, value) => deps.keys.encryptForOrg(tx, of, value), decryptForOrg: (tx, of, value) => deps.keys.decryptForOrg(tx, of, value),
  }
  const checks = new MessageChecks(deps, call)
  let own: KnowledgeExtractor | null = null
  const extractor = () => (own ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  const noStore = (ctx: { responseHeaders: Headers }) => ctx.responseHeaders.set('Cache-Control', 'no-store')

  return {
    'messageRules.get': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        return { items: await listRules(tx, new Date(deps.now())), forAll: await readForAll(tx), sets: ruleSetsOn(tx.orgId) ? await setsByName(tx) : [], notHeld: await notHeld(tx, new Date(deps.now())), limit: L.rules }
      },
    },
    'messageRules.create': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return createRule(env, orgScope(ctx).tx, ruleActorOf(ctx), body)
      },
    },
    'messageRules.update': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updateRule(env, orgScope(ctx).tx, ruleActorOf(ctx), params.ruleId, body)
      },
    },
    'messageRules.delete': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await deleteRule(env, orgScope(ctx).tx, ruleActorOf(ctx), params.ruleId, query.expectedVersion)
        return undefined
      },
    },
    'messageRules.newSecret': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return newSecret(env, orgScope(ctx).tx, ruleActorOf(ctx), params.ruleId, body.expectedVersion)
      },
    },
    'messageRules.forAll': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return setForAll(env, orgScope(ctx).tx, ruleActorOf(ctx), body)
      },
    },
    'messageRules.try': {
      // a file, a model and a service take their time, so no transaction stays open meanwhile
      authz: { ...MANAGE, transaction: 'authz-only' },
      rateLimit: TRIES,
      audit: { none: 'only looks at the text: nothing is kept' },
      async handle(ctx, { params: { orgId }, body }) {
        noStore(ctx)
        const { userId } = ruleActorOf(ctx)
        const { rules, email } = await deps.db.withOrg(orgId, async (tx) => {
          if (body.setId !== null && !(await setIsThere(tx, body.setId))) throw new ApiError('not_found', 'There is no such set of rules.', { details: { reason: 'set_not_found' } })
          const [who] = await tx.named('message_rules.who')<{ email: string }>`select primary_email::text as email from users where id = ${userId}`
          return { rules: await rulesOfSet(tx, body.setId), email: who?.email ?? '' }
        }, { userId, name: 'message_rules.try' })
        return tryMessage(checks, rules, extractor, body, { orgId, person: { id: userId, email }, signal: ctx.signal })
      },
    },
    'messageRules.hits': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query: { days, ...query } }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        if (query.ruleId && !(await ruleIsThere(tx, query.ruleId))) throw new ApiError('not_found', 'There is no such rule.')
        const found = await listHits(tx, { ...query, since: new Date(deps.now() - days * DAY) }, async (sealed, id) => new TextDecoder().decode(await env.decryptForOrg(tx, { label: EXCERPT_LABEL, id }, unpackEncrypted(sealed))))
        if (!found) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is no place in this list' }] })
        return found
      },
    },
  }
}
