/**
 * One-click unsubscribe (PLT-12 step 10, RFC 8058), public routes:
 *
 * - `POST /api/v1/notifications/unsubscribe?t=…` (`notifications.unsubscribe`): what a mail client sends for
 *   `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (`multipart/form-data` or `application/x-www-form-urlencoded`,
 *   no cookie), or WEB-15's unsubscribe page with `{ t }` as JSON. A valid token turns its emails off and answers
 *   200 `{ ok: true }` (also when they were off already); a bad or expired token answers 400 and changes nothing. No
 *   redirect and no cookie. A `GET` on the URL changes nothing (405), so link scanners cannot unsubscribe anyone.
 * - `POST /api/v1/notifications/unsubscribe/describe` (`notifications.unsubscribe.describe`): what a token would turn
 *   off, so the page can ask first; changes nothing.
 *
 * Scope `type` writes the person's email switch of that type in that organisation; `digest` the switches of every
 * batched type; `all` adds the address to the suppression list (`unsubscribed_all`, removed when the person turns an
 * email back on). Audited `email.unsubscribed` in the organisation's chain, with the person as the actor, when
 * something changed. 30 requests a minute per IP address.
 */
import type { Db, Tx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { NOTIFICATION_TYPES, notificationTypeSpec, titleKey, type NotificationType } from './catalogue.ts'
import { suppressIn } from './email/suppressions.ts'
import { verifyUnsubscribeToken, type UnsubscribeClaims } from './unsubscribe-token.ts'

type Routes = typeof ROUTES

const PER_IP: RateLimitRule = { key: 'ip', limit: 30, windowSeconds: 60 }
const REASON = 'RFC 8058 one-click unsubscribe from mail clients'

/** The batched types a `digest` token turns off. */
export const DIGEST_TYPES = (Object.keys(NOTIFICATION_TYPES) as NotificationType[]).filter((t) => notificationTypeSpec(t).batch === true && !notificationTypeSpec(t).mandatory)

export interface UnsubscribeDeps {
  db: Db
  auditSink: AuditSink
  now(): Date
}

/** Turns the token's emails off; true when something changed. */
export async function applyUnsubscribe(deps: UnsubscribeDeps, c: UnsubscribeClaims, via: 'one_click' | 'page', request: { requestId?: string | null; ip?: string | null; userAgent?: string | null } = {}): Promise<boolean> {
  const at = deps.now()
  const audit = async (tx: Tx) =>
    deps.auditSink.record(
      {
        action: 'email.unsubscribed',
        orgId: c.orgId,
        actor: { type: 'user', id: c.userId },
        target: { type: 'user', id: c.userId },
        outcome: 'success',
        details: { scope: c.scope, type: c.type, via },
        requestId: request.requestId ?? null,
        ip: request.ip ?? null,
        userAgent: request.userAgent ?? null,
      },
      tx,
    )

  if (c.scope === 'all') {
    const added = await deps.db.system(
      'email.send',
      async (tx) => {
        const [person] = await tx.named('email.unsubscribe_person')<{ primary_email: string | null }>`select primary_email::text as primary_email from users where id = ${c.userId} and deleted_at is null`
        if (!person?.primary_email) return false
        return suppressIn(tx, deps.auditSink, person.primary_email, 'unsubscribed_all', 'unsubscribe', { type: 'user', id: c.userId })
      },
      { name: 'email.unsubscribe_all' },
    )
    if (added) await deps.db.withOrg(c.orgId, (tx) => audit(tx), { name: 'email.unsubscribed' }).catch(() => undefined)
    return added
  }

  const types = c.scope === 'digest' ? DIGEST_TYPES : c.type && !notificationTypeSpec(c.type).mandatory ? [c.type] : []
  if (types.length === 0) return false
  return deps.db.withOrg(
    c.orgId,
    async (tx) => {
      let changed = false
      for (const type of types) {
        const rows = await tx.named('email.unsubscribe_pref')`
          insert into notification_preferences (user_id, org_id, type, channel, enabled, updated_at)
          values (${c.userId}, ${c.orgId}, ${type}, 'email', false, ${at})
          on conflict (user_id, coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), type, channel)
          do update set enabled = false, updated_at = excluded.updated_at where notification_preferences.enabled
          returning 1`
        if (rows.length > 0) changed = true
      }
      if (changed) await audit(tx)
      return changed
    },
    { name: 'email.unsubscribe', userId: c.userId },
  )
}

/** `t` of the request: the query (mail clients), or `{ t }` in a JSON body (the page). */
export async function tokenOf(ctx: RequestContext, query: { t?: string }, body: ReadableStream<Uint8Array> | undefined): Promise<{ t: unknown; via: 'one_click' | 'page' }> {
  const type = (ctx.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  const bytes = body ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array()
  if (type === 'application/json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new ApiError('validation_failed', undefined, { details: [{ path: 'body', message: 'Not JSON.' }] })
    }
    const t = parsed && typeof parsed === 'object' && 't' in parsed ? (parsed as { t: unknown }).t : query.t
    return { t, via: 'page' }
  }
  return { t: query.t, via: 'one_click' }
}

const badToken = () => new ApiError('validation_failed', 'This unsubscribe link is not valid or has expired.', { details: [{ path: 't', message: 'Not a valid unsubscribe token.' }] })

export function unsubscribeHandlers(deps: AppDeps): {
  'notifications.unsubscribe': HandlerDef<Routes['notifications.unsubscribe']>
  'notifications.unsubscribe.describe': HandlerDef<Routes['notifications.unsubscribe.describe']>
} {
  const keys = [deps.config.notifications.unsubscribeKey, ...deps.config.notifications.previousUnsubscribeKeys]
  const now = () => new Date(deps.now())
  return {
    'notifications.unsubscribe': {
      authz: { public: REASON },
      rateLimit: PER_IP,
      audit: { none: 'recorded as email.unsubscribed in the organisation of the token, when something changed' },
      async handle(ctx, { query, bodyStream }) {
        const { t, via } = await tokenOf(ctx, query, bodyStream)
        const v = verifyUnsubscribeToken(keys, t, now())
        if (!v.ok || v.expired) throw badToken()
        await applyUnsubscribe({ db: deps.db, auditSink: deps.auditSink, now }, v.claims, via, { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { ok: true as const }
      },
    },

    'notifications.unsubscribe.describe': {
      authz: { public: REASON },
      rateLimit: PER_IP,
      audit: { none: 'describes a token; changes nothing' },
      async handle(ctx, { body }) {
        const v = verifyUnsubscribeToken(keys, body.t, now())
        if (!v.ok) throw badToken()
        const c = v.claims
        const [org] = await deps.db.withOrg(c.orgId, (tx) => tx.named('email.unsubscribe_org')<{ name: string; personal: boolean }>`select name, personal from organizations where id = ${c.orgId} and deleted_at is null`, {
          name: 'email.unsubscribe_describe',
        })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { orgName: org?.name ?? null, ...(org?.personal ? { personal: true as const } : {}), type: c.type, typeTitleKey: c.type ? titleKey(c.type) : null, scope: c.scope, expired: v.expired }
      },
    },
  }
}
