/**
 * WEB-11 step 7: the nightly cleanup closes the run's pull requests and deletes its branches in
 * the test repository, and nothing else. A small stand-in for GitHub's REST API answers here (the
 * routes the cleanup calls, with GitHub's field names, `Link` paging and an App JWT check).
 */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { cleanup, MAX_CHANGES, parseCleanupArgs, parseRepo, prefixProblem, type CleanupOptions } from '../nightly-cleanup.ts'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
const SINCE = new Date('2026-11-30T02:00:00Z')
const BEFORE = '2026-11-29T23:00:00Z'
const AFTER = '2026-11-30T02:10:00Z'
const TOKEN = 'ghs_installation_token_for_the_test_0001'

interface State {
  pulls: Array<{ number: number; state: string; created_at: string; head: { ref: string; repo: { full_name: string } | null } }>
  branches: Array<{ name: string; sha: string; date: string; protected?: boolean }>
  calls: string[]
  failDelete?: boolean
}
let state: State

function reset(): void {
  state = {
    calls: [],
    pulls: [
      { number: 10, state: 'open', created_at: AFTER, head: { ref: 'nexgile/thread-abc', repo: { full_name: 'e2e-org/sandbox' } } },
      { number: 9, state: 'open', created_at: BEFORE, head: { ref: 'nexgile/thread-old', repo: { full_name: 'e2e-org/sandbox' } } },
      { number: 8, state: 'open', created_at: AFTER, head: { ref: 'feature/by-a-person', repo: { full_name: 'e2e-org/sandbox' } } },
      { number: 7, state: 'open', created_at: AFTER, head: { ref: 'nexgile/thread-fork', repo: { full_name: 'someone/sandbox' } } },
      { number: 6, state: 'open', created_at: AFTER, head: { ref: 'nexgile/thread-gone', repo: null } },
    ],
    branches: [
      { name: 'main', sha: 'm', date: AFTER },
      { name: 'nexgile/thread-abc', sha: 'a', date: BEFORE },
      { name: 'nexgile/thread-new', sha: 'n', date: AFTER },
      { name: 'nexgile/thread-old', sha: 'o', date: BEFORE },
      { name: 'nexgile/thread-kept', sha: 'k', date: AFTER, protected: true },
      { name: 'feature/by-a-person', sha: 'f', date: AFTER },
      ...Array.from({ length: 120 }, (_, i) => ({ name: `docs/page-${i}`, sha: `d${i}`, date: BEFORE })),
    ],
  }
}

const json = (data: unknown, init: ResponseInit = {}) => Response.json(data, init)

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(req) {
    const url = new URL(req.url)
    const auth = req.headers.get('authorization') ?? ''
    state.calls.push(`${req.method} ${url.pathname}${url.search}`)
    const p = url.pathname
    if (p === '/repos/e2e-org/sandbox/installation' && req.method === 'GET') {
      if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)) return json({ message: 'A JSON web token could not be decoded' }, { status: 401 })
      return json({ id: 77 })
    }
    if (p === '/repos/e2e-org/missing/installation') return json({ message: 'Not Found' }, { status: 404 })
    if (p === '/app/installations/77/access_tokens' && req.method === 'POST') return json({ token: TOKEN }, { status: 201 })
    if (auth !== `Bearer ${TOKEN}`) return json({ message: 'Bad credentials' }, { status: 401 })
    if (p === '/repos/e2e-org/sandbox' && req.method === 'GET') return json({ default_branch: 'main' })
    if (p === '/repos/e2e-org/sandbox/pulls' && req.method === 'GET') return json(state.pulls.filter(x => x.state === 'open').map(({ state: _, ...x }) => x))
    if (p === '/repos/e2e-org/sandbox/branches' && req.method === 'GET') {
      const page = Number(url.searchParams.get('page') ?? '1')
      const per = 100
      const items = state.branches.slice((page - 1) * per, page * per).map(b => ({ name: b.name, commit: { sha: b.sha }, protected: !!b.protected }))
      const headers: Record<string, string> = {}
      if (page * per < state.branches.length) headers.link = `<${url.origin}${p}?per_page=100&page=${page + 1}>; rel="next", <${url.origin}${p}?page=9>; rel="last"`
      return json(items, { headers })
    }
    const commit = /^\/repos\/e2e-org\/sandbox\/commits\/(.+)$/.exec(p)
    if (commit) {
      const b = state.branches.find(x => x.sha === commit[1])
      return b ? json({ commit: { committer: { date: b.date }, author: { date: b.date } } }) : json({ message: 'No commit found' }, { status: 422 })
    }
    const pull = /^\/repos\/e2e-org\/sandbox\/pulls\/(\d+)$/.exec(p)
    if (pull && req.method === 'PATCH') {
      const x = state.pulls.find(y => y.number === Number(pull[1]))
      if (x) x.state = 'closed'
      return json({ number: Number(pull[1]), state: 'closed' })
    }
    const ref = /^\/repos\/e2e-org\/sandbox\/git\/refs\/heads\/(.+)$/.exec(p)
    if (ref && req.method === 'DELETE') {
      if (state.failDelete) return json({ message: 'Reference does not exist' }, { status: 422 })
      const name = ref[1]!.split('/').map(decodeURIComponent).join('/')
      state.branches = state.branches.filter(b => b.name !== name)
      return new Response(null, { status: 204 })
    }
    return json({ message: 'Not Found' }, { status: 404 })
  },
})
afterAll(() => server.stop(true))
beforeEach(reset)

