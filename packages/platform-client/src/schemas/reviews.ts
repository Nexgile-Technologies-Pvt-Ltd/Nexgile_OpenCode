/**
 * The automatic review of pull requests (PRQ-1, PRQ-2, docs/cloud/automatic-review.md).
 *
 * GET   /api/v1/orgs/:orgId/review/repositories                 reviews.repositories.list    repo.list
 * PUT   /api/v1/orgs/:orgId/review/repositories/:repositoryId   reviews.repositories.update  git.installation.manage (owners, admins)
 * GET   /api/v1/orgs/:orgId/review/overview                     reviews.overview             repo.list; numbers only of repositories in workspaces that the person may open
 * GET   /api/v1/orgs/:orgId/review/numbers.csv                  reviews.numbers.export       repo.list, the same
 * POST  /api/v1/orgs/:orgId/review/missed                       reviews.missed.run           git.installation.manage
 * GET   /api/v1/orgs/:orgId/review/repositories/:repositoryId/rules        reviews.rules.get     repo.list
 * POST  /api/v1/orgs/:orgId/review/repositories/:repositoryId/rules/lines  reviews.rules.add     workspace.create (editors and up)
 * PATCH /api/v1/orgs/:orgId/review/repositories/:repositoryId/kinds        reviews.kinds.update  workspace.create
 * GET   /api/v1/orgs/:orgId/review/pull-request                 reviews.get                  repo.list
 * POST  /api/v1/orgs/:orgId/review/pull-request/again           reviews.again                workspace.create (editors and up)
 * PATCH /api/v1/orgs/:orgId/review/findings/:findingId          reviews.findings.update      workspace.create
 * POST  /api/v1/orgs/:orgId/review/findings/:findingId/fix      reviews.findings.fix         workspace.create, with `cloud.start_outside` on
 *
 * A pull request is named by its repository, `repositoryId`, `repository` (`owner/name`) or `url` (its page on the code host), and its number. Nothing here approves,
 * merges or asks for changes: a finding is a comment, and what becomes of the pull request is for people.
 *
 * The gate is the switch `cloud.auto_review`. A person who may read only some repositories on the code host (BRN-4's setting) gets 404
 * for the others. A line for the rules of a team goes into the repository as a pull request, which a person merges.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id, Timestamp } from './common.ts'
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

export const FINDING_SEVERITIES = ['must', 'should', 'note'] as const
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number]

export const REVIEW_PATTERN_MAX_CHARS = 200
export const REVIEW_BRANCHES_MAX = 50
export const REVIEW_AUTHORS_MAX = 100
export const REVIEW_PATHS_MAX = 100
export const REVIEW_LIMIT_MIN_USD = 0.1
export const REVIEW_LIMIT_MAX_USD = 100_000

/** A name in which `*` stands for any signs: a branch, an account of the code host, a path. */
const Pattern = z
  .string()
  .trim()
  .min(1)
  .max(REVIEW_PATTERN_MAX_CHARS)
  .refine((v) => !/[\p{Cc}\u2028\u2029]/u.test(v) && v.isWellFormed(), { message: 'One name, without a line break.' })
const patterns = (max: number) => z.array(Pattern).max(max)
/** US dollars, to the cent. */
const Limit = z
  .number()
  .min(REVIEW_LIMIT_MIN_USD)
  .max(REVIEW_LIMIT_MAX_USD)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, { message: 'US dollars, with two places behind the point at most.' })

/** Which pull requests of a repository are reviewed, how, and for how much. */
const SETTINGS = {
  /** Drafts too. */
  drafts: z.boolean(),
  /** Only pull requests into these branches; empty: into all. */
  branches: patterns(REVIEW_BRANCHES_MAX),
  /** Only pull requests of these accounts of the code host; empty: of all. */
  authors: patterns(REVIEW_AUTHORS_MAX),
  /** Never pull requests of these. */
  authorsNot: patterns(REVIEW_AUTHORS_MAX),
  /** Files and folders that are never read. */
  pathsNot: patterns(REVIEW_PATHS_MAX),
  /** From which severity on a finding is written: `must` alone, `should` too, or `note`, everything. */
  strictness: z.enum(FINDING_SEVERITIES),
  /** The language of the comments, such as `de`; null: that of the pull request. */
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/).nullable(),
  /** The check fails while something must be fixed, so that a branch that asks for it holds the merge back. */
  holdsMerge: z.boolean(),
  /** What all reviews of one pull request may cost; null: what the service gives one (`usualPrUsd`). */
  limitPrUsd: Limit.nullable(),
  /** What the reviews of the repository may cost in a day and in a month (UTC); null: no limit of its own. */
  limitDayUsd: Limit.nullable(),
  limitMonthUsd: Limit.nullable(),
}

