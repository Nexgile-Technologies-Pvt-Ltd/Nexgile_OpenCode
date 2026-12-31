/**
 * DOR-9: a comment of a pull request at its code host, for a command: read, marked as seen, and answered in one comment that changes. What the automatic
 * review does with comments (review/host.ts) holds here too; GitHub's two other kinds of comments are added.
 *
 * GitHub has three kinds, each with numbers of its own:
 *
 * - `line`: beside the code. An answer stands in its conversation (review/github-host.ts).
 * - `talk`: below the pull request, which is a comment of an issue (https://docs.github.com/en/rest/issues/comments). It has no conversations, so the answer
 *   is a comment of its own.
 * - `review`: the text of a review (https://docs.github.com/en/rest/pulls/reviews). GitHub's REST has no reaction for one, only GraphQL
 *   (https://docs.github.com/en/graphql/reference/mutations#addreaction). The answer stands below the pull request.
 *
 * GitLab, Azure DevOps and Bitbucket have one kind, in conversations, and the answer stands below the comment that asked.
 */
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError, type GitHubClient } from '../../modules/git/github/client.ts'
import type { ReviewEnv } from '../../review/env.ts'
import { gitHubTrouble } from '../../review/github-host.ts'
import { sameAccount, type HostComment, type ReviewHost } from '../../review/host.ts'
import { hostOf } from '../../review/hosts.ts'
import type { HostWords } from '../../review/hosts/words.ts'
import { graphqlUrl } from '../../specs/github/queries.ts'
import type { CommandRepository, CommentPlace } from './store.ts'

export interface CommentAt {
  number: number
  place: CommentPlace
  commentId: number
}

export interface CommandHost extends Pick<ReviewHost, 'readPullRequest' | 'mayWrite'> {
  words: HostWords
  /** The comment as it is now; null: there is none any more, or it belongs to another pull request. */
  read(at: CommentAt): Promise<HostComment | null>
  /** Shows its writer that it was seen. A host without a sign for it, or that refuses it, does nothing. */
  seen(at: CommentAt): Promise<void>
  /** Our one answer, made or changed; `mark` stands in it, by which it is found again. Null: it was deleted, or its conversation. */
  answer(at: CommentAt, conversation: number | null, answerId: number | null, mark: string, body: string): Promise<number | null>
}

/** Null: nothing can be read or written there from this service. */
export function commandHostOf(env: Pick<ReviewEnv, 'github' | 'connected' | 'db' | 'now' | 'logger'>, orgId: string, repository: CommandRepository): CommandHost | null {
  const review = hostOf(env, orgId, repository)
  if (!review) return null
  const inTalks: CommandHost = {
    words: review.words,
    readPullRequest: (number) => review.readPullRequest(number),
    mayWrite: (writer) => review.mayWrite(writer),
    read: ({ number, commentId }) => review.readComment(number, commentId),
    seen: ({ number, commentId }) => review.markSeen(number, commentId),
    answer: ({ number, commentId }, conversation, answerId, mark, body) => review.answer(number, conversation ?? commentId, answerId, mark, body),
  }
  const { client, tokens, botLogin } = env.github
  if (repository.provider !== 'github' || !tokens) return inTalks
  const below = gitHubBelow({
    client, repository: repository.fullName, botLogin, words: review.words,
    token: async () => (await tokens.installationToken({ orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissionSet: 'review', purpose: 'platform' })).token,
  })
  return {
    ...inTalks,
    read: (at) => (at.place === 'line' ? inTalks : below).read(at),
    seen: (at) => (at.place === 'line' ? inTalks : below).seen(at),
    answer: (at, ...rest) => (at.place === 'line' ? inTalks : below).answer(at, ...rest),
  }
}

const PAGE = 100
/** Our answer is looked for among the comments of the last day: it was written minutes ago, if at all. */
const ANSWER_PAGES = 3
const ANSWER_AGE_MS = 86_400_000
const EYES = `mutation SeenByNexgile($subjectId: ID!) {
  addReaction(input: { subjectId: $subjectId, content: EYES }) { reaction { content } }
}`