const api = `http://127.0.0.1:${server.port}`
const options = (over: Partial<CleanupOptions> = {}): CleanupOptions => ({ api, repo: 'e2e-org/sandbox', since: SINCE, prefix: 'nexgile/thread-', dryRun: false, appId: '123456', privateKey: PEM, log: () => {}, ...over })

describe('cleanup', () => {
  it('closes the run\'s pull requests and deletes its branches, and nothing else', async () => {
    const lines: string[] = []
    const report = await cleanup(options({ log: l => lines.push(l) }))
    // #10 only: #9 is older than the run, #8 is not a thread branch, #7 is a fork's, #6's head is gone
    expect(report.closedPulls).toEqual([10])
    // thread-abc was #10's head (its commit predates the run); thread-new is new; old and the protected one stay
    expect(report.deletedBranches.sort()).toEqual(['nexgile/thread-abc', 'nexgile/thread-new'])
    expect(report.left).toEqual([])
    expect(state.pulls.filter(p => p.state === 'open').map(p => p.number)).toEqual([9, 8, 7, 6])
    expect(state.branches.map(b => b.name)).toContain('main')
    expect(state.branches.map(b => b.name)).toContain('nexgile/thread-old')
    expect(state.branches.map(b => b.name)).toContain('nexgile/thread-kept')
    expect(state.branches).toHaveLength(124)
    // Paged through all 126 branches
    expect(state.calls.filter(c => c.startsWith('GET /repos/e2e-org/sandbox/branches')).length).toBeGreaterThanOrEqual(2)
    expect(state.calls).toContain('DELETE /repos/e2e-org/sandbox/git/refs/heads/nexgile/thread-new')
    expect(lines.at(-1)).toBe('Closed 1 pull request(s) and deleted 2 branch(es) in e2e-org/sandbox made since 2026-11-30T02:00:00.000Z.')
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  it('a dry run lists what it would do and changes nothing', async () => {
    const lines: string[] = []
    const report = await cleanup(options({ dryRun: true, log: l => lines.push(l) }))
    expect(report.closedPulls).toEqual([10])
    expect(state.calls.some(c => c.startsWith('PATCH') || c.startsWith('DELETE'))).toBe(false)
    expect(lines).toContain('Would close pull request #10 (nexgile/thread-abc, opened 2026-11-30T02:10:00Z)')
    expect(lines).toContain('Would delete branch nexgile/thread-new')
  })

  it('reports what is left when GitHub refuses a delete, naming the call', async () => {
    state.failDelete = true
    await expect(cleanup(options())).rejects.toThrow('DELETE /repos/e2e-org/sandbox/git/refs/heads/nexgile/thread-')
  })

  it('a second run finds nothing more to do', async () => {
    await cleanup(options())
    const again = await cleanup(options())
    expect(again).toEqual({ closedPulls: [], deletedBranches: [], left: [] })
  })

  it('changes nothing when more than the limit matches', async () => {
    state.branches.push(...Array.from({ length: MAX_CHANGES }, (_, i) => ({ name: `nexgile/thread-bulk-${i}`, sha: `b${i}`, date: AFTER })))
    await expect(cleanup(options())).rejects.toThrow(`more than ${MAX_CHANGES}, so nothing was changed`)
    expect(state.calls.some(c => c.startsWith('PATCH') || c.startsWith('DELETE'))).toBe(false)
  })

  it('names a repository the App is not installed on, and never sends the token to another origin', async () => {
    await expect(cleanup(options({ repo: 'e2e-org/missing' }))).rejects.toThrow('GET /repos/e2e-org/missing/installation answered 404: Not Found')
    const leaky: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const r = await fetch(input, init)
      if (String(input).includes('/branches')) return new Response(await r.text(), { status: 200, headers: { link: '<https://elsewhere.example.test/branches?page=2>; rel="next"' } })
      return r
    }) as typeof fetch
    await expect(cleanup(options({ fetch: leaky }))).rejects.toThrow('refusing to send the token to https://elsewhere.example.test')
  })
})

