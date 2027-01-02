/**
 * Other scanners on the page Security (SCN-3, docs/cloud/other-scanners.md): which ones an organisation has, what they found, and its repair in groups.
 *
 * GET    /api/v1/orgs/:orgId/security/sources                                  security.sources.list      security.read
 * POST   /api/v1/orgs/:orgId/security/sources                                  security.sources.add       security.manage
 * PUT    /api/v1/orgs/:orgId/security/sources/:sourceId                        security.sources.change    security.manage
 * DELETE /api/v1/orgs/:orgId/security/sources/:sourceId                        security.sources.remove    security.manage
 * POST   /api/v1/orgs/:orgId/security/sources/:sourceId/reading                security.sources.read      security.write
 * GET    /api/v1/orgs/:orgId/security/sources/:sourceId/projects               security.sources.projects  security.read
 * PUT    /api/v1/orgs/:orgId/security/sources/:sourceId/projects/:projectId    security.sources.project   security.manage
 * GET    /api/v1/orgs/:orgId/security/repair-groups                            security.batches.offer     security.read
 * GET    /api/v1/orgs/:orgId/security/batches                                  security.batches.list      security.read
 * POST   /api/v1/orgs/:orgId/security/batches                                  security.batches.start     security.write, with `cloud.start_outside` on
 * POST   /api/v1/orgs/:orgId/security/batches/:batchId/stop                    security.batches.stop      security.write
 *
 * No answer holds a key, not even a part of one.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CODE_FINDING_LIMITS, CODE_FINDING_SEVERITIES, CODE_FINDING_SOURCE_KINDS, FindingArea } from './code-findings.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'

/** `pipeline`: files in the SARIF format among the results of a pipeline at GitHub or GitLab. */
export const FINDING_SOURCE_KINDS = ['github', 'gitlab', 'sonarqube', 'snyk', 'pipeline'] as const
export type FindingSourceKind = (typeof FINDING_SOURCE_KINDS)[number]
/** Why the last reading did not come to its end, or a state was not written there. */
export const FINDING_SOURCE_PROBLEMS = [
  'key_refused', 'no_right', 'not_there', 'wait', 'away', 'odd_answer', 'address_refused', 'not_switched_on', 'connection_gone', 'too_many', 'no_file', 'file_unreadable', 'not_taken',
] as const
export type FindingSourceProblem = (typeof FINDING_SOURCE_PROBLEMS)[number]
/** Where Snyk keeps the data of an organisation (https://docs.snyk.io/snyk-data-and-governance/regional-hosting-and-data-residency). */
export const SNYK_ADDRESSES = ['https://api.snyk.io', 'https://api.us.snyk.io', 'https://api.eu.snyk.io', 'https://api.au.snyk.io'] as const

export const FINDING_SOURCE_LIMITS = {
  /** Scanners of one organisation. */
  sources: 10,
  name: 60,
  address: 2_048,
  account: 200,
  key: 4_096,
  result: 100,
  projectsPerPage: 100,
  /** Pull requests of groups that may be open at once. */
  repairsAtOnce: 20,
  /** Groups that are offered, and packages that one names. */
  groups: 50,
  packages: 200,
  /** Files that one pull request of `CODE_QUALITY_AREAS` changes at the most. */
  smallFiles: 5,
  /** Starts that are shown, and pull requests of one. */
  batches: 20,
  pieces: 100,
  /** Pull requests of one start that repairs one package in many repositories (SCN-4). */
  repositoriesAtOnce: 500,
} as const
const L = FINDING_SOURCE_LIMITS

const Problem = z.enum(FINDING_SOURCE_PROBLEMS)
const Severity = z.enum(CODE_FINDING_SEVERITIES)
const Count = z.number().int().nonnegative()
const RepositoryRef = z.strictObject({ id: Id, fullName: z.string().max(512) })

