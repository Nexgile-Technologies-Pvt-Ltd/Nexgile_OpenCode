/**
 * A pull request of GitHub to read (PRQ-4), with an installation token of the App (`pull_request_read`: it reads and writes nothing).
 *
 * - The list of the open ones and one of them are GraphQL queries: one question tells the checks, the review and the size of fifty.
 *   `graphql.test.ts` checks both against the schema of the made-up GitHub.
 * - The changed files come from `GET /repos/{owner}/{repo}/pulls/{n}/files`, at most 3,000 in pages of 100
 *   (https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files). One that is too large has no `patch`.
 * - The commits come from the comparison of both ends, page by page, because the list of a pull request ends at 250
 *   (https://docs.github.com/en/rest/commits/commits#compare-two-commits).
 */
import type { PrCheck } from '@nexgile/shared/threads/pr-watch'
import { GitHubNotFoundError, type ComparedFileStatus, type GitHubClient } from '../../modules/git/github/client.ts'
import { graphql, splitRepo } from '../../specs/github/queries.ts'
import { whenOf } from '../../specs/repo-sync/followed-request.ts'
import type { RequestsOfHost } from './index.ts'
import { checkOf, fileOf, madeBy, personOf, summaryOf, type CommitToRead, type FileToRead, type HostReviewer, type OpenRequest, type RequestToRead } from '../../specs/repo-sync/request-to-read.ts'

export interface GitHubRequestsOptions {
  client: GitHubClient
  repository: string
  token: () => Promise<string>
  rateLimitKey?: string
}

/** GitHub allows 100; each brings its checks, so an answer stays small. */
export const OPEN_PAGE = 50
const ENDED_PAGE = 100
const FILES_PAGE = 100
const COMMITS_PAGE = 100
const STATUSES = new Set<string>(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'])

const PERSON = `__typename login ... on User { databaseId name } ... on Bot { databaseId }`
const FIELDS = `fragment PageFields on PullRequest {
  number title url state isDraft headRefName baseRefName headRefOid baseRefOid createdAt updatedAt mergedAt closedAt
  mergeCommit { oid }
  additions deletions changedFiles reviewDecision
  author { ${PERSON} }
  reviewRequests(first: 50) { nodes { requestedReviewer { __typename ... on User { databaseId login name } ... on Bot { databaseId login } ... on Team { slug name } } } }
  latestReviews(first: 50) { nodes { state author { ${PERSON} } } }
}`

export const OPEN_REQUESTS_QUERY = `query OpenRequests($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: [OPEN], first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { ...PageFields commits(last: 1) { totalCount nodes { commit { statusCheckRollup { state } } } } }
    }
  }
}
${FIELDS}`

export const REQUEST_QUERY = `query RequestToRead($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ...PageFields body
      commits(last: 1) { totalCount nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name status conclusion detailsUrl startedAt }
        ... on StatusContext { context state targetUrl }
      } } } } } }
    }
  }
}
${FIELDS}`

/** The numbers of those that were merged, or closed without that, and changed since a day; the ones that changed last first. */
export const ENDED_REQUESTS_QUERY = `query EndedRequests($owner: String!, $name: String!, $states: [PullRequestState!], $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number updatedAt mergedAt closedAt }
    }
  }
}`

interface EndedPage { repository: { pullRequests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{ number: number; updatedAt: string; mergedAt: string | null; closedAt: string | null } | null> | null } } | null }
interface PersonNode { __typename: string; login?: string; databaseId?: number | null; name?: string | null; slug?: string }
interface CheckNode { __typename: 'CheckRun' | 'StatusContext'; name?: string; status?: string; conclusion?: string | null; detailsUrl?: string | null; context?: string; state?: string; targetUrl?: string | null }
interface RequestNode {
  number: number; title: string; url: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; isDraft: boolean; headRefName: string; baseRefName: string; headRefOid: string; baseRefOid: string
  createdAt: string; updatedAt: string; mergedAt: string | null; closedAt: string | null; mergeCommit: { oid: string } | null; additions: number; deletions: number; changedFiles: number; reviewDecision: string | null
  author: PersonNode | null
  reviewRequests: { nodes: Array<{ requestedReviewer: PersonNode | null } | null> | null } | null
  latestReviews: { nodes: Array<{ state: string; author: PersonNode | null } | null> | null } | null
  commits: { totalCount: number; nodes: Array<{ commit: { statusCheckRollup: { state?: string; contexts?: { nodes: Array<CheckNode | null> | null } } | null } } | null> | null }
  body?: string
}

