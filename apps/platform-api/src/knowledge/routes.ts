/**
 * The knowledge routes (SAG-02 steps 3 and 14): permissions through PLT-04 (`knowledge.read`, `knowledge.manage` on
 * the project's files, the organisation's own files or one file; anyone without read access gets 404), the rate
 * limits and audit actions of step 14, and the kill switch `specs.knowledge` on upload, notes, retry and adding a
 * link (403 `feature_disabled`; list, search, download and delete keep working, so people can still remove a file).
 *
 * Uploads, notes, moves and links write their own audit rows (one per file or link, never a name); the others let
 * the binder write the route's action with the file's id as the target.
 *
 * Links (step 8, links.ts): the work item and document routes check the target as SPC-10's and SPC-01's own routes do
 * (`specs.project.view` or `specs.document.read` to list, `specs.workItem.write` or `specs.document.edit` to add);
 * removing a link checks `knowledge.read` on its file, then the write right on its target.
 *
 * KB-3: `specs.knowledge.document` opens a note in the Specs editor (anyone who reads the note; it makes the document of
 * a note written before KB-3, behind `specs.knowledge_documents`); `specs.knowledge.note` answers the note a knowledge
 * document holds, for the note's page (`specs.document.read` on the document). New note makes the document at once
 * while `specs.knowledge_documents` is on.
 *
 * KB-2: folders (folders.ts): listing them is `knowledge.read` where they are; making, renaming, moving and deleting
 * one, and filing a file (an upload's, a note's or the PATCH's `folderId`), `knowledge.manage` there. The kill switch
 * `specs.knowledge_folders` stops the folder changes (the route gate) and filing (403 `feature_disabled` from the
 * handler); the folders, the files in them and their paths keep showing.
 */
import { KNOWLEDGE_PREVIEW_MAX_BYTES, KNOWLEDGE_PREVIEW_MEDIA_TYPE, knowledgePreviewKind, type SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, documentResource, traceProject } from '../specs/http.ts'
import { findItem, itemResource, requireItem } from '../specs/work-items/records.ts'
import { KNOWLEDGE_FILE_RESOURCE, KNOWLEDGE_FOLDER_RESOURCE, KNOWLEDGE_LINK_RESOURCE, KNOWLEDGE_ORG_RESOURCE, KNOWLEDGE_PROJECT_RESOURCE, knowledgeActionsAt } from './authz.ts'
import { createNote, createUploads, deleteFile, fileDetail, listFiles, previewObject, retryFile, updateFile, versionObject, type KnowledgeActor, type KnowledgeContext } from './files.ts'
import { noteOfDocument, openNoteDocument } from './documents.ts'
import { createFolder, deleteFolder, listFolders, updateFolder } from './folders.ts'
import { createLink, deleteLink, documentProject, listLinks, registerKnowledgeBriefSection } from './links.ts'
import { createPgKnowledgeRetriever } from './retrieve.ts'

type R = typeof SPECS_KNOWLEDGE_ROUTES

/** Step 14: per person. */
const UPLOADS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const RETRIES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
const DOWNLOADS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 3600 }
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** A download link lives 5 minutes (PLT-17's `downloadUrl` default). */
const DOWNLOAD_SECONDS = 300

const OWN_ROWS = 'writes one specs.knowledge.* audit row per file in the transaction of the change (never a file name)'
const FOLDER_ROWS = 'writes specs.knowledge.folder_* in the transaction of the change (an activity row for a project folder; never a name)'

type OrgParams = { params: { orgId: string } }
type ProjectParams = { params: { orgId: string; projectId: string } }
type FileParams = { params: { orgId: string; fileId: string } }
type FolderParams = { params: { orgId: string; folderId: string } }

const orgFiles = (i: OrgParams) => ({ type: KNOWLEDGE_ORG_RESOURCE, id: i.params.orgId, orgId: i.params.orgId })
const projectFiles = (i: ProjectParams) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
const oneFile = (i: FileParams) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })
const oneFolder = (i: FolderParams) => ({ type: KNOWLEDGE_FOLDER_RESOURCE, id: i.params.folderId, orgId: i.params.orgId })
const oneLink = (i: { params: { orgId: string; linkId: string } }) => ({ type: KNOWLEDGE_LINK_RESOURCE, id: i.params.linkId, orgId: i.params.orgId })