export const FindingSource = z.strictObject({
  id: Id,
  kind: z.enum(FINDING_SOURCE_KINDS),
  /** How the list calls it. */
  name: z.string().max(L.name),
  address: z.string().max(L.address).nullable(),
  /** The organisation there. */
  account: z.string().max(L.account).nullable(),
  /** Of a pipeline: what its results are called. */
  result: z.string().max(L.result).nullable(),
  hasKey: z.boolean(),
  /** What appears there later is read too. */
  takesNew: z.boolean(),
  /** What is said here is written there, and what is said there holds here. */
  writesBack: z.boolean(),
  /** Whether its states can be written at all. */
  mayWriteBack: z.boolean(),
  isPaused: z.boolean(),
  /** It is being read now. */
  isReading: z.boolean(),
  problem: Problem.nullable(),
  problemAt: Timestamp.nullable(),
  /** When it was read to the end last; null: never. */
  lastReadAt: Timestamp.nullable(),
  nextReadAt: Timestamp,
  /** Projects that are read, those without a repository here, and those with a problem of their own. */
  projects: z.strictObject({ on: Count, all: Count, unplaced: Count, troubled: Count }),
  /** Entries that are open there. */
  open: Count,
  /** States that wait to be written there, and those that it did not take. */
  toWrite: Count,
  refused: Count,
  version: z.number().int().positive(),
})
export const FindingSources = z.strictObject({ items: z.array(FindingSource).max(L.sources), mayManage: z.boolean(), mayRead: z.boolean() })

const Address = z.string().trim().min(1).max(L.address)
const Account = z.string().trim().min(1).max(L.account)
const Key = z.string().trim().min(1).max(L.key)
const Result = z.string().trim().min(1).max(L.result)
const switches = { takesNew: z.boolean().default(true), writesBack: z.boolean().default(false) }

export const AddFindingSourceBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('github'), ...switches }),
  z.strictObject({ kind: z.literal('gitlab'), ...switches }),
  /** Without `address`: the cloud, with the key of the organisation there as `account`. */
  z.strictObject({ kind: z.literal('sonarqube'), address: Address.optional(), account: Account.optional(), key: Key, ...switches }),
  z.strictObject({ kind: z.literal('snyk'), address: z.enum(SNYK_ADDRESSES).default(SNYK_ADDRESSES[0]), account: z.uuid(), key: Key, ...switches }),
  z.strictObject({ kind: z.literal('pipeline'), result: Result, takesNew: z.boolean().default(true) }),
])
export const ChangeFindingSourceBody = z.strictObject({
  version: z.number().int().positive(),
  key: Key.optional(),
  result: Result.optional(),
  takesNew: z.boolean().optional(),
  writesBack: z.boolean().optional(),
  isPaused: z.boolean().optional(),
})

