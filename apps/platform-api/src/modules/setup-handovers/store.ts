/**
 * Steps of an organisation's setup handed over to a colleague (docs/cloud/setup.md): the table `setup_handovers`.
 *
 * A link works like an invitation's (modules/orgs/invitation-token.ts): 32 random bytes after `#`, stored as their SHA-256,
 * for 7 days, and only for whoever confirmed the address it was sent to. It makes nobody a member: what it opens are the
 * routes of its step (authz/handover-routes.ts).
 *
 * A step is open while `expires_at` lies ahead and it was not taken back (`revoked_at`), and nothing else is asked anywhere.
 * So a colleague who says that they are done (`finish`) ends it by moving `expires_at` to that moment.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { roleAllows, SETUP_HANDOVER_COLLEAGUES, SETUP_HANDOVER_DAYS, SETUP_HANDOVER_KEPT_DAYS, SETUP_HANDOVERS_SHOWN, type OrgRole, type SetupHandoverStepName } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { randomToken, sha256 } from '../identity/tokens.ts'
import { emailHash, maskEmail } from '../orgs/invitation-token.ts'

const DAY_MS = 86_400_000
export const HANDOVER_TTL_MS = SETUP_HANDOVER_DAYS * DAY_MS

/** The action each step needs; the routes of handover-routes.ts ask for the same. */
export const STEP_ACTIONS = { sign_in: 'org.sso.manage', git: 'git.installation.manage', limits: 'org.update' } as const satisfies Record<SetupHandoverStepName, string>

export interface HandoverActor {
  userId: string
  requestId: string
  ip: string | null
  userAgent: string | null
}

export interface HandoverRow {
  id: string
  step: SetupHandoverStepName
  email: string
  createdAt: Date
  expiresAt: Date
  acceptedAt: Date | null
  finishedAt: Date | null
  note: string | null
}

/** The link the colleague opens: the token after `#`, so no server and no `Referer` header sees it. */
export function handoverUrl(publicUrl: string, token: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/setup-step#token=${token}`
}

const COLUMNS = (tx: Tx) => tx.fragment`id, step, email::text as email, created_at as "createdAt", expires_at as "expiresAt", accepted_at as "acceptedAt", finished_at as "finishedAt", note`

const keptSince = (now: Date) => new Date(now.getTime() - SETUP_HANDOVER_KEPT_DAYS * DAY_MS)

/** The steps that colleagues have now or have a link to, then those that ended or were finished in the last days. */
export async function listedHandovers(tx: OrgTx, now: Date): Promise<HandoverRow[]> {
  return tx.named('setup.handovers')<HandoverRow>`
    select ${COLUMNS(tx)} from setup_handovers where org_id = ${tx.orgId} and revoked_at is null and expires_at > ${keptSince(now)}
    order by expires_at <= ${now}, step, created_at, id limit ${SETUP_HANDOVERS_SHOWN}`
}

/** Who hears about a step: whoever handed it over, while they may still decide about it; else everybody who may. */
export async function decidersOf(tx: OrgTx, step: SetupHandoverStepName, handedBy: string | null): Promise<string[]> {
  const rows = await tx.named('setup.handover_deciders')<{ userId: string; role: OrgRole }>`
    select user_id::text as "userId", role from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`
  const may = rows.filter((m) => roleAllows(m.role, STEP_ACTIONS[step])).map((m) => m.userId)
  return handedBy !== null && may.includes(handedBy) ? [handedBy] : may
}

/** Which steps are done, whoever did them: what each settings page changed. */
export async function stepsDone(tx: OrgTx): Promise<Record<SetupHandoverStepName, boolean>> {
  const [row] = await tx.named('setup.steps_done')<Record<SetupHandoverStepName, boolean>>`
    select exists (select 1 from org_identity_providers where org_id = ${tx.orgId} and state = 'active') as sign_in,
      exists (select 1 from git_installations where org_id = ${tx.orgId} and removed_at is null) as git,
      exists (select 1 from org_ai_policies where org_id = ${tx.orgId} and version > 0 and updated_by is not null)
        or exists (select 1 from org_agent_limits where org_id = ${tx.orgId}) as limits`
  return row!
}

