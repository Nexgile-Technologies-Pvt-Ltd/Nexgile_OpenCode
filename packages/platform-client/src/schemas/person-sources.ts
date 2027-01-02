/**
 * CTL-7 (#2387): sources that each person signs in to with their own account (docs/cloud/personal-sign-ins.md).
 *
 * An Owner or Admin chooses for a source of a workspace, by its address, for the whole organisation: one sign-in for all (`all`, as
 * without this), each person their own (`own`), or both (`both`: a person's own where there is one, else the one for all, only to read).
 *
 * GET    /api/v1/orgs/:orgId/person-sources                              personSources.list      Owners and Admins
 * PATCH  /api/v1/orgs/:orgId/person-sources/:sourceId                    personSources.update    Owners and Admins
 * GET    /api/v1/orgs/:orgId/person-sources/:sourceId/people             personSources.people    Owners and Admins
 * DELETE /api/v1/orgs/:orgId/person-sources/:sourceId/people             personSources.endAll    Owners and Admins
 * DELETE /api/v1/orgs/:orgId/person-sources/:sourceId/people/:userId     personSources.endOne    Owners and Admins
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug  personSources.ofWorkspace  who may open the workspace
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug  personSources.choose       Owners and Admins who may open it
 * GET    /api/v1/me/source-sign-ins                                      me.sourceSignIns.list   the signed-in person
 * POST   /api/v1/me/source-sign-ins/:orgId/:sourceId                     me.sourceSignIns.begin  the signed-in person
 * DELETE /api/v1/me/source-sign-ins/:orgId/:sourceId                     me.sourceSignIns.end    the signed-in person
 *
 * All are for a signed-in person: no API token reaches them, as none reaches the list of allowed hosts. A sign-in at a page of the
 * source comes back to `SOURCE_CALLBACK_PATH`, the one address that is registered at the services. No answer has a key, a token or a
 * secret; `account` is the name of the account as the source gave it, and only its person reads it, and the administrators.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { SOURCE_ADDRESS_CHARS } from '../source-address.ts'
import { Id, NAME_CURSOR_CHARS, Slug, Timestamp } from './common.ts'
import { SOURCE_NAME_MAX, SourceSlug } from './source-sign-ins.ts'

export const PERSON_SOURCES_LIMITS = {
  /** Sources with a choice in one organisation. */
  perOrganisation: 1000,
  searchChars: 200,
  /** A key that a person types, or one part of it. */
  keyChars: 8000,
  keyParts: 5,
  clientIdChars: 500,
  clientSecretChars: 2000,
  accountChars: 320,
  /** A sign-in that a person began is over after so many minutes. */
  signInMinutes: 10,
} as const

export const PERSON_SOURCE_KINDS = ['mcp', 'api'] as const
/** Whose sign-in is used. A source without a choice is `all`. */
export const PERSON_SOURCE_MODES = ['all', 'own', 'both'] as const
export type PersonSourceMode = (typeof PERSON_SOURCE_MODES)[number]

const Host = z.string().min(1).max(300)
const PartName = z.string().min(1).max(200)

/** How a person signs in: on a page of the service, or with a key that they type, in one part or in several with a name. */
export const PersonSourceSignIn = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('page'), host: Host }),
  z.strictObject({ by: z.literal('key'), parts: z.array(PartName).min(1).max(PERSON_SOURCES_LIMITS.keyParts) }),
])
export type PersonSourceSignIn = z.infer<typeof PersonSourceSignIn>

const Person = z.strictObject({ id: Id, name: z.string().max(200) })

export const PersonSource = z.strictObject({
  id: Id,
  kind: z.enum(PERSON_SOURCE_KINDS),
  name: z.string().max(SOURCE_NAME_MAX),
  address: z.string().max(SOURCE_ADDRESS_CHARS),
  mode: z.enum(['own', 'both']),
  /** Whether work that nobody waits for (a schedule, an address that is called) goes out with the sign-in of its owner. */
  unattended: z.boolean(),
  signIn: PersonSourceSignIn,
  /** How many people are signed in now, and how many have to sign in again. */
  people: z.strictObject({ signedIn: z.number().int().min(0), ended: z.number().int().min(0) }),
  /** In how many workspaces the source is. */
  workspaces: z.number().int().min(0),
  by: Person.nullable(),
  at: Timestamp,
  /** Goes up with each change of the choice. */
  version: z.number().int().min(1),
})
export type PersonSource = z.infer<typeof PersonSource>

