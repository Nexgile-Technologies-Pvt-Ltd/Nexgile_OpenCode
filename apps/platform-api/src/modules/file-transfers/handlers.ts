/**
 * WEB-14's file transfers: large files between a person's browser and their workspace's runner through object
 * storage (PLT-17), so neither the gateway nor this service holds a large body in memory on the public path.
 *
 * Public (`@nexgile/platform-client` schemas/file-transfers.ts):
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers               fileTransfers.create   the owner or an editor
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId   fileTransfers.get      the person who asked
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId/cancel   fileTransfers.cancel   the person who asked
 *
 * Runner (internal listener, PLT-15's session token; the workspace comes from the credential):
 * GET  /internal/v1/runner/file-transfers/:transferId/content?offset=<n>  an upload in `stored`: a piece of its bytes
 * POST /internal/v1/runner/file-transfers/:transferId/claimed             the upload is in the workspace: the object goes
 * POST /internal/v1/runner/file-transfers                                 a download for a member of the workspace
 * PUT  /internal/v1/runner/file-transfers/:transferId/parts/:partNumber   one part of the download, into storage
 * POST /internal/v1/runner/file-transfers/:transferId/complete            the parts joined: the download is `stored`
 *
 * No runner request carries more than `TRANSFER_PART_BYTES` (8 MiB) either way (internal/file-transfers.ts says why),
 * so this service holds at most a part per transfer in flight. Each part is checked on arrival: its number, its exact
 * length (every part but the last is `TRANSFER_PART_BYTES` long) and its SHA-256 (`X-Content-Sha256`).
 *
 * The create route (D11): the workspace's owner or an editor; a viewer gets 403 `forbidden`, anyone not on the
 * workspace's access list (an organisation admin too) and anyone outside the organisation 404. The workspace must be
 * `running` (409 `workspace_not_running`). Limits: 4 uploads in flight per person (`too_many_in_flight`), 60 per
 * workspace an hour (`workspace_hourly`), both 429 with `retryAfterSeconds`; OPS-16's `cloud.uploads` turns it off
 * (403 `feature_disabled`, the binder's flag gate). `Idempotency-Key` returns the same transfer and upload URL.
 *
 * Cancel: the person who asked ends an upload in `awaiting_upload` or `stored` (`failed`, its object deleted), which
 * frees its place in flight at once instead of after the hour; anyone else gets 404, a download 409
 * `transfer_not_cancellable`, an upload past both its own state. It takes the transfer's row, so a runner's claim
 * either lands first (the answer is `claimed`) or is refused after it (the runner removes what it wrote). Not behind
 * `cloud.uploads`: an upload begun before the switch went off can still be cancelled.
 *
 * Audit: `workspace.file_uploaded` (size, SHA-256) when the runner claims an upload, `workspace.file_downloaded`
 * (size) when a download is stored, both with the person as the actor. Logs `file_transfer_created`,
 * `file_transfer_claimed` and `file_transfer_failed` carry ids and reason codes only: never a file name, a path or a
 * signed URL.
 */
