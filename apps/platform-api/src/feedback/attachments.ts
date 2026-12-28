/**
 * Files attached to feedback items (SAG-05 M2): screenshots, logs and PDFs, at most 5 an item and 10 MB each, as PLT-17
 * objects of the class `feedback_attachment` (object-class.ts); `feedback_attachments` says which item each belongs
 * to and whether it passed its checks (attachment-store.ts).
 *
 * POST /api/v1/orgs/:orgId/feedback/:itemId/attachments                          specs.feedback.addAttachment
 * POST /api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId/complete   specs.feedback.completeAttachment
 * GET  /api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId            specs.feedback.readAttachment
 *
 * Who may attach: whoever sent the item, within an hour of sending it (a member through the app, the person behind an
 * MCP client in the app, or the same PLT-14 token through the API), and anyone who may triage the project at any
 * time. Everyone else with a role on the project gets 403; anyone without one 404 (the resolver). The public form
 * takes no files.
 *
 * Upload. In one transaction: the item's row is locked (`for update`, so parallel uploads count one after another),
 * the item's count is taken (5 not refused: 422 `limit_reached`), PLT-17's `createUpload` signs the PUT (its 413, 415
 * and 402 pass through; OPS-16's `cloud.uploads` gates this route), and the row is written `uploading`. 60 uploads per
 * person an hour (a token counts as its owner), besides the write rule. After the PUT, the uploader completes the
 * upload (`specs.feedback.completeAttachment`, or PLT-17's `objects.complete` from the web app); storage.verify makes
 * the object `ready` and the class's `onReady` queues `feedback.attachments.inspect` in the same transaction.
 *
 * Inspection (`feedback.attachments.inspect`): reads the bytes outside any transaction and runs SPC-17's checks
 * (`inspectAttachment`: the bytes are the declared type, an image's size, no credential in a text file), then in one
 * transaction makes the attachment `ready` (with the audit row `feedback.attachment_added`) or `refused`, and deletes a
 * refused file. Safe to run twice.
 *
 * Read. 302 to PLT-17's signed URL (5 minutes) with `Cache-Control: private, no-store`; every type downloads with
 * `Content-Disposition: attachment` (PLT-17's signed links always say so; the item page shows images with `<img>`,
 * which ignores it), and nothing is served as HTML. 409 `object_not_ready` to the uploader while the file is checked,
 * 404 to anyone else then and to everyone once it was refused, 410 `gone` when the file is missing.
 *
 * Retention (`feedback.attachments.sweep`, daily, batches of 500): `uploading` older than 24 hours and `refused` older
 * than a day are deleted with their file; `feedback_attachment` objects without a row (an item or project deleted,
 * which takes the rows with it) are deleted after an hour. A ready file stays as long as its item. The rows of files that an
 * application's message announced (`upload_until`, BTN-1) hold no file before they are ready and stay with their item, which
 * says from them what did not arrive; they are left alone here (send.ts).
 *
 * Observability: `feedback_attachments_total{type}` (passed), `feedback_attachments_refused_total{reason}`; logs
 * `feedback.attachment_refused` (ids, reason, type, size) and `feedback.attachments_swept` (counts). Logs, metrics and
 * audit rows carry ids, type and size: never a file name or bytes.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { FEEDBACK_ATTACHMENT_LIMITS, type AttachmentRefusal, type FeedbackAttachmentUpload, type SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, MetricsRegistry } from '../observability/metrics.ts'
import { inspectAttachment, type InspectVerdict } from '../specs/attachment-inspect.ts'
import { traceProject } from '../specs/http.ts'
import { countItemAttachments, feedbackAttachmentJson, readFeedbackAttachment, type FeedbackAttachmentRow } from './attachment-store.ts'
import { feedbackActionsOn, feedbackItemResource } from './authz.ts'
import { ATTACHMENT_UPLOADS, FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_ATTACHMENT_CLASS, FEEDBACK_INSPECT_JOB, feedbackOwnerRef } from './object-class.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import { readItem, type ItemRow } from './store.ts'

export { FEEDBACK_INSPECT_JOB }
export const FEEDBACK_SWEEP_JOB = 'feedback.attachments.sweep'
export const FEEDBACK_SWEEP_EVERY_SECONDS = 86_400
/** Rows per query of the sweep. */
export const FEEDBACK_SWEEP_BATCH = 500
/** An attachment still `uploading` after this long was given up. */
export const UPLOADING_RETENTION_HOURS = 24
/** A refused attachment's row is kept this long (its file went when it was refused). */
export const REFUSED_RETENTION_DAYS = 1
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ── metrics ─────────────────────────────────────────────────────────────────

