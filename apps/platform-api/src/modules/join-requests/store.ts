/**
 * Asking to be let in (docs/cloud/organisations-and-roles.md#asking-to-be-let-in): somebody whose company has confirmed the
 * domain of their address, and takes nobody in by the domain alone, asks its administrators. The table `join_requests`.
 *
 * A person has one open request. It ends when an administrator decides, after 30 days, or when they became a member some
 * other way: nothing has to close it then, because a member's request is never read. After a declined one they can ask again
 * 7 days later, which is when the row is gone (privacy/retention-job.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { JOIN_REQUEST_AGAIN_DAYS, JOIN_REQUEST_DAYS, type CompanyAsk, type InvitableRole, type JoinRequest } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { emailHash } from '../orgs/invitation-token.ts'
import { decodeCursor, encodeCursor, type Actor, type OrgStore } from '../orgs/store.ts'

const DAY = 86_400_000

interface Row {
  id: string
  email: string
  name: string | null
  note: string | null
  created_at: Date
  expires_at: Date
}

const requestJson = (r: Row): JoinRequest => ({ id: r.id, email: r.email, name: r.name, note: r.note, createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString() })

/** What the person can do now: ask, wait for the administrators, or wait until they can ask again. */
export async function askOf(tx: OrgTx, userId: string, now: Date): Promise<CompanyAsk> {
  const [last] = await tx.named('join_requests.last')<{ created_at: Date; expires_at: Date; decided_at: Date | null; accepted: boolean | null }>`
    select created_at, expires_at, decided_at, accepted from join_requests
    where org_id = ${tx.orgId} and user_id = ${userId} order by created_at desc, id desc limit 1`
  if (last && !last.decided_at && last.expires_at > now) return { state: 'waiting', at: last.created_at.toISOString() }
  if (last?.decided_at && last.accepted === false) {
    const from = new Date(last.decided_at.getTime() + JOIN_REQUEST_AGAIN_DAYS * DAY)
    if (from > now) return { state: 'declined', at: last.decided_at.toISOString(), from: from.toISOString() }
  }
  return { state: 'open' }
}

/** How many people who are no members ask now, and the one who has waited longest. */
export async function openRequests(tx: OrgTx, now: Date): Promise<{ people: number; first: { name: string | null; email: string; at: Date } | null }> {
  const rows = await tx.named('join_requests.open')<{ people: number; name: string | null; email: string; created_at: Date }>`
    select count(*) over ()::int as people, r.name, r.email::text as email, r.created_at from join_requests r
    where r.org_id = ${tx.orgId} and r.decided_at is null and r.expires_at > ${now}
      and not exists (select 1 from memberships m where m.org_id = r.org_id and m.user_id = r.user_id)
    order by r.created_at, r.id limit 1`
  const [row] = rows
  return row ? { people: row.people, first: { name: row.name, email: row.email, at: row.created_at } } : { people: 0, first: null }
}

export class JoinRequestStore {
  constructor(
    private readonly now: () => number,
    private readonly audit: AuditSink,
    private readonly orgs: OrgStore,
  ) {}

  private async record(tx: OrgTx, actor: Actor, action: Extract<AuditAction, `join_request.${string}`>, target: { type: 'join_request' | 'user'; id: string }, details: Record<string, unknown>): Promise<void> {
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

  /**
   * Asks (`join_request.made`), unless a request is open already, which stays as it is. The caller has checked that the
   * person's address is at a domain of the organisation. `made`: the request that is new, for the administrators.
   */
  async ask(tx: OrgTx, actor: Actor, person: { email: string; name: string | null; note: string | null }): Promise<{ ask: CompanyAsk; made: { id: string } | null }> {
    const now = new Date(this.now())
    await tx.named('join_requests.lock')`select pg_advisory_xact_lock(hashtextextended(${`join_requests:${tx.orgId}:${actor.userId}`}, 0))`
    const before = await askOf(tx, actor.userId, now)
    if (before.state === 'waiting') return { ask: before, made: null }
    if (before.state === 'declined') throw new ApiError('conflict', 'An administrator declined your request. You can ask again later.', { details: { reason: 'declined', from: before.from } })
    // one that ran out makes room for the new one
    await tx.named('join_requests.drop_expired')`delete from join_requests where org_id = ${tx.orgId} and user_id = ${actor.userId} and decided_at is null`
    const id = Bun.randomUUIDv7()
    await tx.named('join_requests.insert')`
      insert into join_requests (id, org_id, user_id, email, name, note, created_at, expires_at)
      values (${id}, ${tx.orgId}, ${actor.userId}, ${person.email}, ${person.name}, ${person.note}, ${now}, ${new Date(now.getTime() + JOIN_REQUEST_DAYS * DAY)})`
    await this.record(tx, actor, 'join_request.made', { type: 'join_request', id }, { email_sha256: emailHash(person.email) })
    return { ask: { state: 'waiting', at: now.toISOString() }, made: { id } }
  }

  async list(tx: OrgTx, page: { limit: number; cursor?: string | undefined }): Promise<{ items: JoinRequest[]; nextCursor: string | null }> {
    const after = decodeCursor(page.cursor)
    const rows = await tx.named('join_requests.list')<Row & { us: string }>`
      select r.id, r.email::text as email, r.name, r.note, r.created_at, r.expires_at, (extract(epoch from r.created_at) * 1000000)::bigint::text as us
      from join_requests r
      where r.org_id = ${tx.orgId} and r.decided_at is null and r.expires_at > ${new Date(this.now())}
        and not exists (select 1 from memberships m where m.org_id = r.org_id and m.user_id = r.user_id)
        and (${after?.us ?? null}::bigint is null
             or (r.created_at, r.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
      order by r.created_at, r.id
      limit ${page.limit + 1}`
    const items = rows.slice(0, page.limit)
    const last = items.at(-1)
    return { items: items.map(requestJson), nextCursor: rows.length > page.limit && last ? encodeCursor(last.us, last.id) : null }
  }

  /** An open request, held until the transaction ends; 404 for any other. */
  private async held(tx: OrgTx, id: string): Promise<{ userId: string; email: string }> {
    const [row] = await tx.named('join_requests.hold')<{ user_id: string; email: string }>`
      select user_id, email::text as email from join_requests
      where org_id = ${tx.orgId} and id = ${id} and decided_at is null and expires_at > ${new Date(this.now())} for update`
    if (!row) throw new ApiError('not_found')
    return { userId: row.user_id, email: row.email }
  }

  /** The person becomes a member with this role (`join_request.accepted`), while a seat is free. */
  async accept(tx: OrgTx, actor: Actor, id: string, role: InvitableRole): Promise<{ userId: string }> {
    const { userId, email } = await this.held(tx, id)
    await this.orgs.addAsked(tx, actor, { userId, email, role })
    await tx.named('join_requests.accept')`
      update join_requests set decided_at = ${new Date(this.now())}, decided_by = ${actor.userId}, accepted = true, role = ${role} where org_id = ${tx.orgId} and id = ${id}`
    await this.record(tx, actor, 'join_request.accepted', { type: 'user', id: userId }, { request_id: id, role })
    return { userId }
  }

  async decline(tx: OrgTx, actor: Actor, id: string): Promise<void> {
    const { userId } = await this.held(tx, id)
    await tx.named('join_requests.decline')`
      update join_requests set decided_at = ${new Date(this.now())}, decided_by = ${actor.userId}, accepted = false where org_id = ${tx.orgId} and id = ${id}`
    await this.record(tx, actor, 'join_request.declined', { type: 'join_request', id }, { user_id: userId })
  }
}
