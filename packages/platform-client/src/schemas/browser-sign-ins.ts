/**
 * SHW-9 (#2347): sign-ins of the browser at a test environment that hold for the whole organisation (docs/cloud/browser-sign-ins.md).
 *
 * An Owner or Admin signs in once, in the browser of a workspace, and shares that sign-in. From then on each workspace whose approved
 * `.nexgile/browser.json` names an environment of the same name **and** address opens it signed in. With a test account beside it, a sign-in that
 * ended is made new by itself. Nothing is ever kept for an environment that is marked as production.
 *
 * GET    /api/v1/orgs/:orgId/browser-sign-ins                   browserSignIns.list    Owners and Admins
 * GET    /api/v1/orgs/:orgId/browser-sign-ins/offers/:offerId   browserSignIns.offer   the Owner or Admin who began to share it
 * POST   /api/v1/orgs/:orgId/browser-sign-ins                   browserSignIns.share   the same
 * GET    /api/v1/orgs/:orgId/browser-sign-ins/:signInId/uses    browserSignIns.uses    Owners and Admins
 * POST   /api/v1/orgs/:orgId/browser-sign-ins/:signInId/renew   browserSignIns.renew   Owners and Admins
 * DELETE /api/v1/orgs/:orgId/browser-sign-ins/:signInId         browserSignIns.end     Owners and Admins
 *
 * All are for a signed-in person: no API token reaches them. No answer has a cookie, a password or a code. The browser of the workspace brings the
 * sign-in to the platform as an **offer** (internal/browser-sign-ins.ts), and it holds for nobody until the person shares it here, as themselves.
 */
import { z } from 'zod'
import { BROWSER_ADDRESS_CHARS } from '../browser-address.ts'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'

export const BROWSER_SIGN_INS_LIMITS = {
  /** Environments with a sign-in in one organisation. */
  perOrganisation: 1000,
  searchChars: 200,
  /** An offer that nobody shared is gone after so many minutes. */
  offerMinutes: 15,
  /** For how many days a sign-in may be kept: the days of a sign-in that one workspace keeps, and less. */
  days: [1, 7, 30],
  /** One that ended stays in the list for so many days, so that people see why. */
  endedDays: 30,
  /** Which workspace opened it and when is kept for so many days. */
  usesDays: 90,
} as const

/** As in the project file (`browserEnvironmentKinds`), without `production`. */
export const SHARED_ENVIRONMENT_KINDS = ['local', 'dev', 'staging', 'preview'] as const
export const EnvironmentName = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)
export const EnvironmentAddress = z.string().min(1).max(BROWSER_ADDRESS_CHARS)

const Person = z.strictObject({ id: Id, name: z.string().max(200) })
const Workspace = z.strictObject({ id: Id, name: z.string().max(200) })

/**
 * - `works`: a workspace that opens the environment gets it.
 * - `renews`: it ended, and the next workspace that opens the environment signs in again with the test account.
 * - `ended`: nobody gets it any more.
 */
export const BROWSER_SIGN_IN_STATES = ['works', 'renews', 'ended'] as const
export type BrowserSignInState = (typeof BROWSER_SIGN_IN_STATES)[number]
/** `person`: somebody ended it. `time`: its days are over. `site`: the environment did not take it any more. `left`: whose own sign-in it was left. `production`: a project file marks the address as production. */
export const BROWSER_SIGN_IN_ENDS = ['person', 'time', 'site', 'left', 'production'] as const
export type BrowserSignInEnd = (typeof BROWSER_SIGN_IN_ENDS)[number]
/** Why signing in again by itself did not work: no fields for it on the page, not let in, a further question (a picture, a message to a phone), or the page did not open. */
export const BROWSER_RENEW_PROBLEMS = ['no_form', 'not_let_in', 'asks_more', 'not_open'] as const
/** Why the Owners and Admins are told that a sign-in needs a person: `refused`: it has no test account, and the site did not take it any more before its time was over. */
export const BROWSER_SIGN_IN_STOPS = [...BROWSER_RENEW_PROBLEMS, 'refused'] as const
export type BrowserSignInStop = (typeof BROWSER_SIGN_IN_STOPS)[number]
export type BrowserRenewProblem = (typeof BROWSER_RENEW_PROBLEMS)[number]

export const BrowserSignIn = z.strictObject({
  id: Id,
  environment: EnvironmentName,
  address: EnvironmentAddress,
  kind: z.enum(SHARED_ENVIRONMENT_KINDS),
  state: z.enum(BROWSER_SIGN_IN_STATES),
  /** The test account that it signs in with again, by its name in the project file; null: without one. */
  account: z.string().max(100).nullable(),
  by: Person.nullable(),
  at: Timestamp,
  /** When it was last made new by itself. */
  renewedAt: Timestamp.nullable(),
  endsAt: Timestamp,
  ended: z.strictObject({ at: Timestamp, why: z.enum(BROWSER_SIGN_IN_ENDS), by: Person.nullable() }).nullable(),
  /** The last try to sign in again, when it did not work. `stopped`: it is not tried again by itself. */
  problem: z.strictObject({ at: Timestamp, why: z.enum(BROWSER_RENEW_PROBLEMS), stopped: z.boolean() }).nullable(),
  /** Which workspace opened it last, and how many times it was opened in the last seven days, in how many workspaces. */
  used: z.strictObject({ last: z.strictObject({ at: Timestamp, workspace: Workspace.nullable() }).nullable(), week: z.number().int().min(0), workspaces: z.number().int().min(0) }),
  /** Goes up with each change. */
  version: z.number().int().min(1),
})
export type BrowserSignIn = z.infer<typeof BrowserSignIn>

