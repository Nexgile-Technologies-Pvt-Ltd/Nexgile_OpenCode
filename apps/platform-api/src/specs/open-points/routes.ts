/**
 * The routes of a project's open points (REG-1, `SPECS_OPEN_POINT_ROUTES`; docs/specs/open-points.md). Everyone who can
 * view the project reads them, `specs.document.comment` lets a person add, comment and link; what needs
 * `specs.document.edit`, or the person's own point, is checked by the service (service.ts) under the point's lock. While
 * `specs.open_points` is off every route answers 403 `feature_disabled`; nothing is deleted.
 */
import type { SPECS_OPEN_POINT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { AGENT_JOB_CREATES } from '../agent-jobs/handlers.ts'
import { ownChat } from '../agent-chat/store.ts'
import { readerOf } from '../requirement-sources.ts'
import { deputiesNow, standsInFor } from '../deputies/store.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { withAlike } from './alike.ts'
import { decidePoints } from './answer-alike.ts'
import { createFollowUp, registerPointChangesKind, restsOnPoint, startChanges } from './changes.ts'
import { keepQuestions } from './questions.ts'
import { RULE_DECISIONS_FLAG } from './behaviour.ts'
import { ODDITIES_FLAG, requireOddities } from './oddities.ts'
import { fileBugOfPoint, holdPoint, suggestWording } from './wording.ts'
import { addPoint, changePoint, commentPoint, linkPoint, logDecision, OPEN_POINTS_FLAG, pointDetail, requireOpenPoints, unlinkPoint, type OpenPointsEnv } from './service.ts'
import { documentsOfRules, listPointRows, pointsFor, readPoint } from './store.ts'

export function openPointsEnv(deps: AppDeps): OpenPointsEnv {
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    flagEnabled: (who) => deps.flags.isEnabled(OPEN_POINTS_FLAG, who),
    deputies: (orgId) => deputiesNow(deps, orgId),
    ruleDecisionsEnabled: (who) => deps.flags.isEnabled(RULE_DECISIONS_FLAG, who),
    odditiesEnabled: (who) => deps.flags.isEnabled(ODDITIES_FLAG, who),
    code: codeCheckEnv(deps),
    bugs: {
      enabled: (who) => deps.flags.isEnabled('specs.tests', who),
      env: () => ({
        audit: deps.auditSink,
        now: deps.now,
        notifier: createSpecsNotifier(deps.notifier),
        rateLimits: deps.rateLimitStore,
        logger: deps.logger,
        onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      }),
    },
  }
}

type R = typeof SPECS_OPEN_POINT_ROUTES

export function openPointHandlers(deps: AppDeps): Handlers<R> {
  registerPointChangesKind()
  const env = () => openPointsEnv(deps)
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const jobsEnv = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  /** Who reads, once the switch is on for them. */
  const readerIn = (ctx: RequestContext, params: { orgId: string; projectId: string }) => {
    const reader = readerOf(ctx.principal)
    requireOpenPoints(env(), params.orgId, reader.userId)
    traceProject(ctx, params.projectId)
    return reader
  }
  const read = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const write = { rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  // finding a place reads the live document first, and the files of an oddity their host, outside the transaction that writes
  const comment = { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: projectResource } as const
  return {
    'specs.openPoints.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const reader = readerIn(ctx, params)
        if (query.view === 'oddities') requireOddities(env(), params.orgId, reader.userId)
        const { tx } = orgScope(ctx)
        if (query.chatId && (await ownChat(tx, query.chatId, reader.userId)).projectId !== params.projectId) throw new ApiError('not_found')
        const away = query.owner === 'me' ? await standsInFor(tx, reader.userId, params.projectId, deputiesNow(deps, params.orgId)) : []
        const page = await listPointRows(tx, params.projectId, query, [reader.userId, ...away.map((p) => p.userId)], new Date(deps.now()))
        return { items: await withAlike(tx, params.projectId, await pointsFor(tx, reader, params.projectId, page.rows)), nextCursor: page.nextCursor, counts: page.counts }
      },
    },

    'specs.openPoints.get': {
      ...read,
      async handle(ctx, { params }) {
        const reader = readerIn(ctx, params)
        const { tx } = orgScope(ctx)
        const row = await readPoint(tx, params.projectId, params.number)
        if (!row) throw new ApiError('not_found')
        // the rule as the document has it now, also seconds after somebody changed it
        for (const documentId of await documentsOfRules(tx, [row])) await syncFeatureRules(tx, documentId, new Date(deps.now()))
        return pointDetail(tx, reader, row)
      },
    },

    'specs.openPoints.create': {
      ...write,
      authz: { ...comment, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        return addPoint(env(), readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, body)
      },
    },

    'specs.openPoints.update': {
      ...write,
      authz: { ...comment, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        return changePoint(env(), readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, params.number, body)
      },
    },

    'specs.openPoints.decide': {
      ...write,
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return decidePoints(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body)
      },
    },

    'specs.openPoints.log': {
      ...write,
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return logDecision(orgScope(ctx).tx, env(), specsContext(deps, ctx), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.updatedAt)
      },
    },

    'specs.openPoints.comment': {
      ...write,
      authz: comment,
      async handle(ctx, { params, body }) {
        return commentPoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.body)
      },
    },

    'specs.openPoints.link': {
      ...write,
      authz: { ...comment, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        return linkPoint(env(), readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, params.number, body)
      },
    },

    'specs.openPoints.unlink': {
      ...write,
      authz: comment,
      async handle(ctx, { params }) {
        return unlinkPoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, params.linkId)
      },
    },

    // REG-4: assumptions
    'specs.openPoints.keepQuestions': {
      ...write,
      authz: comment,
      async handle(ctx, { params, body }) {
        return keepQuestions(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, body.chatId)
      },
    },

    'specs.openPoints.restsOnIt': {
      ...read,
      async handle(ctx, { params }) {
        readerIn(ctx, params)
        const { tx } = orgScope(ctx)
        const row = await readPoint(tx, params.projectId, params.number)
        if (!row) throw new ApiError('not_found')
        return restsOnPoint(tx, row)
      },
    },

    'specs.openPoints.changes': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: AGENT_JOB_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        return startChanges(orgScope(ctx).tx, env(), jobsEnv(), readerIn(ctx, params), params.projectId, params.number)
      },
    },

    'specs.openPoints.followUp': {
      ...write,
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return createFollowUp(orgScope(ctx).tx, env(), workItemsContext(deps, ctx), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.itemId)
      },
    },

    // RUL-4: a rule that is to be fixed
    'specs.openPoints.fileBug': {
      ...write,
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return fileBugOfPoint(orgScope(ctx).tx, env(), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.updatedAt)
      },
    },

    // IMP-7: what is kept on purpose
    'specs.openPoints.holdTest': {
      ...write,
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params, body }) {
        return holdPoint(orgScope(ctx).tx, env(), workItemsContext(deps, ctx), readerIn(ctx, params), actorOf(ctx), params.projectId, params.number, body.updatedAt)
      },
    },

    'specs.openPoints.suggestWording': {
      ...write,
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      async handle(ctx, { params }) {
        return suggestWording(env(), suggestionsEnv(deps), ctx.principal, readerIn(ctx, params), actorOf(ctx), params.orgId, params.projectId, params.number)
      },
    },
  }
}
