/**
 * On which days a member was here last (SEE-5, docs/agents/members.md): a day where the organisation is, and never a time of day.
 *
 * The authorizer calls `see` for each request that a member is let in with: a session, an app that they let in, or a personal token of theirs. Nobody waits for it, and
 * one that cannot be written is written with one of the next requests. Nothing is written while the organisation shows nobody what single people do.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { PeopleWay } from '@nexgile/platform-client'
import type { Principal } from '../../../http/context.ts'
import type { Logger } from '../../../observability/logger.ts'
import { isOwnClient } from '../../oauth/own-clients.ts'
import { sessionOf } from '../../identity/sessions.ts'

/** A person is looked at again after this time, so that a day ends, and a list that was emptied fills again, within it. */
const AGAIN_MS = 10 * 60_000
/** What this process remembers; forgotten as a whole when it is full. */
const REMEMBERED = 50_000

/** How somebody came in. */
interface Came {
  /** The session, the app or the token: one person can have several. */
  key: string
  /** The sign-in that it began with. Null for a token, and for an app until its grant was read. */
  signedIn: { at: Date; by: PeopleWay | null } | null
  sessionId: string | null
  grantId: string | null
  withToken: boolean
}

function cameOf(principal: Principal): Came | null {
  switch (principal.kind) {
    case 'user': {
      const session = sessionOf(principal)
      // a job that does something for somebody is no visit of theirs either
      return session ? { key: principal.sessionId, signedIn: { at: session.createdAt, by: session.signInWay }, sessionId: principal.sessionId, grantId: null, withToken: false } : null
    }
    // a service token is nobody, whoever made it
    case 'api_token': return principal.tokenKind === 'personal' ? { key: principal.tokenId, signedIn: null, sessionId: null, grantId: null, withToken: true } : null
    // what the platform itself runs for somebody is no visit of theirs
    case 'oauth': return isOwnClient(principal.clientId) ? null : { key: principal.grantId, signedIn: null, sessionId: null, grantId: principal.grantId, withToken: false }
    default: return null
  }
}

/** Whether Owners and Admins see what single people do in Studio (`settings.studio.showsPeople`; absent: yes), as SQL over the row of `organizations`. */
export const SHOWS = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`coalesce(settings->'studio'->'showsPeople' <> 'false'::jsonb, true)`
const ZONE = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`coalesce(settings->>'timeZone', 'UTC')`

/** Whether there is nothing (more) to write for now. No row is waited for: whoever holds one is changing the person or the organisation, and it is done with the next request. */
async function write(tx: OrgTx, userId: string, came: Came, now: Date): Promise<boolean> {
  let signedIn = came.signedIn
  if (came.grantId) {
    const [grant] = await tx.named('orgs.days_grant')<{ at: Date }>`select created_at as at from oauth_grants where id = ${came.grantId}`
    if (grant) signedIn = { at: grant.at, by: 'app' }
  }
  const [org] = await tx.named('orgs.days_look')<{ shows: boolean; begins: boolean; today: string; signed: string | null; on: string | null; by: PeopleWay | null; isIn: boolean; later: boolean }>`
    select o.shows, o.begins, o.today::text as today, o.signed::text as signed, m.signed_in_on::text as "on", m.signed_in_by as by,
      coalesce(case when ${came.withToken} then m.token_used_on else m.used_on end = o.today, false) as "isIn",
      -- a day says nothing about which of its sign-ins was the last
      exists (select 1 from user_sessions s where ${came.sessionId}::uuid is not null and s.user_id = ${userId} and s.created_at > ${signedIn?.at ?? null}::timestamptz and s.id <> ${came.sessionId}::uuid and coalesce(s.current_org_id, o.id) = o.id) as later
    from (select id, ${SHOWS(tx)} and not personal as shows, member_days_since is null as begins, (${now}::timestamptz at time zone ${ZONE(tx)})::date as today,
      (${signedIn?.at ?? null}::timestamptz at time zone ${ZONE(tx)})::date as signed from organizations where id = ${tx.orgId}) o
    join memberships m on m.org_id = o.id and m.user_id = ${userId}`
  if (!org || !org.shows) return true
  const { signed, on, by, later } = org
  // the later sign-in stands; an app only says something about somebody who never signed in here themselves
  const isNew = signed !== null && (on === null || (signedIn?.by === 'app' ? by === 'app' && signed > on : by === 'app' || signed > on || (signed === on && !later && by !== signedIn?.by)))
  if (!org.begins && org.isIn && !isNew) return true
  // the setting is held as it is, so that whoever switches it off empties what was written before
  const [held] = org.begins
    ? await tx.named('orgs.days_begin')`select 1 from organizations where id = ${tx.orgId} and ${SHOWS(tx)} for no key update skip locked`
    : await tx.named('orgs.days_hold')`select 1 from organizations where id = ${tx.orgId} and ${SHOWS(tx)} and member_days_since is not null for key share skip locked`
  if (!held) return false
  if (org.begins) await begin(tx, org.today)
  const changed = await tx.named('orgs.days_write')`
    update memberships m set
      used_on = case when ${came.withToken} then m.used_on else greatest(m.used_on, ${org.today}::date) end,
      token_used_on = case when ${came.withToken} then greatest(m.token_used_on, ${org.today}::date) else m.token_used_on end,
      signed_in_on = case when ${isNew} then ${signed}::date else m.signed_in_on end,
      signed_in_by = case when ${isNew} then ${signedIn?.by ?? null}::text else m.signed_in_by end
    from (select user_id from memberships where org_id = ${tx.orgId} and user_id = ${userId} for no key update skip locked) n
    where m.org_id = ${tx.orgId} and m.user_id = n.user_id returning 1`
  return changed.length > 0
}

