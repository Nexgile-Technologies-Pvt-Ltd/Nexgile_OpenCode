/**
 * Is new code copied from public code? (SCN-7, docs/cloud/public-code-check.md). Before a thread opens a pull request, its new lines are compared with the
 * fingerprints of open projects; the organisation says what happens with which kind of licence, and every check leaves a record.
 *
 * GET    /api/v1/orgs/:orgId/public-code                 publicCode.overview       security.read
 * PUT    /api/v1/orgs/:orgId/public-code/settings        publicCode.settings       security.manage
 * PUT    /api/v1/orgs/:orgId/public-code/service         publicCode.service        security.manage, signed in just now
 * DELETE /api/v1/orgs/:orgId/public-code/service         publicCode.removeService  security.manage
 * GET    /api/v1/orgs/:orgId/public-code/checks          publicCode.checks         security.read
 * GET    /api/v1/orgs/:orgId/public-code/checks/file     publicCode.file           security.read
 *
 * A check of a repository that the person may not open is not in the list, and no number tells of it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, SpreadsheetQuery, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

/** `permissive`: name the authors, then use it (MIT, BSD, Apache). `weak`: changes of it stay open (LGPL, MPL, EPL). `strong`: what is built with it becomes open too (GPL, AGPL). */
export const LICENCE_KINDS = ['permissive', 'weak', 'strong', 'unknown'] as const
export type LicenceKind = (typeof LICENCE_KINDS)[number]
/** `nothing`: it is only in the record. `note`: the pull request names it. `rewrite`: the thread writes the lines anew before there is a pull request. */
export const PUBLIC_CODE_ACTIONS = ['nothing', 'note', 'rewrite'] as const
export type PublicCodeAction = (typeof PUBLIC_CODE_ACTIONS)[number]
/** `partly`: some of the code was not compared, or one of two sources gave no answer. */
export const PUBLIC_CODE_STATES = ['checked', 'partly', 'not_checked'] as const
export type PublicCodeState = (typeof PUBLIC_CODE_STATES)[number]
/** Why something was not compared. */
export const PUBLIC_CODE_WHYS = ['no_set', 'set_unreadable', 'service_away', 'service_refused', 'too_large'] as const
export type PublicCodeWhy = (typeof PUBLIC_CODE_WHYS)[number]

export const PUBLIC_CODE_LIMITS = {
  /** Projects whose code may be used, and the length of a name. */
  allowed: 200,
  allowedChars: 214,
  hits: 100,
  also: 5,
  /** Lines of the new code that the record shows. */
  linesShown: 2,
  perPage: 100,
  /** Checks in one file for the legal department. */
  exported: 10_000,
} as const
const L = PUBLIC_CODE_LIMITS

