/**
 * GitHub (PRQ-5). Its API (https://docs.github.com/en/rest/pulls/reviews, https://docs.github.com/en/rest/pulls/comments,
 * https://docs.github.com/en/rest/pulls/pulls), read 2026-12-31.
 *
 * - A review is one request with its text, its decision and all comments beside lines: it is there as a whole, or not at all (422 when one line is not in the
 *   difference), and it makes one notification. Nobody can approve their own pull request there.
 * - An answer in a conversation is no part of a review: each is a request of its own, after the review.
 * - `line` of a comment is where it stands now; null: its lines are gone.
 * - Which conversations are solved only GraphQL says. Without it they are shown as open.
 * - A branch can have a merge queue and rules of its own (#2305, `@nexgile/shared/threads/pr-holds`): nobody merges past the queue from here, also not who
 *   may at GitHub, and only the ways that its rules let through are offered.
 */
import { ENQUEUE, githubRulesOf, githubRulesQuery, baseOfRules, KNOWS_NO_QUEUE, type GitHubRules } from '@nexgile/shared/threads/pr-holds'
import type { GitHubClient } from '../../modules/git/github/client.ts'
import { graphqlUrl } from '../../specs/github/queries.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { HeadMoved, HostRefused, list, obj, taken, takenPart, text, timeOf, whole, wordsOf, type CommentToSend, type HostComment, type HostConversation, type HostTalk, type HostVoice, type MergeWay, type Obj, type Say } from './host.ts'

const NAME = 'GitHub'
const PAGE = 100
const PAGES = 20
const EVENTS = { comment: 'COMMENT', approve: 'APPROVE', ask_for_changes: 'REQUEST_CHANGES' } as const

const SOLVED = `query SolvedConversations($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { isResolved comments(first: 1) { nodes { databaseId } } } }
    }
  }
}`

/** The first comments of the conversations that somebody closed. */
export async function solvedAtGitHub(client: GitHubClient, repository: string, token: () => Promise<string>, number: number): Promise<Set<number>> {
  const [owner = '', name = ''] = repository.split('/')
  const solved = new Set<number>()
  let after: string | null = null
  for (let page = 0; page < 10; page++) {
    const { data }: { data: unknown } = await client.request<unknown>({ endpoint: 'pull_requests.solved', method: 'POST', path: graphqlUrl(client.apiUrl), auth: { kind: 'token', token: await token() }, json: { query: SOLVED, variables: { owner, name, number, after } } })
    const threads = obj(obj(obj(obj(obj(data).data).repository).pullRequest).reviewThreads)
    for (const t of list(threads.nodes)) {
      const id = whole(list(obj(t.comments).nodes)[0]?.databaseId)
      if (t.isResolved === true && id !== null) solved.add(id)
    }
    const next = obj(threads.pageInfo)
    after = text(next.endCursor)
    if (next.hasNextPage !== true || after === null) break
  }
  return solved
}

const VERDICTS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested' } as const

function commentOf(c: Obj): HostComment {
  const by = obj(c.user)
  return {
    id: String(whole(c.id)), author: personOf(by.id, by.login), isProgram: by.type === 'Bot', body: text(c.body) ?? '', at: timeOf(c.created_at ?? c.submitted_at), url: text(c.html_url),
    verdict: VERDICTS[c.state as keyof typeof VERDICTS] ?? null,
  }
}

export function besideAtGitHub(comments: readonly Obj[], solved: ReadonlySet<number>): HostConversation[] {
  const talks = new Map<number, HostConversation>()
  for (const c of comments) {
    const id = whole(c.id)
    if (id === null) continue
    const above = whole(c.in_reply_to_id)
    const talk = above === null ? undefined : talks.get(above)
    if (talk) {
      talk.comments.push(commentOf(c))
      continue
    }
    const [path, line, start] = [text(c.path), whole(c.line), whole(c.start_line)]
    const side = c.side === 'LEFT' ? 'old' : 'new'
    const isAtFile = c.subject_type === 'file'
    talks.set(above ?? id, {
      key: String(above ?? id), path, isSolved: solved.has(id), isOutdated: !isAtFile && line === null,
      // from a line of before to one of now: the last one says where it stands
      spot: path && line !== null && !isAtFile ? { path, side, from: start !== null && (c.start_side ?? c.side) === c.side ? Math.min(start, line) : line, to: line } : null,
      comments: [commentOf(c)],
    })
  }
  return [...talks.values()]
}

/** What GraphQL answers, and what it says went wrong. A part that somebody may not see is missing in an answer that has the rest. */
async function graph(say: Say, op: string, query: string, variables: Obj): Promise<{ body: Obj; wrong: string }> {
  const body = obj(taken(await say(op, { method: 'POST', path: '', isGraphQl: true, json: { query, variables } }), NAME).body)
  return { body, wrong: list(body.errors).flatMap((e) => text(e.message) ?? []).join(' ') }
}

/** The queue and the rules of the branch that it goes into; null: GitHub does not say. */
async function rulesAt(say: Say, repository: string, number: number): Promise<GitHubRules | null> {
  const [owner = '', name = ''] = repository.split('/')
  let { body, wrong } = await graph(say, 'rules', githubRulesQuery(true), { owner, name, number })
  if (!body.data && KNOWS_NO_QUEUE.test(wrong)) ({ body, wrong } = await graph(say, 'rules', githubRulesQuery(false), { owner, name, number }))
  const base = baseOfRules(body)
  if (base === undefined) return null
  const sets = await say('branch_rules', { path: `/rules/branches/${base.split('/').map(encodeURIComponent).join('/')}?per_page=100` })
  return githubRulesOf(body, sets.status === 200 ? sets.body : [])
}

