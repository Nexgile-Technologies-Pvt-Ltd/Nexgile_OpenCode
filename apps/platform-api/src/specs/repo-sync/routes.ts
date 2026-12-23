/**
 * The routes of SPC-13's export, import and downloads (`SPECS_REPO_ROUTES`). Starting an export needs
 * `specs.repo.export` on the project (editors and above); previewing, reading, applying and discarding an import need
 * `specs.repo.import` (admins and owners; the `spec_import` resolver for an import's id). Starting an export, a
 * preview and an apply are behind the `specs.repo_sync` kill switch (403 `feature_disabled` from the binder); reading
 * an export needs `specs.project.view` on its project (the `spec_export` resolver). The archives need
 * `specs.document.read` on the spec or the project and keep working while the kill switch is off, as does a spec's
 * sync status (`specs.repoStatus.get`, `specs.document.read` on the spec; read from the database only). An export or import
 * id of another organisation, or of a project the caller cannot see, is 404.
 */
import { SPEC_MARKDOWN_CONTENT_TYPE, SPEC_ZIP_MEDIA_TYPE, type SPECS_REPO_ROUTES } from '@nexgile/platform-client'
import { importHost } from '../code-imports/host.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { PermissionSetName } from '../../modules/git/github/permission-sets.ts'
import { approvalsEnv } from '../approvals.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import type { TermsEnv } from '../terms.ts'
import type { RequestContext } from '../../http/context.ts'
import { buildArchive, type ArchiveEnv } from './archive.ts'
import { buildCombinedDownload } from './combined.ts'
import { startExport, type ExportEnv } from './export.ts'
import { GitHubHostClient, type GitHostClient, type TokenSource } from './git-host.ts'
import { GitLabAccessError, GitLabHostClient } from './gitlab-host-client.ts'
import { credentialOf, tokenOf } from '../../modules/git/token-store.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import { applyImport, discardImport, previewImport, type ImportEnv } from './import.ts'
import type { SourcesFileEnv } from './sources-file.ts'
import { specRepoStatus } from './status.ts'
import { connectedRepository, exportJson, exportResource, getExport, getImport, importJson, importResource, type ConnectedRepository } from './store.ts'

type R = typeof SPECS_REPO_ROUTES

/** An archive zips every file of a spec or project: 60 an hour per person on top of the read limit. */
const ARCHIVES: readonly RateLimitRule[] = [READS, { key: 'user', limit: 60, windowSeconds: 3600 }]

/** GitHub through PLT-05's installation tokens of `permissionSet`, narrowed to the repository, asked per call site and never stored. */
export function githubHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: ConnectedRepository) => GitHostClient {
  return (orgId, repo) => {
    const { tokens } = deps.git.requireApp()
    const token: TokenSource = async ({ fresh }) => {
      // a 401: the hour-long token expired or was revoked, so ask PLT-05 for a new one once
      if (fresh) tokens.forgetInstallation(repo.installationId)
      const t = await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.gitRepositoryId], permissionSet, purpose: 'platform' })
      return t.token
    }
    return new GitHubHostClient(deps.git.client, token, repo.installationId)
  }
}

/**
 * RUN-19: GitLab through PLT-06's connection token, decrypted when the client first calls GitLab (once per export
 * route call or job run) and never stored; the GitLab project is the repository's (`external_id` `<project id>@<connection>`).
 * A credential PLT-06 marked invalid or expired is `GitLabAccessError` before any call.
 */
export function gitlabHost(deps: Pick<AppDeps, 'db' | 'gitTokens'>): (orgId: string, repo: Pick<ConnectedRepository, 'installationId' | 'gitRepositoryId'>) => GitLabHostClient {
  return (orgId, repo) =>
    new GitLabHostClient(
      () =>
        deps.db.withOrg(
          orgId,
          async (tx) => {
            const credential = await credentialOf(tx, repo.installationId)
            if (!credential) throw new GitLabAccessError('no_credential')
            if (credential.state !== 'valid') throw new GitLabAccessError(credential.state === 'expired' ? 'credential_expired' : 'credential_invalid')
            const [row] = await tx.named('specs.repo_sync.gitlab_project')<{ externalId: string }>`
              select external_id as "externalId" from repositories where org_id = ${tx.orgId} and id = ${repo.gitRepositoryId} and provider = 'gitlab'`
            const projectId = Number(row?.externalId.split('@')[0])
            if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new GitLabAccessError('no_credential')
            const token = await tokenOf(tx, deps.gitTokens.decryptForOrg, repo.installationId)
            if (!token) throw new GitLabAccessError('no_credential')
            return { baseUrl: credential.baseUrl, projectId, token, scopes: credential.scopes }
          },
          { name: 'specs.repo_sync.gitlab_access' },
        ),
      rulesOf(deps.gitTokens),
      { now: deps.gitTokens.now },
    )
}

/** The Git host of a connected repository: GitHub (PLT-05), GitLab (PLT-06, RUN-19), or the rows of an imported database (DBR-1.2). */
export function repoSyncHost(deps: AppDeps, permissionSet: PermissionSetName): (orgId: string, repo: ConnectedRepository) => GitHostClient {
  const github = githubHost(deps, permissionSet)
  const gitlab = gitlabHost(deps)
  return (orgId, repo) => (repo.provider === 'import' ? importHost(deps.db, orgId, repo.gitRepositoryId) : repo.provider === 'gitlab' ? gitlab(orgId, repo) : github(orgId, repo))
}

