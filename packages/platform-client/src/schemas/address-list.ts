/**
 * CTL-4 (#2384): an organisation that is reached only from its own addresses (docs/cloud/allowed-addresses.md).
 *
 * GET  /api/v1/orgs/:orgId/address-list            addressList.get       Owners and Admins
 * PUT  /api/v1/orgs/:orgId/address-list            addressList.set       Owners and Admins, signed in a moment ago
 * GET  /api/v1/orgs/:orgId/address-list/refusals   addressList.refusals  Owners and Admins
 * POST /api/v1/me/ways-back                        me.waysBack.send      an Owner who is refused
 * POST /api/v1/me/ways-back/use                    me.waysBack.use       the same Owner, with the link of the email
 *
 * All are for a signed-in person: no API token changes from where it is taken. The two of a way back are outside of the organisation's
 * routes, because those are what the Owner is refused at.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { readRange } from '../ip-ranges.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Slug, Timestamp } from './common.ts'

export const ADDRESS_LIST_LIMITS = {
  ranges: 1000,
  nameChars: 200,
  /** Whom somebody asks who is refused, in the words of the organisation. */
  askChars: 300,
  /** What was refused, or would have been, is kept so long. */
  refusalDays: 30,
  /** A way back that nobody used is over after so many minutes. */
  wayBackMinutes: 15,
  /** So long an Owner is let in who used one, in the session in which they used it. */
  letInMinutes: 60,
} as const

/** `watch` refuses nobody, and writes down who would have been refused. */
export const ADDRESS_LIST_MODES = ['off', 'watch', 'on'] as const
export type AddressListMode = (typeof ADDRESS_LIST_MODES)[number]

/**
 * Who calls. `people`: in a browser, a guest too. `tokens`: a program with the token of a person, or an app that they connected.
 * `service_tokens`: a program with a token of the organisation, its directory too.
 */
export const CALLER_GROUPS = ['people', 'tokens', 'service_tokens'] as const
export type CallerGroup = (typeof CALLER_GROUPS)[number]

const Groups = z.array(z.enum(CALLER_GROUPS)).max(CALLER_GROUPS.length).refine((all) => new Set(all).size === all.length, 'Name each only once.')
const RangeText = z.string().min(1).max(64)

export const AddressEntry = z.strictObject({ range: RangeText, name: z.string().max(ADDRESS_LIST_LIMITS.nameChars), for: Groups.min(1) })
export type AddressEntry = z.infer<typeof AddressEntry>

const WHY_NOT = {
  not_an_address: 'This is no address and no range. Write 203.0.113.7, 203.0.113.0/24 or 2001:db8:1::/48.',
  prefix: 'The number behind the slash goes up to 32 for an IPv4 address and up to 128 for an IPv6 address.',
  everything: 'This is every address there is. Say under "From anywhere" who may come from everywhere.',
} as const

/** What the platform takes: ranges as somebody typed them, each group with a range or named under `anywhere` once the list is on. */
export const SetAddressListBody = z.strictObject({
  /** The version that was changed; 0 where there was no list. */
  version: z.number().int().min(0),
  mode: z.enum(ADDRESS_LIST_MODES),
  entries: z
    .array(
      AddressEntry.extend({
        range: RangeText.superRefine((text, ctx) => {
          const range = readRange(text)
          if (typeof range === 'string') ctx.addIssue({ code: 'custom', message: WHY_NOT[range] })
        }),
        name: z.string().trim().min(1).max(ADDRESS_LIST_LIMITS.nameChars).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine(isOneLine, ONE_LINE_MESSAGE),
      }),
    )
    .max(ADDRESS_LIST_LIMITS.ranges),
  /** The groups that no range holds: they may come from anywhere. */
  anywhere: Groups,
  ask: z.string().trim().max(ADDRESS_LIST_LIMITS.askChars),
})
export type SetAddressListBody = z.infer<typeof SetAddressListBody>