/** An environment that a project file marks as production: no sign-in is ever kept for it. */
export const ProductionPlace = z.strictObject({ environment: EnvironmentName, address: EnvironmentAddress })
export type ProductionPlace = z.infer<typeof ProductionPlace>

export const BrowserSignInList = z.strictObject({
  items: z.array(BrowserSignIn).max(100),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
  /** How many match in all. */
  total: z.number().int().min(0),
  /** On the first page: what matches of the environments that are marked as production. */
  production: z.array(ProductionPlace).max(100),
})
export type BrowserSignInList = z.infer<typeof BrowserSignInList>

/** What an Owner or Admin is about to share. */
export const BrowserSignInOffer = z.strictObject({
  id: Id,
  environment: EnvironmentName,
  address: EnvironmentAddress,
  kind: z.enum(SHARED_ENVIRONMENT_KINDS),
  /** The sites that the cookies are for. */
  sites: z.array(z.string().max(300)).max(20),
  workspace: Workspace,
  /** The test accounts of the environment that the workspace has a user name and a password for. `usual`: the one that signed in. */
  accounts: z.array(z.strictObject({ name: z.string().max(100), usual: z.boolean() })).max(32),
  /** The one that holds now, which this one takes the place of. */
  replaces: z.strictObject({ version: z.number().int().min(1), at: Timestamp, by: Person.nullable() }).nullable(),
  until: Timestamp,
})
export type BrowserSignInOffer = z.infer<typeof BrowserSignInOffer>

export const ShareBrowserSignInBody = z.strictObject({
  offerId: Id,
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
  /** The test account that it signs in with again when it ended; null: a person does it. */
  account: z.string().min(1).max(100).nullable(),
  /** The `version` of `replaces`, null for none; another one by now: 409 `conflict`. */
  replaces: z.number().int().min(1).nullable(),
})
export type ShareBrowserSignInBody = z.infer<typeof ShareBrowserSignInBody>

/** One workspace that opened it. */
export const BrowserSignInUse = z.strictObject({ workspace: Workspace.nullable(), at: Timestamp, week: z.number().int().min(0), times: z.number().int().min(1) })
export type BrowserSignInUse = z.infer<typeof BrowserSignInUse>

const OrgParams = z.strictObject({ orgId: Id })
const SignInParams = OrgParams.extend({ signInId: Id })
const PageOf = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
const One = z.strictObject({ signIn: BrowserSignIn })
const PATH = '/api/v1/orgs/:orgId/browser-sign-ins'

export const BROWSER_SIGN_IN_ROUTES = {
  'browserSignIns.list': defineRoute({
    id: 'browserSignIns.list',
    method: 'GET',
    path: PATH,
    params: OrgParams,
    /** `q`: a part of an address, or of the name of an environment or a test account. */
    query: PageOf.extend({ q: z.string().trim().max(BROWSER_SIGN_INS_LIMITS.searchChars).optional() }),
    response: BrowserSignInList,
    auth: 'session',
    scope: 'org',
  }),
  'browserSignIns.offer': defineRoute({
    id: 'browserSignIns.offer',
    method: 'GET',
    path: `${PATH}/offers/:offerId`,
    params: OrgParams.extend({ offerId: Id }),
    response: z.strictObject({ offer: BrowserSignInOffer }),
    auth: 'session',
    scope: 'org',
  }),
  'browserSignIns.share': defineRoute({
    id: 'browserSignIns.share',
    method: 'POST',
    path: PATH,
    params: OrgParams,
    body: ShareBrowserSignInBody,
    response: One,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'browserSignIns.uses': defineRoute({
    id: 'browserSignIns.uses',
    method: 'GET',
    path: `${PATH}/:signInId/uses`,
    params: SignInParams,
    query: PageOf,
    /** By workspace, the one that opened it last first. */
    response: z.strictObject({ items: z.array(BrowserSignInUse).max(100), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(), total: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'browserSignIns.renew': defineRoute({
    id: 'browserSignIns.renew',
    method: 'POST',
    path: `${PATH}/:signInId/renew`,
    params: SignInParams,
    body: z.strictObject({ version: z.number().int().min(1) }),
    response: One,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'browserSignIns.end': defineRoute({
    id: 'browserSignIns.end',
    method: 'DELETE',
    path: `${PATH}/:signInId`,
    params: SignInParams,
    response: One,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
