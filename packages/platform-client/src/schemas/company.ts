/**
 * The company of the signed-in person, by their confirmed email address: the organisations that invited the address, the
 * one that has confirmed its domain and lets people join by themselves, or whose administrators can be asked to let them
 * in, and what a new one could be called.
 *
 * GET  /api/v1/me/company                                   me.company.get
 * POST /api/v1/me/company/join                              me.company.join
 * POST /api/v1/me/company/ask                               me.company.ask
 * GET  /api/v1/orgs/:orgId/settings/domain-join             orgs.domainJoin.get
 * PUT  /api/v1/orgs/:orgId/settings/domain-join             orgs.domainJoin.set
 * GET  /api/v1/orgs/:orgId/domain-people                    orgs.domainPeople.list
 *
 * For whoever may invite people (`member.invite`):
 * GET  /api/v1/orgs/:orgId/join-requests                    orgs.joinRequests.list
 * POST /api/v1/orgs/:orgId/join-requests/:requestId/accept  orgs.joinRequests.accept
 * POST /api/v1/orgs/:orgId/join-requests/:requestId/decline orgs.joinRequests.decline
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Slug, Timestamp } from './common.ts'
import { InvitableRoleSchema } from './roles.ts'

const OrgParams = z.strictObject({ orgId: Id })
const RequestParams = z.strictObject({ orgId: Id, requestId: Id })

/** The roles that joining by the domain of one's address may give. Administrators are made by a person, never by a domain. */
export const DOMAIN_JOIN_ROLES = ['editor', 'viewer'] as const
export const DomainJoinRole = z.enum(DOMAIN_JOIN_ROLES)

/**
 * What people with an address at the confirmed domains may do. `role`: what they are when they join by themselves; null: nobody
 * does. `onlyHere`: they make no organisation and no personal space of their own, unless they are an owner or an administrator
 * here. An organisation starts with null and false.
 */
export const DomainJoinSettings = z.strictObject({ role: DomainJoinRole.nullable(), onlyHere: z.boolean() })
/** `onlyHere` that is not sent stays as it is. */
export const SetDomainJoinBody = z.strictObject({ role: DomainJoinRole.nullable(), onlyHere: z.boolean().optional() })
export type DomainJoin = z.infer<typeof DomainJoinSettings>

/** Somebody with an account whose address is at a confirmed domain of the organisation, and who is not in it. */
export const DomainPerson = z.strictObject({
  email: z.string().max(320),
  name: z.string().max(200).nullable(),
  /** When they signed in here for the first time. */
  since: Timestamp,
  /** How many organisations they own elsewhere. */
  organisations: z.number().int().min(0),
  /** Whether they have a personal space. */
  personalSpace: z.boolean(),
  /** An invitation to this organisation that they have not accepted yet, or a request of theirs that waits for an administrator. */
  open: z.enum(['invited', 'asks']).nullable(),
})
export type DomainPerson = z.infer<typeof DomainPerson>

/** An organisation the person can join with one press. */
export const CompanyOrganisation = z.strictObject({
  orgId: Id,
  name: z.string().max(80),
  /** `invitation`: somebody invited the person's address; `domain`: it has confirmed the domain of the address. */
  by: z.enum(['invitation', 'domain']),
  /** Who invited them, when they have a name. */
  invitedBy: z.string().max(200).nullable(),
  /** The role that joining gives. */
  role: InvitableRoleSchema,
  /** How many people are in it now. */
  members: z.number().int().min(1),
  /** The names of a few of them, who have one. */
  colleagues: z.array(z.string().max(200)).max(4),
  /** The names of owners and administrators, who can change a role. */
  administrators: z.array(z.string().max(200)).max(3),
  products: z.strictObject({ specs: z.boolean(), studio: z.boolean() }),
  /** False when every seat is taken: joining answers 402 `quota_exceeded`. */
  seatFree: z.boolean(),
})

/** How long a request to be let in stays open when nobody decides on it. */
export const JOIN_REQUEST_DAYS = 30
/** How long after a declined request the person can ask again. */
export const JOIN_REQUEST_AGAIN_DAYS = 7
export const JOIN_REQUEST_NOTE_MAX = 500

/**
 * Asking the administrators of the organisation that has confirmed the domain to let one in. `open`: the person may ask.
 * `waiting`: they asked `at`, and nobody has decided. `declined`: an administrator declined `at`; they may ask again `from`.
 */
export const CompanyAsk = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('open') }),
  z.strictObject({ state: z.literal('waiting'), at: Timestamp }),
  z.strictObject({ state: z.literal('declined'), at: Timestamp, from: Timestamp }),
])
export type CompanyAsk = z.infer<typeof CompanyAsk>