import { FILE_TRANSFERS_IN_FLIGHT_PER_PERSON, FILE_TRANSFERS_PER_WORKSPACE_HOUR, type FileTransferState, mayThere, type ROUTES, WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import {
  CONTENT_SHA256_HEADER,
  TRANSFER_CONTENT_TYPE,
  TRANSFER_PART_BYTES,
  TRANSFER_NAME_HEADER,
  TRANSFER_SIZE_HEADER,
  transferPartCount,
  transferPartLength,
} from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext, RunnerPrincipal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { placeFor } from '../runners/access.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { getWorkspace } from '../runners/store.ts'
import { bodyBytesMoved } from '../storage/body-gc.ts'
import { callerUserId } from '../storage/classes.ts'
import { MultipartIncompleteError, PartLengthError, sanitizeFileName } from '../storage/object-store.ts'
import type { ServerUploadRef } from '../storage/objects-service.ts'
import { createTransferMetrics } from './metrics.ts'
import {
  findTransfer,
  insertTransfer,
  lockRequester,
  markClaimed,
  markDownloadStored,
  markFailed,
  markUploadCancelled,
  returnUpload,
  takeUpload,
  uploadsInFlight,
  type TransferRow,
} from './store.ts'

type Routes = typeof ROUTES

/** How long a person at the in-flight limit is asked to wait before trying again. */
export const IN_FLIGHT_RETRY_SECONDS = 30

const CREATES_PER_PERSON: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 3600 }
const READS_PER_PERSON: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
/** At most one cancel per create is useful, so cancels get the creates' budget. */
const CANCELS_PER_PERSON: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 3600 }
const RUNNER_CALLS: RateLimitRule = { key: 'runner', limit: 120, windowSeconds: 60 }
/** Pieces and parts: 4 transfers each way at 50 MB/s is about 50 a second; the limit leaves room above that. */
const RUNNER_PIECES: RateLimitRule = { key: 'runner', limit: 6000, windowSeconds: 60 }
const RUNNER_CREATES: RateLimitRule = { key: 'runner', limit: 60, windowSeconds: 60 }

/** Every piece and part these routes move is counted toward the next full collection (storage/body-gc.ts says why). */
const moved = bodyBytesMoved

/** 409 `conflict` with a reason code (`workspace_not_running`, `transfer_not_ready`, …). */
const conflict = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

/** Why a transfer in `state` cannot be used for `want`, as a conflict reason. */
const stateReason = (state: FileTransferState): string =>
  state === 'awaiting_upload' ? 'transfer_not_ready' : state === 'stored' ? 'transfer_stored' : `transfer_${state}`

/** The runner that asks, for its workspace: the files of a thread on a machine of its own come and go through the people of the workspace (MCH-2). */
const homeOf = (ctx: RequestContext): RunnerPrincipal => {
  const p = runnerPrincipal(ctx)
  return { ...p, workspaceId: p.homeWorkspaceId }
}