interface OpenList { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<RequestNode | null> | null }
interface OpenPage { repository: { pullRequests: OpenList } | null }

const isProgram = (p: PersonNode | null): boolean => p?.__typename === 'Bot' || /\[bot\]$/.test(p?.login ?? '')
/** GraphQL names a program without the ending that the REST API, its webhooks and every setting of ours give it: `updates` is `updates[bot]` there. */
const loginOf = (p: PersonNode) => (p.__typename === 'Bot' && p.login && !p.login.endsWith('[bot]') ? `${p.login}[bot]` : p.login)
const human = (p: PersonNode | null) => (p ? personOf(p.databaseId ?? null, loginOf(p), p.name, p.login) : null)
const REVIEWS: Readonly<Record<string, HostReviewer['state']>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented' }

/** Who was asked and who said something; whoever is asked again counts as asked. */
function reviewersOf(node: RequestNode): HostReviewer[] {
  const found = new Map<string, HostReviewer>()
  for (const review of node.latestReviews?.nodes ?? []) {
    const person = human(review?.author ?? null)
    const state = REVIEWS[review?.state ?? '']
    // our own review of the change (PRQ-1) is no person's
    if (person && state && !isProgram(review!.author)) found.set(person.login!.toLowerCase(), { ...person, state, isTeam: false })
  }
  for (const one of node.reviewRequests?.nodes ?? []) {
    const r = one?.requestedReviewer
    if (r?.__typename === 'Team') {
      if (r.slug) found.set(`team/${r.slug}`, { id: null, login: r.slug, name: r.name || r.slug, state: 'asked', isTeam: true })
      continue
    }
    const person = human(r ?? null)
    if (person?.login) found.set(person.login.toLowerCase(), { ...person, state: 'asked', isTeam: false })
  }
  return [...found.values()]
}

const reviewOf = (decision: string | null) => (decision === 'CHANGES_REQUESTED' || decision === 'REVIEW_REQUIRED' || decision === 'APPROVED' ? decision : null)

function requestOf(node: RequestNode): RequestToRead {
  const rollup = node.commits.nodes?.at(-1)?.commit.statusCheckRollup ?? null
  const checks: PrCheck[] = rollup?.contexts ? (rollup.contexts.nodes ?? []).flatMap((c) => (c ? [{ ...c }] : [])) : rollup?.state ? [{ __typename: 'StatusContext', context: 'checks', state: rollup.state }] : []
  return {
    number: node.number, title: node.title, url: node.url, headRef: node.headRefName, baseRef: node.baseRefName, headSha: node.headRefOid, baseSha: node.baseRefOid,
    ...summaryOf(node.state === 'OPEN' ? 'open' : node.state === 'MERGED' ? 'merged' : 'closed', node.isDraft, checks, reviewOf(node.reviewDecision)),
    author: human(node.author), isByProgram: isProgram(node.author),
    openedAt: whenOf(node.createdAt)?.toISOString() ?? null, changedAt: whenOf(node.updatedAt)?.toISOString() ?? null, mergedAt: whenOf(node.mergedAt)?.toISOString() ?? null,
    closedAt: node.state === 'CLOSED' ? (whenOf(node.closedAt)?.toISOString() ?? null) : null, mergeCommit: node.state === 'MERGED' ? (node.mergeCommit?.oid ?? null) : null,
    body: node.body ?? '', checks: checks.map(checkOf), reviewers: reviewersOf(node), approvalsMissing: null,
    additions: node.additions, deletions: node.deletions, files: node.changedFiles, commits: node.commits.totalCount,
  }
}

/** One of the list; `whole`: all that the page's list shows is known already, and nothing more has to be asked. */
export type ListedRequest = OpenRequest & { whole?: RequestToRead }