export const CompanyResponse = z.strictObject({
  /** The domain of the person's confirmed address; null when it is not confirmed, or belongs to a public mail provider. */
  domain: z.string().max(253).nullable(),
  /** What a new organisation of this domain could be called; null without a domain. */
  suggestedName: z.string().max(80).nullable(),
  /**
   * Whether an organisation the person is not in has confirmed this domain. When none of `organisations` is there by the
   * domain, it wants its people invited: its name is not told, and `ask` says whether they can ask to be let in.
   */
  isHere: z.boolean(),
  /** Null when there is nobody to ask, or no need: the person can join by themselves. */
  ask: CompanyAsk.nullable(),
  /**
   * Whether the person may make an organisation or a personal space of their own. False when the organisation that has
   * confirmed their domain keeps its people in it (`DomainJoinSettings.onlyHere`): making one answers 403 `forbidden`
   * (`reason: 'company_only'`).
   */
  mayStart: z.boolean(),
  /** The organisations to join: invitations first, the newest of them first. */
  organisations: z.array(CompanyOrganisation).max(10),
})

/** The organisation that was shown: joining another one than the person saw is refused. */
export const JoinCompanyBody = z.strictObject({ orgId: Id })
export const JoinCompanyResponse = z.strictObject({ orgId: Id, slug: Slug, role: InvitableRoleSchema })

/** A line to the administrators, such as which team the person is in. */
export const AskCompanyBody = z.strictObject({ note: z.string().trim().min(1).max(JOIN_REQUEST_NOTE_MAX).optional() })

/** Somebody with an address at a confirmed domain who asks to be let in, as they were when they asked. */
export const JoinRequest = z.strictObject({
  id: Id,
  email: z.string().max(320),
  name: z.string().max(200).nullable(),
  note: z.string().max(JOIN_REQUEST_NOTE_MAX).nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
})
export type JoinRequest = z.infer<typeof JoinRequest>
export const AcceptJoinRequestBody = z.strictObject({ role: InvitableRoleSchema })

export type Company = z.infer<typeof CompanyResponse>
export type CompanyOrg = z.infer<typeof CompanyOrganisation>
export type DomainJoinRoleName = z.infer<typeof DomainJoinRole>

export const COMPANY_ROUTES = {
  'me.company.get': defineRoute({
    id: 'me.company.get',
    method: 'GET',
    path: '/api/v1/me/company',
    response: CompanyResponse,
    auth: 'session',
    scope: 'user',
  }),
  /**
   * 404 `not_found` when the organisation is not one that `me.company.get` lists for the person now, 409 `conflict`
   * (`reason: 'already_member'`, with the `orgId`) for a member, 402 `quota_exceeded` when no seat is free.
   */
  'me.company.join': defineRoute({
    id: 'me.company.join',
    method: 'POST',
    path: '/api/v1/me/company/join',
    body: JoinCompanyBody,
    response: JoinCompanyResponse,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
  /**
   * Asks to be let in; asking again while nobody has decided changes nothing. 404 `not_found` when nobody is here to ask or
   * the person can join by themselves, 409 `conflict` (`reason: 'declined'`, with `from`) until they can ask again.
   */
  'me.company.ask': defineRoute({
    id: 'me.company.ask',
    method: 'POST',
    path: '/api/v1/me/company/ask',
    body: AskCompanyBody,
    response: CompanyAsk,
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
  /** The open requests, the oldest first. */
  'orgs.joinRequests.list': defineRoute({
    id: 'orgs.joinRequests.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/join-requests',
    params: OrgParams,
    query: PageQuery,
    response: Page(JoinRequest),
    auth: 'session',
    scope: 'org',
  }),
  /**
   * The person becomes a member with this role, and is told by email. 404 `not_found` for a request that is not open any
   * more, 409 `conflict` (`already_member`; `address_changed` when the person has another address now), 402 `quota_exceeded`.
   */
  'orgs.joinRequests.accept': defineRoute({
    id: 'orgs.joinRequests.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/join-requests/:requestId/accept',
    params: RequestParams,
    body: AcceptJoinRequestBody,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /** The person sees that they were declined on their first page, and can ask again after 7 days. */
  'orgs.joinRequests.decline': defineRoute({
    id: 'orgs.joinRequests.decline',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/join-requests/:requestId/decline',
    params: RequestParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'orgs.domainJoin.get': defineRoute({
    id: 'orgs.domainJoin.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/settings/domain-join',
    params: OrgParams,
    response: DomainJoinSettings,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.domainJoin.set': defineRoute({
    id: 'orgs.domainJoin.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/settings/domain-join',
    params: OrgParams,
    body: SetDomainJoinBody,
    response: DomainJoinSettings,
    auth: 'session',
    scope: 'org',
  }),
  /** The newest account first. Only accounts whose address is confirmed; whoever is in the organisation is under Members. */
  'orgs.domainPeople.list': defineRoute({
    id: 'orgs.domainPeople.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/domain-people',
    params: OrgParams,
    query: PageQuery,
    response: Page(DomainPerson),
    auth: 'session',
    scope: 'org',
  }),
} as const
