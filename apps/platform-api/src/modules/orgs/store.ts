/**
 * The organisation tables (PLT-04): organisations, memberships, invitations and slugs.
 *
 * Inside an organisation route everything runs on the transaction the binder opened (`withOrg(orgId, { userId })`,
 * where the caller's membership was read), so a lookup by id is `where org_id = <the path's organisation>` and
 * row-level security hides other organisations' rows even if a query forgot it. Across organisations:
 * - the caller's own organisations and memberships (`GET /api/v1/orgs`, `/me`) run through `Db.withUser`;
 * - creating an organisation runs in `withOrg(<new id>)`, which also shows the caller's own memberships;
 * - a person's personal space (ADR 0014) is an organisation with `personal` set, made the same way by
 *   `ensurePersonalSpace`; `decide()` (authz/authorize.ts) refuses what a space of one person cannot have;
 * - finding an invitation by its token, before the person is a member, is the system task `invitations.lookup`;
 * - taking a slug whose 30-day reservation by another organisation has ended deletes that reservation through
 *   `retention.sweep` (row-level security hides it otherwise).
 *
 * Times that rules depend on (deletion, invitation expiry and closing, slug reservations) come from the service
 * clock (`now`), so tests can move it.
 */
import { createJobQueue, sqlState, type Db, type OrgTx, type Tx } from '@nexgile/db'
import type { AuditAction } from '../../audit/catalogue.ts'
import { createAuditSink, type AuditActorType, type AuditEventInput, type AuditSink } from '../../audit/sink.ts'
import { type AppLanguageCode, AUDITOR_ACTIONS, DomainJoinRole, type DomainJoinRoleName, FORMER_SLUGS_MAX, type InvitableRole, type InvitationStartRef, isOwner, isRight, mayChangeMember, mayGiveRole, memberAllows, type MemberCreatedAccess, type OrgFileLimit, type OrgRole, PERSONAL_DATA_KINDS, PERSONAL_SPACE_NAME, type PersonalDataPolicy, type RightId, type SetOrgFileLimitBody, standingOf, STUDIO_APPROVER_ACTIONS, type WithdrawCreatedAccessBody, type SetupHandoverStepName } from '@nexgile/platform-client'
import { removedByOthersSinceJoined } from '../../audit/recorded.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { acrossTheirOrganisations, isOwnerRow, standingAcross, type Who } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { knownLanguage } from '../../languages/index.ts'
import { refusesSecretFiles } from '../../knowledge/hide-secrets.ts'
import { acceptsOneByOne } from '../../specs/page-takes/one-by-one.ts'
import { keepsRecordings } from '../../knowledge/recordings/store.ts'
import { tellOpenPages } from '../../notifications/open-pages.ts'
import { realTestDataAllowed } from '../../testing/test-data/store.ts'
import { folded, foldedIn } from '../../text-search/looked-for.ts'
import { personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { describePicturesAllowed } from '../../knowledge/pictures/store.ts'
import { helpersSetOf } from '../../specs/agent-chat/limits.ts'
import { isSwitchedOff } from '../directory/store.ts'
import { chosenFileLimit } from '../file-transfers/limit.ts'
import { MEMBERSHIP_ENDS, runMemberLeavingHooks, runMemberRemovedHooks, runMemberRoleChangedHooks, runOrgCreatedHooks, seatsFull, type MemberRemoved } from './hooks.ts'
import { useUpFirstOwnerLink, type FirstOwnerLink } from '../installation/first-owner.ts'
import { emailHash, INVITATION_TTL_MS, maskEmail, newInvitationToken } from './invitation-token.ts'
import { lastDayOf, toldAtStart } from './last-day.ts'
import { personalSlug, reservationCutoff, SLUG_LEADS_ON_MS, slugsBeside } from './slug.ts'

/**
 * The notification channel of membership changes (PLT-08): a member removed or leaving, an organisation role changed
 * (and both sides of an owner transfer), the organisation deleted (`user_id` null: everyone). Payload
 * `{ org_id, user_id }`, ids only, sent when the transaction of the change commits; the gateway closes the person's
 * open connections with 4106, and their next connection carries the new role.
 */
export const MEMBERSHIP_CHANGED_CHANNEL = 'membership_changed'

/** Whose membership of which organisation a `membership_changed` notification is about; without a person it is everybody's. */
export function parseMembershipChange(payload: string): { orgId: string; userId: string | null } | null {
  try {
    const said = JSON.parse(payload) as { org_id?: unknown; user_id?: unknown } | null
    return typeof said?.org_id === 'string' ? { orgId: said.org_id, userId: typeof said.user_id === 'string' ? said.user_id : null } : null
  } catch {
    return null
  }
}

/** The `membership_changed` notification, sent on commit. */
export async function notifyMembershipChanged(tx: OrgTx, userId: string | null): Promise<void> {
  await tx.named('orgs.membership_notify')`select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, ${JSON.stringify({ org_id: tx.orgId, user_id: userId })})`
}

/** Who did it, for the audit rows the store writes in the transaction of the change. */
export interface Actor {
  userId: string
  /** Null for a change no request made (OPS-07's deletion job removing a deleted person's memberships). */
  requestId: string | null
  ip: string | null
  userAgent: string | null
  /** The API token the change was made with (PLT-14): audited as `api_token`, the person still recorded where a row names one. */
  tokenId?: string
  /**
   * Who the audit row names when the change was not the person's own (OPS-07: support's `admin delete`, the deletion
   * job removing a deleted person's memberships).
   */
  auditActor?: { type: AuditActorType; id: string }
}

/** The company's directory, by the token it calls with. */
export interface DirectoryActor {
  requestId: string | null
  ip: string | null
  userAgent: string | null
  auditActor: { type: 'api_token'; id: string }
}

export interface OrgRow {
  id: string
  slug: string
  name: string
  createdAt: Date
  /** A person's personal space (ADR 0014). */
  personal: boolean
}

/** `config.orgs`. */
export interface OrgLimits {
  maxOrgsPerUser: number
  defaultMaxMembers: number
}

/** Who ends a membership whose last day is over. */
const OVER: Actor = { userId: '', requestId: null, ip: null, userAgent: null, auditActor: { type: 'system', id: MEMBERSHIP_ENDS } }

export interface MemberRow {
  userId: string
  displayName: string | null
  email: string | null
  role: OrgRole
  joinedAt: Date
  /** SGN-10: when the membership ends by itself. */
  endsAt: Date | null
  /** The group of the identity provider that gave the role (#1147, sso/group-roles.ts). */
  roleGroup: string | null
  /** They approve in Studio, whatever their role (`memberAllows`). */
  studioApprover: boolean
  /** They read the audit log, whatever their role (`memberAllows`). */
  auditor: boolean
  /** They deleted their account: a member for some days more, who cannot come. */
  gone: boolean
}

export interface InvitationRow {
  id: string
  email: string
  role: InvitableRole
  invitedBy: string
  createdAt: Date
  expiresAt: Date
}

export interface MembershipRow {
  orgId: string
  slug: string
  name: string
  role: OrgRole
  createdAt: Date
  /** An operator suspended the organisation (OPS-13). */
  suspended?: true
  /** The person's personal space (ADR 0014). */
  personal?: true
  /** The person approves in Studio, whatever their role (`memberAllows`). */
  studioApprover?: true
  /** The person reads the audit log, whatever their role (`memberAllows`). */
  auditor?: true
  /** The rights of the own roles that count for the person (CTL-3). */
  rights?: RightId[]
  /** EVR-5: the language that it starts its people with. Only `meOrganisations` reads it. */
  language?: AppLanguageCode | null
  /** The URL names that the organisation had before, the last one first. Only `meOrganisations` reads them. */
  formerSlugs?: string[]
}

export const ORG_ON_DELETED = 'org.on_deleted'

/** Days a closed (accepted, revoked or expired) invitation is kept, email included, before `invitations.cleanup`. */
export const CLOSED_INVITATION_RETENTION_DAYS = 30

/** Most organisations listed for one person (the schema's cap). */
export const MAX_LISTED_ORGS = 1000

// ---- cursors: (created_at in microseconds, id), base64url ----

export interface Cursor {
  us: string
  id: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function encodeCursor(us: string, id: string): string {
  return Buffer.from(`${us}.${id}`, 'utf8').toString('base64url')
}

/** The position after which the next page starts; 400 `validation_failed` for a cursor this service did not make. */
export function decodeCursor(cursor: string | undefined): Cursor | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^(\d{1,18})\.([0-9a-f-]{36})$/i.exec(text)
  if (!m || !UUID.test(m[2] as string)) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  }
  return { us: m[1] as string, id: (m[2] as string).toLowerCase() }
}

// ---- errors ----

/** `suggestedSlug`: one beside it that nobody has. */
export const slugTaken = (suggestedSlug?: string) => new ApiError('conflict', 'This slug is taken.', { details: { reason: 'slug_taken', ...(suggestedSlug ? { suggestedSlug } : {}) } })
/** What a personal space refuses whoever asks (ADR 0014): 403 `forbidden`, `details.reason: 'personal_space'`. */
const personalSpaceRefusal = (action: string) =>
  new AuthzRefusal(action, 'personal_space', 'forbidden', { message: 'A personal space keeps its name and address.', details: { reason: 'personal_space' } })
const accountDeleted = () => new ApiError('conflict', 'This person deleted their account.', { details: { reason: 'account_deleted' } })
const lastOwner = () => new ApiError('conflict', 'An organisation needs at least one owner.', { details: { reason: 'last_owner' } })
/** Nobody changes or takes out somebody who has a power that only a built-in role gives and that they lack themselves (`mayChangeMember`). */
const protectedMember = (action: 'member.role.update' | 'member.remove', theirs: OrgRole, targetId: string): AuthzRefusal =>
  isOwner(theirs)
    ? new AuthzRefusal(action, 'owner_protected', 'forbidden', { message: action === 'member.remove' ? 'Only an owner can remove an owner.' : 'Only an owner can change an owner or make one.', details: { reason: 'owner_protected' }, target: { user_id: targetId } })
    : new AuthzRefusal(action, 'member_protected', 'forbidden', { message: 'Only somebody with the same role or a higher one can do this.', details: { reason: 'member_protected' }, target: { user_id: targetId } })