describe('arguments', () => {
  const env = { NEXGILE_E2E_GITHUB_APP_ID: '1', NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY: PEM }

  it('reads the repository, start, prefix, API and dry run', () => {
    const parsed = parseCleanupArgs(['--repo', 'e2e-org/sandbox', '--since', '2026-11-30T02:00:00Z', '--api', 'https://ghe.example.test/api/v3/', '--dry-run'], env)
    expect(parsed).toMatchObject({ repo: 'e2e-org/sandbox', prefix: 'nexgile/thread-', api: 'https://ghe.example.test/api/v3', dryRun: true })
    expect(typeof parsed !== 'string' && parsed.since.toISOString()).toBe('2026-11-30T02:00:00.000Z')
  })

  it('refuses a missing or unsafe value', () => {
    expect(parseCleanupArgs(['--since', '2026-11-30T02:00:00Z'], env)).toBe('--repo owner/name is needed')
    expect(parseCleanupArgs(['--repo', 'e2e-org/sandbox'], env)).toBe('--since needs a date and time (ISO 8601)')
    expect(parseCleanupArgs(['--repo', 'e2e-org/sandbox', '--since', 'yesterday'], env)).toBe('--since needs a date and time (ISO 8601)')
    expect(parseCleanupArgs(['--repo', 'e2e-org/sandbox', '--since', '2026-11-30T02:00:00Z', '--prefix', ''], env)).toBe('the branch prefix must have at least 4 characters')
    expect(parseCleanupArgs(['--repo', 'e2e-org/sandbox', '--since', '2026-11-30T02:00:00Z'], {})).toContain('must be set')
    expect(parseCleanupArgs(['--repo', 'a/b', '--since', '2026-11-30T02:00:00Z', '--api', 'file:///etc'], env)).toBe('--api must be an http(s) address')
    expect(parseCleanupArgs(['--bogus'], env)).toBe('unknown argument --bogus')
  })

  it('a prefix must name the run\'s branches only', () => {
    for (const bad of ['', 'n', 'nex', 'nexgile', 'feature', ' nexgile/', '/nexgile/', 'a..b/']) expect(prefixProblem(bad), JSON.stringify(bad)).toBeDefined()
    for (const good of ['nexgile/thread-', 'e2e/', 'nexgile-']) expect(prefixProblem(good), good).toBeUndefined()
  })

  it('a repository is owner/name', () => {
    expect(parseRepo('e2e-org/sandbox')).toEqual({ owner: 'e2e-org', name: 'sandbox' })
    for (const bad of ['sandbox', 'a/b/c', '../x', 'a/..', '-a/b', 'a b/c']) expect(parseRepo(bad), bad).toBeUndefined()
  })
})
