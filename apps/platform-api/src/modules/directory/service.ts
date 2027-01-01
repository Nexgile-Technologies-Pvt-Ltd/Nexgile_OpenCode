/**
 * What the directory's word does to memberships (docs/cloud/directory.md):
 *
 * - Switched on: somebody who has an account here becomes a member at once; everybody else with their first sign-in through the
 *   company (`sso/jit.ts` asks `directoryEntry`), without an invitation.
 * - Switched off, or deleted: the membership ends as if an owner had ended it, and with it their API tokens, open pages and live
 *   connections; what they looked after is listed for those who stay. Their access as a guest ends too, their open invitations are
 *   withdrawn, and the sessions they opened through the company's sign-in are closed. The last owner stays: the change is refused, so
 *   that the directory shows an error, and nothing is half done.
 * - Switched on again: they are back at once, with the role they had (an owner comes back as an admin: no list kept elsewhere makes
 *   an owner), or the one their groups give now.
 * - Groups give roles by the table that the owners keep for the company sign-in, now at the moment the group changes and not only with
 *   the next sign-in.
 *
 * Only a change counts. Somebody whom the directory switched off long ago and an administrator invited since stays when the directory
 * sends a new surname; somebody whose membership was ended here by hand is not brought back until the directory switches them off and on.
 */
import { ownRolesOn, type Db, type OrgTx } from '@nexgile/db'
import { type InvitableRole, type OrgRole, roleToGiveAgain } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { cutTitle } from '../../audit/activity.ts'
import { removedByOthersSinceJoined } from '../../audit/recorded.ts'
import { isApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { notifyMemberJoined } from '../../notifications/producers.ts'
import { endGuestsOfPerson } from '../../specs/guests/service.ts'
import type { IdentityStore } from '../identity/store.ts'
import { registerOnMemberRemoved, registerOnOrgDeleted, seatsFull } from '../orgs/hooks.ts'
import { notifyMembershipChanged, OrgStore, type OrgLimits } from '../orgs/store.ts'
import { rightsChanged } from '../own-roles/changed.ts'
import { followGroups, roleOfGroups } from '../sso/group-roles.ts'
import { activeProvider, listProviders } from '../sso/providers-store.ts'
import { emailDomainOf } from '../sso/sign-in.ts'
import type { DirectoryPerson } from './scim.ts'
import { accountsOf, allGroupNames, deletePerson, forgetAll, groupNamesOf, keepOut, keepRole, linkPerson, membersWithGroups, personOfAccount, textArray, type PersonRow } from './store.ts'

export interface DirectoryEnv {
  db: Db
  auditSink: AuditSink
  notifier: Notifier
  limits: OrgLimits
  now: () => number
  identities: Pick<IdentityStore, 'isAddressOnlySaid' | 'personFor' | 'personOfDirectory' | 'rememberDirectoryNumber' | 'revokeProviderSessions'>
}

/** The token that called, for the audit rows. */
export interface Caller {
  tokenId: string
  requestId: string | null
  ip: string | null
  userAgent: string | null
}

/** An account that belongs to a person of the directory. `proven`: they came through this company's own sign-in, so their address needs no other proof. */
export interface Account {
  userId: string
  proven: boolean
}

const addressesOf = (p: Pick<DirectoryPerson, 'email' | 'userName'>): string[] => [...new Set([p.email, p.userName].flatMap((a) => (a && a.includes('@') ? [a.toLowerCase()] : [])))]

/**
 * The account of somebody of the directory, looked for before the change begins: a member or guest of the organisation with their address;
 * who signed in through the company's provider under the id the directory gives them; or the account of an address at a domain the
 * organisation confirmed, since its directory speaks for those mailboxes. Not by the address when the directory had this account under
 * another number: whoever has left gives their address to somebody else. And not when the address of the account was only said, as the provider of a
 * partner's company can say any of its people.
 */
export async function accountOf(env: DirectoryEnv, orgId: string, p: Pick<DirectoryPerson, 'email' | 'userName' | 'externalId'>): Promise<Account | null> {
  const addresses = addressesOf(p)
  const here = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [known] = await tx.named('directory.account_here')<{ id: string }>`select id::text as id from users where id in (select people_with_address(${textArray(addresses)}::citext[])) order by (primary_email = ${p.email}::citext) desc nulls last limit 1`
      const domains = [...new Set(addresses.flatMap((a) => emailDomainOf(a) ?? []))]
      const rows = await tx.named('directory.domains')<{ domain: string }>`select domain::text as domain from org_domains where org_id = ${tx.orgId} and state = 'verified' and domain = any(${textArray(domains)}::citext[])`
      return { known: known?.id ?? null, providers: (await listProviders(tx)).map((one) => one.id), confirmed: rows.map((r) => r.domain.toLowerCase()) }
    },
    { name: 'directory.account_here' },
  )
  if (here.known && !(await env.identities.isAddressOnlySaid(orgId, here.known))) return { userId: here.known, proven: true }
  if (p.externalId) {
    for (const id of here.providers) {
      const userId = await env.identities.personFor({ provider: `org:${id}`, subject: p.externalId, email: null }, null)
      if (userId) return { userId, proven: true }
    }
    const before = await env.identities.personOfDirectory(orgId, { number: p.externalId, address: null })
    if (before) return { userId: before, proven: true }
  }
  for (const address of addresses) {
    if (!here.confirmed.includes(emailDomainOf(address) ?? '')) continue
    const userId = await env.identities.personOfDirectory(orgId, { number: p.externalId, address })
    if (userId) return { userId, proven: false }
  }
  return null
}