/** Nobody gives a built-in role that opens more than they may do themselves (`mayGiveRole`). */
export const notTheirsToGive = (action: string, role: OrgRole, targetId?: string): AuthzRefusal =>
  isOwner(role)
    ? new AuthzRefusal(action, 'owner_protected', 'forbidden', { message: 'Only an owner can change an owner or make one.', details: { reason: 'owner_protected' }, ...(targetId && { target: { user_id: targetId } }) })
    : new AuthzRefusal(action, 'right_missing', 'forbidden', { message: 'You cannot give a role that opens more than you may do yourself.', details: { reason: 'right_missing', role }, ...(targetId && { target: { user_id: targetId } }) })
/** The same for what a member of any role can have besides: approving in Studio, reading the audit log. */
const mustDo = (caller: Who, actions: readonly string[], targetId: string): void => {
  if (!actions.every((action) => memberAllows(standingOf(caller), action))) throw new AuthzRefusal('member.role.update', 'right_missing', 'forbidden', { message: 'You cannot give a right that you do not have yourself.', details: { reason: 'right_missing' }, target: { user_id: targetId } })
}
const membersFull = (max: number) => new ApiError('quota_exceeded', 'This organisation has no free seat.', { details: { limit: 'members', max } })

/** Whoever acts, as the audit log names them. */
export const auditedAs = (actor: Actor): Pick<AuditEventInput<AuditAction>, 'actor' | 'requestId' | 'ip' | 'userAgent'> => ({
  actor: actor.auditActor ?? (actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId }), requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent,
})

/** Text as the member search compares it: without accents, apostrophes and case ("Élodie" is "elodie", "O’Connor" is "oconnor"), as `listMembers` does in SQL. */
export const foldedName = (text: string): string => folded(text.trim())

function isUniqueViolation(err: unknown): boolean {
  return sqlState(err) === '23505'
}