const Count = z.number().int().nonnegative()
const Action = z.enum(PUBLIC_CODE_ACTIONS)
export const PublicCodeRules = z.strictObject({ permissive: Action, weak: Action, strong: Action, unknown: Action })
export type PublicCodeRules = z.infer<typeof PublicCodeRules>
/** What stands there before anybody chose. */
export const PUBLIC_CODE_RULES: PublicCodeRules = { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' }

/** One name of a project on a line, as its registry calls it: `lodash`, `org.hibernate:hibernate-core`. */
const ProjectName = z.string().trim().min(1).max(L.allowedChars).regex(/^[^\s\u0000-\u001f\u007f]+$/)
const settingsShape = {
  isOn: z.boolean(),
  rules: PublicCodeRules,
  /** Without an answer of the set and of the service: does a pull request wait? */
  waitsForCheck: z.boolean(),
  /** Projects whose code may be used: the organisation's own, or one that it has an agreement with. */
  allowed: z.array(ProjectName).max(L.allowed),
}
export const PublicCodeSettings = z.strictObject({
  ...settingsShape,
  allowed: z.array(z.string().max(L.allowedChars)).max(L.allowed),
  version: Count,
  changedAt: Timestamp.nullable(),
  /** The outside service that is asked too. Its key is never given back. */
  service: z.strictObject({
    address: z.string().max(2_048), hasKey: z.boolean(),
    /** Who agreed that fingerprints go there, and when. */
    agreedBy: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable(), agreedAt: Timestamp,
    problem: z.enum(['service_away', 'service_refused']).nullable(),
  }).nullable(),
})
export const SetPublicCodeSettingsBody = z.strictObject({ ...settingsShape, version: Count })

/** No name of a server is longer than 253 letters. */
const ServiceAddress = z.url({ protocol: /^https$/, abort: true }).max(2_048).refine((url) => new URL(url).host.length <= 253, 'the name of the server is too long')
export const SetPublicCodeServiceBody = z.strictObject({
  address: ServiceAddress,
  /** Null: the service needs none. Left out: the one that is kept stays, at the same address only. */
  key: z.string().trim().min(1).max(4_096).nullable().optional(),
  /** The person read what goes there and agrees to it. */
  agreed: z.literal(true),
  version: Count,
})

export const PublicCodeProject = z.strictObject({ name: z.string().max(300), version: z.string().max(200), licence: z.string().max(300), url: z.string().max(2_048).nullable() })
export const PublicCodeHit = z.strictObject({
  path: z.string().max(4_096),
  from: Count,
  to: Count,
  /** 1 to 100. */
  alike: z.number().int().min(1).max(100),
  project: PublicCodeProject,
  /** The file there, and its lines. */
  theirPath: z.string().max(4_096),
  theirFrom: Count,
  theirTo: Count,
  /** The same lines stand in these projects too. */
  also: z.array(PublicCodeProject).max(L.also),
  kind: z.enum(LICENCE_KINDS),
  /** What the organisation wanted at that moment. */
  action: Action,
  isAllowed: z.boolean(),
  /** `set`: our own fingerprints; `service`: the outside service. */
  foundBy: z.enum(['set', 'service']),
  /** The first lines of the new code, without keys and passwords. */
  lines: z.array(z.string().max(400)).max(L.linesShown),
})

export const PublicCodeCheck = z.strictObject({
  id: Id,
  repository: z.strictObject({ id: Id, fullName: z.string().max(512) }),
  branch: z.string().max(255),
  commit: z.string().max(64).nullable(),
  /** The pull request that came of it, once there is one. */
  pullRequest: z.strictObject({ number: Count, url: z.string().max(2_048) }).nullable(),
  state: z.enum(PUBLIC_CODE_STATES),
  whys: z.array(z.enum(PUBLIC_CODE_WHYS)).max(PUBLIC_CODE_WHYS.length),
  /** What came of it. `free`: nothing to say. `noted`: the pull request names it. `rewrite`: the thread was told to write it anew. `held`: nobody could compare, and the pull request waits. */
  outcome: z.enum(['free', 'noted', 'rewrite', 'held']),
  hits: z.array(PublicCodeHit).max(L.hits),
  /** New lines that were compared. */
  lines: Count,
  files: Count,
  /** The day on which the set was made, and the host of the service that was asked. */
  comparedWith: z.strictObject({ set: z.string().max(40).nullable(), service: z.string().max(300).nullable() }),
  createdAt: Timestamp,
})
export type PublicCodeCheck = z.infer<typeof PublicCodeCheck>

export const PublicCodeOverview = z.strictObject({
  settings: PublicCodeSettings,
  /** Null: the platform has none. */
  set: z.strictObject({ made: z.string().max(40), projects: Count, files: Count }).nullable(),
  /** Why there is none, when there should be one. */
  setProblem: z.enum(['no_set', 'set_unreadable']).nullable(),
  /** The newest check with something to say, else the newest one. */
  latest: PublicCodeCheck.nullable(),
  /** Of the last 30 days. */
  counts: z.strictObject({ checks: Count, withHits: Count, notChecked: Count }),
  mayManage: z.boolean(),
})

const listShape = {
  /** Only those that found something, or that could not compare. */
  show: z.enum(['all', 'hits', 'not_checked']).default('all'),
  repositoryId: Id.optional(),
  /** Part of a branch, a file, a project or a licence. */
  q: z.string().trim().min(1).max(200).optional(),
}
export const PublicCodeChecksQuery = z.strictObject({ ...listShape, limit: z.coerce.number().int().min(1).max(L.perPage).default(30), cursor: z.string().min(1).max(512).optional() })
export const PublicCodeChecksPage = z.strictObject({ items: z.array(PublicCodeCheck).max(L.perPage), nextCursor: z.string().min(1).max(512).nullable() })
export const PublicCodeFileQuery = z.strictObject({ ...listShape, separator: SpreadsheetQuery.shape.separator, timeZone: TimeZone.optional() })

const OrgParams = z.strictObject({ orgId: Id })
const PATH = '/api/v1/orgs/:orgId/public-code'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const manage = { auth: 'session', scope: 'org' } as const

export const PUBLIC_CODE_ROUTES = {
  'publicCode.overview': defineRoute({ id: 'publicCode.overview', method: 'GET', path: PATH, params: OrgParams, response: PublicCodeOverview, ...read }),
  'publicCode.settings': defineRoute({ id: 'publicCode.settings', method: 'PUT', path: `${PATH}/settings`, params: OrgParams, body: SetPublicCodeSettingsBody, response: PublicCodeOverview, ...manage, idempotency: 'supported' }),
  'publicCode.service': defineRoute({ id: 'publicCode.service', method: 'PUT', path: `${PATH}/service`, params: OrgParams, body: SetPublicCodeServiceBody, response: PublicCodeOverview, ...manage, idempotency: 'supported' }),
  'publicCode.removeService': defineRoute({ id: 'publicCode.removeService', method: 'DELETE', path: `${PATH}/service`, params: OrgParams, response: PublicCodeOverview, ...manage }),
  'publicCode.checks': defineRoute({ id: 'publicCode.checks', method: 'GET', path: `${PATH}/checks`, params: OrgParams, query: PublicCodeChecksQuery, response: PublicCodeChecksPage, ...read }),
  'publicCode.file': defineRoute({
    id: 'publicCode.file', method: 'GET', path: `${PATH}/checks/file`, params: OrgParams, query: PublicCodeFileQuery, response: { kind: 'stream', contentTypes: ['text/csv'] }, ...read,
  }),
} as const

export type PublicCodeSettings = z.infer<typeof PublicCodeSettings>
export type SetPublicCodeSettingsBody = z.input<typeof SetPublicCodeSettingsBody>
export type SetPublicCodeServiceBody = z.input<typeof SetPublicCodeServiceBody>
export type PublicCodeHit = z.infer<typeof PublicCodeHit>
export type PublicCodeOverview = z.infer<typeof PublicCodeOverview>