export interface FeedbackAttachmentMetrics {
  uploaded: Pick<Counter, 'inc'>
  refused: Pick<Counter, 'inc'>
}

const metricsByRegistry = new WeakMap<MetricsRegistry, FeedbackAttachmentMetrics>()

export function createFeedbackAttachmentMetrics(registry: MetricsRegistry): FeedbackAttachmentMetrics {
  let m = metricsByRegistry.get(registry)
  if (!m) {
    m = {
      uploaded: registry.counter('feedback_attachments_total', 'Files of feedback items that passed their checks, by content type (SAG-05).', ['type']),
      refused: registry.counter(
        'feedback_attachments_refused_total',
        'Files of feedback items refused, by reason (type_not_allowed, secret_in_attachment, image_too_large, upload_rejected, limit_reached; SAG-05).',
        ['reason'],
      ),
    }
    metricsByRegistry.set(registry, m)
  }
  return m
}

// ── who may attach ──────────────────────────────────────────────────────────

/** Who is uploading: the person (a token's owner for a token) and the token, if any. */
interface Uploader {
  userId: string
  tokenId: string | null
}

function uploaderOf(ctx: RequestContext): Uploader {
  const p = ctx.principal
  if (p.kind === 'user') return { userId: p.userId, tokenId: null }
  if (p.kind === 'api_token' && p.userId) return { userId: p.userId, tokenId: p.tokenId }
  throw new ApiError('forbidden')
}

/** Whether `uploader` sent the item: the same member or MCP client's person (in the app), or the same token. */
export function sentBy(item: Pick<ItemRow, 'submitter'>, uploader: Uploader): boolean {
  const s = item.submitter as { kind: string; userId?: string | null; tokenId?: string }
  if (uploader.tokenId) return s.kind === 'api_token' && s.tokenId === uploader.tokenId
  return (s.kind === 'member' || s.kind === 'mcp_client') && typeof s.userId === 'string' && s.userId === uploader.userId
}

/**
 * Throws unless `uploader` may attach files to the item now: its sender within the hour, or someone who may triage
 * (a person in the app; a token's `feedback:write` never triages).
 */
async function checkMayAttach(tx: OrgTx, item: ItemRow, uploader: Uploader, nowMs: number): Promise<void> {
  if (sentBy(item, uploader) && nowMs - new Date(item.createdAt).getTime() <= FEEDBACK_ATTACHMENT_LIMITS.submitterWindowHours * HOUR_MS) return
  if (!uploader.tokenId && (await feedbackActionsOn(tx, uploader.userId, item.projectId))?.has('feedback.triage')) return
  throw new ApiError(
    'forbidden',
    sentBy(item, uploader)
      ? `Files can be added to your own feedback for ${FEEDBACK_ATTACHMENT_LIMITS.submitterWindowHours} hour after sending it; after that, someone who triages the project can add them.`
      : 'Only whoever sent this feedback, or someone who triages the project, can add files to it.',
  )
}

// ── the inspection ──────────────────────────────────────────────────────────

export interface FeedbackAttachmentJobsEnv {
  db: Db
  objects: Pick<ObjectsService, 'read' | 'delete'>
  auditSink: AuditSink
  metrics: FeedbackAttachmentMetrics
}

/** The whole stream, or an error past `max` bytes (the object was verified at its declared size, at most the class limit). */
async function readAll(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > max) throw new Error('feedback.attachments.inspect: the object is larger than an attachment may be')
    chunks.push(chunk)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

