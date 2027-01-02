/**
 * What a person says about a pull request on its page (PRQ-5; docs/cloud/review-pull-requests.md): the conversations that stand at the Git host, comments beside
 * the lines and a review that is sent as one piece, a merge, questions about the change, and a repair by an agent.
 *
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/talk                     pullRequestReview.talk         repo.list
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/review                   pullRequestReview.get          repo.list
 * PUT    /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/review                   pullRequestReview.save         cowork.comment
 * PUT    /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/review/drafts/:draftId   pullRequestReview.saveDraft    cowork.comment
 * DELETE /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/review/drafts/:draftId   pullRequestReview.deleteDraft  cowork.comment
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/review/send              pullRequestReview.send         cowork.comment, to approve cowork.approve
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/merge                    pullRequestReview.merge        cowork.merge
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/questions                pullRequestReview.questions    repo.list
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/questions                pullRequestReview.ask          repo.list
 * POST   /api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number/repairs                  pullRequestReview.repair       cowork.threads.start
 *
 * Only the conversations are read with a token (`pull_requests:read`); all else belongs to a person who is signed in: what is written goes to the Git host in
 * their name. They share the switch and the 404 of the routes that read (pull-requests.ts). What does not fit any more is 409 `conflict` with a `details.reason`:
 *
 * - `head_moved`: the pull request has a newer commit; `changed`: somebody, or another tab, changed the same text; `being_sent`: it is on its way;
 * - `nothing_to_send`; `too_many` comments; `lines_gone` with the `drafts` whose lines a newer commit took away;
 * - `account` with `needs`: the person's own account at the host is missing; `own` with `because`: it is theirs, or an agent opened it for them;
 * - `host` with the host's `words`: it refused; `closed`, `fork`, `gone`: no agent can repair it there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COWORK_THREAD_STATES } from './cowork-threads.ts'
import { PULL_REQUEST_EXPLANATION_PROBLEMS, PULL_REQUEST_LIMITS, PullRequestNumber, PullRequestPlace, PullRequestSha } from './pull-requests.ts'

export const PULL_REQUEST_REVIEW_LIMITS = {
  /** Of the text of a review, and of each comment. The shortest that a host takes is 32,768. */
  bodyChars: 20_000,
  drafts: 200,
  /** Lines that one comment may stand at, and the letters of them. */
  lines: 400,
  lineChars: 100_000,
  conversations: 3_000,
  comments: 500,
  commentChars: 100_000,
  questionChars: 4_000,
  answerChars: 12_000,
  /** Of these the page shows the last ones. */
  questions: 20,
} as const
const L = PULL_REQUEST_REVIEW_LIMITS

const whole = z.number().int().min(0)
const Version = z.number().int().min(0).max(1_000_000_000)
const Path = z.string().min(1).max(4_096)
const Key = z.string().min(1).max(200)
const Words = z.string().max(1_000)
const Written = z.string().max(L.bodyChars)
const Said = Written.refine((s) => s.trim() !== '', { message: 'must not be empty' })

/** A thread in which an agent repairs something of the pull request. */
const Repair = z.strictObject({
  threadId: Id, state: z.enum(COWORK_THREAD_STATES), link: z.string().max(2_048).nullable(),
  pullRequest: z.strictObject({ url: z.string().max(2_048), number: whole.nullable(), state: z.string().max(40), checks: z.string().max(40) }).nullable(),
})
export type PullRequestRepair = z.infer<typeof Repair>

// ── what stands at the host ──────────────────────────────────────────────────

const Comment = z.strictObject({
  id: z.string().max(200),
  author: z.strictObject({ name: z.string().max(320).nullable(), isMe: z.boolean(), isProgram: z.boolean() }),
  body: z.string().max(L.commentChars), isCut: z.boolean(), at: Timestamp.nullable(), url: z.string().max(4_096).nullable(),
  /** It is the text of a review with this decision. */
  verdict: z.enum(['approved', 'changes_requested']).nullable(),
})
export type PullRequestComment = z.infer<typeof Comment>

const Conversation = z.strictObject({
  /** What an answer names; null: nobody can answer in it. */
  key: Key.nullable(),
  path: Path.nullable(),
  /** The lines of the difference where it stands; null: at none, or they are gone. */
  place: PullRequestPlace.nullable(),
  /** Its lines were changed by a later commit. */
  isOutdated: z.boolean(),
  isSolved: z.boolean(),
  /** These are answers to a finding of the automatic review, which the page shows by itself. */
  isAboutFinding: z.boolean(),
  /** The oldest first. */
  comments: z.array(Comment).min(1).max(L.comments),
  repair: Repair.nullable(),
})
export type PullRequestConversation = z.infer<typeof Conversation>

