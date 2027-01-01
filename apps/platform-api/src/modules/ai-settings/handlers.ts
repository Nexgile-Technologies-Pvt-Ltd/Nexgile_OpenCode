/**
 * WEB-17's routes (schemas: `@nexgile/platform-client` schemas/ai-settings.ts, schemas/model-words.ts and internal/ai-settings.ts; the work:
 * service.ts).
 *
 * GET    /api/v1/orgs/:orgId/ai-connections                    ai.connections.list       org.read           120 a minute per person
 * POST   /api/v1/orgs/:orgId/ai-connections                    ai.connections.create     secret.org.manage   30 a minute per person
 * PATCH  /api/v1/orgs/:orgId/ai-connections/:connectionId      ai.connections.update     secret.org.manage   30 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-connections/:connectionId/key  ai.connections.rotateKey  secret.org.manage   30 a minute per person
 * DELETE /api/v1/orgs/:orgId/ai-connections/:connectionId      ai.connections.delete     secret.org.manage   30 a minute per person
 * POST   /api/v1/orgs/:orgId/ai-connections/:connectionId/check  ai.connections.check    secret.org.manage   10 a minute per person
 * GET    /api/v1/orgs/:orgId/ai-policy                         ai.policy.get             org.read           120 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-policy                         ai.policy.put             org.update          30 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-use                            ai.use.put                org.update          30 a minute per person
 * GET    /api/v1/orgs/:orgId/ai-hosted-model                   ai.hostedModel.get        org.read           120 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-hosted-model                   ai.hostedModel.put        billing.manage      30 a minute per person
 * GET    /api/v1/orgs/:orgId/ai-model-words                    ai.modelWords.get         org.read           120 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-model-words                    ai.modelWords.put         org.update          30 a minute per person
 * GET    /api/v1/orgs/:orgId/ai-dictation                      ai.dictation.get          org.read           120 a minute per person
 * PUT    /api/v1/orgs/:orgId/ai-dictation                      ai.dictation.put          org.update          30 a minute per person
 * GET    /internal/v1/runner/ai-settings                       runner.aiSettings         runner session     120 an hour per runner instance
 *
 * Members see every connection without key data (`keyLast4: null`); owners and admins (`secret.org.manage`) see the
 * last four characters. Every answer is `no-store`. The service writes its own audit rows in the request's transaction.
 *
 * The runner route: the workspace comes from the credential; the answer is never cached and never logged (the log
 * line has counts and the version). `ai_connection.delivered` is written once per runner instance and version
 * (`runner_deliveries`, kind `ai_settings`) when the answer hands out at least one key, and every answer counts
 * `org_ai_settings_deliveries_total{result}`.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { actingPerson } from '../../http/acting.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { mayGoOn } from '../../cowork/code-questions/may-go-on.ts'
import { mayAskMap } from '../../company-map/ask/offered.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { runnerMeta, runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { hostedModelGate } from './hosted-model.ts'
import { createAiSettingsMetrics } from './metrics.ts'
import { coworkModels, coworkResponse } from './cowork.ts'
import { checkKey } from './key-check.ts'
import { getDictation } from '../dictation/place.ts'
import { AiSettingsService, type AiSettingsActor, type OrgAiPolicy } from './service.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each one asks a provider, which costs the organisation a little. */
const CHECKS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const RUNNER_FETCHES: RateLimitRule = { key: 'runner', limit: 120, windowSeconds: 3600 }
const OWN_AUDIT = 'the AI settings service writes its own audit rows (ai_connection.*, ai_policy.updated, ai_use.updated, ai_hosted_model.updated, ai_model_words.updated, ai_dictation.updated) in the transaction of the change'

