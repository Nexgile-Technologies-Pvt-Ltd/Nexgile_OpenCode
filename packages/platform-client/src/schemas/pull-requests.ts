/**
 * The pull requests of the connected repositories, to be read in Cowork (PRQ-4; docs/cloud/read-pull-requests.md): a list of the open ones,
 * and a page for one of them on GitHub, GitLab, Azure DevOps or Bitbucket, with an explanation that a model wrote.
 *
 * GET  /api/v1/orgs/:orgId/pull-requests                                                       pullRequests.list                repo.list
 * POST /api/v1/orgs/:orgId/pull-requests/look                                                  pullRequests.look                repo.list
 * GET  /api/v1/orgs/:orgId/pull-requests/find                                                  pullRequests.find                repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number                    pullRequests.get                 repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/commits            pullRequests.commits             repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/files              pullRequests.files               repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/differences        pullRequests.differences         repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/search             pullRequests.search              repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/picture            pullRequests.picture             repo.list
 * PUT  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/read-files         pullRequests.readFiles           repo.list
 * GET  /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/explanation        pullRequests.explanation         repo.list
 * POST /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/explanation        pullRequests.explain             cowork.threads.start
 *
 * Those that read take a personal or a service token with `pull_requests:read`: a scope of its own, because a difference is code. A person
 * who may not open the repository at its Git host gets 404 when the organisation wants that checked (`git.settings`), as for one that is not
 * there, and does not see it in the list; a service token, which is nobody there, then reads none. What belongs to a commit takes that commit
 * (`head`); when the pull request has another one by now, the answer is 409 `conflict` with `details.reason: 'head_moved'`. While
 * `cloud.pull_request_page` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { GIT_PROVIDERS } from './git.ts'

export const PULL_REQUEST_LIMITS = {
  /** Lines of the list in one answer. */
  perPage: 50,
  /** Files of a pull request that the page has; the others are at the Git host. */
  files: 1_000,
  commits: 500,
  /** Differences in one answer, and the longest of one file. */
  differencesAtOnce: 20,
  differenceChars: 400_000,
  searchHits: 200,
  pictureBytes: 5_000_000,
  bodyChars: 100_000,
} as const

export const PullRequestSha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, { message: 'the whole id of a commit' })
const whole = z.number().int().min(0)
export const PullRequestNumber = z.coerce.number().int().min(1).max(2_147_483_647)
const Text = z.string().max(1_000)
const Path = z.string().min(1).max(4_096)

export const PULL_REQUEST_STATES = ['open', 'draft', 'merged', 'closed'] as const
export const PULL_REQUEST_CHECKS = ['none', 'pending', 'failing', 'passing'] as const
export const PULL_REQUEST_REVIEWS = ['none', 'review_required', 'approved', 'changes_requested'] as const
/** `waits`: the person was asked to look and has not answered. `mine`: they opened it, or an agent did for them. `agents`: an agent opened it. */
export const PULL_REQUEST_VIEWS = ['open', 'waits', 'mine', 'agents'] as const
export type PullRequestView = (typeof PULL_REQUEST_VIEWS)[number]
/** `changed`: the last change first. `age`: the oldest first. `size`: the smallest first. */
export const PULL_REQUEST_SORTS = ['changed', 'age', 'size'] as const
export type PullRequestSort = (typeof PULL_REQUEST_SORTS)[number]
/** Why a Git host could not be read: no answer, too many questions, the access was refused, a permission is missing, or the repository is not there. */
export const PULL_REQUEST_PROBLEMS = ['away', 'limited', 'refused', 'scope', 'gone'] as const
export type PullRequestProblem = (typeof PULL_REQUEST_PROBLEMS)[number]

const Repository = z.strictObject({ id: Id, name: z.string().max(512), provider: z.enum(GIT_PROVIDERS) })
export type PullRequestRepository = z.infer<typeof Repository>

/** Who opened it: a person at the Git host, a program there, or an agent of ours for somebody. */
const Author = z.strictObject({
  name: z.string().max(320).nullable(),
  isProgram: z.boolean(),
  isMe: z.boolean(),
  /** An agent of this organisation opened it, for this person; null when it worked for nobody. */
  agent: z.strictObject({ forName: z.string().max(320).nullable(), threadId: Id.nullable() }).nullable(),
})
export type PullRequestAuthor = z.infer<typeof Author>

const Entry = z.strictObject({
  repository: Repository, number: PullRequestNumber, title: Text, url: z.string().max(2_048), state: z.enum(PULL_REQUEST_STATES), author: Author, checks: z.enum(PULL_REQUEST_CHECKS), review: z.enum(PULL_REQUEST_REVIEWS),
  waitsForMe: z.boolean(), additions: whole.nullable(), deletions: whole.nullable(), files: whole.nullable(), openedAt: Timestamp.nullable(), changedAt: Timestamp.nullable(),
})
export type PullRequestEntry = z.infer<typeof Entry>

