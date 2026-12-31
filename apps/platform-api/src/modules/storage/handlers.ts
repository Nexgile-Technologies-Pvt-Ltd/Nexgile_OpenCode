/**
 * The object routes (PLT-17 step 7). Consumers create uploads through their own routes (each with its own permission
 * rule); these routes finish an upload, describe an object and sign its download link, each under the object class's
 * `canRead` (the creator for `complete`). Anyone the rule does not admit gets 404, as a member of another
 * organisation does, so an answer never tells whether an object exists.
 *
 * POST /api/v1/orgs/:orgId/objects/:objectId/complete       60 a minute per person, Idempotency-Key supported
 * GET  /api/v1/orgs/:orgId/objects/:objectId/parts          120 a minute per person
 * PUT  /api/v1/orgs/:orgId/objects/:objectId/parts/:part    600 a minute per person: parts of 8 MiB, streamed into storage
 * GET  /api/v1/orgs/:orgId/objects/:objectId                120 a minute per person
 * GET  /api/v1/orgs/:orgId/objects/:objectId/download-url   60 a minute per person
 * GET  /api/v1/me/objects/:objectId/download-url            60 a minute per person (a personal export's owner)
 * GET  /api/v1/orgs/:orgId/storage/usage                    owners and admins (usage.read), 60 a minute per person
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { requireAll } from '../address-lists/pages.ts'
import { callerUserId, type ObjectRow, type ObjectState } from './classes.ts'
import { COUNTED_STATES, namesLiteral } from './quota.ts'

type Routes = typeof ROUTES

const COMPLETE_PER_PERSON: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const GET_PER_PERSON: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Parts of 8 MiB each: a file of 500 MB has 63 of them. */
const PARTS_PER_PERSON: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const LINK_PER_PERSON: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const USAGE_PER_PERSON: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