function actorOf(ctx: RequestContext): AiSettingsActor {
  return { userId: actingPerson(ctx), requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

const policyAnswer = ({ usesAi, ...policy }: OrgAiPolicy) => ({ policy, usesAi })

export interface AiSettingsHandlerOptions {
  /** The service (tests pass one with a lower connection limit). */
  service?: AiSettingsService
}

export function aiSettingsHandlers(
  deps: AppDeps,
  options: AiSettingsHandlerOptions = {},
): {
  'ai.cowork': HandlerDef<Routes['ai.cowork']>
  'ai.cowork.models': HandlerDef<Routes['ai.cowork.models']>
  'ai.connections.list': HandlerDef<Routes['ai.connections.list']>
  'ai.connections.create': HandlerDef<Routes['ai.connections.create']>
  'ai.connections.update': HandlerDef<Routes['ai.connections.update']>
  'ai.connections.rotateKey': HandlerDef<Routes['ai.connections.rotateKey']>
  'ai.connections.delete': HandlerDef<Routes['ai.connections.delete']>
  'ai.connections.check': HandlerDef<Routes['ai.connections.check']>
  'ai.policy.get': HandlerDef<Routes['ai.policy.get']>
  'ai.policy.put': HandlerDef<Routes['ai.policy.put']>
  'ai.use.put': HandlerDef<Routes['ai.use.put']>
  'ai.hostedModel.get': HandlerDef<Routes['ai.hostedModel.get']>
  'ai.hostedModel.put': HandlerDef<Routes['ai.hostedModel.put']>
  'ai.modelWords.get': HandlerDef<Routes['ai.modelWords.get']>
  'ai.modelWords.put': HandlerDef<Routes['ai.modelWords.put']>
  'ai.dictation.get': HandlerDef<Routes['ai.dictation.get']>
  'ai.dictation.put': HandlerDef<Routes['ai.dictation.put']>
  'runner.aiSettings': HandlerDef<Routes['runner.aiSettings']>
} {
  const service = options.service ?? new AiSettingsService({ keys: deps.keys, audit: deps.auditSink, now: deps.now, env: deps.config.env, hostedModel: hostedModelGate(deps), offersMakers: (orgId) => deps.flags.isEnabled('studio.gaps.mdl', { orgId }) })
  const metrics = createAiSettingsMetrics(deps.metrics.registry)

  return {
    'ai.cowork.models': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return coworkModels(orgScope(ctx).tx, actorOf(ctx).userId)
      },
    },
    'ai.cowork': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 20, windowSeconds: 60 },
      audit: { none: 'Private chat content is never audited. Token counts are metered separately.' },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        ctx.responseHeaders.set('X-Accel-Buffering', 'no')
        return coworkResponse(deps, params.orgId, actorOf(ctx).userId, body, ctx.signal, () => mayGoOn(deps, ctx.principal, params.orgId, 'workspace.create'),
          () => mayAskMap(deps, params.orgId, { userId: actorOf(ctx).userId, standing: ctx.org!.standing }))
      },
    },
    'ai.connections.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const scope = orgScope(ctx)
        const items = await service.list(scope.tx, memberAllows(scope.standing, 'secret.org.manage'))
        return { items, limit: service.connectionsPerOrg }
      },
    },
    'ai.connections.create': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return new WithStatus(201, { connection: await service.create(orgScope(ctx).tx, actorOf(ctx), body) })
      },
    },
    'ai.connections.update': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        return { connection: await service.update(orgScope(ctx).tx, actorOf(ctx), params.connectionId, body) }
      },
    },
    'ai.connections.rotateKey': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        return { connection: await service.rotateKey(orgScope(ctx).tx, actorOf(ctx), params.connectionId, body.apiKey) }
      },
    },
    'ai.connections.delete': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await service.remove(orgScope(ctx).tx, actorOf(ctx), params.connectionId)
        return undefined
      },
    },
    // The question waits for the provider, so no transaction stays open for it
    'ai.connections.check': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CHECKS,
      audit: { none: 'a check changes nothing; what the question cost is metered' },
      async handle(ctx, { params }) {
        noStore(ctx)
        return checkKey(deps, { orgId: params.orgId, connectionId: params.connectionId, userId: actorOf(ctx).userId }, ctx.signal)
      },
    },
    'ai.policy.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return policyAnswer(await service.getPolicy(orgScope(ctx).tx))
      },
    },
    'ai.policy.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return policyAnswer(await service.putPolicy(orgScope(ctx).tx, actorOf(ctx), body))
      },
    },
    // Every member reads it with the policy
    'ai.use.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return policyAnswer(await service.putUse(orgScope(ctx).tx, actorOf(ctx), body.usesAi))
      },
    },
    // ACC-5: Nexgile's own model (hosted-model.ts). Every member reads it; owners (billing.manage) turn it on or off.
    'ai.hostedModel.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const scope = orgScope(ctx)
        return { hostedModel: await service.getHostedModel(scope.tx, memberAllows(scope.standing, 'billing.manage')) }
      },
    },
    'ai.hostedModel.put': {
      authz: { action: 'billing.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return { hostedModel: await service.putHostedModel(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },
    // CWK-7: which model stands behind Recommended, Strong and Quick (model-words.ts). Every member reads it, admins choose
    'ai.modelWords.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const scope = orgScope(ctx)
        return service.getModelWords(scope.tx, memberAllows(scope.standing, 'org.update'))
      },
    },
    'ai.modelWords.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return service.putModelWords(orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    // EVR-3: where speech is turned into text (../dictation). Every member reads it, for the microphone says it; admins choose
    'ai.dictation.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const scope = orgScope(ctx)
        return getDictation(scope.tx, { send: memberAllows(scope.standing, 'workspace.create'), change: memberAllows(scope.standing, 'org.update') })
      },
    },
    'ai.dictation.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        noStore(ctx)
        return service.putDictation(orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'runner.aiSettings': {
      authz: runnerRoute,
      rateLimit: RUNNER_FETCHES,
      audit: { none: 'the handler writes ai_connection.delivered once per runner instance and version that hands out a key' },
      async handle(ctx) {
        noStore(ctx)
        const p = runnerPrincipal(ctx)
        const meta = runnerMeta(ctx)
        const at = new Date(deps.now())
        try {
          const answer = await deps.db.withOrg(
            p.orgId,
            async (tx) => {
              const ws = await tx.named('ai_settings.runner_workspace')<{ id: string }>`
                select id from workspaces where org_id = ${tx.orgId} and id = ${p.homeWorkspaceId} and state <> 'deleted'`
              if (ws.length === 0) throw new ApiError('not_found')
              const out = await service.forRunner(tx, p.homeWorkspaceId)
              // An answer without a connection hands out no key: nothing to record.
              if (out.connectionIds.length === 0 && !out.hostedModel) return out.answer
              const first = await tx.named('ai_settings.runner_delivery')<{ version: string }>`
                insert into runner_deliveries (org_id, runner_instance_id, kind, version, delivered_at)
                values (${tx.orgId}, ${p.runnerInstanceId}, 'ai_settings', ${String(out.answer.version)}, ${at})
                on conflict (runner_instance_id, kind, version) do nothing
                returning version`
              if (first.length > 0) {
                await deps.auditSink.record(
                  {
                    action: 'ai_connection.delivered',
                    orgId: p.orgId,
                    actor: { type: 'runner', id: p.runnerInstanceId },
                    target: { type: 'workspace', id: p.workspaceId },
                    outcome: 'success',
                    details: {
                      runner_instance_id: p.runnerInstanceId,
                      version: out.answer.version,
                      connection_ids: out.connectionIds.slice(0, 50),
                      count: out.connectionIds.length,
                      ...(out.hostedModel ? { hosted_model: true } : {}),
                    },
                    ip: meta.clientIp,
                    userAgent: meta.userAgent,
                    requestId: meta.requestId,
                  },
                  tx,
                )
              }
              return out.answer
            },
            { name: 'ai_settings.runner' },
          )
          metrics.deliveries.inc({ result: 'ok' })
          meta.log.info('Organisation AI settings delivered', {
            event: 'org_ai_settings_delivered',
            org_id: p.orgId,
            workspace_id: p.workspaceId,
            runner_instance_id: p.runnerInstanceId,
            // `version` is the logger's own field (the service's version).
            settings_version: answer.version,
            connections: answer.connections.length,
          })
          return answer
        } catch (err) {
          metrics.deliveries.inc({ result: 'error' })
          throw err
        }
      },
    },
  }
}