/** How far the open ones of all repositories were read from their Git hosts. */
const Look = z.strictObject({
  /** Some are being read now. */
  isReading: z.boolean(),
  repositories: whole,
  /** Of these were read at least once. */
  read: whole,
  /** The oldest answer that the list shows. */
  at: Timestamp.nullable(),
  /** Repositories that could not be read, the first of them by name. */
  problems: z.array(z.strictObject({ repository: Repository, problem: z.enum(PULL_REQUEST_PROBLEMS), at: Timestamp.nullable() })).max(20),
  problemCount: whole,
})
export type PullRequestLook = z.infer<typeof Look>

export const PullRequestListAnswer = z.strictObject({
  items: z.array(Entry).max(PULL_REQUEST_LIMITS.perPage),
  nextCursor: z.string().nullable(),
  /** For the views, with the other filters. */
  counts: z.strictObject({ open: whole, waits: whole, mine: whole, agents: whole }),
  /** Those with an open one, for the filter. */
  repositories: z.array(Repository.extend({ open: whole })).max(1_000),
  look: Look,
  /** Git hosts where the person's own account is not known, so nobody can say what waits for them there. */
  unknownAt: z.array(z.strictObject({ provider: z.enum(GIT_PROVIDERS), baseUrl: z.string().max(500) })).max(100),
  /** Why repositories may be missing: their own account is not known at the Git host, or it gives no answer now. */
  hidden: z.enum(['not_linked', 'host_unavailable']).nullable(),
})
export type PullRequestListAnswer = z.infer<typeof PullRequestListAnswer>

const Reviewer = z.strictObject({ name: z.string().max(320), state: z.enum(['asked', 'approved', 'changes_requested', 'commented']), isTeam: z.boolean(), isMe: z.boolean() })
const Check = z.strictObject({ name: Text, state: z.enum(['passed', 'failed', 'pending', 'skipped']), url: z.string().max(2_048).nullable() })
export type PullRequestCheck = z.infer<typeof Check>

export const PullRequestPageAnswer = z.strictObject({
  repository: Repository.extend({ url: z.string().max(2_048).nullable() }),
  number: PullRequestNumber, title: Text, url: z.string().max(2_048), state: z.enum(PULL_REQUEST_STATES), author: Author,
  head: PullRequestSha, headRef: Text, baseRef: Text,
  body: z.string().max(PULL_REQUEST_LIMITS.bodyChars), isBodyCut: z.boolean(),
  checks: z.array(Check).max(500), checksAre: z.enum(PULL_REQUEST_CHECKS), review: z.enum(PULL_REQUEST_REVIEWS), reviewers: z.array(Reviewer).max(500),
  /** How many approvals a merge waits for; null: the Git host says no number. */
  approvalsMissing: whole.nullable(),
  waitsForMe: z.boolean(),
  additions: whole.nullable(), deletions: whole.nullable(), files: whole.nullable(), commits: whole.nullable(),
  openedAt: Timestamp.nullable(), changedAt: Timestamp.nullable(), mergedAt: Timestamp.nullable(),
  /** When the Git host said this; with a `problem` it does not answer now, and this is what was known then. */
  known: z.strictObject({ at: Timestamp, problem: z.enum(PULL_REQUEST_PROBLEMS).nullable() }),
  may: z.strictObject({ explain: z.boolean() }),
})
export type PullRequestPageAnswer = z.infer<typeof PullRequestPageAnswer>

export const PullRequestCommitsAnswer = z.strictObject({
  commits: z.array(z.strictObject({ sha: PullRequestSha, title: Text, author: z.string().max(320).nullable(), at: Timestamp.nullable() })).max(PULL_REQUEST_LIMITS.commits),
  isMore: z.boolean(),
  known: PullRequestPageAnswer.shape.known,
})
export type PullRequestCommitsAnswer = z.infer<typeof PullRequestCommitsAnswer>

/** Why a file needs no reading. `spaces`: only spaces changed. */
export const PULL_REQUEST_QUIET = ['lock', 'generated', 'binary', 'renamed', 'spaces'] as const
export type PullRequestQuiet = (typeof PULL_REQUEST_QUIET)[number]
export const PULL_REQUEST_GROUPS = ['data', 'code', 'settings', 'pictures', 'words', 'tests', 'quiet'] as const
export type PullRequestGroupKind = (typeof PULL_REQUEST_GROUPS)[number]
export const CHANGED_FILE_STATUSES = ['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'] as const

