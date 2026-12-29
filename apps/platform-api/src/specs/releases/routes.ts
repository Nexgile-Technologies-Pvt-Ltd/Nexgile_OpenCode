/**
 * The routes of a project's releases (SCP-4; `SPECS_RELEASES_ROUTES`), behind the kill switch `specs.releases`
 * (flags/registry.ts gates every one of them). While it is off nothing can be frozen, read or deleted here, and what
 * releases hold stays held: the cleaning jobs read the rows, not the flag.
 *
 * Freezing runs in a transaction of its own (freeze.ts), so its routes authorize only; a retried request with the same
 * `Idempotency-Key` gets the first answer, and one without gets 409 (`release_name_taken`, `release_frozen`).
 */
import { CONTROL_EXPORT_MEDIA_TYPES, RELEASE_LIMITS, type SPECS_RELEASES_ROUTES } from '@nexgile/platform-client'
import type { ReleaseScope } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { OrgTx } from '@nexgile/db'
import { exportForAuditor } from '../controls/auditor-export.ts'
import { controlsOn } from '../controls/switch.ts'
import { DEMANDS_FLAG } from '../demands/handlers.ts'
import { actorOf, OWN_AUDIT, READS, traceProject, WRITES } from '../http.ts'
import { archiveEnv, zipAnswer } from '../repo-sync/routes.ts'
import { allowedReleasesActions, releaseResource, releasesProjectResource } from './authz.ts'
import { compareReleaseDocument, compareReleases } from './compare.ts'
import { readFrozen, releaseContents, releaseDocument, releaseStates } from './contents.ts'
import { exportRelease } from './export.ts'
import { createFrozenRelease, freezeRelease, type FreezeEnv } from './freeze.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import { codeNotFound, keepBranchCommits } from './frozen-commits.ts'
import { cleanScope, readReleasePolicy } from './scope.ts'
import { checkRelease } from './secrets.ts'
import { createRelease, deleteRelease, listReleases, readRelease, releaseJson, setReleasePolicy, updateRelease, type ReleaseRow, type ReleasesEnv } from './store.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'

type R = typeof SPECS_RELEASES_ROUTES

/** A freeze reads and locks a whole project: a few in a minute are a person's, more are not. */
export const FREEZES: RateLimitRule = { key: 'user', limit: RELEASE_LIMITS.freezesPerMinute, windowSeconds: 60 }

/** A comparison reads two whole projects, and an export writes one. */
const COMPARES: RateLimitRule = { key: 'user', limit: RELEASE_LIMITS.comparesPerMinute, windowSeconds: 60 }
const EXPORTS: RateLimitRule = { key: 'user', limit: RELEASE_LIMITS.exportsPerMinute, windowSeconds: 60 }

