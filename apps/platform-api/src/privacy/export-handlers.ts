/**
 * Data exports (OPS-07 step 5): an organisation's (owners and admins, `org.export`) and a person's own.
 *
 * POST /api/v1/orgs/:orgId/exports             orgs.exports.create   org.export; 5 a day per organisation
 * GET  /api/v1/orgs/:orgId/exports             orgs.exports.list     org.export
 * GET  /api/v1/orgs/:orgId/exports/:exportId   orgs.exports.get      org.export; the link only for the person who asked
 * POST /api/v1/me/export                       me.export.create      signed in; 5 a day per person
 * GET  /api/v1/me/export                       me.export.list        signed in
 * GET  /api/v1/me/export/:exportId             me.export.get         signed in; the person's own exports only
 *
 * A `POST` makes the export row and its `privacy.export` job in one transaction and answers 202 `{ exportId }`; a
 * retried one with the same `Idempotency-Key` (PLT-13) answers the same id and starts nothing. The per-organisation
 * limit is counted here, after authorization, so only an owner or admin of the organisation uses it up.
 *
 * The `GET` of one `ready` export gives its download link (PLT-17's `downloadUrl`, valid 24 hours) only to the person
 * who asked for it, with a `privacy.export_downloaded` audit row; anyone else with `org.export` sees its status, size
 * and counts without a link. The archive is deleted 7 days after it was made (`expired`).
 */
import { createJobQueue, type Tx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import { ORG_EXPORTS_PER_DAY, PERSONAL_EXPORTS_PER_DAY, type DataExport } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireAll } from '../modules/address-lists/pages.ts'
import { cut } from '../modules/identity/store.ts'
import { auditDownloaded, createOrgExport, createPersonalExport, exportById, exportView, listExports, type ExportRow } from './exports.ts'
import type { RequestedBy } from './requests.ts'

type Routes = typeof ROUTES

/** Each person's reads of the export routes (the pages poll while an export runs). */
const READS_PER_PERSON = { key: 'user', limit: 120, windowSeconds: 60 } as const
/** Organisation exports one person may start: within the organisation's 5 a day, and the state-changing bound. */
const ORG_CREATES_PER_PERSON = { key: 'user', limit: 10, windowSeconds: 3600 } as const
const DAY_SECONDS = 86_400

const OWN_AUDIT = 'the privacy module writes privacy.export_requested in the transaction of the request'
const LINK_AUDIT = 'privacy.export_downloaded is written when a download link is issued to the person who asked'

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

function userOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

