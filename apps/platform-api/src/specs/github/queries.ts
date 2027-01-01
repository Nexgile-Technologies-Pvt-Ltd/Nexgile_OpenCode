/**
 * GitHub's pull request reads of SPC-12 (step 3 and 9; the other hosts' are in `../repo-sync`, `followed-request.ts`): one GraphQL query for one pull request and one for a page of a
 * repository's pull requests (backfill and re-scan), with an installation token from PLT-05. The result is mapped to
 * the desktop's `PrView` and summarised by `summarizePr` (`@nexgile/shared/threads/pr-watch`), so the cloud and the
 * desktop give a pull request the same state, checks and review words.
 *
 * `queries.test.ts` validates both queries against OPS-01's fake GitHub schema (`infra/dev/fake-github/schema.graphql`),
 * so a field the fake does not serve fails in CI, not at run time.
 */
import type { PullRequestHost } from '@nexgile/platform-client'
import type { PrCheck, PrView } from '@nexgile/shared/threads/pr-watch'
import { summarizePr } from '@nexgile/shared/threads/pr-watch'
import { GitHubRateLimitError, GitHubRequestError, type GitHubClient } from '../../modules/git/github/client.ts'
import type { FollowedRequest } from '../repo-sync/followed-request.ts'
import type { PullRequestState } from './status-rules.ts'

/** Pull requests of one page of a list read; GitHub allows 100, and each carries up to 100 checks. */
export const PULL_REQUESTS_PAGE = 50
/** Checks read per pull request (the head commit's rollup). */
export const CHECKS_PER_PULL_REQUEST = 100

const FIELDS = `fragment SpecPullRequestFields on PullRequest {
  number
  title
  body
  url
  state
  isDraft
  merged
  mergedAt
  updatedAt
  headRefName
  author { login }
  reviewDecision
  mergeable
  mergeStateStatus
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          contexts(first: ${CHECKS_PER_PULL_REQUEST}) {
            nodes {
              __typename
              ... on CheckRun { name status conclusion detailsUrl startedAt }
              ... on StatusContext { context state targetUrl }
            }
          }
        }
      }
    }
  }
}`

/** One pull request by number. */
export const PULL_REQUEST_QUERY = `query SpecPullRequest($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ...SpecPullRequestFields }
  }
}
${FIELDS}`

/** A page of a repository's pull requests in some states, most recently updated first. */
export const PULL_REQUESTS_QUERY = `query SpecPullRequests($owner: String!, $name: String!, $states: [PullRequestState!], $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { ...SpecPullRequestFields }
    }
  }
}
${FIELDS}`

type CheckNode = { __typename: 'CheckRun'; name: string; status: string; conclusion: string | null; detailsUrl: string | null; startedAt?: string | null } | { __typename: 'StatusContext'; context: string; state: string; targetUrl: string | null }

/** A pull request as the queries above select it. */
export interface PullRequestNode {
  number: number
  title: string
  body: string
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  merged: boolean
  mergedAt: string | null
  updatedAt: string
  headRefName: string
  author: { login: string } | null
  reviewDecision: string | null
  mergeable: string
  mergeStateStatus: string
  commits: { nodes: ({ commit: { statusCheckRollup: { contexts: { nodes: (CheckNode | null)[] | null } } | null } } | null)[] | null }
}

/** What a pull request link keeps in `work_item_links.ref` (SPC-10's fields and SPC-12's). */
export interface PullRequestRefData {
  /** Its host; absent for GitHub. */
  provider?: Exclude<PullRequestHost, 'github'>
  repo: string
  number: number
  url: string
  title: string | null
  state: PullRequestState | null
  checks: 'none' | 'pending' | 'passing' | 'failing' | null
  review: 'none' | 'review_required' | 'changes_requested' | 'approved' | null
  headRef: string | null
  author: string | null
  /** Its last change; null where the host does not say it (Azure DevOps, of an open one). */
  updatedAt: string | null
  mergedAt: string | null
  /** The host stopped returning the pull request (or the installation or the connection went) at this time; the state above is the last one read. */
  staleSince: string | null
  /** It takes the item's change out of the code (`Revert "…"`); absent for one that does work. */
  takesBack?: true
}

/** The `gh pr view --json` shape the desktop summarises. */
export function toPrView(node: PullRequestNode): PrView {
  const contexts = node.commits.nodes?.at(-1)?.commit.statusCheckRollup?.contexts.nodes ?? []
  const checks: PrCheck[] = []
  for (const c of contexts) {
    if (!c) continue
    if (c.__typename === 'CheckRun') checks.push({ __typename: c.__typename, name: c.name, status: c.status, conclusion: c.conclusion, detailsUrl: c.detailsUrl, startedAt: c.startedAt })
    else checks.push({ __typename: c.__typename, context: c.context, state: c.state, targetUrl: c.targetUrl })
  }
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    state: node.state,
    isDraft: node.isDraft,
    mergeable: node.mergeable,
    mergeStateStatus: node.mergeStateStatus,
    reviewDecision: node.reviewDecision,
    statusCheckRollup: checks,
  }
}

