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
 * DSI-6: `specs.knowledge.personalData.*`, what was found in a file, some values partly covered, and the decision
 * (`knowledge.manage`: whoever may delete the file); a held file's bytes and text answer 409 to everyone.
 *
 * DRD-8: `specs.knowledge.pictures.*`, the pictures in a file and what is known of them (pictures/routes.ts).
 * DRD-5: `specs.knowledge.pages.*`, the scanned pages of a file and the correction of their text (page-routes.ts).
 *
 * KB-2: folders (folders.ts): listing them is `knowledge.read` where they are; making, renaming, moving and deleting
 * one, and filing a file (an upload's, a note's or the PATCH's `folderId`), `knowledge.manage` there. The kill switch
 * `specs.knowledge_folders` stops the folder changes (the route gate) and filing (403 `feature_disabled` from the
 * handler); the folders, the files in them and their paths keep showing.
 *
 * SRC-1: sources (sources.ts). Every route but the preview, the note's document and the links takes an API token with
 * `knowledge:read` or `knowledge:write` besides a session; a service token acts with its own role (authz.ts). An upload
 * whose files have a `source` is a push. The kill switch `specs.knowledge_sources` stops making, renaming and checking a
 * source (the route gate) and pushes (403 `feature_disabled` from the handler); sources keep showing, and one can still
 * be deleted, as can its files.
 */
import { KNOWLEDGE_PREVIEW_MAX_BYTES, KNOWLEDGE_PREVIEW_MEDIA_TYPE, KNOWLEDGE_QUOTES_MAX, knowledgePreviewKind, type KNOWLEDGE_PRIVATE_ROUTES, type KNOWLEDGE_TREE_ROUTES, type KnowledgeUploadBody, type KnowledgeUploadResult, type SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { isKnowledgeRecordingType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { coveredExamples, PERSONAL_DATA_KINDS, scanPersonalData } from '@nexgile/shared/personal-data'
import { quotePieces } from '@nexgile/spec-model'
import { authorize, fileReaderOf, isServiceToken, orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { cut } from '../modules/identity/store.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, documentResource, traceProject, WRITES } from '../specs/http.ts'
import { findItem, itemResource, requireItem } from '../specs/work-items/records.ts'
import {
  KNOWLEDGE_FILE_RESOURCE,
  KNOWLEDGE_FOLDER_RESOURCE,
  KNOWLEDGE_LINK_RESOURCE,
  KNOWLEDGE_ORG_RESOURCE,
  KNOWLEDGE_PLACE_RESOURCE,
  KNOWLEDGE_PROJECT_RESOURCE,
  KNOWLEDGE_SOURCE_RESOURCE,
  knowledgeActionsAt,
  knowledgeCallerOf,
  type KnowledgeCaller,
} from './authz.ts'
import { ExtractError, extractorFor, ExtractUnavailable, type KnowledgeExtractor, type PersonalDataExamples } from './extractor.ts'
import { createNote, deleteFile, fileDetail, fileJson, findFile, listFiles, lockKnowledge, retryFile, updateFile, versionObject, type KnowledgeActor, type KnowledgeContext } from './files.ts'
import { noteMarkdown, noteOfDocument, openNoteDocument } from './documents.ts'
import { createFolder, deleteFolder, listFolders, updateFolder } from './folders.ts'
import { recognisedText } from './file-pages.ts'
import { conversionPlaces } from './ingest.ts'
import { fileLimit, longFilesOf, storedLimit } from './long-files.ts'
import { isKnowledgeImageType } from './limits.ts'
import { createLink, deleteLink, documentProject, linksNotShared, listLinks, registerKnowledgeBriefSection } from './links.ts'
import { pagesOf } from './page-store.ts'
import { decidePersonalData, personalDataOf } from './personal-data/store.ts'
import { beginUnlock, createUnlocker } from './passwords.ts'
import { copyHandlers } from './copies/routes.ts'
import { stateHandlers } from './states/routes.ts'
import { trustHandlers } from './trust/routes.ts'
import { setSourceTrust } from './trust/store.ts'
import { ownerHandlers } from './owners/routes.ts'
import { validityHandlers } from './validity/routes.ts'
import { withdrawalHandlers } from './withdrawals/routes.ts'
import { treeHandlers } from './tree/routes.ts'
import { knowledgeText } from './passages/read.ts'
import { pageHandlers } from './page-routes.ts'
import { OriginalAway, readOriginal } from './originals.ts'
import { ANSWER_MS } from './pictures/bytes.ts'
import { privateHandlers } from './private/routes.ts'
import { recordingHandlers } from './recordings/routes.ts'
import { pictureHandlers } from './pictures/routes.ts'
import { hasRestrictedReaders } from './readers/store.ts'
import { knowledgeRetrieverOf } from './retrieve.ts'
import { closedSources } from './shared/rule.ts'
import { askOf, sourcesSharedWith } from './shared/store.ts'
import { SOURCE_PREVIEW } from './sync-preview.ts'
import { setDeleteAfter } from './removal/gone.ts'
import { askSync, setSyncEvery } from './sync.ts'
import { removeSource } from './connections/choose.ts'
import { knowledgeFilePassages } from './text.ts'
import { maxBytesOf } from './sync-rules.ts'
import { answerWithdrawal } from './sync-withdrawal.ts'
import { listAdded } from './added.ts'
import { checkFiles, createUploads } from './uploads.ts'
import { completeVersion, createSource, deleteSourceFile, listNotCopied, listSources, markSeen, pushFiles, renameSource, SOURCE_FILES_PER_HOUR, type SourceRights } from './sources.ts'

type R = typeof SPECS_KNOWLEDGE_ROUTES & typeof KNOWLEDGE_PRIVATE_ROUTES & typeof KNOWLEDGE_TREE_ROUTES

/** Step 14: notes, per person. */
const UPLOADS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }
/**
 * SRC-1: a script asks about every file of a run, 20 at a time, and EAS-4: the page about every file of a folder, a few at a time and
 * again after the line broke, so both may ask often, within the 120 changes a minute of every route; how many files a script may
 * send is the source's own limit (SOURCE_FILES_PER_HOUR).
 */
const FILE_UPLOADS: readonly RateLimitRule[] = [
  { key: 'user', limit: 240, windowSeconds: 3600 },
  { key: 'user', limit: 120, windowSeconds: 60 },
]
/** EAS-4: a pick is looked at before it is sent, and again after a change of it. */
const CHECKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 600 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each reads a whole file again, as an upload does: whoever has a hundred that could not be read tries them all. */
const RETRIES: RateLimitRule[] = [{ key: 'user', limit: 120, windowSeconds: 60 }, { key: 'user', limit: 240, windowSeconds: 3600 }]
const PASSWORDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
const DOWNLOADS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 3600 }
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each reads and converts a whole file. */
const EXAMPLES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 600 }

/** A download link lives 5 minutes (PLT-17's `downloadUrl` default). */
const DOWNLOAD_SECONDS = 300

const OWN_ROWS = 'writes one specs.knowledge.* audit row per file in the transaction of the change (never a file name)'
const FOLDER_ROWS = 'writes specs.knowledge.folder_* in the transaction of the change (an activity row for a project folder; never a name)'
const SOURCE_ROWS = 'writes specs.knowledge.source_* in the transaction of the change (an activity row for a project source; never a name or an id of an original)'

type OrgParams = { params: { orgId: string } }
type ProjectParams = { params: { orgId: string; projectId: string } }
type FileParams = { params: { orgId: string; fileId: string } }
type FolderParams = { params: { orgId: string; folderId: string } }
type SourceParams = { params: { orgId: string; sourceId: string } }

const orgFiles = (i: OrgParams) => ({ type: KNOWLEDGE_ORG_RESOURCE, id: i.params.orgId, orgId: i.params.orgId })
const projectFiles = (i: ProjectParams) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
/** KNW-3: the project, or the caller's own private area in it (its id in place of the project's). */
const placeFiles = (i: ProjectParams) => ({ type: KNOWLEDGE_PLACE_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
const oneFile = (i: FileParams) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })
const oneFolder = (i: FolderParams) => ({ type: KNOWLEDGE_FOLDER_RESOURCE, id: i.params.folderId, orgId: i.params.orgId })
const oneSource = (i: SourceParams) => ({ type: KNOWLEDGE_SOURCE_RESOURCE, id: i.params.sourceId, orgId: i.params.orgId })
const oneLink = (i: { params: { orgId: string; linkId: string } }) => ({ type: KNOWLEDGE_LINK_RESOURCE, id: i.params.linkId, orgId: i.params.orgId })

/** Who the request acts for: the person of the session, or (SRC-1) of the API token, which the audit rows name. */
function knowledgeActor(ctx: RequestContext): KnowledgeActor {
  const p = ctx.principal
  if (p.kind !== 'api_token') {
    const a = actorOf(ctx)
    return { userId: a.userId, inApp: true, meta: a.meta }
  }
  return { userId: p.userId, tokenId: p.tokenId, ...(isServiceToken(p) ? { isServiceToken: true as const } : {}), meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) } }
}