const directory = (caller: Caller) => ({ actor: { type: 'api_token' as const, id: caller.tokenId }, requestId: caller.requestId, ip: caller.ip, userAgent: caller.userAgent })

/** What has to happen once the change is stored: the sessions of this account that the company's sign-in opened are closed. */
export interface Settled {
  signOut: string | null
}

/** Brings the membership in line with what the directory says about a person now; `before`: whether they were switched on (null: they are new). */
export async function settlePerson(env: DirectoryEnv, tx: OrgTx, caller: Caller, person: PersonRow, before: boolean | null, account: Account | null): Promise<Settled> {
  let userId = person.userId
  if (!userId && account && (await linkPerson(tx, person.id, account.userId))) userId = account.userId
  if (!person.active) return before === false ? { signOut: null } : switchOff(env, tx, caller, person, userId)
  if (!userId) return { signOut: null }
  if (await isMember(tx, userId)) await followDirectory(env, tx, [person.id])
  // somebody whom an administrator removed before the directory was connected is not brought back by its first list
  else if (before === null && (await removedByOthersSinceJoined(tx, userId, { butDirectory: true }))) await keepOut(tx, userId)
  else if (before !== true || !person.userId) await admit(env, tx, caller, { ...person, userId }, person.userId !== null || account?.proven === true)
  return { signOut: null }
}

