/**
 * The automatic review of pull requests (PRQ-1, docs/cloud/automatic-review.md).
 *
 * GET   /api/v1/orgs/:orgId/review/repositories                 reviews.repositories.list    repo.list
 * PUT   /api/v1/orgs/:orgId/review/repositories/:repositoryId   reviews.repositories.update  git.installation.manage (owners, admins)
 * GET   /api/v1/orgs/:orgId/review/pull-request                 reviews.get                  repo.list
 * POST  /api/v1/orgs/:orgId/review/pull-request/again           reviews.again                workspace.create (editors and up)
 * PATCH /api/v1/orgs/:orgId/review/findings/:findingId          reviews.findings.update      workspace.create
 * POST  /api/v1/orgs/:orgId/review/findings/:findingId/fix      reviews.findings.fix         workspace.create, with `cloud.start_outside` on
 *
 * A pull request is named by its repository, `repositoryId` or `repository` (`owner/name`), and its number. Nothing here approves,
 * merges or asks for changes: a finding is a comment, and what becomes of the pull request is for people.
 *
 * The gate is the switch `cloud.auto_review`. A person who may read only some repositories on the code host (BRN-4's setting) gets 404
 * for the others.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COWORK_THREAD_STATES, CoworkThreadPullRequest } from './cowork-threads.ts'

const Org = z.strictObject({ orgId: Id })
const Sha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)

export const ReviewRepository = z.strictObject({
  repositoryId: Id,
  isOn: z.boolean(),
  /** Pull requests from forks are read too: anybody can write them, also on a public repository. */
  forks: z.boolean(),
  changedAt: Timestamp.nullable(),
})
export type ReviewRepository = z.infer<typeof ReviewRepository>

export const ReviewRepositoryBody = z.strictObject({ isOn: z.boolean(), forks: z.boolean().optional() })
export type ReviewRepositoryBody = z.infer<typeof ReviewRepositoryBody>

export const REVIEW_STATUSES = ['queued', 'running', 'completed', 'failed', 'canceled', 'skipped'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]
/** What the running review does: an agent reads the change, another one checks what it found, the code host gets it. */
export const REVIEW_STEPS = ['look', 'check', 'write'] as const
/** Why a changed file was not read. */
export const REVIEW_NOT_READ = ['lock', 'generated', 'binary', 'renamed', 'moved', 'removed', 'no_patch', 'room', 'none_new'] as const
export type ReviewNotRead = (typeof REVIEW_NOT_READ)[number]

export const ReviewCounts = z.strictObject({
  /** Open findings of the pull request after this review. */
  must: z.number().int().min(0),
  should: z.number().int().min(0),
  note: z.number().int().min(0),
  /** Findings of earlier reviews that this commit solved. */
  solved: z.number().int().min(0),
  /** Findings of the first look that the second one did not confirm. */
  dropped: z.number().int().min(0),
  files: z.number().int().min(0),
  filesRead: z.number().int().min(0),
  lines: z.number().int().min(0),
})
export type ReviewCounts = z.infer<typeof ReviewCounts>

