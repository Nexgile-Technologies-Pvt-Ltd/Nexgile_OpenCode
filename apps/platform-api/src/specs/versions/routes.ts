/**
 * The routes of document versions (SPC-06 step 3; `SPECS_VERSIONS_ROUTES`). Reads need `specs.document.read` on the
 * document (a version: on its document, through the `spec_document_version` resolver; the timeline: on the project);
 * naming needs `specs.version.name`; compare needs `specs.document.read` and restore `specs.version.restore` (on the
 * version's document, or the spec). A version id of another organisation, or of a document the caller cannot read,
 * is 404.
 */
import { SPEC_MARKDOWN_CONTENT_TYPE, type SPECS_VERSIONS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { translator } from '../doc-files/words.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, sharedDocumentResource, specResource, traceProject, WRITES } from '../http.ts'
import { namedDocument } from '../saved-names.ts'
import { versionSignatures, withSignatures } from '../signatures/print.ts'
import { compareVersions, previewSpecRestore, restoreSpecTo, restoreVersion } from './restore.ts'
import { listVersions, nameCurrentVersion, projectTimeline, readVersionText, renameVersion, versionFileName, versionResource, type VersionsEnv } from './store.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'

type R = typeof SPECS_VERSIONS_ROUTES

export function versionsEnv(deps: AppDeps): VersionsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    logger: deps.logger,
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    metrics: { written: m.specsVersionsWritten, restores: m.specsVersionRestores, compareSeconds: m.specsVersionsCompareSeconds },
    rateLimits: deps.rateLimitStore,
  }
}

/** The person reading, whose own agent chats a version names (AGT-2.4); none for any other caller. */
function viewerOf(ctx: RequestContext): string | null {
  return ctx.principal.kind === 'user' ? ctx.principal.userId : null
}

export function versionHandlers(deps: AppDeps): Handlers<R> {
  const env = () => versionsEnv(deps)
  return {
    'specs.versions.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(_ctx, { params, query }) {
        return listVersions(orgScope(_ctx).tx, params.documentId, { ...query, limit: query.limit ?? 25 }, viewerOf(_ctx))
      },
    },

    'specs.versions.create': {
      authz: { action: 'specs.version.name', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const version = await nameCurrentVersion(env(), actorOf(ctx), params.orgId, params.documentId, body.name)
        traceProject(ctx, version.projectId)
        return version
      },
    },

    'specs.versions.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: versionResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const version = await readVersionText(orgScope(ctx).tx, params.versionId, viewerOf(ctx))
        if (!version) throw new ApiError('not_found')
        traceProject(ctx, version.projectId)
        return version
      },
    },

    'specs.versions.download': {
      // a stream route: the decision has its own transaction, and the read opens one as the caller
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: versionResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const read = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const version = await readVersionText(tx, params.versionId)
            if (version) await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', version.projectId, { documentIds: [version.documentId] }, query.acceptRestricted)
            const document = version && (await namedDocument(tx, version.documentId))
            return document ? { version, document, signatures: (await versionSignatures(tx, [params.versionId])).get(params.versionId) } : null
          },
          { userId: actorOf(ctx).userId, name: 'specs.versions.download' },
        )
        if (!read) throw new ApiError('not_found')
        const { version, document, signatures } = read
        traceProject(ctx, version.projectId)
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(versionFileName(version, document)))
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: withSignatures(version.markdown, signatures, translator()), contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },

    'specs.versions.rename': {
      authz: { action: 'specs.version.name', orgFrom: 'params.orgId', resource: versionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const version = await renameVersion(env(), actorOf(ctx), params.orgId, params.versionId, body.name, body.was)
        traceProject(ctx, version.projectId)
        return version
      },
    },

    'specs.versions.compare': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return compareVersions(env(), actorOf(ctx).userId, orgScope(ctx).tx, params.documentId, query.from, query.to)
      },
    },

    'specs.versions.restore': {
      // the restore runs in transactions of its own around SPC-02's server change
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: versionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return restoreVersion(env(), actorOf(ctx), params.orgId, params.versionId, body.revision)
      },
    },

    'specs.versions.restoreToPreview': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return previewSpecRestore(orgScope(ctx).tx, params.specId, query.at, viewerOf(ctx))
      },
    },

    'specs.versions.restoreTo': {
      authz: { action: 'specs.version.restore', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return restoreSpecTo(env(), actorOf(ctx), params.orgId, params.specId, body.at, body.revisions)
      },
    },

    'specs.versions.timeline': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return projectTimeline(orgScope(ctx).tx, params.projectId, { ...query, limit: query.limit ?? 25 }, viewerOf(ctx))
      },
    },
  }
}