/** The whole setting of a repository. */
export const ReviewSettings = z.strictObject({ ...ReviewRepository.shape, ...SETTINGS, version: z.number().int().min(0) })
export type ReviewSettings = z.infer<typeof ReviewSettings>

/** What is missing stays as it is. `version`: of the setting that was read; 409 `changed_meanwhile` when somebody changed it since. */
export const ReviewRepositoryBody = z.strictObject({ isOn: z.boolean(), forks: z.boolean().optional(), ...z.strictObject(SETTINGS).partial().shape, version: z.number().int().min(0).max(2_147_483_647).optional() })
export type ReviewRepositoryBody = z.infer<typeof ReviewRepositoryBody>

export const REVIEW_STATUSES = ['queued', 'running', 'completed', 'failed', 'canceled', 'skipped'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]
/** What the running review does: an agent reads the change, another one checks what it found, the code host gets it. */
export const REVIEW_STEPS = ['look', 'check', 'write'] as const
/** Why a changed file was not read. */
export const REVIEW_NOT_READ = ['lock', 'generated', 'binary', 'renamed', 'moved', 'removed', 'no_patch', 'room', 'none_new', 'left_out'] as const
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

/** A file with rules that a review was given: all of it, its beginning (`cut`), or nothing (`empty`, `too_large`, `no_room`, `link`, `not_text`). */
export const REVIEW_RULE_STATES = ['read', 'cut', 'empty', 'too_large', 'no_room', 'link', 'not_text'] as const
export type ReviewRuleState = (typeof REVIEW_RULE_STATES)[number]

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
  /** PRQ-2: the files `REVIEW.md` that it followed, on the branch that the pull request goes into. Null or not there: there was none. */
  rules: z.strictObject({ branch: z.string().max(255), files: z.array(z.strictObject({ path: z.string().max(1000), state: z.enum(REVIEW_RULE_STATES) })).max(200) }).nullable().optional(),
  /** The code host does not show it: the access is lost, or it did not answer. */
  hostError: z.enum(['access_lost', 'unavailable']).nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type PullRequestReview = z.infer<typeof PullRequestReview>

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
  /** PRQ-3: the comment on the code host has the suggestion in a form that a person takes over with one press. Not there: a platform of the release before, whose host always has it. */
  canTake: z.boolean().optional(),
  status: z.enum(FINDING_STATUSES),
  statusAt: Timestamp,
  /** The commit that solved it. */
  solvedSha: Sha.nullable(),
  /** Its comment on the code host. */
  url: z.string().max(2048).nullable(),
  /** Null: nobody asked an agent to repair it. */
  fix: ReviewFix.nullable(),
  /** PRQ-2: the rule of the team that it breaks, as it stands in the file `path`. */
  rule: z.strictObject({ text: z.string().max(500), path: z.string().max(1000) }).nullable().optional(),
})
export type ReviewFinding = z.infer<typeof ReviewFinding>

const PullRequestQuery = z
  .strictObject({
    repositoryId: Id.optional(),
    /** `owner/name`, or longer, as the code host writes it. Where two hosts have a repository of that name, `url` says which one is meant. */
    repository: z.string().min(3).max(512).optional(),
    /** The page of the pull request on its code host, or of the repository. */
    url: z.string().min(8).max(2048).optional(),
    number: z.coerce.number().int().min(1).max(2_147_483_647),
  })
  .refine((q) => [q.repositoryId, q.repository, q.url].filter((v) => v !== undefined).length === 1, { message: 'Name the repository once: repositoryId, repository or url.', path: ['repositoryId'] })

export const PullRequestReviewAnswer = z.strictObject({
  repositoryId: Id,
  /** Whether new commits of this repository's pull requests are reviewed by themselves. */
  isOn: z.boolean(),
  /** The newest review of the pull request, or null when there was none. */
  review: PullRequestReview.nullable(),
  /** Everything that was found in the pull request, the open ones first, the worst of them at the top. */
  findings: z.array(ReviewFinding).max(500),
  /** PRQ-2: what all reviews of the pull request cost, and what they may cost, in US dollars. */
  spentUsd: z.number().min(0).optional(),
  limitUsd: z.number().min(0).optional(),
})
export type PullRequestReviewAnswer = z.infer<typeof PullRequestReviewAnswer>