function knowledgeActor(ctx: RequestContext): KnowledgeActor {
  const a = actorOf(ctx)
  return { userId: a.userId, meta: a.meta }
}

export function knowledgeHandlers(deps: AppDeps): Handlers<R> {
  const context = (ctx: RequestContext): KnowledgeContext => ({
    audit: deps.auditSink,
    config: deps.config.knowledge,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const retriever = createPgKnowledgeRetriever({ route: 'rest', seconds: deps.metrics.knowledgeSearchSeconds })
  const checkSpecs = specsCheckOf(deps)
  // SPC-10's brief names the files linked to an item ("Reference files").
  registerKnowledgeBriefSection()

  // KB-3: New note makes a document of the Specs editor while specs.knowledge_documents is on
  const documentsOn = (orgId: string, userId: string) => deps.flags.isEnabled('specs.knowledge_documents', { orgId, userId })
  const clock = () => new Date(deps.now())

  // KB-2: filing a file in a folder stops with the folders' kill switch (the folder routes have the route gate)
  const checkFiling = (ctx: RequestContext, orgId: string, folderId: string | null | undefined) => {
    if (folderId === undefined || folderId === null) return
    if (!deps.flags.isEnabled('specs.knowledge_folders', { orgId, userId: knowledgeActor(ctx).userId })) {
      throw new ApiError('feature_disabled', 'Knowledge folders are turned off for now.', { details: { flag: 'specs.knowledge_folders' } })
    }
  }

  const logAdded = (ctx: RequestContext, projectId: string | null, files: Array<{ id: string; currentVersion: number }>) => {
    for (const f of files) ctx.log.info('Knowledge file added', { event: 'knowledge.file_added', file_id: f.id, project_id: projectId, version: f.currentVersion })
  }

  return {
    'specs.knowledge.org.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        return listFiles(orgScope(ctx).tx, null, query)
      },
    },

    'specs.knowledge.project.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return listFiles(orgScope(ctx).tx, params.projectId, query)
      },
    },

    'specs.knowledge.org.upload': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        checkFiling(ctx, params.orgId, body.folderId)
        const out = await createUploads(orgScope(ctx).tx, context(ctx), deps.objects, knowledgeActor(ctx), null, body.files, body.folderId ?? null)
        logAdded(ctx, null, out.files)
        return out
      },
    },

    'specs.knowledge.project.upload': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        checkFiling(ctx, params.orgId, body.folderId)
        const out = await createUploads(orgScope(ctx).tx, context(ctx), deps.objects, knowledgeActor(ctx), params.projectId, body.files, body.folderId ?? null)
        logAdded(ctx, params.projectId, out.files)
        return out
      },
    },

    'specs.knowledge.org.createNote': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles, transaction: 'authz-only' },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const actor = knowledgeActor(ctx)
        checkFiling(ctx, params.orgId, body.folderId)
        const file = await createNote(deps.db, context(ctx), deps.objects, actor, { orgId: params.orgId, projectId: null, name: body.name, markdown: body.markdown, documents: documentsOn(params.orgId, actor.userId), now: clock, folderId: body.folderId ?? null })
        logAdded(ctx, null, [file])
        return { file }
      },
    },

    'specs.knowledge.project.createNote': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: projectFiles, transaction: 'authz-only' },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = knowledgeActor(ctx)
        checkFiling(ctx, params.orgId, body.folderId)
        const file = await createNote(deps.db, context(ctx), deps.objects, actor, { orgId: params.orgId, projectId: params.projectId, name: body.name, markdown: body.markdown, documents: documentsOn(params.orgId, actor.userId), now: clock, folderId: body.folderId ?? null })
        logAdded(ctx, params.projectId, [file])
        return { file }
      },
    },

    'specs.knowledge.search': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const hits = await retriever.search(orgScope(ctx).tx, { projectId: params.projectId, viewerId: knowledgeActor(ctx).userId, query: query.q, limit: query.limit })
        return { hits }
      },
    },

    'specs.knowledge.get': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return fileDetail(orgScope(ctx).tx, params.fileId)
      },
    },

    'specs.knowledge.update': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const tx = orgScope(ctx).tx
        const actor = knowledgeActor(ctx)
        // taking a file out of its folder (null) is allowed while folders are off, so files can still be found
        checkFiling(ctx, params.orgId, body.folderId)
        if (body.projectId !== undefined) {
          // Moving needs knowledge.manage where the file goes too: 404 for a project the person cannot see.
          const there = await knowledgeActionsAt(tx, actor.userId, body.projectId)
          if (!there) throw new ApiError('not_found')
          if (!there.has('knowledge.manage')) throw new ApiError('forbidden')
        }
        return { file: await updateFile(tx, context(ctx), actor, params.fileId, body) }
      },
    },

    'specs.knowledge.delete': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: CHANGES,
      audit: 'specs.knowledge.file_deleted',
      async handle(ctx, { params }) {
        const { projectId, versions } = await deleteFile(orgScope(ctx).tx, params.fileId)
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        ctx.audit.details = { project_id: projectId, versions }
        ctx.log.info('Knowledge file deleted', { event: 'knowledge.file_deleted', file_id: params.fileId, project_id: projectId, versions })
        return undefined
      },
    },

    'specs.knowledge.retry': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: RETRIES,
      audit: 'specs.knowledge.ingest_retried',
      async handle(ctx, { params }) {
        const file = await retryFile(orgScope(ctx).tx, params.fileId, deps.now())
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        ctx.audit.details = { version: file.currentVersion }
        return { file }
      },
    },

    'specs.knowledge.download': {
      // A redirect: the decision has its own transaction and the handler reads in one of its own.
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: DOWNLOADS,
      audit: 'specs.knowledge.file_downloaded',
      // The link is the storage service's own signed URL, whose origin depends on the driver, region and bucket.
      dynamicRedirect: { reason: "PLT-17's signed download URL of the version's object, made by the objects service (never from input)" },
      async handle(ctx, { params }) {
        const { object, sizeBytes } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const v = await versionObject(tx, params.fileId, params.version)
            return { object: await deps.objects.find(tx, v.objectId), sizeBytes: v.sizeBytes }
          },
          { name: 'knowledge.download' },
        )
        if (!object) throw new ApiError('not_found')
        const link = await deps.objects.signDownload(object, { expiresInSeconds: DOWNLOAD_SECONDS })
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        ctx.audit.details = { version: params.version, size_bytes: sizeBytes }
        return { location: link.url, allowOrigin: new URL(link.url).origin }
      },
    },

    'specs.knowledge.preview': {
      // KB-1.3: the bytes through platform-api, for the page's preview (object storage takes no browser reads). A read
      // like `get` (not audited: no link leaves the session); the route gate answers 403 while specs.knowledge_previews
      // is off. Always octet-stream, attachment and no-store: the browser never draws the bytes at the app's origin.
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: DOWNLOADS,
      audit: null,
      async handle(ctx, { params }) {
        const found = await deps.db.withOrg(params.orgId, (tx) => previewObject(tx, params.fileId, params.version), { name: 'knowledge.preview' })
        if (!knowledgePreviewKind(found.contentType)) throw new ApiError('unsupported_media_type', 'This type of file has no preview: download it instead.')
        if (found.sizeBytes > KNOWLEDGE_PREVIEW_MAX_BYTES) throw new ApiError('payload_too_large', 'This file is too large to preview: download it instead.', { details: { maxBytes: KNOWLEDGE_PREVIEW_MAX_BYTES, sizeBytes: found.sizeBytes } })
        const body = await deps.objects.read(params.orgId, found.objectId)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        ctx.responseHeaders.set('Content-Length', String(found.sizeBytes))
        return { contentType: KNOWLEDGE_PREVIEW_MEDIA_TYPE, body, fileName: found.name }
      },
    },

    'specs.knowledge.document': {
      // KB-3: may make the document (its own transactions: the note's bytes are read between them)
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.note_document_created in the transaction that makes the document (none when it exists)' },
      async handle(ctx, { params }) {
        const actor = knowledgeActor(ctx)
        const opened = await openNoteDocument(deps.db, deps.objects, deps.auditSink, actor, { orgId: params.orgId, fileId: params.fileId, now: clock })
        if (opened.created) ctx.log.info('Knowledge note opened in the editor for the first time', { event: 'knowledge.note_document_created', file_id: params.fileId, document_id: opened.documentId })
        const note = await deps.db.withOrg(params.orgId, (tx) => noteOfDocument(tx, actor, opened.documentId), { name: 'knowledge.documents.view' })
        if (!note) throw new ApiError('not_found')
        return note
      },
    },

    'specs.knowledge.note': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const note = await noteOfDocument(orgScope(ctx).tx, knowledgeActor(ctx), params.documentId)
        if (!note) throw new ApiError('not_found')
        return note
      },
    },

    'specs.knowledge.org.folders.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { folders: await listFolders(orgScope(ctx).tx, null) }
      },
    },

    'specs.knowledge.project.folders.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return { folders: await listFolders(orgScope(ctx).tx, params.projectId) }
      },
    },

    'specs.knowledge.org.folders.create': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: CHANGES,
      audit: { none: FOLDER_ROWS },
      async handle(ctx, { body }) {
        return { folder: await createFolder(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), null, body) }
      },
    },

    'specs.knowledge.project.folders.create': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: CHANGES,
      audit: { none: FOLDER_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return { folder: await createFolder(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.projectId, body) }
      },
    },

    'specs.knowledge.folders.update': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFolder },
      rateLimit: CHANGES,
      audit: { none: FOLDER_ROWS },
      async handle(ctx, { params, body }) {
        return { folder: await updateFolder(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.folderId, body) }
      },
    },

    'specs.knowledge.folders.delete': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFolder },
      rateLimit: CHANGES,
      audit: { none: FOLDER_ROWS },
      async handle(ctx, { params }) {
        await deleteFolder(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.folderId)
        return undefined
      },
    },

    'specs.knowledge.links.workItem.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const item = await requireItem(tx, params.key)
        traceProject(ctx, item.projectId)
        return { links: await listLinks(tx, knowledgeActor(ctx).userId, { type: 'work_item', id: item.id, projectId: item.projectId }) }
      },
    },

    'specs.knowledge.links.workItem.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const tx = orgScope(ctx).tx
        const item = await requireItem(tx, params.key)
        traceProject(ctx, item.projectId)
        const { link } = await createLink(tx, context(ctx), knowledgeActor(ctx), { type: 'work_item', id: item.id, projectId: item.projectId }, body.fileId)
        return { link }
      },
    },

    'specs.knowledge.links.document.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const projectId = await documentProject(tx, params.documentId)
        if (!projectId) throw new ApiError('not_found')
        traceProject(ctx, projectId)
        return { links: await listLinks(tx, knowledgeActor(ctx).userId, { type: 'document', id: params.documentId, projectId }) }
      },
    },

    'specs.knowledge.links.document.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const tx = orgScope(ctx).tx
        const projectId = await documentProject(tx, params.documentId)
        if (!projectId) throw new ApiError('not_found')
        traceProject(ctx, projectId)
        const { link } = await createLink(tx, context(ctx), knowledgeActor(ctx), { type: 'document', id: params.documentId, projectId }, body.fileId)
        return { link }
      },
    },

    'specs.knowledge.links.delete': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneLink },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const actor = actorOf(ctx)
        await deleteLink(tx, context(ctx), knowledgeActor(ctx), params.linkId, async (target) => {
          if (target.type === 'work_item') {
            const item = await findItem(tx, target.id)
            if (!item) throw new ApiError('not_found')
            await checkSpecs(tx, actor, 'workItem.write', { projectId: item.projectId })
            return
          }
          const projectId = await documentProject(tx, target.id)
          if (!projectId) throw new ApiError('not_found')
          await checkSpecs(tx, actor, 'document.edit', { projectId, documentId: target.id })
        })
        return undefined
      },
    },
  }
}
