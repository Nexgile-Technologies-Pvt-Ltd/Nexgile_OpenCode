/**
 * Just-in-time membership (PLT-18 step 6): a person who signs in through an organisation's provider with
 * `jit_enabled` and is not a member becomes one, with the provider's `default_role`, when a seat is free (PLT-04's seat
 * hook and PLT-11's `members.max`, counted under the same lock as invitations). The membership is audited
 * `sso.member.jit_added`, the owners and admins hear of it (`member.joined`), and PLT-08 hears of the change.
 *
 * A person whom an owner or admin removed from the organisation (a `member.removed` row with another actor, newer than
 * their last joining: an accepted invitation or a just-in-time membership) is not added back: they sign in without a
 * membership until they accept a new invitation (`jit: 'removed'`).
 *
 * The check runs twice: before the session is made (`dryRun`, so a full organisation refuses the sign-in with
 * `seats_full` and no session), and after it, adding the membership (a seat taken in between refuses it then).
 */
import type { Db } from '@nexgile/db'
import { removedByOthersSinceJoined } from '../../audit/recorded.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { notifyMemberJoined } from '../../notifications/producers.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { seatsAvailable } from '../orgs/hooks.ts'
import { notifyMembershipChanged } from '../orgs/store.ts'

/** `member`: already one; `off`: JIT is off; `removed`: removed by someone else; `added` (or `add` in a dry run). */
export type JitOutcome = 'member' | 'off' | 'removed' | 'add' | 'added' | 'seats_full'

export interface JitProvider {
  id: string
  jitEnabled: boolean
  defaultRole: 'editor' | 'viewer'
}

export interface JitDeps {
  db: Db
  auditSink: AuditSink
  notifier: Notifier
  /** PLATFORM_DEFAULT_MAX_MEMBERS, when no seat hook is registered. */
  defaultMaxMembers: number
  now: () => number
}

/**
 * What JIT does for this person: in a dry run (`userId` null for a person not yet made) only decides; otherwise adds
 * the membership. `request` names the sign-in for the audit row.
 */
export async function applyJit(
  deps: JitDeps,
  orgId: string,
  provider: JitProvider,
  userId: string | null,
  opts: { dryRun: boolean; request?: { requestId: string; ip: string; userAgent: string | null } },
): Promise<JitOutcome> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      // seats are counted one change at a time per organisation (the key of PLT-04's invitations)
      if (!opts.dryRun) await tx.named('sso.jit_lock')`select pg_advisory_xact_lock(hashtextextended(${`orgs.seats:${orgId}`}, 0))`
      if (userId) {
        const member = await tx.named('sso.jit_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}`
        if (member.length > 0) return 'member'
      }
      if (!provider.jitEnabled) return 'off'
      if (userId && (await removedByOthersSinceJoined(tx, userId))) return 'removed'
      const now = new Date(deps.now())
      if (!(await seatsAvailable({ tx, orgId, now }, deps.defaultMaxMembers))) return 'seats_full'
      if (opts.dryRun || !userId) return 'add'
      await tx.named('sso.jit_insert')`insert into memberships (org_id, user_id, role) values (${orgId}, ${userId}, ${provider.defaultRole})`
      await deps.auditSink.record(
        {
          action: 'sso.member.jit_added',
          orgId,
          actor: { type: 'user', id: userId },
          target: { type: 'user', id: userId },
          outcome: 'success',
          details: { role: provider.defaultRole, provider_id: provider.id },
          requestId: opts.request?.requestId ?? null,
          ip: opts.request?.ip ?? null,
          userAgent: opts.request?.userAgent ?? null,
        },
        tx,
      )
      await notifyMemberJoined(deps.notifier, tx, { userId, role: provider.defaultRole, invitationId: crypto.randomUUID() })
      await notifyMembershipChanged(tx, userId)
      return 'added'
    },
    { ...(userId ? { userId } : {}), name: opts.dryRun ? 'sso.jit_check' : 'sso.jit_add' },
  )
}