function auditActorOf(a: Pick<FeedbackAttachmentRow, 'createdBy' | 'tokenId'>): { type: AuditActorType; id: string | null } {
  if (a.tokenId) return { type: 'api_token', id: a.tokenId }
  if (a.createdBy) return { type: 'user', id: a.createdBy }
  return { type: 'system', id: null }
}

/** The audit row of a file that passed its checks: ids, type and size, never its name. */
export async function attachmentAdded(
  tx: OrgTx,
  sink: AuditSink,
  a: Pick<FeedbackAttachmentRow, 'id' | 'projectId' | 'itemId' | 'contentType' | 'sizeBytes'> & Partial<Pick<FeedbackAttachmentRow, 'createdBy' | 'tokenId'>>,
): Promise<void> {
  await sink.record(
    {
      action: 'feedback.attachment_added',
      orgId: tx.orgId,
      actor: auditActorOf({ createdBy: a.createdBy ?? null, tokenId: a.tokenId ?? null }),
      target: { type: 'feedback_attachment', id: a.id },
      outcome: 'success',
      details: { project_id: a.projectId, item_id: a.itemId, content_type: a.contentType, size_bytes: a.sizeBytes },
      ip: null,
      userAgent: null,
      requestId: null,
    },
    tx,
  )
}

/** A file that did not pass its checks; a one-time address it came through is used up (BTN-1). */
export async function attachmentRefused(tx: OrgTx, id: string, reason: AttachmentRefusal, rule?: string): Promise<void> {
  await tx.named('feedback.attachments.refuse')`
    update feedback_attachments set status = 'refused', refuse_reason = ${reason}, refuse_rule = ${rule ? rule.slice(0, 100) : null}, upload_token_hash = null
    where id = ${id} and org_id = ${tx.orgId}`
}

export type FeedbackInspectOutcome = 'ready' | 'refused' | 'skipped'

/** `feedback.attachments.inspect` for one attachment (file comment). */
export async function inspectFeedbackAttachment(env: FeedbackAttachmentJobsEnv, log: Pick<Logger, 'info'>, orgId: string, attachmentId: string): Promise<FeedbackInspectOutcome> {
  const a = await env.db.withOrg(orgId, (tx) => readFeedbackAttachment(tx, attachmentId), { name: 'feedback.attachments.inspect.read' })
  if (!a || a.status !== 'uploading') return 'skipped'
  let verdict: InspectVerdict | { ok: false; reason: 'upload_rejected' }
  try {
    if (!a.objectId) throw new ApiError('not_found')
    verdict = inspectAttachment(await readAll(await env.objects.read(orgId, a.objectId), FEEDBACK_ATTACHMENT_LIMITS.maxBytes), a.contentType)
  } catch (err) {
    // the object went, or is going (deleted with its item, or swept): nothing to inspect. The job is queued in the
    // transaction that made the object ready, so an object that is not ready now is one being deleted.
    const gone = err instanceof ApiError && (err.code === 'not_found' || (err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'object_not_ready'))
    if (!gone) throw err
    verdict = { ok: false, reason: 'upload_rejected' }
  }
  const outcome = await env.db.withOrg(
    orgId,
    async (tx): Promise<FeedbackInspectOutcome> => {
      const cur = await readFeedbackAttachment(tx, attachmentId, { forUpdate: true })
      if (!cur || cur.status !== 'uploading') return 'skipped'
      if (verdict.ok) {
        await tx.named('feedback.attachments.ready')`
          update feedback_attachments set status = 'ready', width = ${verdict.width}, height = ${verdict.height}, ready_at = now()
          where id = ${attachmentId} and org_id = ${orgId}`
        await attachmentAdded(tx, env.auditSink, cur)
        return 'ready'
      }
      await attachmentRefused(tx, attachmentId, verdict.reason, 'rule' in verdict ? verdict.rule : undefined)
      if (cur.objectId) await env.objects.delete(tx, orgId, cur.objectId)
      return 'refused'
    },
    { name: 'feedback.attachments.inspect' },
  )
  if (outcome === 'ready') env.metrics.uploaded.inc({ type: a.contentType })
  if (outcome === 'refused' && !verdict.ok) {
    env.metrics.refused.inc({ reason: verdict.reason })
    log.info('Feedback attachment refused', {
      event: 'feedback.attachment_refused',
      org_id: orgId,
      project_id: a.projectId,
      item_id: a.itemId,
      attachment_id: a.id,
      reason: verdict.reason,
      ...('rule' in verdict && verdict.rule ? { rule: verdict.rule } : {}),
      content_type: a.contentType,
      size_bytes: a.sizeBytes,
    })
  }
  return outcome
}

