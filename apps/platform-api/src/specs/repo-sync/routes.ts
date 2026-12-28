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
import { SPEC_MARKDOWN_CONTENT_TYPE, SPEC_ZIP_MEDIA_TYPE, type RestrictedWay, type SPECS_REPO_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { approvalsEnv } from '../approvals.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import type { TermsEnv } from '../terms.ts'
import type { RequestContext } from '../../http/context.ts'
import { buildArchive, type ArchiveEnv } from './archive.ts'
import { FOLDERS_FLAG } from '../folders/service.ts'
import { requireVariants } from '../variants/flag.ts'
import { buildCombinedDownload, combinedParts } from './combined.ts'
import { startExport, type ExportEnv } from './export.ts'
import { assertHostOn, repoSyncHost } from './hosts.ts'
import { isConnectedHost } from './host-error-types.ts'
import { applyImport, discardImport, previewImport, type ImportEnv } from './import.ts'
import { RULE_CERTAINTY_FLAG } from '../rule-certainty.ts'
import type { SourcesFileEnv } from './sources-file.ts'
import { specRepoStatus } from './status.ts'
import { connectedRepository, exportJson, exportResource, getExport, getImport, importJson, importResource } from './store.ts'
import { askBeforeSending, askEnv, type Leaving } from '../restricted/ways-out.ts'

type R = typeof SPECS_REPO_ROUTES

/** An archive zips every file of a spec or project: 60 an hour per person on top of the read limit. */
const ARCHIVES: readonly RateLimitRule[] = [READS, { key: 'user', limit: 60, windowSeconds: 3600 }]

/** DSI-4: `specs.terms`, for the `glossary.md` of an export or a download. */
const termsEnv = (deps: AppDeps): TermsEnv => ({ flagEnabled: (key, who) => deps.flags.isEnabled(key, who) })

/** TRC-1: `specs.requirement_sources`, for the `sources.json` of an export, a download or an import; RUL-2: and the keys that seal confirmed rules in it. */
const sourcesEnv = (deps: AppDeps): SourcesFileEnv => ({
  flagEnabled: (who) => deps.flags.isEnabled('specs.requirement_sources', who),
  confirmations: {
    keys: [deps.config.notifications.unsubscribeKey, ...deps.config.notifications.previousUnsubscribeKeys],
    taken: (who) => deps.flags.isEnabled(RULE_CERTAINTY_FLAG, who),
  },
})

/** The export's environment: GitHub through PLT-05's installation tokens (`spec_export`: contents and pull requests), GitLab and Azure DevOps through their connection's credential. */
export function exportEnv(deps: AppDeps): ExportEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    host: repoSyncHost(deps, 'spec_export'),
    assertHost: (orgId, repo) => {
      if ((repo === null || repo.provider === 'github') && !deps.git.app) throw githubNotConfigured()
      if (repo?.provider === 'azure_devops' || repo?.provider === 'bitbucket') assertHostOn(deps, { orgId }, repo.provider)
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

/** The import's environment: GitHub with `repository_read` tokens (contents and metadata read), GitLab and Azure DevOps with what the connection signs in with (RPO-2.2, RPO-3.2). */
export function importEnv(deps: AppDeps, ctx: RequestContext, orgId: string): ImportEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    specs: specsContext(deps, ctx),
    approvals: approvalsEnv(deps),
    host: repoSyncHost(deps, 'repository_read'),
    assertHost: (org, repo) => {
      if (repo === null || repo.provider === 'github') {
        if (!deps.git.app) throw githubNotConfigured()
      } else if (isConnectedHost(repo.provider)) assertHostOn(deps, { orgId: org, userId: actorOf(ctx).userId }, repo.provider)
    },
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    now: deps.now,
    logger: deps.logger,
    imports: m.specsRepoImports,
    importFiles: m.specsRepoImportFiles,
    conflicts: m.specsRepoConflicts,
    onVersionWritten: (kind) => m.specsVersionsWritten.inc({ kind }),
    objects: deps.objects,
    contractsOpen: deps.flags.isEnabled('specs.contracts', { orgId, userId: actorOf(ctx).userId }),
    foldersOpen: deps.flags.isEnabled(FOLDERS_FLAG, { orgId, userId: actorOf(ctx).userId }),
    sources: sourcesEnv(deps),
  }
}