export function fileTransferHandlers(deps: AppDeps): {
  'fileTransfers.create': HandlerDef<Routes['fileTransfers.create']>
  'fileTransfers.get': HandlerDef<Routes['fileTransfers.get']>
  'fileTransfers.cancel': HandlerDef<Routes['fileTransfers.cancel']>
  'runner.fileTransfers.content': HandlerDef<Routes['runner.fileTransfers.content']>
  'runner.fileTransfers.claimed': HandlerDef<Routes['runner.fileTransfers.claimed']>
  'runner.fileTransfers.create': HandlerDef<Routes['runner.fileTransfers.create']>
  'runner.fileTransfers.upload': HandlerDef<Routes['runner.fileTransfers.upload']>
  'runner.fileTransfers.complete': HandlerDef<Routes['runner.fileTransfers.complete']>
} {
  const metrics = createTransferMetrics(deps.metrics.registry)
  const objects = () => deps.objects
  const now = () => new Date(deps.now())

  const rateLimited = (route: string, reason: string, retryAfter: number) => {
    deps.metrics.rateLimitRefusals.inc({ route })
    return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter, reason } })
  }

  const failed = (ctx: RequestContext, direction: 'upload' | 'download', reason: string, ids: { transfer_id?: string; workspace_id: string; org_id: string }) => {
    metrics.transfers.inc({ direction, outcome: `failed_${reason}` })
    ctx.log.warn('File transfer failed', { event: 'file_transfer_failed', direction, reason, ...ids })
  }

  /** The runner's transfer of its own workspace, or 404 (another workspace's, or none). */
  const runnerTransfer = async (tx: OrgTx, p: RunnerPrincipal, id: string, direction: 'upload' | 'download', forUpdate = false): Promise<TransferRow> => {
    const t = await findTransfer(tx, id, p.workspaceId, { forUpdate })
    if (!t || t.direction !== direction) throw new ApiError('not_found')
    return t
  }

  /** The multipart upload of a download in `awaiting_upload`. */
  const uploadRef = (orgId: string, t: TransferRow): ServerUploadRef => ({ orgId, class: 'workspace_download', objectId: t.uploadObjectId as string, uploadId: t.uploadId as string })

  return {
    'fileTransfers.create': {
      // Any member reaches the handler; the place in the workspace (D11) is checked there, on the same transaction.
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: CREATES_PER_PERSON,
      audit: { none: 'creating a transfer stores nothing yet: the upload is audited as object.uploaded when storage.verify passes it and as workspace.file_uploaded when the runner writes it into the workspace' },
      async handle(ctx, { params, body }) {
        const started = performance.now()
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('unauthenticated')
        const tx = orgScope(ctx).tx
        const target = { workspace_id: params.workspaceId }
        const ws = await getWorkspace(tx, params.workspaceId)
        if (!ws || ws.state === 'deleted' || ws.state === 'deleting' || ws.desiredState === 'deleted') throw new ApiError('not_found')
        const place = await placeFor(tx, params.workspaceId, userId)
        // Not on the access list (an organisation admin who was not added too): the workspace is not theirs to see.
        if (!place) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
        if (!mayThere(place, 'cowork.files.change') && !mayThere(place, 'cowork.threads.start')) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Viewers cannot add files to this workspace.' })
        if (body.sizeBytes > WORKSPACE_UPLOAD_MAX_BYTES) {
          metrics.transfers.inc({ direction: 'upload', outcome: 'refused_too_large' })
          throw new ApiError('payload_too_large', `A file can be at most ${WORKSPACE_UPLOAD_MAX_BYTES} bytes.`, { details: { maxBytes: WORKSPACE_UPLOAD_MAX_BYTES } })
        }
        if (ws.state !== 'running') {
          metrics.transfers.inc({ direction: 'upload', outcome: 'refused_workspace_not_running' })
          throw conflict('workspace_not_running', 'Start the workspace first.', { state: ws.state })
        }
        const at = now()
        await lockRequester(tx, userId)
        if ((await uploadsInFlight(tx, userId, at)) >= FILE_TRANSFERS_IN_FLIGHT_PER_PERSON) {
          metrics.transfers.inc({ direction: 'upload', outcome: 'refused_too_many_in_flight' })
          throw rateLimited(ctx.route.id, 'too_many_in_flight', IN_FLIGHT_RETRY_SECONDS)
        }
        const hourly = await deps.rateLimitStore.hit(`file_transfers.create:${params.workspaceId}`, FILE_TRANSFERS_PER_WORKSPACE_HOUR, 3600)
        if (!hourly.allowed) {
          metrics.transfers.inc({ direction: 'upload', outcome: 'refused_workspace_hourly' })
          throw rateLimited(ctx.route.id, 'workspace_hourly', Math.max(1, Math.ceil((hourly.resetAt - deps.now()) / 1000)))
        }
        const id = Bun.randomUUIDv7()
        const { object, upload } = await objects().createUpload(tx, {
          orgId: tx.orgId,
          class: 'workspace_upload',
          fileName: body.fileName,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          createdBy: userId,
          workspaceId: params.workspaceId,
          ownerRef: `file_transfer:${id}`,
        })
        const transfer = await insertTransfer(tx, {
          id,
          workspaceId: params.workspaceId,
          direction: 'upload',
          objectId: object.id,
          requestedBy: userId,
          fileName: sanitizeFileName(body.fileName),
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          createdAt: at,
        })
        metrics.transfers.inc({ direction: 'upload', outcome: 'created' })
        metrics.phaseSeconds.observe({ direction: 'upload', phase: 'create' }, (performance.now() - started) / 1000)
        ctx.log.info('File transfer created', { event: 'file_transfer_created', direction: 'upload', transfer_id: id, workspace_id: params.workspaceId, org_id: tx.orgId, object_id: object.id })
        return { transfer: { id: transfer.id, state: transfer.state }, objectId: object.id, upload }
      },
    },

    'fileTransfers.get': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: READS_PER_PERSON,
      audit: null,
      async handle(ctx, { params }) {
        const userId = callerUserId(ctx)
        const tx = orgScope(ctx).tx
        const t = await findTransfer(tx, params.transferId, params.workspaceId)
        if (!t || !userId || t.requestedBy !== userId) throw new ApiError('not_found')
        let state = t.state
        // An upload whose object storage.verify rejected (or that is gone before it was stored) has failed.
        if (state === 'awaiting_upload' && t.direction === 'upload') {
          const object = t.objectId ? await objects().find(tx, t.objectId) : null
          if (!object || object.state === 'rejected' || object.state === 'deleting') state = 'failed'
        }
        return { id: t.id, direction: t.direction, state, objectId: t.objectId, fileName: t.fileName, sizeBytes: t.sizeBytes, workspacePath: t.workspacePath }
      },
    },

    'fileTransfers.cancel': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: CANCELS_PER_PERSON,
      audit: { none: 'a cancelled upload never reached the workspace; deleting its object is audited as object.deleted in the same transaction' },
      async handle(ctx, { params }) {
        const userId = callerUserId(ctx)
        const tx = orgScope(ctx).tx
        const t = await findTransfer(tx, params.transferId, params.workspaceId, { forUpdate: true })
        if (!t || !userId || t.requestedBy !== userId) throw new ApiError('not_found')
        if (t.direction !== 'upload') throw conflict('transfer_not_cancellable', 'A download cannot be cancelled.', { state: t.state })
        const cancelled = await markUploadCancelled(tx, t.id, now())
        if (!cancelled) return { id: t.id, state: t.state }
        if (t.objectId) await objects().delete(tx, tx.orgId, t.objectId)
        metrics.transfers.inc({ direction: 'upload', outcome: 'cancelled' })
        ctx.log.info('File transfer cancelled', { event: 'file_transfer_cancelled', direction: 'upload', transfer_id: t.id, workspace_id: params.workspaceId, org_id: tx.orgId, was: t.state })
        return { id: t.id, state: cancelled.state }
      },
    },

    'runner.fileTransfers.content': {
      authz: runnerRoute,
      rateLimit: RUNNER_PIECES,
      audit: null,
      async handle(ctx, { params, query }) {
        const started = performance.now()
        const p = homeOf(ctx)
        const t = await deps.db.withOrg(p.orgId, (tx) => runnerTransfer(tx, p, params.transferId, 'upload'), { name: 'file_transfers.content' })
        if (t.state !== 'stored' || !t.objectId || !t.sha256) {
          failed(ctx, 'upload', stateReason(t.state), { transfer_id: t.id, workspace_id: p.workspaceId, org_id: p.orgId })
          throw conflict(stateReason(t.state), 'The upload is not ready to import.', { state: t.state })
        }
        if (query.offset > t.sizeBytes || (query.offset === t.sizeBytes && t.sizeBytes > 0)) {
          throw new ApiError('bad_request', 'The offset is past the end of the file.', { details: { reason: 'offset_out_of_range', sizeBytes: t.sizeBytes } })
        }
        const length = Math.min(TRANSFER_PART_BYTES, t.sizeBytes - query.offset)
        const body = length > 0 ? await objects().read(p.orgId, t.objectId, { range: { offset: query.offset, length } }) : new Response(new Uint8Array(0)).body!
        ctx.responseHeaders.set('Content-Length', String(length))
        ctx.responseHeaders.set(TRANSFER_SIZE_HEADER, String(t.sizeBytes))
        ctx.responseHeaders.set(CONTENT_SHA256_HEADER, t.sha256)
        ctx.responseHeaders.set(TRANSFER_NAME_HEADER, encodeURIComponent(t.fileName.toWellFormed()))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (query.offset === 0) metrics.phaseSeconds.observe({ direction: 'upload', phase: 'content' }, (performance.now() - started) / 1000)
        moved(length)
        return { body, contentType: TRANSFER_CONTENT_TYPE }
      },
    },

    'runner.fileTransfers.claimed': {
      authz: runnerRoute,
      rateLimit: RUNNER_CALLS,
      audit: { none: 'the handler writes workspace.file_uploaded, with the person as the actor, in the transaction that claims the transfer' },
      async handle(ctx, { params, body }) {
        const started = performance.now()
        const p = homeOf(ctx)
        const at = now()
        const claimed = await deps.db.withOrg(
          p.orgId,
          async (tx) => {
            const t = await runnerTransfer(tx, p, params.transferId, 'upload', true)
            // The same claim again (an answer lost on the way back) answers the same.
            if (t.state === 'claimed' && t.workspacePath === body.workspacePath && t.sha256 === body.sha256) return { row: t, again: true }
            if (t.state !== 'stored' || !t.objectId) throw conflict(stateReason(t.state), 'The upload cannot be claimed in this state.', { state: t.state })
            if (t.sha256 !== body.sha256) {
              failed(ctx, 'upload', 'checksum_mismatch', { transfer_id: t.id, workspace_id: p.workspaceId, org_id: p.orgId })
              throw new ApiError('checksum_mismatch', 'The file the runner wrote has another SHA-256 than the upload.')
            }
            const row = await markClaimed(tx, t.id, body.workspacePath, at)
            await objects().delete(tx, p.orgId, t.objectId)
            await deps.auditSink.record(
              {
                action: 'workspace.file_uploaded',
                orgId: p.orgId,
                actor: { type: 'user', id: t.requestedBy },
                target: { type: 'workspace', id: p.workspaceId },
                outcome: 'success',
                details: { transfer_id: t.id, size_bytes: t.sizeBytes, sha256: t.sha256 },
                requestId: ctx.requestId,
              },
              tx,
            )
            return { row, again: false }
          },
          { name: 'file_transfers.claim' },
        )
        if (!claimed.again) {
          const t = claimed.row
          metrics.transfers.inc({ direction: 'upload', outcome: 'claimed' })
          metrics.bytes.inc({ direction: 'upload' }, t.sizeBytes)
          metrics.phaseSeconds.observe({ direction: 'upload', phase: 'claim' }, (performance.now() - started) / 1000)
          metrics.phaseSeconds.observe({ direction: 'upload', phase: 'total' }, Math.max(0, at.getTime() - t.createdAt.getTime()) / 1000)
          ctx.log.info('File transfer claimed', { event: 'file_transfer_claimed', direction: 'upload', transfer_id: t.id, workspace_id: p.workspaceId, org_id: p.orgId })
        }
        return { id: claimed.row.id, state: 'claimed' as const }
      },
    },

    'runner.fileTransfers.create': {
      authz: runnerRoute,
      rateLimit: RUNNER_CREATES,
      audit: { none: 'creating a download stores nothing yet: it is audited as workspace.file_downloaded once its bytes are stored' },
      async handle(ctx, { body }) {
        const p = homeOf(ctx)
        if (body.sizeBytes > WORKSPACE_DOWNLOAD_MAX_BYTES) {
          metrics.transfers.inc({ direction: 'download', outcome: 'refused_too_large' })
          throw new ApiError('payload_too_large', `A download can be at most ${WORKSPACE_DOWNLOAD_MAX_BYTES} bytes.`, { details: { maxBytes: WORKSPACE_DOWNLOAD_MAX_BYTES } })
        }
        const id = Bun.randomUUIDv7()
        // Any D11 role: a viewer may download what they can read.
        const member = await deps.db.withOrg(p.orgId, (tx) => placeFor(tx, p.workspaceId, body.requestedBy), { name: 'file_transfers.create_download_role' })
        if (!member) throw new ApiError('forbidden', "This person is not on the workspace's access list.")
        const upload = await objects().beginServerUpload({ orgId: p.orgId, class: 'workspace_download', contentType: TRANSFER_CONTENT_TYPE })
        try {
          await deps.db.withOrg(
            p.orgId,
            (tx) =>
              insertTransfer(tx, {
                id,
                workspaceId: p.workspaceId,
                direction: 'download',
                objectId: null,
                requestedBy: body.requestedBy,
                fileName: sanitizeFileName(body.fileName),
                sizeBytes: body.sizeBytes,
                sha256: null,
                upload: { objectId: upload.objectId, uploadId: upload.uploadId },
                createdAt: now(),
              }),
            { name: 'file_transfers.create_download' },
          )
        } catch (err) {
          await objects().abortServerUpload(upload).catch(() => {})
          throw err
        }
        metrics.transfers.inc({ direction: 'download', outcome: 'created' })
        ctx.log.info('File transfer created', { event: 'file_transfer_created', direction: 'download', transfer_id: id, workspace_id: p.workspaceId, org_id: p.orgId })
        return { id, partBytes: TRANSFER_PART_BYTES, partCount: transferPartCount(body.sizeBytes) }
      },
    },

    'runner.fileTransfers.upload': {
      authz: runnerRoute,
      rateLimit: RUNNER_PIECES,
      audit: { none: 'a part stores nothing visible: the download is audited as workspace.file_downloaded when complete joins its parts' },
      async handle(ctx, { params, bodyStream }) {
        const p = homeOf(ctx)
        const t = await deps.db.withOrg(p.orgId, (tx) => runnerTransfer(tx, p, params.transferId, 'download'), { name: 'file_transfers.part_read' })
        if (t.state !== 'awaiting_upload') throw conflict(stateReason(t.state), 'This download already has its bytes.', { state: t.state })
        if (!t.uploadId || !t.uploadObjectId) throw conflict('transfer_completing', 'The parts of this download are being joined.')
        const count = transferPartCount(t.sizeBytes)
        if (params.partNumber > count) {
          throw new ApiError('bad_request', `This download has ${count} parts.`, { details: { reason: 'part_out_of_range', partCount: count } })
        }
        const expected = transferPartLength(t.sizeBytes, params.partNumber)
        const ids = { transfer_id: t.id, workspace_id: p.workspaceId, org_id: p.orgId }
        const declaredSha = (ctx.headers.get(CONTENT_SHA256_HEADER) ?? '').toLowerCase()
        if (!/^[0-9a-f]{64}$/.test(declaredSha)) {
          throw new ApiError('bad_request', `A part carries its SHA-256 in ${CONTENT_SHA256_HEADER}.`, { details: { reason: 'part_sha256_missing' } })
        }
        const partSize = () => new ApiError('bad_request', `Part ${params.partNumber} is ${expected} bytes long.`, { details: { reason: 'part_size', expectedBytes: expected } })
        // The length is known before the body is read: every part but the last is TRANSFER_PART_BYTES long. Without
        // Content-Length (a chunked body), the store counts the bytes as they come.
        const declaredLength = ctx.headers.get('content-length')
        if (declaredLength !== null && declaredLength !== String(expected)) {
          failed(ctx, 'download', 'part_size', ids)
          throw partSize()
        }
        // The part goes to storage as it arrives (no copy of it is held here), hashed on the way.
        const hash = createHash('sha256')
        let got = 0
        const hashed = (bodyStream ?? new Response(new Uint8Array(0)).body!).pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              hash.update(chunk)
              got += chunk.byteLength
              controller.enqueue(chunk)
            },
          }),
        )
        const ref = uploadRef(p.orgId, t)
        try {
          await objects().putServerPart(ref, params.partNumber, hashed, expected)
        } catch (err) {
          if (err instanceof MultipartIncompleteError) throw conflict('transfer_upload_gone', 'The parts of this download are gone; start it again.')
          if (err instanceof PartLengthError) {
            failed(ctx, 'download', 'part_size', ids)
            throw partSize()
          }
          throw err
        }
        if (hash.digest('hex') !== declaredSha) {
          // The part is stored with bytes the runner did not mean: the download cannot be trusted, so it ends here.
          await deps.db.withOrg(p.orgId, (tx) => markFailed(tx, t.id, now()), { name: 'file_transfers.part_failed' })
          await objects().abortServerUpload(ref).catch(() => {})
          failed(ctx, 'download', 'part_checksum_mismatch', ids)
          throw new ApiError('checksum_mismatch', `Part ${params.partNumber} has another SHA-256 than ${CONTENT_SHA256_HEADER} says; start the download again.`)
        }
        moved(got)
        return { partNumber: params.partNumber, sizeBytes: got }
      },
    },

    'runner.fileTransfers.complete': {
      authz: runnerRoute,
      rateLimit: RUNNER_CALLS,
      audit: { none: 'the handler writes workspace.file_downloaded, with the person as the actor, in the transaction that adds the object' },
      async handle(ctx, { params, body }) {
        const started = performance.now()
        const p = homeOf(ctx)
        const ids = { transfer_id: params.transferId, workspace_id: p.workspaceId, org_id: p.orgId }
        const t = await deps.db.withOrg(p.orgId, (tx) => runnerTransfer(tx, p, params.transferId, 'download'), { name: 'file_transfers.complete_read' })
        // The same complete again (an answer lost on the way back) answers the same.
        if (t.state === 'stored' && t.objectId && t.sha256 === body.sha256) return { id: t.id, objectId: t.objectId, state: 'stored' as const }
        if (t.state !== 'awaiting_upload') throw conflict(stateReason(t.state), 'This download cannot be completed in this state.', { state: t.state })
        if (!t.uploadId || !t.uploadObjectId) throw conflict('transfer_completing', 'The parts of this download are being joined.')
        const ref = uploadRef(p.orgId, t)
        if (!(await deps.db.withOrg(p.orgId, (tx) => takeUpload(tx, t.id, ref.uploadId), { name: 'file_transfers.complete_take' }))) {
          throw conflict('transfer_completing', 'The parts of this download are being joined.')
        }
        const partCount = transferPartCount(t.sizeBytes)
        let object
        try {
          object = await objects().finishServerUpload(
            {
              ...ref,
              partCount,
              sizeBytes: t.sizeBytes,
              sha256: body.sha256,
              fileName: t.fileName,
              contentType: TRANSFER_CONTENT_TYPE,
              createdBy: t.requestedBy,
              ownerRef: `file_transfer:${t.id}`,
              workspaceId: p.workspaceId,
            },
            async (tx, row) => {
              const stored = await markDownloadStored(tx, t.id, row.id, body.sha256, now())
              if (!stored) throw conflict('transfer_stored', 'This download already has its bytes.')
              await deps.auditSink.record(
                {
                  action: 'workspace.file_downloaded',
                  orgId: p.orgId,
                  actor: { type: 'user', id: t.requestedBy },
                  target: { type: 'workspace', id: p.workspaceId },
                  outcome: 'success',
                  details: { transfer_id: t.id, size_bytes: row.sizeBytes },
                  requestId: ctx.requestId,
                },
                tx,
              )
            },
          )
        } catch (err) {
          if (err instanceof MultipartIncompleteError && err.reason !== 'upload_gone') {
            // A part is missing: nothing was joined, so the runner can send it and complete again.
            await deps.db.withOrg(p.orgId, (tx) => returnUpload(tx, t.id, ref.uploadId), { name: 'file_transfers.complete_return' })
            failed(ctx, 'download', err.reason, ids)
            throw conflict('parts_missing', 'Send every part before completing the download.', { partCount })
          }
          // Anything else: the parts (or the joined object) are gone, so the download cannot finish.
          await deps.db.withOrg(p.orgId, (tx) => markFailed(tx, t.id, now()), { name: 'file_transfers.complete_failed' })
          await objects().abortServerUpload(ref).catch(() => {})
          failed(ctx, 'download', err instanceof MultipartIncompleteError ? 'upload_gone' : 'store_failed', ids)
          throw err instanceof MultipartIncompleteError ? conflict('transfer_upload_gone', 'The parts of this download are gone; start it again.') : err
        }
        metrics.transfers.inc({ direction: 'download', outcome: 'stored' })
        metrics.bytes.inc({ direction: 'download' }, object.sizeBytes)
        metrics.phaseSeconds.observe({ direction: 'download', phase: 'store' }, (performance.now() - started) / 1000)
        metrics.phaseSeconds.observe({ direction: 'download', phase: 'total' }, Math.max(0, now().getTime() - t.createdAt.getTime()) / 1000)
        ctx.log.info('File transfer stored', { event: 'file_transfer_stored', direction: 'download', ...ids, object_id: object.id })
        return { id: t.id, objectId: object.id, state: 'stored' as const }
      },
    },
  }
}