export const PullRequestReview = z.strictObject({
  id: Id,
  prNumber: z.number().int().min(1),
  headSha: Sha,
  status: z.enum(REVIEW_STATUSES),
  step: z.enum(REVIEW_STEPS),
  /** Why it was not done, or not to its end: a code such as `cost_limit`. */
  reason: z.string().max(60).nullable(),
  /** What the change does, in the agent's words. */
  summary: z.string().max(1000).nullable(),
  counts: ReviewCounts.nullable(),
  /** Changed files that were not read; the first 300. */
  notRead: z.array(z.strictObject({ path: z.string().max(1000), why: z.enum(REVIEW_NOT_READ) })).max(300),
  model: z.string().max(200).nullable(),
  costUsd: z.number().min(0),
  maxCostUsd: z.number().min(0),
  /** The code host does not show it: the access is lost, or it did not answer. */
  hostError: z.enum(['access_lost', 'unavailable']).nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type PullRequestReview = z.infer<typeof PullRequestReview>

export const FINDING_SEVERITIES = ['must', 'should', 'note'] as const
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number]
export const FINDING_CERTAINTIES = ['sure', 'likely', 'unsure'] as const
export const FINDING_CATEGORIES = ['correctness', 'security', 'data', 'concurrency', 'errors', 'performance', 'tests', 'clarity'] as const
export const FINDING_STATUSES = ['open', 'solved', 'closed'] as const
export type FindingStatus = (typeof FINDING_STATUSES)[number]

/** The thread that repairs a finding: the newest one, when there were several. */
export const ReviewFix = z.strictObject({
  threadId: Id,
  state: z.enum(COWORK_THREAD_STATES),
  /** The page of the thread in the app; null until it is there. */
  link: z.string().nullable(),
  /** Its repair, which goes into the branch of the reviewed pull request. */
  pullRequest: CoworkThreadPullRequest.nullable(),
})
export type ReviewFix = z.infer<typeof ReviewFix>

export const ReviewFinding = z.strictObject({
  id: Id,
  path: z.string().max(1000),
  /** `new`: the file as it is now, `old`: a line that the change took away. Null: its lines are not part of the change. */
  side: z.enum(['new', 'old']).nullable(),
  line: z.number().int().min(1),
  startLine: z.number().int().min(1).nullable(),
  /** The lines that it is about. Keys and passwords are taken out. */
  code: z.string().max(2000),
  severity: z.enum(FINDING_SEVERITIES),
  category: z.enum(FINDING_CATEGORIES),
  certainty: z.enum(FINDING_CERTAINTIES),
  title: z.string().max(400),
  reason: z.string().max(2000),
  failure: z.string().max(2000),
  /** The text that would stand in place of its lines. */
  suggestion: z.string().max(4000).nullable(),
  status: z.enum(FINDING_STATUSES),
  statusAt: Timestamp,
  /** The commit that solved it. */
  solvedSha: Sha.nullable(),
  /** Its comment on the code host. */
  url: z.string().max(2048).nullable(),
  /** Null: nobody asked an agent to repair it. */
  fix: ReviewFix.nullable(),
})
export type ReviewFinding = z.infer<typeof ReviewFinding>

const PullRequestQuery = z
  .strictObject({
    repositoryId: Id.optional(),
    /** `owner/name`, of a repository on GitHub. */
    repository: z.string().min(3).max(512).optional(),
    number: z.coerce.number().int().min(1).max(2_147_483_647),
  })
  .refine((q) => (q.repositoryId === undefined) !== (q.repository === undefined), { message: 'Name the repository once: repositoryId or repository.', path: ['repositoryId'] })

export const PullRequestReviewAnswer = z.strictObject({
  repositoryId: Id,
  /** Whether new commits of this repository's pull requests are reviewed by themselves. */
  isOn: z.boolean(),
  /** The newest review of the pull request, or null when there was none. */
  review: PullRequestReview.nullable(),
  /** Everything that was found in the pull request, the open ones first, the worst of them at the top. */
  findings: z.array(ReviewFinding).max(500),
})
export type PullRequestReviewAnswer = z.infer<typeof PullRequestReviewAnswer>

export const ReviewAgainBody = z.strictObject({ repositoryId: Id, number: z.number().int().min(1).max(2_147_483_647) })
export type ReviewAgainBody = z.infer<typeof ReviewAgainBody>

/** `closed`: it is no problem, and no later review writes it again; `open`: it is one after all. */
export const ReviewFindingBody = z.strictObject({ status: z.enum(['open', 'closed']) })
export type ReviewFindingBody = z.infer<typeof ReviewFindingBody>

export const REVIEW_ROUTES = {
  'reviews.repositories.list': defineRoute({
    id: 'reviews.repositories.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/repositories',
    params: Org,
    response: z.strictObject({ repositories: z.array(ReviewRepository).max(5000) }),
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.repositories.update': defineRoute({
    id: 'reviews.repositories.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/review/repositories/:repositoryId',
    params: z.strictObject({ orgId: Id, repositoryId: Id }),
    body: ReviewRepositoryBody,
    response: ReviewRepository,
    auth: 'session',
    scope: 'org',
  }),
  'reviews.get': defineRoute({
    id: 'reviews.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/pull-request',
    params: Org,
    query: PullRequestQuery,
    response: PullRequestReviewAnswer,
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.again': defineRoute({
    id: 'reviews.again',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/pull-request/again',
    params: Org,
    body: ReviewAgainBody,
    response: z.strictObject({ queued: z.literal(true) }),
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.findings.update': defineRoute({
    id: 'reviews.findings.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/review/findings/:findingId',
    params: z.strictObject({ orgId: Id, findingId: Id }),
    body: ReviewFindingBody,
    response: ReviewFinding,
    auth: 'session',
    scope: 'org',
  }),
  'reviews.findings.fix': defineRoute({
    id: 'reviews.findings.fix',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/findings/:findingId/fix',
    params: z.strictObject({ orgId: Id, findingId: Id }),
    response: ReviewFinding,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
