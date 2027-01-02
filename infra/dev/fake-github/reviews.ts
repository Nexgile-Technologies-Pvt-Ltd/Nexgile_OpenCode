/**
 * Reviews of the fake's pull requests with comments beside the lines (PRQ-1), as strict as GitHub:
 *
 * - `GET` and `POST /repos/:owner/:repo/pulls/:n/reviews`, `GET …/reviews/:id` and `…/reviews/:id/comments`
 *   (https://docs.github.com/en/rest/pulls/reviews): `body` is needed for `COMMENT` and `REQUEST_CHANGES`, nobody approves their own pull request, and one
 *   comment whose line is not in the difference refuses the whole review with 422.
 * - `PUT …/pulls/:n/reviews/:id/dismissals` with a `message` (PRQ-9, https://docs.github.com/en/rest/pulls/reviews#dismiss-a-review-for-a-pull-request): an approval or a request
 *   for changes no longer counts. On a protected branch only administrators and who the rule names may do it: `POST /_dev/repos/:owner/:repo/dismissals` `{ allowed: false }` is such a rule.
 * - `POST …/pulls/:n/comments` (a line, a range, a whole file with `subject_type: file`, an answer with `in_reply_to`), `PATCH` and `DELETE …/pulls/comments/:id`
 *   (https://docs.github.com/en/rest/pulls/comments). `POST …/pulls/:n/comments/:id/replies` answers under the first comment of a conversation only.
 * - `POST …/pulls/comments/:id/reactions` (https://docs.github.com/en/rest/reactions/reactions): one of eight, once for each account.
 * - `PUT …/pulls/:n/merge` with `sha` and `merge_method` (https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request, PRQ-5): 409 for another head, 405 with
 *   GitHub's words for a draft, a conflict and missing approvals.
 * - Development routes, as those of dev-pulls.ts (a person at GitHub; no auth):
 *
 * | Route                                                                          | Changes                                    | Webhook sent                              |
 * |--------------------------------------------------------------------------------|--------------------------------------------|-------------------------------------------|
 * | `POST /_dev/pulls/:owner/:repo/:n/answer` `{ comment, body, login? }`          | an answer under a comment beside a line    | `pull_request_review_comment` `created`   |
 * | `POST /_dev/pulls/:owner/:repo/:n/beside` `{ path, line, body, login? }`       | a comment beside a line of the change      | `pull_request_review_comment` `created`   |
 * | `POST /_dev/pulls/:owner/:repo/:n/resolve` `{ comment, resolved?, login? }`    | the conversation closed, or open again     | `pull_request_review_thread` `resolved` / `unresolved` |
 * | `POST /_dev/pulls/:owner/:repo/:n/delete-comment` `{ comment }`                | the comment is gone                        | `pull_request_review_comment` `deleted`   |
 */
import type { DevPullsContext } from './dev-pulls.ts'
import { mayMerge, mergeIntoBase, notAllowed, unverifiedFor } from './git-data.ts'
import { git } from './repos.ts'
import { authorJson, changedFilesJson, listedPullJson, nodeId, repoJson, type Bases } from './rest.ts'
import type { Actor, FakeState, Pull, PullReview, Reaction, ReviewComment } from './state.ts'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })
const DOCS = 'https://docs.github.com/rest'
const notFound = () => json({ message: 'Not Found', documentation_url: DOCS }, 404)
const forbidden = () => json({ message: 'Resource not accessible by integration', documentation_url: DOCS }, 403)
const refused = (errors: unknown[], documentation = `${DOCS}/pulls/comments#create-a-review-comment-for-a-pull-request`) => json({ message: 'Unprocessable Entity', errors, documentation_url: documentation }, 422)
/** GitHub's limit for a comment's text. */
const BODY_MAX = 65_536

const REACTIONS = new Set(['+1', '-1', 'laugh', 'confused', 'heart', 'hooray', 'rocket', 'eyes'])