const ChangedFile = z.strictObject({
  path: Path, previousPath: Path.nullable(), status: z.enum(CHANGED_FILE_STATUSES), additions: whole.nullable(), deletions: whole.nullable(),
  /** Why there is no difference to show. `none`: the Git host does not say why. */
  without: z.enum(['too_large', 'binary', 'none']).nullable(),
  quiet: z.enum(PULL_REQUEST_QUIET).nullable(),
  /** All its lines stood somewhere else before. In another place they may do something else, so this is no reason not to read them. */
  isMoved: z.boolean(),
  /** A picture that `pullRequests.picture` answers. */
  isPicture: z.boolean(),
  /** A fingerprint of the change: a file that was read is unread again when it is another one. */
  digest: z.string().min(1).max(64),
  isRead: z.boolean(),
})
export type PullRequestFile = z.infer<typeof ChangedFile>

export const PullRequestFilesAnswer = z.strictObject({
  head: PullRequestSha,
  files: z.array(ChangedFile).max(PULL_REQUEST_LIMITS.files),
  /** There are more than these. */
  isMore: z.boolean(),
  /** What belongs together, in the order in which it makes sense: the places in `files`. Each file is in one group. */
  groups: z.array(z.strictObject({ kind: z.enum(PULL_REQUEST_GROUPS), folder: z.string().max(4_096).nullable(), files: z.array(whole).min(1) })),
  known: PullRequestPageAnswer.shape.known,
})
export type PullRequestFilesAnswer = z.infer<typeof PullRequestFilesAnswer>

export const PullRequestDifferencesAnswer = z.strictObject({
  head: PullRequestSha,
  /** `difference`: the hunks of a unified diff. `isCut`: the file has more than fits here. */
  files: z.array(z.strictObject({ file: whole, path: Path, difference: z.string().nullable(), isCut: z.boolean() })).max(PULL_REQUEST_LIMITS.differencesAtOnce),
})
export type PullRequestDifferencesAnswer = z.infer<typeof PullRequestDifferencesAnswer>

const Side = z.enum(['old', 'new'])
export const PullRequestSearchAnswer = z.strictObject({
  head: PullRequestSha,
  /** `line` null: the name of the file has the words. */
  hits: z.array(z.strictObject({ file: whole, side: Side, line: z.number().int().min(1).nullable(), text: z.string().max(300) })).max(PULL_REQUEST_LIMITS.searchHits),
  isMore: z.boolean(),
})
export type PullRequestSearchAnswer = z.infer<typeof PullRequestSearchAnswer>

/** Lines of the difference that show a sentence. */
export const PullRequestPlace = z.strictObject({ path: Path, side: Side, from: z.number().int().min(1), to: z.number().int().min(1) })
export type PullRequestPlace = z.infer<typeof PullRequestPlace>
const Said = z.strictObject({ text: z.string().min(1).max(600), places: z.array(PullRequestPlace).min(1).max(6) })
export type PullRequestSaid = z.infer<typeof Said>

/**
 * Why there are no words. `no_model`: the organisation has none that can be asked. `budget`: it is used up. `credentials`, `balance`, `model`: the provider refused.
 * `busy`: it did not answer. `answer`: what it wrote could not be used. `host`: the Git host did not answer. `nothing`: no file that somebody has to read.
 */
export const PULL_REQUEST_EXPLANATION_PROBLEMS = ['no_model', 'budget', 'credentials', 'balance', 'model', 'busy', 'answer', 'host', 'nothing'] as const
export type PullRequestExplanationProblem = (typeof PULL_REQUEST_EXPLANATION_PROBLEMS)[number]

export const PullRequestExplanation = z.strictObject({
  /** Of the commit that was asked about. `none`: nobody asked for one yet. With `writing` or `failed` the words are the ones of before, when there are some. */
  state: z.enum(['none', 'writing', 'written', 'failed']),
  problem: z.enum(PULL_REQUEST_EXPLANATION_PROBLEMS).nullable(),
  /** The commit that the words were written for; null: there are none. Another one than was asked about: of an earlier one, what its lines still show. */
  head: PullRequestSha.nullable(),
  what: z.array(Said).max(20),
  /** In what order to read, in groups that belong together. */
  order: z.array(z.strictObject({ name: z.string().min(1).max(80), why: z.string().max(300), paths: z.array(Path).min(1).max(PULL_REQUEST_LIMITS.files) })).max(30),
  risks: z.array(Said).max(20),
  untested: z.array(Said).max(20),
  /** Files that were too much for one question. */
  leftOut: whole,
  model: z.string().max(200).nullable(),
  writtenAt: Timestamp.nullable(),
})
export type PullRequestExplanation = z.infer<typeof PullRequestExplanation>
const ExplanationAnswer = z.strictObject({ explanation: PullRequestExplanation })

