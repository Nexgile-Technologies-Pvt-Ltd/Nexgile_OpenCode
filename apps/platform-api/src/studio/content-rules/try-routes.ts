/**
 * The routes to try the content rules on a text, to measure those in words (GRD-4, `STUDIO_RULE_MEASURE_ROUTES`), and of the examples that must stay right (SAF-2, `STUDIO_RULE_TRY_ROUTES`; docs/agents/content-rules.md),
 * behind the switch `studio.gaps.saf`. Whoever reads the rules may try a text. Whoever writes the rules writes the examples. A Runtime is asked by whoever
 * may change the project whose rules count.
 *
 * A text takes the small models up to some seconds, so none of these routes holds a connection to the database meanwhile. **No text that somebody
 * tries goes into a table, a log or an error.**
 */
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import type { Db, OrgTx } from '@nexgile/db'
import { type STUDIO_RULE_MEASURE_ROUTES, STUDIO_RULE_TRY_LIMITS as L, type STUDIO_RULE_TRY_ROUTES, type StudioContentRulesPage, type StudioRuleExampleRuns } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { nameOfFile, readFileText } from '../documents/given-file.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { refuseStep, type RulesActor, rulesActor } from './env.ts'
import { countExamples, listExamples } from './examples-store.ts'
import { addExample, beginWith, changeExample, deleteExample, examplesOf, lookedAt, openExamples, runsFor } from './examples.ts'
import { compareInRuntime, type RuntimeTryEnv, tryInRuntime } from './in-a-runtime.ts'
import { measureRule, measuresOf } from './measures.ts'
import { approve, rulesToApprove } from './service.ts'
import { mayApprove } from './store.ts'
import type { TextChecks } from './text-checks.ts'
import { headOfProject, organizationRules, rulesOfHead } from './which-rules.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const TRIES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
/** 1,000 examples come in about ten answers, and they run after each change of the rules. */
const RUNS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
/** One rule takes some answers of a few seconds each, one after the other. */
const MEASURES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one asks the services of the clouds, and they cost money. */
const COMPARES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
/** So long one answer runs examples. The page asks for the next ones, and shows how far it is. */
const RUN_MS = 1_500

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
/** Its transaction is over before a text is looked at. */
const VIEW_ALONE = { ...VIEW, transaction: 'authz-only' } as const
const EDIT_ALONE = { action: 'studio.package.edit', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const NOTHING_KEPT = { none: 'only looks at the text: nothing is kept' } as const
const OWN_ROWS = { none: 'writes its own studio.rules.* audit rows in the transaction of the change (none when nothing changed)' } as const

export function studioRuleTryHandlers(deps: AppDeps, env: ReleaseEnv, checks: TextChecks): Handlers<typeof STUDIO_RULE_TRY_ROUTES & typeof STUDIO_RULE_MEASURE_ROUTES> {
  let own: KnowledgeExtractor | null = null
  const extractor = () => (own ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  const inRuntime: RuntimeTryEnv = { ...env, db: deps.db, places: deps.packagePlaces }
  const inOrg = <T>(orgId: string, { userId }: RulesActor, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => deps.db.withOrg(orgId, work, { userId, name })

  return {
    'studio.contentRules.try': {
      authz: VIEW_ALONE, rateLimit: TRIES, audit: NOTHING_KEPT,
      async handle(ctx, { params: { orgId }, body: { rules, projectId, place, text, read, before, unsaved } }) {
        const who = rulesActor(ctx)
        const { of, head } = await inOrg(orgId, who, 'studio.content_rules.try', async (tx) => ({ of: await organizationRules(env, tx, rules), head: projectId === null ? null : await headOfProject(tx, projectId) }))
        const ofPackage = head && (await deps.packagePlaces.hold({ orgId, userId: who.userId, signal: ctx.signal }, () => rulesOfHead(head, unsaved)))
        return { rules: of.shown, tried: await checks.look(orgId, { text, place }, { organization: of.rules, ofPackage }, { signal: ctx.signal, read, before }) }
      },
    },
    'studio.contentRules.tryFile': {
      authz: VIEW_ALONE, rateLimit: FILES, audit: NOTHING_KEPT,
      async handle(ctx, { query, bodyStream }) {
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        const name = nameOfFile(query.name)
        // with everything in it, also what looks like a password: to see what the rules make of it is why somebody tries it
        const { text, starts } = await readFileText(extractor, { name, contentType: mediaTypeOf(name), bytes }, ctx.signal)
        if (text.length > L.chars) throw new ApiError('limit_reached', `The text of this file is too long: at most ${L.chars} characters can be tried at once.`, { details: { limit: 'studio_rule_try_chars', max: L.chars } })
        return { name, text, ...(query.pages && { starts }) }
      },
    },
    'studio.contentRules.tryInRuntime': {
      authz: EDIT_ALONE, rateLimit: TRIES, audit: { none: 'writes studio.runtime.ordered in the transaction of the order, and studio.runtime.order_stopped when nobody waits any more' },
      handle: (ctx, { params, body }) => tryInRuntime(inRuntime, params.orgId, { ...ctx.org!.standing, ...rulesActor(ctx) }, body, ctx.signal),
    },
    'studio.contentRules.compare': {
      authz: EDIT_ALONE, rateLimit: COMPARES, audit: { none: 'writes studio.runtime.ordered in the transaction of the order, and studio.runtime.order_stopped when nobody waits any more' },
      handle: (ctx, { params, body }) => compareInRuntime(inRuntime, params.orgId, { ...ctx.org!.standing, ...rulesActor(ctx) }, body, ctx.signal),
    },

    'studio.contentRules.measures': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => measuresOf(env, orgScope(ctx).tx, query.rules) },
    'studio.contentRules.measure': {
      authz: EDIT_ALONE, rateLimit: MEASURES, audit: { none: 'writes studio.runtime.ordered in the transaction of the order, and studio.runtime.order_stopped when nobody waits any more' },
      handle: (ctx, { params, body }) => measureRule(inRuntime, params.orgId, { ...ctx.org!.standing, ...rulesActor(ctx) }, body, ctx.signal),
    },

    'studio.contentRules.examples': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => examplesOf(env, orgScope(ctx).tx, rulesActor(ctx)) },
    'studio.contentRules.addExample': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => addExample(env, orgScope(ctx).tx, rulesActor(ctx), body) },
    'studio.contentRules.changeExample': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeExample(env, orgScope(ctx).tx, rulesActor(ctx), params.exampleId, body) },
    'studio.contentRules.deleteExample': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteExample(env, orgScope(ctx).tx, rulesActor(ctx), params.exampleId)
        return {}
      },
    },
    'studio.contentRules.runExamples': {
      authz: VIEW_ALONE, rateLimit: RUNS, audit: NOTHING_KEPT,
      async handle(ctx, { params: { orgId }, body: { rules, after } }): Promise<StudioRuleExampleRuns> {
        const who = rulesActor(ctx)
        const { of, kept, count } = await inOrg(orgId, who, 'studio.rule_examples.run', async (tx) => ({
          of: await organizationRules(env, tx, rules), kept: await openExamples(env, tx, await listExamples(tx, after, L.run + 1)), count: await countExamples(tx),
        }))
        const results = await checks.judge(orgId, kept.slice(0, L.run), of.rules, { forMs: RUN_MS, signal: ctx.signal })
        return { rules: of.shown, results: runsFor(who, kept, results), of: count, next: results.length < kept.length ? kept[results.length - 1]!.id : null }
      },
    },
    'studio.contentRules.begin': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => beginWith(env, orgScope(ctx).tx, rulesActor(ctx), params.beginning, body) },
  }
}