export const ReviewAgainBody = z.strictObject({ repositoryId: Id, number: z.number().int().min(1).max(2_147_483_647) })
export type ReviewAgainBody = z.infer<typeof ReviewAgainBody>

/** `closed`: it is no problem, and no later review writes it again; `open`: it is one after all. */
export const ReviewFindingBody = z.strictObject({ status: z.enum(['open', 'closed']) })
export type ReviewFindingBody = z.infer<typeof ReviewFindingBody>

// ── the numbers (PRQ-2) ─────────────────────────────────────────────────────

const Month = z.string().regex(/^20\d\d-(?:0[1-9]|1[0-2])$/, { message: 'A month such as 2026-12.' })
const whole = z.number().int().min(0)
/** So many months one file holds; what is older than a year is deleted with its reviews. */
export const REVIEW_EXPORT_MAX_MONTHS = 13

/** One month (UTC) of a repository, or of all of them. */
export const ReviewNumbers = z.strictObject({
  /** Pull requests with a review that came to its end. */
  pullRequests: whole,
  /** What was found in the month, by how bad it is; and how much of it a commit solved, or a person closed as no problem, since. */
  must: whole,
  should: whole,
  note: whole,
  solved: whole,
  closed: whole,
  mustSolved: whole,
  /** What the reviews cost, as Usage and plan counts it. */
  costUsd: z.number().min(0),
})
export type ReviewNumbers = z.infer<typeof ReviewNumbers>

/** `day`, `month`: that limit is used up now, so no review begins. */
export const REVIEW_LIMITS = ['pull_request', 'day', 'month'] as const

/** How the reviews of a repository begin. */
export const ReviewStart = z.strictObject({
  /** `webhook`: the code host tells of a pull request at once. `look`: it told nothing for a day, so Nexgile looks at the open pull requests every `everyMinutes`. */
  by: z.enum(['webhook', 'look']),
  /** When the host last told of a pull request, to ten minutes; null: never, or a host that always does. */
  heardAt: Timestamp.nullable(),
  lookedAt: Timestamp.nullable(),
  everyMinutes: z.number().int().min(1).nullable(),
})
export type ReviewStart = z.infer<typeof ReviewStart>

export const ReviewOverviewRepository = z.strictObject({
  repositoryId: Id,
  fullName: z.string().max(512),
  provider: z.string().max(40),
  /** Its page on the code host. */
  url: z.string().max(2048).nullable(),
  defaultBranch: z.string().max(255).nullable(),
  settings: ReviewSettings,
  numbers: ReviewNumbers,
  /** What counts for the limits of today and of this month, whichever month is shown. */
  spentDayUsd: z.number().min(0),
  spentMonthUsd: z.number().min(0),
  limitReached: z.enum(['day', 'month']).nullable(),
  /** Kinds of findings for which a line in `REVIEW.md` is proposed. */
  proposed: whole,
  start: ReviewStart,
  /**
   * The connection's token lacks a right that a review needs, in the words of the code host. `for`: reading the pull request, writing comments, or
   * showing the check. Null: nothing is missing as far as we know.
   */
  missingRight: z.strictObject({ right: z.string().max(200), for: z.enum(['read', 'comments', 'status']), since: Timestamp }).nullable(),
})
export type ReviewOverviewRepository = z.infer<typeof ReviewOverviewRepository>

/** A pull request whose newest review was not done, or not to its end, because money or the AI connection was missing. */
export const ReviewMissed = z.strictObject({
  repositoryId: Id,
  prNumber: z.number().int().min(1),
  url: z.string().max(2048).nullable(),
  reason: z.string().max(60),
  at: Timestamp,
  /** What was missing is there now. */
  mayBegin: z.boolean(),
})
export type ReviewMissed = z.infer<typeof ReviewMissed>
export const REVIEW_MISSED_SHOWN = 200

export const ReviewOverview = z.strictObject({
  month: Month,
  /** The first month with a review; null: there was none yet. */
  since: Month.nullable(),
  /** What the service gives one pull request where nobody set a limit, in US dollars. */
  usualPrUsd: z.number().min(0),
  repositories: z.array(ReviewOverviewRepository).max(5000),
  /** Why a repository may be missing: the person's own account on the code host is not known, or the host gives no answer now. */
  problem: z.enum(['not_linked', 'host_unavailable']).nullable(),
  /** For owners and admins, the newest first; `missedMore`: there are more than these. */
  missed: z.array(ReviewMissed).max(REVIEW_MISSED_SHOWN),
  missedMore: z.boolean(),
})
export type ReviewOverview = z.infer<typeof ReviewOverview>