export const FindingSourceProject = z.strictObject({
  id: Id,
  name: z.string().max(500),
  url: z.string().max(2_048).nullable(),
  branch: z.string().max(255).nullable(),
  repository: RepositoryRef.nullable(),
  /** It is read. */
  isOn: z.boolean(),
  /** The scanner still has it. */
  isThere: z.boolean(),
  problem: Problem.nullable(),
  lastReadAt: Timestamp.nullable(),
  open: Count,
})
export const FindingSourceProjectsQuery = z.strictObject({
  query: z.string().trim().min(1).max(200).optional(),
  only: z.enum(['unplaced', 'troubled']).optional(),
  limit: z.coerce.number().int().min(1).max(L.projectsPerPage).default(50),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
export const FindingSourceProjects = z.strictObject({ items: z.array(FindingSourceProject).max(L.projectsPerPage), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(), total: Count })
/** `repositoryId` null: none of the repositories here. */
export const SetFindingSourceProjectBody = z.strictObject({ isOn: z.boolean(), repositoryId: Id.nullable().optional() })

// ── repair in groups ────────────────────────────────────────────────────────

/** How large the step is: `large` may change how the package is used. */
export const VERSION_STEPS = ['small', 'medium', 'large', 'unknown'] as const
export const RepairGroupPackage = z.strictObject({
  ecosystem: z.string().max(60),
  name: z.string().max(300),
  /** The versions that are there now. */
  from: z.array(z.string().max(200)).max(20),
  /** The smallest version that repairs all of its entries; null: none is known. */
  to: z.string().max(200).nullable(),
  step: z.enum(VERSION_STEPS),
  repository: RepositoryRef,
  /** The files that name it. */
  files: z.array(z.string().max(1_024)).max(20),
  findings: z.number().int().positive(),
  worst: Severity,
})
/** What it closes: entries of other scanners, or findings of our own searches. */
const Closes = z.array(z.strictObject({ kind: z.enum(CODE_FINDING_SOURCE_KINDS), name: z.string().max(100), entries: z.number().int().positive() })).max(50)
export const RepairGroup = z.strictObject({
  /** `packages`, or the `groupKey` of its findings. */
  key: z.string().max(400),
  what: z.enum(['packages', 'rule']),
  area: z.string().max(40).nullable(),
  kind: z.string().max(60).nullable(),
  /** The rule of a scanner, where it says no kind that we know. */
  rule: z.string().max(300).nullable(),
  worst: Severity,
  findings: z.number().int().positive(),
  closes: Closes,
  /** Files in which the rule is broken, or packages that are raised. */
  size: z.number().int().positive(),
  repositories: z.array(RepositoryRef).max(200),
  /** Pull requests that a start makes. */
  pullRequests: z.number().int().positive(),
  packages: z.array(RepairGroupPackage).max(L.packages),
  /** Findings by how bad they are, so that somebody can choose. */
  severities: z.strictObject({ critical: Count, high: Count, medium: Count, low: Count }),
})
export const RepairGroupsQuery = z.strictObject({
  /** This and everything worse. */
  from: Severity.default('low'),
  /** No more pull requests than this: the worst first. */
  most: z.coerce.number().int().min(1).max(L.pieces).default(L.pieces),
  key: z.string().min(1).max(400).optional(),
  /** What one of the other searches found (`CODE_QUALITY_AREAS`). Left out: what is about security. */
  area: FindingArea.optional(),
})
export const RepairGroups = z.strictObject({
  items: z.array(RepairGroup).max(L.groups),
  /** Packages for which no repaired version is known: nobody can raise them. */
  noFix: z.array(RepairGroupPackage).max(L.packages),
  /** Pull requests of groups that may be open at once. */
  atOnce: z.number().int().positive(),
  /** Open now. */
  openNow: Count,
  mayStart: z.boolean(),
})

export const StartRepairBatchBody = z.strictObject({
  key: z.string().min(1).max(400),
  from: Severity.default('low'),
  most: z.number().int().min(1).max(L.pieces).default(L.pieces),
  note: z.string().trim().min(1).max(CODE_FINDING_LIMITS.repairNote).optional(),
})

export const BATCH_PIECE_STATES = ['waiting', 'working', 'asks', 'no_workspace', 'tests_fail', 'ready', 'merged', 'closed', 'no_change', 'left_out'] as const
export const RepairBatchPiece = z.strictObject({
  n: z.number().int().positive(),
  repository: RepositoryRef,
  state: z.enum(BATCH_PIECE_STATES),
  packages: z.array(z.strictObject({ name: z.string().max(300), from: z.array(z.string().max(200)).max(20), to: z.string().max(200).nullable() })).max(L.packages),
  findings: z.number().int().positive(),
  closes: Closes,
  pullRequest: z.strictObject({ number: z.number().int().positive(), url: z.string().max(2_048) }).nullable(),
  /** The page of its thread, for whoever may open it. */
  link: z.string().max(2_048).nullable(),
  /** Why it was left out: a word. */
  why: z.enum(['no_right', 'no_repository', 'not_open', 'limit', 'refused', 'stopped', 'failing']).nullable(),
  /** What the thread asks, and what it waits for; at its end what it said, when it changed nothing. */
  said: z.string().max(2_000).nullable(),
})
export const RepairBatch = z.strictObject({
  id: Id,
  key: z.string().max(400),
  what: z.enum(['packages', 'rule']),
  area: z.string().max(40).nullable(),
  kind: z.string().max(60).nullable(),
  rule: z.string().max(300).nullable(),
  askedBy: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable(),
  askedAt: Timestamp,
  /** Null while something of it is still to be done. */
  endedAt: Timestamp.nullable(),
  isStopped: z.boolean(),
  /** Why the next one does not begin now: so many are open already, or a limit of the organisation. */
  heldBy: z.enum(['open', 'limit', 'refused']).nullable(),
  pieces: z.array(RepairBatchPiece).max(L.repositoriesAtOnce),
  mayStop: z.boolean(),
})
export const RepairBatches = z.strictObject({ items: z.array(RepairBatch).max(L.batches) })

const OrgParams = z.strictObject({ orgId: Id })
const SourceParams = z.strictObject({ orgId: Id, sourceId: Id })
const PATH = '/api/v1/orgs/:orgId/security'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['security:write'], scope: 'org' } as const
/** A key is typed in, or whoever is there says who may be written to: that is a person who is signed in. */
const manage = { auth: 'session', scope: 'org' } as const

export const FINDING_SOURCE_ROUTES = {
  'security.sources.list': defineRoute({ id: 'security.sources.list', method: 'GET', path: `${PATH}/sources`, params: OrgParams, response: FindingSources, ...read }),
  'security.sources.add': defineRoute({ id: 'security.sources.add', method: 'POST', path: `${PATH}/sources`, params: OrgParams, body: AddFindingSourceBody, response: FindingSource, status: 201, ...manage, idempotency: { refuse: 'the body holds the key of a scanner, and the same scanner twice is refused as already there' } }),
  'security.sources.change': defineRoute({ id: 'security.sources.change', method: 'PUT', path: `${PATH}/sources/:sourceId`, params: SourceParams, body: ChangeFindingSourceBody, response: FindingSource, ...manage }),
  'security.sources.remove': defineRoute({ id: 'security.sources.remove', method: 'DELETE', path: `${PATH}/sources/:sourceId`, params: SourceParams, response: z.undefined(), status: 204, ...manage }),
  'security.sources.read': defineRoute({ id: 'security.sources.read', method: 'POST', path: `${PATH}/sources/:sourceId/reading`, params: SourceParams, response: FindingSource, status: 202, ...write, idempotency: { refuse: 'a scanner is read once, however often somebody asks at the same moment' } }),
  'security.sources.projects': defineRoute({ id: 'security.sources.projects', method: 'GET', path: `${PATH}/sources/:sourceId/projects`, params: SourceParams, query: FindingSourceProjectsQuery, response: FindingSourceProjects, ...read }),
  'security.sources.project': defineRoute({
    id: 'security.sources.project', method: 'PUT', path: `${PATH}/sources/:sourceId/projects/:projectId`, params: z.strictObject({ orgId: Id, sourceId: Id, projectId: Id }), body: SetFindingSourceProjectBody, response: FindingSourceProject, ...manage,
  }),
  'security.batches.offer': defineRoute({ id: 'security.batches.offer', method: 'GET', path: `${PATH}/repair-groups`, params: OrgParams, query: RepairGroupsQuery, response: RepairGroups, ...read }),
  'security.batches.list': defineRoute({ id: 'security.batches.list', method: 'GET', path: `${PATH}/batches`, params: OrgParams, query: z.strictObject({ area: FindingArea.optional() }), response: RepairBatches, ...read }),
  'security.batches.start': defineRoute({ id: 'security.batches.start', method: 'POST', path: `${PATH}/batches`, params: OrgParams, body: StartRepairBatchBody, response: RepairBatch, status: 202, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'security.batches.stop': defineRoute({ id: 'security.batches.stop', method: 'POST', path: `${PATH}/batches/:batchId/stop`, params: z.strictObject({ orgId: Id, batchId: Id }), response: RepairBatch, ...write }),
} as const

export type FindingSource = z.infer<typeof FindingSource>
export type FindingSourceProject = z.infer<typeof FindingSourceProject>
export type AddFindingSourceBody = z.input<typeof AddFindingSourceBody>
export type ChangeFindingSourceBody = z.input<typeof ChangeFindingSourceBody>
export type RepairGroup = z.infer<typeof RepairGroup>
export type RepairGroups = z.infer<typeof RepairGroups>
export type RepairGroupPackage = z.infer<typeof RepairGroupPackage>
export type StartRepairBatchBody = z.input<typeof StartRepairBatchBody>
export type RepairBatch = z.infer<typeof RepairBatch>
export type RepairBatchPiece = z.infer<typeof RepairBatchPiece>
export type RepairBatches = z.infer<typeof RepairBatches>
export type FindingSources = z.infer<typeof FindingSources>
export type FindingSourceProjects = z.infer<typeof FindingSourceProjects>