function whoOf(ctx: RequestContext, userId: string): RequestedBy {
  return { actor: { type: 'user', id: userId }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export function privacyExportHandlers(deps: AppDeps): {
  'orgs.exports.create': HandlerDef<Routes['orgs.exports.create']>
  'orgs.exports.list': HandlerDef<Routes['orgs.exports.list']>
  'orgs.exports.get': HandlerDef<Routes['orgs.exports.get']>
  'me.export.create': HandlerDef<Routes['me.export.create']>
  'me.export.list': HandlerDef<Routes['me.export.list']>
  'me.export.get': HandlerDef<Routes['me.export.get']>
} {
  const now = () => new Date(deps.now())
  const queue = createJobQueue(deps.db)

  /** The file holds something of every organisation of the person: each may have a list of its addresses (CTL-4). */
  const personalLink = async (ctx: RequestContext, tx: Tx) => (ctx.principal.kind === 'user' ? requireAll(deps.addressLists, tx, ctx.principal) : undefined)

  /** 429 past `ORG_EXPORTS_PER_DAY` exports of one organisation in 24 hours (counted after authorization). */
  const orgQuota = async (orgId: string) => {
    const result = await deps.rateLimitStore.hit(`orgs.exports.create:${orgId}`, ORG_EXPORTS_PER_DAY, DAY_SECONDS)
    if (result.allowed) return
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'orgs.exports.create' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** The row's view, with the download link when it is ready and the caller asked for it (audited). */
  const withLink = async (ctx: RequestContext, row: ExportRow, userId: string, link: () => Promise<{ url: string; expiresAt: string }>, audit: (objectId: string) => Promise<void>): Promise<DataExport> => {
    const view = exportView(row, userId, now())
    if (view.status !== 'ready' || !row.objectId || row.requestedBy !== userId) return view
    let signed: { url: string; expiresAt: string }
    try {
      signed = await link()
    } catch (err) {
      // The object went before the row learnt it expired.
      if (err instanceof ApiError && err.code === 'not_found') return { ...exportView({ ...row, status: 'expired' }, userId, now()) }
      throw err
    }
    await audit(row.objectId)
    ctx.log.info('Export download link issued', { event: 'privacy.export_downloaded', export_id: row.id, kind: row.kind })
    return { ...view, url: signed.url, urlExpiresAt: signed.expiresAt }
  }

  return {
    'orgs.exports.create': {
      authz: { action: 'org.export', orgFrom: 'params.orgId' },
      rateLimit: ORG_CREATES_PER_PERSON,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const userId = userOf(ctx)
        await orgQuota(tx.orgId)
        const row = await createOrgExport(tx, { requestedBy: userId, at: now(), audit: deps.auditSink, who: whoOf(ctx, userId), queue })
        ctx.log.info('Organisation export requested', { event: 'privacy.export_requested', export_id: row.id, kind: 'org', org_id: tx.orgId })
        return { exportId: row.id }
      },
    },

    'orgs.exports.list': {
      authz: { action: 'org.export', orgFrom: 'params.orgId' },
      rateLimit: READS_PER_PERSON,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const userId = userOf(ctx)
        const rows = await listExports(tx, { orgId: tx.orgId })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { exports: rows.map((r) => exportView(r, userId, now())) }
      },
    },

    'orgs.exports.get': {
      authz: { action: 'org.export', orgFrom: 'params.orgId' },
      rateLimit: READS_PER_PERSON,
      audit: { none: LINK_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const userId = userOf(ctx)
        const row = await exportById(tx, params.exportId)
        if (!row || row.kind !== 'org' || row.orgId !== tx.orgId) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return withLink(
          ctx,
          row,
          userId,
          () => deps.objects.downloadUrl(tx.orgId, row.objectId!),
          (objectId) => auditDownloaded(deps.auditSink, tx, row, objectId, whoOf(ctx, userId)),
        )
      },
    },

    'me.export.create': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: PERSONAL_EXPORTS_PER_DAY, windowSeconds: DAY_SECONDS },
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const userId = userOf(ctx)
        const row = await deps.db.withUser(
          userId,
          (tx) => createPersonalExport(tx, userId, { requestedBy: userId, at: now(), audit: deps.auditSink, who: whoOf(ctx, userId), queue }),
          { name: 'privacy.export_personal_create' },
        )
        ctx.log.info('Personal export requested', { event: 'privacy.export_requested', export_id: row.id, kind: 'personal' })
        return { exportId: row.id }
      },
    },

    'me.export.list': {
      authz: signedIn,
      rateLimit: READS_PER_PERSON,
      audit: null,
      async handle(ctx) {
        const userId = userOf(ctx)
        const rows = await deps.db.withUser(userId, (tx) => listExports(tx, { ownerUserId: userId }), { name: 'privacy.export_personal_list' })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { exports: rows.map((r) => exportView(r, userId, now())) }
      },
    },

    'me.export.get': {
      authz: signedIn,
      rateLimit: READS_PER_PERSON,
      audit: { none: LINK_AUDIT },
      async handle(ctx, { params }) {
        const userId = userOf(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return deps.db.withUser(
          userId,
          async (tx) => {
            const row = await exportById(tx, params.exportId)
            if (!row || row.kind !== 'personal' || row.ownerUserId !== userId) throw new ApiError('not_found')
            return withLink(
              ctx,
              row,
              userId,
              async () => {
                const expiresInSeconds = await personalLink(ctx, tx)
                return deps.objects.downloadUrl(null, row.objectId!, { asUser: userId, ...(expiresInSeconds && { expiresInSeconds }) })
              },
              (objectId) => auditDownloaded(deps.auditSink, tx, row, objectId, whoOf(ctx, userId)),
            )
          },
          { name: 'privacy.export_personal_get' },
        )
      },
    },
  }
}