/** One of each kind for each account: the one that is there already is given again. */
export function reactTo(s: FakeState, to: { reactions?: Reaction[] }, login: string, content: string): Reaction & { isNew: boolean } {
  const known = to.reactions?.find((r) => r.login === login && r.content === content)
  const made = known ?? { id: s.id(), content, login }
  if (!known) (to.reactions ??= []).push(made)
  return { ...made, isNew: !known }
}
/** How many of each kind a comment has, as GitHub's REST API says it in the comment (`reactions`, "Reaction Rollup"). */
export function rollup(url: string, reactions: readonly Reaction[] = []) {
  const each = Object.fromEntries([...REACTIONS].map((content) => [content, reactions.filter((r) => r.content === content).length]))
  return { url: `${url}/reactions`, total_count: reactions.length, ...each }
}
/** The answer of the two REST routes: 201, or 200 for one that was there. */
export async function reactionRoute(s: FakeState, actor: Actor, req: Request, to: { reactions?: Reaction[] }, b: Bases, docs: string): Promise<Response> {
  const { content } = (await req.json().catch(() => ({}))) as { content?: unknown }
  if (typeof content !== 'string' || !REACTIONS.has(content)) return refused(['Content is not included in the list'], `${DOCS}/reactions/reactions#${docs}`)
  const login = s.actorLogin(actor)
  const made = reactTo(s, to, login, content)
  return json({ id: made.id, node_id: nodeId('REA', made.id), content, user: authorJson(s, login, b), created_at: s.iso() }, made.isNew ? 201 : 200)
}

type Side = 'LEFT' | 'RIGHT'
interface HunkLines { LEFT: Set<number>; RIGHT: Set<number> }

/** For each changed file at `commit`, the lines of each part of its difference. */
function linesOf(s: FakeState, p: Pull, commit: string, b: Bases): Map<string, HunkLines[]> {
  const base = s.baseSha(p)
  if (!base) return new Map()
  const from = git(['merge-base', base, commit], { cwd: s.gitDir(p.repo) }).stdout.trim() || base
  const files = changedFilesJson(s, p.repo, from, commit, b, { patches: true }) as Array<{ filename: string; patch?: string }>
  return new Map(files.map((f) => {
    const hunks: HunkLines[] = []
    let left = 0
    let right = 0
    for (const l of (f.patch ?? '').split('\n')) {
      const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l)
      if (at) {
        left = Number(at[1])
        right = Number(at[2])
        hunks.push({ LEFT: new Set(), RIGHT: new Set() })
        continue
      }
      const here = hunks.at(-1)
      if (!here || l.startsWith('\\')) continue
      if (l[0] !== '+') here.LEFT.add(left++)
      if (l[0] !== '-') here.RIGHT.add(right++)
    }
    return [f.filename, hunks]
  }))
}

/**
 * The line of a comment in the difference of the newest commit: GitHub moves it along with its text (PRQ-5). Null: the line is not in it any more, or was never
 * one, because the comment is at the file.
 */
export function lineNow(s: FakeState, p: Pull, c: ReviewComment, b: Bases): number | null {
  if (c.subject === 'file') return null
  const head = s.headSha(p)
  if (c.commitId === undefined || !head || head === c.commitId) return c.line
  const side = c.side ?? 'RIGHT'
  const hunks = linesOf(s, p, head, b).get(c.path) ?? []
  const isShown = (line: number) => hunks.some((h) => h[side].has(line))
  if (side === 'LEFT') return isShown(c.line) ? c.line : null
  const lines = (sha: string) => git(['show', `${sha}:${c.path}`], { cwd: s.gitDir(p.repo) }).stdout.split('\n')
  const text = lines(c.commitId)[c.line - 1]
  const found = lines(head).flatMap((line, i) => (line === text && isShown(i + 1) ? [i + 1] : []))
  return found.sort((x, y) => Math.abs(x - c.line) - Math.abs(y - c.line))[0] ?? null
}
/** Its line is gone: GitHub shows it as outdated. */
export const isOutdated = (s: FakeState, p: Pull, c: ReviewComment, b: Bases): boolean => c.subject !== 'file' && lineNow(s, p, c, b) === null

