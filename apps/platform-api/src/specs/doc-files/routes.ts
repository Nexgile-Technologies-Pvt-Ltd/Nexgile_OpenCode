/**
 * The routes of made files and of the organisation's Word template (SGN-3; paths, bodies and answers in
 * packages/platform-client/src/schemas/specs-document-files.ts), and the jobs behind them (`files.ts`).
 *
 * While the kill switch `specs.document_files` is off, the binder refuses a new file and a new template (its
 * `gates.routes`); files that are made can still be downloaded, and a template can be taken away.
 */
import { DOCUMENT_FILE_LIMITS, type SPECS_DOCUMENT_FILE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { specsCheckOf } from '../authz.ts'
import { storageOrigins } from '../attachments.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, sharedDocumentResource, traceProject, WRITES } from '../http.ts'
import { RULE_DECISIONS_FLAG } from '../open-points/behaviour.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { requireVariants } from '../variants/flag.ts'
import type { DocumentFileRequest } from './collect.ts'
import { DOCUMENT_FILES_FLAG, documentProject, fileToDownload, MAKE_ATTEMPTS, MAKE_JOB, makeFile, readFile, requestFile, SWEEP_EVERY_SECONDS, SWEEP_JOB, sweepFiles, type DocumentFilesEnv } from './files.ts'
import { putWordTemplate, readWordTemplate, removeWordTemplate, type TemplateEnv } from './template.ts'
import { combinedParts } from '../repo-sync/combined.ts'
import { reportScope } from './report.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'

const FILES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: DOCUMENT_FILE_LIMITS.perHour, windowSeconds: 3600 }]
/** Each upload is read by a process of its own. */
const TEMPLATES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 20, windowSeconds: 3600 }]
const NOT_AUDITED = 'the job writes specs.document_file.made once the file exists'

export function documentFilesEnv(deps: AppDeps): DocumentFilesEnv {
  return {
    db: deps.db,
    objects: deps.objects,
    check: specsCheckOf(deps),
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    notifier: createSpecsNotifier(deps.notifier),
    publicUrl: deps.config.publicUrl,
    now: deps.now,
    enabled: (orgId) => deps.flags.isEnabled(DOCUMENT_FILES_FLAG, { orgId }),
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    decisions: (who) => deps.flags.isEnabled(OPEN_POINTS_FLAG, who) && deps.flags.isEnabled(RULE_DECISIONS_FLAG, who),
  }
}

export function documentFileHandlers(deps: AppDeps): Handlers<typeof SPECS_DOCUMENT_FILE_ROUTES> {
  const env = documentFilesEnv(deps)
  const templates: TemplateEnv = { db: deps.db, objects: deps.objects, audit: deps.auditSink, now: deps.now }
  return {
    'specs.documentFiles.createForDocument': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: FILES,
      audit: { none: NOT_AUDITED },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        if (body.variant) requireVariants(deps.flags, params.orgId, actorOf(ctx).userId)
        const projectId = await documentProject(tx, params.documentId)
        traceProject(ctx, projectId)
        const { acceptRestricted, ...wanted } = body
        await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', projectId, { documentIds: [params.documentId] }, acceptRestricted)
        return requestFile(tx, env, actorOf(ctx).userId, projectId, { ...wanted, of: { documentId: params.documentId } })
      },
    },

    'specs.documentFiles.create': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: FILES,
      audit: { none: NOT_AUDITED },
      async handle(ctx, { params, body }) {
        if (body.variant) requireVariants(deps.flags, params.orgId, actorOf(ctx).userId)
        const { tx } = orgScope(ctx)
        const { acceptRestricted, ...wanted } = body
        const { of } = wanted
        const documentIds = 'module' in of ? (await combinedParts(tx, params.projectId, of.module, of)).flatMap((part) => part.documents.map((d) => d.id)) : []
        const leaving = 'specId' in of ? { specIds: [of.specId], projectDocuments: false } : { documentIds, fileIds: 'recoveryRunId' in of ? (await reportScope(tx, env, actorOf(ctx).userId, params.projectId, of)).files : [] }
        await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'download', params.projectId, leaving, acceptRestricted)
        return requestFile(tx, env, actorOf(ctx).userId, params.projectId, wanted as DocumentFileRequest)
      },
    },

    // the two routes of a file: `files.ts` answers its person alone (404 for anyone else)
    'specs.documentFiles.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return readFile(orgScope(ctx).tx, actorOf(ctx).userId, params.fileId, deps.now())
      },
    },

    'specs.documentFiles.download': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      redirectOrigins: storageOrigins,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const { userId } = actorOf(ctx)
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => deps.objects.find(tx, await fileToDownload(tx, env.check, userId, params.fileId, deps.now())),
          { userId, name: 'specs.document_files.download' },
        )
        if (object?.state !== 'ready') throw new ApiError('gone', 'This file is no longer available.')
        return { location: (await deps.objects.signDownload(object)).url }
      },
    },

    'specs.wordTemplate.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { template: await readWordTemplate(orgScope(ctx).tx) }
      },
    },

    'specs.wordTemplate.put': {
      // the file is read by a process of its own, outside a transaction
      authz: { action: 'org.update', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: TEMPLATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        const file = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        return { template: await putWordTemplate(templates, params.orgId, actorOf(ctx), query.name, file) }
      },
    },

    'specs.wordTemplate.delete': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        await removeWordTemplate(orgScope(ctx).tx, templates, actorOf(ctx))
        return undefined
      },
    },
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** main.ts: the jobs of the worker role. */
export function registerDocumentFileJobs(registry: JobRegistry, env: () => DocumentFilesEnv): void {
  if (registry.has(MAKE_JOB)) return
  registry.register(MAKE_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', fileId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: MAKE_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, fileId } = payload as { orgId: string; fileId: string }
      if (!UUID.test(orgId) || !UUID.test(fileId)) throw new Error('specs.document_files.make: the payload names no file')
      await makeFile({ ...env(), db: ctx.db, now: () => ctx.now().getTime() }, orgId, fileId, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await sweepFiles(ctx.db, ctx.now().getTime())
      ctx.log.info('Document files swept', { event: 'specs.document_files.swept', deleted })
    },
  })
}