const isMember = async (tx: OrgTx, userId: string): Promise<boolean> =>
  (await tx.named('directory.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}`).length > 0

/** They are a member again, or for the first time, if a seat is free and nobody here ended their membership; otherwise their next sign-in decides. */
async function admit(env: DirectoryEnv, tx: OrgTx, caller: Caller, person: PersonRow & { userId: string }, proven: boolean): Promise<void> {
  if (person.keptOut) return
  // seats are counted one change at a time per organisation (the key of PLT-04's invitations)
  await tx.named('directory.seats_lock')`select pg_advisory_xact_lock(hashtextextended(${`orgs.seats:${tx.orgId}`}, 0))`
  if (await seatsFull({ tx, orgId: tx.orgId, now: new Date(env.now()) }, env.limits.defaultMaxMembers)) return
  const provider = await activeProvider(tx)
  const given = provider ? roleOfGroups(provider.groupRoles, await groupNamesOf(tx, person.id)) : null
  const role = given?.role ?? roleBefore(person.lastRole) ?? provider?.defaultRole ?? 'viewer'
  await tx.named('directory.member_insert')`insert into memberships (org_id, user_id, role, role_group) values (${tx.orgId}, ${person.userId}, ${role}, ${given?.group ?? null}) on conflict do nothing`
  // the organisation reads the account of a member only, so it is looked at now
  const [able] = await tx.named('directory.member_account')<{ able: boolean }>`select (email_verified or ${proven}) and deleted_at is null and disabled_at is null and suspended_at is null as able from users where id = ${person.userId}`
  if (!able?.able) {
    await tx.named('directory.member_not')`delete from memberships where org_id = ${tx.orgId} and user_id = ${person.userId}`
    return
  }
  await env.auditSink.record(
    { action: 'directory.member_added', orgId: tx.orgId, ...directory(caller), target: { type: 'user', id: person.userId }, outcome: 'success', details: { role, ...(given ? { group: cutTitle(given.group) } : {}) } },
    tx,
  )
  await notifyMemberJoined(env.notifier, tx, { userId: person.userId, role, invitationId: crypto.randomUUID() })
  await notifyMembershipChanged(tx, person.userId)
}

/** The role somebody comes back with: no list kept elsewhere makes an owner. */
export const roleBefore = (role: OrgRole | null): InvitableRole | null => role && roleToGiveAgain(role)

async function switchOff(env: DirectoryEnv, tx: OrgTx, caller: Caller, person: PersonRow, userId: string | null): Promise<Settled> {
  const { actor, ...request } = directory(caller)
  const store = new OrgStore(env.db, env.now, env.limits, env.auditSink)
  if (userId && (await isMember(tx, userId))) await store.removeByDirectory(tx, { ...request, auditActor: actor }, userId)
  const addresses = addressesOf(person)
  await endGuestsOfPerson({ audit: env.auditSink, now: env.now }, tx, { userId, emails: addresses })
  await store.withdrawInvitations(tx, { ...request, auditActor: actor }, addresses)
  return { signOut: userId }
}

/** Somebody is no longer in the directory at all: as switched off, and forgotten. */
export async function removePerson(env: DirectoryEnv, tx: OrgTx, caller: Caller, person: PersonRow, account: Account | null): Promise<Settled> {
  const settled = person.active ? await switchOff(env, tx, caller, person, person.userId ?? account?.userId ?? null) : { signOut: null }
  await deletePerson(tx, person.id)
  return settled
}

/** After the change is stored. */
export async function signOutOf(env: DirectoryEnv, orgId: string, caller: Caller, userId: string): Promise<number> {
  const providers = await env.db.withOrg(orgId, async (tx) => (await listProviders(tx)).map((p) => p.id), { name: 'directory.providers' })
  let ended = 0
  for (const id of providers) ended += await env.identities.revokeProviderSessions(id, 'directory_off', { userId: null, ip: caller.ip, userAgent: caller.userAgent, requestId: caller.requestId }, userId)
  return ended
}

/**
 * The roles that groups of the directory give, for these people of it (null: everybody), as at a sign-in. A role from a group that
 * the directory does not send stays: only the sign-in knows about that one. `gone`: names of groups that are not there any more.
 */
export async function followDirectory(env: Pick<DirectoryEnv, 'auditSink' | 'now'>, tx: OrgTx, personIds: readonly string[] | null, gone: readonly string[] = []): Promise<void> {
  if (personIds?.length === 0) return
  // a group can have own roles of the organisation: whoever came in or went out has other rights now
  if (personIds && ownRolesOn(tx.orgId)) await rightsChanged(tx, await accountsOf(tx, personIds), new Date(env.now()))
  const provider = await activeProvider(tx)
  if (!provider || provider.groupRoles.length === 0) return
  const known = new Set([...(await allGroupNames(tx)), ...gone])
  if (known.size === 0) return
  const at = new Date(env.now())
  for (const m of await membersWithGroups(tx, personIds)) {
    const groups = m.roleGroup !== null && !known.has(m.roleGroup) ? [...m.groups, m.roleGroup] : m.groups
    await followGroups(tx, provider, groups, m, { auditSink: env.auditSink, at })
  }
}

export interface DirectoryEntry {
  id: string
  /** Their account was known before this sign-in. */
  known: boolean
  active: boolean
  /** Somebody here ended their membership since the directory switched them on. */
  keptOut: boolean
  /** The role they had when their membership ended. */
  role: 'admin' | 'editor' | 'viewer' | null
  groups: string[]
}

/** What the directory says about somebody who signs in through the company (`sso/jit.ts`); null when it never sent them. `link`: their account is known now. */
export async function directoryEntry(tx: OrgTx, who: { userId: string | null; email: string | null; subject?: string | null }, link = false): Promise<DirectoryEntry | null> {
  const person = await personOfAccount(tx, who)
  if (!person) return null
  if (link && who.userId && !person.userId) await linkPerson(tx, person.id, who.userId)
  return { id: person.id, known: person.userId !== null, active: person.active, keptOut: person.keptOut, role: roleBefore(person.lastRole), groups: await groupNamesOf(tx, person.id) }
}

/** Whether a refusal is the one of the last owner, who cannot be removed. */
export const isLastOwner = (err: unknown): boolean => isApiError(err) && typeof err.details === 'object' && err.details !== null && (err.details as { reason?: unknown }).reason === 'last_owner'

/** Somebody whose membership is ended here stays out, although the directory has them switched on; a deleted organisation keeps nobody. */
export function registerDirectoryHooks(): () => void {
  const removeKeptOut = registerOnMemberRemoved('directory.kept_out', async (tx, event) => {
    await keepRole(tx, event.userId, event.role)
    if (event.reason === 'removed' && !event.byDirectory) await keepOut(tx, event.userId)
  })
  const removeForget = registerOnOrgDeleted('directory.forget', async (orgId, ctx) => {
    await ctx.db.withOrg(orgId, forgetAll, { name: 'directory.org_deleted' })
  })
  return () => {
    removeKeptOut()
    removeForget()
  }
}
