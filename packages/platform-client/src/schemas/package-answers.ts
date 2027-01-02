/**
 * "Are we affected?" (SCN-4, docs/cloud/are-we-affected.md): the packages of all repositories with their versions, read from their lock files after each push,
 * and what the open database of weaknesses knows of them.
 *
 * GET    /api/v1/orgs/:orgId/security/packages                              security.packages.get           security.read
 * GET    /api/v1/orgs/:orgId/security/packages/answer                       security.packages.ask           security.read
 * GET    /api/v1/orgs/:orgId/security/packages/repositories                 security.packages.repositories  security.read
 * POST   /api/v1/orgs/:orgId/security/packages/repair                       security.packages.repair        security.write, a person who is signed in
 * POST   /api/v1/orgs/:orgId/security/packages/versions                     security.packages.mark          security.write
 * DELETE /api/v1/orgs/:orgId/security/packages/versions/:placeId            security.packages.unmark        security.write
 * POST   /api/v1/orgs/:orgId/security/packages/versions/:placeId/reading    security.packages.read          security.write
 * GET    /api/v1/orgs/:orgId/security/packages/versions/:placeId/file       security.packages.file          security.read
 * GET    /api/v1/orgs/:orgId/security/packages/file                         security.packages.files         security.read
 *
 * Every answer is about the repositories that the person may open. How many others have the package is said to whoever looks after the security of the
 * organisation, without their names.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { CODE_FINDING_LIMITS, CODE_FINDING_SEVERITIES, CODE_FINDING_STATES } from './code-findings.ts'
import { FINDING_SOURCE_LIMITS, RepairBatch } from './finding-sources.ts'

/** The systems of packages, as the open database calls them. */
export const PACKAGE_SYSTEMS = ['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems', 'Debian'] as const
export const PACKAGE_ANSWER_LIMITS = { questionChars: 500, perPage: 100, files: 50, versions: 50, marked: 20, repositoriesPerPage: 50, named: 20, news: 50 } as const
const L = PACKAGE_ANSWER_LIMITS

const Count = z.number().int().nonnegative()
const System = z.enum(PACKAGE_SYSTEMS)
const Name = z.string().max(300)
const Version = z.string().max(200)
const Severity = z.enum(CODE_FINDING_SEVERITIES)
const Repository = z.strictObject({ id: Id, fullName: z.string().max(400) })

export const PACKAGE_PLACE_TYPES = ['branch', 'tag', 'commit'] as const
/** Why a place was not read: the Git host lets nobody in, knows the version no more, or gives no answer; or there is no code. */
export const PACKAGE_PLACE_PROBLEMS = ['no_access', 'not_found', 'host_away', 'empty'] as const
/** Why a file says nothing. */
export const PACKAGE_FILE_PROBLEMS = ['too_large', 'conflict', 'binary', 'not_readable', 'too_many'] as const

export const PackagePlace = z.strictObject({
  id: Id,
  /** `main`: the default branch. `marked`: a version that somebody wants to be read as well. */
  kind: z.enum(['main', 'marked']),
  type: z.enum(PACKAGE_PLACE_TYPES),
  name: z.string().max(255),
  commit: z.string().max(64).nullable(),
  /** When its files were compared with the Git host last; null: not yet. */
  readAt: Timestamp.nullable(),
  isReading: z.boolean(),
  problem: z.enum(PACKAGE_PLACE_PROBLEMS).nullable(),
  files: Count,
  packages: Count,
  /** Not every file could be read: there are too many. */
  isCut: z.boolean(),
  unread: z.array(z.strictObject({ path: z.string().max(1_024), problem: z.enum(PACKAGE_FILE_PROBLEMS) })).max(L.files),
})
export const PackageRepository = z.strictObject({ repository: Repository, places: z.array(PackagePlace).max(L.marked + 1) })

