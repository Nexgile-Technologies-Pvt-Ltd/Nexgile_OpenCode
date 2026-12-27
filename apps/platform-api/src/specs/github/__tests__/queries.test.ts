/**
 * SPC-12 step 9: the pull request queries are valid against OPS-01's fake GitHub schema (so a field the fake does not
 * serve fails here, not at run time), map to the desktop's PR words, and read the fake's pull requests as the
 * `_dev/pulls` routes change them.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSchema, parse, validate } from 'graphql'
import { GitHubClient, GitHubRateLimitError, GitHubRequestError } from '../../../modules/git/github/client.ts'
import { permissionsOf } from '../../../modules/git/github/permission-sets.ts'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { PULL_REQUESTS_QUERY, PULL_REQUEST_QUERY, followedOfNode, graphqlUrl, listPullRequests, pullRequestRef, readPullRequest, splitRepo, toPrView, type PullRequestNode } from '../queries.ts'

setDefaultTimeout(30_000)

const SCHEMA = buildSchema(readFileSync(join(import.meta.dir, '../../../../../../infra/dev/fake-github/schema.graphql'), 'utf8'))

describe('the queries', () => {
  for (const [name, query] of [['SpecPullRequest', PULL_REQUEST_QUERY], ['SpecPullRequests', PULL_REQUESTS_QUERY]] as const) {
    it(`${name} is valid against infra/dev/fake-github/schema.graphql`, () => {
      expect(validate(SCHEMA, parse(query)).map((e) => e.message)).toEqual([])
    })
  }

  it('a field the fake does not serve fails the validation', () => {
    expect(validate(SCHEMA, parse(PULL_REQUEST_QUERY.replace('headRefName', 'headRefName notAField'))).length).toBeGreaterThan(0)
  })
})

describe('graphqlUrl and splitRepo', () => {
  it('uses /graphql on github.com and /api/graphql on GitHub Enterprise Server', () => {
    expect(graphqlUrl('https://api.github.com')).toBe('https://api.github.com/graphql')
    expect(graphqlUrl('https://api.github.com/')).toBe('https://api.github.com/graphql')
    expect(graphqlUrl('https://ghe.example.test/api/v3')).toBe('https://ghe.example.test/api/graphql')
    expect(graphqlUrl('http://127.0.0.1:4110')).toBe('http://127.0.0.1:4110/graphql')
  })

  it('splits owner/name at the first slash', () => {
    expect(splitRepo('acme-dev/specs-demo')).toEqual({ owner: 'acme-dev', name: 'specs-demo' })
  })
})

const node = (over: Partial<PullRequestNode> = {}, checks: unknown[] = []): PullRequestNode => ({
  number: 7,
  title: 'NEX-12 Lock the account',
  body: '',
  url: 'https://github.com/acme-dev/specs-demo/pull/7',
  state: 'OPEN',
  isDraft: false,
  merged: false,
  mergedAt: null,
  updatedAt: '2026-12-03T05:00:00Z',
  headRefName: 'nex-12-lockout',
  author: { login: 'acme-editor' },
  reviewDecision: null,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  commits: { nodes: [{ commit: { statusCheckRollup: checks.length ? { contexts: { nodes: checks as never } } : null } }] },
  ...over,
})
const run = (status: string, conclusion: string | null) => ({ __typename: 'CheckRun', name: 'ci', status, conclusion, detailsUrl: null })
const status = (state: string) => ({ __typename: 'StatusContext', context: 'lint', state, targetUrl: null })
/** The link's `ref` of a pull request that GitHub answered. */
const refOf = (fullName: string, pr: PullRequestNode) => pullRequestRef({ fullName, provider: 'github' }, followedOfNode(pr))