export const PullRequestReadFilesBody = z.strictObject({
  head: PullRequestSha,
  files: z.array(z.strictObject({ path: Path, digest: z.string().min(1).max(64) })).min(1).max(PULL_REQUEST_LIMITS.files),
  isRead: z.boolean(),
})
export type PullRequestReadFilesBody = z.infer<typeof PullRequestReadFilesBody>
export const PullRequestExplainBody = z.strictObject({ head: PullRequestSha, /** Write it once more, also when it is there. */ isAgain: z.boolean().default(false) })
export type PullRequestExplainBody = z.infer<typeof PullRequestExplainBody>

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, repositoryId: Id, number: PullRequestNumber })
const AtHead = z.strictObject({ head: PullRequestSha })
const FileNumbers = z.string().regex(/^\d{1,4}(?:,\d{1,4}){0,19}$/, { message: `at most ${PULL_REQUEST_LIMITS.differencesAtOnce} numbers of files, with a comma between them` }).transform((s) => [...new Set(s.split(',').map(Number))])
const at = '/api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number'
const reads = { auth: 'session_or_token', scopes: ['pull_requests:read'], scope: 'org' } as const
const people = { auth: 'session', scope: 'org' } as const

export const PULL_REQUESTS_ROUTES = {
  'pullRequests.list': defineRoute({
    id: 'pullRequests.list', method: 'GET', path: '/api/v1/orgs/:orgId/pull-requests', params: Org,
    query: z.strictObject({
      view: z.enum(PULL_REQUEST_VIEWS).default('open'), repositoryId: Id.optional(), query: z.string().trim().min(1).max(200).optional(), checks: z.enum(PULL_REQUEST_CHECKS).optional(), review: z.enum(PULL_REQUEST_REVIEWS).optional(),
      sort: z.enum(PULL_REQUEST_SORTS).default('changed'), cursor: z.string().max(300).optional(),
    }),
    response: PullRequestListAnswer, answerSeconds: 30, ...reads,
  }),
  /** The open ones are read from their Git hosts now, in the background. */
  'pullRequests.look': defineRoute({ id: 'pullRequests.look', method: 'POST', path: '/api/v1/orgs/:orgId/pull-requests/look', params: Org, response: z.strictObject({ look: Look }), status: 202, idempotency: 'supported', ...people }),
  /** The one that has this address at its Git host. */
  'pullRequests.find': defineRoute({
    id: 'pullRequests.find', method: 'GET', path: '/api/v1/orgs/:orgId/pull-requests/find', params: Org, query: z.strictObject({ url: z.string().trim().min(8).max(2_048) }),
    response: z.strictObject({ repositoryId: Id, number: PullRequestNumber }), ...reads,
  }),
  'pullRequests.get': defineRoute({ id: 'pullRequests.get', method: 'GET', path: at, params: One, response: PullRequestPageAnswer, answerSeconds: 30, ...reads }),
  'pullRequests.commits': defineRoute({ id: 'pullRequests.commits', method: 'GET', path: `${at}/commits`, params: One, query: AtHead, response: PullRequestCommitsAnswer, answerSeconds: 60, ...reads }),
  'pullRequests.files': defineRoute({ id: 'pullRequests.files', method: 'GET', path: `${at}/files`, params: One, query: AtHead, response: PullRequestFilesAnswer, answerSeconds: 60, ...reads }),
  'pullRequests.differences': defineRoute({ id: 'pullRequests.differences', method: 'GET', path: `${at}/differences`, params: One, query: AtHead.extend({ files: FileNumbers }), response: PullRequestDifferencesAnswer, answerSeconds: 60, ...reads }),
  'pullRequests.search': defineRoute({ id: 'pullRequests.search', method: 'GET', path: `${at}/search`, params: One, query: AtHead.extend({ q: z.string().trim().min(2).max(200) }), response: PullRequestSearchAnswer, answerSeconds: 60, ...reads }),
  /** `side` `old`: as it was before the change. */
  'pullRequests.picture': defineRoute({
    id: 'pullRequests.picture', method: 'GET', path: `${at}/picture`, params: One, query: AtHead.extend({ file: z.coerce.number().int().min(0).max(PULL_REQUEST_LIMITS.files), side: Side.default('new') }),
    response: { kind: 'stream', contentTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] }, answerSeconds: 60, ...reads,
  }),
  'pullRequests.readFiles': defineRoute({ id: 'pullRequests.readFiles', method: 'PUT', path: `${at}/read-files`, params: One, body: PullRequestReadFilesBody, response: z.strictObject({ read: whole }), ...people }),
  'pullRequests.explanation': defineRoute({ id: 'pullRequests.explanation', method: 'GET', path: `${at}/explanation`, params: One, query: AtHead, response: ExplanationAnswer, answerSeconds: 60, ...reads }),
  'pullRequests.explain': defineRoute({ id: 'pullRequests.explain', method: 'POST', path: `${at}/explanation`, params: One, body: PullRequestExplainBody, response: ExplanationAnswer, status: 202, idempotency: 'supported', ...people }),
} as const
