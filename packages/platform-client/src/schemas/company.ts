/**
 * The company of the signed-in person, by their confirmed email address: the organisations that invited the address, the
 * one that has confirmed its domain and lets people join by themselves, and what a new one could be called.
 *
 * GET  /api/v1/me/company                                   me.company.get
 * POST /api/v1/me/company/join                              me.company.join
 * GET  /api/v1/orgs/:orgId/settings/domain-join             orgs.domainJoin.get
 * PUT  /api/v1/orgs/:orgId/settings/domain-join             orgs.domainJoin.set
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Slug } from './common.ts'
import { InvitableRoleSchema } from './roles.ts'

const OrgParams = z.strictObject({ orgId: Id })

/** The roles that joining by the domain of one's address may give. Administrators are made by a person, never by a domain. */
export const DOMAIN_JOIN_ROLES = ['editor', 'viewer'] as const
export const DomainJoinRole = z.enum(DOMAIN_JOIN_ROLES)

/** `role` null: nobody joins by themselves, which is how an organisation starts. */
export const DomainJoinSettings = z.strictObject({ role: DomainJoinRole.nullable() })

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

export const CompanyResponse = z.strictObject({
  /** The domain of the person's confirmed address; null when it is not confirmed, or belongs to a public mail provider. */
  domain: z.string().max(253).nullable(),
  /** What a new organisation of this domain could be called; null without a domain. */
  suggestedName: z.string().max(80).nullable(),
  /**
   * Whether an organisation the person is not in has confirmed this domain. When none of `organisations` is there by the
   * domain, it wants its people invited: its name is not told.
   */
  isHere: z.boolean(),
  /** The organisations to join: invitations first, the newest of them first. */
  organisations: z.array(CompanyOrganisation).max(10),
})

/** The organisation that was shown: joining another one than the person saw is refused. */
export const JoinCompanyBody = z.strictObject({ orgId: Id })
export const JoinCompanyResponse = z.strictObject({ orgId: Id, slug: Slug, role: InvitableRoleSchema })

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
    body: DomainJoinSettings,
    response: DomainJoinSettings,
    auth: 'session',
    scope: 'org',
  }),
} as const
