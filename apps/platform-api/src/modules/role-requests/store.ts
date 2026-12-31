/**
 * A viewer asks for the role Editor (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor): the table
 * `role_requests`.
 *
 * A member has one open request. It ends when an administrator decides, after 30 days, or when they became an editor or more
 * some other way: nothing has to close it then, because only the requests of viewers are read. After a declined one they can
 * ask again 7 days later, which is when the row is gone (privacy/retention-job.ts). Whose role comes from a group of the
 * company's directory asks there: a role given here would last until their next sign-in (modules/sso/group-roles.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { isViewOnly, type OrgRole, ROLE_REQUEST_AGAIN_DAYS, ROLE_REQUEST_DAYS, type RoleAsk, type RoleAskResponse, type RoleRequest } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { isOwnerRow, isViewerRow, memberMay, type Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor, type Actor, type OrgStore } from '../orgs/store.ts'

const DAY = 86_400_000
const ADMINISTRATORS = 3

interface Row {
  id: string
  user_id: string
  email: string | null
  name: string | null
  note: string | null
  created_at: Date
  expires_at: Date
}

const requestJson = (r: Row): RoleRequest => ({
  id: r.id,
  userId: r.user_id,
  email: r.email,
  name: r.name,
  note: r.note,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
})

/** How many viewers ask now, and the one who has waited longest. */
export async function openRoleRequests(tx: OrgTx, now: Date): Promise<{ people: number; first: { name: string | null; email: string | null; at: Date } | null }> {
  const [row] = await tx.named('role_requests.open')<{ people: number; name: string | null; email: string | null; created_at: Date }>`
    select count(*) over ()::int as people, nullif(btrim(u.display_name), '') as name, u.primary_email::text as email, r.created_at
    from role_requests r
    join memberships m on m.org_id = r.org_id and m.user_id = r.user_id and ${isViewerRow(tx)} and m.role_group is null
    join users u on u.id = r.user_id
    where r.org_id = ${tx.orgId} and r.decided_at is null and r.expires_at > ${now}
    order by r.created_at, r.id limit 1`
  return row ? { people: row.people, first: { name: row.name, email: row.email, at: row.created_at } } : { people: 0, first: null }
}

export class RoleRequestStore {
  constructor(
    private readonly now: () => number,
    private readonly audit: AuditSink,
    private readonly orgs: OrgStore,
  ) {}