// ── what a person writes ─────────────────────────────────────────────────────

export const PULL_REQUEST_DECISIONS = ['comment', 'approve', 'ask_for_changes'] as const
export type PullRequestDecision = (typeof PULL_REQUEST_DECISIONS)[number]
/** `queue`: into the merge queue of its branch, or the merge train of its project, where the host decides how and when. */
export const PULL_REQUEST_MERGE_WAYS = ['merge', 'squash', 'rebase', 'rebase_merge', 'fast_forward', 'queue'] as const
export type PullRequestMergeWay = (typeof PULL_REQUEST_MERGE_WAYS)[number]

/**
 * The person's own account at the Git host. `ended`: they have to sign in there again. `sso`: its organisation wants them to sign in at its own provider first.
 * `no_sign_in`: nobody can sign in at this server from here, because no application is entered for it, or only a relay reaches it. `turned_off`: the
 * organisation lets nobody work in their own name.
 */
export const PULL_REQUEST_ACCOUNTS = ['linked', 'not_linked', 'ended', 'sso', 'no_sign_in', 'turned_off'] as const
export type PullRequestAccount = (typeof PULL_REQUEST_ACCOUNTS)[number]

export const PullRequestTalkAnswer = z.strictObject({
  head: PullRequestSha, conversations: z.array(Conversation).max(L.conversations), isMore: z.boolean(), at: Timestamp,
  /** In which ways the repository lets it be merged, the usual one first; empty: it is not open, or the host does not say. */
  ways: z.array(z.enum(PULL_REQUEST_MERGE_WAYS)).max(5),
})
export type PullRequestTalkAnswer = z.infer<typeof PullRequestTalkAnswer>

const Draft = z.strictObject({
  id: Id, version: Version, body: Said,
  /** Where it stands in the difference that was asked about. Null: it is an answer, or its lines cannot be found. */
  place: PullRequestPlace.nullable(),
  /** The lines that were marked, in the commit of then. */
  marked: PullRequestPlace.extend({ head: PullRequestSha }).nullable(),
  /** A later commit took its lines away: it can go into the text of the review, or be deleted. */
  isLost: z.boolean(),
  replyTo: Key.nullable(),
  /** Why the host refused it. */
  words: Words.nullable(),
  savedAt: Timestamp,
  repair: Repair.nullable(),
})
export type PullRequestDraft = z.infer<typeof Draft>

/**
 * Why a review is not at the host as a whole. `refused`: the host said no to one `part`, in its `words`. `away`: it does not answer. `account`: the person's own
 * account is not linked any more, or its sign-in ended. `no_access`: the account may not write there. `head_moved`: a newer commit came before the decision was
 * there. `lines_gone`: lines of a comment are gone. `own`: the organisation forbids it. `no_right`: the person may not do this here any more. `internal`: something of
 * ours went wrong.
 */
export const PULL_REQUEST_SEND_PROBLEMS = ['refused', 'away', 'account', 'no_access', 'head_moved', 'lines_gone', 'own', 'no_right', 'internal'] as const
export type PullRequestSendProblem = (typeof PULL_REQUEST_SEND_PROBLEMS)[number]

const Sending = z.strictObject({
  state: z.enum(['sending', 'sent', 'stopped']),
  decision: z.enum(PULL_REQUEST_DECISIONS),
  /** Else our bot wrote it, with the person's name in the first line. */
  asMe: z.boolean(),
  problem: z.enum(PULL_REQUEST_SEND_PROBLEMS).nullable(),
  part: z.enum(['comment', 'body', 'decision']).nullable(),
  words: Words.nullable(),
  /** So many comments were to go, and so many stand at the host. */
  total: whole, there: whole,
  at: Timestamp,
})
export type PullRequestSending = z.infer<typeof Sending>