/** DSI-4: `specs.terms`, for the `glossary.md` of an export or a download. */
const termsEnv = (deps: AppDeps): TermsEnv => ({ flagEnabled: (key, who) => deps.flags.isEnabled(key, who) })

/** TRC-1: `specs.requirement_sources`, for the `sources.json` of an export, a download or an import. */
const sourcesEnv = (deps: AppDeps): SourcesFileEnv => ({ flagEnabled: (who) => deps.flags.isEnabled('specs.requirement_sources', who) })

/** The export's environment: GitHub through PLT-05's installation tokens (`spec_export`: contents and pull requests), GitLab through PLT-06's. */
export function exportEnv(deps: AppDeps): ExportEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    host: repoSyncHost(deps, 'spec_export'),
    assertHost: (repo) => {
      if (repo?.provider !== 'gitlab' && !deps.git.app) throw githubNotConfigured()
    },
    publicUrl: deps.config.publicUrl,
    now: deps.now,
    logger: deps.logger,
    metrics: { exports: m.specsRepoExports, duration: m.specsRepoExportSeconds },
    onVersionWritten: (kind) => m.specsVersionsWritten.inc({ kind }),
    objects: deps.objects,
    terms: termsEnv(deps),
    sources: sourcesEnv(deps),
  }
}

/** The import's environment: GitHub with `repository_read` tokens (contents and metadata read). */
export function importEnv(deps: AppDeps, ctx: RequestContext, orgId: string): ImportEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    specs: specsContext(deps, ctx),
    approvals: approvalsEnv(deps),
    host: githubHost(deps, 'repository_read'),
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    now: deps.now,
    logger: deps.logger,
    imports: m.specsRepoImports,
    importFiles: m.specsRepoImportFiles,
    conflicts: m.specsRepoConflicts,
    onVersionWritten: (kind) => m.specsVersionsWritten.inc({ kind }),
    objects: deps.objects,
    contractsOpen: deps.flags.isEnabled('specs.contracts', { orgId, userId: actorOf(ctx).userId }),
    sources: sourcesEnv(deps),
  }
}

export function archiveEnv(deps: AppDeps): ArchiveEnv {
  return { db: deps.db, events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, objects: deps.objects, terms: termsEnv(deps), sources: sourcesEnv(deps) }
}

export function repoSyncHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.exports.create': {
      // the checks call GitHub, so the decision has its own transaction and the export opens its own
      authz: { action: 'specs.repo.export', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        // without the GitHub App only a GitLab repository exports (checked with the repository, before the export is recorded)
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

    'specs.imports.create': {
      // the preview reads GitHub, so the decision has its own transaction and the preview opens its own
      authz: { action: 'specs.repo.import', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        if (!deps.git.app) throw githubNotConfigured()
        return previewImport(importEnv(deps, ctx, params.orgId), { orgId: params.orgId, projectId: params.projectId, actor: actorOf(ctx), body })
      },
    },

    'specs.imports.get': {
      // the plan holds the documents' text and the repository's: whoever reads the project's documents reads it
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: importResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const row = await getImport(tx, params.importId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        const repo = await connectedRepository(tx, row.projectId, row.repositoryId)
        return importJson(row, repo.fullName)
      },
    },

    'specs.imports.apply': {
      authz: { action: 'specs.repo.import', orgFrom: 'params.orgId', resource: importResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        if (!deps.git.app) throw githubNotConfigured()
        return applyImport(importEnv(deps, ctx, params.orgId), { orgId: params.orgId, importId: params.importId, actor: actorOf(ctx), ...(body.resolutions ? { resolutions: body.resolutions } : {}) })
      },
    },

    'specs.imports.discard': {
      authz: { action: 'specs.repo.import', orgFrom: 'params.orgId', resource: importResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'a discarded preview changes no document: only the preview, recorded as specs.repo.import_previewed, is dropped' },
      async handle(ctx, { params }) {
        await discardImport(importEnv(deps, ctx, params.orgId), params.orgId, params.importId, actorOf(ctx))
        return undefined
      },
    },

    'specs.repoStatus.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, repositories } = await specRepoStatus(orgScope(ctx).tx, params.specId)
        traceProject(ctx, projectId)
        return { repositories }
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

    // EDT-6: a page's documents as one Markdown file with a table of contents (combined.ts)
    'specs.downloads.combined': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: ARCHIVES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const file = await buildCombinedDownload(archiveEnv(deps), params.orgId, actorOf(ctx), params.projectId, query)
        traceProject(ctx, file.projectId)
        attachmentHeaders(ctx.responseHeaders, file.fileName)
        return { body: file.markdown, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },
  }
}

function attachmentHeaders(headers: Headers, fileName: string): void {
  headers.set('Content-Disposition', `attachment; filename="${fileName}"`)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, no-store')
}

/** A zip as a download. */
export function zipAnswer(headers: Headers, archive: { bytes: Uint8Array; fileName: string }) {
  attachmentHeaders(headers, archive.fileName)
  return { body: archive.bytes, contentType: SPEC_ZIP_MEDIA_TYPE }
}