/** A weakness that became known since yesterday, of a package that is used here. */
export const PackageNews = z.strictObject({
  id: z.string().max(100),
  system: System,
  name: Name,
  severity: Severity.nullable(),
  isMalicious: z.boolean(),
  summary: z.string().max(300),
  knownSince: Timestamp,
  /** Repositories with a version that is affected. */
  repositories: Count,
  /** When the organisation was told; for whoever is told. */
  toldAt: Timestamp.nullable(),
})
export const PackageOverview = z.strictObject({
  /** Repositories that are open to the person, those that were read, and those that wait for their first reading. */
  repositories: Count,
  read: Count,
  waiting: Count,
  entries: Count,
  /** Files that nothing could be read from, and repositories that the Git host did not show. */
  unread: z.strictObject({ files: Count, repositories: Count, named: z.array(z.strictObject({ repository: Repository, path: z.string().max(1_024).nullable(), problem: z.enum([...PACKAGE_FILE_PROBLEMS, ...PACKAGE_PLACE_PROBLEMS]) })).max(L.named) }),
  /** The open database. `isOn`: the platform reads it. `readAt`: the oldest of the files that are needed here; null: not read yet. */
  weaknesses: z.strictObject({ isOn: z.boolean(), readAt: Timestamp.nullable(), problem: z.enum(['away', 'broken', 'smaller']).nullable() }),
  news: z.array(PackageNews).max(L.news),
  /** Why some repositories are not here, when the person can do something about it. */
  problem: z.enum(['not_linked', 'host_unavailable']).nullable(),
  /** Whether others are there that they may not open; said to whoever looks after the security of the organisation. */
  hasOthers: z.boolean(),
  mayMark: z.boolean(),
  mayRepair: z.boolean(),
})

export const AskPackagesQuery = z.strictObject({ q: z.string().trim().min(1).max(L.questionChars), cursor: z.string().max(3_000).optional(), limit: z.coerce.number().int().min(1).max(L.perPage).default(L.perPage) })

export const PackageHit = z.strictObject({
  repository: Repository,
  place: PackagePlace.pick({ id: true, kind: true, type: true, name: true }),
  system: System,
  name: Name,
  /** `yes`: a version that is installed is affected. `maybe`: it comes from a repository, or only what is asked for is known. */
  isAffected: z.enum(['yes', 'maybe']),
  versions: z.array(Version).max(L.versions),
  /** How it is asked for, where no lock file says which version is there. */
  asks: z.array(Version).max(L.versions),
  /** Packages of the project that bring it, with their versions, when the project does not ask for it itself. Null: the file does not say. */
  through: z.array(z.string().max(520)).max(5).nullable(),
  isDirect: z.boolean().nullable(),
  /** Only for the work on the project. */
  isDev: z.boolean(),
  since: Timestamp,
  /** It was there already when it was read the first time. */
  isSinceLeast: z.boolean(),
  owners: z.array(z.string().max(320)).max(50),
  files: z.array(z.string().max(1_024)).max(L.files),
  /** The lowest version without the weakness. */
  fixedIn: Version.nullable(),
  /** What the list of findings has of it. `isGiven`: an agent works on it, or will, once those before it are done. */
  finding: z.strictObject({ id: Id, state: z.enum(CODE_FINDING_STATES), isGiven: z.boolean() }).nullable(),
})
export const PackageWeakness = z.strictObject({
  id: z.string().max(100),
  ids: z.array(z.string().max(100)).max(50),
  url: z.url().max(2_048),
  severity: Severity.nullable(),
  isMalicious: z.boolean(),
  summary: z.string().max(300),
  publishedAt: Timestamp.nullable(),
  packages: z.array(z.strictObject({ system: System, name: Name })).max(20),
})
export const PackageAnswer = z.strictObject({
  /** How the question was understood. */
  asked: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('weakness'), id: z.string().max(100), isKnown: z.boolean() }),
    z.strictObject({ kind: z.literal('package'), system: System.nullable(), name: Name, everyVersion: z.boolean() }),
    z.strictObject({ kind: z.literal('unclear'), why: z.enum(['name', 'range']) }),
  ]),
  weaknesses: z.array(PackageWeakness).max(20),
  /** Affected repositories of all that are open to the person; `maybe`: those of which it is not sure. */
  affected: Count,
  maybe: Count,
  of: Count,
  /** Repositories that have the package, in whatever version. */
  using: Count,
  items: z.array(PackageHit).max(L.perPage),
  nextCursor: z.string().max(3_000).nullable(),
  /** Systems in which a package of this name is used here, when it is more than one. */
  systems: z.array(System).max(PACKAGE_SYSTEMS.length),
  entries: Count,
  seconds: z.number().nonnegative(),
  /** Affected repositories that the person may not open; null for whoever does not look after the security of the organisation. */
  others: Count.nullable(),
  mayRepair: z.boolean(),
  /** Repositories that a repair can be started for. */
  repairable: Count,
})