/** SRC-1: whose rights the handler checks: the person's, or a service token's own. */
function callerOf(ctx: RequestContext): KnowledgeCaller {
  const caller = knowledgeCallerOf(ctx.principal)
  if (!caller) throw new ApiError('not_found')
  return caller
}

const examplesIn = (text: string) => coveredExamples(text, scanPersonalData(text))
const exampleList = (of: PersonalDataExamples) => PERSONAL_DATA_KINDS.flatMap((kind) => (of[kind]?.length ? [{ kind, values: of[kind] }] : []))

export function knowledgeHandlers(deps: AppDeps): Handlers<R> {
  const context = (ctx: RequestContext): KnowledgeContext => ({
    audit: deps.auditSink,
    config: deps.config.knowledge,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
    // DRD-14
    recordings: { enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_recordings', { orgId }), isReady: () => deps.knowledgeTranscriber.isReady() },
  })
  const retriever = knowledgeRetrieverOf(deps, 'rest')
  const checkSpecs = specsCheckOf(deps)
  // SPC-10's brief names the files linked to an item ("Reference files").
  registerKnowledgeBriefSection()

  // KB-3: New note makes a document of the Specs editor while specs.knowledge_documents is on
  const documentsOn = (orgId: string, userId: string) => deps.flags.isEnabled('specs.knowledge_documents', { orgId, userId })
  const clock = () => new Date(deps.now())

  /** SRC-6: what the caller may know of a source besides the files they may read. `at`: its place, or the source itself. */
  const sourceRights = async (ctx: RequestContext, orgId: string, at: { type: string; id: string; orgId: string }): Promise<SourceRights> => ({
    connects: (await authorize(ctx, 'knowledge.connect', { orgId })).allow,
    decides: (await authorize(ctx, 'knowledge.decide', { orgId, resource: at })).allow,
  })

  /** SRC-4.2: a source that was counted and not started yet is shown only to who may start it. */
  const shownSources = async (ctx: RequestContext, orgId: string, projectId: string | null) => {
    const place = projectId === null ? orgFiles({ params: { orgId } }) : projectFiles({ params: { orgId, projectId } })
    const may = await sourceRights(ctx, orgId, place)
    const { tx } = orgScope(ctx)
    const sources = await listSources(tx, projectId, may)
    // SRC-8: a source that is shared with other projects alone is not there for this person
    const closed = projectId === null && !may.connects ? await closedSources(tx) : new Set<string>()
    return {
      sources: may.connects ? sources : sources.filter((s) => s.state !== SOURCE_PREVIEW && !closed.has(s.id)),
      shared: projectId === null ? [] : await sourcesSharedWith(tx, projectId),
      ask: projectId === null ? null : await askOf(tx, projectId),
    }
  }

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

  // DSI-6: the examples of a decision are read from the file when a person opens it
  let converter: KnowledgeExtractor | null = null
  const extractor = () => (converter ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  const places = conversionPlaces(() => deps.config.knowledge.ingestConcurrency)
  const long = longFilesOf(deps)
  /** The most bytes that a file of a type may have in this organisation, as the storage takes it. */
  const mostBytes = (orgId: string) => (contentType: string) =>
    maxBytesOf(contentType, (type) => (isKnowledgeRecordingType(type) ? deps.config.knowledge.recordingMaxBytes : fileLimit({ config: deps.config.knowledge, long }, orgId, type)))

  // DRD-13: a locked file is converted here, by the instance that got its password
  const unlocker = createUnlocker({
    db: deps.db,
    log: deps.logger,
    now: deps.now,
    places,
    ingest: () => ({
      objects: deps.objects,
      extractor: extractor(),
      config: deps.config.knowledge,
      enabled: (orgId) => deps.flags.isEnabled('specs.knowledge', { orgId }),
      scans: { enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_scans', { orgId }), maxPages: deps.config.knowledge.ocrMaxPages },
      long,
      auditSink: deps.auditSink,
      metrics: { ingest: deps.metrics.knowledgeIngest, seconds: deps.metrics.knowledgeIngestSeconds, notes: deps.metrics.knowledgeReadingNotes },
    }),
  })
  deps.lifecycle.onShutdown('knowledge.passwords', () => unlocker.close())

  /** The upload routes: files a person adds, or (SRC-1, each with its `source`) a script's push. */
  const upload = async (ctx: RequestContext, orgId: string, projectId: string | null, body: KnowledgeUploadBody): Promise<KnowledgeUploadResult> => {
    const { tx } = orgScope(ctx)
    const actor = knowledgeActor(ctx)
    checkFiling(ctx, orgId, body.folderId)
    const pushed = body.files.flatMap((f) => (f.source ? [{ ...f, source: f.source }] : []))
    if (pushed.length === 0) {
      if (body.files.some((f) => (f.folderPath?.length ?? 0) > 0)) checkFiling(ctx, orgId, '')
      const out = await createUploads(tx, context(ctx), deps.objects, actor, projectId, body.files, { folderId: body.folderId ?? null, onlyChanged: body.onlyChanged === true })
      logAdded(ctx, projectId, out.files.filter((f) => !f.unchanged))
      return out
    }
    if (!deps.flags.isEnabled('specs.knowledge_sources', { orgId, userId: actor.userId })) {
      throw new ApiError('feature_disabled', 'Documents from a source are turned off for now.', { details: { flag: 'specs.knowledge_sources' } })
    }
    if (pushed.some((f) => (f.folderPath?.length ?? 0) > 0)) checkFiling(ctx, orgId, '')
    const out = await pushFiles(tx, context(ctx), deps.objects, actor, projectId, pushed, {
      now: deps.now(),
      folderId: body.folderId ?? null,
      filesPerHour: SOURCE_FILES_PER_HOUR * (deps.rateLimitStore.factor ?? 1),
    })
    logAdded(ctx, projectId, out.files.filter((f) => !f.unchanged))
    return out
  }

  return {
    'specs.knowledge.org.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { inProject } = query
        if (inProject && inProject !== 'every') {
          if (!(await authorize(ctx, 'knowledge.read', { orgId: params.orgId, resource: projectFiles({ params: { orgId: params.orgId, projectId: inProject } }) })).allow) throw new ApiError('not_found')
          traceProject(ctx, inProject)
        }
        return listFiles(orgScope(ctx).tx, null, query)
      },
    },

    'specs.knowledge.project.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: placeFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return listFiles(orgScope(ctx).tx, params.projectId, query)
      },
    },

    'specs.knowledge.org.upload': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: FILE_UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return upload(ctx, params.orgId, null, body)
      },
    },

    'specs.knowledge.project.upload': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeFiles },
      rateLimit: FILE_UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return upload(ctx, params.orgId, params.projectId, body)
      },
    },

    'specs.knowledge.org.checkFiles': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: CHECKS,
      audit: { none: 'it is a question: it changes nothing' },
      async handle(ctx, { params, body }) {
        checkFiling(ctx, params.orgId, body.folderId)
        return checkFiles(orgScope(ctx).tx, context(ctx), mostBytes(params.orgId), null, body)
      },
    },

    'specs.knowledge.org.added': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params: _params, query }) {
        return listAdded(orgScope(ctx).tx, null, knowledgeActor(ctx).userId, query.since)
      },
    },

    'specs.knowledge.org.createNote': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles, transaction: 'authz-only' },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const actor = knowledgeActor(ctx)
        checkFiling(ctx, params.orgId, body.folderId)
        const file = await createNote(deps.db, context(ctx), deps.objects, actor, { orgId: params.orgId, projectId: null, name: body.name, markdown: body.markdown, documents: documentsOn(params.orgId, actor.userId), now: clock, folderId: body.folderId ?? null, personalData: { person: ctx.principal.kind !== 'api_token', keep: body.keepPersonalData ?? null } })
        logAdded(ctx, null, [file])
        return { file }
      },
    },

    'specs.knowledge.project.checkFiles': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeFiles },
      rateLimit: CHECKS,
      audit: { none: 'it is a question: it changes nothing' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        checkFiling(ctx, params.orgId, body.folderId)
        return checkFiles(orgScope(ctx).tx, context(ctx), mostBytes(params.orgId), params.projectId, body)
      },
    },

    'specs.knowledge.project.added': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: placeFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return listAdded(orgScope(ctx).tx, params.projectId, knowledgeActor(ctx).userId, query.since)
      },
    },

    'specs.knowledge.project.createNote': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeFiles, transaction: 'authz-only' },
      rateLimit: UPLOADS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = knowledgeActor(ctx)
        checkFiling(ctx, params.orgId, body.folderId)
        const file = await createNote(deps.db, context(ctx), deps.objects, actor, { orgId: params.orgId, projectId: params.projectId, name: body.name, markdown: body.markdown, documents: documentsOn(params.orgId, actor.userId), now: clock, folderId: body.folderId ?? null, personalData: { person: ctx.principal.kind !== 'api_token', keep: body.keepPersonalData ?? null } })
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
        const { hits, notChecked } = await retriever.answer(orgScope(ctx).tx, { projectId: params.projectId, viewerId: callerOf(ctx), query: query.q, limit: query.limit })
        return { hits, ...(notChecked.length > 0 ? { notChecked } : {}) }
      },
    },

    'specs.knowledge.get': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return fileDetail(orgScope(ctx).tx, params.fileId, ctx.principal.kind === 'user' ? ctx.principal.userId : null)
      },
    },

    'specs.knowledge.personalData.get': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const file = await findFile(tx, params.fileId)
        const found = file && (await personalDataOf(tx, file))
        if (!found) throw new ApiError('not_found')
        return found
      },
    },

    'specs.knowledge.personalData.examples': {
      // Reads and converts the file for this answer; nothing of it is stored or logged.
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: EXAMPLES,
      audit: null,
      async handle(ctx, { params }) {
        const source = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const file = await findFile(tx, params.fileId)
            const found = file && (await personalDataOf(tx, file))
            if (!file || !found || found.state === 'refused') return null
            if (file.documentId) return { markdown: await noteMarkdown(tx, file.documentId) }
            const rows = await tx.named('knowledge.personal_data.examples_object')<{ objectId: string | null }>`
              select object_id as "objectId" from knowledge_versions where file_id = ${file.id} and version = ${file.currentVersion} and org_id = ${params.orgId} and (object_id is not null or original_ref is not null)`
            const [bytes] = rows
            return bytes ? { objectId: bytes.objectId, version: file.currentVersion, contentType: file.contentType as string, recognised: recognisedText(await pagesOf(tx, { fileId: file.id, version: file.currentVersion })), markdown: undefined } : null
          },
          { name: 'knowledge.personal_data.examples', files: fileReaderOf(ctx.principal) },
        )
        if (!source) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        if (source.markdown !== undefined) return { examples: exampleList(examplesIn(source.markdown)) }
        // DRD-5: the text of its scanned pages is stored, and an image has no other
        const recognised = examplesIn(source.recognised)
        if (isKnowledgeImageType(source.contentType)) return { examples: exampleList(recognised) }
        const release = await places.take()
        try {
          const at = { orgId: params.orgId, fileId: params.fileId, version: source.version, objectId: source.objectId }
          const bytes = await readOriginal(deps, deps.db, at, { maxBytes: storedLimit({ config: deps.config.knowledge, long }), timeoutMs: ANSWER_MS })
          const own = await extractor().examples(bytes, source.contentType)
          return { examples: exampleList(Object.fromEntries(PERSONAL_DATA_KINDS.map((kind) => [kind, [...new Set([...(own[kind] ?? []), ...(recognised[kind] ?? [])])].slice(0, 5)]))) }
        } catch (err) {
          // the dialog works without them: a file whose text cannot be read, or a converter that does not answer
          if (err instanceof ExtractError || err instanceof ExtractUnavailable || err instanceof OriginalAway) return { examples: exampleList(recognised) }
          throw err
        } finally {
          release()
        }
      },
    },

    'specs.knowledge.personalData.decide': {
      // Its own transaction: the bytes that go are deleted right after the commit, not when storage.delete runs.
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.personal_data_decided (kinds and counts) in the transaction of the decision' },
      async handle(ctx, { params, body }) {
        const actor = knowledgeActor(ctx)
        const done = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // the file may go (`deleteFile`)
            await lockKnowledge(tx)
            const file = await findFile(tx, params.fileId, { lock: true })
            if (!file) throw new ApiError('not_found')
            const { fileLeft, purge } = await decidePersonalData(tx, { objects: deps.objects, deleteFile }, file, body, { actor, audit: deps.auditSink, now: deps.now() })
            const now = fileLeft ? await findFile(tx, params.fileId) : null
            return { file: now && fileJson(now), purge }
          },
          { name: 'knowledge.personal_data.decide', userId: actor.userId, files: fileReaderOf(ctx.principal) },
        )
        for (const id of done.purge) await deps.objects.purge(params.orgId, id)
        ctx.log.info('Personal data of a knowledge file decided', { event: 'knowledge.personal_data_decided', file_id: params.fileId, version: body.version, decision: body.decision })
        return { file: done.file }
      },
    },

    'specs.knowledge.quotes': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const text = await knowledgeFilePassages(orgScope(ctx).tx, params.fileId)
        return { version: text?.version ?? null, ...quotePieces(text?.passages ?? [], { query: query.q, limit: KNOWLEDGE_QUOTES_MAX }) }
      },
    },
    'specs.knowledge.text': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => knowledgeText(orgScope(ctx).tx, params.fileId, query),
    },
    ...pictureHandlers(deps),
    ...pageHandlers(deps),
    ...recordingHandlers(deps, { context, actor: knowledgeActor }),
    ...privateHandlers(deps, { context }),
    ...treeHandlers(deps, { context, actor: knowledgeActor }),
    ...copyHandlers(deps),
    ...stateHandlers(deps),
    ...trustHandlers(deps),
    ...withdrawalHandlers(deps),
    ...validityHandlers(deps),
    ...ownerHandlers(deps),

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
          const there = await knowledgeActionsAt(tx, callerOf(ctx), body.projectId)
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
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        const { projectId, versions } = await deleteFile(orgScope(ctx).tx, params.fileId)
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

    'specs.knowledge.unlock': {
      // Its own transaction: the conversion with the password starts right after the commit, in this process.
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: PASSWORDS,
      audit: { none: 'writes specs.knowledge.password_entered (never the password) in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const actor = knowledgeActor(ctx)
        const file = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const locked = await findFile(tx, params.fileId, { lock: true })
            if (!locked) throw new ApiError('not_found')
            await beginUnlock(tx, locked, body.version, { actor, audit: deps.auditSink, now: deps.now() })
            return (await findFile(tx, params.fileId))!
          },
          { name: 'knowledge.password.begin', userId: actor.userId, files: fileReaderOf(ctx.principal) },
        )
        unlocker.start({ orgId: params.orgId, fileId: params.fileId, version: body.version }, body.password)
        return { file: fileJson(file) }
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
          { name: 'knowledge.download', files: fileReaderOf(ctx.principal) },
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
        const found = await deps.db.withOrg(params.orgId, (tx) => versionObject(tx, params.fileId, params.version), { name: 'knowledge.preview', files: fileReaderOf(ctx.principal) })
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
        const note = await deps.db.withOrg(params.orgId, (tx) => noteOfDocument(tx, actor, opened.documentId), { name: 'knowledge.documents.view', files: fileReaderOf(ctx.principal) })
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
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: placeFiles },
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
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeFiles },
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

    'specs.knowledge.completeUpload': {
      // SRC-1: what a token calls once it sent a version's bytes (`objects.complete` is a person's own upload in the app)
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile },
      rateLimit: WRITES,
      audit: { none: 'only queues storage.verify, as objects.complete does; the object is audited when that job decides' },
      async handle(ctx, { params }) {
        return { object: await completeVersion(orgScope(ctx).tx, deps.objects, params.fileId, params.version) }
      },
    },

    'specs.knowledge.org.sources.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return shownSources(ctx, params.orgId, null)
      },
    },

    'specs.knowledge.project.sources.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return shownSources(ctx, params.orgId, params.projectId)
      },
    },

    'specs.knowledge.org.sources.create': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: orgFiles },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { body }) {
        return { source: await createSource(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), null, body) }
      },
    },

    'specs.knowledge.project.sources.create': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: projectFiles },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return { source: await createSource(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.projectId, body) }
      },
    },

    'specs.knowledge.sources.update': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        let source = body.name === undefined ? null : await renameSource(tx, context(ctx), knowledgeActor(ctx), params.sourceId, { name: body.name })
        if (body.syncEveryMinutes !== undefined) source = await setSyncEvery(tx, context(ctx), knowledgeActor(ctx), params.sourceId, body.syncEveryMinutes, clock(), await sourceRights(ctx, params.orgId, oneSource({ params })))
        if (body.deleteAfterDays !== undefined) {
          // SRC-19: files go for good by this rule, so it is the place's Owners and Admins who set it, and no token
          if (!(await authorize(ctx, 'knowledge.decide', { orgId: params.orgId, resource: oneSource({ params }) })).allow) throw new ApiError('forbidden', 'Only an Owner or Admin sets whether files are deleted that are gone at the source.')
          source = await setDeleteAfter(tx, context(ctx), knowledgeActor(ctx), params.sourceId, body.deleteAfterDays, await sourceRights(ctx, params.orgId, oneSource({ params })))
        }
        if (body.trust !== undefined) {
          const may = await sourceRights(ctx, params.orgId, oneSource({ params }))
          source = await setSourceTrust(tx, context(ctx), knowledgeActor(ctx), params.sourceId, body.trust, may.connects === true, may)
        }
        return { source: source! }
      },
    },

    // SRC-5: Sync now
    'specs.knowledge.sources.sync': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params }) {
        const { source, started } = await askSync(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.sourceId, clock(), { may: await sourceRights(ctx, params.orgId, oneSource({ params })) })
        if (started) ctx.log.info('Knowledge sync asked for', { event: 'knowledge.sync_asked', source_id: params.sourceId, project_id: source.projectId, run_id: source.sync?.run?.id })
        return { source }
      },
    },

    // SRC-5: the originals without a copy, and Try the failed ones again
    'specs.knowledge.sources.notCopied': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        // SRC-6: the list has names of originals that nobody here may be allowed to open there
        const { tx } = orgScope(ctx)
        if (!(await authorize(ctx, 'knowledge.connect', { orgId: params.orgId })).allow && (await hasRestrictedReaders(tx, params.sourceId))) throw new ApiError('forbidden')
        return listNotCopied(tx, params.sourceId, query)
      },
    },

    'specs.knowledge.sources.retry': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params }) {
        const { source, started } = await askSync(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.sourceId, clock(), { failed: true, may: await sourceRights(ctx, params.orgId, oneSource({ params })) })
        if (started) ctx.log.info('Knowledge sync asked for', { event: 'knowledge.sync_asked', source_id: params.sourceId, project_id: source.projectId, run_id: source.sync?.run?.id, failed: true })
        return { source }
      },
    },

    // SRC-5: an Admin says whether many files that are gone at the source are withdrawn here
    'specs.knowledge.sources.withdrawal': {
      authz: { action: 'knowledge.decide', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        const { source, files } = await answerWithdrawal(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.sourceId, body, await sourceRights(ctx, params.orgId, oneSource({ params })))
        ctx.log.info('Knowledge withdrawal answered', { event: 'knowledge.withdrawal_answered', source_id: params.sourceId, project_id: source.projectId, answer: body.answer, files })
        return { source }
      },
    },

    'specs.knowledge.sources.delete': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, query }) {
        const mayDecide = async () => (await authorize(ctx, 'knowledge.decide', { orgId: params.orgId, resource: oneSource({ params }) })).allow
        await removeSource(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), mayDecide, params.sourceId, query, clock())
        return undefined
      },
    },

    'specs.knowledge.sources.seen': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        const out = await markSeen(orgScope(ctx).tx, context(ctx), knowledgeActor(ctx), params.sourceId, body.externalIds, clock())
        ctx.log.info('Knowledge source checked', { event: 'knowledge.source_checked', source_id: params.sourceId, project_id: out.source.projectId, seen: body.externalIds.length, withdrawn: out.withdrawn, returned: out.returned, unknown: out.unknown })
        return out
      },
    },

    'specs.knowledge.sources.deleteFile': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneSource },
      rateLimit: WRITES,
      audit: 'specs.knowledge.file_deleted',
      async handle(ctx, { params, query }) {
        const { fileId, projectId, versions } = await deleteSourceFile(orgScope(ctx).tx, params.sourceId, query.externalId)
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: fileId }
        ctx.audit.details = { project_id: projectId, versions }
        ctx.log.info('Knowledge file deleted', { event: 'knowledge.file_deleted', file_id: fileId, project_id: projectId, versions })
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
        const target = { type: 'work_item', id: item.id, projectId: item.projectId } as const
        return { links: await listLinks(tx, knowledgeActor(ctx).userId, target), notShared: await linksNotShared(tx, target) }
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
        const target = { type: 'document', id: params.documentId, projectId } as const
        return { links: await listLinks(tx, knowledgeActor(ctx).userId, target), notShared: await linksNotShared(tx, target) }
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
