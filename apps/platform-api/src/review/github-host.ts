/**
 * GitHub for the automatic review (PRQ-1), with an installation token of the App (never a person's): the comments stand there as
 * "<app>[bot]", and the review is always a `COMMENT`: it neither approves nor asks for changes.
 *
 * - The findings go in one review (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request): one message for
 *   everybody who follows the pull request, not one for each finding. GitHub refuses the whole review (422) when one line is not in the
 *   difference as it is now. Then each goes alone (https://docs.github.com/en/rest/pulls/comments#create-a-review-comment-for-a-pull-request),
 *   one whose line is refused stands at its file (`subject_type: file`), and one whose file is refused stands only in the summary.
 * - The summary is one comment of the pull request, found again by its hidden line and its author.
 * - A solved finding keeps its comment with "Solved in <commit>" above it, and its conversation is closed.
 * - Whoever writes `/nexgile fix` under a finding sees that it was read by a pair of eyes at the comment
 *   (https://docs.github.com/en/rest/reactions/reactions#create-reaction-for-a-pull-request-review-comment) and gets one answer in the conversation
 *   (https://docs.github.com/en/rest/pulls/comments#create-a-reply-for-a-review-comment), which changes as the work goes on.
 * - PRQ-9: an approval by a rule is a review of its own with `event: APPROVE` for one commit, and is dismissed when it does not hold any more
 *   (https://docs.github.com/en/rest/pulls/reviews#dismiss-a-review-for-a-pull-request). A branch may leave that to a few people: then a review that asks for
 *   changes takes its place, since GitHub counts the last word of an account.
 * - PRQ-9: who pushed to the branch is in the activity of the repository (https://docs.github.com/en/rest/repos/repos#list-repository-activities), the newest first.
 */
import { GitHubAuthError, GitHubError, GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError, nextLink, type GitHubClient, type GitHubResponse } from '../modules/git/github/client.ts'
import { checkRunThere } from '../modules/git/github/check-runs.ts'
import type { PermissionSetName } from '../modules/git/github/permission-sets.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../modules/git/github/tokens.ts'
import { graphqlUrl, splitRepo } from '../specs/github/queries.ts'
import { mayWrite } from '../drift/strangers.ts'
import { pullRequestDataOf } from '../drift/pull-request-job.ts'
import { personOf } from '../specs/repo-sync/request-to-read.ts'
import type { ChangedFile } from './diff.ts'
import { GITHUB_WORDS } from './hosts/words.ts'
import { ApprovalRefused, commitOrNone, findingIn, HostTrouble, PUSH_PAGES, REVIEW_CHECK_NAME, sameAccount, SUMMARY_MARK, type BranchPush, type CheckState, type FindingToWrite, type OwnComment, type ReviewApprovals, type ReviewHost, type StandingApproval, type WrittenHow } from './host.ts'

/** GitHub lists at most 3,000 files of a pull request (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files). */
export const GITHUB_MAX_FILES = 3_000
const PAGE = 100
const THREAD_PAGES = 10
const COMMENT_PAGES = 30
const REVIEW_PAGES = 20
/** Our answer is looked for among the newest comments: it was written minutes ago, if at all. */
const ANSWER_PAGES = 3
const STATUSES = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'])

export interface GitHubReviewHostOptions {
  client: GitHubClient
  repository: string
  token(set: Extract<PermissionSetName, 'review' | 'review_resolve'>): Promise<string>
  botLogin(): Promise<string | null>
}

const THREADS = `query ReviewThreads($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved resolvedBy { login } comments(first: 1) { nodes { databaseId body author { login } } } }
      }
    }
  }
}`

const RESOLVE = `mutation ResolveReviewThread($threadId: ID!) {
  resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`
const UNRESOLVE = `mutation UnresolveReviewThread($threadId: ID!) {
  unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`

interface ThreadsAnswer {
  repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{ id: string; isResolved: boolean; resolvedBy: { login: string } | null; comments: { nodes: Array<{ databaseId: number; body: string; author: { login: string } | null }> } }> } } | null } | null
}

/** GraphQL says `nexgile`, REST says `nexgile[bot]` for the same App. */
const sameLogin = (a: string | null | undefined, b: string | null): boolean => b === null || (a ?? '').replace(/\[bot\]$/, '').toLowerCase() === b.replace(/\[bot\]$/, '').toLowerCase()

/** One change of a branch in the activity of a repository. */
interface GitHubActivity {
  before?: unknown
  after?: unknown
  ref?: unknown
  actor?: { id?: unknown; login?: unknown; type?: unknown } | null
}