export function reviewCommentJson(s: FakeState, p: Pull, c: ReviewComment, b: Bases) {
  const isFile = c.subject === 'file'
  const line = lineNow(s, p, c, b)
  const start = c.startLine && line !== null ? c.startLine + line - c.line : null
  const url = `${b.api}/repos/${p.repo}/pulls/comments/${c.id}`
  return {
    id: c.id, node_id: nodeId('PRRC', c.id), url, reactions: rollup(url, c.reactions), html_url: `${b.web}/${p.repo}/pull/${p.number}#discussion_r${c.id}`,
    pull_request_url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, body: c.body, path: c.path, line, side: c.side ?? 'RIGHT', subject_type: isFile ? 'file' : 'line',
    original_line: isFile ? null : c.line, start_line: start, original_start_line: c.startLine ?? null, start_side: c.startLine ? (c.side ?? 'RIGHT') : null,
    user: authorJson(s, c.author, b), created_at: c.createdAt, updated_at: c.updatedAt ?? c.createdAt, commit_id: s.headSha(p), original_commit_id: c.commitId ?? s.headSha(p),
    pull_request_review_id: c.reviewId ?? null, ...(c.answers ? { in_reply_to_id: c.answers } : {}), author_association: s.user(c.author) ? 'MEMBER' : 'NONE',
  }
}

interface Said { path?: unknown; body?: unknown; line?: unknown; side?: unknown; start_line?: unknown; start_side?: unknown; position?: unknown; subject_type?: unknown }

/** What GitHub says against a comment, or the comment. */
function checked(said: Said, lines: ReadonlyMap<string, HunkLines[]>): { path: string; body: string; line: number; side: Side; startLine: number | null; subject: 'line' | 'file' } | string {
  if (typeof said.body !== 'string' || said.body === '') return 'Body cannot be blank'
  if (said.body.length > BODY_MAX) return `Body is too long (maximum is ${BODY_MAX} characters)`
  if (typeof said.path !== 'string' || !lines.has(said.path)) return 'Path could not be resolved'
  const { path, body } = { path: said.path, body: said.body }
  if (said.subject_type === 'file') return { path, body, line: 1, side: 'RIGHT', startLine: null, subject: 'file' }
  const side = said.side ?? 'RIGHT'
  if (side !== 'LEFT' && side !== 'RIGHT') return 'Side is invalid'
  if (typeof said.line !== 'number') return 'Line could not be resolved'
  const { line } = { line: said.line }
  const hunk = lines.get(path)!.find((h) => h[side].has(line))
  if (!hunk) return 'Line could not be resolved'
  if (said.start_line === undefined || said.start_line === null) return { path, body, line, side, startLine: null, subject: 'line' }
  const startSide = said.start_side ?? side
  if (typeof said.start_line !== 'number' || (startSide !== 'LEFT' && startSide !== 'RIGHT')) return 'Start line could not be resolved'
  if (said.start_line >= line && startSide === side) return 'start_line must precede the end line.'
  if (!hunk[startSide].has(said.start_line)) return 'start_line must be part of the same hunk as the line.'
  return { path, body, line, side, startLine: said.start_line, subject: 'line' }
}

function reviewJson(s: FakeState, p: Pull, r: PullReview, b: Bases) {
  return {
    id: r.id, node_id: nodeId('PRR', r.id), user: authorJson(s, r.author, b), body: r.body, state: r.state, html_url: `${b.web}/${p.repo}/pull/${p.number}#pullrequestreview-${r.id}`,
    pull_request_url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, submitted_at: r.submittedAt, commit_id: r.commitId ?? s.headSha(p), author_association: 'NONE',
  }
}

/** Whether `sha` is a commit of the pull request; a branch that was pushed over still has the ones of before for GitHub. */
const isCommitOf = (s: FakeState, p: Pull, sha: string): boolean => /^[0-9a-f]{40}$/.test(sha) && git(['cat-file', '-e', `${sha}^{commit}`], { cwd: s.gitDir(p.repo) }).code === 0 && s.baseSha(p) !== sha

