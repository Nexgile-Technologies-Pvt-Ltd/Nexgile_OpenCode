/**
 * SOU-5: the `specs.ruleReasons.*` routes (`packages/platform-client/src/schemas/specs-rule-reasons.ts`). Everyone who reads the project's
 * documents reads the reasons, as far as they may open the files and repositories that these are from; who edits the documents has them
 * compared and says which is the reason. All of them are behind the kill switch `specs.full_depth` (the route gates of the registry).
 *
 * The Git host may be asked what the person can open: the decision has its own transaction, and the rows their own.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_RULE_REASONS_ROUTES } from '@nexgile/platform-client'
import { RULE_REASONS_REPORT_TYPE } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { translator } from '../doc-files/words.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import { ruleReasonsEnv } from './env.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { reasonsOfRules, ruleReasonRows, wishesWithoutRule, type Viewer } from './read.ts'
import { reportOf } from './report.ts'
import { compare, decideReasons, readReasons, stop, type Who } from './service.ts'

type R = typeof SPECS_RULE_REASONS_ROUTES
/** Each writes a file of the whole project. */
const REPORTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

export function ruleReasonsHandlers(deps: AppDeps): Handlers<R> {
  const on = { orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } as const
  const read = { authz: { action: 'specs.document.read', ...on }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', ...on }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const whoOf = (ctx: RequestContext, params: { orgId: string; projectId: string }): Who => ({ principal: ctx.principal, actor: actorOf(ctx), orgId: params.orgId, projectId: params.projectId })

  async function viewerOf({ orgId, projectId, actor: { userId } }: Who): Promise<Viewer> {
    const scope = await ruleReasonsEnv(deps).personScope({ orgId, projectId, userId })
    const allowed = await deps.db.withOrg(
      orgId,
      async (tx) => {
        const project = await findLiveProject(tx, projectId)
        if (!project) throw new ApiError('not_found')
        return (await allowedSpecsActions(tx, { userId }, project)).allowed
      },
      { userId, name: 'specs.rule_reasons.viewer' },
    )
    return { userId, enabled: deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId, userId }), mayEdit: allowed.includes('document.edit'), readable: scope?.readable ?? null }
  }
  const within = async <T>(ctx: RequestContext, params: { orgId: string; projectId: string }, name: string, fn: (tx: OrgTx, viewer: Viewer, who: Who) => Promise<T>): Promise<T> => {
    const who = whoOf(ctx, params)
    const viewer = await viewerOf(who)
    return deps.db.withOrg(who.orgId, (tx) => fn(tx, viewer, who), { userId: viewer.userId, name: `specs.rule_reasons.${name}` })
  }

  return {
    'specs.ruleReasons.get': { ...read, handle: (ctx, { params }) => within(ctx, params, 'get', (tx, viewer) => readReasons(tx, ruleReasonsEnv(deps), params.projectId, viewer)) },
    'specs.ruleReasons.rules': { ...read, handle: (ctx, { params, query }) => within(ctx, params, 'list', (tx, viewer) => ruleReasonRows(tx, params.projectId, viewer, query)) },
    'specs.ruleReasons.rule': {
      ...read,
      handle: (ctx, { params }) =>
        within(ctx, params, 'rule', async (tx, viewer) => {
          const [rule] = await reasonsOfRules(tx, params.projectId, viewer, [params.ruleId])
          if (!rule) throw new ApiError('not_found')
          return rule
        }),
    },
    'specs.ruleReasons.wishes': { ...read, handle: (ctx, { params, query }) => within(ctx, params, 'wishes', (tx, viewer) => wishesWithoutRule(tx, params.projectId, viewer, query)) },
    'specs.ruleReasons.report': {
      ...read,
      rateLimit: REPORTS,
      async handle(ctx, { params }) {
        const { file, name } = await within(ctx, params, 'report', (tx, viewer) => reportOf(tx, params.projectId, viewer, new Date(deps.now()), translator()))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: file, contentType: RULE_REASONS_REPORT_TYPE, fileName: name }
      },
    },
    'specs.ruleReasons.compare': {
      ...edit,
      handle: (ctx, { params, body }) =>
        within(ctx, params, 'compare', async (tx, viewer, who) => {
          await compare(tx, ruleReasonsEnv(deps), who, body)
          return readReasons(tx, ruleReasonsEnv(deps), params.projectId, viewer)
        }),
    },
    'specs.ruleReasons.stop': {
      ...edit,
      handle: (ctx, { params }) =>
        within(ctx, params, 'stop', async (tx, viewer, who) => {
          await stop(tx, ruleReasonsEnv(deps), who)
          return readReasons(tx, ruleReasonsEnv(deps), params.projectId, viewer)
        }),
    },
    'specs.ruleReasons.decide': {
      ...edit,
      async handle(ctx, { params, body }) {
        const who = whoOf(ctx, params)
        return decideReasons(ruleReasonsEnv(deps), who, await viewerOf(who), body)
      },
    },
  }
}