describe('pullRequestRef', () => {
  it('gives the desktop words for state, checks and review, with the head branch, author and times', () => {
    expect(refOf('acme-dev/specs-demo', node())).toEqual({
      repo: 'acme-dev/specs-demo', number: 7, url: 'https://github.com/acme-dev/specs-demo/pull/7', title: 'NEX-12 Lock the account',
      state: 'open', checks: 'none', review: 'none', headRef: 'nex-12-lockout', author: 'acme-editor', updatedAt: '2026-12-03T05:00:00Z', mergedAt: null, staleSince: null,
    })
  })

  it('reads draft, merged and closed', () => {
    expect(refOf('a/b', node({ isDraft: true })).state).toBe('draft')
    expect(refOf('a/b', node({ state: 'MERGED', merged: true, mergedAt: '2026-12-03T06:00:00Z' }))).toMatchObject({ state: 'merged', mergedAt: '2026-12-03T06:00:00Z' })
    expect(refOf('a/b', node({ state: 'CLOSED' })).state).toBe('closed')
  })

  it('reads the check rollup of check runs and commit statuses as summarizePr does', () => {
    expect(refOf('a/b', node({}, [run('COMPLETED', 'SUCCESS'), status('SUCCESS')])).checks).toBe('passing')
    expect(refOf('a/b', node({}, [run('IN_PROGRESS', null)])).checks).toBe('pending')
    expect(refOf('a/b', node({}, [status('PENDING')])).checks).toBe('pending')
    expect(refOf('a/b', node({}, [run('COMPLETED', 'FAILURE'), { ...run('IN_PROGRESS', null), name: 'e2e' }])).checks).toBe('failing')
    expect(refOf('a/b', node({}, [status('ERROR')])).checks).toBe('failing')
    expect(refOf('a/b', node({}, [run('COMPLETED', 'SKIPPED'), null])).checks).toBe('passing')
  })

  it('reads a check that was run again as it last ran', () => {
    const again = (conclusion: string, startedAt: string) => ({ ...run('COMPLETED', conclusion), startedAt })
    expect(refOf('a/b', node({}, [again('FAILURE', '2026-12-03T05:00:00Z'), again('SUCCESS', '2026-12-03T05:10:00Z')])).checks).toBe('passing')
    expect(refOf('a/b', node({}, [again('SUCCESS', '2026-12-03T05:00:00Z'), again('FAILURE', '2026-12-03T05:10:00Z')])).checks).toBe('failing')
    for (const query of [PULL_REQUEST_QUERY, PULL_REQUESTS_QUERY]) expect(query).toContain('startedAt')
  })

  it('reads the review decision', () => {
    expect(refOf('a/b', node({ reviewDecision: 'APPROVED' })).review).toBe('approved')
    expect(refOf('a/b', node({ reviewDecision: 'CHANGES_REQUESTED' })).review).toBe('changes_requested')
    expect(refOf('a/b', node({ reviewDecision: 'REVIEW_REQUIRED' })).review).toBe('review_required')
  })

  it('cuts a long title and branch, and takes a pull request with no author (a deleted account)', () => {
    const ref = refOf('a/b', node({ title: 'x'.repeat(5000), headRefName: 'b'.repeat(400), author: null }))
    expect(ref.title).toHaveLength(1024)
    expect(ref.headRef).toHaveLength(255)
    expect(ref.author).toBeNull()
  })

  it('maps to the PrView shape', () => {
    expect(toPrView(node({}, [run('COMPLETED', 'SUCCESS')]))).toMatchObject({ number: 7, state: 'OPEN', isDraft: false, statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }] })
  })
})

describe('GraphQL errors', () => {
  const answering = (body: unknown, headers: Record<string, string> = {}) =>
    new GitHubClient({ apiUrl: 'https://api.github.test', webUrl: 'https://github.test', fetch: (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } })) as unknown as typeof fetch })

  it('NOT_FOUND reads as no pull request', async () => {
    const client = answering({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: "Could not resolve to a Repository with the name 'a/b'." }] })
    expect(await readPullRequest(client, 't', 'a/b', 1)).toBeNull()
  })

  it('RATE_LIMITED is a rate limit with the reset time', async () => {
    const client = answering({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, { 'x-ratelimit-reset': '2000000000' })
    const err = await readPullRequest(client, 't', 'a/b', 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubRateLimitError)
    expect((err as GitHubRateLimitError).resetAt).toBe(2_000_000_000_000)
  })

  it('other errors are retryable request errors', async () => {
    const err = await readPullRequest(answering({ errors: [{ type: 'SOMETHING', message: 'broken' }] }), 't', 'a/b', 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect((err as GitHubRequestError).retryable).toBe(true)
  })
})