// ── the sweep ───────────────────────────────────────────────────────────────

export interface FeedbackSweepCounts {
  /** `uploading` past 24 hours. */
  abandoned: number
  /** `refused` past a day. */
  refused: number
  /** `feedback_attachment` objects without a row. */
  objects: number
}

/** One run of `feedback.attachments.sweep` at `nowMs` (file comment). Each organisation's batch commits on its own. */
export async function sweepFeedbackAttachments(env: { db: Db; objects: Pick<ObjectsService, 'delete'> }, nowMs: number, opts: { batch?: number } = {}): Promise<FeedbackSweepCounts> {
  const batch = opts.batch ?? FEEDBACK_SWEEP_BATCH
  const uploadingCutoff = new Date(nowMs - UPLOADING_RETENTION_HOURS * HOUR_MS)
  const refusedCutoff = new Date(nowMs - REFUSED_RETENTION_DAYS * DAY_MS)
  const out: FeedbackSweepCounts = { abandoned: 0, refused: 0, objects: 0 }
  for (;;) {
    const due = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('feedback.attachments.sweep.due')<{ orgId: string; id: string; kind: 'abandoned' | 'refused' }>`
        (select org_id as "orgId", id, 'abandoned' as kind from feedback_attachments
         where status = 'uploading' and upload_until is null and created_at <= ${uploadingCutoff} order by created_at limit ${batch})
        union all
        (select org_id, id, 'refused' from feedback_attachments
         where status = 'refused' and upload_until is null and created_at <= ${refusedCutoff} order by created_at limit ${batch})`,
      { name: 'feedback.attachments.sweep.due' },
    )
    if (due.length === 0) break
    const byOrg = new Map<string, Array<{ id: string; kind: 'abandoned' | 'refused' }>>()
    for (const row of due) byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), { id: row.id, kind: row.kind }])
    let changed = 0
    for (const [orgId, rows] of byOrg) {
      const n = await env.db.withOrg(
        orgId,
        async (tx) => {
          const counts = { abandoned: 0, refused: 0 }
          for (const { id, kind } of rows) {
            const a = await readFeedbackAttachment(tx, id, { forUpdate: true })
            if (!a) continue
            // the condition again, in the organisation's transaction
            const stillDue = kind === 'abandoned' ? a.status === 'uploading' && a.createdAt <= uploadingCutoff : a.status === 'refused' && a.createdAt <= refusedCutoff
            if (!stillDue) continue
            if (a.objectId) await env.objects.delete(tx, orgId, a.objectId)
            await tx.named('feedback.attachments.sweep.delete')`delete from feedback_attachments where id = ${id} and org_id = ${orgId}`
            counts[kind]++
          }
          return counts
        },
        { name: 'feedback.attachments.sweep' },
      )
      out.abandoned += n.abandoned
      out.refused += n.refused
      changed += n.abandoned + n.refused
    }
    if (changed === 0) break
  }
  // objects of the class whose row went with its item or project (an hour's margin: a row and its object are made together)
  const objectsCutoff = new Date(nowMs - HOUR_MS)
  for (;;) {
    const orphans = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('feedback.attachments.sweep.objects')<{ orgId: string; id: string }>`
        select o.org_id as "orgId", o.id from objects o
        where o.class = ${FEEDBACK_ATTACHMENT_CLASS} and o.state in ('pending', 'verifying', 'ready') and o.created_at <= ${objectsCutoff}
          and not exists (select 1 from feedback_attachments a where a.object_id = o.id)
        order by o.created_at limit ${batch}`,
      { name: 'feedback.attachments.sweep.objects' },
    )
    if (orphans.length === 0) break
    let removed = 0
    const byOrg = new Map<string, string[]>()
    for (const o of orphans) byOrg.set(o.orgId, [...(byOrg.get(o.orgId) ?? []), o.id])
    for (const [orgId, ids] of byOrg) {
      removed += await env.db.withOrg(
        orgId,
        async (tx) => {
          let n = 0
          for (const id of ids) {
            const rows = await tx.named('feedback.attachments.sweep.object_row')<{ id: string }>`select id from feedback_attachments where object_id = ${id} and org_id = ${orgId}`
            if (rows.length > 0) continue
            await env.objects.delete(tx, orgId, id)
            n++
          }
          return n
        },
        { name: 'feedback.attachments.sweep.objects' },
      )
    }
    out.objects += removed
    if (removed === 0) break
  }
  return out
}