interface GitHubComment {
  id?: unknown
  node_id?: unknown
  body?: unknown
  issue_url?: unknown
  user?: { login?: unknown; id?: unknown; type?: unknown } | null
}

/** GitHub's comments below a pull request, and the texts of its reviews. */
export function gitHubBelow(o: { client: GitHubClient; repository: string; words: HostWords; token(): Promise<string>; botLogin(): Promise<string | null> }): Pick<CommandHost, 'read' | 'seen' | 'answer'> {
  const repo = `/repos/${o.repository.split('/').map(encodeURIComponent).join('/')}`
  const call = async <T>(op: string, method: 'GET' | 'POST' | 'PATCH', path: string, more: { json?: unknown; query?: Record<string, string | number> } = {}): Promise<T> =>
    (await o.client.request<T>({ endpoint: `commands.${op}`, method, path, auth: { kind: 'token', token: await o.token() }, ...more })).data
  /** Null for what is not there. */
  const guarded = async <T>(op: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw gitHubTrouble(op, err)
    }
  }
  const raw = async ({ number, place, commentId }: CommentAt): Promise<GitHubComment | null> => {
    const c = await call<GitHubComment>('comment', 'GET', place === 'talk' ? `${repo}/issues/comments/${commentId}` : `${repo}/pulls/${number}/reviews/${commentId}`)
    // a comment's address says nothing of its pull request
    return place === 'talk' && !String(c.issue_url).endsWith(`/issues/${number}`) ? null : c
  }
  return {
    read: (at) =>
      guarded('comment', async () => {
        const c = await raw(at)
        if (!c) return null
        const { user } = c
        const isPerson = user?.type === 'User' && typeof user.login === 'string' && typeof user.id === 'number'
        return {
          body: typeof c.body === 'string' ? c.body : '', conversation: null,
          writer: isPerson ? { login: user.login as string, accountId: String(user.id) } : null,
          // our App is always a program there
          isOurs: user?.type !== 'User',
        }
      }),

    seen: async (at) => {
      await guarded('seen', async () => {
        try {
          if (at.place === 'talk') {
            await call('seen', 'POST', `${repo}/issues/comments/${at.commentId}/reactions`, { json: { content: 'eyes' } })
            return
          }
          const id = (await raw(at))?.node_id
          if (typeof id === 'string') await o.client.request({ endpoint: 'commands.seen', method: 'POST', path: graphqlUrl(o.client.apiUrl), auth: { kind: 'token', token: await o.token() }, json: { query: EYES, variables: { subjectId: id } } })
        } catch (err) {
          // it says nothing that the answer does not say
          if (err instanceof GitHubRateLimitError || !(err instanceof GitHubError)) throw err
        }
      })
    },

    answer: ({ number }, _conversation, answerId, mark, body) =>
      guarded('answer', async () => {
        const change = (id: number) => call('answer_update', 'PATCH', `${repo}/issues/comments/${id}`, { json: { body } })
        if (answerId !== null) {
          await change(answerId)
          return answerId
        }
        const bot = await o.botLogin()
        for (let page = 1; page <= ANSWER_PAGES; page++) {
          const list = await call<Array<{ id: number; body?: string | null; user?: { login?: string } | null }>>('answer_find', 'GET', `${repo}/issues/${number}/comments`, { query: { per_page: PAGE, page, since: new Date(Date.now() - ANSWER_AGE_MS).toISOString() } })
          const ours = list.find((c) => c.body?.includes(o.words.hidden(mark)) && (bot === null || sameAccount({ login: c.user?.login ?? null, accountId: null }, { login: bot, accountId: null })))
          if (ours) {
            await change(ours.id)
            return ours.id
          }
          if (list.length < PAGE) break
        }
        return (await call<{ id: number }>('answer_create', 'POST', `${repo}/issues/${number}/comments`, { json: { body } })).id
      }),
  }
}

