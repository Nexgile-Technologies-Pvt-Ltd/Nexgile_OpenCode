/**
 * The routes of recorded meetings (DRD-14): the speakers of a transcript and their names, and the recording that is kept
 * beside it. Reading and downloading need `knowledge.read` on the file, naming and deleting `knowledge.manage`. They work
 * while `specs.knowledge_recordings` is off too: it stops new recordings, not what is there.
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { fileReaderOf } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { RequestContext } from '../../http/context.ts'
import { KNOWLEDGE_FILE_RESOURCE } from '../authz.ts'
import { requireFile, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { keptRecording } from './object-class.ts'
import { listSpeakers, nameSpeakers } from './speakers.ts'
import { recordingOf, releaseRecordings } from './store.ts'

type Routes = Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, `specs.knowledge.speakers.${'list' | 'name'}` | `specs.knowledge.recording.${'download' | 'delete'}`>

/** Each reads the whole transcript. */
const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const DOWNLOADS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }
/** A download link lives 5 minutes, as every other. */
const DOWNLOAD_SECONDS = 300

const oneFile = (i: { params: { orgId: string; fileId: string } }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: i.params.fileId, orgId: i.params.orgId })

export function recordingHandlers(deps: AppDeps, of: { context(ctx: RequestContext): KnowledgeContext; actor(ctx: RequestContext): KnowledgeActor }): Routes {
  return {
    'specs.knowledge.speakers.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => listSpeakers(deps.db, deps.objects, fileReaderOf(ctx.principal), params),
    },

    'specs.knowledge.speakers.name': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: 'writes specs.knowledge.speakers_named and file_added in the transaction of the change (never a name)' },
      async handle(ctx, { params, body }) {
        return { file: await nameSpeakers(deps.db, of.context(ctx), deps.objects, of.actor(ctx), { ...params, body }) }
      },
    },

    'specs.knowledge.recording.download': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: DOWNLOADS,
      audit: 'specs.knowledge.recording_downloaded',
      dynamicRedirect: { reason: "PLT-17's signed download URL of the recording's object, made by the objects service (never from input)" },
      async handle(ctx, { params }) {
        const found = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { currentVersion: version } = await requireFile(tx, params.fileId)
            const objectId = await keptRecording(tx, params.fileId, version)
            const object = objectId && (await deps.objects.find(tx, objectId))
            return object ? { object, version } : null
          },
          { name: 'knowledge.recording.download', files: fileReaderOf(ctx.principal) },
        )
        if (!found) throw new ApiError('not_found')
        const link = await deps.objects.signDownload(found.object, { expiresInSeconds: DOWNLOAD_SECONDS })
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        ctx.audit.details = { version: found.version, size_bytes: found.object.sizeBytes }
        return { location: link.url, allowOrigin: new URL(link.url).origin }
      },
    },

    'specs.knowledge.recording.delete': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: oneFile, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: 'specs.knowledge.recording_deleted',
      async handle(ctx, { params }) {
        const { version, objects } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { currentVersion } = await requireFile(tx, params.fileId, { lock: true })
            const recording = await recordingOf(tx, { fileId: params.fileId, version: currentVersion })
            if (!recording?.objectId) throw new ApiError('not_found')
            return { version: currentVersion, objects: await releaseRecordings(tx, deps.objects, params.fileId, currentVersion) }
          },
          { name: 'knowledge.recording.delete', files: fileReaderOf(ctx.principal) },
        )
        // the bytes go now, not when the job `storage.delete` runs
        for (const id of objects) await deps.objects.purge(params.orgId, id)
        ctx.audit.target = { org_id: params.orgId, knowledge_file_id: params.fileId }
        ctx.audit.details = { version, waited: false }
        return undefined
      },
    },
  }
}