export const PersonSourceList = z.strictObject({
  items: z.array(PersonSource).max(100),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
  /** How many match in all. */
  total: z.number().int().min(0),
})
export type PersonSourceList = z.infer<typeof PersonSourceList>

/** `none`: never signed in, or signed out. `ended`: the source does not take it any more, and the person signs in again. */
export const PERSON_SIGN_IN_STATES = ['none', 'signed_in', 'ended'] as const
export type PersonSignInState = (typeof PERSON_SIGN_IN_STATES)[number]

export const PersonSignIn = z.strictObject({
  state: z.enum(PERSON_SIGN_IN_STATES),
  /** The account's name, where the source says it. */
  account: z.string().max(PERSON_SOURCES_LIMITS.accountChars).nullable(),
  signedInAt: Timestamp.nullable(),
  /** When it ends by itself; null: it is renewed, or the source does not say. */
  until: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  lastUsedAt: Timestamp.nullable(),
})
export type PersonSignIn = z.infer<typeof PersonSignIn>

/** A source as the person sees it who signs in there. */
export const MySource = z.strictObject({
  org: z.strictObject({ id: Id, name: z.string().max(200), slug: Slug }),
  id: Id,
  kind: z.enum(PERSON_SOURCE_KINDS),
  name: z.string().max(SOURCE_NAME_MAX),
  host: Host,
  mode: z.enum(['own', 'both']),
  signIn: PersonSourceSignIn,
  mine: PersonSignIn,
})
export type MySource = z.infer<typeof MySource>

export const MySourceList = z.strictObject({
  items: z.array(MySource).max(100),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
  total: z.number().int().min(0),
})
export type MySourceList = z.infer<typeof MySourceList>

/** The source of one workspace, for its page there. */
export const WorkspacePersonSource = z.strictObject({
  slug: SourceSlug,
  /** `all`: everybody works with the sign-in of the workspace. */
  mode: z.enum(PERSON_SOURCE_MODES),
  signIn: PersonSourceSignIn.nullable(),
  /** Whether the person may choose, and see who is signed in. */
  canChoose: z.boolean(),
  /** What the person can sign in to here; null with `all`. */
  mine: MySource.nullable(),
  /** Only for who may choose; null with `all`. */
  source: PersonSource.nullable(),
})
export type WorkspacePersonSource = z.infer<typeof WorkspacePersonSource>

/**
 * How Nexgile is known at a service that does not let it register itself: the client that the company's IT made there.
 * `secret`: left out for one without, and never shown again.
 */
export const PersonSourceClient = z.strictObject({
  id: z.string().trim().min(1).max(PERSON_SOURCES_LIMITS.clientIdChars),
  secret: z.string().trim().min(1).max(PERSON_SOURCES_LIMITS.clientSecretChars).optional(),
})
export type PersonSourceClient = z.infer<typeof PersonSourceClient>

const Choice = {
  mode: z.enum(PERSON_SOURCE_MODES),
  unattended: z.boolean().default(false),
  client: PersonSourceClient.optional(),
}
export const ChoosePersonSourceBody = z.strictObject({
  ...Choice,
  /** The `version` of the choice that the person looked at, null for none; another one by now: 409 `conflict`. */
  version: z.number().int().min(1).nullable(),
})
export type ChoosePersonSourceBody = z.infer<typeof ChoosePersonSourceBody>
export const UpdatePersonSourceBody = z.strictObject({ ...Choice, version: z.number().int().min(1) })
export type UpdatePersonSourceBody = z.infer<typeof UpdatePersonSourceBody>

/** One person at a source, for the administrators. */
export const PersonAtSource = z.strictObject({ person: Person.extend({ email: z.string().max(320) }), signIn: PersonSignIn })
export type PersonAtSource = z.infer<typeof PersonAtSource>