export function releasesEnv(deps: AppDeps): ReleasesEnv {
  return { audit: deps.auditSink, now: deps.now, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
}

export function freezeEnv(deps: AppDeps): FreezeEnv {
  return {
    ...releasesEnv(deps),
    db: deps.db,
    logger: deps.logger,
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    controlsOn: (orgId, userId) => deps.flags.isEnabled(DEMANDS_FLAG, { orgId, ...(userId ? { userId } : {}) }) && controlsOn(deps.flags, orgId, userId ?? undefined),
    onVersionWritten: (kind) => deps.metrics.specsVersionsWritten.inc({ kind }),
    keepCommits: (orgId, releaseIds) => keepBranchCommits({ db: deps.db, logger: deps.logger, host: repoSyncHost(deps, 'repository_read') }, orgId, releaseIds),
  }
}

const read = { action: 'releases.read', orgFrom: 'params.orgId', resource: releaseResource } as const

export function releasesHandlers(deps: AppDeps): Handlers<R> {
  const answer = async (ctx: RequestContext, tx: OrgTx, row: ReleaseRow) => {
    traceProject(ctx, row.projectId)
    return { release: releaseJson(row), allowed: await allowedReleasesActions(tx, ctx.principal, row.projectId) }
  }
  /** The answer of a freeze, read after its transaction. */
  const frozen = (ctx: RequestContext, orgId: string, row: ReleaseRow) => deps.db.withOrg(orgId, async (tx) => answer(ctx, tx, (await readRelease(tx, row.id)) ?? row), { name: 'specs.releases.answer' })
  return {
    'specs.releases.list': {
      authz: { action: 'releases.read', orgFrom: 'params.orgId', resource: releasesProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const page = await listReleases(tx, params.projectId, { ...query, limit: query.limit ?? 25 })
        return { ...page, policy: await readReleasePolicy(tx, params.projectId), allowed: await allowedReleasesActions(tx, ctx.principal, params.projectId) }
      },
    },

    'specs.releases.create': {
      authz: { action: 'releases.write', orgFrom: 'params.orgId', resource: releasesProjectResource, transaction: 'authz-only' },
      rateLimit: FREEZES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const row = body.freeze
          ? await createFrozenRelease(freezeEnv(deps), actor, params.orgId, params.projectId, body)
          : await deps.db.withOrg(params.orgId, (tx) => createRelease(tx, releasesEnv(deps), actor, params.projectId, body, { freezing: false }), { userId: actor.userId, name: 'specs.releases.create' })
        return frozen(ctx, params.orgId, row)
      },
    },

    'specs.releases.check': {
      // no transaction stays open while the Git hosts are asked
      authz: { action: 'releases.write', orgFrom: 'params.orgId', resource: releasesProjectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'counts what a freeze would take; changes nothing' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const scope = cleanScope((body.scope ?? { type: 'project' }) as ReleaseScope)
        const [check, codeMissing] = await Promise.all([
          deps.db.withOrg(params.orgId, (tx) => checkRelease(tx, params.projectId, scope), { userId: actorOf(ctx).userId, name: 'specs.releases.check' }),
          body.repositories && codeNotFound({ db: deps.db, host: repoSyncHost(deps, 'repository_read') }, params.orgId, params.projectId, body.repositories),
        ])
        return { ...check, ...(codeMissing && { codeMissing }) }
      },
    },

    'specs.releases.setPolicy': {
      authz: { action: 'releases.write', orgFrom: 'params.orgId', resource: releasesProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return setReleasePolicy(orgScope(ctx).tx, releasesEnv(deps), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.releases.get': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await readRelease(tx, params.releaseId)
        if (!row) throw new ApiError('not_found')
        return answer(ctx, tx, row)
      },
    },

    'specs.releases.update': {
      authz: { ...read, action: 'releases.write' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, tx, await updateRelease(tx, releasesEnv(deps), actorOf(ctx), params.releaseId, body))
      },
    },

    'specs.releases.freeze': {
      authz: { ...read, action: 'releases.write', transaction: 'authz-only' },
      rateLimit: FREEZES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return frozen(ctx, params.orgId, await freezeRelease(freezeEnv(deps), actorOf(ctx), params.orgId, params.releaseId, body.version))
      },
    },

    'specs.releases.delete': {
      authz: { ...read, action: 'releases.delete' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await deleteRelease(orgScope(ctx).tx, releasesEnv(deps), actorOf(ctx), params.releaseId, body.reason, body.state)
        return { deleted: true as const }
      },
    },

    'specs.releases.contents': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const release = await readFrozen(tx, params.releaseId)
        return { ...(await answer(ctx, tx, release)), ...(await releaseContents(tx, release)) }
      },
    },

    'specs.releases.document': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const release = await readFrozen(tx, params.releaseId)
        traceProject(ctx, release.projectId)
        return releaseDocument(tx, release, params.documentId)
      },
    },

    'specs.releases.states': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const release = await readFrozen(tx, params.releaseId)
        traceProject(ctx, release.projectId)
        return releaseStates(tx, release, query.section, query.part)
      },
    },

    'specs.releases.compare': {
      authz: read,
      rateLimit: COMPARES,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const release = await readFrozen(tx, params.releaseId)
        traceProject(ctx, release.projectId)
        return compareReleases(tx, deps.now(), release, query.to)
      },
    },

    'specs.releases.compareDocument': {
      authz: read,
      rateLimit: COMPARES,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const release = await readFrozen(tx, params.releaseId)
        traceProject(ctx, release.projectId)
        return compareReleaseDocument(tx, release, query.to, params.documentId)
      },
    },

    'specs.releases.export': {
      // a stream route: the decision has its own transaction, and the export opens one as the caller
      authz: { ...read, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const [release] = await tx.named('specs.releases.export_project')<{ projectId: string }>`select project_id as "projectId" from spec_releases where org_id = ${tx.orgId} and id = ${params.releaseId}`
            if (release) await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', release.projectId, { releaseId: params.releaseId }, query.acceptRestricted)
          },
          { userId: actorOf(ctx).userId, name: 'specs.releases.export_ask' },
        )
        const archive = await exportRelease(archiveEnv(deps), params.orgId, actorOf(ctx), params.releaseId)
        traceProject(ctx, archive.projectId)
        return zipAnswer(ctx.responseHeaders, archive)
      },
    },

    // SCP-7: what a release holds of a list of controls, also while the controls themselves are turned off
    'specs.releases.exportControls': {
      authz: { ...read, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const format = query.format ?? 'docx'
        const { body, fileName, projectId } = await exportForAuditor({ db: deps.db, events: releasesEnv(deps) }, params.orgId, actorOf(ctx), { releaseId: params.releaseId, listId: params.listId, format, separator: query.separator })
        traceProject(ctx, projectId)
        return { body, fileName, contentType: CONTROL_EXPORT_MEDIA_TYPES[format] }
      },
    },
  }
}