export function gitHubTrouble(op: string, err: unknown): unknown {
  const status = err instanceof GitHubError && err.status ? String(err.status) : 'error'
  if (err instanceof GitHubRateLimitError) return new HostTrouble('wait', op, err.resetAt, status)
  if (err instanceof GitHubAuthError || err instanceof GitHubNotFoundError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError) return new HostTrouble('lost', op, null, status)
  if (err instanceof GitHubRequestError) return new HostTrouble('away', op, null, status)
  return err
}

const isRefusedLine = (err: unknown): boolean => err instanceof GitHubRequestError && err.status === 422

export function gitHubReviewHost(o: GitHubReviewHostOptions): ReviewHost {
  const { owner, name } = splitRepo(o.repository)
  const repo = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`

  const call = async <T>(op: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, opts: { json?: unknown; query?: Record<string, string | number> } = {}): Promise<T> =>
    (await o.client.request<T>({ endpoint: `review.${op}`, method, path, auth: { kind: 'token', token: await o.token('review') }, ...opts })).data
  const guarded = async <T>(op: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (err) {
      throw gitHubTrouble(op, err)
    }
  }
  const graphql = async <T>(op: string, set: 'review' | 'review_resolve', query: string, variables: Record<string, unknown>): Promise<T | null> => {
    const res = await o.client.request<{ data?: T | null; errors?: Array<{ type?: string; message?: string }> }>({ endpoint: `review.${op}`, method: 'POST', path: graphqlUrl(o.client.apiUrl), auth: { kind: 'token', token: await o.token(set) }, json: { query, variables } })
    const errors = res.data?.errors ?? []
    if (errors.some((e) => e.type === 'RATE_LIMITED')) throw new GitHubRateLimitError(`review.${op}`, res.status, 'GitHub GraphQL rate limit', (Number(res.headers.get('x-ratelimit-reset')) || Date.now() / 1000 + 60) * 1000)
    if (errors.some((e) => e.type === 'FORBIDDEN')) throw new GitHubAuthError(`review.${op}`, 403, 'GitHub GraphQL: forbidden')
    if (errors.some((e) => e.type !== 'NOT_FOUND')) throw new GitHubRequestError(`review.${op}`, res.status, 'GitHub GraphQL error', true)
    return res.data?.data ?? null
  }

  const ownComments = (number: number) =>
    guarded('threads', async () => {
      const bot = await o.botLogin()
      const found = new Map<string, OwnComment>()
      let after: string | null = null
      for (let page = 0; page < THREAD_PAGES; page++) {
        const answer: ThreadsAnswer | null = await graphql<ThreadsAnswer>('threads', 'review', THREADS, { owner, name, number, after })
        const threads: NonNullable<NonNullable<ThreadsAnswer['repository']>['pullRequest']>['reviewThreads'] | undefined = answer?.repository?.pullRequest?.reviewThreads
        if (!threads) break
        for (const t of threads.nodes) {
          const first = t.comments.nodes[0]
          const id = first && sameLogin(first.author?.login, bot) ? findingIn(first.body) : null
          // the first one stands for the finding; a second one can only be there when two copies wrote at the same moment
          if (id && !found.has(id)) found.set(id, { commentId: first!.databaseId, threadId: t.id, resolved: !t.isResolved ? 'no' : bot !== null && t.resolvedBy && sameLogin(t.resolvedBy.login, bot) ? 'us' : 'person' })
        }
        if (!threads.pageInfo.hasNextPage) break
        after = threads.pageInfo.endCursor
      }
      return found
    })

  const lineOf = (f: FindingToWrite) => {
    const side = f.place!.side === 'new' ? 'RIGHT' : 'LEFT'
    return { path: f.path, body: f.body, line: f.place!.line, side, ...(f.place!.startLine !== null ? { start_line: f.place!.startLine, start_side: side } : {}) }
  }

  /** One comment alone: at its line, else at its file, else nowhere. */
  const writeOne = async (number: number, headSha: string, f: FindingToWrite): Promise<WrittenHow> => {
    if (!f.place) return { how: 'summary', commentId: null }
    const path = `${repo}/pulls/${number}/comments`
    try {
      const { id } = await call<{ id: number }>('comment', 'POST', path, { json: { commit_id: headSha, ...lineOf(f) } })
      return { how: 'line', commentId: id }
    } catch (err) {
      if (!isRefusedLine(err)) throw err
    }
    try {
      const { id } = await call<{ id: number }>('file_comment', 'POST', path, { json: { commit_id: headSha, path: f.path, body: f.fileBody, subject_type: 'file' } })
      return { how: 'file', commentId: id }
    } catch (err) {
      if (!isRefusedLine(err)) throw err
      return { how: 'summary', commentId: null }
    }
  }

  const setConversation = async (comment: OwnComment, closed: boolean): Promise<void> => {
    if (!comment.threadId || (comment.resolved !== 'no') === closed) return
    try {
      await graphql(closed ? 'resolve' : 'unresolve', 'review_resolve', closed ? RESOLVE : UNRESOLVE, { threadId: comment.threadId })
    } catch (err) {
      // the comment, or the summary, says it already: an installation that may not close conversations is no trouble
      if (err instanceof GitHubRateLimitError) throw err
    }
  }

  const isRefusal = (err: unknown): err is GitHubError => (err instanceof GitHubRequestError && err.status === 422) || (err instanceof GitHubAuthError && err.status === 403)

  /** The last approval or refusal of `us` about a pull request. */
  const lastWord = async (number: number, us: Parameters<ReviewApprovals['standing']>[1]): Promise<(StandingApproval & { isApproval: boolean }) | null> => {
    let last: (StandingApproval & { isApproval: boolean }) | null = null
    for (let page = 1; page <= REVIEW_PAGES; page++) {
      const list = await call<Array<{ id?: unknown; state?: unknown; commit_id?: unknown; user?: { login?: string } | null }>>('approval_read', 'GET', `${repo}/pulls/${number}/reviews`, { query: { per_page: PAGE, page } })
      for (const r of Array.isArray(list) ? list : []) {
        if (typeof r.id !== 'number' || (r.state !== 'APPROVED' && r.state !== 'CHANGES_REQUESTED')) continue
        if (sameAccount(us, { login: r.user?.login ?? null, accountId: null })) last = { ref: String(r.id), commit: typeof r.commit_id === 'string' ? r.commit_id : null, isApproval: r.state === 'APPROVED' }
      }
      if (!Array.isArray(list) || list.length < PAGE) break
    }
    return last
  }

  const approvals: ReviewApprovals = {
    us: () =>
      guarded('approval_us', async () => {
        const login = await o.botLogin()
        return login === null ? null : { login, accountId: null, isProgram: true }
      }),
    standing: (number, us) =>
      guarded('approval_read', async () => {
        const last = await lastWord(number, us)
        return last?.isApproval ? { ref: last.ref, commit: last.commit } : null
      }),
    give: (number, headSha, _us, body) =>
      guarded('approval_give', async () => {
        try {
          const { id } = await call<{ id: number }>('approval_give', 'POST', `${repo}/pulls/${number}/reviews`, { json: { commit_id: headSha, event: 'APPROVE', body } })
          return { ref: String(id), commit: headSha }
        } catch (err) {
          if (isRefusal(err)) throw new ApprovalRefused(err instanceof GitHubRequestError && err.reasons.length > 0 ? err.reasons.join(' ') : err.message)
          throw err
        }
      }),
    pushes: ({ headRef }, isEnough) =>
      guarded('approval_pushes', async () => {
        const found: BranchPush[] = []
        let next: string | null = `${repo}/activity`
        for (let page = 0; next !== null && page < PUSH_PAGES; page++) {
          const res: GitHubResponse<unknown> = await o.client.request<unknown>({
            endpoint: 'review.approval_pushes', method: 'GET', path: next, auth: { kind: 'token', token: await o.token('review') }, ...(page === 0 ? { query: { ref: `refs/heads/${headRef}`, per_page: PAGE } } : {}),
          })
          for (const a of (Array.isArray(res.data) ? res.data : []) as GitHubActivity[]) {
            const after = commitOrNone(a.after)
            if (after === null || a.ref !== `refs/heads/${headRef}`) continue
            const by = personOf(a.actor?.id, a.actor?.login)
            found.push({ before: commitOrNone(a.before), after, by: by && { ...by, isProgram: a.actor?.type === 'Bot' || /\[bot\]$/i.test(by.login ?? '') } })
          }
          if (isEnough(found)) break
          next = nextLink(res.headers.get('link'))
        }
        return found
      }),
    take: (number, { ref }, _us, body) =>
      guarded('approval_take', async () => {
        try {
          await call('approval_take', 'PUT', `${repo}/pulls/${number}/reviews/${encodeURIComponent(ref)}/dismissals`, { json: { message: body } })
        } catch (err) {
          if (err instanceof GitHubNotFoundError) return
          if (!isRefusal(err)) throw err
          // GitHub also refuses to dismiss one that is dismissed: a try before this one took it back, or asked for changes, and its answer got lost
          const given = await call<{ state?: unknown; user?: { login?: string } | null }>('approval_read', 'GET', `${repo}/pulls/${number}/reviews/${encodeURIComponent(ref)}`)
          if (given.state !== 'APPROVED') return
          const last = await lastWord(number, { login: given.user?.login ?? null, accountId: null, isProgram: true })
          if (last !== null && last.ref !== ref) return
          await call('approval_take_over', 'POST', `${repo}/pulls/${number}/reviews`, { json: { event: 'REQUEST_CHANGES', body } })
        }
      }),
  }

  return {
    words: GITHUB_WORDS,
    approvals,
    // GitHub keeps the head of every pull request there, that of a fork too
    checkoutOf: (pr) => ({ ref: `refs/pull/${pr.number}/head` }),

    readPullRequest: (number) =>
      guarded('pull_request', async () => {
        try {
          return pullRequestDataOf(await call<unknown>('pull_request', 'GET', `${repo}/pulls/${number}`))
        } catch (err) {
          if (err instanceof GitHubNotFoundError) return null
          throw err
        }
      }),

    changedFiles: (number) =>
      guarded('files', async () => {
        const files: ChangedFile[] = []
        for (let page = 1; page <= GITHUB_MAX_FILES / PAGE; page++) {
          const list = await call<Array<{ filename?: unknown; previous_filename?: unknown; status?: unknown; patch?: unknown; additions?: unknown; deletions?: unknown }>>('files', 'GET', `${repo}/pulls/${number}/files`, { query: { per_page: PAGE, page } })
          for (const f of Array.isArray(list) ? list : []) {
            if (typeof f.filename !== 'string' || f.filename === '') continue
            files.push({
              path: f.filename,
              previousPath: typeof f.previous_filename === 'string' && f.previous_filename !== '' ? f.previous_filename : null,
              status: (typeof f.status === 'string' && STATUSES.has(f.status) ? f.status : 'changed') as ChangedFile['status'],
              patch: typeof f.patch === 'string' ? f.patch : null,
              additions: typeof f.additions === 'number' ? f.additions : 0,
              deletions: typeof f.deletions === 'number' ? f.deletions : 0,
            })
          }
          if (!Array.isArray(list) || list.length < PAGE) return { files, more: false }
        }
        return { files, more: true }
      }),

    ownComments,

    writeFindings: (number, headSha, said, findings) =>
      guarded('review', async () => {
        const written = new Map<string, WrittenHow>()
        const there = findings.some((f) => f.place) ? await ownComments(number) : new Map<string, OwnComment>()
        const todo: FindingToWrite[] = []
        for (const f of findings) {
          const comment = there.get(f.id)
          if (comment) written.set(f.id, { how: 'line', commentId: comment.commentId })
          else if (f.place) todo.push(f)
          else written.set(f.id, { how: 'summary', commentId: null })
        }
        if (todo.length === 0) return written
        try {
          const review = await call<{ id: number }>('review', 'POST', `${repo}/pulls/${number}/reviews`, { json: { commit_id: headSha, event: 'COMMENT', body: said, comments: todo.map(lineOf) } })
          // all of them stand there now, whatever happens to the question for their numbers
          for (const f of todo) written.set(f.id, { how: 'line', commentId: null })
          const comments = await call<Array<{ id: number; body?: string }>>('review_comments', 'GET', `${repo}/pulls/${number}/reviews/${review.id}/comments`, { query: { per_page: PAGE } }).catch(() => [])
          for (const c of comments) {
            const id = findingIn(c.body)
            if (id && written.has(id)) written.set(id, { how: 'line', commentId: c.id })
          }
          return written
        } catch (err) {
          if (!isRefusedLine(err)) throw err
        }
        // one line is not in the difference any more: each comment goes alone, so that the others stand all the same
        for (const f of todo) written.set(f.id, await writeOne(number, headSha, f))
        return written
      }),

    markSolved: (_number, comment, body) =>
      guarded('solved', async () => {
        await call('solved', 'PATCH', `${repo}/pulls/comments/${comment.commentId}`, { json: { body } }).catch((err: unknown) => {
          // somebody deleted it: there is nothing left to say
          if (!(err instanceof GitHubNotFoundError)) throw err
        })
        await setConversation(comment, true)
      }),

    setConversation: (_number, comment, closed) => guarded(closed ? 'resolve' : 'unresolve', () => setConversation(comment, closed)),

    readComment: (_number, commentId) =>
      guarded('comment_read', async () => {
        try {
          const c = await call<{ body?: unknown; in_reply_to_id?: unknown; user?: { login?: unknown; id?: unknown; type?: unknown } | null }>('comment_read', 'GET', `${repo}/pulls/comments/${commentId}`)
          const { user } = c
          return {
            body: typeof c.body === 'string' ? c.body : '',
            conversation: typeof c.in_reply_to_id === 'number' ? c.in_reply_to_id : null,
            writer: user && user.type === 'User' && typeof user.login === 'string' && typeof user.id === 'number' ? { login: user.login, accountId: String(user.id) } : null,
            // our App is always a program there
            isOurs: user?.type !== 'User',
          }
        } catch (err) {
          if (err instanceof GitHubNotFoundError) return null
          throw err
        }
      }),

    mayWrite: ({ login }) =>
      guarded('permission', async () => {
        try {
          return mayWrite(await call<unknown>('permission', 'GET', `${repo}/collaborators/${encodeURIComponent(login)}/permission`))
        } catch (err) {
          // nobody whom GitHub knows
          if (err instanceof GitHubNotFoundError) return false
          throw err
        }
      }),

    markSeen: (_number, commentId) =>
      guarded('seen', async () => {
        await call('seen', 'POST', `${repo}/pulls/comments/${commentId}/reactions`, { json: { content: 'eyes' } }).catch((err: unknown) => {
          // it says nothing that the answer does not say
          if (err instanceof GitHubRateLimitError) throw err
        })
      }),

    answer: (number, conversation, answerId, mark, body) =>
      guarded('answer', async () => {
        try {
          if (answerId !== null) {
            await call('answer_update', 'PATCH', `${repo}/pulls/comments/${answerId}`, { json: { body } })
            return answerId
          }
          const bot = await o.botLogin()
          for (let page = 1; page <= ANSWER_PAGES; page++) {
            const list = await call<Array<{ id: number; body?: string | null; in_reply_to_id?: number; user?: { login?: string } | null }>>('answer_find', 'GET', `${repo}/pulls/${number}/comments`, { query: { sort: 'created', direction: 'desc', per_page: PAGE, page } })
            const ours = list.find((c) => c.in_reply_to_id === conversation && c.body?.includes(GITHUB_WORDS.hidden(mark)) && sameLogin(c.user?.login, bot))
            if (ours) {
              await call('answer_update', 'PATCH', `${repo}/pulls/comments/${ours.id}`, { json: { body } })
              return ours.id
            }
            if (list.length < PAGE) break
          }
          return (await call<{ id: number }>('answer_create', 'POST', `${repo}/pulls/${number}/comments/${conversation}/replies`, { json: { body } })).id
        } catch (err) {
          if (err instanceof GitHubNotFoundError) return null
          throw err
        }
      }),

    writeSummary: (number, commentId, body) =>
      guarded('summary', async () => {
        if (commentId !== null) {
          try {
            await call('summary_update', 'PATCH', `${repo}/issues/comments/${commentId}`, { json: { body } })
            return commentId
          } catch (err) {
            // a person deleted it: it is written again
            if (!(err instanceof GitHubNotFoundError)) throw err
          }
        }
        const bot = await o.botLogin()
        for (let page = 1; page <= COMMENT_PAGES; page++) {
          const list = await call<Array<{ id: number; body?: string | null; user?: { login?: string } | null }>>('summary_find', 'GET', `${repo}/issues/${number}/comments`, { query: { per_page: PAGE, page } })
          const ours = list.find((c) => c.body?.startsWith(GITHUB_WORDS.hidden(SUMMARY_MARK)) && sameLogin(c.user?.login, bot))
          if (ours) {
            await call('summary_update', 'PATCH', `${repo}/issues/comments/${ours.id}`, { json: { body } })
            return ours.id
          }
          if (list.length < PAGE) break
        }
        return (await call<{ id: number }>('summary_create', 'POST', `${repo}/issues/${number}/comments`, { json: { body } })).id
      }),

    showCheck: ({ headSha }, checkId, state, link) =>
      guarded('check', async () => {
        const at = new Date().toISOString()
        const json = {
          status: state.status,
          ...(state.status === 'completed' ? { conclusion: state.conclusion ?? 'neutral', completed_at: at } : {}),
          ...(state.title ? { output: { title: state.title, summary: state.summary ?? '' } } : {}),
          details_url: link.url,
        }
        const known = checkId ?? (await checkRunThere((path, query) => call('check_find', 'GET', `${repo}${path}`, { query }), { headSha, name: REVIEW_CHECK_NAME, externalId: link.externalId }))
        if (known !== null) {
          await call('check_update', 'PATCH', `${repo}/check-runs/${known}`, { json })
          return known
        }
        return (await call<{ id: number }>('check_create', 'POST', `${repo}/check-runs`, { json: { name: REVIEW_CHECK_NAME, head_sha: headSha, external_id: link.externalId, ...json } })).id
      }),
  }
}
