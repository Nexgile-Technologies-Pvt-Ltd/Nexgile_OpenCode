/**
 * `authorize()`: the one permission check of every organisation route (PLT-04 step 3).
 *
 * Rules, in order:
 * 1. The caller must be a member of `target.orgId`, and the organisation must not be deleted; otherwise `not_member`,
 *    answered 404 so the organisation's existence is not revealed. A member of an organisation an operator suspended
 *    (OPS-13) is refused every action: `suspended`, answered 403 `org_suspended`.
 * 2. An API token (PLT-14) must carry the action in its scopes; otherwise `scope` (403).
 * 3. The member's role must allow the action (policy.ts), or a registered resource grant resolver must give it on
 *    `target.resource`; otherwise `role` or `resource` (403). A resolver that does not find the resource in the
 *    organisation answers 404 (`resource`).
 *
 * Between 1 and 2, single sign-on enforcement (PLT-18 step 7, docs/cloud/single-sign-on.md#enforcement): when the
 * organisation's active identity provider is `enforced`, a member whose primary email is in one of its verified
 * domains needs a session from that provider; otherwise `sso_required` (403, with `signInUrl`). Owners are let in
 * anyway, with `breakGlass` on the decision (the binder and the gateway record it once per session). Only signed-in
 * people (a principal the session authenticator made, which carries `identityProviderId`), the apps they connected and
 * personal API tokens are subject; service tokens, the specs agent's own tokens and principals a service makes for
 * itself are not. `ssoEnforcementOff` (the kill switch
 * PLATFORM_SSO_ENFORCEMENT_OFF=1) skips it.
 *
 * Before that, the addresses from which the organisation is reached (CTL-4, docs/cloud/allowed-addresses.md): whoever comes from another one is
 * refused: `address_refused` (403, with their own address and whom to ask, and nothing of the list). It is asked for guests and for somebody
 * with a step of the setup too, and never of who is nobody of the organisation: they get their 404. Who comes from where is beside the
 * principal (modules/address-lists/came-from.ts); one that nobody said it of is refused where a list is on.
 *
 * Then, in a person's personal space (ADR 0014, `organizations.personal`), the actions of
 * `PERSONAL_SPACE_BLOCKED_ACTIONS` are refused to everyone, its owner included: `personal_space` (403 `forbidden`,
 * `details.reason: 'personal_space'`). It has one member and goes with their account, so nobody is invited, removed
 * or made its owner, it has no single sign-on, and it is not deleted by itself.
 *
 * The membership row is read in the transaction of the request (no cache), so a removed member loses access on
 * their next request. Routes do not call this themselves: an `org` route declares
 * `authz: { action, orgFrom: 'params.orgId', resource? }` and the binder (http/bind-routes.ts) runs `decide()` and
 * then the handler in one `Db.withOrg(orgId, { userId })` transaction. `authorize(ctx, …)` is for a second check
 * inside such a handler, on the same transaction.
 *
 * Guests (SGN-2, docs/adr/0025-guests.md) are not members, so rule 1 answers them 404 everywhere. A route that says
 * `authz: { …, guests: true }` admits a signed-in guest too (`decideGuest`): with the actions their grant gives on the
 * route's document, and 404 for anything else. A reading route (GET) then runs in the guest's own transaction
 * (`Db.withGuest`), where row-level security shows only their documents; any other route runs in the organisation's, as
 * for a member, after the same check there.
 *
 * Somebody who has one step of the organisation's setup (docs/cloud/setup.md) is let in on the routes of that step only
 * (`handover-routes.ts`), a member without the role for it as well as somebody who is no member (`decideHandover`).
 *
 * A member whom an administrator lets approve in Studio (`memberships.studio_approver`) has the actions of
 * `STUDIO_APPROVER_ACTIONS` with any role, and an auditor (`memberships.auditor`) those of `AUDITOR_ACTIONS` (`memberAllows`,
 * policy.ts). The roles that an organisation puts together itself (CTL-3, own-roles.ts) add the actions of their rights in the same way, for a
 * service token too.
 *
 * What is about a project of Studio (`studio_project`) is asked twice: the role as above, and then the person's right on the
 * project (studio-project.ts), which only takes away. A project that is shut to them is answered as one that is not there.
 *
 * A role on a part of a project (SGN-7, docs/adr/0027-project-areas.md) counts only on the routes of `area-routes.ts`:
 * the resolver of a project's object gives it there (`OrgTx.areasOf`) and answers 404 anywhere else.
 */