export const PullRequestOwnReviewAnswer = z.strictObject({
  head: PullRequestSha,
  /** Of the text of the review; 0: nothing was written yet. */
  version: Version, body: Written,
  drafts: z.array(Draft).max(L.drafts),
  /** The last time that it was sent; null: never. */
  sending: Sending.nullable(),
  me: z.strictObject({
    account: z.enum(PULL_REQUEST_ACCOUNTS), login: z.string().max(320).nullable(),
    /** The person opened it, or an agent did for them. */
    own: z.enum(['author', 'agent']).nullable(),
    /** Whether the organisation lets people approve those. */
    mayApproveOwn: z.boolean(),
  }),
  /** By the role in the organisation. */
  may: z.strictObject({ comment: z.boolean(), approve: z.boolean(), merge: z.boolean(), repair: z.boolean(), ask: z.boolean() }),
  /** Repairs of failed checks of this commit, by the name of the check. */
  repairs: z.array(z.strictObject({ check: z.string().max(1_000), repair: Repair })).max(500),
})
export type PullRequestOwnReviewAnswer = z.infer<typeof PullRequestOwnReviewAnswer>

const Line = z.string().max(20_000)
export const PullRequestDraftBody = z.strictObject({
  body: Said,
  /** The version that was changed; 0: it is new. */
  version: Version,
  /** For a new one: where it belongs. */
  at: z.union([
    z.strictObject({
      head: PullRequestSha, place: PullRequestPlace,
      /** What the difference shows there, so that the lines are found again also when a newer commit came while somebody wrote. They are not kept. */
      lines: z.array(Line).min(1).max(L.lines), before: Line.nullable(), after: Line.nullable(),
    }),
    z.strictObject({ head: PullRequestSha, replyTo: Key }),
  ]).optional(),
}).superRefine((b, ctx) => {
  if (b.version === 0 && !b.at) ctx.addIssue({ code: 'custom', path: ['at'], message: 'a new comment needs its place' })
  if (!b.at || !('place' in b.at)) return
  if (b.at.place.to - b.at.place.from + 1 !== b.at.lines.length) ctx.addIssue({ code: 'custom', path: ['at', 'lines'], message: 'must be as many as the place has' })
  if (b.at.lines.reduce((n, l) => n + l.length, 0) > L.lineChars) ctx.addIssue({ code: 'custom', path: ['at', 'lines'], message: `at most ${L.lineChars} letters in all` })
})
export type PullRequestDraftBody = z.infer<typeof PullRequestDraftBody>

export const PullRequestOwnReviewBody = z.strictObject({ body: Written, version: Version })
export type PullRequestOwnReviewBody = z.infer<typeof PullRequestOwnReviewBody>

export const PullRequestSendBody = z.strictObject({
  /** The commit that was read. */
  head: PullRequestSha,
  decision: z.enum(PULL_REQUEST_DECISIONS),
  /** With the person's own account at the host. Without it only comments go, written by our bot with their name. */
  asMe: z.boolean(),
  /** What the person saw when they pressed Send: the version of the text, and the comments with theirs. */
  version: Version,
  drafts: z.array(z.strictObject({ id: Id, version: Version })).max(L.drafts),
})
export type PullRequestSendBody = z.infer<typeof PullRequestSendBody>

export const PullRequestMergeBody = z.strictObject({ head: PullRequestSha, way: z.enum(PULL_REQUEST_MERGE_WAYS) })
export type PullRequestMergeBody = z.infer<typeof PullRequestMergeBody>
/** `asked`: the host still works on it. */
export const PullRequestMergeAnswer = z.strictObject({ state: z.enum(['merged', 'asked']) })
export type PullRequestMergeAnswer = z.infer<typeof PullRequestMergeAnswer>

// ── questions ────────────────────────────────────────────────────────────────

/** Lines of the code at the commit of the question. `isInChange`: the difference shows them. */
const Shown = z.strictObject({ path: Path, side: z.enum(['old', 'new']), from: z.number().int().min(1), to: z.number().int().min(1), isInChange: z.boolean(), url: z.string().max(4_096).nullable() })
export type PullRequestShown = z.infer<typeof Shown>

const Question = z.strictObject({
  id: Id, question: z.string().max(L.questionChars), place: PullRequestPlace.nullable(), head: PullRequestSha, askedAt: Timestamp,
  state: z.enum(['writing', 'written', 'failed']),
  problem: z.enum(PULL_REQUEST_EXPLANATION_PROBLEMS).nullable(),
  /** Simple Markdown. `[1]` in it names the first of the `places`. */
  answer: z.string().max(L.answerChars).nullable(),
  places: z.array(Shown).max(20),
  /** Files that were read for it besides the change. */
  read: z.array(Path).max(40),
  model: z.string().max(200).nullable(),
})
export type PullRequestQuestion = z.infer<typeof Question>
/** The person's own, the oldest first. */
export const PullRequestQuestionsAnswer = z.strictObject({ questions: z.array(Question).max(L.questions) })
export type PullRequestQuestionsAnswer = z.infer<typeof PullRequestQuestionsAnswer>

