/**
 * Which organisations a signed-in person could join with one press, by their confirmed email address: those that
 * invited the address, and the one that has confirmed its domain and lets its people join by themselves
 * (docs/cloud/organisations-and-roles.md#joining-by-the-domain-of-an-address).
 *
 * The person is a member of none of them, so finding them is the system task `company.lookup`, which reads ids only.
 * What the page shows of each is then read in that organisation's `Db.withOrg`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CompanyAsk, InvitableRole } from '@nexgile/platform-client'
import { removedByOthersSinceJoined } from '../../audit/recorded.ts'
import { isSwitchedOff } from '../directory/store.ts'
import { askOf } from '../join-requests/store.ts'
import { seatsFull } from '../orgs/hooks.ts'
import type { OrgStore } from '../orgs/store.ts'

/** How many organisations are shown: a person with more open invitations has the emails. */
export const COMPANY_MAX_ORGS = 10
const COLLEAGUES = 4
const ADMINISTRATORS = 3

export interface OpenInvitation {
  id: string
  orgId: string
}

export interface JoinableOrg {
  orgId: string
  name: string
  by: 'invitation' | 'domain'
  invitedBy: string | null
  role: InvitableRole
  members: number
  colleagues: string[]
  administrators: string[]
  seatFree: boolean
}

/** The open invitations of an address, the newest first, one for each organisation that is there. */
export async function openInvitations(db: Db, email: string, now: Date): Promise<OpenInvitation[]> {
  const rows = await db.system(
    'company.lookup',
    (tx) => tx.named('company.invitations')<{ id: string; org_id: string }>`
      select i.id, i.org_id from invitations i join organizations o on o.id = i.org_id
      where i.email = ${email}::citext and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${now}
        and o.deleted_at is null and o.suspended_at is null
      order by i.created_at desc, i.id desc
      limit ${COMPANY_MAX_ORGS}`,
    { name: 'company.invitations' },
  )
  return rows.map((r) => ({ id: r.id, orgId: r.org_id }))
}

/** The organisation that has confirmed a domain. */
export async function orgOfDomain(db: Db, domain: string): Promise<string | null> {
  const rows = await db.system(
    'company.lookup',
    (tx) => tx.named('company.domain')<{ org_id: string }>`
      select d.org_id from org_domains d join organizations o on o.id = d.org_id
      where d.domain = ${domain}::citext and d.state = 'verified' and o.deleted_at is null and o.suspended_at is null and not o.personal`,
    { name: 'company.domain' },
  )
  return rows[0]?.org_id ?? null
}

/**
 * Whether an organisation here waits for this address: it has confirmed the domain, or invited the address as a member, as
 * a guest or to a step of its setup. With `link`, the hash of the token of such a link, only that link counts beside the
 * domain: whoever asks has not shown yet that the mailbox is theirs, and learns nothing that the link did not tell them.
 */
export async function isExpected(db: Db, person: { email: string; domain: string | null; link?: Uint8Array | null }, now: Date): Promise<boolean> {
  const { email, domain } = person
  const byLink = person.link !== undefined
  const hash = person.link ? Buffer.from(person.link) : null
  const rows = await db.system(
    'company.lookup',
    (tx) => tx.named('company.expected')<{ expected: boolean }>`
      select exists (
        select 1 from organizations o where o.deleted_at is null and o.suspended_at is null and o.id in (
          select org_id from org_domains where domain = ${domain}::citext and state = 'verified'
          union all
          select org_id from invitations
            where email = ${email}::citext and accepted_at is null and revoked_at is null and expires_at > ${now} and (not ${byLink} or token_hash = ${hash}::bytea)
          union all
          select org_id from guest_invitations
            where email = ${email}::citext and accepted_at is null and revoked_at is null and expires_at > ${now} and (not ${byLink} or token_hash = ${hash}::bytea)
          union all
          select org_id from setup_handovers
            where email = ${email}::citext and revoked_at is null and expires_at > ${now} and (not ${byLink} or token_hash = ${hash}::bytea)
        )
      ) as expected`,
    { name: 'company.expected' },
  )
  return rows[0]?.expected === true
}

interface Deps {
  db: Db
  orgs: OrgStore
  defaultMaxMembers: number
  now: Date
}