export class HandoverStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly audit: AuditSink,
  ) {}

  private async record(tx: OrgTx, actor: HandoverActor, action: Extract<AuditAction, `setup.${string}`>, id: string, details: Record<string, unknown>): Promise<void> {
    await this.audit.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: 'user', id: actor.userId },
        target: { type: 'setup_handover', id },
        outcome: 'success',
        details: details as never,
        requestId: actor.requestId,
        ip: actor.ip,
        userAgent: actor.userAgent?.slice(0, 512) ?? null,
      },
      tx,
    )
  }

  /** One change of the organisation's handovers at a time, so the count of `requireRoom` holds. */
  private async lock(tx: OrgTx): Promise<void> {
    await tx.named('setup.handover_lock')`select 1 from organizations where id = ${tx.orgId} for no key update`
  }

  /** 409 when as many colleagues have the step as may at the same time. */
  private async requireRoom(tx: OrgTx, step: SetupHandoverStepName, now: Date): Promise<void> {
    const [row] = await tx.named('setup.handover_count')<{ n: number }>`
      select count(*)::int as n from setup_handovers where org_id = ${tx.orgId} and step = ${step} and revoked_at is null and expires_at > ${now}`
    if (row!.n < SETUP_HANDOVER_COLLEAGUES) return
    throw new ApiError('conflict', `${SETUP_HANDOVER_COLLEAGUES} colleagues have this step already. Take it back from one of them first.`, { details: { reason: 'too_many_colleagues', max: SETUP_HANDOVER_COLLEAGUES } })
  }

  /** Hands a step over (`setup.handed_over`), beside whoever has it already. The same address again gets a new link instead of its old one. */
  async create(tx: OrgTx, actor: HandoverActor, input: { step: SetupHandoverStepName; email: string }): Promise<{ row: HandoverRow; token: string; tokenHash: Uint8Array }> {
    const now = new Date(this.now())
    await this.lock(tx)
    const [replaced] = await tx.named('setup.handover_replace')<{ id: string }>`
      update setup_handovers set revoked_at = ${now} where org_id = ${tx.orgId} and step = ${input.step} and email = ${input.email} and revoked_at is null returning id`
    await this.requireRoom(tx, input.step, now)
    const token = randomToken()
    const tokenHash = sha256(token)
    const id = Bun.randomUUIDv7()
    const [row] = await tx.named('setup.handover_insert')<HandoverRow>`
      insert into setup_handovers (id, org_id, step, email, token_hash, handed_by, created_at, expires_at)
      values (${id}, ${tx.orgId}, ${input.step}, ${input.email}, ${Buffer.from(tokenHash)}, ${actor.userId}, ${now}, ${new Date(now.getTime() + HANDOVER_TTL_MS)}) returning ${COLUMNS(tx)}`
    await this.record(tx, actor, 'setup.handed_over', id, { step: input.step, email_sha256: emailHash(input.email), ...(replaced ? { replaced_handover_id: replaced.id } : {}) })
    return { row: row!, token, tokenHash }
  }

  /**
   * 7 days from now for a step that is open, that ended, or that its colleague said is done (`setup.handover_extended`): what they
   * had open they have again. The link is a new one, as with an invitation that is sent again: only its hash was kept.
   */
  async extend(tx: OrgTx, actor: HandoverActor, id: string): Promise<{ row: HandoverRow; token: string; tokenHash: Uint8Array }> {
    const now = new Date(this.now())
    await this.lock(tx)
    const [found] = await tx.named('setup.handover_extend_of')<{ step: SetupHandoverStepName; isOpen: boolean }>`
      select step, expires_at > ${now} as "isOpen" from setup_handovers where org_id = ${tx.orgId} and id = ${id} and revoked_at is null and expires_at > ${keptSince(now)} for update`
    if (!found) throw new ApiError('not_found')
    if (!found.isOpen) await this.requireRoom(tx, found.step, now)
    const token = randomToken()
    const tokenHash = sha256(token)
    const [row] = await tx.named('setup.handover_extend')<HandoverRow>`
      update setup_handovers set token_hash = ${Buffer.from(tokenHash)}, expires_at = ${new Date(now.getTime() + HANDOVER_TTL_MS)}, handed_by = ${actor.userId}, finished_at = null, note = null, ending_told_at = null
      where org_id = ${tx.orgId} and id = ${id} returning ${COLUMNS(tx)}`
    await this.record(tx, actor, 'setup.handover_extended', id, { step: found.step })
    return { row: row!, token, tokenHash }
  }

  /** The step of a handover that is listed, for the right that changing it needs; 404 for any other. */
  async stepOf(tx: OrgTx, id: string): Promise<SetupHandoverStepName> {
    const [row] = await tx.named('setup.handover_step')<{ step: SetupHandoverStepName }>`select step from setup_handovers where org_id = ${tx.orgId} and id = ${id} and revoked_at is null`
    if (!row) throw new ApiError('not_found')
    return row.step
  }

  /** Takes a step back (`setup.handover_revoked`): the link and what it opened stop at once. */
  async revoke(tx: OrgTx, actor: HandoverActor, id: string): Promise<void> {
    const [row] = await tx.named('setup.handover_revoke')<{ step: SetupHandoverStepName }>`
      update setup_handovers set revoked_at = ${new Date(this.now())} where org_id = ${tx.orgId} and id = ${id} and revoked_at is null returning step`
    if (!row) throw new ApiError('not_found')
    await this.record(tx, actor, 'setup.handover_revoked', id, { step: row.step })
  }

  /** The handover of a link, while it is open (system task `invitations.lookup`: the person has nothing to do with the organisation yet). */
  async byToken(hash: Uint8Array): Promise<{ id: string; orgId: string; step: SetupHandoverStepName; email: string; expiresAt: Date; orgName: string; askedBy: string | null } | null> {
    const rows = await this.db.system(
      'invitations.lookup',
      (tx) => tx.named('setup.handover_by_token')<{ id: string; orgId: string; step: SetupHandoverStepName; email: string; expiresAt: Date; orgName: string; askedBy: string | null }>`
        select h.id, h.org_id as "orgId", h.step, h.email::text as email, h.expires_at as "expiresAt", o.name as "orgName", nullif(btrim(u.display_name), '') as "askedBy"
        from setup_handovers h join organizations o on o.id = h.org_id and o.deleted_at is null and o.suspended_at is null
        left join users u on u.id = h.handed_by and u.deleted_at is null
        where h.token_hash = ${Buffer.from(hash)} and h.revoked_at is null and h.expires_at > ${new Date(this.now())}`,
      { name: 'setup.handover_by_token' },
    )
    return rows[0] ?? null
  }

  /**
   * The colleague opens their link (`setup.handover_accepted`, once): their confirmed address must be the one it was sent to.
   * Again, for whoever has it already, it answers the same, so the link opens the step for all of its days.
   */
  async accept(actor: HandoverActor, found: { id: string; orgId: string }): Promise<void> {
    await this.db.withOrg(
      found.orgId,
      async (tx) => {
        const now = new Date(this.now())
        const [row] = await tx.named('setup.handover_accept_lock')<{ email: string; step: SetupHandoverStepName; acceptedBy: string | null; expiresAt: Date; revokedAt: Date | null }>`
          select email::text as email, step, accepted_by as "acceptedBy", expires_at as "expiresAt", revoked_at as "revokedAt" from setup_handovers where org_id = ${tx.orgId} and id = ${found.id} for update`
        if (!row || row.revokedAt || row.expiresAt.getTime() <= now.getTime()) throw new ApiError('not_found')
        const [me] = await tx.named('setup.handover_me')<{ email: string | null; verified: boolean }>`
          select primary_email::text as email, email_verified as verified from users where id = ${actor.userId} and deleted_at is null`
        const target = { org_id: tx.orgId, setup_handover_id: found.id }
        if (!me?.verified || !me.email) {
          throw new AuthzRefusal('setup_handover.accept', 'email_unverified', 'forbidden', { message: 'Verify your email address to open this step.', details: { reason: 'email_unverified' }, target })
        }
        if (me.email.toLowerCase() !== row.email.toLowerCase()) {
          throw new AuthzRefusal('setup_handover.accept', 'email_mismatch', 'forbidden', {
            message: 'This link was sent to another email address.',
            details: { reason: 'email_mismatch', invitedEmail: maskEmail(row.email) },
            target,
          })
        }
        if (row.acceptedBy === actor.userId) return
        await tx.named('setup.handover_accept')`update setup_handovers set accepted_at = ${now}, accepted_by = ${actor.userId} where org_id = ${tx.orgId} and id = ${found.id}`
        await this.record(tx, actor, 'setup.handover_accepted', found.id, { step: row.step })
      },
      { userId: actor.userId, name: 'setup.handover_accept' },
    )
  }

  /** The colleague is done (`setup.handover_finished`): the step closes for them, and `told` hears it in the same transaction. */
  async finish(actor: HandoverActor, id: string, note: string | null, told: (tx: OrgTx, h: { id: string; step: SetupHandoverStepName; handedBy: string | null; note: string | null; at: Date }) => Promise<unknown>): Promise<void> {
    const mine = (await this.mine(actor.userId)).find((h) => h.id === id)
    if (!mine) throw new ApiError('not_found')
    await this.db.withOrg(
      mine.orgId,
      async (tx) => {
        const now = new Date(this.now())
        const [row] = await tx.named('setup.handover_finish')<{ step: SetupHandoverStepName; handedBy: string | null }>`
          update setup_handovers set finished_at = ${now}, expires_at = least(${now}, now()), note = ${note}
          where org_id = ${tx.orgId} and id = ${id} and accepted_by = ${actor.userId} and revoked_at is null and expires_at > now() returning step, handed_by::text as "handedBy"`
        // taken back, or finished in another tab, at this very moment
        if (!row) throw new ApiError('not_found')
        await this.record(tx, actor, 'setup.handover_finished', id, { step: row.step, with_note: note !== null })
        await told(tx, { id, ...row, note, at: now })
      },
      { userId: actor.userId, name: 'setup.handover_finish' },
    )
  }

  /** Every step the person has now, in every organisation. */
  async mine(userId: string): Promise<Array<{ id: string; orgId: string; slug: string; orgName: string; step: SetupHandoverStepName; askedBy: string | null; expiresAt: Date }>> {
    return this.db.withUser(
      userId,
      (tx) => tx.named('setup.my_handovers')<{ id: string; orgId: string; slug: string; orgName: string; step: SetupHandoverStepName; askedBy: string | null; expiresAt: Date }>`
        select id, org_id as "orgId", slug, org_name as "orgName", step, left(asked_by, 200) as "askedBy", expires_at as "expiresAt" from my_setup_handovers()`,
      { name: 'setup.my_handovers' },
    )
  }
}