/** `solved`: asks GraphQL; `says` may read, `settings` may also see how a repository lets people merge. */
export function gitHubTalk(o: { repository: string; says: Say; settings: Say; solved: (number: number) => Promise<ReadonlySet<number>> }): HostTalk {
  const all = async (op: string, path: string): Promise<{ items: Obj[]; isMore: boolean }> => {
    const items: Obj[] = []
    for (let page = 1; page <= PAGES; page++) {
      const found = list(taken(await o.says(op, { path: `${path}?per_page=${PAGE}&page=${page}` }), NAME).body)
      items.push(...found)
      if (found.length < PAGE) return { items, isMore: false }
    }
    return { items, isMore: true }
  }
  return {
    async conversations(number) {
      const [beside, below, reviews, solved] = await Promise.all([
        all('comments', `/pulls/${number}/comments`), all('talk', `/issues/${number}/comments`), all('reviews', `/pulls/${number}/reviews`), o.solved(number).catch(() => new Set<number>()),
      ])
      const said = [...below.items, ...reviews.items.filter((r) => r.state !== 'PENDING' && (text(r.body) !== null || String(r.state) in VERDICTS))]
      const general = said.map((c): HostConversation => ({ key: null, path: null, spot: null, isOutdated: false, isSolved: false, comments: [commentOf(c)] }))
      return { conversations: [...besideAtGitHub(beside.items, solved), ...general], isMore: beside.isMore || below.isMore || reviews.isMore }
    },
    async ways(number) {
      const [repository, rules] = await Promise.all([o.settings('settings', { path: '' }).then((said) => obj(taken(said, NAME).body)), rulesAt(o.settings, o.repository, number).catch(() => null)])
      if (rules?.queue) return ['queue']
      const ways: MergeWay[] = (['merge', 'squash', 'rebase'] as const).filter((way) => repository[way === 'merge' ? 'allow_merge_commit' : `allow_${way}_merge`] !== false && rules?.methods?.includes(way) !== false)
      return ways
    },
  }
}

const lineOf = ({ spot, body }: CommentToSend): Obj => {
  const side = spot!.side === 'new' ? 'RIGHT' : 'LEFT'
  return { path: spot!.path, body, line: spot!.to, side, ...(spot!.from === spot!.to ? {} : { start_line: spot!.from, start_side: side }) }
}

export function gitHubVoice(say: Say, repository: string): HostVoice {
  return {
    async send({ number, head, decision, body, comments }, notes) {
      const beside = comments.filter((c) => c.replyTo === null)
      if (beside.length > 0 || body !== '' || decision !== 'comment') {
        const parts = { comments: beside.map((c) => c.id), body: body !== '' }
        await notes.tries(parts)
        const send = (words: string) => say('review', { method: 'POST', path: `/pulls/${number}/reviews`, json: { commit_id: head, event: EVENTS[decision], ...(words === '' ? {} : { body: words }), ...(beside.length > 0 ? { comments: beside.map(lineOf) } : {}) } })
        let said = await send(body)
        // its documents ask for a text with every review that does not approve; it takes most of them without one
        if (said.status === 422 && body === '' && beside.length > 0 && /\bblank\b/i.test(said.words)) said = await send(beside.length === 1 ? 'A comment beside the lines.' : `${beside.length} comments beside the lines.`)
        // it names no single comment, but says so when it is about the decision
        const isDecision = decision !== 'comment' && (beside.length === 0 || /\b(?:approve|request changes)\b/i.test(said.words))
        takenPart(said, NAME, isDecision ? 'decision' : beside.length > 0 ? 'comment' : 'body', !isDecision && beside.length === 1 ? beside[0]!.id : null)
        await notes.stands(parts)
      }
      for (const { id, replyTo, body: answer } of comments) {
        if (replyTo === null) continue
        await notes.tries({ comments: [id], body: false })
        takenPart(await say('reply', { method: 'POST', path: `/pulls/${number}/comments/${encodeURIComponent(replyTo)}/replies`, json: { body: answer } }), NAME, 'comment', id)
        await notes.stands({ comments: [id], body: false })
      }
    },

    async merge(number, head, way) {
      const rules = await rulesAt(say, repository, number).catch((err: unknown) => {
        if (way === 'queue') throw err
        return null
      })
      if (rules?.queue) {
        // pressed twice
        if (rules.queue.isIn) return 'asked'
        const { wrong } = await graph(say, 'enqueue', ENQUEUE, { input: { pullRequestId: rules.id, expectedHeadOid: head } })
        if (/\bhead\b.*\b(?:modified|changed|match)/i.test(wrong)) throw new HeadMoved(wrong)
        if (wrong) throw new HostRefused('words', wrong)
        return 'asked'
      }
      if (way === 'queue') throw new HostRefused('words', 'This branch has no merge queue any more.')
      const said = await say('merge', { method: 'PUT', path: `/pulls/${number}/merge`, json: { sha: head, merge_method: way } })
      if (said.status === 409) throw new HeadMoved(wordsOf(said, NAME))
      if (obj(taken(said, NAME).body).merged !== true) throw new HostRefused('words', 'GitHub did not say that it merged the pull request.')
      return 'merged'
    },
  }
}