export function archiveEnv(deps: AppDeps): ArchiveEnv {
  return { db: deps.db, events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, objects: deps.objects, terms: termsEnv(deps), sources: sourcesEnv(deps) }
}

export function repoSyncHandlers(deps: AppDeps): Handlers<R> {
  /** TRC-9: before documents leave the project, in a transaction of its own (these routes open theirs later). */
  const ask = (ctx: RequestContext, orgId: string, way: RestrictedWay, projectId: string, what: Leaving, accepted: string | undefined): Promise<void> =>
    deps.db.withOrg(orgId, (tx) => askBeforeSending(tx, askEnv(deps), actorOf(ctx), way, projectId, what, accepted), { userId: actorOf(ctx).userId, name: 'specs.repo_sync.ask' })
  const askAboutSpec = (ctx: RequestContext, orgId: string, specId: string, accepted: string | undefined): Promise<void> =>
    deps.db.withOrg(
      orgId,
      async (tx) => {
        const [spec] = await tx.named('specs.repo_sync.ask_spec')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
        if (spec) await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', spec.projectId, { specIds: [specId], projectDocuments: false }, accepted)
      },
      { userId: actorOf(ctx).userId, name: 'specs.repo_sync.ask' },
    )
  return {
    'specs.exports.create': {
      // the checks call GitHub, so the decision has its own transaction and the export opens its own
      authz: { action: 'specs.repo.export', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        // without the GitHub App only a repository of GitLab or Azure DevOps exports (checked with the repository, before the export is recorded)
        const { acceptRestricted, ...wanted } = body
        await ask(ctx, params.orgId, 'pull_request', params.projectId, { specIds: wanted.specIds ?? null, projectDocuments: wanted.includeProjectDocuments === true, knowledge: wanted.includeKnowledge === true }, acceptRestricted)
        return startExport(exportEnv(deps), { orgId: params.orgId, projectId: params.projectId, actor: actorOf(ctx), body: wanted })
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
      // the preview reads the Git host, so the decision has its own transaction and the preview opens its own
      authz: { action: 'specs.repo.import', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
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
      async handle(ctx, { params, query }) {
        await askAboutSpec(ctx, params.orgId, params.specId, query.acceptRestricted)
        const archive = await buildArchive(archiveEnv(deps), params.orgId, actorOf(ctx), { specId: params.specId })
        traceProject(ctx, archive.projectId)
        return zipAnswer(ctx.responseHeaders, archive)
      },
    },

    'specs.archives.project': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: ARCHIVES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const knowledge = query.knowledge === 'true'
        await ask(ctx, params.orgId, 'download', params.projectId, { specIds: null, projectDocuments: true, knowledge }, query.acceptRestricted)
        const archive = await buildArchive(archiveEnv(deps), params.orgId, actorOf(ctx), { projectId: params.projectId, knowledge })
        return zipAnswer(ctx.responseHeaders, archive)
      },
    },

    // EDT-6: a page's documents as one Markdown file with a table of contents (combined.ts)
    'specs.downloads.combined': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: ARCHIVES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        if (query.variant) requireVariants(deps.flags, params.orgId, actorOf(ctx).userId)
        const { acceptRestricted, ...wanted } = query
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const parts = await combinedParts(tx, params.projectId, wanted.module, wanted)
            await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', params.projectId, { documentIds: parts.flatMap((part) => part.documents.map((d) => d.id)) }, acceptRestricted)
          },
          { userId: actorOf(ctx).userId, name: 'specs.downloads.combined.ask' },
        )
        const file = await buildCombinedDownload({ ...archiveEnv(deps), publicUrl: deps.config.publicUrl }, params.orgId, actorOf(ctx), params.projectId, wanted)
        traceProject(ctx, file.projectId)
        attachmentHeaders(ctx.responseHeaders, file.fileName)
        return { body: file.markdown, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },
  }
}

function attachmentHeaders(headers: Headers, fileName: string): void {
  headers.set('Content-Disposition', contentDisposition(fileName))
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, no-store')
}

/** A zip as a download. */
export function zipAnswer(headers: Headers, archive: { bytes: Uint8Array; fileName: string }) {
  attachmentHeaders(headers, archive.fileName)
  return { body: archive.bytes, contentType: SPEC_ZIP_MEDIA_TYPE }
}