/** So often the examples run again because somebody changed one of them meanwhile. */
const TURNS = 4

/** A second person says yes: all examples run with the version, and then it is approved, if nobody has changed one of them meanwhile. */
export async function approveWithExamples(env: ReleaseEnv & { db: Db; checks: TextChecks }, orgId: string, actor: RulesActor, body: { id: string; revision: number; words: string; despite?: string | undefined }, signal: AbortSignal): Promise<StudioContentRulesPage> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: actor.userId, name })
  for (let turn = 0; turn < TURNS; turn++) {
    const before = await inOrg('studio.content_rules.before_approval', async (tx) => {
      const version = await rulesToApprove(env, tx, actor, body)
      return version && { ...version, examples: await openExamples(env, tx, await listExamples(tx)) }
    })
    const looked = before && lookedAt(before.examples, await env.checks.judge(orgId, before.examples, before.rules, { signal }))
    const page = await inOrg('studio.content_rules.approve', async (tx) => {
      if (!(await mayApprove(tx, actor.userId))) throw new AuthzRefusal('studio.release.approve', 'role', 'forbidden')
      return approve(env, tx, actor, body, looked)
    })
    if (page) return page
  }
  throw refuseStep('changed', 'Somebody is changing the examples of these rules. Try again when they are ready.')
}