import { ownRolesOn, sqlState, type Db, type FileReader, type OrgTx } from '@nexgile/db'
import { type AddressRefusedDetails, isOwner, type OrgRole, type OwnKeyRefusedDetails, PERSONAL_SPACE_BLOCKED_ACTIONS, type SetupHandoverStepName, studioRightAllows } from '@nexgile/platform-client'
import type { Principal, RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import type { AddressLists } from '../modules/address-lists/address-lists.ts'
import { isOwnClient } from '../modules/oauth/own-clients.ts'
import type { Action } from './actions.ts'
import { guestProjects, guestStay, type GuestStay } from './guest.ts'
import { heldStep, type HeldStep } from './handover.ts'
import { memberAllows, POLICY, type Standing } from './policy.ts'
import { scopesCover } from './scopes.ts'
import { NO_PROJECT_RIGHT, STUDIO_PROJECT, studioProjectGrant, type StudioProjectGrant } from './studio-project.ts'

export type DenyReason = 'not_member' | 'role' | 'scope' | 'resource' | 'suspended' | 'own_key' | 'sso_required' | 'address_refused' | 'personal_space' | 'project_right'

export type Decision = Allowed | Denied

export interface Allowed {
  allow: true
  /** Who they are in the organisation, with what counts besides the built-in role (CTL-3): what else they may do is asked of this. A Viewer for a guest and for somebody with a step of the setup. */
  standing: Standing
  /** What they may do in the project of Studio that this is about (ORG-1). */
  studioProject?: StudioProjectGrant
  /** An owner let in without the organisation's enforced identity provider (PLT-18 break-glass). */
  breakGlass?: BreakGlass
}

/** Whoever is let in without a role in the organisation. */
const LOOKS: Standing = { role: 'viewer' }

export interface Denied {
  allow: false
  reason: DenyReason
  /** 404 for `not_member` and for a resource the organisation does not have; 403 otherwise. */
  status: 403 | 404
  /** `sso_required`: where the person signs in through the organisation's provider (a path of this service). */
  signInUrl?: string
  /** `own_key`: what the caller is told. */
  ownKey?: OwnKeyRefusedDetails
  /** `address_refused`: what the caller is told. */
  address?: AddressRefusedDetails
  /** Whether the audit log has the same refusal from less than an hour ago. Only for whoever writes it there: the next one who asks hears yes. */
  isRepeat?: () => boolean
}

/** What a break-glass use is recorded with: the enforced provider, and the session or token that bypassed it. */
export interface BreakGlass {
  providerId: string
  /** `session:<id>` or `token:<id>`: a use is recorded once per key. */
  principalKey: string
}

export interface DecideOptions {
  /** PLATFORM_SSO_ENFORCEMENT_OFF=1: no organisation's single sign-on enforcement applies. */
  ssoEnforcementOff?: boolean
  /** The addresses from which organisations are reached (CTL-4). */
  addresses?: Pick<AddressLists, 'refuses'>
}

export interface ResourceRef {
  /** `workspace` (PLT-07); `spec_project`, `spec`, `spec_document` (SPC-01); … */
  type: string
  id: string
  orgId: string
}

export interface AuthzTarget {
  orgId: string
  resource?: ResourceRef
}

export interface ResourceGrantResolver {
  type: string
  /**
   * The actions `principal` has on `ref` through a grant, read inside `tx` (the organisation's transaction).
   * Null when the organisation has no such resource (answered 404).
   */
  resolve(tx: OrgTx, principal: Principal, ref: ResourceRef): Promise<ReadonlySet<Action> | null>
}

const RESOURCE_TYPE = /^[a-z][a-z0-9_]{0,62}$/

/** The resource grant resolvers, one per resource type. */
export class ResourceGrantRegistry {
  private readonly resolvers = new Map<string, ResourceGrantResolver>()

  register(resolver: ResourceGrantResolver): void {
    if (!RESOURCE_TYPE.test(resolver.type)) throw new TypeError(`resource type must be lower snake case: ${JSON.stringify(resolver.type)}`)
    if (this.resolvers.has(resolver.type)) throw new Error(`a resource grant resolver for "${resolver.type}" is already registered`)
    this.resolvers.set(resolver.type, resolver)
  }

  get(type: string): ResourceGrantResolver | undefined {
    return this.resolvers.get(type)
  }

  types(): string[] {
    return [...this.resolvers.keys()].sort()
  }
}

/** The registry `authorize()` uses in the service; PLT-07 and the SPC issues register theirs at startup. */
export const defaultResourceGrants = new ResourceGrantRegistry()

/** Register the resolver of one resource type; a second resolver for a type throws. */
export function registerResourceGrantResolver(resolver: ResourceGrantResolver): void {
  defaultResourceGrants.register(resolver)
}

/**
 * The person a principal acts for as an organisation member: a signed-in person, the owner of an API token, or the
 * person of an OAuth token (HND-06).
 */
export function memberIdOf(principal: Principal): string | null {
  const p = principal as { kind: string; userId?: unknown }
  if ((p.kind === 'user' || p.kind === 'api_token' || p.kind === 'oauth') && typeof p.userId === 'string') return p.userId
  return null
}

/**
 * SRC-6: whose files copied from a document system the caller sees: the person's, also with a token of theirs. A service
 * token acts for nobody who could open a file there, whoever made it, so it sees those that everyone here may read.
 */
export function fileReaderOf(principal: Principal): FileReader {
  const userId = memberIdOf(principal)
  return userId === null || isServiceToken(principal) ? 'nobody' : { userId }
}

/**
 * Whose role on the objects of an organisation counts: a member's (`userId`: a session, or a token of theirs), or a service
 * token's own (`serviceRole`), whoever made it and whether or not they are still here (PLT-14).
 */
export interface Caller {
  /** The member; for a service token its creator, who is named as the author of what it writes. */
  userId: string
  serviceRole?: OrgRole | Standing
}

/** The caller a principal is, or null for one that is nobody of an organisation. */
export function callerOf(principal: Principal): Caller | null {
  const userId = memberIdOf(principal)
  if (!userId) return null
  if (principal.kind !== 'api_token' || principal.tokenKind !== 'service') return { userId }
  // a service token without a role can do nothing (`decide()` refuses it before any resolver)
  return principal.serviceRole ? { userId, serviceRole: principal.serviceRights?.length ? { role: principal.serviceRole, rights: principal.serviceRights } : principal.serviceRole } : null
}

/** A service token acts with its own role in the organisation, never as the person who made it (PLT-14). */
export function isServiceToken(principal: Principal): boolean {
  return principal.kind === 'api_token' && principal.tokenKind === 'service'
}

/** The scopes of an API token (PLT-14) or an OAuth token (HND-06); null for callers without scopes (a session has its role's rights). */
export function scopesOf(principal: Principal): readonly string[] | null {
  const p = principal as { kind: string; scopes?: unknown }
  if (p.kind !== 'api_token' && p.kind !== 'oauth') return null
  return Array.isArray(p.scopes) ? (p.scopes as string[]) : []
}

/** An API token is bound to one organisation; a path naming another answers as for a non-member (404). */
function tokenOrgMismatch(principal: Principal, orgId: string): boolean {
  return principal.kind === 'api_token' && principal.orgId !== orgId
}

const NOT_MEMBER: Denied = Object.freeze({ allow: false, reason: 'not_member', status: 404 })
const SUSPENDED: Denied = Object.freeze({ allow: false, reason: 'suspended', status: 403 })
const PERSONAL_SPACE: Denied = Object.freeze({ allow: false, reason: 'personal_space', status: 403 })
/** ADR 0014: what a space of one person cannot do, whoever asks (the client's list, checked by role-actions.test.ts). */
const PERSONAL_SPACE_BLOCKED: ReadonlySet<string> = new Set(PERSONAL_SPACE_BLOCKED_ACTIONS)

/**
 * The error a denial is answered with: 404, 403 `org_suspended` for a suspended organisation (OPS-13), 403 `own_key_refused` with `OwnKeyRefusedDetails` for one
 * whose own key does not open its data any more (CTL-9), 403
 * `sso_required` with `details.signInUrl` (PLT-18), 403 `address_refused` with `AddressRefusedDetails` (CTL-4), 403 `forbidden` with `details.reason: 'personal_space'` for what
 * a personal space cannot do (ADR 0014), 403 with `project_right` for what the person's right on a project of Studio does not
 * allow (ORG-1), else 403.
 */
export function deniedError(decision: Denied, forbiddenMessage?: string): ApiError {
  const error = errorOf(decision, forbiddenMessage)
  const asked = ASKED.get(decision)
  if (asked) REFUSALS.set(error, { ...asked, decision })
  return error
}

/** What `Authorizer.inOrg` was asked when it refused: a route that is about no organisation by its address learns only in its handler which one it is. */
const ASKED = new WeakMap<Denied, { orgId: string; action: Action }>()
const REFUSALS = new WeakMap<Error, { orgId: string; action: Action; decision: Denied }>()

/** The refusal behind an error of `deniedError`, for the audit log; undefined where the organisation was not asked with `inOrg`. */
export const refusalBehind = (error: unknown): { orgId: string; action: Action; decision: Denied } | undefined => (error instanceof Error ? REFUSALS.get(error) : undefined)

function errorOf(decision: Denied, forbiddenMessage?: string): ApiError {
  if (decision.status === 404) return new ApiError('not_found')
  if (decision.reason === 'suspended') return new ApiError('org_suspended')
  if (decision.reason === 'own_key') return new ApiError('own_key_refused', undefined, { details: { ...decision.ownKey } })
  if (decision.reason === 'sso_required') return new ApiError('sso_required', undefined, { details: { signInUrl: decision.signInUrl ?? '/sign-in' } })
  if (decision.reason === 'address_refused') return new ApiError('address_refused', undefined, { details: { ...decision.address } })
  if (decision.reason === 'personal_space') return new ApiError('forbidden', 'A personal space is yours alone: it has no other members, and it stays with your account.', { details: { reason: 'personal_space' } })
  if (decision.reason === 'project_right') return new ApiError('forbidden', NO_PROJECT_RIGHT, { details: { reason: 'project_right' } })
  return new ApiError('forbidden', forbiddenMessage)
}

/**
 * The principal single sign-on enforcement applies to, with the key its break-glass use is recorded under: a session
 * the session authenticator made (it sets `identityProviderId`, null for the default provider), a personal API token
 * (never a provider's sign-in) or an OAuth token (HND-06: a grant outlives the session it was allowed in, so it counts
 * as that session's sign-in only until the session's end). Null for everything else: platform-api makes the tokens of
 * its own clients itself, for a turn, a job or a workspace it has let the person into (SAG-09, CWK-1), so they are no sign-in of anybody.
 */
function ssoSubject(principal: Principal): { identityProviderId: string | null; principalKey: string } | null {
  if (principal.kind === 'user') return principal.identityProviderId === undefined ? null : { identityProviderId: principal.identityProviderId, principalKey: `session:${principal.sessionId}` }
  if (principal.kind === 'api_token' && principal.tokenKind === 'personal') return { identityProviderId: null, principalKey: `token:${principal.tokenId}` }
  if (principal.kind === 'oauth') {
    if (isOwnClient(principal.clientId)) return null
    return { identityProviderId: principal.identityProviderId ?? null, principalKey: `oauth:${principal.grantId}` }
  }
  return null
}

/**
 * Where a person refused with `sso_required` signs in: the organisation's provider, back to its home page in the web
 * app (`/o/<slug>/agents`; the web app replaces it with the page the person was on).
 */
export function ssoSignInUrl(orgSlug: string): string {
  return `/api/v1/auth/sso/${encodeURIComponent(orgSlug)}?returnTo=${encodeURIComponent(`/o/${orgSlug}/agents`)}`
}

function denied(reason: DenyReason, status: 403 | 404): Denied {
  return { allow: false, reason, status }
}

/** Whether the person's primary email is in a domain the organisation verified (a lapsed domain no longer counts). */
async function inVerifiedDomain(tx: OrgTx, userId: string): Promise<boolean> {
  const [inDomain] = await tx.named('authz.sso_domain')<{ found: boolean }>`
    select exists (
      select 1 from users u join org_domains d on d.org_id = ${tx.orgId} and d.state = 'verified'
        and d.domain = rtrim(lower(substring(u.primary_email::text from '@([^@]+)$')), '.')::citext
      where u.id = ${userId}) as found`
  return inDomain?.found === true
}

/**
 * For what stays open after `decide()` let somebody in, such as the line to a workspace (LST-3): whether they have to sign in through the organisation's provider
 * by now, and did not. Never an owner, as in `decide()`.
 */
export async function hasToSignInThere(tx: OrgTx, principal: Principal, options: Pick<DecideOptions, 'ssoEnforcementOff'> = {}): Promise<boolean> {
  const subject = ssoSubject(principal)
  const userId = memberIdOf(principal)
  if (!subject || !userId || options.ssoEnforcementOff) return false
  const [provider] = await tx.named('authz.sso_still')<{ id: string; role: OrgRole }>`
    select p.id, m.role from org_identity_providers p join memberships m on m.org_id = p.org_id and m.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.state = 'active' and p.enforced`
  return provider !== undefined && provider.id !== subject.identityProviderId && !isOwner(provider.role) && (await inVerifiedDomain(tx, userId))
}

/** CTL-4: the refusal of a caller whom the organisation knows, and who comes from an address that is not one of its own. */
async function refusedAddress(tx: OrgTx, principal: Principal, { addresses }: DecideOptions, role?: OrgRole): Promise<Denied | null> {
  const refused = await addresses?.refuses(tx, principal, role !== undefined && isOwner(role))
  if (!refused) return null
  const { isRepeat, ...refusal } = refused
  return { allow: false, reason: 'address_refused', status: 403, address: { ...refusal, wayBack: principal.kind === 'user' && role !== undefined && isOwner(role) }, isRepeat }
}

/** CTL-9: what is done with an organisation whose own key was taken away: looking at the key, checking it, and deleting the organisation. */
const DESPITE_A_LOCK: ReadonlySet<Action> = new Set<Action>(['org.customer_key.read', 'org.customer_key.manage', 'org.delete', 'org.restore'])

async function ownKeyRefused(tx: OrgTx, maySee: boolean): Promise<Denied> {
  const [row] = await tx.named('authz.own_key')<{ name: string; locked_at: Date; trouble: 'refused' | 'no_answer' | null; since: Date | null }>`
    select o.name, o.key_locked_at as locked_at, k.trouble, k.trouble_since as since from organizations o left join org_customer_keys k on k.org_id = o.id where o.id = ${tx.orgId}`
  return {
    allow: false, reason: 'own_key', status: 403,
    ownKey: { organisation: row?.name ?? '', reason: row?.trouble ?? 'refused', since: (row?.since ?? row?.locked_at ?? new Date()).toISOString(), maySee },
  }
}

/** The decision for `action` on `target`, read in `tx` (a transaction of `target.orgId`). */
export async function decide(
  tx: OrgTx,
  principal: Principal,
  action: Action,
  target: AuthzTarget,
  grants: ResourceGrantRegistry = defaultResourceGrants,
  options: DecideOptions = {},
): Promise<Decision> {
  if (tx.orgId !== target.orgId) throw new Error(`authorize(${action}): the transaction is for another organisation`)
  const userId = memberIdOf(principal)
  if (!userId || tokenOrgMismatch(principal, target.orgId)) return NOT_MEMBER
  let role: OrgRole | undefined
  let suspended = false
  let locked = false
  let personal = false
  let studioApprover = false
  let auditor = false
  // CTL-3: of the organisation's own roles
  let rights: readonly string[] | undefined
  // OPS-07: `org.restore` is the one action on a deleted organisation (its handler checks hardDeleteAfter); for every
  // other action a deleted organisation is not found.
  const deletedToo = action === 'org.restore'
  let breakGlass: BreakGlass | undefined
  if (isServiceToken(principal)) {
    // A service token acts with its own role, whether or not its creator is still a member (PLT-14 step 3).
    const org = await tx.named('authz.service_token_org')<{ id: string; suspended: boolean; locked: boolean; personal: boolean }>`
      select id, suspended_at is not null as suspended, key_locked_at is not null as locked, personal from organizations where id = ${target.orgId} and (deleted_at is null or ${deletedToo})`
    role = org[0] && principal.kind === 'api_token' && principal.serviceRole ? principal.serviceRole : undefined
    suspended = org[0]?.suspended === true
    locked = org[0]?.locked === true
    personal = org[0]?.personal === true
    if (principal.kind === 'api_token' && principal.serviceRights?.length) rights = principal.serviceRights
    const elsewhere = role && !suspended ? await refusedAddress(tx, principal, options) : null
    if (elsewhere) return elsewhere
  } else {
    // A person, or a personal token: the owner's current role, so a demoted or removed person's token loses rights at once.
    // `sso_provider_id`: the organisation's active provider when it is enforced (PLT-18; at most one is active).
    const rows = await tx.named('authz.membership')<{ role: OrgRole; studio_approver: boolean; auditor: boolean; rights: string[] | null; suspended: boolean; locked: boolean; personal: boolean; slug: string; sso_provider_id: string | null }>`
      select m.role, m.studio_approver, m.auditor, case when ${ownRolesOn(target.orgId)}::boolean then own_rights(m.org_id, m.user_id) end as rights, o.suspended_at is not null as suspended, o.key_locked_at is not null as locked, o.personal, o.slug,
        (select p.id from org_identity_providers p where p.org_id = o.id and p.state = 'active' and p.enforced) as sso_provider_id
      from memberships m join organizations o on o.id = m.org_id
      where m.org_id = ${target.orgId} and m.user_id = ${userId} and (m.ends_at is null or m.ends_at > now()) and (o.deleted_at is null or ${deletedToo})`
    role = rows[0]?.role
    suspended = rows[0]?.suspended === true
    locked = rows[0]?.locked === true
    personal = rows[0]?.personal === true
    studioApprover = rows[0]?.studio_approver === true
    auditor = rows[0]?.auditor === true
    if (rows[0]?.rights) rights = rows[0].rights
    const elsewhere = role && !suspended ? await refusedAddress(tx, principal, options, role) : null
    if (elsewhere) return elsewhere
    const providerId = rows[0]?.sso_provider_id
    const subject = ssoSubject(principal)
    if (role && !suspended && providerId && subject && subject.identityProviderId !== providerId && !options.ssoEnforcementOff) {
      if (await inVerifiedDomain(tx, userId)) {
        if (!isOwner(role)) return { allow: false, reason: 'sso_required', status: 403, signInUrl: ssoSignInUrl(rows[0]?.slug ?? '') }
        breakGlass = { providerId, principalKey: subject.principalKey }
      }
    }
  }
  if (!role) return NOT_MEMBER
  // OPS-13: every member and token of a suspended organisation is refused (403 org_suspended).
  if (suspended) return SUSPENDED
  const standing: Standing = { role, ...(studioApprover && { studioApprover }), ...(auditor && { auditor }), ...(rights && { rights }) }
  // CTL-9: its own key does not open its data any more. Who may look after the key still can, and the organisation can be deleted
  if (locked && !DESPITE_A_LOCK.has(action)) return ownKeyRefused(tx, memberAllows(standing, 'org.customer_key.read'))
  // ADR 0014: a personal space has one member and goes with their account, so these are refused to its owner too.
  if (personal && PERSONAL_SPACE_BLOCKED.has(action)) return PERSONAL_SPACE
  const allowed: Allowed = { allow: true, standing, ...(breakGlass && { breakGlass }) }
  const scopes = scopesOf(principal)
  // Rights are the intersection: the role must allow the action and a scope must cover it.
  if (scopes && !scopesCover(scopes, action)) return denied('scope', 403)
  // OPN-1: what happens in Studio counts as somebody's (who may not approve it, who sees the project), and a service token is nobody
  // (the groups of people are the organisation's own, whoever looks after them: CLI-10)
  if (isServiceToken(principal) && action.startsWith('studio.') && action !== 'studio.people.manage') return denied('scope', 403)
  const resource = target.resource
  if (memberAllows(standing, action)) {
    if (resource?.type !== STUDIO_PROJECT) return allowed
    // ORG-1: the role allows it in the organisation; the project can allow less
    const grant = resource.orgId === target.orgId ? await studioProjectGrant(tx, resource.id, isServiceToken(principal) ? null : userId, standing) : null
    if (!grant) return denied('resource', 404)
    return studioRightAllows(grant, action) ? { ...allowed, studioProject: grant } : denied('project_right', 403)
  }
  if (resource?.type === STUDIO_PROJECT) return denied('role', 403)
  if (!resource) return denied(POLICY[action] === 'resource' ? 'resource' : 'role', 403)
  if (resource.orgId !== target.orgId) return denied('resource', 404)
  const resolver = grants.get(resource.type)
  // No resolver for the type yet (PLT-07 registers `workspace`): nobody has a grant, so a member is refused (403).
  if (!resolver) return denied('resource', 403)
  const granted = await resolver.resolve(tx, principal, resource)
  if (granted === null) return denied('resource', 404)
  return granted.has(action) ? allowed : denied('resource', 403)
}

/** What an organisation route's handler gets from the binder: the organisation, the caller's role, the transaction. */
export interface OrgScope {
  orgId: string
  /**
   * Who the caller is in the organisation: their built-in role with their extra rights and own roles (CTL-3); a Viewer, the lowest, for a guest, who has none
   * (see `guest`), and for somebody with a step of the setup. What they may do is asked with `memberAllows(standing, action)`, never of the name of a role.
   */
  standing: Standing
  /** What the caller may do in the project of Studio of the route (ORG-1): set on every route below one. */
  studioProject?: StudioProjectGrant
  /** Set for a guest of the organisation (SGN-2): only on a route whose `authz` says `guests: true`. */
  guest?: GuestStay
  /** Set for a guest with a role on a whole project (SGN-10): only on a route of `GUEST_PROJECT_ROUTES`, and then without `guest`. */
  projectGuest?: GuestStay
  /** Set for somebody let in by a step of the setup they were handed (docs/cloud/setup.md): only on a route of `HANDOVER_ROUTES`. */
  handover?: HeldStep
  /** The transaction the membership was read in; absent for `transaction: 'authz-only'` routes. */
  tx?: OrgTx
  /** An owner let in without the organisation's enforced identity provider (PLT-18): the caller records it. */
  breakGlass?: BreakGlass
}

/** The organisation scope of an organisation route's handler, with its transaction; throws on any other route. */
export function orgScope(ctx: RequestContext): OrgScope & { tx: OrgTx } {
  const scope = ctx.org
  if (!scope?.tx) throw new Error(`route ${ctx.route.id} has no organisation transaction (not an org route, or transaction: 'authz-only')`)
  return scope as OrgScope & { tx: OrgTx }
}

export type AuthorizedResult<T> = { allowed: true; value: T } | { allowed: false; decision: Denied }

/** How the binder authorizes organisation routes (tests without PostgreSQL swap it in AppDeps). */
export interface Authorizer {
  /**
   * Opens a `withOrg(target.orgId, { userId })` transaction, decides, and on allow runs `fn` in the same
   * transaction. A denial runs nothing and commits nothing.
   */
  inOrg<T>(principal: Principal, action: Action, target: AuthzTarget, fn: (scope: OrgScope & { tx: OrgTx }) => Promise<T>, opts?: InOrgOptions): Promise<AuthorizedResult<T>>
  /** The decision on a transaction already open for `target.orgId`. `handover`: the steps of the setup that let somebody do this too. */
  check(tx: OrgTx, principal: Principal, action: Action, target: AuthzTarget, opts?: Pick<InOrgOptions, 'handover'>): Promise<Decision>
  /** The decision for a guest of the organisation (SGN-2), on a transaction already open for `target.orgId`. */
  checkGuest(tx: OrgTx, userId: string, action: Action, target: AuthzTarget): Promise<Decision>
}

export interface InOrgOptions {
  /** The transaction's query name. */
  name?: string
  /**
   * The route admits guests of the organisation (SGN-2): `read` runs in the guest's own transaction, which shows only
   * their documents; `write` in the organisation's.
   */
  guests?: 'read' | 'write'
  /** The route is made for people who have a role on a part of a project only (SGN-7, `AREA_ROUTES`). */
  areas?: boolean
  /** The route is made for guests with a role on a whole project too (SGN-10, `GUEST_PROJECT_ROUTES`). */
  projectGuests?: boolean
  /** The steps of the setup whose holder may call the route (docs/cloud/setup.md, `HANDOVER_ROUTES`). */
  handover?: readonly SetupHandoverStepName[]
}

/** A guest let in: who, and the object the route is about (a document, a thread, a comment or a file of one; null: their own page). */
export interface GuestVisit extends GuestStay {
  orgId: string
  userId: string
  resource: Pick<ResourceRef, 'type' | 'id'> | null
}

export interface DbAuthorizerOptions {
  grants?: ResourceGrantRegistry
  /** Called with every decision (the binder counts `authz_decisions_total` here). */
  onDecision?(action: Action, decision: Decision): void
  /** PLATFORM_SSO_ENFORCEMENT_OFF=1 (`config.sso.enforcementOff`): no single sign-on enforcement. */
  ssoEnforcementOff?: boolean
  /** The addresses from which organisations are reached (CTL-4). */
  addresses?: Pick<AddressLists, 'refuses'>
  /** Whether guests are let in at all (OPS-16's `specs.guests`); on without it (tests). */
  guestsOn?(orgId: string, userId: string): boolean
  /** Whether guests have roles on whole projects (OPS-16's `specs.project_guests`); on without it (tests). */
  projectGuestsOn?(orgId: string, userId: string): boolean
  /** Called for each guest let in, before the answer leaves: the audit row of what they read (specs/guests/visits.ts). */
  onGuest?(visit: GuestVisit): Promise<void>
  /** Called for each member let in, however they came (SEE-5): it waits for nothing (modules/orgs/people/days.ts). */
  onMember?(principal: Principal, orgId: string, userId: string): void
}

/**
 * The decision for a guest of `target.orgId` (SGN-2): `not_member` (404) without a stay that counts now; without a
 * resource, their own page (allowed); else what the resource's resolver gives them, 404 when that is nothing, so that
 * a document that is not theirs and one that does not exist answer the same.
 */
export async function decideGuest(tx: OrgTx, userId: string, action: Action, target: AuthzTarget, grants: ResourceGrantRegistry = defaultResourceGrants): Promise<{ decision: Decision; stay: GuestStay | null }> {
  if (tx.orgId !== target.orgId) throw new Error(`decideGuest(${action}): the transaction is for another organisation`)
  const stay = await guestStay(tx, userId)
  if (!stay) return { decision: NOT_MEMBER, stay }
  const allow: Decision = { allow: true, standing: LOOKS }
  const resource = target.resource
  if (!resource) return { decision: allow, stay }
  if (resource.orgId !== target.orgId) return { decision: denied('resource', 404), stay }
  const granted = (await grants.get(resource.type)?.resolve(tx, { kind: 'user', userId, sessionId: '' }, resource)) ?? null
  if (!granted) return { decision: denied('resource', 404), stay }
  return { decision: granted.has(action) ? allow : denied('resource', 403), stay }
}

/**
 * The decision for a guest with a role on a whole project (SGN-10), in a transaction that shows no other project and nothing of
 * the organisation (the policies `area_limit` and `guest_limit`). Without a resource the route reads across projects, and
 * finds theirs. A token of theirs counts, narrowed by its scopes; a service token acts for nobody.
 */
export async function decideProjectGuest(tx: OrgTx, principal: Principal, action: Action, target: AuthzTarget, grants: ResourceGrantRegistry = defaultResourceGrants): Promise<{ decision: Decision; stay: GuestStay | null }> {
  if (tx.orgId !== target.orgId) throw new Error(`decideProjectGuest(${action}): the transaction is for another organisation`)
  const userId = memberIdOf(principal)
  if (!userId || isServiceToken(principal) || tokenOrgMismatch(principal, target.orgId)) return { decision: NOT_MEMBER, stay: null }
  const [first] = await guestProjects(tx, userId)
  if (!first) return { decision: NOT_MEMBER, stay: null }
  const stay: GuestStay = { guestId: first.guestId, emailDomain: first.emailDomain }
  const scopes = scopesOf(principal)
  if (scopes && !scopesCover(scopes, action)) return { decision: denied('scope', 403), stay }
  const allow: Decision = { allow: true, standing: LOOKS }
  const resource = target.resource
  if (!resource) return { decision: allow, stay }
  if (resource.orgId !== target.orgId) return { decision: denied('resource', 404), stay }
  const granted = (await grants.get(resource.type)?.resolve(tx, principal, resource)) ?? null
  if (!granted) return { decision: denied('resource', 404), stay }
  return { decision: granted.has(action) ? allow : denied('resource', 403), stay }
}

/**
 * The decision for somebody who has one of `steps` of the organisation's setup, after `decide()` refused them for want of a
 * membership or of a role. Only a person in a session: no token, and nobody's agent. Who comes from a domain of the
 * organisation signs in through its provider where that is enforced, as its members do.
 */
export async function decideHandover(tx: OrgTx, principal: Principal, steps: readonly SetupHandoverStepName[], options: DecideOptions = {}): Promise<{ decision: Decision; held: HeldStep | null }> {
  if (principal.kind !== 'user') return { decision: NOT_MEMBER, held: null }
  const held = await heldStep(tx, principal.userId, steps)
  if (!held) return { decision: NOT_MEMBER, held }
  const [enforced] = await tx.named('authz.handover_sso')<{ id: string; slug: string }>`
    select p.id, o.slug from org_identity_providers p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.state = 'active' and p.enforced`
  const subject = ssoSubject(principal)
  if (enforced && subject && subject.identityProviderId !== enforced.id && !options.ssoEnforcementOff && (await inVerifiedDomain(tx, principal.userId))) {
    return { decision: { allow: false, reason: 'sso_required', status: 403, signInUrl: ssoSignInUrl(enforced.slug) }, held: null }
  }
  return { decision: { allow: true, standing: LOOKS }, held }
}

/** What somebody hears who holds a step of the setup and is refused. */
const saysWhy = (decision: Decision): boolean => !decision.allow && (decision.reason === 'sso_required' || decision.reason === 'address_refused' || decision.reason === 'own_key')

/** Whether a step of the setup is asked about after this refusal. */
const mayHoldStep = (decision: Denied): boolean => decision.reason === 'not_member' || decision.reason === 'role'

/** The authorizer of the service: memberships and organisations in PostgreSQL. */
export function dbAuthorizer(db: Db, options: DbAuthorizerOptions = {}): Authorizer {
  const grants = options.grants ?? defaultResourceGrants
  const decideOptions: DecideOptions = { ssoEnforcementOff: options.ssoEnforcementOff === true, ...(options.addresses && { addresses: options.addresses }) }
  /** Somebody who is let in without a membership comes from an address of the organisation too. */
  const fromHere = async (tx: OrgTx, principal: Principal, decision: Decision): Promise<Decision> => (decision.allow ? ((await refusedAddress(tx, principal, decideOptions)) ?? decision) : decision)
  const projectGuestsOn = (orgId: string, userId: string) => options.guestsOn?.(orgId, userId) !== false && options.projectGuestsOn?.(orgId, userId) !== false
  const seen = (action: Action, decision: Decision): Decision => {
    options.onDecision?.(action, decision)
    return decision
  }
  return {
    async inOrg(principal, action, target, fn, opts) {
      const no = (refused: Denied): { allowed: false; decision: Denied } => {
        const decision = { ...refused }
        ASKED.set(decision, { orgId: target.orgId, action })
        return { allowed: false, decision }
      }
      const userId = memberIdOf(principal)
      if (!userId) return no(seen(action, NOT_MEMBER) as Denied)
      let refusal: Denied | null = null
      const run = async (tx: OrgTx, scope: OrgScope & { tx: OrgTx }) => {
        try {
          return await fn(scope)
        } catch (err) {
          // SGN-7: the database keeps somebody with a role on a part from writing what belongs to none of their parts
          if (tx.areasOf !== undefined && sqlState(err) === '42501' && err instanceof Error && err.message.includes('"area_limit"')) throw outsideArea(action)
          throw err
        }
      }
      const value = await db.withOrg(
        target.orgId,
        async (tx) => {
          const decision = await decide(tx, principal, action, target, grants, decideOptions)
          if (!decision.allow && opts?.handover && mayHoldStep(decision)) {
            const { held, decision: asked } = await decideHandover(tx, principal, opts.handover, decideOptions)
            const theirs = await fromHere(tx, principal, asked)
            if (theirs.allow && held) {
              seen(action, theirs)
              return run(tx, { orgId: target.orgId, standing: theirs.standing, handover: held, tx })
            }
            if (saysWhy(theirs)) {
              refusal = seen(action, theirs) as Denied
              return undefined
            }
          }
          seen(action, decision)
          if (!decision.allow) {
            refusal = decision
            return undefined
          }
          options.onMember?.(principal, target.orgId, userId)
          return run(tx, { orgId: target.orgId, standing: decision.standing, tx, ...(decision.studioProject && { studioProject: decision.studioProject }), ...(decision.breakGlass ? { breakGlass: decision.breakGlass } : {}) })
        },
        { userId, files: fileReaderOf(principal), name: opts?.name ?? `authz.${action}`, isServiceToken: isServiceToken(principal), areas: opts?.areas === true },
      )
      if (!refusal) return { allowed: true, value: value as Awaited<ReturnType<typeof fn>> }
      if ((refusal as Denied).reason === 'not_member' && opts?.projectGuests === true && !isServiceToken(principal) && projectGuestsOn(target.orgId, userId)) {
        let decided: Decision = NOT_MEMBER
        const theirs = await db.withOrg(
          target.orgId,
          async (tx) => {
            const { decision: asked, stay } = await decideProjectGuest(tx, principal, action, target, grants)
            const decision = await fromHere(tx, principal, asked)
            decided = decision
            return decision.allow && stay ? run(tx, { orgId: target.orgId, standing: decision.standing, projectGuest: stay, tx }) : undefined
          },
          { userId, files: 'nobody', name: opts.name ?? `authz.${action}`, areas: true },
        )
        // one who is a guest of single documents only, or of this one beside a project, is asked about below
        if ((decided as Decision).allow || !opts.guests) {
          seen(action, decided)
          return (decided as Decision).allow ? { allowed: true, value: theirs as Awaited<ReturnType<typeof fn>> } : no(decided as Denied)
        }
      }
      const guests = opts?.guests
      if (!guests || (refusal as Denied).reason !== 'not_member' || principal.kind !== 'user' || options.guestsOn?.(target.orgId, userId) === false) return no(refusal)
      const visits: GuestVisit[] = []
      const asGuest = async (tx: OrgTx) => {
        const { decision: asked, stay } = await decideGuest(tx, userId, action, target, grants)
        const decision = await fromHere(tx, principal, asked)
        if (!decision.allow || !stay) {
          refusal = seen(action, decision) as Denied
          return undefined
        }
        refusal = null
        seen(action, decision)
        visits.push({ ...stay, orgId: target.orgId, userId, resource: target.resource ? { type: target.resource.type, id: target.resource.id } : null })
        return fn({ orgId: target.orgId, standing: decision.standing, guest: stay, tx })
      }
      const name = opts?.name ?? `authz.${action}`
      const guestValue = guests === 'read' ? await db.withGuest(target.orgId, userId, asGuest, { name }) : await db.withOrg(target.orgId, asGuest, { userId, files: 'nobody', name })
      if (refusal) return no(refusal)
      // before the answer leaves: a read that cannot be recorded is not given
      for (const visit of visits) await options.onGuest?.(visit)
      return { allowed: true, value: guestValue as Awaited<ReturnType<typeof fn>> }
    },
    async checkGuest(tx, userId, action, target) {
      if (options.guestsOn?.(target.orgId, userId) === false) return NOT_MEMBER
      return seen(action, (await decideGuest(tx, userId, action, target, grants)).decision)
    },
    async check(tx, principal, action, target, opts) {
      const decision = await decide(tx, principal, action, target, grants, decideOptions)
      if (!decision.allow && opts?.handover && mayHoldStep(decision)) {
        const theirs = await fromHere(tx, principal, (await decideHandover(tx, principal, opts.handover, decideOptions)).decision)
        if (theirs.allow || saysWhy(theirs)) return seen(action, theirs)
      }
      const userId = memberIdOf(principal)
      if (decision.allow && userId) options.onMember?.(principal, target.orgId, userId)
      // SGN-10: on a transaction made for people with less than a membership (a tool of the MCP server), a guest of a project
      if (decision.allow || decision.reason !== 'not_member' || !userId || tx.areasOf !== userId || !projectGuestsOn(target.orgId, userId)) return seen(action, decision)
      return seen(action, await fromHere(tx, principal, (await decideProjectGuest(tx, principal, action, target, grants)).decision))
    },
  }
}

/**
 * A refusal a handler decides after `authorize()` allowed the route's action, by a rule about the target (an admin
 * acting on an owner, an invitation for another email address). The binder answers it like any refusal: the
 * transaction rolls back, and it writes `authz.denied` with the action and reason and logs `authz_denied`.
 */
export class AuthzRefusal extends ApiError {
  constructor(
    readonly action: string,
    readonly reason: string,
    code: 'forbidden' | 'not_found' = 'forbidden',
    options: { message?: string; details?: Record<string, unknown>; target?: Record<string, string> } = {},
  ) {
    super(code, options.message, options.details ? { details: options.details } : {})
    this.auditTarget = options.target
  }

  /** Ids for the audit row (the organisation's `org_id` is added on organisation routes). */
  readonly auditTarget: Record<string, string> | undefined
}

/** SGN-7: what somebody with a role on a part of a project would make belongs to none of their parts. */
export const outsideArea = (action: string): AuthzRefusal =>
  new AuthzRefusal(action, 'outside_area', 'forbidden', {
    message: 'You have a role on a part of this project, and this would belong to none of it.',
    details: { reason: 'outside_area' },
  })

const AUTHORIZERS = new WeakMap<RequestContext, Authorizer>()

/** The binder records the authorizer of a request, so `authorize(ctx, …)` inside its handler uses the same one. */
export function bindAuthorizer(ctx: RequestContext, authorizer: Authorizer): void {
  AUTHORIZERS.set(ctx, authorizer)
}

/**
 * A second permission check inside an organisation route's handler, on the handler's own transaction (for example
 * a handler that also needs `member.remove` for someone else). Only for `target.orgId` = the route's organisation.
 */
export async function authorize(ctx: RequestContext, action: Action, target: AuthzTarget): Promise<Decision> {
  const authorizer = AUTHORIZERS.get(ctx)
  const tx = ctx.org?.tx
  if (!authorizer || !ctx.org || !tx) throw new Error(`authorize(${action}) is only for the handler of an organisation route that runs in its transaction`)
  if (target.orgId !== ctx.org.orgId) throw new Error(`authorize(${action}): another organisation than the route's`)
  return authorizer.check(tx, ctx.principal, action, target)
}