describe('against the fake GitHub', () => {
  it("a private repository's pull request is read with the sync's permissions; without contents GitHub refuses its commits, and the error names them", async () => {
    const { number } = await dev('', { title: 'NEX-15 Private', head: 'nex-15-private' })
    const { contents: _, ...without } = permissionsOf('spec_pr_sync')
    const tokenWith = (permissions: Record<string, string>) => gh.state.createInstallationToken(1001, undefined, permissions).token
    expect((await readPullRequest(client, tokenWith(permissionsOf('spec_pr_sync')), 'acme-dev/specs-demo', number))!.number).toBe(number)
    const err = await readPullRequest(client, tokenWith(without), 'acme-dev/specs-demo', number).catch((e: unknown) => e)
    expect((err as Error).message).toBe('GitHub GraphQL error: Resource not accessible by integration (repository.pullRequest.commits)')
  })

  let gh: FakeGitHub
  let client: GitHubClient
  let token: string

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    client = new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl })
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' } })
    token = ((await res.json()) as { token: string }).token
  })
  afterAll(async () => {
    await gh.stop()
  })

  const dev = async (path: string, body: unknown = {}) => {
    const res = await fetch(`${gh.apiUrl}/_dev/pulls/acme-dev/specs-demo${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    // no webhook target is set here: the change is made and the route answers 502 for the webhook
    return (await res.json()) as { number: number }
  }

  it('reads a pull request opened, checked, reviewed and merged through the _dev routes', async () => {
    const { number } = await dev('', { title: 'NEX-12 Lock the account after 5 failed sign-ins', head: 'nex-12-lockout', body: 'Closes NEX-12', draft: true })
    let pr = (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!
    expect(refOf('acme-dev/specs-demo', pr)).toMatchObject({ number, state: 'draft', checks: 'none', review: 'none', headRef: 'nex-12-lockout', author: 'acme-owner', title: 'NEX-12 Lock the account after 5 failed sign-ins' })
    expect(pr.body).toBe('Closes NEX-12')

    await dev(`/${number}/ready`)
    await dev(`/${number}/checks`, { conclusion: 'failure' })
    pr = (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!
    expect(refOf('acme-dev/specs-demo', pr)).toMatchObject({ state: 'open', checks: 'failing' })

    await dev(`/${number}/checks`, { conclusion: 'pending' })
    expect(refOf('acme-dev/specs-demo', (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!).checks).toBe('pending')
    await dev(`/${number}/checks`, { conclusion: 'success' })
    await dev(`/${number}/reviews`, { state: 'APPROVED' })
    pr = (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!
    expect(refOf('acme-dev/specs-demo', pr)).toMatchObject({ checks: 'passing', review: 'approved' })

    await dev(`/${number}/merge`)
    pr = (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!
    const ref = refOf('acme-dev/specs-demo', pr)
    expect(ref.state).toBe('merged')
    expect(ref.mergedAt).not.toBeNull()
  })

  it('reads a closed pull request and an edited title', async () => {
    const { number } = await dev('', { title: 'First title', head: 'nex-13-close' })
    await dev(`/${number}/edit`, { title: 'NEX-13 Second title' })
    await dev(`/${number}/close`)
    const ref = refOf('acme-dev/specs-demo', (await readPullRequest(client, token, 'acme-dev/specs-demo', number))!)
    expect(ref).toMatchObject({ state: 'closed', title: 'NEX-13 Second title' })
  })

  it('a read that GitHub does not answer in time is a retryable request error', async () => {
    const remove = gh.fault({ path: '/graphql', status: 0, delayMs: 500, times: 1 })
    const impatient = new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl, timeoutMs: 100 })
    const err = await readPullRequest(impatient, token, 'acme-dev/specs-demo', 1).catch((e: unknown) => e)
    remove()
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect((err as GitHubRequestError).retryable).toBe(true)
    expect((err as GitHubRequestError).message).toContain('did not answer within 100 ms')
  })

  it('answers null for a number that does not exist and a repository the installation does not reach', async () => {
    expect(await readPullRequest(client, token, 'acme-dev/specs-demo', 99_999)).toBeNull()
    expect(await readPullRequest(client, token, 'globex-dev/secret-repo', 1)).toBeNull()
  })

  it('lists open and merged pull requests, most recently updated first, page by page and up to max', async () => {
    const opened: number[] = []
    for (let i = 0; i < 3; i++) opened.push((await dev('', { title: `NEX-${20 + i} list`, head: `nex-${20 + i}-list` })).number)
    const open = (await listPullRequests(client, token, 'acme-dev/specs-demo', { states: ['OPEN'], max: 500 }))!
    expect(open.map((p) => p.number).slice(0, 3)).toEqual([...opened].reverse())
    expect(open.every((p) => p.state === 'OPEN')).toBe(true)
    expect((await listPullRequests(client, token, 'acme-dev/specs-demo', { states: ['OPEN'], max: 2 }))!).toHaveLength(2)
    // pages of 2 give the same list in the same order
    const paged = (await listPullRequests(client, token, 'acme-dev/specs-demo', { states: ['OPEN'], max: 500, pageSize: 2 }))!
    expect(paged.map((p) => p.number)).toEqual(open.map((p) => p.number))
    expect(paged.length).toBeGreaterThanOrEqual(3)
    const merged = (await listPullRequests(client, token, 'acme-dev/specs-demo', { states: ['MERGED'], max: 500 }))!
    expect(merged.length).toBeGreaterThanOrEqual(1)
    expect(merged.every((p) => p.state === 'MERGED')).toBe(true)
    // keep stops the read at the first pull request it refuses
    expect(await listPullRequests(client, token, 'acme-dev/specs-demo', { states: ['OPEN'], max: 500, keep: (p) => p.number !== opened[1] })).toHaveLength(1)
    expect(await listPullRequests(client, token, 'globex-dev/secret-repo', { states: ['OPEN'], max: 500 })).toBeNull()
  })
})
