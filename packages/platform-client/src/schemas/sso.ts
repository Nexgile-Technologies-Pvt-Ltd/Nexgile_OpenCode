/**
 * Single sign-on for organisations (PLT-18, docs/cloud/single-sign-on.md), for owners (`org.sso.manage`) on a plan
 * with `features.sso`. M1, verified domains:
 *
 * GET    /api/v1/orgs/:orgId/domains                      sso.domains.list
 * POST   /api/v1/orgs/:orgId/domains                      sso.domains.create    sign-in within 5 minutes
 * POST   /api/v1/orgs/:orgId/domains/:domainId/verify     sso.domains.verify    sign-in within 5 minutes
 * DELETE /api/v1/orgs/:orgId/domains/:domainId            sso.domains.delete    sign-in within 5 minutes
 *
 * An organisation proves it owns an email domain with a DNS TXT record (`record`), which Verify looks up. A domain
 * verified by one organisation is `domain_taken` (409) for every other, without naming it; a public email domain
 * (gmail.com and the like) is `domain_not_allowed` (400). A plan without `features.sso` answers 402 `quota_exceeded`
 * with `details.limitKey: 'features.sso'`. The daily re-check sets `lapsed` after 7 days without the record.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Domains one organisation may hold, in any state (409 `conflict` with `details.reason: 'domain_limit'` past it). */
export const SSO_DOMAINS_MAX = 20

/** Where the TXT record goes: this label in front of the domain. */
export const SSO_DOMAIN_RECORD_LABEL = '_nexgile-verification'
/** The record's value: this prefix, then the domain's token. */
export const SSO_DOMAIN_RECORD_PREFIX = 'nexgile-domain-verification='

export const SSO_DOMAIN_STATES = ['pending', 'verified', 'lapsed'] as const
export type SsoDomainState = (typeof SSO_DOMAIN_STATES)[number]

/**
 * What a Verify found: `found` (the record holds this domain's value), `missing` (no such record, or another value)
 * or `unavailable` (DNS did not answer; nothing changed, try again later).
 */
export const SSO_DOMAIN_CHECK_RESULTS = ['found', 'missing', 'unavailable'] as const
export type SsoDomainCheckResult = (typeof SSO_DOMAIN_CHECK_RESULTS)[number]

/** `details.reason` of a 409 `conflict` of the domain routes. */
export const SSO_DOMAIN_CONFLICTS = ['domain_limit', 'domain_exists'] as const

export const SsoDomainRecord = z.strictObject({
  type: z.literal('TXT'),
  /** `_nexgile-verification.<domain>` */
  name: z.string().max(300),
  /** `nexgile-domain-verification=<token>` */
  value: z.string().max(200),
})

export const SsoDomain = z.strictObject({
  id: Id,
  /** Lower case, international names in punycode (`xn--…`). */
  domain: z.string().max(253),
  state: z.enum(SSO_DOMAIN_STATES),
  record: SsoDomainRecord,
  createdAt: Timestamp,
  verifiedAt: Timestamp.nullable(),
  /** The last check that found the record or found it missing (DNS failures do not count). */
  lastCheckedAt: Timestamp.nullable(),
  /** Since when a verified domain's record has been missing (null while it is there). */
  missingSince: Timestamp.nullable(),
  /** When the record had been missing for 7 daily checks. */
  lapsedSince: Timestamp.nullable(),
})
export type SsoDomain = z.infer<typeof SsoDomain>

export const CreateSsoDomainBody = z.strictObject({
  /** `acme.com`, `eu.acme.com` or an international name; no IP address, no wildcard. */
  domain: z.string().trim().min(1).max(253),
})

export const SsoDomainParams = z.strictObject({ orgId: Id, domainId: Id })

export const SsoDomainList = z.strictObject({ items: z.array(SsoDomain).max(SSO_DOMAINS_MAX) })

export const SsoDomainVerifyAnswer = z.strictObject({
  domain: SsoDomain,
  check: z.strictObject({ result: z.enum(SSO_DOMAIN_CHECK_RESULTS), at: Timestamp }),
})

export const SSO_ROUTES = {
  'sso.domains.list': defineRoute({
    id: 'sso.domains.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/domains',
    params: z.strictObject({ orgId: Id }),
    response: SsoDomainList,
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.create': defineRoute({
    id: 'sso.domains.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/domains',
    params: z.strictObject({ orgId: Id }),
    body: CreateSsoDomainBody,
    response: SsoDomain,
    status: 201,
    idempotency: { refuse: 'the answer holds the verification token, which is stored only hashed and encrypted' },
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.verify': defineRoute({
    id: 'sso.domains.verify',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/domains/:domainId/verify',
    params: SsoDomainParams,
    response: SsoDomainVerifyAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.delete': defineRoute({
    id: 'sso.domains.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/domains/:domainId',
    params: SsoDomainParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