/** The worker's kinds: the inspection of each upload, and the daily sweep. */
export function registerFeedbackAttachmentJobs(registry: JobRegistry, env: () => Omit<FeedbackAttachmentJobsEnv, 'db'>): void {
  if (!registry.has(FEEDBACK_INSPECT_JOB)) {
    registry.register(FEEDBACK_INSPECT_JOB, {
      samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', attachmentId: '01a2273d-97a2-7000-9e62-918f72541c94' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const orgId = String(payload.orgId)
        const attachmentId = String(payload.attachmentId)
        if (!UUID.test(orgId) || !UUID.test(attachmentId)) throw new Error('feedback.attachments.inspect: the payload names no attachment')
        await inspectFeedbackAttachment({ ...env(), db: ctx.db }, ctx.log, orgId, attachmentId)
      },
    })
  }
  if (!registry.has(FEEDBACK_SWEEP_JOB)) {
    registry.register(FEEDBACK_SWEEP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: FEEDBACK_SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const counts = await sweepFeedbackAttachments({ db: ctx.db, objects: env().objects }, ctx.now().getTime())
        ctx.log.info('Feedback attachments swept', { event: 'feedback.attachments_swept', abandoned: counts.abandoned, refused: counts.refused, objects: counts.objects })
      },
    })
  }
}

// ── the routes ──────────────────────────────────────────────────────────────

/** The storage service's public origins, where the read route sends browsers. */
export function storageOriginsOf(config: AppDeps['config']): string[] {
  const out: string[] = []
  for (const value of [config.storage.publicEndpoint, config.storage.endpoint]) {
    if (!value) continue
    try {
      out.push(new URL(value).origin)
    } catch {
      // not a URL: the config refuses it at startup
    }
  }
  return out
}

/** The attachment of the item, or 404 (another item's, another organisation's, or not there). */
async function attachmentOfItem(tx: OrgTx, itemId: string, attachmentId: string, opts: { forUpdate?: boolean } = {}): Promise<FeedbackAttachmentRow> {
  const a = await readFeedbackAttachment(tx, attachmentId, opts)
  if (!a || a.itemId !== itemId) throw new ApiError('not_found')
  return a
}

type R = typeof SPECS_FEEDBACK_ROUTES
type AttachmentRoutes = 'specs.feedback.addAttachment' | 'specs.feedback.completeAttachment' | 'specs.feedback.readAttachment'

