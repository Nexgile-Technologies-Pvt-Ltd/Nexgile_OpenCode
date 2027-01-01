/**
 * CTL-10 (#2390): an installation of its own for one organisation (`PLATFORM_SINGLE_ORG`, docs/cloud/single-customer.md): who it goes out to, what goes
 * there, the switch of each, and its version.
 *
 * GET  /api/v1/orgs/:orgId/installation             installation.get     Owners and Admins
 * PUT  /api/v1/orgs/:orgId/installation/outgoing    installation.switch  Owners and Admins, signed in a moment ago
 * POST /api/v1/orgs/:orgId/installation/look        installation.look    Owners and Admins: asks the update service now
 * GET  /api/v1/orgs/:orgId/installation/update      installation.update  Owners and Admins: whether this installation can take a version
 *
 * Where several organisations share one installation there is nothing of this: 404. All are for a signed-in person, no token switches them.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/**
 * Everybody outside whom the product talks to. What goes there, and which settings name them, stands in platform-api's
 * `modules/installation/outgoing.ts`; each call names one of these, and a test finds a call that does not.
 */
export const OUTGOING_KINDS = [
  'model', 'git_host', 'updates', 'error_reports',
  'sign_in', 'own_cloud', 'mail', 'push', 'chat', 'sources', 'addresses', 'packages', 'web_search', 'weaknesses', 'public_code', 'speech', 'telemetry', 'payments', 'certificates',
] as const
export type OutgoingKind = (typeof OUTGOING_KINDS)[number]

/**
 * - `on`, `off`: as the page says it.
 * - `always`: without it nobody signs in, or nothing starts. Its address is a setting of the installation.
 * - `locked`: whoever runs the installation switched it off (`PLATFORM_OUTGOING_OFF`), and the page cannot change that.
 * - `not_set_up`: the installation names nobody, so nothing can go there.
 */
export const OUTGOING_STATES = ['on', 'off', 'always', 'locked', 'not_set_up'] as const
export type OutgoingState = (typeof OUTGOING_STATES)[number]

const By = z.strictObject({ id: Id, name: z.string() })

export const OutgoingLine = z.strictObject({
  kind: z.enum(OUTGOING_KINDS),
  state: z.enum(OUTGOING_STATES),
  /** The hosts that the settings of the installation name. What the organisation connected by itself stands on the pages of its connections. */
  hosts: z.array(z.string().max(300)).max(50),
  changed: z.strictObject({ at: Timestamp, by: By.nullable() }).nullable(),
})
export type OutgoingLine = z.infer<typeof OutgoingLine>

/** `2027.1.0`: the year, the month, and the repairs since. */
export const InstallationVersionName = z.string().regex(/^\d{4}\.(?:[1-9]|1[0-2])\.(?:0|[1-9]\d{0,3})$/)
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const InstallationVersion = z.strictObject({
  name: InstallationVersionName,
  /** The day on which it got its name. */
  from: Day,
  /** The last day on which it gets repairs. */
  supportedUntil: Day,
})
export type InstallationVersion = z.infer<typeof InstallationVersion>

export const Installation = z.strictObject({
  outgoing: z.array(OutgoingLine),
  version: z.strictObject({
    /** Null: what runs here has no name in the list of versions. */
    running: InstallationVersion.nullable(),
    /** What was built: the first 12 letters of its commit, or `dev`. */
    build: z.string().max(64),
    isSupported: z.boolean().nullable(),
    /** Newer ones that are known here, the newest first. */
    newer: z.array(InstallationVersion).max(50),
  }),
  /** The update service was asked; null: never. */
  asked: z.strictObject({ at: Timestamp, isAnswered: z.boolean() }).nullable(),
})
export type Installation = z.infer<typeof Installation>

/**
 * What is looked at before a version is taken. `path`: a version can follow the three before it. `database`: PostgreSQL is new enough for it.
 * `changes`: the database has exactly the changes of what runs here, so no update stopped half way.
 */
export const UPDATE_CHECKS = ['path', 'database', 'changes'] as const
export type UpdateCheck = (typeof UPDATE_CHECKS)[number]

export const InstallationUpdate = z.strictObject({
  version: InstallationVersion,
  isReady: z.boolean(),
  checks: z.array(z.strictObject({
    check: z.enum(UPDATE_CHECKS),
    isGood: z.boolean(),
    /** What the words of the page name: the version to take first, the PostgreSQL that is there and the one that is needed, or how many changes. */
    detail: z.string().max(200).nullable(),
  })),
})
export type InstallationUpdate = z.infer<typeof InstallationUpdate>

const OrgParams = z.strictObject({ orgId: Id })

export const INSTALLATION_ROUTES = {
  'installation.get': defineRoute({
    id: 'installation.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/installation',
    params: OrgParams,
    response: Installation,
    auth: 'session',
    scope: 'org',
  }),
  'installation.switch': defineRoute({
    id: 'installation.switch',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/installation/outgoing',
    params: OrgParams,
    body: z.strictObject({ kind: z.enum(OUTGOING_KINDS), isOn: z.boolean() }),
    response: Installation,
    auth: 'session',
    scope: 'org',
  }),
  'installation.look': defineRoute({
    id: 'installation.look',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/installation/look',
    params: OrgParams,
    response: Installation,
    auth: 'session',
    scope: 'org',
  }),
  'installation.update': defineRoute({
    id: 'installation.update',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/installation/update',
    params: OrgParams,
    query: z.strictObject({ version: InstallationVersionName }),
    response: InstallationUpdate,
    auth: 'session',
    scope: 'org',
  }),
}