export const AddressList = z.strictObject({
  version: z.number().int().min(0),
  mode: z.enum(ADDRESS_LIST_MODES),
  /** By name, then by range. */
  entries: z.array(AddressEntry),
  anywhere: Groups,
  ask: z.string(),
  /** Since when it only watches, or is on. */
  since: Timestamp.nullable(),
  changed: z.strictObject({ at: Timestamp, by: z.strictObject({ id: Id, name: z.string() }).nullable() }).nullable(),
  /** From where this very question came; null where no proxy in front said it. */
  you: z.string().max(45).nullable(),
})
export type AddressList = z.infer<typeof AddressList>

/** Why a list was not saved (`conflict`, `details.reason`). */
export const ADDRESS_LIST_CONFLICTS = ['changed_meanwhile', 'locks_you_out', 'group_without_range'] as const
export type AddressListConflict = (typeof ADDRESS_LIST_CONFLICTS)[number]

export const AddressRefusal = z.strictObject({
  id: Id,
  /** `false`: the list only watched, so they came in. */
  refused: z.boolean(),
  group: z.enum(CALLER_GROUPS),
  /** The person, or whoever made the service token. */
  person: z.strictObject({ id: Id, name: z.string() }).nullable(),
  /** The name of the token, or of the app. */
  token: z.string().nullable(),
  /** Null: no proxy in front said from where. */
  address: z.string().max(45).nullable(),
  /** What the program says that it is. */
  userAgent: z.string().max(512).nullable(),
  times: z.number().int().min(1),
  firstAt: Timestamp,
  lastAt: Timestamp,
})
export type AddressRefusal = z.infer<typeof AddressRefusal>

/** The details of a 403 `address_refused`: nothing of the list. */
export const AddressRefusedDetails = z.object({
  organisation: z.string(),
  /** The caller's own address. */
  address: z.string().nullable(),
  /** Whom to ask, in the words of the organisation; empty without. */
  ask: z.string(),
  /** The caller is an Owner in a browser: they can have a way back sent to their email address. */
  wayBack: z.boolean(),
})
export type AddressRefusedDetails = z.infer<typeof AddressRefusedDetails>

export const WayBackToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

export const ADDRESS_LIST_ROUTES = {
  'addressList.get': defineRoute({
    id: 'addressList.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/address-list',
    params: z.strictObject({ orgId: Id }),
    response: AddressList,
    auth: 'session',
    scope: 'org',
  }),
  'addressList.set': defineRoute({
    id: 'addressList.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/address-list',
    params: z.strictObject({ orgId: Id }),
    body: SetAddressListBody,
    response: AddressList,
    auth: 'session',
    scope: 'org',
    // a thousand entries with long names
    maxBodyBytes: 512 * 1024,
    idempotency: 'supported',
  }),
  'addressList.refusals': defineRoute({
    id: 'addressList.refusals',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/address-list/refusals',
    params: z.strictObject({ orgId: Id }),
    query: z.strictObject({
      days: z.coerce.number().int().min(1).max(ADDRESS_LIST_LIMITS.refusalDays).default(1),
      q: z.string().trim().max(200).optional(),
      cursor: z.string().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
    response: z.strictObject({ items: z.array(AddressRefusal), nextCursor: z.string().nullable(), total: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'me.waysBack.send': defineRoute({
    id: 'me.waysBack.send',
    method: 'POST',
    path: '/api/v1/me/ways-back',
    body: z.strictObject({ orgId: Id }),
    /** To which address it went, with most of it hidden, and until when it is good. */
    response: z.strictObject({ sentTo: z.string().max(320), expiresAt: Timestamp }),
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
  'me.waysBack.use': defineRoute({
    id: 'me.waysBack.use',
    method: 'POST',
    path: '/api/v1/me/ways-back/use',
    body: z.strictObject({ token: WayBackToken }),
    response: z.strictObject({ org: z.strictObject({ id: Id, slug: Slug, name: z.string() }), until: Timestamp }),
    auth: 'session',
    scope: 'user',
    idempotency: 'supported',
  }),
}