export function feedbackAttachmentHandlers(deps: AppDeps): Pick<Handlers<R>, AttachmentRoutes> {
  const metrics = () => createFeedbackAttachmentMetrics(deps.metrics.registry)
  return {
    'specs.feedback.addAttachment': {
      authz: { action: 'feedback.submit', orgFrom: 'params.orgId', resource: feedbackItemResource },
      rateLimit: [TRIAGE_WRITES, ATTACHMENT_UPLOADS],
      audit: { none: `${FEEDBACK_OWN_AUDIT}: feedback.attachment_added once the file passed its checks` },
      async handle(ctx, { params, body }): Promise<FeedbackAttachmentUpload> {
        const { tx } = orgScope(ctx)
        const uploader = uploaderOf(ctx)
        const item = await readItem(tx, params.itemId, { forUpdate: true })
        if (!item) throw new ApiError('not_found')
        traceProject(ctx, item.projectId)
        await checkMayAttach(tx, item, uploader, deps.now())
        if ((await countItemAttachments(tx, item.id)) >= FEEDBACK_ATTACHMENT_LIMITS.perItem) {
          metrics().refused.inc({ reason: 'limit_reached' })
          ctx.log.info('Feedback attachment refused', {
            event: 'feedback.attachment_refused',
            project_id: item.projectId,
            item_id: item.id,
            reason: 'limit_reached',
            content_type: body.contentType,
            size_bytes: body.sizeBytes,
          })
          throw new ApiError('limit_reached', `An item takes at most ${FEEDBACK_ATTACHMENT_LIMITS.perItem} files.`, {
            details: { limit: 'attachments_per_feedback_item', max: FEEDBACK_ATTACHMENT_LIMITS.perItem },
          })
        }
        const id = Bun.randomUUIDv7()
        const { object, upload } = await deps.objects.createUpload(tx, {
          orgId: tx.orgId,
          class: FEEDBACK_ATTACHMENT_CLASS,
          fileName: body.name,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          createdBy: uploader.userId,
          ownerRef: feedbackOwnerRef(item.id),
        })
        await tx.named('feedback.attachments.insert')`
          insert into feedback_attachments (id, org_id, item_id, name, content_type, size_bytes, sha256, object_id, status, created_by, token_id, created_at)
          values (${id}, ${tx.orgId}, ${item.id}, ${body.name}, ${object.contentType}, ${body.sizeBytes}, ${body.sha256}, ${object.id}, 'uploading',
                  ${uploader.userId}, ${uploader.tokenId}, ${new Date(deps.now())})`
        const row = (await readFeedbackAttachment(tx, id)) as FeedbackAttachmentRow
        return { attachment: feedbackAttachmentJson(row), upload, objectId: object.id }
      },
    },

    'specs.feedback.completeAttachment': {
      authz: { action: 'feedback.submit', orgFrom: 'params.orgId', resource: feedbackItemResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const uploader = uploaderOf(ctx)
        const a = await attachmentOfItem(tx, params.itemId, params.attachmentId, { forUpdate: true })
        // the uploader's own (the same token for an upload through the API); anyone else's is not found
        if (a.createdBy !== uploader.userId || a.tokenId !== uploader.tokenId) throw new ApiError('not_found')
        traceProject(ctx, a.projectId)
        if (a.status === 'uploading' && a.objectId) await deps.objects.complete(tx, a.objectId, uploader.userId)
        return { attachment: feedbackAttachmentJson(a) }
      },
    },

    'specs.feedback.readAttachment': {
      // a redirect decides in the binder's transaction and reads in its own
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackItemResource, transaction: 'authz-only' },
      rateLimit: FEEDBACK_READS,
      audit: null,
      redirectOrigins: storageOriginsOf,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const userId = ctx.principal.kind === 'user' ? ctx.principal.userId : null
        if (!userId) throw new ApiError('not_found')
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const a = await attachmentOfItem(tx, params.itemId, params.attachmentId)
            traceProject(ctx, a.projectId)
            if (a.status === 'refused' || (a.status !== 'ready' && a.createdBy !== userId)) throw new ApiError('not_found')
            if (a.status === 'uploading') throw new ApiError('conflict', 'The file is not uploaded and checked yet.', { details: { reason: 'object_not_ready' } })
            return a.objectId ? deps.objects.find(tx, a.objectId) : null
          },
          { userId, name: 'feedback.attachments.read' },
        )
        if (!object || object.state === 'deleting' || object.state === 'rejected') throw new ApiError('gone', 'This file is no longer available.')
        const link = await deps.objects.signDownload(object)
        return { location: link.url }
      },
    },
  }
}