  private async record(tx: OrgTx, actor: Actor, action: Extract<AuditAction, `role_request.${string}`>, target: { type: 'role_request' | 'user'; id: string }, details: Record<string, unknown>): Promise<void> {
    await this.audit.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: 'user', id: actor.userId },
        target,
        outcome: 'success',
        details: details as never,
        requestId: actor.requestId,
        ip: actor.ip,
        userAgent: actor.userAgent,
      },
      tx,
    )
  }

  private async askOf(tx: OrgTx, userId: string): Promise<RoleAsk> {
    const [member] = await tx.named('role_requests.member')<{ role: OrgRole; role_group: string | null }>`
      select role, role_group from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
    if (!isViewOnly(member?.role)) return { state: 'none' }
    if (member.role_group !== null) return { state: 'group', group: member.role_group }
    const now = new Date(this.now())
    const [last] = await tx.named('role_requests.last')<{ created_at: Date; expires_at: Date; decided_at: Date | null; accepted: boolean | null }>`
      select created_at, expires_at, decided_at, accepted from role_requests
      where org_id = ${tx.orgId} and user_id = ${userId} order by created_at desc, id desc limit 1`
    if (last && !last.decided_at && last.expires_at > now) return { state: 'waiting', at: last.created_at.toISOString() }
    if (last?.decided_at && last.accepted === false) {
      const from = new Date(last.decided_at.getTime() + ROLE_REQUEST_AGAIN_DAYS * DAY)
      if (from > now) return { state: 'declined', at: last.decided_at.toISOString(), from: from.toISOString() }
    }
    return { state: 'open' }
  }

  /** What the member can do now, and the names of who decides. */
  async get(tx: OrgTx, userId: string): Promise<RoleAskResponse> {
    const administrators = await tx.named('role_requests.administrators')<{ name: string }>`
      select left(btrim(u.display_name), 200) as name from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId} and ${memberMay(tx, 'member.role.update')} and btrim(coalesce(u.display_name, '')) <> ''
      order by ${isOwnerRow(tx)} desc, m.created_at, m.user_id
      limit ${ADMINISTRATORS}`
    return { ask: await this.askOf(tx, userId), administrators: administrators.map((r) => r.name) }
  }

  /** Asks (`role_request.made`), unless a request is open already, which stays as it is. `made`: the new one, for the administrators. */
  async make(tx: OrgTx, actor: Actor, note: string | null): Promise<{ id: string } | null> {
    await tx.named('role_requests.lock')`select pg_advisory_xact_lock(hashtextextended(${`role_requests:${tx.orgId}:${actor.userId}`}, 0))`
    const before = await this.askOf(tx, actor.userId)
    if (before.state === 'waiting') return null
    if (before.state === 'none') throw new ApiError('conflict', 'You are an editor or more here already.', { details: { reason: 'not_needed' } })
    if (before.state === 'group') throw new ApiError('conflict', 'Your role comes from a group of your company’s directory. Ask there.', { details: { reason: 'role_from_group' } })
    if (before.state === 'declined') throw new ApiError('conflict', 'An administrator declined your request. You can ask again later.', { details: { reason: 'declined', from: before.from } })
    const now = new Date(this.now())
    // one that ran out makes room for the new one
    await tx.named('role_requests.drop_expired')`delete from role_requests where org_id = ${tx.orgId} and user_id = ${actor.userId} and decided_at is null`
    const id = Bun.randomUUIDv7()
    await tx.named('role_requests.insert')`
      insert into role_requests (id, org_id, user_id, note, created_at, expires_at)
      values (${id}, ${tx.orgId}, ${actor.userId}, ${note}, ${now}, ${new Date(now.getTime() + ROLE_REQUEST_DAYS * DAY)})`
    await this.record(tx, actor, 'role_request.made', { type: 'role_request', id }, { role: 'editor' })
    return { id }
  }

  async list(tx: OrgTx, page: { limit: number; cursor?: string | undefined }): Promise<{ items: RoleRequest[]; nextCursor: string | null }> {
    const after = decodeCursor(page.cursor)
    const rows = await tx.named('role_requests.list')<Row & { us: string }>`
      select r.id, r.user_id, u.primary_email::text as email, left(nullif(btrim(u.display_name), ''), 200) as name, r.note, r.created_at, r.expires_at,
        (extract(epoch from r.created_at) * 1000000)::bigint::text as us
      from role_requests r
      join memberships m on m.org_id = r.org_id and m.user_id = r.user_id and ${isViewerRow(tx)} and m.role_group is null
      join users u on u.id = r.user_id
      where r.org_id = ${tx.orgId} and r.decided_at is null and r.expires_at > ${new Date(this.now())}
        and (${after?.us ?? null}::bigint is null
             or (r.created_at, r.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
      order by r.created_at, r.id
      limit ${page.limit + 1}`
    const items = rows.slice(0, page.limit)
    const last = items.at(-1)
    return { items: items.map(requestJson), nextCursor: rows.length > page.limit && last ? encodeCursor(last.us, last.id) : null }
  }

  /** The person of an open request, held until the transaction ends; 404 for any other. */
  private async held(tx: OrgTx, id: string): Promise<string> {
    const [row] = await tx.named('role_requests.hold')<{ user_id: string }>`
      select user_id from role_requests
      where org_id = ${tx.orgId} and id = ${id} and decided_at is null and expires_at > ${new Date(this.now())} for update`
    if (!row) throw new ApiError('not_found')
    return row.user_id
  }

  private async decide(tx: OrgTx, actor: Actor, id: string, accepted: boolean): Promise<void> {
    await tx.named('role_requests.decide')`
      update role_requests set decided_at = ${new Date(this.now())}, decided_by = ${actor.userId}, accepted = ${accepted} where org_id = ${tx.orgId} and id = ${id}`
  }

  /** The viewer is an editor from now on: `role_request.accepted`, beside the `member.role_changed` of any change of a role. */
  async accept(tx: OrgTx, actor: Actor, caller: Who, id: string): Promise<{ userId: string }> {
    const userId = await this.held(tx, id)
    // the role is the one of now: somebody may have changed it since, or a group may give it
    const [member] = await tx.named('role_requests.member_hold')<{ role: OrgRole; role_group: string | null }>`
      select role, role_group from memberships where org_id = ${tx.orgId} and user_id = ${userId} for update`
    if (!isViewOnly(member?.role)) throw new ApiError('not_found')
    if (member.role_group !== null) throw new ApiError('conflict', 'Their role comes from a group of your company’s directory by now.', { details: { reason: 'role_from_group' } })
    await this.orgs.updateRole(tx, actor, caller, userId, 'editor')
    await this.decide(tx, actor, id, true)
    await this.record(tx, actor, 'role_request.accepted', { type: 'user', id: userId }, { request_id: id, role: 'editor' })
    return { userId }
  }

  async decline(tx: OrgTx, actor: Actor, id: string): Promise<void> {
    const userId = await this.held(tx, id)
    await this.decide(tx, actor, id, false)
    await this.record(tx, actor, 'role_request.declined', { type: 'role_request', id }, { user_id: userId })
  }
}