const OrgParams = z.strictObject({ orgId: Id })
const SourceParams = OrgParams.extend({ sourceId: Id })
const PlaceParams = OrgParams.extend({ workspaceId: Id, slug: SourceSlug })
const PageOf = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
const Search = PageOf.extend({ q: z.string().trim().max(PERSON_SOURCES_LIMITS.searchChars).optional() })

/** For a service with a page: nothing. For one with a key: its parts, by the names of `signIn.parts`. */
export const BeginSourceSignInBody = z.strictObject({
  key: z.record(PartName, z.string().trim().min(1).max(PERSON_SOURCES_LIMITS.keyChars)).optional(),
})
export type BeginSourceSignInBody = z.infer<typeof BeginSourceSignInBody>

/** `url`: the page where the person signs in, for a window of their browser. `done`: the key works, and they are signed in. */
export const BeginSourceSignInResult = z.union([z.strictObject({ url: z.url().max(8000) }), z.strictObject({ done: MySource })])
export type BeginSourceSignInResult = z.infer<typeof BeginSourceSignInResult>

export const PERSON_SOURCE_ROUTES = {
  'personSources.list': defineRoute({
    id: 'personSources.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/person-sources',
    params: OrgParams,
    /** `q`: a part of a name or an address. */
    query: Search,
    response: PersonSourceList,
    auth: 'session',
    scope: 'org',
  }),
  'personSources.update': defineRoute({
    id: 'personSources.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/person-sources/:sourceId',
    params: SourceParams,
    body: UpdatePersonSourceBody,
    /** Null: it is one sign-in for all again, and everybody's own has ended. */
    response: z.strictObject({ source: PersonSource.nullable() }),
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'personSources.people': defineRoute({
    id: 'personSources.people',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/person-sources/:sourceId/people',
    params: SourceParams,
    query: Search,
    response: z.strictObject({ items: z.array(PersonAtSource).max(100), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(), total: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'personSources.endAll': defineRoute({
    id: 'personSources.endAll',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/person-sources/:sourceId/people',
    params: SourceParams,
    response: z.strictObject({ ended: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'personSources.endOne': defineRoute({
    id: 'personSources.endOne',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/person-sources/:sourceId/people/:userId',
    params: SourceParams.extend({ userId: Id }),
    response: z.strictObject({ ended: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'personSources.ofWorkspace': defineRoute({
    id: 'personSources.ofWorkspace',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug',
    params: PlaceParams,
    /** Null: people cannot sign in to it themselves (no sign-in, a local server or folder), or its workspace did not tell of it yet. */
    response: z.strictObject({ source: WorkspacePersonSource.nullable() }),
    auth: 'session',
    scope: 'org',
  }),
  'personSources.choose': defineRoute({
    id: 'personSources.choose',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug',
    params: PlaceParams,
    body: ChoosePersonSourceBody,
    response: z.strictObject({ source: WorkspacePersonSource }),
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'me.sourceSignIns.list': defineRoute({
    id: 'me.sourceSignIns.list',
    method: 'GET',
    path: '/api/v1/me/source-sign-ins',
    /** `source`: only this one, such as that of a card in a chat. */
    query: Search.extend({ source: Id.optional() }),
    response: MySourceList,
    auth: 'session',
    scope: 'user',
  }),
  'me.sourceSignIns.begin': defineRoute({
    id: 'me.sourceSignIns.begin',
    method: 'POST',
    path: '/api/v1/me/source-sign-ins/:orgId/:sourceId',
    params: SourceParams,
    body: BeginSourceSignInBody,
    response: BeginSourceSignInResult,
    auth: 'session',
    scope: 'user',
  }),
  'me.sourceSignIns.end': defineRoute({
    id: 'me.sourceSignIns.end',
    method: 'DELETE',
    path: '/api/v1/me/source-sign-ins/:orgId/:sourceId',
    params: SourceParams,
    response: z.strictObject({ source: MySource }),
    auth: 'session',
    scope: 'user',
  }),
} as const