/** The REST routes; null when the path is not one of them. */
export async function reviewsRoute(s: FakeState, actor: Actor, req: Request, fullName: string, rest: string[], b: Bases, paged: (items: unknown[]) => Response): Promise<Response | null> {
  if (rest[0] !== 'pulls' || rest.length < 3) return null
  const canWrite = s.canWrite(actor, fullName, 'pull_requests')
  if (rest[1] === 'comments' && rest.length === 3 && /^[1-9]\d*$/.test(rest[2]!)) {
    const p = s.pullsOf(fullName).find((x) => x.reviewComments.some((c) => c.id === Number(rest[2])))
    const c = p?.reviewComments.find((x) => x.id === Number(rest[2]))
    if (!p || !c) return notFound()
    if (req.method === 'GET') return json(reviewCommentJson(s, p, c, b))
    if (req.method !== 'PATCH' && req.method !== 'DELETE') return null
    if (!canWrite || (actor.kind === 'installation' && c.author !== s.actorLogin(actor))) return forbidden()
    if (req.method === 'DELETE') {
      dropComment(p, c.id)
      return json(null, 204)
    }
    const { body } = (await req.json().catch(() => ({}))) as { body?: unknown }
    if (typeof body !== 'string' || body === '') return refused(['Body cannot be blank'])
    c.body = body
    c.updatedAt = s.iso()
    return json(reviewCommentJson(s, p, c, b))
  }
  if (rest[1] === 'comments' && rest.length === 4 && rest[3] === 'reactions' && req.method === 'POST') {
    const c = s.pullsOf(fullName).flatMap((x) => x.reviewComments).find((x) => x.id === Number(rest[2]))
    if (!c) return notFound()
    if (!canWrite) return forbidden()
    return reactionRoute(s, actor, req, c, b, 'create-reaction-for-a-pull-request-review-comment')
  }
  const p = /^[1-9]\d*$/.test(rest[1]!) ? s.pull(fullName, Number(rest[1])) : undefined
  if (rest[2] === 'merge' && rest.length === 3 && req.method === 'PUT') {
    if (!p) return notFound()
    if (!s.canWrite(actor, fullName)) return forbidden()
    const docs = `${DOCS}/pulls/pulls#merge-a-pull-request`
    const no = (message: string, status = 405) => json({ message, documentation_url: docs }, status)
    const { sha, merge_method: method = 'merge' } = (await req.json().catch(() => ({}))) as { sha?: unknown; merge_method?: unknown }
    if (method !== 'merge' && method !== 'squash' && method !== 'rebase') return refused(['merge_method is not included in the list'], docs)
    if (p.state !== 'open') return no('Pull Request is not mergeable')
    if (!mayMerge(s.repo(fullName), method)) return no(notAllowed(method))
    const against = s.rulesets.refusesMerge(p.repo, p.base, method)
    if (against) return no(against)
    if (sha !== undefined && sha !== s.headSha(p)) return no('Head branch was modified. Review and try the merge again.', 409)
    if (p.draft) return no('Pull Request is still a draft')
    const latest = new Map(p.reviews.filter((r) => r.state !== 'COMMENTED').map((r) => [r.author, r.state]))
    if ([...latest.values()].includes('CHANGES_REQUESTED')) return no('Changes were requested by a reviewer with write access.')
    const missing = (p.needs ?? 0) - [...latest.values()].filter((state) => state === 'APPROVED').length
    if (missing > 0) return no(`At least ${missing} approving review${missing === 1 ? ' is' : 's are'} required by reviewers with write access.`)
    if (s.mergeable(p) === 'CONFLICTING') return no('Pull Request has merge conflicts')
    if (unverifiedFor(s, p.repo, p.base, s.headSha(p)).length > 0) return no('Repository rule violations found\n\nCommits must have verified signatures.\n\n')
    s.mergePull(p, {})
    p.mergeCommitSha = mergeIntoBase(s, p.repo, { ...p, headSha: p.frozenHeadSha! }, method) ?? p.mergeCommitSha
    return json({ sha: p.mergeCommitSha, merged: true, message: 'Pull Request successfully merged' })
  }
  if (rest[2] === 'comments' && rest.length === 5 && rest[4] === 'replies' && req.method === 'POST') {
    // "Replies to replies are not supported."
    const root = p?.reviewComments.find((c) => c.id === Number(rest[3]) && !c.answers)
    if (!p || !root) return notFound()
    if (!canWrite) return forbidden()
    const { body } = (await req.json().catch(() => ({}))) as { body?: unknown }
    if (typeof body !== 'string' || body === '') return refused(['Body cannot be blank'])
    return json(reviewCommentJson(s, p, answer(s, p, root, s.actorLogin(actor), body), b), 201)
  }
  if (rest[2] === 'reviews') {
    if (!p) return notFound()
    if (rest.length === 5 && rest[4] === 'comments' && req.method === 'GET') {
      if (!p.reviews.some((r) => r.id === Number(rest[3]))) return notFound()
      return paged(p.reviewComments.filter((c) => c.reviewId === Number(rest[3])).map((c) => reviewCommentJson(s, p, c, b)))
    }
    if (rest.length === 5 && rest[4] === 'dismissals' && req.method === 'PUT') {
      const review = p.reviews.find((r) => r.id === Number(rest[3]))
      if (!review) return notFound()
      if (!canWrite || s.dismissalsRefused.has(fullName.toLowerCase())) return forbidden()
      const docs = `${DOCS}/pulls/reviews#dismiss-a-review-for-a-pull-request`
      const { message } = (await req.json().catch(() => ({}))) as { message?: unknown }
      if (typeof message !== 'string' || message.trim() === '') return refused(['Message cannot be blank'], docs)
      if (review.state !== 'APPROVED' && review.state !== 'CHANGES_REQUESTED') return refused(['Can not dismiss a review that does not approve or request changes'], docs)
      Object.assign(review, { state: 'DISMISSED', dismissal: { by: s.actorLogin(actor), message } })
      p.updatedAt = s.iso()
      return json(reviewJson(s, p, review, b))
    }
    if (rest.length === 4 && req.method === 'GET') {
      const review = p.reviews.find((r) => r.id === Number(rest[3]))
      return review ? json(reviewJson(s, p, review, b)) : notFound()
    }
    if (rest.length !== 3) return null
    if (req.method === 'GET') return paged(p.reviews.map((r) => reviewJson(s, p, r, b)))
    if (req.method !== 'POST') return null
    if (!canWrite) return forbidden()
    const docs = `${DOCS}/pulls/reviews#create-a-review-for-a-pull-request`
    const said = (await req.json().catch(() => ({}))) as { commit_id?: unknown; body?: unknown; event?: unknown; comments?: unknown }
    const STATES = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' } as const
    if (typeof said.event !== 'string' || !Object.hasOwn(STATES, said.event)) return refused(['Event is not included in the list'], docs)
    const state = STATES[said.event as keyof typeof STATES]
    const text = typeof said.body === 'string' ? said.body : ''
    if (state !== 'APPROVED' && text === '') return refused(['Body cannot be blank'], docs)
    const author = s.actorLogin(actor)
    if (state !== 'COMMENTED' && author === p.author) return refused([`Can not ${state === 'APPROVED' ? 'approve' : 'request changes on'} your own pull request`], docs)
    const commit = said.commit_id ?? s.headSha(p)
    if (typeof commit !== 'string' || !isCommitOf(s, p, commit)) return refused(['The commit_id is not part of the pull request'], docs)
    const list = said.comments === undefined ? [] : said.comments
    if (!Array.isArray(list)) return refused(['Comments is not an array'], docs)
    const lines = linesOf(s, p, commit, b)
    const comments = list.map((c) => checked((c ?? {}) as Said, lines))
    const wrong = comments.filter((c): c is string => typeof c === 'string')
    if (wrong.length > 0) return refused(wrong, docs)
    const review: PullReview = { id: s.id(), author, state, body: text, submittedAt: s.iso(), commitId: commit }
    p.reviews.push(review)
    for (const c of comments) if (typeof c !== 'string') p.reviewComments.push({ id: s.id(), author, ...c, commitId: commit, reviewId: review.id, createdAt: s.iso(), resolved: false })
    p.updatedAt = s.iso()
    return json(reviewJson(s, p, review, b))
  }
  if (rest[2] === 'comments' && rest.length === 3 && req.method === 'POST') {
    if (!p) return notFound()
    if (!canWrite) return forbidden()
    const said = (await req.json().catch(() => ({}))) as Said & { commit_id?: unknown; in_reply_to?: unknown }
    const author = s.actorLogin(actor)
    if (said.in_reply_to !== undefined) {
      const root = p.reviewComments.find((c) => c.id === said.in_reply_to && !c.answers)
      if (!root) return notFound()
      if (typeof said.body !== 'string' || said.body === '') return refused(['Body cannot be blank'])
      return json(reviewCommentJson(s, p, answer(s, p, root, author, said.body), b), 201)
    }
    if (typeof said.commit_id !== 'string' || !isCommitOf(s, p, said.commit_id)) return refused(['The commit_id is not part of the pull request'])
    const c = checked(said, linesOf(s, p, said.commit_id, b))
    if (typeof c === 'string') return refused([{ resource: 'PullRequestReviewComment', code: 'custom', field: 'pull_request_review_thread.line', message: c }])
    const made: ReviewComment = { id: s.id(), author, ...c, commitId: said.commit_id, createdAt: s.iso(), resolved: false }
    p.reviewComments.push(made)
    p.updatedAt = s.iso()
    return json(reviewCommentJson(s, p, made, b), 201)
  }
  return null
}

