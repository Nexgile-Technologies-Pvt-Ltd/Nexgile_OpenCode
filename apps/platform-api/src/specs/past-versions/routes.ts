/**
 * The routes of the history a document had before Nexgile (JSY-5; `SPECS_PAST_VERSION_ROUTES`). Reading needs
 * `specs.document.read` on the document, everything else `specs.version.restore` (Admins and Owners): on the document, or
 * for the table on the project. Only who may confirm sees what is proposed. The kill switch `specs.past_versions` stops
 * every change but removing (the route gate); what was taken over stays readable.
 */
import { PAST_VERSION_LIMITS, type SPECS_PAST_VERSION_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { agentReadiness } from '../agent-jobs/readiness.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { jobJson, readJob } from '../agent-jobs/store.ts'
import { mayManageOrgAi, specsCheckOf } from '../authz.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, sharedDocumentResource, traceProject } from '../http.ts'
import { askBeforeShowing, askEnv } from '../restricted/ways-out.ts'
import { lastReadingJob, READ_PAST_VERSIONS_KIND, readingSwitchedOff, registerReadPastVersionsKind } from './read-kind.ts'
import { kindsWithVersions, proposeFromSource } from './source.ts'
import { addPastVersion, confirmPastVersions, dayOf, lockPastDocument, PAST_VERSIONS_FLAG, readPastDocument, readPastVersions, removePastVersions, type PastVersionsEnv } from './store.ts'
import { pastVersionTable } from './table.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: PAST_VERSION_LIMITS.changesPerMinute, windowSeconds: 60 }
const LONG_READS: RateLimitRule = { key: 'user', limit: PAST_VERSION_LIMITS.readsPerMinute, windowSeconds: 60 }
const AGENT_READS: RateLimitRule = { key: 'user', limit: PAST_VERSION_LIMITS.agentReadsPerHour, windowSeconds: 3600 }

export function pastVersionHandlers(deps: AppDeps): Handlers<typeof SPECS_PAST_VERSION_ROUTES> {
  registerReadPastVersionsKind()
  const env: PastVersionsEnv = { events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, now: deps.now }
  const check = specsCheckOf(deps)
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const jobsEnv = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))

  return {
    'specs.pastVersions.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const document = await readPastDocument(tx, params.documentId)
        if (!document) throw new ApiError('not_found')
        traceProject(ctx, document.projectId)
        const madeOn = dayOf(document.madeAt)
        const actor = actorOf(ctx)
        const manages = await check(tx, actor, 'version.restore', { projectId: document.projectId, documentId: document.id }).then(
          () => true,
          (err: unknown) => {
            if (err instanceof ApiError) return false
            throw err
          },
        )
        if (!manages) return { items: (await readPastVersions(tx, document.id, { proposed: false })).items, proposed: [], madeOn, manage: null }
        const jobs = jobsEnv()
        const who = { orgId: params.orgId, userId: actor.userId }
        const jobId = await lastReadingJob(tx, document.id)
        const job = jobId === null ? null : await readJob(tx, jobId)
        return {
          ...(await readPastVersions(tx, document.id, { proposed: true })),
          madeOn,
          manage: {
            enabled: jobs.flagEnabled(PAST_VERSIONS_FLAG, who),
            agent: {
              enabled: readingSwitchedOff(jobs, who) === null,
              readiness: await agentReadiness(tx, document.projectId, { flagOn: jobs.flagEnabled('specs.agent_drafting', who), canFix: mayManageOrgAi(standing), hosted: jobs.hostedModel ?? null }),
              job: job && jobJson(job),
            },
            sourceKinds: kindsWithVersions(deps.knowledgeConnectors),
          },
        }
      },
    },

    'specs.pastVersions.add': {
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: CHANGES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return addPastVersion(orgScope(ctx).tx, env, actorOf(ctx), params.documentId, body)
      },
    },

    'specs.pastVersions.read': {
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: AGENT_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const { userId, meta } = actorOf(ctx)
        const document = await lockPastDocument(tx, params.documentId)
        traceProject(ctx, document.projectId)
        const job = await createAgentJobWith(jobsEnv(), tx, {
          projectId: document.projectId,
          kind: READ_PAST_VERSIONS_KIND,
          documentId: document.id,
          knowledgeFileId: body.fileId,
          requestedBy: userId,
          source: 'person',
          ...(meta ? { meta } : {}),
        })
        // TRC-9: what it finds is read by everybody who may restore a version of this document. Last, so that a file the person may
        // not read is `not_found` first; without their yes nothing is kept
        await askBeforeShowing(tx, askEnv(deps), actorOf(ctx), 'demands', document.projectId, [body.fileId], body.acceptRestricted)
        return { job: jobJson(job) }
      },
    },

    'specs.pastVersions.fromSource': {
      // the source answers between two transactions of its own
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: LONG_READS,
      audit: { none: 'keeps proposals only a person who may confirm them sees; confirming them writes specs.past_version.taken_over' },
      async handle(ctx, { params, body }) {
        return proposeFromSource({ ...env, db: deps.db, connectors: deps.knowledgeConnectors }, actorOf(ctx), { orgId: params.orgId, documentId: params.documentId, fileId: body.fileId })
      },
    },

    'specs.pastVersions.confirm': {
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: CHANGES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { taken: await confirmPastVersions(orgScope(ctx).tx, env, actorOf(ctx), params.documentId, body.entries, body.withoutNames) }
      },
    },

    'specs.pastVersions.remove': {
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: CHANGES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { removed: await removePastVersions(orgScope(ctx).tx, env, actorOf(ctx), params.documentId, body.ids, body.onlyProposed) }
      },
    },

    'specs.pastVersions.table': {
      // the file is read from the store between two transactions of its own
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: LONG_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return pastVersionTable({ ...env, db: deps.db, objects: deps.objects, originals: deps.originals }, actorOf(ctx), { orgId: params.orgId, projectId: params.projectId, fileId: body.fileId, withoutNames: body.withoutNames, ...(body.confirm !== undefined ? { confirm: body.confirm } : {}) })
      },
    },
  }
}