/** GitHub's pull request in the shape that every host's has. */
export function followedOfNode(node: PullRequestNode): FollowedRequest {
  const { state, checks, review } = summarizePr(toPrView(node), { number: node.number, url: node.url, repo: '', state: 'open', checks: 'none', review: 'none', at: '' }, '')
  return { number: node.number, title: node.title, body: node.body, url: node.url, state, checks, review, headRef: node.headRefName, author: node.author?.login ?? null, updatedAt: node.updatedAt, mergedAt: node.mergedAt }
}

/** The link's `ref` for a pull request of `repo`, named as the repository's row names it. */
export function pullRequestRef(repo: { fullName: string; provider: PullRequestHost }, pr: FollowedRequest): PullRequestRefData {
  return {
    ...(repo.provider === 'github' ? {} : { provider: repo.provider }),
    repo: repo.fullName,
    number: pr.number,
    url: pr.url,
    title: pr.title.slice(0, 1024),
    state: pr.state,
    checks: pr.checks,
    review: pr.review,
    headRef: pr.headRef.slice(0, 255),
    author: pr.author?.slice(0, 100) ?? null,
    updatedAt: pr.updatedAt,
    mergedAt: pr.mergedAt,
    staleSince: null,
  }
}

/**
 * GitHub's GraphQL address for a REST base: `https://api.github.com` → `/graphql` there; GitHub Enterprise Server's
 * `https://<host>/api/v3` → `https://<host>/api/graphql`.
 */
export function graphqlUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, '')
  return /\/api\/v3$/.test(base) ? base.replace(/\/v3$/, '/graphql') : `${base}/graphql`
}

interface GraphQLAnswer<T> {
  data?: T | null
  errors?: { type?: string; message?: string; path?: unknown[] }[]
}

/** The repository's `owner` and `name` of `owner/name`. */
export function splitRepo(repo: string): { owner: string; name: string } {
  const at = repo.indexOf('/')
  return { owner: repo.slice(0, at), name: repo.slice(at + 1) }
}

/** The error with the field it is about: "Resource not accessible by integration" alone does not say which one GitHub refuses. */
const graphqlErrorText = (e: { type?: string; message?: string; path?: unknown[] }): string => `${e.message ?? e.type ?? 'unknown'}${e.path?.length ? ` (${e.path.join('.')})` : ''}`

/** Runs one query; GraphQL errors other than NOT_FOUND throw (RATE_LIMITED as a rate limit, the rest retryable). */
export async function graphql<T>(client: GitHubClient, endpoint: string, token: string, query: string, variables: Record<string, unknown>, rateLimitKey?: string): Promise<T | null> {
  const res = await client.request<GraphQLAnswer<T>>({ endpoint, method: 'POST', path: graphqlUrl(client.apiUrl), auth: { kind: 'token', token }, json: { query, variables }, ...(rateLimitKey ? { rateLimitKey } : {}) })
  const errors = res.data?.errors ?? []
  if (errors.some((e) => e.type === 'RATE_LIMITED')) {
    const reset = Number(res.headers.get('x-ratelimit-reset'))
    throw new GitHubRateLimitError(endpoint, res.status, 'GitHub GraphQL rate limit', Number.isFinite(reset) && reset > 0 ? reset * 1000 : Date.now() + 60_000)
  }
  const other = errors.filter((e) => e.type !== 'NOT_FOUND')
  if (other.length > 0) throw new GitHubRequestError(endpoint, res.status, `GitHub GraphQL error: ${other.map(graphqlErrorText).join('; ')}`, true)
  return res.data?.data ?? null
}

/** The pull request, or null when GitHub does not return it (no such repository or number, or no access). */
export async function readPullRequest(client: GitHubClient, token: string, repo: string, number: number, rateLimitKey?: string): Promise<PullRequestNode | null> {
  const data = await graphql<{ repository: { pullRequest: PullRequestNode | null } | null }>(client, 'specs.pr_sync.pull_request', token, PULL_REQUEST_QUERY, { ...splitRepo(repo), number }, rateLimitKey)
  return data?.repository?.pullRequest ?? null
}

/**
 * Up to `max` pull requests of `repo` in `states`, most recently updated first, page by page; `keep` stops the read at
 * the first pull request it refuses (the merged list stops at 30 days). Null when the repository is not returned.
 */
export async function listPullRequests(
  client: GitHubClient,
  token: string,
  repo: string,
  opts: { states: ('OPEN' | 'MERGED' | 'CLOSED')[]; max: number; keep?: (node: PullRequestNode) => boolean; rateLimitKey?: string; pageSize?: number },
): Promise<PullRequestNode[] | null> {
  const out: PullRequestNode[] = []
  let after: string | null = null
  for (;;) {
    type Page = { repository: { pullRequests: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (PullRequestNode | null)[] | null } } | null }
    const data: Page | null = await graphql<Page>(client, 'specs.pr_sync.pull_requests', token, PULL_REQUESTS_QUERY, { ...splitRepo(repo), states: opts.states, first: opts.pageSize ?? PULL_REQUESTS_PAGE, after }, opts.rateLimitKey)
    const page: NonNullable<Page['repository']>['pullRequests'] | undefined = data?.repository?.pullRequests
    if (!page) return out.length ? out : null
    for (const node of page.nodes ?? []) {
      if (!node) continue
      if (opts.keep && !opts.keep(node)) return out
      out.push(node)
      if (out.length >= opts.max) return out
    }
    if (!page.pageInfo.hasNextPage || !page.pageInfo.endCursor) return out
    after = page.pageInfo.endCursor
  }
}