export function gitHubRequests(o: GitHubRequestsOptions): RequestsOfHost {
  const at = splitRepo(o.repository)
  const repo = `/repos/${encodeURIComponent(at.owner)}/${encodeURIComponent(at.name)}`
  const get = async <T>(op: string, path: string, query: Record<string, string | number>): Promise<T> =>
    (await o.client.request<T>({ endpoint: `pull_requests.${op}`, path, auth: { kind: 'token', token: await o.token() }, query, ...(o.rateLimitKey ? { rateLimitKey: o.rateLimitKey } : {}) })).data
  const read = async (number: number): Promise<RequestNode | null> =>
    (await graphql<{ repository: { pullRequest: RequestNode | null } | null }>(o.client, 'pull_requests.get', await o.token(), REQUEST_QUERY, { ...at, number }, o.rateLimitKey))?.repository?.pullRequest ?? null

  return {
    async openRequests(max) {
      const items: ListedRequest[] = []
      let after: string | null = null
      for (;;) {
        const page: OpenPage | null = await graphql<OpenPage>(o.client, 'pull_requests.list', await o.token(), OPEN_REQUESTS_QUERY, { ...at, first: OPEN_PAGE, after }, o.rateLimitKey)
        const list: OpenList | undefined = page?.repository?.pullRequests
        if (!list) throw new GitHubNotFoundError('pull_requests.list', 404, 'GitHub does not show the repository.')
        for (const node of list.nodes ?? []) {
          if (!node) continue
          const whole = requestOf(node)
          items.push({ ...whole, state: whole.state === 'draft' ? 'draft' : 'open', whole })
        }
        after = list.pageInfo.endCursor
        if (!list.pageInfo.hasNextPage || !after) return { items: items.slice(0, max), isMore: items.length > max }
        if (items.length >= max) return { items: items.slice(0, max), isMore: true }
      }
    },
    async endedRequests(state, since, max) {
      const numbers: number[] = []
      for (let after: string | null = null; ; ) {
        const page: EndedPage | null = await graphql<EndedPage>(o.client, 'pull_requests.ended', await o.token(), ENDED_REQUESTS_QUERY, { ...at, states: [state.toUpperCase()], first: ENDED_PAGE, after }, o.rateLimitKey)
        const list: NonNullable<EndedPage['repository']>['pullRequests'] | undefined = page?.repository?.pullRequests
        if (!list) throw new GitHubNotFoundError('pull_requests.ended', 404, 'GitHub does not show the repository.')
        for (const node of list.nodes ?? []) {
          if (!node) continue
          // it was ended before it changed last, so nothing after this one was ended since
          if (Date.parse(node.updatedAt) < since.getTime()) return { numbers: numbers.slice(0, max), isMore: numbers.length > max }
          if (Date.parse((state === 'merged' ? node.mergedAt : node.closedAt) ?? '') >= since.getTime()) numbers.push(node.number)
        }
        after = list.pageInfo.endCursor
        if (numbers.length > max || !list.pageInfo.hasNextPage || !after) return { numbers: numbers.slice(0, max), isMore: numbers.length > max }
      }
    },
    async requestToRead(number) {
      const node = await read(number)
      return node && requestOf(node)
    },
    async commitsToRead(number, max) {
      const node = await read(number)
      if (!node) return { commits: [], isMore: false }
      const commits: CommitToRead[] = []
      type Page = { commits?: Array<{ sha: string; commit?: { message?: string; author?: { name?: string; date?: string } | null }; author?: { login?: string } | null }> }
      for (let page = 1; ; page++) {
        const { commits: found = [] } = await get<Page>('commits', `${repo}/compare/${node.baseRefOid}...${node.headRefOid}`, { per_page: COMMITS_PAGE, page })
        for (const c of found) commits.push({ sha: c.sha, title: (c.commit?.message ?? '').split('\n')[0]!, author: c.commit?.author?.name ?? c.author?.login ?? null, at: whenOf(c.commit?.author?.date)?.toISOString() ?? null, ...madeBy(c.commit?.message) })
        if (found.length < COMMITS_PAGE || commits.length > max) return { commits: commits.slice(0, max), isMore: commits.length > max }
      }
    },
    async filesToRead(number, max) {
      const files: FileToRead[] = []
      type Entry = { sha?: string | null; filename: string; previous_filename?: string; status: string; additions: number; deletions: number; patch?: string }
      for (let page = 1; ; page++) {
        const found = await get<Entry[]>('files', `${repo}/pulls/${number}/files`, { per_page: FILES_PAGE, page })
        for (const f of found) {
          const status = (STATUSES.has(f.status) ? f.status : 'changed') as ComparedFileStatus
          files.push({ ...fileOf({ path: f.filename, previousPath: f.previous_filename ?? null, status, additions: f.additions, deletions: f.deletions, patch: f.patch ?? null }, true), ...(f.sha ? { blob: f.sha } : {}) })
        }
        if (found.length < FILES_PAGE || files.length > max) return { files: files.slice(0, max), isMore: files.length > max }
      }
    },
  }
}