function answer(s: FakeState, p: Pull, root: ReviewComment, author: string, body: string): ReviewComment {
  const made: ReviewComment = { id: s.id(), author, body, path: root.path, line: root.line, side: root.side, ...(root.commitId ? { commitId: root.commitId } : {}), answers: root.id, createdAt: s.iso(), resolved: false }
  p.reviewComments.push(made)
  p.updatedAt = s.iso()
  return made
}

/** As on GitHub, a conversation whose first comment goes keeps its answers: the next one stands first. */
function dropComment(p: Pull, id: number): void {
  const at = p.reviewComments.findIndex((c) => c.id === id)
  const [gone] = p.reviewComments.splice(at, 1)
  const next = p.reviewComments.find((c) => c.answers === id)
  if (!next || !gone) return
  delete next.answers
  next.resolved = gone.resolved
  if (gone.resolvedBy) next.resolvedBy = gone.resolvedBy
  for (const c of p.reviewComments) if (c.answers === id) c.answers = next.id
}

/** The conversations of a pull request: a comment with its answers. */
export const threadsOf = (p: Pull): Array<{ root: ReviewComment; comments: ReviewComment[] }> => p.reviewComments.filter((c) => !c.answers).map((root) => ({ root, comments: [root, ...p.reviewComments.filter((c) => c.answers === root.id)] }))