export const PullRequestAskBody = z.strictObject({
  /** The same id again asks nothing. */
  id: Id, head: PullRequestSha, question: z.string().trim().min(1).max(L.questionChars), place: PullRequestPlace.nullable().default(null),
})
export type PullRequestAskBody = z.infer<typeof PullRequestAskBody>

// ── repairs ──────────────────────────────────────────────────────────────────

export const PullRequestRepairBody = z.strictObject({
  head: PullRequestSha,
  about: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('draft'), draftId: Id }),
    z.strictObject({ kind: z.literal('conversation'), key: Key }),
    z.strictObject({ kind: z.literal('check'), name: z.string().min(1).max(1_000) }),
  ]),
  /** What the person adds in their own words. */
  note: z.string().trim().max(4_000).optional(),
})
export type PullRequestRepairBody = z.infer<typeof PullRequestRepairBody>

const One = z.strictObject({ orgId: Id, repositoryId: Id, number: PullRequestNumber })
const OneDraft = One.extend({ draftId: Id })
const AtHead = z.strictObject({ head: PullRequestSha })
const at = '/api/v1/orgs/:orgId/repositories/:repositoryId/pull-requests/:number'
const people = { auth: 'session', scope: 'org' } as const

export const PULL_REQUEST_REVIEW_ROUTES = {
  'pullRequestReview.talk': defineRoute({
    id: 'pullRequestReview.talk', method: 'GET', path: `${at}/talk`, params: One, query: AtHead, response: PullRequestTalkAnswer, answerSeconds: 60, auth: 'session_or_token', scopes: ['pull_requests:read'], scope: 'org',
  }),
  'pullRequestReview.get': defineRoute({ id: 'pullRequestReview.get', method: 'GET', path: `${at}/review`, params: One, query: AtHead, response: PullRequestOwnReviewAnswer, answerSeconds: 60, ...people }),
  'pullRequestReview.save': defineRoute({ id: 'pullRequestReview.save', method: 'PUT', path: `${at}/review`, params: One, body: PullRequestOwnReviewBody, response: z.strictObject({ version: Version }), ...people, idempotency: 'supported' }),
  'pullRequestReview.saveDraft': defineRoute({ id: 'pullRequestReview.saveDraft', method: 'PUT', path: `${at}/review/drafts/:draftId`, params: OneDraft, body: PullRequestDraftBody, response: z.strictObject({ version: Version }), ...people, idempotency: 'supported' }),
  'pullRequestReview.deleteDraft': defineRoute({ id: 'pullRequestReview.deleteDraft', method: 'DELETE', path: `${at}/review/drafts/:draftId`, params: OneDraft, response: z.undefined(), status: 204, ...people }),
  'pullRequestReview.send': defineRoute({ id: 'pullRequestReview.send', method: 'POST', path: `${at}/review/send`, params: One, body: PullRequestSendBody, response: z.strictObject({ sending: Sending }), status: 202, idempotency: 'supported', ...people }),
  'pullRequestReview.merge': defineRoute({ id: 'pullRequestReview.merge', method: 'POST', path: `${at}/merge`, params: One, body: PullRequestMergeBody, response: PullRequestMergeAnswer, answerSeconds: 60, idempotency: 'supported', ...people }),
  'pullRequestReview.questions': defineRoute({ id: 'pullRequestReview.questions', method: 'GET', path: `${at}/questions`, params: One, response: PullRequestQuestionsAnswer, ...people }),
  'pullRequestReview.ask': defineRoute({ id: 'pullRequestReview.ask', method: 'POST', path: `${at}/questions`, params: One, body: PullRequestAskBody, response: z.strictObject({ question: Question }), status: 202, idempotency: 'supported', ...people }),
  'pullRequestReview.repair': defineRoute({ id: 'pullRequestReview.repair', method: 'POST', path: `${at}/repairs`, params: One, body: PullRequestRepairBody, response: z.strictObject({ repair: Repair }), status: 202, answerSeconds: 60, idempotency: 'supported', ...people }),
} as const