export const PackageRepositoriesQuery = z.strictObject({ q: z.string().trim().max(200).optional(), cursor: z.string().max(3_000).optional(), limit: z.coerce.number().int().min(1).max(L.repositoriesPerPage).default(20), unread: z.enum(['true']).optional() })
export const PackageRepositories = z.strictObject({ items: z.array(PackageRepository).max(L.repositoriesPerPage), nextCursor: z.string().max(3_000).nullable(), total: Count })
export const MarkPackageVersionBody = z.strictObject({ repositoryId: Id, type: z.enum(PACKAGE_PLACE_TYPES), name: z.string().trim().min(1).max(255).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }) })
export const RepairPackagesBody = z.strictObject({
  q: AskPackagesQuery.shape.q,
  /** Left out: all that are affected. */
  repositoryIds: z.array(Id).min(1).max(FINDING_SOURCE_LIMITS.repositoriesAtOnce).optional(),
  note: z.string().trim().min(1).max(CODE_FINDING_LIMITS.repairNote).optional(),
})
export const PackageFilesQuery = z.strictObject({ marked: z.enum(['true']).optional() })

const OrgParams = z.strictObject({ orgId: Id })
const PlaceParams = z.strictObject({ orgId: Id, placeId: Id })
const PATH = '/api/v1/orgs/:orgId/security/packages'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['security:write'], scope: 'org' } as const

export const PACKAGE_ANSWER_ROUTES = {
  'security.packages.get': defineRoute({ id: 'security.packages.get', method: 'GET', path: PATH, params: OrgParams, response: PackageOverview, ...read }),
  'security.packages.ask': defineRoute({ id: 'security.packages.ask', method: 'GET', path: `${PATH}/answer`, params: OrgParams, query: AskPackagesQuery, response: PackageAnswer, ...read }),
  'security.packages.repositories': defineRoute({ id: 'security.packages.repositories', method: 'GET', path: `${PATH}/repositories`, params: OrgParams, query: PackageRepositoriesQuery, response: PackageRepositories, ...read }),
  'security.packages.repair': defineRoute({ id: 'security.packages.repair', method: 'POST', path: `${PATH}/repair`, params: OrgParams, body: RepairPackagesBody, response: RepairBatch, status: 201, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'security.packages.mark': defineRoute({ id: 'security.packages.mark', method: 'POST', path: `${PATH}/versions`, params: OrgParams, body: MarkPackageVersionBody, response: PackageRepository, status: 201, ...write, idempotency: 'supported' }),
  'security.packages.unmark': defineRoute({ id: 'security.packages.unmark', method: 'DELETE', path: `${PATH}/versions/:placeId`, params: PlaceParams, response: z.undefined(), status: 204, ...write }),
  'security.packages.read': defineRoute({ id: 'security.packages.read', method: 'POST', path: `${PATH}/versions/:placeId/reading`, params: PlaceParams, response: PackageRepository, status: 202, ...write, idempotency: { refuse: 'a repository is read once, however often somebody asks at the same moment' } }),
  'security.packages.file': defineRoute({ id: 'security.packages.file', method: 'GET', path: `${PATH}/versions/:placeId/file`, params: PlaceParams, response: { kind: 'stream', contentTypes: ['application/vnd.cyclonedx+json'] }, ...read }),
  'security.packages.files': defineRoute({ id: 'security.packages.files', method: 'GET', path: `${PATH}/file`, params: OrgParams, query: PackageFilesQuery, response: { kind: 'stream', contentTypes: ['application/zip'] }, ...read }),
} as const

export type PackagePlace = z.infer<typeof PackagePlace>
export type PackageRepository = z.infer<typeof PackageRepository>
export type PackageRepositories = z.infer<typeof PackageRepositories>
export type PackageOverview = z.infer<typeof PackageOverview>
export type PackageNews = z.infer<typeof PackageNews>
export type PackageAnswer = z.infer<typeof PackageAnswer>
export type PackageHit = z.infer<typeof PackageHit>
export type PackageWeakness = z.infer<typeof PackageWeakness>
export type RepairPackagesBody = z.input<typeof RepairPackagesBody>
export type MarkPackageVersionBody = z.input<typeof MarkPackageVersionBody>