// ── the rules (PRQ-2) ───────────────────────────────────────────────────────

export const REVIEW_KIND_STATES = ['proposed', 'later', 'asked', 'again'] as const
export type ReviewKindState = (typeof REVIEW_KIND_STATES)[number]
export const REVIEW_LINE_MAX_CHARS = 500
const Kind = z.string().min(1).max(80)

/**
 * A kind of finding that people closed again and again as no problem. It is not written any more, whatever becomes of the line: `proposed`: somebody may take
 * it into the file, `later`: not now, `asked`: it is in a pull request. `again`: somebody wants it written again.
 */
export const ReviewKind = z.strictObject({
  kind: Kind,
  state: z.enum(REVIEW_KIND_STATES),
  /** So many findings of it were closed. */
  closed: whole,
  /** The line that is proposed, or that somebody took into the file. */
  line: z.string().max(REVIEW_LINE_MAX_CHARS),
  pullRequest: z.strictObject({ number: z.number().int().min(1), url: z.string().max(2048) }).nullable(),
  changedAt: Timestamp,
})
export type ReviewKind = z.infer<typeof ReviewKind>

export const ReviewRules = z.strictObject({
  repositoryId: Id,
  /** Where the files were read; null: the repository has no branch. */
  branch: z.string().max(255).nullable(),
  commit: Sha.nullable(),
  readAt: Timestamp.nullable(),
  /** Why they could not be read now: the access is gone, or the code host does not answer. What is shown then was read before. */
  problem: z.enum(['access_lost', 'unavailable']).nullable(),
  files: z.array(z.strictObject({ path: z.string().max(1000), state: z.enum(REVIEW_RULE_STATES), text: z.string().max(32_000) })).max(200),
  kinds: z.array(ReviewKind).max(200),
})
export type ReviewRules = z.infer<typeof ReviewRules>

export const ReviewLineBody = z.strictObject({
  kind: Kind,
  line: z
    .string()
    .trim()
    .min(3)
    .max(REVIEW_LINE_MAX_CHARS)
    .refine((v) => !/[\p{Cc}\u2028\u2029]/u.test(v) && v.isWellFormed(), { message: 'One line.' }),
})
export type ReviewLineBody = z.infer<typeof ReviewLineBody>

export const ReviewKindBody = z.strictObject({ kind: Kind, state: z.enum(['later', 'again']) })
export type ReviewKindBody = z.infer<typeof ReviewKindBody>

const Repository = z.strictObject({ orgId: Id, repositoryId: Id })

function monthsOf(range: { from: string; to: string }): number {
  const month = (v: string) => Number(v.slice(0, 4)) * 12 + Number(v.slice(5))
  return month(range.to) - month(range.from) + 1
}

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
    response: ReviewSettings,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.overview': defineRoute({
    id: 'reviews.overview',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/overview',
    params: Org,
    query: z.strictObject({ month: Month.optional() }),
    response: ReviewOverview,
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.numbers.export': defineRoute({
    id: 'reviews.numbers.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/numbers.csv',
    params: Org,
    query: z
      .strictObject({ from: Month, to: Month, separator: ForSpreadsheet })
      .refine((q) => q.to >= q.from, { message: 'to must not be before from', path: ['to'] })
      .refine((q) => monthsOf(q) <= REVIEW_EXPORT_MAX_MONTHS, { message: `at most ${REVIEW_EXPORT_MAX_MONTHS} months`, path: ['to'] }),
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.missed.run': defineRoute({
    id: 'reviews.missed.run',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/missed',
    params: Org,
    /** One repository, or all. */
    body: z.strictObject({ repositoryId: Id.optional() }),
    response: z.strictObject({ queued: whole }),
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.rules.get': defineRoute({
    id: 'reviews.rules.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/review/repositories/:repositoryId/rules',
    params: Repository,
    response: ReviewRules,
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'reviews.rules.add': defineRoute({
    id: 'reviews.rules.add',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/review/repositories/:repositoryId/rules/lines',
    params: Repository,
    body: ReviewLineBody,
    response: ReviewKind,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'reviews.kinds.update': defineRoute({
    id: 'reviews.kinds.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/review/repositories/:repositoryId/kinds',
    params: Repository,
    body: ReviewKindBody,
    response: ReviewKind,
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
