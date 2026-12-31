/** Is a page complete (DPH-5): the routes of packages/platform-client/src/schemas/specs-depth.ts. Switch `specs.full_depth`. */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_DEPTH_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cancelJobAndStop } from '../agent-jobs/cancel.ts'
import { documentActions, specsResolver, type SpecsAction } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject } from '../http.ts'
import { readerOf } from '../requirement-sources.ts'
import { depthCheckEnv } from './check-env.ts'
import { checkDetail, documentCheck } from './check-read.ts'
import { beginCheck, startForDocument } from './check-start.ts'
import { changeCheck, checkJson, isOver, readCheck, type DepthCheckRow } from './check-store.ts'

/** Each begins an agent job. */
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
const STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

/** The `spec_depth_check` resolver: a check's project. Idempotent. */
export function registerDepthCheckResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_depth_check')) return
  registry.register(
    specsResolver('spec_depth_check', async (tx, id) => {
      const [row] = await tx.named('specs.authz.depth_check')<{ projectId: string }>`select project_id as "projectId" from depth_checks where id = ${id} and org_id = ${tx.orgId}`
      return row ? { projectId: row.projectId } : null
    }),
  )
}

const checkResource = (i: { params: { orgId: string; checkId: string } }): ResourceRef => ({ type: 'spec_depth_check', id: i.params.checkId, orgId: i.params.orgId })

/** A check that this person may do this with: that of an answer is of whoever owns the chat. 404 for everybody else. */
async function ownCheck(tx: OrgTx, checkId: string, userId: string, action: SpecsAction): Promise<DepthCheckRow> {
  const check = await readCheck(tx, { id: checkId })
  if (!check) throw new ApiError('not_found')
  if (check.messageId !== null) {
    const mine = await tx.named('specs.depth_check.mine')`
      select 1 from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id where m.org_id = ${tx.orgId} and m.id = ${check.messageId} and c.user_id = ${userId} and c.deleted_at is null`
    if (mine.length === 0) throw new ApiError('not_found')
    return check
  }
  const allowed = await documentActions(tx, { userId }, check.documentId!)
  if (!allowed.includes('document.read')) throw new ApiError('not_found')
  if (!allowed.includes(action)) throw new ApiError('forbidden')
  return check
}

export function depthCheckHandlers(deps: AppDeps): Handlers<typeof SPECS_DEPTH_ROUTES> {
  let own: ReturnType<typeof depthCheckEnv> | null = null
  const envOf = () => (own ??= depthCheckEnv(deps))
  const isOn = (ctx: RequestContext, orgId: string) => envOf().isOn({ orgId, userId: readerOf(ctx.principal).userId })
  const requireOn = (ctx: RequestContext, orgId: string) => {
    if (!isOn(ctx, orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: FULL_DEPTH_FLAG } })
  }
  const ofCheck = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: checkResource, transaction: 'authz-only' }, audit: { none: OWN_AUDIT } } as const
  const inOrg = <T>(orgId: string, userId: string, fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, fn, { userId, name: 'specs.depth_check.route' })
  return {
    'specs.depthCheck.ofDocument': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => {
        requireOn(ctx, params.orgId)
        return documentCheck(orgScope(ctx).tx, params.documentId, { userId: readerOf(ctx.principal).userId, isOn: true })
      },
    },

    // the document is read live, and the job begins in a transaction of its own
    'specs.depthCheck.start': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: STARTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        requireOn(ctx, params.orgId)
        const check = await startForDocument(envOf(), params.orgId, { documentId: params.documentId, userId: readerOf(ctx.principal).userId, began: 'person' })
        if (!check) throw new ApiError('invalid_target', 'This page has no requirement to look at.', { details: { reason: 'no_requirements' } })
        traceProject(ctx, check.projectId)
        return checkJson(check)
      },
    },

    'specs.depthCheck.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: checkResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        requireOn(ctx, params.orgId)
        const { tx } = orgScope(ctx)
        const check = await ownCheck(tx, params.checkId, readerOf(ctx.principal).userId, 'document.read')
        traceProject(ctx, check.projectId)
        return checkDetail(tx, check)
      },
    },

    // also while the switch is off: what works still is stopped
    'specs.depthCheck.stop': {
      ...ofCheck,
      rateLimit: STOPS,
      async handle(ctx, { params: { orgId, checkId } }) {
        const actor = actorOf(ctx)
        const check = await inOrg(orgId, actor.userId, (tx) => ownCheck(tx, checkId, actor.userId, 'document.read'))
        traceProject(ctx, check.projectId)
        if (isOver(check.state) || check.agentJobId === null) return checkJson(check)
        const job = await cancelJobAndStop(envOf().jobs(), orgId, check.agentJobId, { userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })
        return inOrg(orgId, actor.userId, async (tx) => {
          const now = (await readCheck(tx, { id: checkId }, { lock: true }))!
          // what the stopped question cost is known only now
          return checkJson(job.costUsd !== null && job.costUsd !== now.costUsd && isOver(now.state) ? await changeCheck(tx, now, { costUsd: job.costUsd }) : now)
        })
      },
    },

    'specs.depthCheck.again': {
      ...ofCheck,
      rateLimit: STARTS,
      async handle(ctx, { params: { orgId, checkId } }) {
        requireOn(ctx, orgId)
        const { userId } = actorOf(ctx)
        const { check, writingUsd } = await inOrg(orgId, userId, async (tx) => {
          const row = await ownCheck(tx, checkId, userId, 'document.suggest')
          const [answer] = row.messageId === null ? [] : await tx.named('specs.depth_check.answer_cost')<{ costUsd: number | null }>`select cost_usd::float8 as "costUsd" from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${row.messageId}`
          return { check: row, writingUsd: answer?.costUsd ?? null }
        })
        traceProject(ctx, check.projectId)
        const { projectId, messageId, documentId, pages, counts } = check
        return checkJson(await beginCheck(envOf(), orgId, { projectId, messageId, documentId, began: 'person', userId, runId: null, pages, requirements: Math.max(1, counts.requirements), writingUsd }, true))
      },
    },
  }
}
