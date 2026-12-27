/**
 * The company's directory (docs/cloud/directory.md): Microsoft Entra ID, Okta and others send people and groups over SCIM 2.0
 * (RFC 7643, RFC 7644), so that somebody who leaves the company loses their access here without anybody doing it by hand.
 *
 * - `scim.*`: what the directory calls, with a service token of the scope `directory:sync` and nothing else. The bodies are SCIM's own,
 *   which leave every directory its own variant, so they are read by the handler (`modules/directory/scim.ts`) and not by a schema.
 * - `sso.directory.*`: what the owners see and do under Settings, Single sign-on.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { API_TOKEN_EXPIRY_DAYS, ApiToken, ApiTokenName, CreatedApiToken } from './api-tokens.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { ORG_ROLES } from './roles.ts'

/** The scope of the token that a directory calls with. Only the Single sign-on page makes one. */
export const DIRECTORY_SCOPE = 'directory:sync'
/** Groups the page lists by name; the others are counted. */
export const DIRECTORY_GROUPS_SHOWN = 100
export const DIRECTORY_TOKENS_MAX = 5

/**
 * Where somebody of the directory stands: `member`: in the organisation; `waiting`: switched on in the directory, and a member with
 * their first sign-in; `off`: switched off in the directory; `removed`: switched on there, but somebody here ended their membership.
 */
export const DIRECTORY_STATES = ['member', 'waiting', 'off', 'removed'] as const
/** The lists of people the page has: those, and `unknown`: members with an address at a confirmed domain whom the directory never sent. */
export const DIRECTORY_LISTS = [...DIRECTORY_STATES, 'unknown'] as const

export const DirectoryPersonEntry = z.strictObject({
  /** Of their entry in the directory; of their account for somebody it does not know. */
  id: Id,
  userName: z.string().max(320),
  email: z.string().max(320).nullable(),
  displayName: z.string().max(200).nullable(),
  state: z.enum(DIRECTORY_LISTS),
  /** Their role here, for a member. */
  role: z.enum(ORG_ROLES).nullable(),
  /** When the directory switched them on or off last; for somebody it does not know, when they became a member. */
  since: Timestamp,
})
export type DirectoryPersonEntry = z.infer<typeof DirectoryPersonEntry>

export const DirectorySettings = z.strictObject({
  /** What the directory asks for as the address of the tenant or the base URL. */
  url: z.string().max(2048),
  tokens: z.array(ApiToken).max(DIRECTORY_TOKENS_MAX),
  people: z.strictObject({ member: z.number().int(), waiting: z.number().int(), off: z.number().int(), removed: z.number().int() }),
  /** How many are `unknown`: the directory does not take them out when they leave. */
  unknownMembers: z.number().int(),
  groups: z.strictObject({
    total: z.number().int(),
    items: z.array(z.strictObject({ id: Id, name: z.string().max(256), people: z.number().int(), role: z.enum(ORG_ROLES).nullable() })).max(DIRECTORY_GROUPS_SHOWN),
  }),
  /** Whether people can sign in through the company at all: without a provider that is on, nobody the directory adds can come in. */
  signInOn: z.boolean(),
})
export type DirectorySettings = z.infer<typeof DirectorySettings>

const params = z.strictObject({ orgId: Id })

/** SCIM's own parameters, and the two flags with which a tenant address tells Entra ID which kind of `PATCH` to send. */
const ScimQuery = z.strictObject({
  filter: z.string().max(2000).optional(),
  startIndex: z.string().max(20).optional(),
  count: z.string().max(20).optional(),
  attributes: z.string().max(2000).optional(),
  excludedAttributes: z.string().max(2000).optional(),
  sortBy: z.string().max(200).optional(),
  sortOrder: z.string().max(20).optional(),
  aadOptscim062020: z.string().max(20).optional(),
  AzureAdScimPatch2017: z.string().max(20).optional(),
})

const SCIM_TYPES = ['application/scim+json', 'application/json']
/** A group with every member of a large company in one body. */
export const SCIM_MAX_BYTES = 8 * 1024 * 1024

const scim = <I extends string, M extends 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', P extends string>(id: I, method: M, path: P) =>
  ({ id, method, path: `/api/v1/orgs/:orgId/scim/v2/${path}` as `/api/v1/orgs/:orgId/scim/v2/${P}`, query: ScimQuery, auth: 'session_or_token', scope: 'org', scopes: [DIRECTORY_SCOPE] }) as const
