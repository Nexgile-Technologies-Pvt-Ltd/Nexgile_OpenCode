/**
 * PRQ-6: what `gh` asks of GitHub through a session's socket. The questions are word for word those of gh 2.106
 * (`gh pr create`, `gh pr merge`), as its made-up GitHub got them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { branchOf, isApproval, OTHER_WAY, readRequest, startGitHubApiSocket, type GitHubApiSocket, type PullToOpen } from '../github-api.ts'

const CREATE = 'mutation PullRequestCreate($input: CreatePullRequestInput!){\n\t\tcreatePullRequest(input: $input) {\n\t\t\tpullRequest {\n\t\t\t\tid\n\t\t\t\turl\n\t\t\t}\n\t\t}\n\t}'
const MERGE = 'mutation PullRequestMerge($input:MergePullRequestInput!){mergePullRequest(input: $input){clientMutationId}}'
const input = { repositoryId: 'R_1', title: 'Fix the total', body: 'Why', baseRefName: 'main', headRefName: 'fix/total', draft: false, maintainerCanModify: true }
const graphQl = (query: string, variables: unknown = {}) => readRequest('POST', '/graphql', JSON.stringify({ query, variables }))
const rest = (body: unknown, path = '/repos/acme/shop/pulls', method = 'POST') => readRequest(method, path, JSON.stringify(body))

describe('what is asked', () => {
  test('a pull request that gh opens', () => {
    expect(graphQl(CREATE, { input })).toEqual({ kind: 'open', answer: 'graphql', pull: { repository: { nodeId: 'R_1' }, title: 'Fix the total', body: 'Why', head: 'fix/total', base: 'main', draft: false } })
    expect(rest({ title: 'T', head: 'fix', base: 'main', draft: true })).toEqual({ kind: 'open', answer: 'rest', pull: { repository: { fullName: 'acme/shop' }, title: 'T', body: '', head: 'fix', base: 'main', draft: true } })
  })

  test.each([
    ['two at once', graphQl('mutation($input: CreatePullRequestInput!){ a: createPullRequest(input: $input) { pullRequest { id } } b: createPullRequest(input: $input) { pullRequest { id } } }', { input })],
    ['with a text of its own', graphQl('mutation { createPullRequest(input: {repositoryId: "R_1", title: "x"}) { pullRequest { id } } }')],
    ['with another field of the answer', graphQl(CREATE.replace('url', 'url author { login }'), { input })],
    ['a second operation beside it', graphQl(`${CREATE} query other { viewer { login } }`, { input })],
    ['taking one back', graphQl('mutation($id: ID!){ revertPullRequest(input: {pullRequestId: $id}) { clientMutationId } }')],
    ['in a comment of the question', graphQl('query { viewer { login } } # createPullRequest')],
    ['with a field nobody knows', graphQl(CREATE, { input: { ...input, extra: 1 } })],
    ['out of an issue', rest({ issue: 4, head: 'fix', base: 'main' })],
    ['at an address of another spelling', rest(input, '/repos/acme/shop/pulls/')],
    ['at the id of the repository', rest({ title: 'T', head: 'fix', base: 'main' }, '/repositories/12/pulls')],
  ])('any other way to open one is refused: %s', (_name, asked) => {
    if (asked.kind === 'open') throw new Error('opened')
    expect(asked).toEqual({ kind: 'refuse', text: OTHER_WAY })
  })

  test.each(['/repos/acme/shop/%70ulls', '//repos/acme/shop/pulls', '/repos/acme/../acme/shop/pulls', '/repos/acme/shop/./pulls', '/repos/acme/shop/pulls\u00a0'])('no other spelling gets past it: %s', (path) => {
    expect(readRequest('POST', path, '{}').kind).toBe('refuse')
  })

  test('from a fork', () => {
    expect(graphQl(CREATE, { input: { ...input, headRepositoryId: 'R_2' } })).toMatchObject({ kind: 'refuse', text: expect.stringContaining('fork') })
    expect(graphQl(CREATE, { input: { ...input, headRepositoryId: 'R_1' } }).kind).toBe('open')
    expect([branchOf('fix', 'acme'), branchOf('Acme:fix', 'acme'), branchOf('eve:fix', 'acme')]).toEqual(['fix', 'fix', null])
  })

  test('only a merge, and the branch deleted after it, may write to the repository', () => {
    expect(graphQl(MERGE, { input: { pullRequestId: 'PR_1' } })).toMatchObject({ kind: 'send', use: 'merge' })
    expect(rest({}, '/repos/acme/shop/pulls/7/merge', 'PUT')).toEqual({ kind: 'send', use: 'merge', repository: 'acme/shop' })
    expect(readRequest('DELETE', '/repos/acme/shop/git/refs/heads/fix/total', '')).toMatchObject({ use: 'merge' })
    for (const [method, path] of [['PUT', '/repos/acme/shop/contents/a.ts'], ['POST', '/repos/acme/shop/git/refs'], ['POST', '/repos/acme/shop/merges'], ['PATCH', '/repos/acme/shop/git/refs/heads/main'], ['POST', '/repos/acme/shop/issues/7/comments'], ['PUT', '/repos/acme/shop/pulls/7/update-branch']] as const) {
      expect(readRequest(method, path, '{}')).toEqual({ kind: 'send', use: 'talk', repository: 'acme/shop' })
    }
    expect(graphQl('mutation($input: CreateCommitOnBranchInput!){createCommitOnBranch(input: $input){clientMutationId}}')).toMatchObject({ use: 'talk' })
    expect(graphQl(`${MERGE.slice(0, -1)} createCommitOnBranch(input: $x){clientMutationId}}`)).toMatchObject({ use: 'talk' })
  })

  test('what GitHub gets is what was read here: of two questions in one body the last', () => {
    const twice = readRequest('POST', '/graphql', `{"query":${JSON.stringify(CREATE)},"query":"query { viewer { login } }"}`)
    expect(twice).toMatchObject({ kind: 'send', use: 'talk', body: JSON.stringify({ query: 'query { viewer { login } }' }) })
  })
})

describe.skipIf(process.platform === 'win32')('the socket', () => {
  let dir: string
  let server: ReturnType<typeof Bun.serve>
  let elsewhere: ReturnType<typeof Bun.serve>
  let socket: GitHubApiSocket
  let path: string
  let got: Array<{ method: string; path: string; token: string | null; body: string }>
  let botOpens: boolean
  let never: string | undefined
  let opened: PullToOpen[]
  const record = async (request: Request) => {
    const url = new URL(request.url)
    got.push({ method: request.method, path: url.pathname + url.search, token: request.headers.get('authorization'), body: await request.text() })
  }
  const call = (address: string, init: RequestInit = {}) => fetch(address, { ...init, unix: path })

  beforeAll(() => {
    dir = mkdtempSync('/tmp/gha-')
    path = join(dir, 'github.sock')
    elsewhere = Bun.serve({ port: 0, async fetch(request) { await record(request); return new Response('the log') } })
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        await record(request)
        const { pathname } = new URL(request.url)
        if (pathname.endsWith('/logs')) return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${elsewhere.port}/log` } })
        if (pathname.endsWith('/refused')) return Response.json({ message: 'Resource not accessible by integration' }, { status: 403, headers: { 'x-ratelimit-remaining': '9' } })
        return Response.json({ ok: true })
      },
    })
    socket = startGitHubApiSocket({
      path,
      apiBase: `http://127.0.0.1:${server.port}/api/v3`,
      token: async (use, { repository, pull }) => `${use}-for-${repository ?? pull ?? 'all'}`,
      botOpens: async () => botOpens,
      neverApproves: () => never,
      openPull: async (pull) => {
        opened.push(pull)
        if (pull.title === 'refuse') throw new Error('Link your GitHub account (Account, Git accounts).')
        return { number: 7, url: 'https://github.test/acme/shop/pull/7', nodeId: 'PR_7', draft: pull.draft, author: 'olivia-dev' }
      },
    })
  })
  afterAll(() => {
    socket.close()
    void server.stop(true)
    void elsewhere.stop(true)
    rmSync(dir, { recursive: true, force: true })
  })
  beforeEach(() => {
    got = []
    opened = []
    botOpens = false
  })

  test('sends on with a token of the runner\'s, whatever came with it', async () => {
    const response = await call('http://api.github.com/repos/acme/shop/issues?per_page=2', { headers: { authorization: 'token stolen' } })
    expect(await response.json()).toEqual({ ok: true })
    // a server of one's own names the version in the address
    await call('http://github.test/api/v3/user')
    await call('http://github.test/api/graphql', { method: 'POST', body: JSON.stringify({ query: '{ viewer { login } }' }) })
    expect(got).toEqual([
      { method: 'GET', path: '/api/v3/repos/acme/shop/issues?per_page=2', token: 'token talk-for-acme/shop', body: '' },
      { method: 'GET', path: '/api/v3/user', token: 'token talk-for-all', body: '' },
      { method: 'POST', path: '/api/graphql', token: 'token talk-for-all', body: '{"query":"{ viewer { login } }"}' },
    ])
  })

  test('opens a pull request in the person\'s name, and says why it does not', async () => {
    const answer = await call('http://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query: CREATE, variables: { input } }) }).then((r) => r.json())
    expect(answer).toMatchObject({ data: { createPullRequest: { pullRequest: { id: 'PR_7', url: 'https://github.test/acme/shop/pull/7' } } } })
    const refused = await call('http://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query: CREATE, variables: { input: { ...input, title: 'refuse' } } }) })
    expect([refused.status, await refused.json()]).toEqual([200, { data: null, errors: [{ type: 'FORBIDDEN', message: 'Link your GitHub account (Account, Git accounts).' }] }])
    expect(opened).toHaveLength(2)
    expect(got).toEqual([])
  })

  test('where our bot opens pull requests, they go on as they came, with the access that only reads the files (CTL-5)', async () => {
    botOpens = true
    const post = (address: string, body: unknown) => call(`http://api.github.com${address}`, { method: 'POST', body: JSON.stringify(body) })
    const question = { query: CREATE, variables: { input } }
    const inAnotherWay = { query: CREATE.replace('url', 'url author { login }'), variables: { input } }
    expect(await (await post('/graphql', question)).json()).toEqual({ ok: true })
    await post('/graphql', inAnotherWay)
    await post('/repos/acme/shop/pulls', { title: 'T', head: 'fix', base: 'main' })
    expect(opened).toEqual([])
    expect(got.map(({ path: at, token, body }) => [at, token, JSON.parse(body)])).toEqual([
      ['/api/graphql', 'token talk-for-all', question],
      ['/api/graphql', 'token talk-for-all', inAnotherWay],
      ['/api/v3/repos/acme/shop/pulls', 'token talk-for-acme/shop', { title: 'T', head: 'fix', base: 'main' }],
    ])
    // what nobody can read is refused all the same
    expect((await post('/repos/acme/shop/%70ulls', {})).status).toBe(403)
    expect(got).toHaveLength(3)
  })

  test('a merge names the repository, or the pull request where the address names none (CTL-5)', async () => {
    await call('http://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query: MERGE, variables: { input: { pullRequestId: 'PR_1' } } }) })
    await call('http://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query: MERGE, variables: { input: {} } }) })
    await call('http://api.github.com/repos/acme/shop/pulls/7/merge', { method: 'PUT', body: '{}' })
    expect(got.map(({ token }) => token)).toEqual(['token merge-for-PR_1', 'token merge-for-all', 'token merge-for-acme/shop'])
  })

  test('refuses an approval while the organisation has them by rule only, however it is asked for (PRQ-9)', async () => {
    const post = (address: string, body: unknown) => call(`http://api.github.com${address}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
    const reviews = '/repos/acme/shop/pulls/7/reviews'
    const byGraphQl = { query: 'mutation($input: AddPullRequestReviewInput!) { addPullRequestReview(input: $input) { clientMutationId } }', variables: { input: { pullRequestId: 'PR_7', event: 'APPROVE' } } }
    const approvals: Array<[string, unknown]> = [[reviews, { event: 'APPROVE' }], [`${reviews}/9/events`, { event: 'APPROVE' }], [reviews, '{"event":"COMMENT","event":"\\u0041PPROVE"}'], ['/graphql', byGraphQl]]
    for (const [address, body] of approvals) expect((await post(address, body)).status).toBe(200)
    expect(got).toHaveLength(approvals.length)
    got = []
    never = 'An agent never approves here.'
    for (const [address, body] of approvals) expect(JSON.stringify(await (await post(address, body)).json())).toContain(never)
    expect(got).toEqual([])
    // a review that says something else goes on
    expect((await post(reviews, { event: 'COMMENT', body: 'APPROVE' })).status).toBe(200)
    expect((await post('/repos/acme/shop/issues/7/comments', { body: 'APPROVE' })).status).toBe(200)
    expect(got).toHaveLength(2)
    never = undefined
  })

  test('an approval is known by what GitHub reads of it', () => {
    expect(isApproval('GET', '/repos/acme/shop/pulls/7/reviews', '')).toBe(false)
    expect(isApproval('POST', '/repos/acme/shop/pulls/7/reviews', 'APPROVE')).toBe(false)
    expect(isApproval('POST', '/repos/acme/shop/pulls/7/reviews', '{"event":" approve "}')).toBe(true)
    expect(isApproval('POST', '/repos/acme/shop/pulls/7/reviews/', '{"event":"APPROVE"}')).toBe(true)
  })

  test('follows a redirect without the token', async () => {
    expect(await call('http://api.github.com/repos/acme/shop/actions/jobs/1/logs').then((r) => r.text())).toBe('the log')
    expect(got.map(({ path: at, token }) => [at, token])).toEqual([['/api/v3/repos/acme/shop/actions/jobs/1/logs', 'token talk-for-acme/shop'], ['/log', null]])
  })

  test('GitHub\'s own refusal comes back as it is', async () => {
    const response = await call('http://api.github.com/repos/acme/shop/refused')
    expect([response.status, response.headers.get('x-ratelimit-remaining'), await response.json()]).toEqual([403, '9', { message: 'Resource not accessible by integration' }])
  })

  test('nothing is uploaded from here, and nothing is too large to refuse', async () => {
    expect((await call('http://uploads.github.com/repos/acme/shop/releases/1/assets?name=a', { method: 'POST', body: 'x' })).status).toBe(403)
    expect((await call('http://api.github.com/repos/acme/shop/issues', { method: 'POST', body: 'x'.repeat(2 * 1024 * 1024 + 1) })).status).toBe(413)
    expect(got).toEqual([])
  })
})
