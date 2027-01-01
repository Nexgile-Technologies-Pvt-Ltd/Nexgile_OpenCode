/**
 * Single sign-on enforcement's owner break-glass (PLT-18 step 7, docs/cloud/single-sign-on.md#enforcement).
 *
 * `decide()` (authz/authorize.ts) lets an owner into an organisation whose active identity provider is enforced
 * although the session did not come from it (or the request carries a personal API token), and marks the decision with
 * `breakGlass`. The binder (every organisation route) and the gateway (the workspace upgrade) then call
 * `recordBreakGlass` in the request's transaction: the first request of a session or token inserts its
 * `sso_break_glass_uses` row and, only then, writes `sso.break_glass_used`, tells the other owners
 * (`sso.break_glass_used`, PLT-12), counts `sso_break_glass_total{via}` and logs `sso_break_glass` at `warn`. Later
 * requests of the same session find the row and do nothing more. The request's transaction carries all of it: a
 * request that fails rolls it back, and the next one records it.
 *
 * More than 3 uses in an organisation within 24 hours means its provider is probably broken: each one beyond the 3rd
 * counts `sso_break_glass_excess_total` and logs `sso_break_glass_frequent` (OPS-04's alert, docs/runbooks/sso.md).
 */
import type { OrgTx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { memberIdOf, type BreakGlass } from '../../authz/authorize.ts'
import { orgOwners } from '../../authz/own-roles.ts'
import type { Principal } from '../../http/context.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SsoMetrics } from './metrics.ts'

/** Break-glass uses of one organisation within 24 hours above which each further one is a signal (OPS-04). */
export const BREAK_GLASS_DAILY_THRESHOLD = 3

export interface BreakGlassDeps {
  auditSink: AuditSink
  notifier: Notifier | null
  sso: { metrics: SsoMetrics }
  now: () => number
}

export interface BreakGlassRequest {
  requestId: string
  ip: string | null
  userAgent: string | null
  log: Logger
}

/** Records one break-glass use of `principal` in `tx`'s organisation; true when this request was its first. */
export async function recordBreakGlass(deps: BreakGlassDeps, tx: OrgTx, principal: Principal, use: BreakGlass, req: BreakGlassRequest): Promise<boolean> {
  const userId = memberIdOf(principal)
  if (!userId) return false
  const at = new Date(deps.now())
  const inserted = await tx.named('sso.break_glass_use')<{ used_at: Date }>`
    insert into sso_break_glass_uses (org_id, provider_id, principal_key, user_id, used_at)
    values (${tx.orgId}, ${use.providerId}, ${use.principalKey}, ${userId}, ${at})
    on conflict do nothing
    returning used_at`
  if (inserted.length === 0) return false
  const via = principal.kind === 'api_token' ? 'api_token' : principal.kind === 'oauth' ? 'oauth' : 'session'
  const actor = auditActor(principal)
  await deps.auditSink.record(
    {
      action: 'sso.break_glass_used',
      orgId: tx.orgId,
      actor: { type: actor.actorType, id: actor.actorId },
      target: { type: 'org_identity_provider', id: use.providerId },
      outcome: 'success',
      details: { via },
      requestId: req.requestId,
      ip: req.ip,
      userAgent: req.userAgent,
    },
    tx,
  )
  // the other owners: the notifier never tells the actor
  const owners = await orgOwners(tx, tx.orgId)
  if (owners.some((id) => id !== userId) && deps.notifier) {
    const [names] = await tx.named('sso.break_glass_names')<{ provider_name: string | null; owner_name: string | null }>`
      select (select display_name from org_identity_providers where org_id = ${tx.orgId} and id = ${use.providerId}) as provider_name,
        (select coalesce(nullif(display_name, ''), primary_email::text) from users where id = ${userId}) as owner_name`
    await deps.notifier.notify(tx, {
      type: 'sso.break_glass_used',
      orgId: tx.orgId,
      recipients: owners,
      actorId: userId,
      payload: {
        providerId: use.providerId,
        providerName: (names?.provider_name ?? '').slice(0, 200),
        ownerId: userId,
        ownerName: (names?.owner_name ?? '').slice(0, 200),
        via,
        usedAt: at.toISOString(),
      },
      dedupeKey: `sso-break-glass:${use.providerId}:${use.principalKey}`,
    })
  }
  deps.sso.metrics.breakGlass.inc({ via })
  req.log.warn('An owner reached an organisation without its enforced identity provider (break-glass)', {
    event: 'sso_break_glass',
    org_id: tx.orgId,
    provider_id: use.providerId,
    user_id: userId,
    via,
  })
  const [day] = await tx.named('sso.break_glass_day')<{ uses: number }>`
    select count(*)::int as uses from sso_break_glass_uses where org_id = ${tx.orgId} and used_at > ${new Date(at.getTime() - 86_400_000)}`
  if ((day?.uses ?? 0) > BREAK_GLASS_DAILY_THRESHOLD) {
    deps.sso.metrics.breakGlassExcess.inc()
    req.log.warn('Owners use the break-glass often: the identity provider is probably broken', {
      event: 'sso_break_glass_frequent',
      org_id: tx.orgId,
      provider_id: use.providerId,
      uses_24h: day!.uses,
    })
  }
  return true
}