/** The first day that is written down: what the audit log and the tokens say of the days before goes with it. When somebody signed in stands in neither. */
async function begin(tx: OrgTx, today: string): Promise<void> {
  await tx.named('orgs.days_since')`update organizations set member_days_since = ${today}::date where id = ${tx.orgId}`
  await tx.named('orgs.days_before')`
    with log as (
      select actor_id, max(day) as day from audit_day_actors where org_id = ${tx.orgId} and actor_type = 'user' group by actor_id
    ), token as (
      select t.user_id, max((t.last_used_at at time zone (select ${ZONE(tx)} from organizations where id = ${tx.orgId}))::date) as day
      from api_tokens t where t.org_id = ${tx.orgId} and t.kind = 'personal' and t.last_used_at is not null group by t.user_id
    ), one as (select user_id from memberships where org_id = ${tx.orgId} for no key update skip locked)
    update memberships m set used_on = case when l.day > ${today}::date then ${today}::date else l.day end, token_used_on = case when t.day > ${today}::date then ${today}::date else t.day end
    from one left join log l on l.actor_id = one.user_id::text left join token t on t.user_id = one.user_id
    where m.org_id = ${tx.orgId} and m.user_id = one.user_id and (l.day is not null or t.day is not null)`
}

/** The organisation shows nobody what single people do any more: what was written goes. Whoever calls this holds the row of the organisation. */
export async function forgetDays(tx: OrgTx): Promise<void> {
  await tx.named('orgs.days_forget_since')`update organizations set member_days_since = null where id = ${tx.orgId} and member_days_since is not null`
  await tx.named('orgs.days_forget')`
    update memberships set signed_in_on = null, signed_in_by = null, used_on = null, token_used_on = null
    where org_id = ${tx.orgId} and (signed_in_on is not null or used_on is not null or token_used_on is not null)`
}

export interface MemberDays {
  see(principal: Principal, orgId: string, userId: string): void
  /** Everything that was seen until now is written, or could not be. */
  settled(): Promise<void>
}

export function memberDays(env: { db: Db; now: () => number; logger: Logger; isOn: (orgId: string, userId: string) => boolean }): MemberDays {
  const known = new Map<string, number>()
  const open = new Set<Promise<void>>()
  return {
    see(principal, orgId, userId) {
      const came = cameOf(principal)
      if (!came) return
      const now = env.now()
      const key = `${orgId} ${userId} ${came.key}`
      if ((known.get(key) ?? 0) > now) return
      if (!env.isOn(orgId, userId)) return
      if (known.size >= REMEMBERED) known.clear()
      // before it is written: ten requests of one page are one visit
      known.set(key, now + AGAIN_MS)
      const writing: Promise<void> = env.db
        .withOrg(orgId, (tx) => write(tx, userId, came, new Date(now)), { userId, name: 'orgs.days' })
        .then((isDone) => { if (!isDone) known.delete(key) })
        .catch((err: unknown) => {
          known.delete(key)
          env.logger.warn('The day of a member could not be written down', { event: 'orgs.days_failed', org_id: orgId, err })
        })
        .finally(() => open.delete(writing))
      open.add(writing)
    },
    async settled() { while (open.size > 0) await Promise.all(open) },
  }
}
