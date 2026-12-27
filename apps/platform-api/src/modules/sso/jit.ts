/**
 * Just-in-time membership (PLT-18 step 6): a person who signs in through an organisation's provider with
 * `jit_enabled` and is not a member becomes one, with the provider's `default_role`, when a seat is free (PLT-04's seat
 * hook and PLT-11's `members.max`, counted under the same lock as invitations). The membership is audited
 * `sso.member.jit_added`, the owners and admins hear of it (`member.joined`), and PLT-08 hears of the change. Where groups of the provider
 * give roles, the new member gets the role of their group, and somebody who is a member already follows theirs (group-roles.ts), whether
 * just-in-time membership is on or not.
 *
 * A person whom an owner or admin removed from the organisation (a `member.removed` row with another actor, newer than
 * their last joining: an accepted invitation or a just-in-time membership) is not added back: they sign in without a
 * membership until they accept a new invitation (`jit: 'removed'`).
 *
 * The company's directory has the last word where it sends people (modules/directory/): whom it switched on becomes a member with or
 * without just-in-time membership, whom it switched off does not, and the groups it sent count beside those of the sign-in.
 *
 * The check runs twice: before the session is made (`dryRun`, so a full organisation refuses the sign-in with
 * `seats_full` and no session), and after it, adding the membership (a seat taken in between refuses it then).
 */
import type { Db } from '@nexgile/db'
import { cutTitle } from '../../audit/activity.ts'
import { removedByOthersSinceJoined } from '../../audit/recorded.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { notifyMemberJoined } from '../../notifications/producers.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { OrgRole } from '@nexgile/platform-client'
import { directoryEntry } from '../directory/service.ts'
import { keepOut } from '../directory/store.ts'
import { seatsFull } from '../orgs/hooks.ts'
import { notifyMembershipChanged } from '../orgs/store.ts'
import { followGroups, roleOfGroups, type GroupRolesProvider } from './group-roles.ts'

/** `member`: already one; `off`: JIT is off; `removed`: removed by someone else; `added` (or `add` in a dry run). */
export type JitOutcome = 'member' | 'off' | 'removed' | 'add' | 'added' | 'seats_full'

export interface JitProvider extends GroupRolesProvider {
  jitEnabled: boolean
}

interface Membership {
  role: OrgRole
  role_group: string | null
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
 * the membership. `groups` are those the provider sent for them (null: it left them out),
 * `person` the address and id it gave them, and `request` names the sign-in for the audit row.
 */
export async function applyJit(
  deps: JitDeps,
  orgId: string,
  provider: JitProvider,
  userId: string | null,
  opts: { dryRun: boolean; groups: readonly string[] | null; person?: { email: string | null; subject: string }; request?: { requestId: string; ip: string; userAgent: string | null } },
): Promise<JitOutcome> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      // seats are counted one change at a time per organisation (the key of PLT-04's invitations)
      if (!opts.dryRun) await tx.named('sso.jit_lock')`select pg_advisory_xact_lock(hashtextextended(${`orgs.seats:${orgId}`}, 0))`
      const entry = await directoryEntry(tx, { userId, email: opts.person?.email ?? null, subject: opts.person?.subject ?? null }, !opts.dryRun)
      // too many groups for a token (null): those the directory sent are known all the same
      const groups = entry && entry.groups.length > 0 ? [...new Set([...(opts.groups ?? []), ...entry.groups])] : opts.groups
      if (userId) {
        const [member] = opts.dryRun
          ? await tx.named('sso.jit_member')<Membership>`select role, role_group from memberships where org_id = ${orgId} and user_id = ${userId}`
          : await tx.named('sso.jit_member_lock')<Membership>`select role, role_group from memberships where org_id = ${orgId} and user_id = ${userId} for update`
        if (member) {
          if (!opts.dryRun) {
            await followGroups(tx, provider, groups, { userId, role: member.role, roleGroup: member.role_group }, {
              auditSink: deps.auditSink,
              at: new Date(deps.now()),
              ...(opts.request ? { request: opts.request } : {}),
            })
          }
          return 'member'
        }
      }
      if (entry) {
        // their account is known only now, so nobody could note on their entry that somebody here had removed them
        const removedBefore = !entry.known && userId !== null && (await removedByOthersSinceJoined(tx, userId, { butDirectory: true }))
        if (removedBefore && !opts.dryRun) await keepOut(tx, userId!)
        if (!entry.active || entry.keptOut || removedBefore) return 'removed'
      } else if (userId && provider.jitEnabled && (await removedByOthersSinceJoined(tx, userId))) return 'removed'
      if (!entry && !provider.jitEnabled) return 'off'
      const now = new Date(deps.now())
      if (await seatsFull({ tx, orgId, now }, deps.defaultMaxMembers)) return 'seats_full'
      if (opts.dryRun || !userId) return 'add'
      const given = roleOfGroups(provider.groupRoles, groups ?? [])
      const role = given?.role ?? entry?.role ?? provider.defaultRole
      await tx.named('sso.jit_insert')`insert into memberships (org_id, user_id, role, role_group) values (${orgId}, ${userId}, ${role}, ${given?.group ?? null})`
      await deps.auditSink.record(
        {
          action: 'sso.member.jit_added',
          orgId,
          actor: { type: 'user', id: userId },
          target: { type: 'user', id: userId },
          outcome: 'success',
          details: { role, provider_id: provider.id, ...(given ? { group: cutTitle(given.group) } : {}) },
          requestId: opts.request?.requestId ?? null,
          ip: opts.request?.ip ?? null,
          userAgent: opts.request?.userAgent ?? null,
        },
        tx,
      )
      await notifyMemberJoined(deps.notifier, tx, { userId, role, invitationId: crypto.randomUUID() })
      await notifyMembershipChanged(tx, userId)
      return 'added'
    },
    { ...(userId ? { userId } : {}), name: opts.dryRun ? 'sso.jit_check' : 'sso.jit_add' },
  )
}