export function storageHandlers(deps: AppDeps): {
  'objects.complete': HandlerDef<Routes['objects.complete']>
  'objects.completeMany': HandlerDef<Routes['objects.completeMany']>
  'objects.parts': HandlerDef<Routes['objects.parts']>
  'objects.part': HandlerDef<Routes['objects.part']>
  'objects.get': HandlerDef<Routes['objects.get']>
  'objects.downloadUrl': HandlerDef<Routes['objects.downloadUrl']>
  'me.objects.downloadUrl': HandlerDef<Routes['me.objects.downloadUrl']>
  'storage.usage': HandlerDef<Routes['storage.usage']>
} {
  const objects = () => deps.objects

  /** The object if the class's read rule admits the caller; 404 otherwise (also for a class this process lacks). */
  const readable = async (ctx: RequestContext, object: ObjectRow | null): Promise<ObjectRow> => {
    const spec = object ? objects().classes[object.class] : undefined
    if (!object || !spec || !(await spec.canRead(ctx, object))) throw new ApiError('not_found')
    return object
  }

  const auditLink = async (ctx: RequestContext, object: ObjectRow) => {
    // Only exports: ordinary downloads would flood the log (PLT-17 step 13).
    if (object.class !== 'export' && object.class !== 'personal_export') return
    const userId = callerUserId(ctx)
    await deps.auditSink.record(
      {
        action: 'object.download_url_issued',
        orgId: object.orgId,
        actor: userId ? { type: 'user', id: userId } : { type: 'anonymous', id: null },
        target: { type: 'object', id: object.id },
        outcome: 'success',
        details: { class: object.class },
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      },
      ctx.org?.tx,
    )
  }

  return {
    'objects.complete': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: COMPLETE_PER_PERSON,
      audit: { none: 'complete only queues storage.verify; the object is audited as object.uploaded or object.rejected when that job decides' },
      async handle(ctx, input) {
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('not_found')
        const object = await objects().complete(orgScope(ctx).tx, input.params.objectId, userId)
        return { object }
      },
    },

    'objects.completeMany': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: COMPLETE_PER_PERSON,
      audit: { none: 'as objects.complete: storage.verify audits each object when it decides' },
      async handle(ctx, { body }) {
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('not_found')
        const states = new Map<string, { id: string; state: ObjectState }>()
        // in one order, so that two requests with the same uploads never wait for each other
        for (const id of [...new Set(body.objectIds)].sort()) {
          const done = await objects().complete(orgScope(ctx).tx, id, userId).catch((err: unknown) => {
            if (err instanceof ApiError && err.code === 'not_found') return null
            // one of which a part is missing does not hold up the others
            if (err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === 'parts_missing') return { id, state: 'pending' as const }
            throw err
          })
          if (done) states.set(id, { id, state: done.state })
        }
        if (states.size === 0) throw new ApiError('not_found')
        return { objects: [...new Set(body.objectIds)].flatMap((id) => states.get(id) ?? []) }
      },
    },

    'objects.parts': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: GET_PER_PERSON,
      audit: null,
      async handle(ctx, { params }) {
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('not_found')
        return objects().partsOf(orgScope(ctx).tx, params.objectId, userId)
      },
    },

    'objects.part': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: PARTS_PER_PERSON,
      audit: { none: 'a part of an upload: storage.verify audits the object when it decides' },
      async handle(ctx, { params, query, bodyStream }) {
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('not_found')
        return objects().putPart(params.orgId, params.objectId, userId, { part: params.part, sha256: query.sha256, declaredLength: ctx.headers.get('content-length'), body: bodyStream })
      },
    },

    'objects.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: GET_PER_PERSON,
      audit: null,
      async handle(ctx, input) {
        const o = await readable(ctx, await objects().find(orgScope(ctx).tx, input.params.objectId))
        return { id: o.id, class: o.class, fileName: o.fileName, contentType: o.contentType, sizeBytes: o.sizeBytes, state: o.state, createdAt: o.createdAt.toISOString() }
      },
    },

    'objects.downloadUrl': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: LINK_PER_PERSON,
      audit: null,
      async handle(ctx, input) {
        const o = await readable(ctx, await objects().find(orgScope(ctx).tx, input.params.objectId))
        const link = await objects().signDownload(o)
        await auditLink(ctx, o)
        return link
      },
    },

    'me.objects.downloadUrl': {
      authz: signedIn,
      rateLimit: LINK_PER_PERSON,
      audit: null,
      async handle(ctx, input) {
        const userId = callerUserId(ctx)
        if (!userId) throw new ApiError('not_found')
        const o = await readable(ctx, await objects().findPersonal(userId, input.params.objectId))
        // it holds something of every organisation of the person: each may have a list of its addresses (CTL-4)
        const { principal } = ctx
        const expiresInSeconds = principal.kind === 'user' ? await deps.db.withUser(userId, (tx) => requireAll(deps.addressLists, tx, principal), { name: 'storage.personal_link' }) : undefined
        const link = await objects().signDownload(o, expiresInSeconds ? { expiresInSeconds } : {})
        await auditLink(ctx, o)
        return link
      },
    },

    'storage.usage': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: USAGE_PER_PERSON,
      audit: null,
      async handle(ctx) {
        const tx = orgScope(ctx).tx
        const [usage] = await tx.sql`select bytes::text as bytes from storage_usage where org_id = ${tx.orgId}`
        const rows = await tx.sql`
          select class, coalesce(sum(size_bytes), 0)::text as bytes, count(*)::int as objects from objects
          where org_id = ${tx.orgId} and state = any(${namesLiteral(COUNTED_STATES)}::text[])
          group by class order by class limit 100`
        const [away] = await tx.readFilesAs('platform', () => tx.named('storage.usage.at_source')<{ files: number; bytes: number; textBytes: number }>`
          select count(*)::int as files, coalesce(sum(v.size_bytes), 0)::float8 as bytes, coalesce(sum(v.text_bytes), 0)::float8 as "textBytes"
          from knowledge_versions v join knowledge_files f on f.org_id = v.org_id and f.id = v.file_id and f.current_version = v.version
          where v.org_id = ${tx.orgId} and v.original_ref is not null and f.status <> 'deleted'`)
        return {
          bytes: Number(usage?.bytes ?? 0),
          limit: await objects().quotaLimit(tx),
          byClass: rows.map((r) => ({ class: r.class as string, bytes: Number(r.bytes), objects: r.objects as number })),
          atSource: { files: Number(away!.files), bytes: Number(away!.bytes), textBytes: Number(away!.textBytes) },
        }
      },
    },
  }
}
