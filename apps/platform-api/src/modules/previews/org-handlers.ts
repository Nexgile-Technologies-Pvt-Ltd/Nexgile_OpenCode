/**
 * The preview addresses of a whole organisation, for those who may change it (SHW-2, docs/cloud/previews.md):
 *
 * GET  /api/v1/orgs/:orgId/previews        previews.listAll    every address that works now, with who made it and who came
 * POST /api/v1/orgs/:orgId/previews/end    previews.endMany    these, all of one person, or all
 * GET  /api/v1/orgs/:orgId/preview-rules   previews.rules      how far owners and editors of a workspace may share, and for how long
 * PUT  /api/v1/orgs/:orgId/preview-rules   previews.saveRules  the same
 *
 * They see that an address is there and end it. What the app shows stays with those it was shared with: an administrator who is none of them cannot open it.
 */
import type { OrgTx } from '@nexgile/db'
import { audiencesWithin, ORG_PREVIEWS_PAGE, PREVIEW_MAX_DAYS, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, changedMeanwhile } from './handlers.ts'
import { PREVIEWS_LINKS_JOB } from './jobs.ts'
import { endPreview, previewJson } from './service.ts'
import { capExpiry, type KeptRules, openOnes, openWithMaker, orgPreviews, reachOf, readRules, writeRules } from './store.ts'

type Routes = typeof ROUTES
type Handled = 'previews.listAll' | 'previews.endMany' | 'previews.rules' | 'previews.saveRules'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const authz = { action: 'org.update', orgFrom: 'params.orgId' } as const
const OWN_AUDIT = 'the previews module writes its own audit rows (preview.*) in the transaction of the change'
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function orgPreviewHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<Routes[K]> } {
  const days = (): number => deps.config.previews?.days ?? PREVIEW_MAX_DAYS
  const rulesJson = ({ rules, revision }: KeptRules, ended: number) => ({ rules: { ...rules, days: Math.min(rules.days, days()) }, revision, mostDays: days(), ended })

  /** After this transaction: the pull requests that name one of them. */
  const tellPullRequests = (tx: OrgTx) => deps.runners.queue.enqueue({ kind: PREVIEWS_LINKS_JOB, orgId: tx.orgId, payload: {} }, tx)

  return {
    'previews.listAll': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const config = deps.config.previews
        if (!config) return { previews: [], total: 0, nextCursor: null }
        if (query.cursor !== undefined && !ID.test(query.cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
        const { rows, total } = await orgPreviews(orgScope(ctx).tx, { at: new Date(deps.now()), search: query.search || null, before: query.cursor ?? null, limit: ORG_PREVIEWS_PAGE + 1 })
        const shown = rows.slice(0, ORG_PREVIEWS_PAGE)
        return {
          previews: shown.map((row) => ({ ...previewJson(config, row), workspaceName: row.workspaceName, visitors: row.visitors, visitorCount: row.visitorCount, guestVisits: row.guestVisits })),
          total,
          nextCursor: rows.length > shown.length ? shown.at(-1)!.id : null,
        }
      },
    },

    'previews.endMany': {
      authz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const by = actorOf(ctx)
        const { tx } = orgScope(ctx)
        const at = new Date(deps.now())
        let ended = 0
        for (const id of await openOnes(tx, body)) if (await endPreview(deps.auditSink, tx, id, at, 'person', by)) ended += 1
        if (ended > 0) await tellPullRequests(tx)
        return { ended }
      },
    },

    'previews.rules': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return rulesJson(await readRules(orgScope(ctx).tx), 0)
      },
    },

    'previews.saveRules': {
      authz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const by = actorOf(ctx)
        const { tx } = orgScope(ctx)
        const { revision, ...rules } = body
        await tx.named('previews.rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`preview-rules:${tx.orgId}`}, 0))`
        const before = await readRules(tx)
        if (revision !== undefined && revision !== before.revision) throw changedMeanwhile()
        const at = new Date(deps.now())
        await writeRules(tx, rules, by.userId, at)
        // The door asks for the rules itself at each visit; this writes down that they ended, and takes them off the lists
        let ended = 0
        for (const { id, audience, role } of await openWithMaker(tx)) {
          if (role === null || role === 'viewer' || audiencesWithin(reachOf(rules, role)).includes(audience)) continue
          if (await endPreview(deps.auditSink, tx, id, at, 'rules', by)) ended += 1
        }
        const shortened = rules.days < before.rules.days ? await capExpiry(tx, new Date(at.getTime() + rules.days * 86_400_000)) : 0
        if (ended + shortened > 0) await tellPullRequests(tx)
        await deps.auditSink.record({ orgId: tx.orgId, actor: by.actor, action: 'preview.rules_changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { ...rules, ended }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent }, tx)
        return rulesJson(await readRules(tx), ended)
      },
    },
  }
}
