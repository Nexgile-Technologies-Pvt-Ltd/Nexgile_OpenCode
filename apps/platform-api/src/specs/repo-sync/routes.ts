/**
 * The routes of SPC-13's export and downloads (`SPECS_REPO_ROUTES`). Starting an export needs `specs.repo.export` on
 * the project (editors and above) and is behind the `specs.repo_sync` kill switch (403 `feature_disabled` from the
 * binder); reading one needs `specs.project.view` on its project (the `spec_export` resolver). The archives need
 * `specs.document.read` on the spec or the project and keep working while the kill switch is off. An export id of
 * another organisation, or of a project the caller cannot see, is 404.
 */
import { SPEC_ZIP_MEDIA_TYPE, type SPECS_REPO_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, traceProject, WRITES } from '../http.ts'
import { buildArchive, type ArchiveEnv } from './archive.ts'
import { startExport, type ExportEnv } from './export.ts'
import { GitHubHostClient, type TokenSource } from './git-host.ts'
import { connectedRepository, exportJson, exportResource, getExport } from './store.ts'

type R = typeof SPECS_REPO_ROUTES

/** An archive zips every file of a spec or project: 60 an hour per person on top of the read limit. */
const ARCHIVES: readonly RateLimitRule[] = [READS, { key: 'user', limit: 60, windowSeconds: 3600 }]

/** The export's environment: GitHub through PLT-05's installation tokens (`spec_export`: contents and pull requests). */
export function exportEnv(deps: AppDeps): ExportEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    host: (orgId, repo) => {
      const { tokens } = deps.git.requireApp()
      const token: TokenSource = async ({ fresh }) => {
        // a 401: the hour-long token expired or was revoked, so ask PLT-05 for a new one once
        if (fresh) tokens.forgetInstallation(repo.installationId)
        const t = await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.gitRepositoryId], permissionSet: 'spec_export', purpose: 'platform' })
        return t.token
      }
      return new GitHubHostClient(deps.git.client, token, repo.installationId)
    },
    publicUrl: deps.config.publicUrl,
    now: deps.now,
    logger: deps.logger,
    metrics: { exports: m.specsRepoExports, duration: m.specsRepoExportSeconds },
    onVersionWritten: (kind) => m.specsVersionsWritten.inc({ kind }),
  }
}

export function archiveEnv(deps: AppDeps): ArchiveEnv {
  return { db: deps.db, events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) } }
}

export function repoSyncHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.exports.create': {
      // the checks call GitHub, so the decision has its own transaction and the export opens its own
      authz: { action: 'specs.repo.export', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        if (!deps.git.app) throw githubNotConfigured()
        return startExport(exportEnv(deps), { orgId: params.orgId, projectId: params.projectId, actor: actorOf(ctx), body })
      },
    },

    'specs.exports.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: exportResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const row = await getExport(tx, params.exportId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        const repo = await connectedRepository(tx, row.projectId, row.repositoryId)
        return exportJson(row, repo.fullName)
      },
    },

    'specs.archives.spec': {
      // a stream route: the decision has its own transaction, and the archive opens one as the caller
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: ARCHIVES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const archive = await buildArchive(archiveEnv(deps), params.orgId, actorOf(ctx), { specId: params.specId })
        traceProject(ctx, archive.projectId)
        return zipAnswer(ctx.responseHeaders, archive)
      },
    },

    'specs.archives.project': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: ARCHIVES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const archive = await buildArchive(archiveEnv(deps), params.orgId, actorOf(ctx), { projectId: params.projectId })
        return zipAnswer(ctx.responseHeaders, archive)
      },
    },
  }
}

function zipAnswer(headers: Headers, archive: { bytes: Uint8Array; fileName: string }) {
  headers.set('Content-Disposition', `attachment; filename="${archive.fileName}"`)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, no-store')
  return { body: archive.bytes, contentType: SPEC_ZIP_MEDIA_TYPE }
}
