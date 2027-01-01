/**
 * SAG-07 step 2: the `codebaseIndex:*` handlers against real Git repositories (a bare remote, a clone as RUN-03's
 * checkout, the index worktree beside it). The input checks refuse before any `git` process starts (a counting `git`
 * wrapper), refreshes of a repository run one at a time and a newer one replaces a queued one, search waits at most
 * its limit and masks secrets, and failures store a code with no path.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS, type ApiCallsAnswer, type CodeIndexRepoStatus, type CodeIndexSearchResult } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RepoCodeIndexes, spawnCodeIndexGit, type CodeIndexGit, type CodeIndexRoot } from '../../services/code-index'
import { HANDLED_CHANNELS, registerCodebaseIndexHandlers } from './codebase-index'

const WORKSPACE_ID = 'ws-sag07-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

/** A fake AWS access key id, built at run time so the repository holds no key-shaped string. */
const FAKE_AWS_KEY = ['AK', 'IA', 'Z7Q4', 'M2N8', 'P5R1', 'T6W3'].join('')

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

function write(dir: string, rel: string, text: string): void {
  const path = join(dir, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

interface Fixture {
  remote: string
  work: string
  root: CodeIndexRoot
  /** Commits what the work tree holds and pushes it; returns the commit. */
  push(message: string): string
}

let n = 0
function fixture(name = 'acme/app'): Fixture {
  const base = join(tmp, `f${++n}`)
  const remote = join(base, 'remote.git')
  const work = join(base, 'work')
  const workspace = join(base, 'workspace')
  mkdirSync(base, { recursive: true })
  git(base, 'init', '--bare', '-q', '-b', 'main', remote)
  git(base, 'clone', '-q', remote, work)
  write(work, 'src/payments/charge.ts', 'export function chargeCustomerCard(id: string) {\n  return id\n}\n')
  write(work, 'src/mail/welcome.ts', 'export function sendWelcomeEmail(user: string) {\n  return user\n}\n')
  write(work, 'README.md', '# App\n\nPayments and mail.\n')
  const push = (message: string) => {
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', message)
    git(work, 'push', '-q', 'origin', 'HEAD:main')
    return git(work, 'rev-parse', 'HEAD')
  }
  push('first')
  const mountPath = join(workspace, ...name.split('/'))
  mkdirSync(dirname(mountPath), { recursive: true })
  git(base, 'clone', '-q', remote, mountPath)
  return { remote, work, push, root: { repository: name, path: join(workspace, '.index', name.replace('/', '__')), defaultBranch: 'main', mountPath } }
}

/** A `git` that counts processes and can hold commands until released. */
function countingGit() {
  const inner = spawnCodeIndexGit()
  const calls: string[][] = []
  let inFlight = 0
  let maxInFlight = 0
  let hold: { match: (args: readonly string[]) => boolean; release: Promise<void> } | null = null
  let failWith: { match: (args: readonly string[]) => boolean; stderr: string } | null = null
  const run: CodeIndexGit = async (args, options) => {
    calls.push([...args])
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    try {
      if (hold?.match(args)) await hold.release
      if (failWith?.match(args)) return { code: 1, stdout: '', stderr: failWith.stderr, timedOut: false, cut: false }
      return await inner(args, options)
    } finally {
      inFlight--
    }
  }
  return {
    run,
    calls,
    get maxInFlight() { return maxInFlight },
    holdWhile(match: (args: readonly string[]) => boolean): () => void {
      let release!: () => void
      hold = { match, release: new Promise<void>(r => { release = r }) }
      return () => { hold = null; release() }
    },
    fail(match: (args: readonly string[]) => boolean, stderr: string) {
      failWith = { match, stderr }
    },
  }
}

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const ctx: RequestContext = { clientId: 'platform-code-index', workspaceId: null, webContentsId: null }
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  return { server, handlers, call }
}

function harness(roots: CodeIndexRoot[], options: { searchWaitMs?: number } = {}) {
  const counter = countingGit()
  const indexes = new RepoCodeIndexes({ roots: () => roots, cacheDir: join(tmp, `cache-${++n}`), git: counter.run, watch: false, ...options })
  const { server, handlers, call } = fakeServer()
  registerCodebaseIndexHandlers(server, indexes)
  const refresh = (request: unknown) => call(RPC_CHANNELS.codebaseIndex.REFRESH, WORKSPACE_ID, request) as Promise<CodeIndexRepoStatus>
  const search = (request: unknown) => call(RPC_CHANNELS.codebaseIndex.SEARCH, WORKSPACE_ID, request) as Promise<CodeIndexSearchResult>
  const status = () => call(RPC_CHANNELS.codebaseIndex.STATUS, WORKSPACE_ID) as Promise<CodeIndexRepoStatus[]>
  live.push(indexes)
  return { indexes, handlers, call, refresh, search, status, git: counter }
}

const live: RepoCodeIndexes[] = []

/** Whether a hit's text holds the symbol (a search may still return other chunks that share a word with it). */
const holds = (result: { hits: Array<{ text: string }> }, symbol: string) => result.hits.some(h => h.text.includes(symbol))

async function refusal(promise: Promise<unknown>): Promise<{ message: string; reason: unknown }> {
  try {
    await promise
  } catch (error) {
    return { message: (error as Error).message, reason: (error as { data?: { reason?: unknown } }).data?.reason }
  }
  throw new Error('expected a refusal')
}

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'sag07-handlers-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({
    workspaces: [{ id: WORKSPACE_ID, name: 'SAG-07 test', slug: 'sag07', rootPath: tmp, createdAt: 1 }],
    activeWorkspaceId: WORKSPACE_ID,
  }))
})
afterEach(async () => {
  for (const indexes of live.splice(0)) {
    await indexes.settled()
    indexes.dispose()
  }
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

const ORDERS = { names: ['Orders'], servers: ['https://orders.example.test/v1'], routes: [{ method: 'get', path: '/orders/{id}', operationId: 'getOrder' }], fields: ['total', 'state'] }

describe('registration', () => {
  it('without indexes (no GitHub access) answers an empty status and refuses every refresh and search', async () => {
    const { server, handlers, call } = fakeServer()
    registerCodebaseIndexHandlers(server, null)
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(await call(RPC_CHANNELS.codebaseIndex.STATUS, WORKSPACE_ID)).toEqual([])
    const commit = 'a'.repeat(40)
    const r1 = await refusal(call(RPC_CHANNELS.codebaseIndex.REFRESH, WORKSPACE_ID, { repository: 'acme/app', commit }) as Promise<unknown>)
    expect(r1.reason).toBe('unknown_repository')
    const r2 = await refusal(call(RPC_CHANNELS.codebaseIndex.SEARCH, WORKSPACE_ID, { repository: 'acme/app', query: 'x' }) as Promise<unknown>)
    expect(r2.reason).toBe('unknown_repository')
    const r4 = await refusal(call(RPC_CHANNELS.codebaseIndex.API_CALLS, WORKSPACE_ID, { repository: 'acme/app', ...ORDERS }) as Promise<unknown>)
    expect(r4.reason).toBe('unknown_repository')
    const r3 = await refusal(call(RPC_CHANNELS.codebaseIndex.STATUS, 'no-such-workspace') as Promise<unknown>)
    expect(r3.reason).toBe('unknown_workspace')
  })

  it('registers its channels with the runner\'s indexes', () => {
    const h = harness([])
    expect([...h.handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect([...HANDLED_CHANNELS]).toEqual(['codebaseIndex:status', 'codebaseIndex:refresh', 'codebaseIndex:search', 'codebaseIndex:apiCalls', 'codebaseIndex:pack', 'codebaseIndex:packRead'])
  })
})

describe('input checks (step 2): refused before any git process', () => {
  let f: Fixture
  beforeAll(() => { f = fixture() })

  it('refuses repositories that are not exactly a connected one', async () => {
    const h = harness([f.root])
    const commit = git(f.work, 'rev-parse', 'HEAD')
    for (const repository of ['../x', 'acme/../../etc', 'acme/other', 'ACME/APP', 'acme/app ', '', 42, null, undefined]) {
      const r = await refusal(h.refresh({ repository, commit }))
      expect(r.reason).toBe('unknown_repository')
      expect(r.message.startsWith('unknown_repository:')).toBe(true)
      expect((await refusal(h.search({ repository, query: 'charge' }))).reason).toBe('unknown_repository')
    }
    expect(h.git.calls).toEqual([])
  })

  it('refuses a commit that is not a full lower-case hex id, so it is never read as an option', async () => {
    const h = harness([f.root])
    const marker = join(tmp, 'upload-pack-ran')
    const sha = 'a'.repeat(40)
    for (const commit of [`--upload-pack=touch ${marker}`, '-c', 'HEAD', 'main', 'a'.repeat(39), 'a'.repeat(41), 'a'.repeat(63), 'a'.repeat(65), sha.toUpperCase(), `${sha}\n`, ` ${sha}`, `${sha.slice(0, 39)}g`, 12, null]) {
      expect((await refusal(h.refresh({ repository: f.root.repository, commit }))).reason).toBe('invalid_commit')
    }
    expect(h.git.calls).toEqual([])
    expect(existsSync(marker)).toBe(false)
  })

  it('refuses values out of range', async () => {
    const h = harness([f.root])
    const repository = f.root.repository
    const commit = git(f.work, 'rev-parse', 'HEAD')
    const bad: unknown[] = [
      null, 'x', [],
      { repository, commit, full: 'yes' },
      { repository, commit, paths: 'src/a.ts' },
      { repository, commit, paths: Array.from({ length: 1001 }, (_, i) => `f${i}.ts`) },
      { repository, commit, paths: ['../outside.ts'] },
      { repository, commit, paths: ['src/../../outside.ts'] },
      { repository, commit, paths: ['/etc/passwd'] },
      { repository, commit, paths: ['.git/config'] },
      { repository, commit, paths: ['src/./a.ts'] },
      { repository, commit, paths: ['src//a.ts'] },
      { repository, commit, paths: [''] },
      { repository, commit, paths: ['a\u0000b'] },
      { repository, commit, paths: ['x'.repeat(4097)] },
    ]
    for (const request of bad) expect((await refusal(h.refresh(request))).reason).toBe('invalid_argument')
    const searches: unknown[] = [
      { repository, query: 'x'.repeat(501) },
      { repository, query: '' },
      { repository, query: '   ' },
      { repository, query: 42 },
      { repository, query: 'charge', maxHits: 0 },
      { repository, query: 'charge', maxHits: 21 },
      { repository, query: 'charge', maxHits: 1.5 },
      { repository, query: 'charge', maxChars: 0 },
      { repository, query: 'charge', maxChars: 20_001 },
      { repository, query: 'charge', maxChars: '6000' },
    ]
    for (const request of searches) expect((await refusal(h.search(request))).reason).toBe('invalid_argument')
    expect(h.git.calls).toEqual([])
  })

  it('accepts the limits themselves and a 64-hex commit (SHA-256 repositories)', async () => {
    const h = harness([f.root])
    const repository = f.root.repository
    // 1,000 paths and a 500-character query pass the checks
    const head = git(f.work, 'rev-parse', 'HEAD')
    const paths = Array.from({ length: 1000 }, (_, i) => `docs/f${i}.md`)
    expect((await h.refresh({ repository, commit: head, paths })).commit).toBe(head)
    const result = await h.search({ repository, query: `chargeCustomerCard ${'x'.repeat(481)}`, maxHits: 20, maxChars: 20_000 })
    expect(result.hits[0]?.path).toBe('src/payments/charge.ts')
    // A 64-hex commit is checked, then not found on the default branch: a code, no path
    const status = await h.refresh({ repository, commit: 'b'.repeat(64) })
    expect(status.lastError?.code).toBe('commit_not_found')
    expect(status.commit).toBe(head)
  })

  it('refuses a workspace the runner does not have', async () => {
    const h = harness([f.root])
    const r = await refusal(h.call(RPC_CHANNELS.codebaseIndex.STATUS, 'no-such-workspace'))
    expect(r.reason).toBe('unknown_workspace')
    expect(h.git.calls).toEqual([])
  })
})

describe('refresh and search', () => {
  it('builds at a commit, then a push that modifies one file and removes another is found and gone', async () => {
    const f = fixture()
    const h = harness([f.root])
    const first = git(f.work, 'rev-parse', 'HEAD')
    const built = await h.refresh({ repository: 'acme/app', commit: first })
    expect(built).toMatchObject({ repository: 'acme/app', commit: first, state: 'ready', fileCount: 3 })
    expect(built.lastError).toBeUndefined()

    write(f.work, 'src/payments/charge.ts', 'export function chargeCustomerCard(id: string) {\n  return id\n}\n\nexport function issueStoreCredit(id: string) {\n  return id\n}\n')
    rmSync(join(f.work, 'src/mail/welcome.ts'))
    const second = f.push('modify one, remove one')
    const moved = await h.refresh({ repository: 'acme/app', commit: second })
    expect(moved).toMatchObject({ commit: second, state: 'ready', fileCount: 2 })
    expect((await h.search({ repository: 'acme/app', query: 'issueStoreCredit' })).hits[0]?.path).toBe('src/payments/charge.ts')
    expect(holds(await h.search({ repository: 'acme/app', query: 'sendWelcomeEmail' }), 'sendWelcomeEmail')).toBe(false)
    // The changed paths came from git diff, the clone fetched before (the commit was not there yet)
    expect(h.git.calls.some(a => a.includes('diff') && a.includes('--no-renames'))).toBe(true)
    expect(h.git.calls.some(a => a.includes('fetch'))).toBe(true)
    expect((await h.status())[0]).toMatchObject({ repository: 'acme/app', commit: second, root: f.root.path })
  })

  it('a workspace reached through a link (macOS\'s /var) keeps its index worktree from one refresh to the next', async () => {
    const f = fixture()
    // The same clone and index folder, named through a link to the fixture's folder; Git writes the real path in the
    // worktree's .git file. A junction on Windows, which needs no administrator
    const real = dirname(dirname(f.root.mountPath))
    const link = join(tmp, `link-${++n}`)
    symlinkSync(real, link, 'junction')
    const via = (path: string) => join(link, path.slice(real.length))
    const root: CodeIndexRoot = { ...f.root, path: via(f.root.path), mountPath: via(f.root.mountPath) }
    const h = harness([root])
    const first = git(f.work, 'rev-parse', 'HEAD')
    expect(await h.refresh({ repository: 'acme/app', commit: first })).toMatchObject({ commit: first, state: 'ready', fileCount: 3 })
    write(f.work, 'src/payments/refund.ts', 'export function refundCustomerCard(id: string) {\n  return id\n}\n')
    const second = f.push('refund')
    const moved = await h.refresh({ repository: 'acme/app', commit: second })
    expect(moved).toMatchObject({ commit: second, state: 'ready', fileCount: 4 })
    expect(moved.lastError).toBeUndefined()
    // One worktree, moved by a checkout and only the pushed file read again
    expect(h.git.calls.filter(a => a.includes('worktree') && a.includes('add'))).toHaveLength(1)
    expect(h.git.calls.some(a => a.includes('checkout') && a.includes(second))).toBe(true)
    expect(h.indexes.filesRead('acme/app')).toBe(4)
    expect((await h.search({ repository: 'acme/app', query: 'refundCustomerCard' })).hits[0]?.path).toBe('src/payments/refund.ts')
  })

  it('runs one refresh of a repository at a time, and a newer commit replaces a queued one', async () => {
    const f = fixture()
    const h = harness([f.root])
    const c1 = git(f.work, 'rev-parse', 'HEAD')
    write(f.work, 'src/a.ts', 'export function alphaOne() {}\n')
    const c2 = f.push('two')
    write(f.work, 'src/a.ts', 'export function alphaThree() {}\n')
    const c3 = f.push('three')
    git(f.root.mountPath, 'fetch', '-q', 'origin')

    const release = h.git.holdWhile(args => args.includes('worktree') && args.includes('add'))
    const r1 = h.refresh({ repository: 'acme/app', commit: c1 })
    await Bun.sleep(50)
    const r2 = h.refresh({ repository: 'acme/app', commit: c2 })
    const r3 = h.refresh({ repository: 'acme/app', commit: c3 })
    // While the first runs, the newest queued commit is pending
    expect((await h.status())[0]?.pendingCommit).toBe(c3)
    release()
    const [s1, s2, s3] = await Promise.all([r1, r2, r3])
    expect(s1.commit).toBe(c1)
    expect(s2.commit).toBe(c3)
    expect(s3.commit).toBe(c3)
    expect(h.git.calls.some(a => a.includes(c2))).toBe(false)
    expect(h.git.maxInFlight).toBe(1)
    expect((await h.search({ repository: 'acme/app', query: 'alphaThree' })).hits[0]?.path).toBe('src/a.ts')
  })

  it('a search waits for a running refresh at most its limit, then answers stale', async () => {
    const f = fixture()
    const h = harness([f.root], { searchWaitMs: 150 })
    const head = git(f.work, 'rev-parse', 'HEAD')
    const release = h.git.holdWhile(args => args.includes('worktree') && args.includes('add'))
    const pending = h.refresh({ repository: 'acme/app', commit: head })
    const started = Date.now()
    const stale = await h.search({ repository: 'acme/app', query: 'chargeCustomerCard' })
    expect(Date.now() - started).toBeGreaterThanOrEqual(140)
    expect(stale).toMatchObject({ stale: true, hits: [], commit: '' })
    release()
    await pending
    const fresh = await h.search({ repository: 'acme/app', query: 'chargeCustomerCard' })
    expect(fresh.stale).toBeUndefined()
    expect(fresh.commit).toBe(head)
    expect(fresh.hits[0]?.path).toBe('src/payments/charge.ts')
  })

  it('masks a secret in a hit before it leaves the runner', async () => {
    const f = fixture()
    write(f.work, 'src/config/aws.ts', `export function awsClientConfig() {\n  return { accessKeyId: '${FAKE_AWS_KEY}', region: 'eu-west-1' }\n}\n`)
    const head = f.push('aws config')
    const h = harness([f.root])
    await h.refresh({ repository: 'acme/app', commit: head })
    const result = await h.search({ repository: 'acme/app', query: 'awsClientConfig accessKeyId' })
    const hit = result.hits.find(x => x.path === 'src/config/aws.ts')
    expect(hit).toBeDefined()
    expect(hit!.text).toContain('accessKeyId')
    expect(hit!.text).not.toContain(FAKE_AWS_KEY)
    expect(JSON.stringify(result)).not.toContain(FAKE_AWS_KEY)
  })

  it('a refresh that fails stores a code and a fixed sentence, never Git\'s message or a path, and keeps the index', async () => {
    const f = fixture()
    const h = harness([f.root])
    const first = git(f.work, 'rev-parse', 'HEAD')
    await h.refresh({ repository: 'acme/app', commit: first })
    write(f.work, 'src/private/plan.ts', 'export function secretPlan() {}\n')
    const second = f.push('plan')
    h.git.fail(args => args.includes('checkout') && args.includes(second), "error: unable to unlink old 'src/private/plan.ts': Permission denied\n")
    const failed = await h.refresh({ repository: 'acme/app', commit: second })
    expect(failed.lastError).toMatchObject({ code: 'checkout_failed', message: 'The index checkout could not be moved to the commit.' })
    expect(failed.commit).toBe(first)
    expect(failed.state).toBe('ready')
    expect(JSON.stringify(failed)).not.toContain('src/private')
    expect(JSON.stringify(failed)).not.toContain('Permission denied')
    // The previous index still answers
    expect((await h.search({ repository: 'acme/app', query: 'chargeCustomerCard' })).hits[0]?.path).toBe('src/payments/charge.ts')
  })

  it('a commit that is not on the default branch is not indexed', async () => {
    const f = fixture()
    const h = harness([f.root])
    const head = git(f.work, 'rev-parse', 'HEAD')
    await h.refresh({ repository: 'acme/app', commit: head })
    git(f.work, 'checkout', '-q', '-b', 'feature')
    write(f.work, 'src/feature.ts', 'export function featureOnly() {}\n')
    git(f.work, 'add', '-A')
    git(f.work, 'commit', '-q', '-m', 'feature')
    git(f.work, 'push', '-q', 'origin', 'feature')
    const featureCommit = git(f.work, 'rev-parse', 'HEAD')
    const status = await h.refresh({ repository: 'acme/app', commit: featureCommit })
    expect(status.lastError?.code).toBe('commit_not_found')
    expect(status.commit).toBe(head)
    expect(holds(await h.search({ repository: 'acme/app', query: 'featureOnly' }), 'featureOnly')).toBe(false)
  })

  it('a repository whose clone is missing reports no_checkout and runs nothing in it', async () => {
    const f = fixture()
    const root = { ...f.root, mountPath: join(tmp, 'never-cloned', 'acme', 'app') }
    const h = harness([root])
    const status = await h.refresh({ repository: 'acme/app', commit: git(f.work, 'rev-parse', 'HEAD') })
    expect(status).toMatchObject({ state: 'error', commit: '', lastError: { code: 'no_checkout' } })
    expect(h.git.calls).toEqual([])
  })
})

describe('who calls an API', () => {
  const calls = (h: ReturnType<typeof harness>, request: unknown) => h.call(RPC_CHANNELS.codebaseIndex.API_CALLS, WORKSPACE_ID, request) as Promise<ApiCallsAnswer>
  const caller = (total: string) => `export async function showOrder(id: string) {\n  const answer = await fetch(\`https://orders.example.test/v1/orders/\${id}\`)\n  const order = await answer.json()\n  return order.${total}\n}\n`

  it('names the place, the routine and the fields near it, from the commit of the index, and follows a new commit', async () => {
    const f = fixture()
    write(f.work, 'src/orders.ts', caller('total'))
    write(f.work, 'node_modules/orders/index.js', caller('state'))
    const first = f.push('calls the orders')
    const h = harness([f.root])
    const request = { repository: 'acme/app', ...ORDERS }
    await h.refresh({ repository: 'acme/app', commit: first })
    expect(await calls(h, request)).toEqual({
      state: 'answered',
      commit: first,
      files: 4,
      isCut: false,
      newer: false,
      more: 0,
      calls: [{ route: 0, file: 'src/orders.ts', line: 2, routine: 'showOrder', how: 'address', isSure: true, through: null, isTest: false, readers: [0] }],
      readers: [{ file: 'src/orders.ts', names: [{ name: 'total', line: 4 }] }],
    })
    write(f.work, 'src/orders.ts', `// moved down\n${caller('state')}`)
    const second = f.push('reads another field')
    const [, answer] = await Promise.all([h.refresh({ repository: 'acme/app', commit: second }), calls(h, request)])
    expect(answer).toMatchObject({ commit: second, newer: false, calls: [{ line: 3 }], readers: [{ names: [{ name: 'state', line: 5 }] }] })
  })

  it('starts the index of a repository that has none, and says that it is being built when that takes long', async () => {
    const h = harness([fixture().root])
    const release = h.git.holdWhile(() => true)
    expect(await calls(h, { repository: 'acme/app', ...ORDERS })).toEqual({ state: 'building' })
    release()
    await h.indexes.settled()
    expect(await calls(h, { repository: 'acme/app', ...ORDERS })).toMatchObject({ state: 'answered', files: 3, calls: [] })
  }, 20_000)

  it('says of a repository whose clone failed that its code is not there, until a sync brings it (#1213)', async () => {
    const { root } = fixture()
    const gone: CodeIndexRoot = { ...root, mountPath: join(tmp, 'no-clone'), failed: true }
    const roots = [gone]
    const h = harness(roots)
    const request = { repository: 'acme/app', ...ORDERS }
    expect(await calls(h, request)).toEqual({ state: 'failed', code: 'fetch_failed' })
    // the next sync clones it
    roots[0] = root
    expect(await calls(h, request)).toMatchObject({ state: 'answered', files: 3 })
  }, 20_000)

  it('refuses what is no description of an API, and a repository that is not connected', async () => {
    const h = harness([fixture().root])
    const repository = 'acme/app'
    for (const request of [null, { repository }, { repository, ...ORDERS, routes: [{ method: 'fetch', path: '/orders' }] }, { repository, ...ORDERS, routes: [{ method: 'get', path: 'orders' }] }, { repository, ...ORDERS, fields: ['a\nb'] }, { repository, ...ORDERS, fields: Array.from({ length: 5_001 }, () => 'a') }])
      expect((await refusal(calls(h, request))).reason).toBe('invalid_argument')
    expect((await refusal(calls(h, { repository: 'acme/other', ...ORDERS }))).reason).toBe('unknown_repository')
    expect(h.git.calls).toEqual([])
  })
})