const resource = { kind: 'stream', contentTypes: ['application/scim+json'] } as const
const sent = { rawBody: { contentTypes: SCIM_TYPES, timeoutSeconds: 60 }, maxBodyBytes: SCIM_MAX_BYTES } as const
/** Not checked as an id by the schema: SCIM answers 404 for an id it does not know, whatever it looks like. */
const one = z.strictObject({ orgId: Id, id: z.string().min(1).max(100) })
const refusesKey = { refuse: 'SCIM has no such header; a second create of the same person or group answers 409 uniqueness' } as const

const settings = <I extends string, M extends 'GET' | 'POST' | 'DELETE', P extends string>(id: I, method: M, path: P) =>
  ({ id, method, path: `/api/v1/orgs/:orgId/directory${path}` as `/api/v1/orgs/:orgId/directory${P}`, params, auth: 'session', scope: 'org' }) as const

export const DIRECTORY_ROUTES = {
  'sso.directory.get': defineRoute({ ...settings('sso.directory.get', 'GET', ''), response: DirectorySettings }),
  'sso.directory.people': defineRoute({
    ...settings('sso.directory.people', 'GET', '/people'),
    /** Without `state`: everybody the directory sent. */
    query: PageQuery.extend({ state: z.enum(DIRECTORY_LISTS).optional(), q: z.string().trim().min(1).max(200).optional() }),
    response: Page(DirectoryPersonEntry),
  }),
  'sso.directory.token': defineRoute({
    ...settings('sso.directory.token', 'POST', '/tokens'),
    body: z.strictObject({ name: ApiTokenName, expiresInDays: z.number().int().min(API_TOKEN_EXPIRY_DAYS.min).max(API_TOKEN_EXPIRY_DAYS.max).default(API_TOKEN_EXPIRY_DAYS.max) }),
    response: CreatedApiToken,
    status: 201,
    idempotency: { refuse: 'the answer holds the token, which is stored only as its hash' },
  }),
  'sso.directory.forget': defineRoute({ ...settings('sso.directory.forget', 'DELETE', ''), response: z.undefined(), status: 204 }),

  'scim.config': defineRoute({ ...scim('scim.config', 'GET', 'ServiceProviderConfig'), params, response: resource }),
  'scim.resourceTypes': defineRoute({ ...scim('scim.resourceTypes', 'GET', 'ResourceTypes'), params, response: resource }),
  'scim.schemas': defineRoute({ ...scim('scim.schemas', 'GET', 'Schemas'), params, response: resource }),
  'scim.users.list': defineRoute({ ...scim('scim.users.list', 'GET', 'Users'), params, response: resource }),
  'scim.users.create': defineRoute({ ...scim('scim.users.create', 'POST', 'Users'), params, ...sent, response: resource, status: 201, idempotency: refusesKey }),
  'scim.users.get': defineRoute({ ...scim('scim.users.get', 'GET', 'Users/:id'), params: one, response: resource }),
  'scim.users.replace': defineRoute({ ...scim('scim.users.replace', 'PUT', 'Users/:id'), params: one, ...sent, response: resource }),
  'scim.users.update': defineRoute({ ...scim('scim.users.update', 'PATCH', 'Users/:id'), params: one, ...sent, response: resource }),
  'scim.users.remove': defineRoute({ ...scim('scim.users.remove', 'DELETE', 'Users/:id'), params: one, response: z.undefined(), status: 204 }),
  'scim.groups.list': defineRoute({ ...scim('scim.groups.list', 'GET', 'Groups'), params, response: resource }),
  'scim.groups.create': defineRoute({ ...scim('scim.groups.create', 'POST', 'Groups'), params, ...sent, response: resource, status: 201, idempotency: refusesKey }),
  'scim.groups.get': defineRoute({ ...scim('scim.groups.get', 'GET', 'Groups/:id'), params: one, response: resource }),
  'scim.groups.replace': defineRoute({ ...scim('scim.groups.replace', 'PUT', 'Groups/:id'), params: one, ...sent, response: resource }),
  /** 204: Entra ID expects no body here, and a group of a large company would be a long one. */
  'scim.groups.update': defineRoute({ ...scim('scim.groups.update', 'PATCH', 'Groups/:id'), params: one, ...sent, response: z.undefined(), status: 204 }),
  'scim.groups.remove': defineRoute({ ...scim('scim.groups.remove', 'DELETE', 'Groups/:id'), params: one, response: z.undefined(), status: 204 }),
} as const