async function lock(tx: Tx, key: string): Promise<void> {
  await tx.named('orgs.lock')`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

export class OrgStore {
  readonly audit: AuditSink

  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly limits: OrgLimits,
    /** PLT-10's sink (`deps.auditSink`); a strict one of its own when absent (tests). */
    audit?: AuditSink,
  ) {
    this.audit = audit ?? createAuditSink({ db, env: 'development' })
  }

  private clock(): Date {
    return new Date(this.now())
  }

  /** One audit row in the change's transaction (PLT-10 `AuditSink`; `details` checked against the catalogue). */
  private record<A extends AuditAction>(tx: OrgTx, actor: Actor, action: A, target: { type: string; id: string }, details: AuditEventInput<A>['details'] = {} as AuditEventInput<A>['details']): Promise<void> {
    return this.audit.record(
      {
        orgId: tx.orgId,
        ...auditedAs(actor),
        action,
        target,
        outcome: 'success',
        details,
      },
      tx,
    )
  }

  // ---- organisations ----

  /**
   * The first slug beside `slug` that nobody has, found by taking them: row-level security hides which are in use, their primary key does
   * not. Only for a transaction that ends in an error, so that none of them stays taken.
   */
  private async freeSlug(tx: OrgTx, slug: string): Promise<string | undefined> {
    const beside = slugsBeside(slug)
    const rows = await tx.named('orgs.slug_free')<{ slug: string }>`
      insert into org_slugs (slug, org_id) select one.slug, ${tx.orgId} from jsonb_array_elements_text((${{ v: beside }}::jsonb)->'v') as one(slug)
      on conflict (slug) do nothing returning slug`
    return beside.find((one) => rows.some((row) => row.slug === one))
  }

  /** The same for an organisation that was not made: in the place of one that is not kept either. */
  private async freeSlugForNew(actor: Actor, slug: string): Promise<string | undefined> {
    const id = Bun.randomUUIDv7()
    const isLooked = new Error('nothing of this is kept')
    let free: string | undefined
    try {
      await this.db.withOrg(
        id,
        async (tx) => {
          await tx.named('orgs.slug_free_org')`insert into organizations (id, slug, name, created_by) values (${id}, ${personalSlug()}, ${slug}, ${actor.userId})`
          free = await this.freeSlug(tx, slug)
          throw isLooked
        },
        { userId: actor.userId, name: 'orgs.slug_free' },
      )
    } catch (err) {
      // without a name to offer, the refusal says that this one is taken
      if (err !== isLooked) return undefined
    }
    return free
  }

  /** Deletes a reservation of `slug` released more than 30 days ago (by any organisation), so it can be taken. */
  private async reclaimSlug(slug: string): Promise<void> {
    const cutoff = reservationCutoff(this.now())
    await this.db.system('retention.sweep', (tx) => tx.sql`delete from org_slugs where slug = ${slug} and released_at is not null and released_at <= ${cutoff}`, {
      name: 'orgs.slug_reclaim',
    })
  }

  /** A new organisation with the caller as its owner (`org.created`). `around` runs in the transaction that makes it, before the first row and after the last: what it throws leaves no organisation. */
  async createOrg(actor: Actor, input: { name: string; slug: string }, around?: { first: (tx: OrgTx) => Promise<void>; last: (tx: OrgTx) => Promise<void> }): Promise<OrgRow> {
    await this.reclaimSlug(input.slug)
    const id = Bun.randomUUIDv7()
    const taken = slugTaken()
    try {
      return await this.db.withOrg(
        id,
        async (tx) => {
          await around?.first(tx)
          // One person's creations one at a time, so the quota holds under parallel requests.
          await lock(tx, `orgs.create:${actor.userId}`)
          const counted = await tx.named('orgs.count_created')<{ n: number }>`
            select count(*)::int as n from memberships m join organizations o on o.id = m.org_id
            where m.user_id = ${actor.userId} and o.created_by = ${actor.userId} and o.deleted_at is null and not o.personal`
          const max = this.limits.maxOrgsPerUser
          if ((counted[0]?.n ?? 0) >= max) {
            throw new ApiError('quota_exceeded', 'You have created as many organisations as allowed.', { details: { limit: 'orgs_per_user', max } })
          }
          const rows = await tx.named('orgs.insert')<{ created_at: Date }>`
            insert into organizations (id, slug, name, created_by) values (${id}, ${input.slug}, ${input.name}, ${actor.userId}) returning created_at`
          const slug = await tx.named('orgs.slug_insert')`insert into org_slugs (slug, org_id) values (${input.slug}, ${id}) on conflict (slug) do nothing returning slug`
          if (slug.length === 0) throw taken
          await tx.named('orgs.member_insert')`insert into memberships (org_id, user_id, role) values (${id}, ${actor.userId}, 'owner')`
          await this.record(tx, actor, 'org.created', { type: 'organization', id }, { slug: input.slug })
          const createdAt = rows[0]?.created_at as Date
          await runOrgCreatedHooks(tx, { orgId: id, createdBy: actor.userId, personal: false, at: createdAt })
          await around?.last(tx)
          return { id, slug: input.slug, name: input.name, createdAt, personal: false }
        },
        { userId: actor.userId, name: 'orgs.create' },
      )
    } catch (err) {
      if (isUniqueViolation(err) || err === taken) throw slugTaken(await this.freeSlugForNew(actor, input.slug))
      throw err
    }
  }

  /** Whether the person has a personal space. */
  async hasPersonalSpace(userId: string): Promise<boolean> {
    const rows = await this.db.withUser(
      userId,
      (tx) => tx.named('orgs.personal_there')`
        select 1 from memberships m join organizations o on o.id = m.org_id
        where m.user_id = ${userId} and o.personal and o.deleted_at is null limit 1`,
      { name: 'orgs.personal_there' },
    )
    return rows.length > 0
  }

  /**
   * The person's personal space (ADR 0014): the one they have, else a new one with them as its owner and only member
   * (`org.created` with `personal: true`). It takes the lock `createOrg` takes, so two requests at once end with one
   * space, and it does not count towards `maxOrgsPerUser`. Its slug is random; one that is taken is drawn again.
   */
  async ensurePersonalSpace(actor: Actor): Promise<{ org: OrgRow; created: boolean }> {
    for (let attempt = 1; ; attempt++) {
      const id = Bun.randomUUIDv7()
      const slug = personalSlug()
      try {
        return await this.db.withOrg(
          id,
          async (tx) => {
            await lock(tx, `orgs.create:${actor.userId}`)
            const mine = await tx.named('orgs.personal_find')<{ id: string; slug: string; name: string; created_at: Date }>`
              select o.id, o.slug, o.name, o.created_at
              from memberships m join organizations o on o.id = m.org_id
              where m.user_id = ${actor.userId} and o.personal and o.deleted_at is null`
            if (mine[0]) return { org: { id: mine[0].id, slug: mine[0].slug, name: mine[0].name, createdAt: mine[0].created_at, personal: true }, created: false }
            const rows = await tx.named('orgs.personal_insert')<{ created_at: Date }>`
              insert into organizations (id, slug, name, created_by, personal) values (${id}, ${slug}, ${PERSONAL_SPACE_NAME}, ${actor.userId}, true) returning created_at`
            const taken = await tx.named('orgs.slug_insert')`insert into org_slugs (slug, org_id) values (${slug}, ${id}) on conflict (slug) do nothing returning slug`
            if (taken.length === 0) throw slugTaken()
            await tx.named('orgs.member_insert')`insert into memberships (org_id, user_id, role) values (${id}, ${actor.userId}, 'owner')`
            await this.record(tx, actor, 'org.created', { type: 'organization', id }, { slug, personal: true })
            const createdAt = rows[0]?.created_at as Date
            await runOrgCreatedHooks(tx, { orgId: id, createdBy: actor.userId, personal: true, at: createdAt })
            return { org: { id, slug, name: PERSONAL_SPACE_NAME, createdAt, personal: true }, created: true }
          },
          { userId: actor.userId, name: 'orgs.personal_create' },
        )
      } catch (err) {
        const slugClash = isUniqueViolation(err) || (err instanceof ApiError && err.code === 'conflict')
        if (!slugClash || attempt >= 3) throw err
      }
    }
  }

  /** The person's organisations with their role, by name. */
  async listForUser(userId: string): Promise<MembershipRow[]> {
    const rows = await this.db.withUser(
      userId,
      (tx) => tx.named('orgs.list')<{ id: string; slug: string; name: string; role: OrgRole; created_at: Date; personal: boolean }>`
        select o.id, o.slug, o.name, m.role, o.created_at, o.personal
        from memberships m join organizations o on o.id = m.org_id
        where m.user_id = ${userId} and o.deleted_at is null
        order by o.name, o.id
        limit ${MAX_LISTED_ORGS}`,
      { name: 'orgs.list' },
    )
    return rows.map((r) => ({ orgId: r.id, slug: r.slug, name: r.name, role: r.role, createdAt: r.created_at, ...(r.personal ? { personal: true as const } : {}) }))
  }

  /** The organisation a service token belongs to, whoever made the token; null once it is deleted. */
  async orgOfToken(orgId: string): Promise<OrgRow | null> {
    try {
      return await this.db.withOrg(orgId, (tx) => this.getOrg(tx), { name: 'orgs.of_token' })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not_found') return null
      throw error
    }
  }

  /** `/me`: the person's organisations and the organisation their session chose (null when they left it). */
  async meOrganisations(userId: string, sessionId: string): Promise<{ memberships: MembershipRow[]; currentOrgId: string | null }> {
    return this.db.withUser(
      userId,
      async (tx) => {
        await acrossTheirOrganisations(tx, userId)
        const rows = await tx.named('orgs.me_memberships')<{ id: string; slug: string; name: string; role: OrgRole; studio_approver: boolean; auditor: boolean; who: Standing; created_at: Date; former: string[]; suspended: boolean; personal: boolean; language: string | null }>`
          select o.id, o.slug, o.name, m.role, m.studio_approver, m.auditor, ${standingAcross(tx)} as who, o.created_at, o.suspended_at is not null as suspended, o.personal, o.settings->>'language' as language,
            array(select s.slug::text from org_slugs s where s.org_id = o.id and s.released_at is not null order by s.released_at desc limit ${FORMER_SLUGS_MAX}) as former
          from memberships m join organizations o on o.id = m.org_id
          where m.user_id = ${userId} and o.deleted_at is null
          order by o.name, o.id
          limit ${MAX_LISTED_ORGS}`
        const session = await tx.named('orgs.me_current')<{ current_org_id: string | null }>`select current_org_id from user_sessions where id = ${sessionId}`
        const memberships = rows.map((r) => ({
          orgId: r.id,
          slug: r.slug,
          name: r.name,
          role: r.role,
          createdAt: r.created_at,
          ...(r.suspended ? { suspended: true as const } : {}),
          ...(r.personal ? { personal: true as const } : {}),
          ...(r.studio_approver ? { studioApprover: true as const } : {}),
          ...(r.auditor ? { auditor: true as const } : {}),
          ...(r.who.rights ? { rights: r.who.rights.filter(isRight) } : {}),
          language: knownLanguage(r.language),
          ...(r.former.length > 0 ? { formerSlugs: r.former } : {}),
        }))
        const current = session[0]?.current_org_id ?? null
        return { memberships, currentOrgId: current && memberships.some((m) => m.orgId === current) ? current : null }
      },
      { name: 'orgs.me' },
    )
  }

  /** `PUT /api/v1/me/current-org`: 404 unless the person is a member of the organisation (nothing changes then). */
  async setCurrentOrg(userId: string, sessionId: string, orgId: string): Promise<void> {
    await this.db.withUser(
      userId,
      async (tx) => {
        const member = await tx.named('orgs.current_member')`
          select 1 from memberships m join organizations o on o.id = m.org_id
          where m.user_id = ${userId} and m.org_id = ${orgId} and o.deleted_at is null`
        if (member.length === 0) throw new ApiError('not_found')
        await tx.named('orgs.current_set')`update user_sessions set current_org_id = ${orgId} where id = ${sessionId} and user_id = ${userId}`
      },
      { name: 'orgs.current_org' },
    )
  }

  async getOrg(tx: OrgTx): Promise<OrgRow & { memberCount: number }> {
    const rows = await tx.named('orgs.get')<{ id: string; slug: string; name: string; created_at: Date; personal: boolean; member_count: number }>`
      select o.id, o.slug, o.name, o.created_at, o.personal, (select count(*) from memberships m where m.org_id = o.id)::int as member_count
      from organizations o where o.id = ${tx.orgId} and o.deleted_at is null`
    const r = rows[0]
    if (!r) throw new ApiError('not_found')
    return { id: r.id, slug: r.slug, name: r.name, createdAt: r.created_at, personal: r.personal, memberCount: r.member_count }
  }

  /**
   * Rename and/or change the slug (`org.updated` with the changed fields); the old slug stays reserved 30 days.
   * A personal space keeps both (ADR 0014): a change of either is refused, 403 `personal_space`.
   */
  async updateOrg(tx: OrgTx, actor: Actor, input: { name?: string; slug?: string }): Promise<OrgRow> {
    const rows = await tx.named('orgs.lock_row')<{ id: string; slug: string; name: string; created_at: Date; personal: boolean }>`
      select id, slug, name, created_at, personal from organizations where id = ${tx.orgId} and deleted_at is null for update`
    const current = rows[0]
    if (!current) throw new ApiError('not_found')
    const fields: Array<'name' | 'slug'> = []
    const details: { slug?: { from: string; to: string } } = {}
    const name = input.name !== undefined && input.name !== current.name ? input.name : current.name
    if (name !== current.name) fields.push('name')
    const slug = input.slug !== undefined && input.slug !== current.slug ? input.slug : current.slug
    if (current.personal && (name !== current.name || slug !== current.slug)) throw personalSpaceRefusal('org.update')
    if (slug !== current.slug) {
      const now = this.clock()
      const own = await tx.named('orgs.slug_own')<{ released_at: Date | null }>`select released_at from org_slugs where slug = ${slug} and org_id = ${tx.orgId}`
      if (own.length > 0) {
        // Taking back a slug this organisation gave up earlier.
        await tx.named('orgs.slug_retake')`update org_slugs set released_at = null where slug = ${slug} and org_id = ${tx.orgId}`
      } else {
        await this.reclaimSlug(slug)
        const inserted = await tx.named('orgs.slug_insert')`insert into org_slugs (slug, org_id) values (${slug}, ${tx.orgId}) on conflict (slug) do nothing returning slug`
        if (inserted.length === 0) throw slugTaken(await this.freeSlug(tx, slug))
      }
      await tx.named('orgs.slug_release')`update org_slugs set released_at = ${now} where slug = ${current.slug} and org_id = ${tx.orgId}`
      fields.push('slug')
      details.slug = { from: current.slug, to: slug }
    }
    if (fields.length === 0) return { id: current.id, slug: current.slug, name: current.name, createdAt: current.created_at, personal: current.personal }
    try {
      await tx.named('orgs.update')`update organizations set name = ${name}, slug = ${slug} where id = ${tx.orgId}`
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken()
      throw err
    }
    await this.record(tx, actor, 'org.updated', { type: 'organization', id: tx.orgId }, { fields, ...details })
    return { id: current.id, slug, name, createdAt: current.created_at, personal: current.personal }
  }

  async egressHosts(tx: OrgTx): Promise<string[]> {
    const rows = await tx.named('orgs.egress_get')<{ hosts: unknown }>`
      select settings->'egress'->'allowedHosts' as hosts from organizations where id = ${tx.orgId} and deleted_at is null`
    if (rows.length === 0) throw new ApiError('not_found')
    const hosts = rows[0]?.hosts
    return Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : []
  }

  /**
   * Replace the egress allow list (duplicates removed, first order kept); `org.egress_changed` with what changed, and
   * `changedAt` beside the list, by which a project agent's workspace that still has the old one is known (resting-agents.ts).
   * `expected`: the list the change was made from; when somebody changed the stored one since, 409 and nothing changes.
   */
  async setEgressHosts(tx: OrgTx, actor: Actor, hosts: readonly string[], expected?: readonly string[]): Promise<string[]> {
    const rows = await tx.named('orgs.egress_lock')<{ hosts: unknown }>`
      select settings->'egress'->'allowedHosts' as hosts from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    const before = Array.isArray(rows[0]?.hosts) ? (rows[0]?.hosts as string[]) : []
    if (expected && !(expected.length === before.length && before.every((h) => expected.includes(h)))) {
      throw new ApiError('conflict', 'Someone else changed the allowed hosts; nothing was changed.', { details: { reason: 'list_changed', allowedHosts: before } })
    }
    const next = [...new Set(hosts)]
    const added = next.filter((h) => !before.includes(h))
    const removed = before.filter((h) => !next.includes(h))
    const changed = added.length > 0 || removed.length > 0
    const egress = { allowedHosts: next, ...(changed ? { changedAt: this.clock().toISOString() } : {}) }
    await tx.named('orgs.egress_set')`
      update organizations set settings = jsonb_set(settings, '{egress}', coalesce(settings->'egress', '{}'::jsonb) || ${egress}::jsonb, true) where id = ${tx.orgId}`
    if (changed) {
      await this.record(tx, actor, 'org.egress_changed', { type: 'organization', id: tx.orgId }, { added, removed, count: next.length })
    }
    return next
  }

  /** AGT-8: whether the Specs agent may search the web here (`settings.specs.webSearch`; absent: on). */
  async specsWebSearch(tx: OrgTx): Promise<boolean> {
    const rows = await tx.named('orgs.specs_web_search_get')<{ enabled: unknown }>`
      select settings->'specs'->'webSearch' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
    if (rows.length === 0) throw new ApiError('not_found')
    return rows[0]?.enabled !== false
  }

  /** AGT-8: turn the Specs agent's web search on or off; `org.specs_web_search_changed` when it changed. */
  async setSpecsWebSearch(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.specs_web_search_lock')<{ enabled: unknown }>`
      select settings->'specs'->'webSearch' as enabled from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    const before = rows[0]?.enabled !== false
    if (before === enabled) return enabled
    await tx.named('orgs.specs_web_search_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('webSearch', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.specs_web_search_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** LIV-3: how many helpers an answer of the Specs agent has at work at the same time (`settings.specs.helpers`; absent: 3). */
  async agentHelpers(tx: OrgTx): Promise<number> {
    const rows = await tx.named('orgs.agent_helpers_get')<{ helpers: unknown }>`
      select settings->'specs'->'helpers' as helpers from organizations where id = ${tx.orgId} and deleted_at is null`
    if (rows.length === 0) throw new ApiError('not_found')
    return helpersSetOf(rows[0]?.helpers)
  }

  /** LIV-3: change it (0: the agent works alone); `org.agent_helpers_changed` when it changed. An answer that is being written keeps what it began with. */
  async setAgentHelpers(tx: OrgTx, actor: Actor, atOnce: number): Promise<number> {
    const rows = await tx.named('orgs.agent_helpers_lock')<{ helpers: unknown }>`
      select settings->'specs'->'helpers' as helpers from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if (helpersSetOf(rows[0]?.helpers) === atOnce) return atOnce
    await tx.named('orgs.agent_helpers_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('helpers', ${atOnce}::integer), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.agent_helpers_changed', { type: 'organization', id: tx.orgId }, { at_once: atOnce })
    return atOnce
  }

  /** CWK-1: whether Cowork workspaces know the spec projects of their repositories by themselves (`settings.specs.cowork`; absent: on). */
  async coworkSpecs(tx: OrgTx): Promise<boolean> {
    const rows = await tx.named('orgs.cowork_specs_get')<{ enabled: unknown }>`
      select settings->'specs'->'cowork' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
    if (rows.length === 0) throw new ApiError('not_found')
    return rows[0]?.enabled !== false
  }

  /** CWK-1: turn it on or off; `org.cowork_specs_changed` when it changed. A session that runs is refused at its next call. */
  async setCoworkSpecs(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.cowork_specs_lock')<{ enabled: unknown }>`
      select settings->'specs'->'cowork' as enabled from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    const before = rows[0]?.enabled !== false
    if (before === enabled) return enabled
    await tx.named('orgs.cowork_specs_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('cowork', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.cowork_specs_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** DRD-8: whether the organisation's agent may look at pictures in knowledge files (`settings.specs.describePictures`; absent: no). */
  async describePictures(tx: OrgTx): Promise<boolean> {
    return describePicturesAllowed(tx)
  }

  /** DRD-8: allow or forbid that; `org.describe_pictures_changed` when it changed. */
  async setDescribePictures(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.describe_pictures_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await describePicturesAllowed(tx)) === enabled) return enabled
    await tx.named('orgs.describe_pictures_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('describePictures', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.describe_pictures_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** TRC-4: the organisation's time zone (`settings.timeZone`); null: UTC. */
  async timeZone(tx: OrgTx): Promise<string | null> {
    const [row] = await tx.named('orgs.time_zone')<{ timeZone: string | null }>`select settings->>'timeZone' as "timeZone" from organizations where id = ${tx.orgId} and deleted_at is null`
    if (!row) throw new ApiError('not_found')
    return row.timeZone
  }

  /** TRC-4: change it; `org.time_zone_changed` when it changed. */
  async setTimeZone(tx: OrgTx, actor: Actor, timeZone: string | null): Promise<string | null> {
    // the database works out the days: a name that only this runtime knows would fail there
    if (timeZone !== null) {
      const known = await tx.named('orgs.time_zone_known')`select 1 from pg_timezone_names where lower(name) = lower(${timeZone}) limit 1`
      if (known.length === 0) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.timeZone', message: 'is not a time zone that the database knows' }] })
    }
    await tx.named('orgs.time_zone_lock')`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if ((await this.timeZone(tx)) === timeZone) return timeZone
    await tx.named('orgs.time_zone_set')`
      update organizations set settings = case when ${timeZone}::text is null then settings - 'timeZone' else jsonb_set(settings, '{timeZone}', to_jsonb(${timeZone}::text), true) end where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.time_zone_changed', { type: 'organization', id: tx.orgId }, { time_zone: timeZone })
    return timeZone
  }

  /** EVR-5: the language in which the app starts for whoever chose none (`settings.language`); null: that of their browser. */
  async language(tx: OrgTx): Promise<AppLanguageCode | null> {
    const [row] = await tx.named('orgs.language')<{ language: string | null }>`select settings->>'language' as language from organizations where id = ${tx.orgId} and deleted_at is null`
    if (!row) throw new ApiError('not_found')
    return knownLanguage(row.language)
  }

  /** EVR-5: change it; `org.language_changed` when it changed. `was`: what they saw; somebody else was faster when it is another one now. */
  async setLanguage(tx: OrgTx, actor: Actor, language: AppLanguageCode | null, was?: AppLanguageCode | null): Promise<AppLanguageCode | null> {
    await tx.named('orgs.language_lock')`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    const now = await this.language(tx)
    if (now === language) return language
    if (was !== undefined && was !== now) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict' } })
    await tx.named('orgs.language_set')`
      update organizations set settings = case when ${language}::text is null then settings - 'language' else jsonb_set(settings, '{language}', to_jsonb(${language}::text), true) end where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.language_changed', { type: 'organization', id: tx.orgId }, { language })
    return language
  }

  /** SHW-8: change the largest file for a workspace, when it is still what the person saw; `org.file_limit_changed` when it changed. */
  async setFileLimit(tx: OrgTx, actor: Actor, { mb, was }: SetOrgFileLimitBody, mostMb: number): Promise<OrgFileLimit> {
    if (mb !== null && mb > mostMb) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.mb', message: `must be at most ${mostMb}, which this installation allows` }] })
    await tx.named('orgs.file_limit_lock')`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    const now = await chosenFileLimit(tx)
    if (now === mb) return { mb, mostMb }
    if (now !== was) throw new ApiError('conflict', 'Somebody else changed the limit in the meantime.', { details: { reason: 'changed_elsewhere', mb: now } })
    await tx.named('orgs.file_limit_set')`
      update organizations set settings = case when ${mb}::int is null then settings - 'fileLimitMb' else jsonb_set(settings, '{fileLimitMb}', to_jsonb(${mb}::int), true) end where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.file_limit_changed', { type: 'organization', id: tx.orgId }, { mb, was_mb: now })
    return { mb, mostMb }
  }

  /** DRD-9: whether a knowledge file with a secret is refused (`settings.specs.refuseSecretFiles`; absent: no, its line is hidden). */
  async refuseSecretFiles(tx: OrgTx): Promise<boolean> {
    return refusesSecretFiles(tx)
  }

  /** DRD-9: ask for that or not, for the files read from now on; `org.refuse_secret_files_changed` when it changed. */
  async setRefuseSecretFiles(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.refuse_secret_files_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await refusesSecretFiles(tx)) === enabled) return enabled
    await tx.named('orgs.refuse_secret_files_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('refuseSecretFiles', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.refuse_secret_files_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** BIG-3: whether the pages of a spec are accepted one by one (`settings.specs.acceptOneByOne`; absent: no). */
  async acceptOneByOne(tx: OrgTx): Promise<boolean> {
    return acceptsOneByOne(tx)
  }

  /** BIG-3: ask for that or not; a press that works on many pages at that moment hears of it at its next page. `org.accept_one_by_one_changed` when it changed. */
  async setAcceptOneByOne(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.accept_one_by_one_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await acceptsOneByOne(tx)) === enabled) return enabled
    await tx.named('orgs.accept_one_by_one_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('acceptOneByOne', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.accept_one_by_one_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** DRD-14: whether a meeting's recording is kept beside its transcript (`settings.specs.keepRecordings`; absent: no, it is deleted). */
  async keepRecordings(tx: OrgTx): Promise<boolean> {
    return keepsRecordings(tx)
  }

  /** DRD-14: keep the recordings that are written down from now on, or delete them; those that are kept stay. `org.keep_recordings_changed` when it changed. */
  async setKeepRecordings(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.keep_recordings_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await keepsRecordings(tx)) === enabled) return enabled
    await tx.named('orgs.keep_recordings_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('keepRecordings', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.keep_recordings_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** OLD-8: let the owners bring real data into tests, or not any more; what is there stays until its last day. `org.real_test_data_changed` when it changed. */
  async setRealTestData(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.real_test_data_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await realTestDataAllowed(tx)) === enabled) return enabled
    await tx.named('orgs.real_test_data_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('realTestData', ${enabled}::boolean), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.real_test_data_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** The role that people get who join by the domain of their address (`settings.joinByDomain`; absent: nobody joins so). */
  async domainJoinRole(tx: OrgTx): Promise<DomainJoinRoleName | null> {
    const rows = await tx.named('orgs.domain_join')<{ role: string | null }>`select settings->>'joinByDomain' as role from organizations where id = ${tx.orgId} and deleted_at is null`
    const role = rows[0]?.role
    return DomainJoinRole.safeParse(role).data ?? null
  }

  /** Let people of the confirmed domains join by themselves with this role, or nobody (null). `org.domain_join_changed` when it changed. */
  async setDomainJoinRole(tx: OrgTx, actor: Actor, role: DomainJoinRoleName | null): Promise<DomainJoinRoleName | null> {
    const rows = await tx.named('orgs.domain_join_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    const before = await this.domainJoinRole(tx)
    if (before === role) return role
    await tx.named('orgs.domain_join_set')`
      update organizations
      set settings = case when ${role}::text is null then settings - 'joinByDomain' else jsonb_set(settings, '{joinByDomain}', to_jsonb(${role}::text), true) end
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.domain_join_changed', { type: 'organization', id: tx.orgId }, { from: before, to: role })
    return role
  }

  /** Whether people of the confirmed domains are kept in this organisation: they make none and no personal space of their own (`settings.onlyHere`). */
  async onlyHere(tx: OrgTx): Promise<boolean> {
    const rows = await tx.named('orgs.only_here')<{ on: boolean }>`select coalesce(settings->'onlyHere' = 'true'::jsonb, false) as "on" from organizations where id = ${tx.orgId} and deleted_at is null`
    return rows[0]?.on === true
  }

  /** Keep them in this organisation, or no longer; `org.domain_only_here_changed` when it changed. Who has one of their own keeps it. */
  async setOnlyHere(tx: OrgTx, actor: Actor, enabled: boolean): Promise<boolean> {
    const rows = await tx.named('orgs.only_here_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    if ((await this.onlyHere(tx)) === enabled) return enabled
    await tx.named('orgs.only_here_set')`
      update organizations
      set settings = case when ${enabled}::boolean then jsonb_set(settings, '{onlyHere}', 'true'::jsonb, true) else settings - 'onlyHere' end
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.domain_only_here_changed', { type: 'organization', id: tx.orgId }, { enabled })
    return enabled
  }

  /** DSI-6: what happens with each kind of personal data that is found (`settings.specs.personalData`; absent: ask). */
  async personalData(tx: OrgTx): Promise<PersonalDataPolicy> {
    return personalDataPolicy(tx)
  }

  /** DSI-6: change that policy; `org.personal_data_policy_changed` names the kinds that changed. */
  async setPersonalData(tx: OrgTx, actor: Actor, policy: PersonalDataPolicy, expected?: PersonalDataPolicy): Promise<PersonalDataPolicy> {
    const rows = await tx.named('orgs.personal_data_lock')<{ id: string }>`select id from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (rows.length === 0) throw new ApiError('not_found')
    const before = await personalDataPolicy(tx)
    requireUnchanged(expected, before)
    const changed = PERSONAL_DATA_KINDS.filter((kind) => before[kind] !== policy[kind])
    if (changed.length === 0) return policy
    await tx.named('orgs.personal_data_set')`
      update organizations
      set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('personalData', ${policy}::jsonb), true)
      where id = ${tx.orgId}`
    await this.record(tx, actor, 'org.personal_data_policy_changed', { type: 'organization', id: tx.orgId }, { changes: changed.map((kind) => ({ kind, from: before[kind], to: policy[kind] })) })
    return policy
  }

  /**
   * Soft delete (`org.deleted`), after the handler's checks (the slug was confirmed, the sign-in is recent): sets
   * `deleted_at`, revokes the open invitations, and enqueues `org.on_deleted` in the same transaction, so the hooks
   * run once the deletion has committed. The time is part of the dedupe key: an organisation that was restored and is
   * deleted again gets a job of its own.
   */
  async markDeleted(tx: OrgTx, actor: Actor): Promise<Date> {
    const now = this.clock()
    const rows = await tx.named('orgs.delete')`update organizations set deleted_at = ${now} where id = ${tx.orgId} and deleted_at is null returning id`
    if (rows.length === 0) throw new ApiError('not_found')
    const revoked = await tx.named('orgs.delete_invitations')`
      update invitations set revoked_at = ${now} where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null returning id`
    await createJobQueue(this.db).enqueue({ kind: ORG_ON_DELETED, payload: { org_id: tx.orgId }, dedupeKey: `${ORG_ON_DELETED}:${tx.orgId}:${now.getTime()}` }, tx)
    await this.record(tx, actor, 'org.deleted', { type: 'organization', id: tx.orgId }, { invitations_revoked: revoked.length })
    await notifyMembershipChanged(tx, null)
    // the page of whoever deletes it goes on to the one that brings it back
    const others = await tx.named('orgs.delete_others')<{ id: string }>`select user_id::text as id from memberships where org_id = ${tx.orgId} and user_id <> ${actor.userId}`
    await tellOpenPages(tx, others.map((m) => m.id))
    return now
  }

  /** 400 `confirm_mismatch` unless `confirmSlug` is the organisation's slug (checked before anything changes). */
  async confirmSlug(tx: OrgTx, confirmSlug: string): Promise<void> {
    const rows = await tx.named('orgs.slug_of')<{ slug: string }>`select slug from organizations where id = ${tx.orgId} and deleted_at is null for update`
    if (!rows[0]) throw new ApiError('not_found')
    if (confirmSlug !== rows[0].slug) throw new ApiError('confirm_mismatch', "The slug you typed is not this organisation's slug.")
  }

  /**
   * The organisation stays as it is until this change of an invitation has committed; 404 when it is deleted. A deletion takes the
   * organisation first and its invitations then, so whoever changes an invitation does the same: otherwise each waits for the other.
   */
  private async holdOrg(tx: OrgTx): Promise<void> {
    const rows = await tx.named('orgs.hold')`select 1 from organizations where id = ${tx.orgId} and deleted_at is null for share`
    if (rows.length === 0) throw new ApiError('not_found')
  }

  // ---- members ----

  /**
   * Locks the owner rows of the organisation (the last-owner rule): a second change of an owner waits here. Answers with the owners who
   * can come: one who deleted their account stays a member for the days in which support can bring it back, and cannot sign in.
   */
  private async lockOwners(tx: OrgTx): Promise<string[]> {
    const owners = await tx.named('orgs.owners_lock')<{ user_id: string; gone: boolean }>`
      select m.user_id, exists (select 1 from users u where u.id = m.user_id and u.deleted_at is not null) as gone
      from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} order by m.user_id for update of m`
    return owners.filter((o) => !o.gone).map((o) => o.user_id)
  }

  /** The owners who can come. */
  async ownersNow(tx: OrgTx): Promise<string[]> {
    return (await tx.named('orgs.owners_now')<{ id: string }>`
      select m.user_id::text as id from memberships m join users u on u.id = m.user_id and u.deleted_at is null where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)}`).map(({ id }) => id)
  }

  /** These members stay as they are until the end of the transaction, and so do the owners, who come first as everywhere (`lockOwners`). */
  async holdMembers(tx: OrgTx, ids: readonly string[]): Promise<void> {
    await this.lockOwners(tx)
    await tx.named('orgs.members_lock')`
      select 1 from memberships where org_id = ${tx.orgId} and user_id = any(array(select jsonb_array_elements_text((${{ ids }}::jsonb)->'ids')::uuid)) order by user_id for update`
  }

  /** `gone`: they deleted their account. */
  private async memberForUpdate(tx: OrgTx, userId: string): Promise<{ role: OrgRole; gone: boolean } | null> {
    const rows = await tx.named('orgs.member_lock')<{ role: OrgRole; gone: boolean }>`
      select m.role, exists (select 1 from users u where u.id = m.user_id and u.deleted_at is not null) as gone
      from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} for update of m`
    return rows[0] ?? null
  }

  async member(tx: OrgTx, userId: string): Promise<MemberRow | null> {
    const rows = await tx.named('orgs.member_get')<{ user_id: string; role: OrgRole; created_at: Date; ends_at: Date | null; role_group: string | null; studio_approver: boolean; auditor: boolean; gone: boolean; display_name: string | null; primary_email: string | null }>`
      select m.user_id, m.role, m.created_at, m.ends_at, m.role_group, m.studio_approver, m.auditor, u.display_name, u.primary_email, u.deleted_at is not null as gone
      from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
    const r = rows[0]
    return r ? { userId: r.user_id, role: r.role, joinedAt: r.created_at, endsAt: r.ends_at, roleGroup: r.role_group, studioApprover: r.studio_approver, auditor: r.auditor, gone: r.gone, displayName: r.display_name, email: r.primary_email } : null
  }

  /**
   * One page of members by (joinedAt, userId): all of them, or those with `role` and with `text` (a `foldedName`) in their
   * name, or in their email with `byEmail` (a caller who may not see emails must not find out one by searching for it), or
   * only the one with `userId`.
   */
  async listMembers(
    tx: OrgTx,
    page: { limit: number; cursor: Cursor | null; text: string; byEmail: boolean; role: OrgRole | null; userId?: string | null },
  ): Promise<{ items: MemberRow[]; nextCursor: string | null }> {
    const after = page.cursor
    const searched = page.byEmail ? tx.fragment`concat_ws(chr(10), u.display_name, u.primary_email)` : tx.fragment`u.display_name`
    const rows = await tx.named('orgs.members_list')<{ user_id: string; role: OrgRole; created_at: Date; ends_at: Date | null; role_group: string | null; studio_approver: boolean; auditor: boolean; gone: boolean; us: string; display_name: string | null; primary_email: string | null }>`
      select m.user_id, m.role, m.created_at, m.ends_at, m.role_group, m.studio_approver, m.auditor, (extract(epoch from m.created_at) * 1000000)::bigint::text as us, u.display_name, u.primary_email, u.deleted_at is not null as gone
      from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId} ${page.userId ? tx.fragment`and m.user_id = ${page.userId}` : tx.fragment``}
        and (${page.role}::text is null or m.role = ${page.role}::text)
        and (${page.text}::text = '' or position(${page.text}::text in ${foldedIn(tx, searched)}) > 0)
        and (${after?.us ?? null}::bigint is null
             or (m.created_at, m.user_id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
      order by m.created_at, m.user_id
      limit ${page.limit + 1}`
    const more = rows.length > page.limit
    const items = rows.slice(0, page.limit)
    const last = items[items.length - 1]
    return {
      items: items.map((r) => ({ userId: r.user_id, role: r.role, joinedAt: r.created_at, endsAt: r.ends_at, roleGroup: r.role_group, studioApprover: r.studio_approver, auditor: r.auditor, gone: r.gone, displayName: r.display_name, email: r.primary_email })),
      nextCursor: more && last ? encodeCursor(last.us, last.user_id) : null,
    }
  }

  /**
   * Change a member's role (`member.role_changed`). `callerRole` is the role `authorize()` allowed the request with.
   * Admins cannot change an owner or make one (403 `forbidden`, `details.reason: 'owner_protected'`, as the answer and
   * the `authz.denied` row say); the last owner keeps the role (409 `last_owner`). The owner
   * rows are locked first, so two owners demoting each other at once end with one owner (the second waits, then
   * answers 409).
   */
  async updateRole(tx: OrgTx, actor: Actor, caller: Who, targetId: string, role: OrgRole): Promise<void> {
    const owners = await this.lockOwners(tx)
    const target = await this.memberForUpdate(tx, targetId)
    if (!target) throw new ApiError('not_found')
    if (!mayChangeMember(caller, target.role)) throw protectedMember('member.role.update', target.role, targetId)
    if (target.role === role) return
    if (!mayGiveRole(caller, role, target.role)) throw notTheirsToGive('member.role.update', role, targetId)
    if (isOwner(target.role) && !owners.some((id) => id !== targetId)) throw lastOwner()
    if (isOwner(role) && target.gone) throw accountDeleted()
    // an owner has no last day: the organisation keeps one
    if (isOwner(role)) await this.setEnd(tx, actor, caller, targetId, null)
    await tx.named('orgs.member_role')`update memberships set role = ${role}, role_group = null where org_id = ${tx.orgId} and user_id = ${targetId}`
    await this.record(tx, actor, 'member.role_changed', { type: 'user', id: targetId }, { from: target.role, to: role })
    await notifyMembershipChanged(tx, targetId)
    await runMemberRoleChangedHooks(tx, { orgId: tx.orgId, userId: targetId, from: target.role, to: role, at: this.clock(), audit: this.audit })
  }

  /**
   * The last day of a membership (SGN-10), or none (`member.end_changed`): on the day after it the membership ends as if somebody had
   * removed the member (`ending.ts`). Never an owner's (409 `owner_stays`), and as for a role an admin does not decide about an
   * owner. Whoever sets it is asked before the end: extend, or let it end.
   */
  async setEnd(tx: OrgTx, actor: Actor, caller: Who, targetId: string, endsAt: Date | null): Promise<void> {
    const target = await this.memberForUpdate(tx, targetId)
    if (!target) throw new ApiError('not_found')
    if (!isOwner(target.role) && !mayChangeMember(caller, target.role)) throw protectedMember('member.role.update', target.role, targetId)
    if (isOwner(target.role)) {
      if (endsAt === null) return
      if (!mayChangeMember(caller, target.role)) throw protectedMember('member.role.update', target.role, targetId)
      throw new ApiError('conflict', 'An owner stays: change their role first.', { details: { reason: 'owner_stays' } })
    }
    const [before] = await tx.named('orgs.member_end')<{ ends_at: Date | null }>`select ends_at from memberships where org_id = ${tx.orgId} and user_id = ${targetId}`
    const was = before?.ends_at ? new Date(before.ends_at) : null
    if ((was?.getTime() ?? null) === (endsAt?.getTime() ?? null)) return
    await tx.named('orgs.member_end_set')`
      update memberships set ends_at = ${endsAt}, ends_set_by = ${endsAt ? actor.userId : null}, ending_told = ${endsAt ? toldAtStart(endsAt, this.now()) : null}
      where org_id = ${tx.orgId} and user_id = ${targetId}`
    await this.record(tx, actor, 'member.end_changed', { type: 'user', id: targetId }, { from: was ? lastDayOf(was) : null, to: endsAt ? lastDayOf(endsAt) : null })
  }

  /**
   * Lets a member of any role approve in Studio, or no longer (`member.studio_approver_changed`): entries of the business map, test
   * cases, releases and apps for the store. Owners and admins do that by their role.
   */
  async setStudioApprover(tx: OrgTx, actor: Actor, caller: Who, targetId: string, on: boolean): Promise<void> {
    if (on) mustDo(caller, STUDIO_APPROVER_ACTIONS, targetId)
    if (!(await this.memberForUpdate(tx, targetId))) throw new ApiError('not_found')
    const changed = await tx.named('orgs.member_studio_approver')`
      update memberships set studio_approver = ${on} where org_id = ${tx.orgId} and user_id = ${targetId} and studio_approver <> ${on} returning user_id`
    if (changed.length === 0) return
    await this.record(tx, actor, 'member.studio_approver_changed', { type: 'user', id: targetId }, { from: !on, to: on })
    await notifyMembershipChanged(tx, targetId)
  }

  /** Lets a member of any role read the audit log, or no longer (`member.auditor_changed`). Owners and admins read it by their role. */
  async setAuditor(tx: OrgTx, actor: Actor, caller: Who, targetId: string, on: boolean): Promise<void> {
    if (on) mustDo(caller, AUDITOR_ACTIONS, targetId)
    if (!(await this.memberForUpdate(tx, targetId))) throw new ApiError('not_found')
    const changed = await tx.named('orgs.member_auditor')`
      update memberships set auditor = ${on} where org_id = ${tx.orgId} and user_id = ${targetId} and auditor <> ${on} returning user_id`
    if (changed.length === 0) return
    await this.record(tx, actor, 'member.auditor_changed', { type: 'user', id: targetId }, { from: !on, to: on })
    await notifyMembershipChanged(tx, targetId)
  }

  /**
   * Remove a member (`member.removed`), or leave when the target is the caller (`member.left`; authorize() allowed
   * `member.leave` or `member.remove` accordingly). Admins cannot remove an owner (403); the last owner cannot go
   * (409 `last_owner`). `actor` null: the last day of the membership is over (SGN-10).
   */
  async removeMember(tx: OrgTx, actor: Actor | null, caller: Who, targetId: string): Promise<'left' | 'removed'> {
    return this.endMembership(tx, actor, caller, targetId)
  }

  /** The company's directory says that somebody is gone (modules/directory/); the last owner stays here too (409 `last_owner`). */
  async removeByDirectory(tx: OrgTx, by: DirectoryActor, targetId: string): Promise<void> {
    await this.endMembership(tx, by, 'owner', targetId)
  }

  private async endMembership(tx: OrgTx, by: Actor | DirectoryActor | null, caller: Who, targetId: string): Promise<'left' | 'removed'> {
    const actor = by && 'userId' in by ? by : null
    const directory = by && !('userId' in by) ? by : null
    const owners = await this.lockOwners(tx)
    const self = targetId === actor?.userId
    const target = await this.memberForUpdate(tx, targetId)
    if (!target) throw new ApiError('not_found')
    if (!self && !mayChangeMember(caller, target.role)) throw protectedMember('member.remove', target.role, targetId)
    if (isOwner(target.role) && !owners.some((id) => id !== targetId)) throw lastOwner()
    const name = (await this.member(tx, targetId))?.displayName ?? null
    const leavingHooks = await runMemberLeavingHooks(tx, { orgId: tx.orgId, userId: targetId })
    await tx.named('orgs.member_delete')`delete from memberships where org_id = ${tx.orgId} and user_id = ${targetId}`
    if (actor) await this.record(tx, actor, self ? 'member.left' : 'member.removed', { type: 'user', id: targetId }, { role: target.role })
    else if (directory) await this.record(tx, { ...directory, userId: '' }, 'member.removed', { type: 'user', id: targetId }, { role: target.role, reason: 'directory' })
    else await this.record(tx, OVER, 'member.removed', { type: 'user', id: targetId }, { role: target.role, reason: 'last_day' })
    await notifyMembershipChanged(tx, targetId)
    await tellOpenPages(tx, [targetId])
    const removed: MemberRemoved = {
      orgId: tx.orgId,
      userId: targetId,
      name,
      role: target.role,
      reason: self ? 'left' : 'removed',
      actor: { userId: actor?.userId ?? null, requestId: by?.requestId ?? null, ip: by?.ip ?? null, userAgent: by?.userAgent ?? null },
      ...(directory ? { byDirectory: { tokenId: directory.auditActor.id } } : {}),
      at: this.clock(),
      audit: this.audit,
    }
    await runMemberRemovedHooks(tx, removed)
    await leavingHooks(removed)
    return self ? 'left' : 'removed'
  }

  /** Make `toUserId` (a member) the owner; the caller (an owner) becomes an admin (`org.transferred`). */
  async transfer(tx: OrgTx, actor: Actor, toUserId: string): Promise<void> {
    await this.lockOwners(tx)
    const target = await this.memberForUpdate(tx, toUserId)
    if (!target) throw new ApiError('not_found')
    if (toUserId === actor.userId) throw new ApiError('conflict', 'You already own this organisation.', { details: { reason: 'already_owner' } })
    if (target.gone) throw accountDeleted()
    // The caller's own row, locked: a transfer racing a change of the caller's role runs after it.
    const caller = await this.memberForUpdate(tx, actor.userId)
    if (!isOwner(caller)) throw new AuthzRefusal('org.transfer', 'role', 'forbidden')
    await tx.named('orgs.transfer_to')`update memberships set role = 'owner', role_group = null where org_id = ${tx.orgId} and user_id = ${toUserId}`
    await tx.named('orgs.transfer_from')`update memberships set role = 'admin', role_group = null where org_id = ${tx.orgId} and user_id = ${actor.userId}`
    await this.record(tx, actor, 'org.transferred', { type: 'user', id: toUserId }, { from_user_id: actor.userId, previous_role: target.role })
    await notifyMembershipChanged(tx, toUserId)
    await notifyMembershipChanged(tx, actor.userId)
  }

  // ---- invitations ----

  private async checkSeats(tx: OrgTx, exclude: { invitationId?: string; email?: string }): Promise<void> {
    const full = await seatsFull(
      { tx, orgId: tx.orgId, now: this.clock(), ...(exclude.invitationId ? { excludeInvitationId: exclude.invitationId } : {}), ...(exclude.email ? { excludeEmail: exclude.email } : {}) },
      this.limits.defaultMaxMembers,
    )
    if (full) throw membersFull(full.max)
  }

  /**
   * A new invitation (`invitation.created`, the email as its SHA-256). It replaces an open invitation for the same
   * address; a person who is already a member gives 409 `already_member`; a full organisation 402.
   */
  async createInvitation(tx: OrgTx, actor: Actor, input: { email: string; role: InvitableRole; start?: InvitationStartRef }): Promise<{ invitation: InvitationRow; token: string }> {
    // Seats are counted one change at a time per organisation.
    await lock(tx, `orgs.seats:${tx.orgId}`)
    await this.holdOrg(tx)
    const member = await tx.named('orgs.invite_member_check')`
      select 1 from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId} and u.id in (select people_with_address(array[${input.email}::citext])) and u.deleted_at is null`
    if (member.length > 0) throw new ApiError('conflict', 'This person is already a member.', { details: { reason: 'already_member' } })
    await this.checkSeats(tx, { email: input.email })
    const now = this.clock()
    const replaced = await tx.named('orgs.invite_replace')<{ id: string }>`
      update invitations set revoked_at = ${now}
      where org_id = ${tx.orgId} and email = ${input.email}::citext and accepted_at is null and revoked_at is null returning id`
    const { token, hash } = newInvitationToken()
    const id = Bun.randomUUIDv7()
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
    const rows = await tx.named('orgs.invite_insert')<{ created_at: Date }>`
      insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at, start_kind, start_id)
      values (${id}, ${tx.orgId}, ${input.email}, ${input.role}, ${Buffer.from(hash)}, ${actor.userId}, ${now}, ${expiresAt}, ${input.start?.kind ?? null}, ${input.start?.id ?? null}) returning created_at`
    await this.record(tx, actor, 'invitation.created', { type: 'invitation', id }, {
      email_sha256: emailHash(input.email),
      role: input.role,
      ...(replaced[0] ? { replaced_invitation_id: replaced[0].id } : {}),
      ...(input.start ? { start: input.start.kind, start_id: input.start.id } : {}),
    })
    return { invitation: { id, email: input.email, role: input.role, invitedBy: actor.userId, createdAt: rows[0]?.created_at ?? now, expiresAt }, token }
  }

  /** One page of open invitations (expired ones included, flagged), by (createdAt, id). */
  async listInvitations(tx: OrgTx, page: { limit: number; cursor: Cursor | null }): Promise<{ items: InvitationRow[]; nextCursor: string | null }> {
    const after = page.cursor
    const rows = await tx.named('orgs.invitations_list')<{ id: string; email: string; role: InvitableRole; invited_by: string; created_at: Date; expires_at: Date; us: string }>`
      select id, email::text as email, role, invited_by, created_at, expires_at, (extract(epoch from created_at) * 1000000)::bigint::text as us
      from invitations
      where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null
        and (${after?.us ?? null}::bigint is null
             or (created_at, id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
      order by created_at, id
      limit ${page.limit + 1}`
    const more = rows.length > page.limit
    const items = rows.slice(0, page.limit)
    const last = items[items.length - 1]
    return {
      items: items.map((r) => ({ id: r.id, email: r.email, role: r.role, invitedBy: r.invited_by, createdAt: r.created_at, expiresAt: r.expires_at })),
      nextCursor: more && last ? encodeCursor(last.us, last.id) : null,
    }
  }

  /** Revoke an open invitation (`invitation.revoked`); 404 for one that is closed or not this organisation's. */
  async revokeInvitation(tx: OrgTx, actor: Actor, invitationId: string): Promise<void> {
    await this.holdOrg(tx)
    const now = this.clock()
    const rows = await tx.named('orgs.invite_revoke')`
      update invitations set revoked_at = ${now} where org_id = ${tx.orgId} and id = ${invitationId} and accepted_at is null and revoked_at is null returning id`
    if (rows.length === 0) throw new ApiError('not_found')
    await this.record(tx, actor, 'invitation.revoked', { type: 'invitation', id: invitationId })
  }

  /**
   * LST-5 (#2419): the org-scoped things a member created that outlive their membership, so an admin can withdraw them
   * at removal time. Each is scoped to `userId`: task-start addresses they made, invitations they sent that are still
   * open, and feedback-alarm addresses they made that still accept posts. Never a secret or token value.
   */
  async listMemberCreatedAccess(tx: OrgTx, userId: string): Promise<MemberCreatedAccess> {
    const now = this.clock()
    const iso = (d: Date) => d.toISOString()
    const niso = (d: Date | null) => (d ? d.toISOString() : null)
    const taskStarts = await tx.named('orgs.leftovers_task_starts')<{ workspaceId: string; taskId: string; ends: string; madeAt: Date; lastUsedAt: Date | null }>`
      select workspace_id as "workspaceId", task_id as "taskId", ends, made_at as "madeAt", last_used_at as "lastUsedAt"
      from cowork_task_starts where org_id = ${tx.orgId} and made_by = ${userId} and kind = 'address'
      order by made_at desc limit 1000`
    const invitations = await tx.named('orgs.leftovers_invitations')<{ id: string; email: string; role: InvitableRole; createdAt: Date; expiresAt: Date }>`
      select id, email::text as email, role, created_at as "createdAt", expires_at as "expiresAt"
      from invitations where org_id = ${tx.orgId} and invited_by = ${userId} and accepted_at is null and revoked_at is null and expires_at > ${now}
      order by created_at desc limit 1000`
    const alarms = await tx.named('orgs.leftovers_alarms')<{ projectId: string; projectName: string | null; ends: string; madeAt: Date; lastHeardAt: Date | null }>`
      select a.project_id as "projectId",
        (select p.name from spec_projects p where p.org_id = a.org_id and p.id = a.project_id) as "projectName",
        a.ends, a.made_at as "madeAt", a.last_heard_at as "lastHeardAt"
      from feedback_alarm_addresses a where a.org_id = ${tx.orgId} and a.made_by = ${userId} and a.enabled = true
      order by a.made_at desc limit 1000`
    const handovers = await tx.named('orgs.leftovers_handovers')<{ id: string; step: SetupHandoverStepName; email: string; createdAt: Date; expiresAt: Date }>`
      select id, step, email::text as email, created_at as "createdAt", expires_at as "expiresAt"
      from setup_handovers where org_id = ${tx.orgId} and handed_by = ${userId} and revoked_at is null and expires_at > ${now}
      order by created_at desc, id limit 1000`
    return {
      taskStarts: taskStarts.map((r) => ({ workspaceId: r.workspaceId, taskId: r.taskId, ends: r.ends, madeAt: iso(r.madeAt), lastUsedAt: niso(r.lastUsedAt) })),
      invitations: invitations.map((r) => ({ id: r.id, email: r.email, role: r.role, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt) })),
      alarms: alarms.map((r) => ({ projectId: r.projectId, projectName: r.projectName, ends: r.ends, madeAt: iso(r.madeAt), lastHeardAt: niso(r.lastHeardAt) })),
      handovers: handovers.map((r) => ({ id: r.id, step: r.step, email: r.email, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt) })),
    }
  }

  /**
   * Withdraw one of those leftovers (LST-5 #2419), scoped to `userId` so an admin can only withdraw what that member
   * made. 404 when there is nothing of that reference for that member. One audit row (`member.access.withdrawn`),
   * never the address itself. No silent revocation: an admin does this on purpose.
   */
  async withdrawMemberCreatedAccess(tx: OrgTx, actor: Actor, userId: string, ref: WithdrawCreatedAccessBody): Promise<void> {
    const now = this.clock()
    let changed: { id: string }[]
    if (ref.kind === 'task_start') {
      changed = await tx.named('orgs.withdraw_task_start')<{ id: string }>`
        delete from cowork_task_starts where org_id = ${tx.orgId} and workspace_id = ${ref.workspaceId} and task_id = ${ref.taskId} and kind = 'address' and made_by = ${userId} returning id`
    } else if (ref.kind === 'invitation') {
      changed = await tx.named('orgs.withdraw_invitation')<{ id: string }>`
        update invitations set revoked_at = ${now} where org_id = ${tx.orgId} and id = ${ref.invitationId} and invited_by = ${userId} and accepted_at is null and revoked_at is null returning id`
    } else if (ref.kind === 'handover') {
      // what the step opened stops at once, also for a colleague who came in with it
      changed = await tx.named('orgs.withdraw_handover')<{ id: string }>`
        update setup_handovers set revoked_at = ${now} where org_id = ${tx.orgId} and id = ${ref.handoverId} and handed_by = ${userId} and revoked_at is null and expires_at > ${now} returning id`
    } else {
      changed = await tx.named('orgs.withdraw_alarm')<{ id: string }>`
        update feedback_alarm_addresses set enabled = false, updated_at = ${now} where org_id = ${tx.orgId} and project_id = ${ref.projectId} and made_by = ${userId} and enabled = true returning project_id::text as id`
    }
    if (changed.length === 0) throw new ApiError('not_found')
    await this.record(tx, actor, 'member.access.withdrawn', { type: 'user', id: userId }, { kind: ref.kind })
  }

  /** The open invitations to these addresses, of somebody whom the company's directory switched off (`invitation.revoked`). */
  async withdrawInvitations(tx: OrgTx, by: DirectoryActor, emails: readonly string[]): Promise<number> {
    const open = await tx.named('orgs.invitations_of')<{ id: string }>`
      update invitations set revoked_at = ${this.clock()}
      where org_id = ${tx.orgId} and lower(email::text) in (select lower(value) from jsonb_array_elements_text(${JSON.stringify(emails)}::text::jsonb)) and accepted_at is null and revoked_at is null returning id::text as id`
    for (const { id } of open) await this.record(tx, { ...by, userId: '' }, 'invitation.revoked', { type: 'invitation', id })
    return open.length
  }

  /** A new token and 7 more days for an open invitation (`invitation.resent`); the old token stops working. */
  async resendInvitation(tx: OrgTx, actor: Actor, caller: Who, invitationId: string): Promise<{ invitation: InvitationRow; token: string }> {
    await lock(tx, `orgs.seats:${tx.orgId}`)
    await this.holdOrg(tx)
    const rows = await tx.named('orgs.invite_lock')<{ id: string; email: string; role: InvitableRole; invited_by: string; created_at: Date; expires_at: Date }>`
      select id, email::text as email, role, invited_by, created_at, expires_at from invitations
      where org_id = ${tx.orgId} and id = ${invitationId} and accepted_at is null and revoked_at is null for update`
    const current = rows[0]
    if (!current) throw new ApiError('not_found')
    if (!mayGiveRole(caller, current.role)) throw notTheirsToGive('member.invite', current.role)
    const now = this.clock()
    // An expired invitation holds no seat; making it open again needs one.
    if (current.expires_at.getTime() <= now.getTime()) await this.checkSeats(tx, { invitationId })
    const { token, hash } = newInvitationToken()
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
    await tx.named('orgs.invite_resend')`update invitations set token_hash = ${Buffer.from(hash)}, expires_at = ${expiresAt} where id = ${invitationId} and org_id = ${tx.orgId}`
    await this.record(tx, actor, 'invitation.resent', { type: 'invitation', id: invitationId })
    return {
      invitation: { id: current.id, email: current.email, role: current.role, invitedBy: current.invited_by, createdAt: current.created_at, expiresAt },
      token,
    }
  }

  /** Finds an open invitation by its token hash (system task `invitations.lookup`); null when it is not open. */
  async findOpenInvitation(hash: Uint8Array): Promise<{
    id: string
    orgId: string
    email: string
    role: InvitableRole
    expiresAt: Date
    orgName: string
    inviterName: string | null
  } | null> {
    const rows = await this.db.system(
      'invitations.lookup',
      (tx) => tx.named('orgs.invite_by_token')<{
        id: string
        org_id: string
        email: string
        role: InvitableRole
        expires_at: Date
        accepted_at: Date | null
        revoked_at: Date | null
        org_name: string
        deleted_at: Date | null
        inviter_name: string | null
      }>`
        select i.id, i.org_id, i.email::text as email, i.role, i.expires_at, i.accepted_at, i.revoked_at, o.name as org_name, o.deleted_at, u.display_name as inviter_name
        from invitations i join organizations o on o.id = i.org_id left join users u on u.id = i.invited_by
        where i.token_hash = ${Buffer.from(hash)}`,
      { name: 'invitations.lookup' },
    )
    const r = rows[0]
    if (!r || r.accepted_at || r.revoked_at || r.deleted_at || r.expires_at.getTime() <= this.now()) return null
    return { id: r.id, orgId: r.org_id, email: r.email, role: r.role, expiresAt: r.expires_at, orgName: r.org_name, inviterName: r.inviter_name }
  }

  /** The signed-in person's email and whether it is verified (their own row). */
  async ownEmail(userId: string): Promise<{ email: string | null; verified: boolean }> {
    const rows = await this.db.withUser(userId, (tx) => tx.named('orgs.own_email')<{ primary_email: string | null; email_verified: boolean }>`
      select primary_email::text as primary_email, email_verified from users where id = ${userId} and deleted_at is null`, { name: 'orgs.own_email' })
    return { email: rows[0]?.primary_email ?? null, verified: rows[0]?.email_verified ?? false }
  }

  /**
   * Accept an invitation (`invitation.accepted`): the invitation row is locked, so two accepts at once make one
   * membership and the other answers 404. The signed-in person's verified email must be the invited one.
   */
  async acceptInvitation(
    actor: Actor & { sessionId: string },
    invitation: { id: string; orgId: string },
    /** Called in the transaction that adds the member (PLT-12's `member.joined`). `start`: what the invitation shows them first. */
    onAccepted?: (tx: OrgTx, member: { userId: string; role: InvitableRole; start: InvitationStartRef | null }) => Promise<void>,
  ): Promise<{ orgId: string; role: InvitableRole }> {
    return this.db.withOrg(
      invitation.orgId,
      async (tx) => {
        await lock(tx, `orgs.seats:${tx.orgId}`)
        await this.holdOrg(tx)
        const rows = await tx.named('orgs.accept_lock')<{ email: string; role: InvitableRole; invited_by: string; expires_at: Date; accepted_at: Date | null; revoked_at: Date | null; start_kind: InvitationStartRef['kind'] | null; start_id: string | null }>`
          select email::text as email, role, invited_by, expires_at, accepted_at, revoked_at, start_kind, start_id::text as start_id from invitations where org_id = ${tx.orgId} and id = ${invitation.id} for update`
        const inv = rows[0]
        const now = this.clock()
        if (!inv || inv.accepted_at || inv.revoked_at || inv.expires_at.getTime() <= now.getTime()) throw new ApiError('not_found')
        const me = await tx.named('orgs.accept_me')<{ primary_email: string | null; email_verified: boolean }>`
          select primary_email::text as primary_email, email_verified from users where id = ${actor.userId} and deleted_at is null`
        const target = { org_id: tx.orgId, invitation_id: invitation.id }
        if (!me[0]?.email_verified || !me[0].primary_email) {
          throw new AuthzRefusal('invitation.accept', 'email_unverified', 'forbidden', {
            message: 'Verify your email address to accept this invitation.',
            details: { reason: 'email_unverified' },
            target,
          })
        }
        if (me[0].primary_email.toLowerCase() !== inv.email.toLowerCase()) {
          throw new AuthzRefusal('invitation.accept', 'email_mismatch', 'forbidden', {
            message: 'This invitation is for another email address.',
            details: { reason: 'email_mismatch', invitedEmail: maskEmail(inv.email) },
            target,
          })
        }
        const member = await tx.named('orgs.accept_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${actor.userId}`
        // The organisation's id lets the web app open it (WEB-03): the person is a member, nothing is revealed
        if (member.length > 0) throw new ApiError('conflict', 'You are already a member of this organisation.', { details: { reason: 'already_member', orgId: tx.orgId } })
        await this.checkSeats(tx, { invitationId: invitation.id })
        await tx.named('orgs.accept_insert')`insert into memberships (org_id, user_id, role, invited_by) values (${tx.orgId}, ${actor.userId}, ${inv.role}, ${inv.invited_by})`
        await tx.named('orgs.accept_close')`update invitations set accepted_at = ${now}, accepted_by = ${actor.userId} where id = ${invitation.id} and org_id = ${tx.orgId}`
        await tx.named('orgs.accept_current')`update user_sessions set current_org_id = ${tx.orgId} where id = ${actor.sessionId} and user_id = ${actor.userId}`
        await this.record(tx, actor, 'invitation.accepted', { type: 'invitation', id: invitation.id }, { role: inv.role })
        const start = inv.start_kind && inv.start_id ? { kind: inv.start_kind, id: inv.start_id } : null
        if (onAccepted) await onAccepted(tx, { userId: actor.userId, role: inv.role, start })
        return { orgId: tx.orgId, role: inv.role }
      },
      { userId: actor.userId, name: 'invitations.accept' },
    )
  }

  /**
   * CTL-10: the first owner of an installation for one customer makes its organisation with the link they got (`org.created`,
   * `installation.first_owner_joined`). The link goes in the same transaction, so a second press finds none (404). Only for the address it was
   * made for, which their sign-in has to have confirmed, as with an invitation.
   */
  async acceptFirstOwner(actor: Actor & { sessionId: string }, link: FirstOwnerLink): Promise<{ orgId: string; role: 'owner' }> {
    const me = await this.ownEmail(actor.userId)
    if (!me.verified || !me.email) {
      throw new AuthzRefusal('invitation.accept', 'email_unverified', 'forbidden', {
        message: 'Verify your email address to accept this invitation.',
        details: { reason: 'email_unverified' },
        target: { invitation_id: link.id },
      })
    }
    if (me.email.toLowerCase() !== link.email.toLowerCase()) {
      throw new AuthzRefusal('invitation.accept', 'email_mismatch', 'forbidden', {
        message: 'This link is for another email address.',
        details: { reason: 'email_mismatch', invitedEmail: maskEmail(link.email) },
        target: { invitation_id: link.id },
      })
    }
    const org = await this.createOrg(actor, { name: link.orgName, slug: link.orgSlug }, {
      // first, so that a second press waits here and finds no link, and is not told that the name is taken
      first: (tx) => useUpFirstOwnerLink(tx, link.id, this.clock()),
      last: async (tx) => {
        await tx.named('orgs.accept_current')`update user_sessions set current_org_id = ${tx.orgId} where id = ${actor.sessionId} and user_id = ${actor.userId}`
        await this.record(tx, actor, 'installation.first_owner_joined', { type: 'organization', id: tx.orgId }, { link_id: link.id })
      },
    })
    return { orgId: org.id, role: 'owner' }
  }

  /**
   * Join by the domain of one's own confirmed address (`member.domain_joined`). Everything that allowed it is read again
   * under the lock of the organisation's seats: the domain is still confirmed, its people may still join, and nobody
   * removed the person since they last joined. Whatever of it fails answers 404, as for an organisation that is not
   * there: the page asks which ones there are before it offers any.
   */
  async joinByDomain(
    actor: Actor & { sessionId: string },
    orgId: string,
    { email, domain }: { email: string; domain: string },
    onJoined: (tx: OrgTx, member: { userId: string; role: DomainJoinRoleName }) => Promise<void>,
  ): Promise<{ orgId: string; role: DomainJoinRoleName }> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        await lock(tx, `orgs.seats:${tx.orgId}`)
        await this.holdOrg(tx)
        const member = await tx.named('orgs.join_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${actor.userId}`
        if (member.length > 0) throw new ApiError('conflict', 'You are already a member of this organisation.', { details: { reason: 'already_member', orgId: tx.orgId } })
        const role = await this.domainJoinRole(tx)
        const confirmed = await tx.named('orgs.join_domain')`
          select 1 from org_domains d join organizations o on o.id = d.org_id
          where d.org_id = ${tx.orgId} and d.domain = ${domain}::citext and d.state = 'verified' and o.suspended_at is null and o.key_locked_at is null and not o.personal`
        if (!role || confirmed.length === 0 || (await removedByOthersSinceJoined(tx, actor.userId)) || (await isSwitchedOff(tx, { userId: actor.userId, email }))) throw new ApiError('not_found')
        await this.checkSeats(tx, {})
        await tx.named('orgs.join_insert')`insert into memberships (org_id, user_id, role) values (${tx.orgId}, ${actor.userId}, ${role})`
        await tx.named('orgs.join_current')`update user_sessions set current_org_id = ${tx.orgId} where id = ${actor.sessionId} and user_id = ${actor.userId}`
        await this.record(tx, actor, 'member.domain_joined', { type: 'user', id: actor.userId }, { role })
        await onJoined(tx, { userId: actor.userId, role })
        await notifyMembershipChanged(tx, actor.userId)
        return { orgId: tx.orgId, role }
      },
      { userId: actor.userId, name: 'orgs.join_by_domain' },
    )
  }

  /**
   * Somebody who asked to be let in becomes a member (modules/join-requests/). Their address has to be the confirmed one they
   * asked with: it says that they are of this company. The caller writes the audit row.
   */
  async addAsked(tx: OrgTx, actor: Actor, person: { userId: string; email: string; role: InvitableRole }): Promise<void> {
    await lock(tx, `orgs.seats:${tx.orgId}`)
    await this.holdOrg(tx)
    const member = await tx.named('orgs.asked_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${person.userId}`
    if (member.length > 0) throw new ApiError('conflict', 'This person is already a member.', { details: { reason: 'already_member' } })
    await this.checkSeats(tx, {})
    await tx.named('orgs.asked_insert')`insert into memberships (org_id, user_id, role, invited_by) values (${tx.orgId}, ${person.userId}, ${person.role}, ${actor.userId})`
    // the organisation reads the account of a member only, so it is looked at now
    const [account] = await tx.named('orgs.asked_account')<{ email: string | null }>`
      select primary_email::text as email from users where id = ${person.userId} and email_verified and deleted_at is null and disabled_at is null`
    if (account?.email?.toLowerCase() !== person.email.toLowerCase()) {
      throw new ApiError('conflict', 'This person has another email address now, or none that is confirmed.', { details: { reason: 'address_changed' } })
    }
    await notifyMembershipChanged(tx, person.userId)
  }
}

/** `invitations.cleanup`: deletes invitations accepted, revoked or expired more than 30 days ago (every organisation). */
export async function cleanupInvitations(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - CLOSED_INVITATION_RETENTION_DAYS * 86_400_000)
  const rows = await db.system(
    'retention.sweep',
    (tx) => tx.named('invitations.cleanup')`
      delete from invitations where coalesce(accepted_at, revoked_at, expires_at) <= ${cutoff} or expires_at <= ${cutoff} returning id`,
    { name: 'invitations.cleanup' },
  )
  return rows.length
}

/** `org_slugs.cleanup`: deletes the slugs of every organisation that it gave up a year ago. Until then links with them lead on. */
export async function cleanupSlugReservations(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - SLUG_LEADS_ON_MS)
  const rows = await db.system('retention.sweep', (tx) => tx.named('org_slugs.cleanup')`delete from org_slugs where released_at is not null and released_at <= ${cutoff} returning slug`, {
    name: 'org_slugs.cleanup',
  })
  return rows.length
}
