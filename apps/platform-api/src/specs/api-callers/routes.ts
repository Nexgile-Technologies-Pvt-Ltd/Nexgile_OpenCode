/**
 * The routes of who calls an API (`SPECS_API_CALLER_ROUTES`, IMP-4). Whoever reads a contract reads who calls its API;
 * those who edit the project's documents have the code looked at, import logs, add callers and write the plan of a change
 * (`requireContractEditor`). Another organisation's contract, or one of a project the caller cannot see, is 404.
 *
 * The kill switch `specs.api_callers` closes them all (403 `feature_disabled` from the binder).
 */
import { createJobQueue } from '@nexgile/db'
import { API_CALLER_LIMITS, type SPECS_API_CALLER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { onDemandFor, startAgent } from '../code-uses/machine.ts'
import { contractsEnv, requireContractEditor } from '../contracts/routes.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { importLog } from './import.ts'
import { API_LOOK_ATTEMPTS, API_LOOK_JOB, LOOK_WAIT_MS, type ApiLookEnv } from './job.ts'
import { ApiLogRefused } from './log-file.ts'
import { contractOf, readCallers, removeHandCaller, removeLog, removePlan, setHandCaller, setPlan, type ApiCallersEnv, type ApiReadEnv } from './service.ts'
import { API_CALLERS_FLAG, holdApi, insertLook, looksOf, setLookStatus } from './store.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: API_CALLER_LIMITS.looksPerMinute, windowSeconds: 60 }
/** Each reads a file of up to 10 MB. */
const FILES: RateLimitRule = { key: 'user', limit: API_CALLER_LIMITS.filesPerMinute, windowSeconds: 60 }
/** A look whose job was lost no longer stands in the way of the next one. */
const LOST_MS = LOOK_WAIT_MS + 5 * 60_000

export const apiLookEnv = (deps: AppDeps): ApiLookEnv => ({
  contracts: contractsEnv(deps),
  db: deps.db,
  runnerCalls: deps.runnerCalls,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  logger: deps.logger,
  now: deps.now,
  enabled: (orgId) => deps.flags.isEnabled(API_CALLERS_FLAG, { orgId }),
  onDemand: (orgId) => onDemandFor(deps, orgId),
})

export const apiReadEnv = (deps: AppDeps): ApiReadEnv => ({ contracts: contractsEnv(deps), access: deps })
export const apiCallersEnv = (deps: AppDeps, ctx: RequestContext): ApiCallersEnv => ({ ...apiReadEnv(deps), events: specsContext(deps, ctx), now: deps.now })

export function apiCallerHandlers(deps: AppDeps): Handlers<typeof SPECS_API_CALLER_ROUTES> {
  const queue = createJobQueue(deps.db)
  /** 404 and 403 as for the contract itself, before anything is read outside a transaction. Answers the project's id. */
  const edits = (ctx: RequestContext, orgId: string, documentId: string): Promise<string> => {
    const { userId } = actorOf(ctx)
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        await requireContractEditor(tx, userId, documentId)
        const { projectId } = await contractOf(tx, documentId)
        traceProject(ctx, projectId)
        return projectId
      },
      { userId, name: 'specs.api_callers.rights' },
    )
  }
  return {
    'specs.apiCallers.get': {
      // for the person's own access to the code GitHub may be asked: the decision has its own transaction
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, documentId } = params
        const { userId } = actorOf(ctx)
        const mayEdit = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const { projectId } = await contractOf(tx, documentId)
            const project = await findLiveProject(tx, projectId)
            if (!project) throw new ApiError('not_found')
            traceProject(ctx, projectId)
            return (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')
          },
          { userId, name: 'specs.api_callers.get' },
        )
        return readCallers(apiCallersEnv(deps, ctx), orgId, userId, documentId, mayEdit)
      },
    },
    'specs.apiCallers.look': {
      // the machine may be started, which has its own transactions
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, documentId } = params
        const actor = actorOf(ctx)
        const wake = body.wake ?? false
        const projectId = await edits(ctx, orgId, documentId)
        if (wake) await startAgent(deps, { orgId, projectId, userId: actor.userId, name: 'specs.api_callers' })
        await deps.db.withOrg(
          orgId,
          async (tx) => {
            const contract = await contractOf(tx, documentId)
            const at = new Date(deps.now())
            // one after the other for an API: two people who ask at once wait for one look
            const apiId = await holdApi(tx, contract, at)
            const { open } = await looksOf(tx, apiId)
            const isLost = open !== null && at.getTime() - open.askedAt.getTime() > LOST_MS
            if (open && !isLost && (open.wake || !wake)) return
            if (open) await setLookStatus(tx, open.id, 'failed', at)
            const id = Bun.randomUUIDv7()
            await insertLook(tx, { id, apiId, askedBy: actor.userId, at, wake })
            await queue.enqueue({ kind: API_LOOK_JOB, orgId, payload: { lookId: id, documentId, askedAt: at.getTime() }, dedupeKey: `specs-api-callers:${id}`, maxAttempts: API_LOOK_ATTEMPTS }, tx)
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId,
              specId: contract.specId,
              verb: 'specs.api_callers.asked',
              objectType: 'spec_document',
              objectId: documentId,
              documentId,
              ...eventActor(actor),
              data: { project_id: projectId, spec_id: contract.specId, wake },
              meta: actor.meta,
            })
          },
          { userId: actor.userId, name: 'specs.api_callers.look' },
        )
        return undefined
      },
    },
    'specs.apiCallers.importLog': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        await edits(ctx, params.orgId, params.documentId)
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        try {
          return (await importLog(apiCallersEnv(deps, ctx), params.orgId, actorOf(ctx), params.documentId, bytes, query)).answer
        } catch (err) {
          if (err instanceof ApiLogRefused) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...err.at } })
          throw err
        }
      },
    },
    'specs.apiCallers.deleteLog': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        await removeLog(tx, apiCallersEnv(deps, ctx), actorOf(ctx), params.documentId, params.logId)
        return undefined
      },
    },
    'specs.apiCallers.add': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await edits(ctx, params.orgId, params.documentId)
        return setHandCaller(apiCallersEnv(deps, ctx), params.orgId, actorOf(ctx), params.documentId, null, body)
      },
    },
    'specs.apiCallers.change': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await edits(ctx, params.orgId, params.documentId)
        return setHandCaller(apiCallersEnv(deps, ctx), params.orgId, actorOf(ctx), params.documentId, params.callerId, body)
      },
    },
    'specs.apiCallers.remove': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        await removeHandCaller(tx, apiCallersEnv(deps, ctx), actorOf(ctx), params.documentId, params.callerId)
        return undefined
      },
    },
    'specs.apiCallers.setPlan': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        return setPlan(tx, apiCallersEnv(deps, ctx), actorOf(ctx), params.documentId, body)
      },
    },
    'specs.apiCallers.deletePlan': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        await removePlan(tx, apiCallersEnv(deps, ctx), actorOf(ctx), params.documentId)
        return undefined
      },
    },
  }
}