/** The names of up to `limit` people of the organisation who have one: of its owners and administrators, or of the others. */
async function names(tx: OrgTx, administrators: boolean, limit: number): Promise<string[]> {
  const rows = await tx.named('company.people')<{ display_name: string }>`
    select u.display_name from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and (m.role in ('owner', 'admin')) = ${administrators} and coalesce(u.display_name, '') <> ''
    order by (m.role = 'owner') desc, m.created_at, m.user_id
    limit ${limit}`
  return rows.map((r) => r.display_name)
}

/** The organisation as somebody who is asked to join it sees it; null when they are in it, or may not join this way. */
async function joinable(deps: Deps, { userId, email }: { userId: string; email: string }, orgId: string, invitationId: string | null): Promise<JoinableOrg | null> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const [org] = await tx.named('company.org')<{ name: string; members: number; is_member: boolean }>`
        select o.name,
          (select count(*)::int from memberships m where m.org_id = o.id) as members,
          exists (select 1 from memberships m where m.org_id = o.id and m.user_id = ${userId}) as is_member
        from organizations o where o.id = ${tx.orgId} and o.deleted_at is null`
      if (!org || org.is_member || org.members === 0) return null
      const way = invitationId ? await invited(tx, invitationId) : await byDomain(tx, deps.orgs, { userId, email })
      if (!way) return null
      const full = await seatsFull({ tx, orgId: tx.orgId, now: deps.now, ...(invitationId ? { excludeInvitationId: invitationId } : {}) }, deps.defaultMaxMembers)
      return {
        orgId: tx.orgId,
        name: org.name,
        ...way,
        members: org.members,
        colleagues: await names(tx, false, COLLEAGUES),
        administrators: await names(tx, true, ADMINISTRATORS),
        seatFree: full === null,
      }
    },
    { userId, name: 'company.org' },
  )
}

async function invited(tx: OrgTx, invitationId: string): Promise<Pick<JoinableOrg, 'by' | 'invitedBy' | 'role'> | null> {
  const [row] = await tx.named('company.invitation')<{ role: InvitableRole; invited_by: string | null }>`
    select i.role, u.display_name as invited_by from invitations i left join users u on u.id = i.invited_by
    where i.org_id = ${tx.orgId} and i.id = ${invitationId}`
  return row ? { by: 'invitation', invitedBy: row.invited_by, role: row.role } : null
}

async function byDomain(tx: OrgTx, orgs: OrgStore, who: { userId: string; email: string }): Promise<Pick<JoinableOrg, 'by' | 'invitedBy' | 'role'> | null> {
  const role = await orgs.domainJoinRole(tx)
  // Whom somebody removed, or the company's directory switched off, needs an invitation again, as with single sign-on (sso/jit.ts).
  if (!role || (await removedByOthersSinceJoined(tx, who.userId)) || (await isSwitchedOff(tx, who))) return null
  return { by: 'domain', invitedBy: null, role }
}

/**
 * Whether the domain is here with an organisation the person is not in, the organisations they can join, and whether they
 * can ask the administrators of that organisation to let them in: only when nothing else lets them in now.
 */
export async function joinableOrgs(deps: Deps, person: { userId: string; email: string; domain: string | null }): Promise<{ isHere: boolean; ask: CompanyAsk | null; organisations: JoinableOrg[] }> {
  const organisations: JoinableOrg[] = []
  for (const invitation of await openInvitations(deps.db, person.email, deps.now)) {
    const org = await joinable(deps, person, invitation.orgId, invitation.id)
    if (org) organisations.push(org)
  }
  const holder = person.domain ? await orgOfDomain(deps.db, person.domain) : null
  if (!holder || (await isMember(deps.db, person.userId, holder))) return { isHere: false, ask: null, organisations }
  if (organisations.length < COMPANY_MAX_ORGS && !organisations.some((org) => org.orgId === holder)) {
    const org = await joinable(deps, person, holder, null)
    if (org) organisations.push(org)
  }
  const lets = organisations.some((org) => org.orgId === holder && org.seatFree)
  const ask = lets ? null : await deps.db.withOrg(holder, (tx) => askOf(tx, person.userId, deps.now), { userId: person.userId, name: 'company.ask' })
  return { isHere: true, ask, organisations }
}

async function isMember(db: Db, userId: string, orgId: string): Promise<boolean> {
  const rows = await db.withUser(userId, (tx) => tx.named('company.is_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}`, { name: 'company.is_member' })
  return rows.length > 0
}
