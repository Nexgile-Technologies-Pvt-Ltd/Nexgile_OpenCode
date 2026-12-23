/**
 * Memberships and accesses that end by themselves (SGN-10, docs/specs/guests.md): the last day of a member, and the days a guest's
 * access shares with it. A last day is a day in UTC; the end is the first moment of the next one.
 *
 * `guests.expire` runs every minute (`../../specs/guests/expiry.ts`) and does this part of it for each organisation: who set the last
 * day of a member is asked 14 days and 1 day before it (extend, or let it end), and with it over the member is removed as an
 * owner or admin would remove them: their API tokens are revoked, their open pages close, and what they looked after is listed
 * for those who stay (`registerOnMemberRemoved`). No answer means that it ends.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { MEMBERSHIP_DAYS_MAX } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { askedNow, askNow, DAY_MS, endsAtOf, lastDayOf } from './last-day.ts'
import { OrgStore, type OrgLimits } from './store.ts'

export interface MembershipEndEnv {
  db: Db
  audit: AuditSink
  notifier: Notifier
  orgs: OrgLimits
}

/** 400 for a last day that is over, or more than `MEMBERSHIP_DAYS_MAX` away. */
export function membershipEnd(day: string, now: number): Date {
  const at = endsAtOf(day)
  const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'body.endsOn', message }] })
  if (at.getTime() <= now) throw refuse('is over')
  if (at.getTime() > now + (MEMBERSHIP_DAYS_MAX + 1) * DAY_MS) throw refuse(`must be at most ${MEMBERSHIP_DAYS_MAX} days away`)
  return at
}

/** The members whose last day is over leave. */
export async function endMemberships(env: MembershipEndEnv, tx: OrgTx, now: Date): Promise<number> {
  const due = await tx.named('orgs.memberships_over')<{ userId: string }>`select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and ends_at <= ${now} order by user_id for update`
  const store = new OrgStore(env.db, () => now.getTime(), env.orgs, env.audit)
  for (const { userId } of due) await store.removeMember(tx, null, 'owner', userId)
  return due.length
}

/** Asks who set the last day of a member, 14 days and 1 day before it; the organisation's owners and admins when that person may not decide it any more. */
export async function askBeforeMembershipEnds(env: Pick<MembershipEndEnv, 'notifier'>, tx: OrgTx, now: Date): Promise<number> {
  const due = await tx.named('orgs.memberships_ending')<{ userId: string; name: string | null; endsAt: Date; told: 14 | 1; by: string | null }>`
    update memberships m set ending_told = ${askedNow(tx, now, tx.fragment`m`)} from users u
    where m.org_id = ${tx.orgId} and u.id = m.user_id and m.ends_at > ${now} and ${askNow(tx, now, tx.fragment`m`)}
    returning m.user_id::text as "userId", left(u.display_name, 200) as name, m.ends_at as "endsAt", m.ending_told as told, m.ends_set_by::text as by`
  if (due.length === 0) return 0
  const managers = (await tx.named('orgs.managers')<{ userId: string }>`select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`).map((m) => m.userId)
  for (const m of due) {
    await env.notifier.notify(tx, {
      type: 'member.access_ending',
      orgId: tx.orgId,
      recipients: m.by && managers.includes(m.by) ? [m.by] : managers,
      payload: { memberId: m.userId, memberName: m.name, endsOn: lastDayOf(m.endsAt), days: m.told },
      dedupeKey: `member.access_ending:${m.userId}:${lastDayOf(m.endsAt)}:${m.told}`,
    })
  }
  return due.length
}