/** What a person does at GitHub with a comment; null when `what` is something else. */
export async function devReviewsRoute(ctx: DevPullsContext, p: Pull, what: string, said: Record<string, unknown>, b: Bases, installation: unknown): Promise<{ event: string; payload: unknown } | Response | null> {
  if (what !== 'answer' && what !== 'beside' && what !== 'resolve' && what !== 'delete-comment') return null
  const s = ctx.state
  const login = typeof said.login === 'string' && said.login ? said.login : ctx.author
  if (what === 'beside') {
    const at = checked(said, linesOf(s, p, s.headSha(p)!, b))
    if (typeof at === 'string') return json({ message: at }, 422)
    const made: ReviewComment = { id: s.id(), author: login, ...at, commitId: s.headSha(p)!, createdAt: s.iso(), resolved: false }
    p.reviewComments.push(made)
    p.updatedAt = s.iso()
    const sender = login.endsWith('[bot]') ? { login, id: 0, type: 'Bot' } : authorJson(s, login, b)
    return {
      event: 'pull_request_review_comment',
      payload: { action: 'created', comment: { ...reviewCommentJson(s, p, made, b), user: sender }, pull_request: listedPullJson(s, p, b), repository: repoJson(s, s.repo(p.repo)!, b), sender, ...(installation ? { installation } : {}) },
    }
  }
  const c = p.reviewComments.find((x) => x.id === said.comment)
  if (!c) return json({ message: `no comment ${String(said.comment)} beside a line of ${p.repo}#${p.number}` }, 404)
  const root = c.answers ? p.reviewComments.find((x) => x.id === c.answers)! : c
  const about = { pull_request: listedPullJson(s, p, b), repository: repoJson(s, s.repo(p.repo)!, b), sender: login.endsWith('[bot]') ? { login, id: 0, type: 'Bot' } : authorJson(s, login, b), ...(installation ? { installation } : {}) }
  if (what === 'answer') {
    if (typeof said.body !== 'string' || !said.body) return json({ message: 'body is needed' }, 400)
    const made = answer(s, p, root, login, said.body)
    return { event: 'pull_request_review_comment', payload: { action: 'created', comment: { ...reviewCommentJson(s, p, made, b), user: about.sender }, ...about } }
  }
  if (what === 'delete-comment') {
    const gone = reviewCommentJson(s, p, c, b)
    dropComment(p, c.id)
    return { event: 'pull_request_review_comment', payload: { action: 'deleted', comment: gone, ...about } }
  }
  root.resolved = said.resolved !== false
  if (root.resolved) root.resolvedBy = login
  else delete root.resolvedBy
  const thread = threadsOf(p).find((t) => t.root === root)!
  return { event: 'pull_request_review_thread', payload: { action: root.resolved ? 'resolved' : 'unresolved', thread: { node_id: `PRRT_fake${root.id}`, comments: thread.comments.map((x) => reviewCommentJson(s, p, x, b)) }, ...about } }
}
