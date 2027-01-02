/**
 * SAG-07 (#397): the runner's hosted code index against temporary Git repositories (`git init`, a local bare remote,
 * a clone where RUN-03 would put it): the first build and a restart with the persisted index, a refresh with paths,
 * full refreshes (more than 1,000 changed files, a force push), the catch-up to `origin/<default>` at start after
 * pushes made while the runner was stopped, a stale search, what was left out by reason (CIX-1), and the corner cases of the test plan (names, empty and
 * binary repositories, a runner killed during a checkout, limits, links, hooks, other branches).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { CodeIndexContentReport } from '@nexgile/platform-client/internal'
import { configureCodebaseIndexes, DEFAULT_WALK_LIMITS, disposeAllCodebaseIndexes, walkIndexableFiles } from '@nexgile/shared/codebase-index'
import { createCodeIndexReporter, reportBody } from '../code-index-report.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { PlatformApiError } from '../platform-api.ts'
import { provideHostedCode, resolveCodebaseContext } from '@nexgile/server-core/services/chat-context'
import { spawnCodeIndexGit, type CodeIndexGit } from '@nexgile/server-core/services/code-index'
import { onMainframe } from '../../../../packages/shared/src/codebase-index/__tests__/on-mainframe.ts'
import { makeCodeIndexFixture } from '../../scripts/make-code-index-fixture.ts'
import {
  codeIndexPath,
  codeIndexRootsOf,
  createRunnerCodeIndex,
  memoryNearLimit,
  serveSessions,
  type RunnerCodeIndex,
  type RunnerCodeIndexOptions,
} from '../code-index.ts'
import { onLogEvent, setLogWriters } from '../log.ts'
import { MetricsRegistry, setMetricsRegistry } from '../telemetry/metrics.ts'

// A test here runs git dozens of times; on Windows each run takes many times as long as elsewhere
if (process.platform === 'win32') setDefaultTimeout(30_000)

let tmp: string
let restoreWriters: () => void
const open: RunnerCodeIndex[] = []
const events: Array<Record<string, unknown>> = []
let stopListening: () => void

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

function write(dir: string, rel: string, text: string | Buffer): void {
  const path = join(dir, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

interface Repo {
  name: string
  remote: string
  work: string
  workspaceRoot: string
  cacheDir: string
  mountPath: string
  indexPath: string
  push(message: string, ...extra: string[]): string
  /** What RUN-03's sync does: fetch the clone. */
  sync(): void
  connected(): Array<{ nameWithOwner: string; path: string; defaultBranch: string }>
}

let n = 0
function repo(name = 'acme/app', fill: (work: string) => void = work => {
  write(work, 'src/payments/charge.ts', 'export function chargeCustomerCard(id: string) {\n  return id\n}\n')
  write(work, 'src/mail/welcome.ts', 'export function sendWelcomeEmail(user: string) {\n  return user\n}\n')
}, options: { empty?: boolean } = {}): Repo {
  const base = join(tmp, `r${++n}`)
  const remote = join(base, 'remote.git')
  const work = join(base, 'work')
  const workspaceRoot = join(base, 'workspace')
  mkdirSync(base, { recursive: true })
  git(base, 'init', '--bare', '-q', '-b', 'main', remote)
  git(base, 'clone', '-q', remote, work)
  const push = (message: string, ...extra: string[]) => {
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', message)
    git(work, 'push', '-q', ...extra, 'origin', 'HEAD:main')
    return git(work, 'rev-parse', 'HEAD')
  }
  if (!options.empty) {
    fill(work)
    push('first')
  }
  const mountPath = join(workspaceRoot, ...name.split('/'))
  mkdirSync(dirname(mountPath), { recursive: true })
  git(base, 'clone', '-q', remote, mountPath)
  return {
    name,
    remote,
    work,
    workspaceRoot,
    cacheDir: join(base, 'config', 'code-index'),
    mountPath,
    indexPath: codeIndexPath(workspaceRoot, name),
    push,
    sync: () => { git(mountPath, 'fetch', '-q', '--prune', 'origin') },
    connected: () => [{ nameWithOwner: name, path: mountPath, defaultBranch: 'main' }],
  }
}

function make(r: Repo, extra: Partial<RunnerCodeIndexOptions> = {}): RunnerCodeIndex {
  const index = createRunnerCodeIndex({
    workspaceRoot: r.workspaceRoot,
    cacheDir: r.cacheDir,
    checkouts: () => r.connected(),
    watch: false,
    lowPriority: false,
    shouldPause: () => false,
    ...extra,
  })
  open.push(index)
  return index
}

async function stop(index: RunnerCodeIndex): Promise<void> {
  await index.indexes.settled()
  index.indexes.dispose()
  const i = open.indexOf(index)
  if (i >= 0) open.splice(i, 1)
}

const refreshes = (repository: string) => events.filter(e => e.repository === repository)
/** Whether a hit's text holds the symbol (a search may still return other chunks that share a word with it). */
const holds = (result: { hits: Array<{ text: string }> }, symbol: string) => result.hits.some(h => h.text.includes(symbol))

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sag07-runner-'))
  restoreWriters = setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
  stopListening = onLogEvent((event, fields) => {
    if (event === 'code_index.refresh') events.push(fields)
  })
})
afterEach(async () => {
  for (const index of open.splice(0)) {
    await index.indexes.settled()
    index.indexes.dispose()
  }
})
// Deleting thousands of fixture files (the 5,000 and 1,200 file repositories, their clones and worktrees) takes
// about 10 s on the Windows runners, past the 5 s default
afterAll(() => {
  stopListening()
  restoreWriters()
  rmSync(tmp, { recursive: true, force: true })
}, 120_000)

describe('where the index lives', () => {
  it('one worktree per repository under .index, named owner__repo', () => {
    // The platform's own separator (the runner is Linux; the unit suite also runs on Windows)
    expect(codeIndexPath('/data/workspace', 'acme-dev/hello-world')).toBe(join('/data/workspace', '.index', 'acme-dev__hello-world'))
    expect(codeIndexRootsOf('/w', [{ nameWithOwner: 'Acme/My.Repo_v2', path: '/w/Acme/My.Repo_v2', defaultBranch: 'trunk' }]).map(({ codeRules, areas, ...root }) => root)).toEqual([
      { repository: 'Acme/My.Repo_v2', path: join('/w', '.index', 'Acme__My.Repo_v2'), defaultBranch: 'trunk', mountPath: '/w/Acme/My.Repo_v2' },
    ])
  })

  it('pauses near the memory limit only when the cgroup says so', () => {
    const files = (current: string, max: string, stat = '') => (path: string) => (path.endsWith('memory.current') ? current : path.endsWith('memory.stat') ? stat : max)
    expect(memoryNearLimit('/cg', files('950', '1000'))).toBe(true)
    expect(memoryNearLimit('/cg', files('899', '1000'))).toBe(false)
    expect(memoryNearLimit('/cg', files('950', 'max'))).toBe(false)
    // the files of a clone fill what is left, and are dropped when the room is needed
    expect(memoryNearLimit('/cg', files('990', '1000', 'anon 300\nfile_mapped 40\ninactive_file 400\nactive_file 250\n'))).toBe(false)
    expect(memoryNearLimit('/cg', files('990', '1000', 'anon 900\nfile_mapped 40\ninactive_file 50\nactive_file 30\n'))).toBe(true)
    expect(memoryNearLimit('/cg', () => { throw new Error('ENOENT') })).toBe(false)
  })
})

describe('a repository that left the workspace (DBR-1.2)', () => {
  it('removeFiles deletes its worktree and its stored index, not those of a connected one', async () => {
    const r = repo('database/shop', work => write(work, 'sales/procedures/close_day.sql', 'create procedure close_day() language sql as $$ select 1 $$;\n'))
    let connected = r.connected()
    const index = make(r, { checkouts: () => connected })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ repository: 'database/shop', state: 'ready', fileCount: 1 })
    await index.indexes.settled()
    expect([existsSync(r.indexPath), readdirSync(r.cacheDir).length]).toEqual([true, 1])
    await index.removeFiles('database/shop')
    expect([existsSync(r.indexPath), readdirSync(r.cacheDir).length]).toEqual([true, 1])

    connected = []
    await index.removeFiles('database/shop')
    expect([existsSync(r.indexPath), readdirSync(r.cacheDir)]).toEqual([false, []])
    expect(index.indexes.status()).toEqual([])
    expect((await index.indexes.search({ repository: 'database/shop', query: 'close day', maxHits: 5, maxChars: 1000 })).hits).toEqual([])

    // imported again: it is read anew
    connected = r.connected()
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', fileCount: 1 })
  })
})

describe('build, restart and catch-up', () => {
  it('a 5,000-file repository goes indexing then ready with every indexable file; a restart re-reads at most 1%', async () => {
    const r = repo('acme/big', work => makeCodeIndexFixture(work, 5000))
    const first = make(r)
    const building = first.catchUp()
    expect(first.indexes.status()[0]).toMatchObject({ repository: 'acme/big', state: 'indexing', commit: '' })
    await building
    const walked = await walkIndexableFiles(r.indexPath, null)
    const head = git(r.work, 'rev-parse', 'HEAD')
    const ready = first.indexes.status()[0]!
    expect(ready).toMatchObject({ state: 'ready', commit: head, fileCount: 5000, truncated: false, root: '.index/acme__big' })
    // the file over 512 KB is on the walk, and left out once its size is known
    expect(walked.paths.filter(p => p !== 'assets/large.txt').length).toBe(5000)
    expect(existsSync(join(r.indexPath, '.git'))).toBe(true)
    expect(first.indexes.filesRead('acme/big')).toBe(5000)
    expect(refreshes('acme/big').at(-1)).toMatchObject({ mode: 'build', result: 'ok', files: 5000, worktree: 'created' })
    await stop(first)

    // While the runner is stopped: a push that modifies ten files and removes one
    for (let i = 0; i < 10; i++) {
      const path = join(r.work, 'src', 'group0000', `file${i * 6}.ts`)
      writeFileSync(path, `${readFileSync(path, 'utf8')}export function pushedWhileAsleep${i}() { return ${i} }\n`)
    }
    rmSync(join(r.work, 'src', 'group0000', 'file1.py'))
    const after = r.push('ten changes and a removal')
    r.sync()

    // The next start: a search sent right away answers from the new commit
    const second = make(r)
    const result = await second.indexes.search({ repository: 'acme/big', query: 'pushedWhileAsleep3', maxHits: 5, maxChars: 6000 })
    expect(result.stale).toBeUndefined()
    expect(result.commit).toBe(after)
    expect(result.hits[0]?.path).toBe('src/group0000/file18.ts')
    expect(second.indexes.status()[0]).toMatchObject({ state: 'ready', commit: after, fileCount: 4999 })
    expect(second.indexes.filesRead('acme/big')).toBeLessThanOrEqual(50)
    expect(second.indexes.filesRead('acme/big')).toBe(10)
    expect((await second.indexes.search({ repository: 'acme/big', query: 'fixtureSymbol1', maxHits: 5, maxChars: 6000 })).hits.some(h => h.path === 'src/group0000/file1.py')).toBe(false)
  }, 180_000)

  it('a search right after start waits at most its limit, then answers stale', async () => {
    const r = repo()
    const inner = spawnCodeIndexGit()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const held: CodeIndexGit = async (args, options) => {
      if (args.includes('worktree') && args.includes('add')) await gate
      return inner(args, options)
    }
    const index = make(r, { git: held, searchWaitMs: 100 })
    const result = await index.indexes.search({ repository: 'acme/app', query: 'chargeCustomerCard', maxHits: 5, maxChars: 6000 })
    expect(result).toMatchObject({ stale: true, hits: [] })
    release()
    await index.indexes.settled()
    expect((await index.indexes.search({ repository: 'acme/app', query: 'chargeCustomerCard', maxHits: 5, maxChars: 6000 })).hits[0]?.path).toBe('src/payments/charge.ts')
  })

  it('a push to another branch does not change the index', async () => {
    const r = repo()
    const index = make(r)
    await index.catchUp()
    const head = git(r.work, 'rev-parse', 'HEAD')
    git(r.work, 'checkout', '-q', '-b', 'feature')
    write(r.work, 'src/feature.ts', 'export function featureOnly() {}\n')
    git(r.work, 'add', '-A')
    git(r.work, 'commit', '-q', '-m', 'feature')
    git(r.work, 'push', '-q', 'origin', 'feature')
    r.sync()
    await index.catchUp()
    expect(index.indexes.status()[0]?.commit).toBe(head)
    expect(holds(await index.indexes.search({ repository: 'acme/app', query: 'featureOnly', maxHits: 5, maxChars: 6000 }), 'featureOnly')).toBe(false)
  })
})

describe('refreshes', () => {
  it('with paths, applies only the paths it was given', async () => {
    const r = repo()
    const index = make(r)
    await index.catchUp()
    write(r.work, 'src/payments/charge.ts', 'export function refundCustomerCard(id: string) {\n  return id\n}\n')
    write(r.work, 'src/mail/welcome.ts', 'export function sendGoodbyeEmail(user: string) {\n  return user\n}\n')
    const after = r.push('two changes')
    const status = await index.indexes.refresh({ repository: 'acme/app', commit: after, paths: ['src/payments/charge.ts'] })
    expect(status.commit).toBe(after)
    expect(refreshes('acme/app').at(-1)).toMatchObject({ mode: 'incremental', result: 'ok' })
    expect((await index.indexes.search({ repository: 'acme/app', query: 'refundCustomerCard', maxHits: 5, maxChars: 6000 })).hits[0]?.path).toBe('src/payments/charge.ts')
    // The other file was not re-read: the index still has its old symbol
    expect((await index.indexes.search({ repository: 'acme/app', query: 'sendWelcomeEmail', maxHits: 5, maxChars: 6000 })).hits[0]?.path).toBe('src/mail/welcome.ts')
  })

  it('more than 1,000 changed files: the whole tree again, and the status commit is the push\'s after', async () => {
    const r = repo('acme/wide', work => makeCodeIndexFixture(work, 1200))
    const index = make(r)
    await index.catchUp()
    for (let i = 0; i < 1001; i++) {
      const ext = ['ts', 'py', 'go', 'rs', 'java', 'md'][i % 6]
      const path = join(r.work, 'src', `group${String(Math.floor(i / 100)).padStart(4, '0')}`, `file${i}.${ext}`)
      writeFileSync(path, `${readFileSync(path, 'utf8')}\n// renamedLedgerTotal${i}\n`)
    }
    const after = r.push('1,001 changes')
    const status = await index.indexes.refresh({ repository: 'acme/wide', commit: after })
    expect(status).toMatchObject({ commit: after, state: 'ready', fileCount: 1200 })
    expect(refreshes('acme/wide').at(-1)).toMatchObject({ mode: 'full', result: 'ok' })
    expect((await index.indexes.search({ repository: 'acme/wide', query: 'renamedLedgerTotal1000', maxHits: 5, maxChars: 6000 })).hits[0]?.path).toBe('src/group0010/file1000.java')
  }, 60_000)

  it('1,000 changed files still go one by one', async () => {
    const r = repo('acme/thousand', work => makeCodeIndexFixture(work, 1000))
    const index = make(r)
    await index.catchUp()
    for (let i = 0; i < 1000; i++) {
      const ext = ['ts', 'py', 'go', 'rs', 'java', 'md'][i % 6]
      const path = join(r.work, 'src', `group${String(Math.floor(i / 100)).padStart(4, '0')}`, `file${i}.${ext}`)
      writeFileSync(path, `${readFileSync(path, 'utf8')}\n// edited\n`)
    }
    const after = r.push('1,000 changes')
    expect((await index.indexes.refresh({ repository: 'acme/thousand', commit: after })).commit).toBe(after)
    expect(refreshes('acme/thousand').at(-1)).toMatchObject({ mode: 'incremental', result: 'ok' })
  }, 60_000)

  it('a force push whose old commit is no longer in the history: the whole tree again', async () => {
    const r = repo()
    const index = make(r)
    const base = git(r.work, 'rev-parse', 'HEAD')
    write(r.work, 'src/doomed.ts', 'export function rewrittenAway() {}\n')
    const doomed = r.push('to be rewritten')
    await index.indexes.refresh({ repository: 'acme/app', commit: doomed })
    expect((await index.indexes.search({ repository: 'acme/app', query: 'rewrittenAway', maxHits: 5, maxChars: 6000 })).hits).toHaveLength(1)

    git(r.work, 'reset', '-q', '--hard', base)
    write(r.work, 'src/kept.ts', 'export function forcePushedInstead() {}\n')
    const after = r.push('rewritten', '--force')
    const status = await index.indexes.refresh({ repository: 'acme/app', commit: after })
    expect(status.commit).toBe(after)
    expect(refreshes('acme/app').at(-1)).toMatchObject({ mode: 'full', result: 'ok' })
    expect(holds(await index.indexes.search({ repository: 'acme/app', query: 'rewrittenAway', maxHits: 5, maxChars: 6000 }), 'rewrittenAway')).toBe(false)
    expect((await index.indexes.search({ repository: 'acme/app', query: 'forcePushedInstead', maxHits: 5, maxChars: 6000 })).hits[0]?.path).toBe('src/kept.ts')
  })

  it('an older push delivered late leaves the index at the newer commit; a force push back to it moves the index back', async () => {
    const r = repo()
    const index = make(r)
    await index.catchUp()
    write(r.work, 'src/one.ts', 'export function firstPushedFeature() {}\n')
    const one = r.push('one')
    write(r.work, 'src/two.ts', 'export function secondPushedFeature() {}\n')
    const two = r.push('two')
    expect((await index.indexes.refresh({ repository: 'acme/app', commit: two })).commit).toBe(two)
    const read = index.indexes.filesRead('acme/app')
    // the first push's webhook arrives after the second's: nothing moves, nothing is read
    expect((await index.indexes.refresh({ repository: 'acme/app', commit: one })).commit).toBe(two)
    expect(refreshes('acme/app').at(-1)).toMatchObject({ mode: 'none', result: 'ok', reason: 'older_commit' })
    expect(index.indexes.filesRead('acme/app')).toBe(read)
    expect(holds(await index.indexes.search({ repository: 'acme/app', query: 'secondPushedFeature', maxHits: 5, maxChars: 6000 }), 'secondPushedFeature')).toBe(true)
    // the branch is reset to the first push: the same refresh now moves the index back
    git(r.work, 'push', '-q', '--force', 'origin', `${one}:main`)
    expect((await index.indexes.refresh({ repository: 'acme/app', commit: one })).commit).toBe(one)
    expect(holds(await index.indexes.search({ repository: 'acme/app', query: 'secondPushedFeature', maxHits: 5, maxChars: 6000 }), 'secondPushedFeature')).toBe(false)
    expect(holds(await index.indexes.search({ repository: 'acme/app', query: 'firstPushedFeature', maxHits: 5, maxChars: 6000 }), 'firstPushedFeature')).toBe(true)
  })

  it('full: true (Rebuild index) reads every file again', async () => {
    const r = repo()
    const index = make(r)
    await index.catchUp()
    const before = index.indexes.filesRead('acme/app')
    const head = git(r.work, 'rev-parse', 'HEAD')
    const status = await index.indexes.refresh({ repository: 'acme/app', commit: head, full: true })
    expect(status).toMatchObject({ commit: head, state: 'ready', fileCount: 2 })
    expect(index.indexes.filesRead('acme/app') - before).toBe(2)
    expect(refreshes('acme/app').at(-1)).toMatchObject({ mode: 'rebuild', result: 'ok' })
  })

  it('a clone made again (the old worktree\'s folder gone): the index worktree is made again', async () => {
    const r = repo()
    const first = make(r)
    await first.catchUp()
    await stop(first)
    rmSync(r.mountPath, { recursive: true, force: true })
    git(dirname(r.mountPath), 'clone', '-q', r.remote, r.mountPath)
    const second = make(r)
    await second.catchUp()
    expect(second.indexes.status()[0]).toMatchObject({ state: 'ready', commit: git(r.work, 'rev-parse', 'HEAD') })
    expect(refreshes('acme/app').at(-1)).toMatchObject({ result: 'ok', worktree: 'created' })
  })
})

describe('corner cases', () => {
  it('names with dots, dashes and capitals, unicode file names and paths with spaces', async () => {
    const r = repo('Acme-Org/my.repo_v2', work => {
      write(work, 'src/données/café.ts', 'export function calculerAddition(a: number) {\n  return a\n}\n')
      write(work, 'docs/with space/read me.md', '# Release notes\n\nThe quarterlyForecastReport changed.\n')
    })
    const index = make(r)
    await index.catchUp()
    expect(r.indexPath.endsWith(`${sep}${join('.index', 'Acme-Org__my.repo_v2')}`)).toBe(true)
    write(r.work, 'src/données/café.ts', 'export function calculerSoustraction(a: number) {\n  return -a\n}\n')
    write(r.work, 'docs/with space/read me.md', '# Release notes\n\nThe annualForecastReport replaced it.\n')
    const after = r.push('unicode and spaces')
    await index.indexes.refresh({ repository: 'Acme-Org/my.repo_v2', commit: after })
    expect(refreshes('Acme-Org/my.repo_v2').at(-1)).toMatchObject({ mode: 'incremental', result: 'ok' })
    const search = (query: string) => index.indexes.search({ repository: 'Acme-Org/my.repo_v2', query, maxHits: 5, maxChars: 6000 })
    expect((await search('calculerSoustraction')).hits[0]?.path).toBe('src/données/café.ts')
    expect(holds(await search('calculerAddition'), 'calculerAddition')).toBe(false)
    expect((await search('annualForecastReport')).hits[0]?.path).toBe('docs/with space/read me.md')
  })

  it('an empty repository reports an error and keeps running; one of binary files only is ready with no files', async () => {
    const empty = repo('acme/empty', undefined, { empty: true })
    const a = make(empty)
    await a.catchUp()
    expect(a.indexes.status()[0]).toMatchObject({ state: 'error', commit: '', lastError: { code: 'commit_not_found' } })
    expect((await a.indexes.search({ repository: 'acme/empty', query: 'anything', maxHits: 5, maxChars: 6000 })).hits).toEqual([])

    const binary = repo('acme/binary', work => {
      write(work, 'images/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))
      write(work, 'data/blob.bin', Buffer.alloc(64, 0))
    })
    const b = make(binary)
    await b.catchUp()
    expect(b.indexes.status()[0]).toMatchObject({ state: 'ready', fileCount: 0 })
  })

  it('a push that could not be fetched stays a failure when the next sync cannot fetch either, with why (HLP-4), and goes once one can', async () => {
    const r = repo()
    let behind = false
    const index = make(r, { checkouts: () => r.connected().map(c => ({ ...c, ...(behind ? { behind, failedCode: 'auth_failed' } : {}) })) })
    await index.catchUp()
    const first = index.indexes.commitOf('acme/app')
    write(r.work, 'src/payments/refund.ts', 'export function refundCustomerCard() {}\n')
    const pushed = r.push('refunds')
    // the host refuses the workspace: neither the push's own fetch nor the sync's brings the commit
    git(r.mountPath, 'remote', 'set-url', 'origin', join(tmp, 'nowhere.git'))
    behind = true
    await index.indexes.refresh({ repository: 'acme/app', commit: pushed })
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', commit: first, lastError: { code: 'fetch_failed' } })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', commit: first, lastError: { code: 'fetch_failed' }, checkoutError: 'auth_failed' })
    git(r.mountPath, 'remote', 'set-url', 'origin', r.remote)
    r.sync()
    behind = false
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', commit: pushed })
    expect(index.indexes.status()[0]?.lastError).toBeUndefined()
    expect(index.indexes.status()[0]?.checkoutError).toBeUndefined()
  })

  it('a runner stopped during a checkout: the next start puts the files back and drops the stale lock', async () => {
    const r = repo()
    const first = make(r)
    await first.catchUp()
    await stop(first)
    // What a stopped checkout leaves: a file half written and the worktree's index.lock
    writeFileSync(join(r.indexPath, 'src', 'payments', 'charge.ts'), 'export function halfWrittenGarbage() {}\n')
    const gitdir = readFileSync(join(r.indexPath, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim()
    writeFileSync(join(gitdir, 'index.lock'), '')
    const second = make(r)
    await second.catchUp()
    expect(second.indexes.status()[0]?.lastError).toBeUndefined()
    const search = (query: string) => second.indexes.search({ repository: 'acme/app', query, maxHits: 5, maxChars: 6000 })
    expect((await search('chargeCustomerCard')).hits[0]?.path).toBe('src/payments/charge.ts')
    expect(holds(await search('halfWrittenGarbage'), 'halfWrittenGarbage')).toBe(false)
    expect(existsSync(join(gitdir, 'index.lock'))).toBe(false)
  })

  it('a source file over 4 MB and another one over 512 KB are left out, and past the file limit the status says truncated', async () => {
    const r = repo('acme/limits', work => {
      for (let i = 0; i < 60; i++) write(work, `src/f${String(i).padStart(2, '0')}.ts`, `export function limitedSymbol${i}() {}\n`)
      write(work, 'huge.ts', `export function hugeFileSymbol() {}\n${'// a line of a file that is too large\n'.repeat(120_000)}`)
      write(work, 'huge.md', `# hugeFileSymbol\n\n${'A line of a document that is too large.\n'.repeat(15_000)}`)
    })
    const index = make(r, { limits: { maxFiles: 50 } })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', fileCount: 50, truncated: true })
    expect(holds(await index.indexes.search({ repository: 'acme/limits', query: 'hugeFileSymbol', maxHits: 5, maxChars: 6000 }), 'hugeFileSymbol')).toBe(false)
  })

  it('a link pointing outside the checkout is not followed', async () => {
    const outside = join(tmp, `outside-${++n}`)
    write(outside, 'secret.ts', 'export function outsideSecretSymbol() {}\n')
    const r = repo('acme/links', work => {
      write(work, 'src/inside.ts', 'export function insideSymbol() {}\n')
      symlinkSync(outside, join(work, 'src', 'escape'))
      symlinkSync(join(outside, 'secret.ts'), join(work, 'src', 'escape.ts'))
    })
    const index = make(r)
    await index.catchUp()
    const search = (query: string) => index.indexes.search({ repository: 'acme/links', query, maxHits: 5, maxChars: 6000 })
    expect((await search('insideSymbol')).hits).toHaveLength(1)
    const outsideHits = await search('outsideSecretSymbol')
    expect(holds(outsideHits, 'outsideSecretSymbol')).toBe(false)
    expect(outsideHits.hits.some(h => h.path.startsWith('src/escape'))).toBe(false)
  })

  it('runs no hook of the repository', async () => {
    const r = repo()
    const marker = join(tmp, `hook-ran-${++n}`)
    for (const hook of ['post-checkout', 'reference-transaction', 'post-merge']) {
      write(join(r.mountPath, '.git', 'hooks'), hook, `#!/bin/sh\ntouch ${marker}\n`)
      Bun.spawnSync(['chmod', '+x', join(r.mountPath, '.git', 'hooks', hook)])
    }
    const index = make(r)
    await index.catchUp()
    write(r.work, 'src/more.ts', 'export function moreCode() {}\n')
    await index.indexes.refresh({ repository: 'acme/app', commit: r.push('more') })
    expect(index.indexes.status()[0]?.state).toBe('ready')
    expect(existsSync(marker)).toBe(false)
  })
})

describe('what was left out (CIX-1)', () => {
  const LS_TREE = (args: readonly string[]) => args.includes('ls-tree')

  /** A repository with a file for each reason but the file limit, in names of other scripts too. */
  const mixed = (work: string) => {
    write(work, 'src/app.ts', 'export function appStart() {}\n')
    write(work, 'src/ünï/ファイル.ts', 'export function unicodeFile() {}\n')
    write(work, 'src/data.txt', Buffer.from([65, 0, 66, 0, 67]))
    write(work, 'src/huge.json', `["${'x'.repeat(600 * 1024)}"]\n`)
    write(work, 'rules/a.xyz', 'rule a\n')
    write(work, 'rules/規則-🙂.xyz', 'rule b\n')
    write(work, 'bin/run', '#!/bin/sh\n')
    write(work, 'assets/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]))
    write(work, 'bun.lock', '{}\n')
    write(work, 'node_modules/left-pad/index.js', 'module.exports = 1\n')
    write(work, '.gitignore', 'local/\n')
    write(work, '.nexgileignore', 'fixtures/\n/src/old.ts\n')
    write(work, 'fixtures/a.xyz', 'fixture\n')
    write(work, 'fixtures/deep/b.ts', 'export const fixture = 1\n')
    write(work, 'src/old.ts', 'export const old = 1\n')
    symlinkSync('app.ts', join(work, 'src', 'link.ts'))
  }

  it("every file of the commit is indexed or has one reason, with the index's own two: ignore files and binary content", async () => {
    const r = repo('acme/left-out', mixed)
    const index = make(r)
    await index.catchUp()
    const status = index.indexes.status()[0]!
    // src/app.ts and src/ünï/ファイル.ts; the link is no file of the repository
    expect(status.fileCount).toBe(2)
    expect(status.leftOut).toEqual({
      files: 13,
      groups: [
        { reason: 'ignored', label: '.nexgileignore', files: 3 },
        { reason: 'binary', label: null, files: 2 },
        { reason: 'ignored', label: null, files: 2 },
        { reason: 'unknown_type', label: '.xyz', files: 2 },
        { reason: 'dependency', label: 'node_modules', files: 1 },
        { reason: 'lock_file', label: null, files: 1 },
        { reason: 'too_large', label: null, files: 1 },
        { reason: 'unknown_type', label: '', files: 1 },
      ],
    })
    const tracked = git(r.work, 'ls-files', '-s').split('\n').filter(line => !line.startsWith('120000')).length
    expect(status.fileCount + status.leftOut!.files).toBe(tracked)
    expect(JSON.stringify(status.leftOut)).not.toMatch(/src|rules|fixtures/)
  })

  it('a push counts again; a restart and a rebuild count the same; a sync with nothing new lists nothing', async () => {
    const r = repo('acme/recount', mixed)
    const git0 = spawnCodeIndexGit()
    let listed = 0
    const counting: CodeIndexGit = (args, options) => {
      if (LS_TREE(args)) listed++
      return git0(args, options)
    }
    const index = make(r, { git: counting })
    await index.catchUp()
    expect(listed).toBe(1)
    const first = index.indexes.status()[0]!.leftOut!
    await index.catchUp()
    expect(listed).toBe(1)

    write(r.work, 'rules/c.xyz', 'rule c\n')
    rmSync(join(r.work, 'src', 'data.txt'))
    write(r.work, '.nexgileignore', '/src/old.ts\n')
    const status = await index.indexes.refresh({ repository: 'acme/recount', commit: r.push('more') })
    expect(listed).toBe(2)
    // fixtures/ is back: a .ts file more in the index, a .xyz file more of unknown type
    expect(status.fileCount).toBe(3)
    expect(status.leftOut!.files).toBe(first.files - 1)
    expect(status.leftOut!.groups.find(g => g.label === '.xyz')).toEqual({ reason: 'unknown_type', label: '.xyz', files: 4 })
    expect(status.leftOut!.groups.find(g => g.reason === 'binary')).toEqual({ reason: 'binary', label: null, files: 1 })

    const rebuilt = await index.indexes.refresh({ repository: 'acme/recount', commit: status.commit, full: true })
    expect(rebuilt.leftOut).toEqual(status.leftOut!)
    await stop(index)
    const again = make(r)
    await again.catchUp()
    expect(again.indexes.status()[0]!.leftOut).toEqual(status.leftOut!)
  })

  it('past the file limit, the files that did not fit are over_limit', async () => {
    const r = repo('acme/over', work => {
      for (let i = 0; i < 12; i++) write(work, `src/f${String(i).padStart(2, '0')}.ts`, `export const n${i} = ${i}\n`)
      write(work, 'src/a.xyz', 'x\n')
    })
    const index = make(r, { limits: { maxFiles: 5 } })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({
      fileCount: 5,
      truncated: true,
      leftOut: { files: 8, groups: [{ reason: 'over_limit', label: null, files: 7 }, { reason: 'unknown_type', label: '.xyz', files: 1 }] },
    })
  })

  it('a listing that fails leaves the counts out and the index ready; an empty tree counts nothing', async () => {
    const r = repo('acme/no-list', mixed)
    const git0 = spawnCodeIndexGit()
    let fail = true
    const index = make(r, { git: (args, options) => (fail && LS_TREE(args) ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal', timedOut: false, cut: false }) : git0(args, options)) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 2 })
    expect(status.lastError).toBeUndefined()
    expect(status.leftOut).toBeUndefined()
    fail = false
    git(r.work, 'rm', '-rq', '.')
    const emptied = await index.indexes.refresh({ repository: 'acme/no-list', commit: r.push('empty', '--force') }).catch(() => null)
    expect(emptied).toMatchObject({ state: 'ready', fileCount: 0, leftOut: { files: 0, groups: [] } })
  })

  it("1,500 files in long paths of another script: Git's output is read whole across its chunks", async () => {
    const r = repo('acme/wide', work => {
      for (let i = 0; i < 1500; i++) write(work, `データ/とても長いフォルダーの名前/項目${i}.ts`, 'export const v = 1\n')
    })
    const index = make(r)
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 1500, leftOut: { files: 0, groups: [] } })
  }, 60_000)
})

describe("whose code it is (CIX-5): copied libraries, generated files and the project's choices", () => {
  /** Go with a vendor folder, generated clients by name and by header, and a shop's own vendor module. */
  const shop = (work: string) => {
    write(work, 'main.go', 'package main\n\nfunc startShop() {}\n')
    write(work, 'src/vendor/list.go', 'package vendor\n\nfunc listVendors() {}\n')
    write(work, 'vendor/modules.txt', '# github.com/a/b v1.0.0\n')
    for (let i = 0; i < 30; i++) write(work, `vendor/github.com/a/b/f${i}.go`, `package b\n\nfunc copiedLibrary${i}() {}\n`)
    write(work, 'api/orders.pb.go', 'package api\n\nfunc protoOrders() {}\n')
    write(work, 'api/client.go', '// Code generated by protoc. DO NOT EDIT.\npackage api\n\nfunc generatedClient() {}\n')
    write(work, 'api/kept.go', '// Code generated by a tool. DO NOT EDIT.\npackage api\n\nfunc keptClient() {}\n')
    write(work, 'gen2/a/x.ts', '/* @generated */\nexport const x = 1\n')
    write(work, 'gen2/y.ts', '/* @generated */\nexport const y = 1\n')
    write(work, '.gitattributes', 'api/kept.go linguist-generated=false\n')
    write(work, '.gitignore', 'local/\n')
    write(work, 'local/forced.go', 'package local\n\nfunc committedAnyway() {}\n')
    git(work, 'add', '-f', 'local/forced.go')
  }
  type Read = { commit: string; report: Record<string, readonly string[] | undefined>; cut: boolean }

  it('leaves out vendor and generated files, keeps what .gitattributes and Git say is the repository\'s, and reports what only the content said', async () => {
    const r = repo('acme/shop', shop)
    const reads: Read[] = []
    // room for ten files: the thirty of vendor do not use it up
    const index = make(r, { limits: { maxFiles: 10 }, onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ fileCount: 4, truncated: false })
    expect(status.leftOut!.groups).toEqual([
      { reason: 'dependency', label: 'vendor', files: 31 },
      { reason: 'generated', label: null, files: 4 },
      { reason: 'ignored', label: null, files: 2 },
    ])
    for (const [word, found] of [['copiedLibrary3', false], ['protoOrders', false], ['generatedClient', false], ['keptClient', true], ['listVendors', true], ['committedAnyway', true]] as const) {
      expect([word, holds(await index.indexes.search({ repository: 'acme/shop', query: word, maxHits: 5, maxChars: 6000 }), word)]).toEqual([word, found])
    }
    expect(reads).toEqual([{ commit: status.commit, report: { generated: ['gen2/', 'api/client.go', 'api/kept.go'] }, cut: false }])
  })

  it("an Oracle repository: its packages are searched, what Oracle encoded is counted as that and reported (CIX-4)", async () => {
    const wrapped = 'CREATE OR REPLACE PACKAGE BODY hr.secret_api wrapped \na000000\n1f\nabcd\nnK9hq0pXG8R0quixotic1dPj9d2\n\n/\n'
    const r = repo('acme/ledger', work => {
      mkdirSync(join(work, 'hr'))
      mkdirSync(join(work, 'delivered'))
      writeFileSync(join(work, 'hr', 'pay_api.pks'), 'CREATE OR REPLACE PACKAGE hr.pay_api AS\n  PROCEDURE settle_overtime(p NUMBER);\nEND;\n/\n')
      writeFileSync(join(work, 'hr', 'pay_api.pkb'), '-- Generated by the export of the DBA. DO NOT EDIT\nCREATE OR REPLACE PACKAGE BODY hr.pay_api AS\n  PROCEDURE settle_overtime(p NUMBER) IS BEGIN NULL; END;\nEND;\n/\n')
      writeFileSync(join(work, 'hr', 'secret_api.plb'), wrapped)
      for (const name of ['a', 'b', 'c']) writeFileSync(join(work, 'delivered', `${name}.pkb`), wrapped)
    })
    const reads: Read[] = []
    let folders: Array<{ folder: string; choice: 'count' | 'leave_out' }> = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read), checkouts: () => r.connected().map(c => ({ ...c, codeFolders: folders })) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 2, leftOut: { files: 4, groups: [{ reason: 'generated', label: 'wrapped', files: 4 }] } })
    expect(reads).toEqual([{ commit: status.commit, report: { generated: ['delivered/', 'hr/secret_api.plb'] }, cut: false }])
    const { hits } = await index.indexes.search({ repository: 'acme/ledger', query: 'settle_overtime', maxHits: 5, maxChars: 6000 })
    expect(hits.map(h => [h.path, h.related?.map(o => `${o.half} ${o.path}:${o.line}`)])).toEqual(expect.arrayContaining([['hr/pay_api.pkb', ['spec hr/pay_api.pks:1']], ['hr/pay_api.pks', ['body hr/pay_api.pkb:2']]]))
    expect((await index.indexes.search({ repository: 'acme/ledger', query: 'quixotic', maxHits: 5, maxChars: 6000 })).hits).toEqual([])

    folders = [{ folder: 'delivered', choice: 'count' }]
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 2, leftOut: { files: 4 } })
  })

  it('an order desk with JSP pages: the rule in a page is found, a .vm file that is no template is counted as unknown and reported (CIX-3)', async () => {
    const r = repo('acme/desk', work => cpSync(join(import.meta.dir, '../../../../infra/dev/fixtures/jsp-demo'), work, { recursive: true }))
    const reads: Read[] = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 13, leftOut: { files: 1, groups: [{ reason: 'unknown_type', label: '.vm', files: 1 }] } })
    // a folder with nothing else in it is one row
    expect(reads).toEqual([{ commit: status.commit, report: { unknown_type: ['tools/'] }, cut: false }])
    expect(reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', reads[0]!)).toEqual({ repositoryId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', commit: status.commit, generated: [], binary: [], tooLarge: [], unknownType: ['tools/'], cut: false })
    const { hits } = await index.indexes.search({ repository: 'acme/desk', query: 'approve manager', maxHits: 20, maxChars: 20_000 })
    const best = hits.reduce((a, b) => (b.score > a.score ? b : a))
    expect(best).toMatchObject({ path: 'src/main/webapp/WEB-INF/views/orders/approve.jsp' })
    expect(best.text).toContain('Only managers can approve an order.')
    expect((await index.indexes.search({ repository: 'acme/desk', query: 'push constant argument', maxHits: 20, maxChars: 20_000 })).hits.map(h => h.path)).not.toContain('tools/sum.vm')

    // it becomes a template: the next report no longer has it
    writeFileSync(join(r.work, 'tools', 'sum.vm'), '#set( $sum = 0 )\n$sum\n')
    r.push('a template')
    r.sync()
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 14, leftOut: { files: 0 } })
    expect(reads.at(-1)!.report).toEqual({})
  })

  it('a freight company whose monthly figure is computed in a load: found in words, without passwords or what a notebook printed; the damaged ones are reported (CIX-10)', async () => {
    const demo = join(import.meta.dir, '../../../../infra/dev/fixtures/figures-demo')
    const cut = (path: string) => readFileSync(join(demo, path), 'utf8').slice(0, -60)
    const r = repo('acme/figures', work => {
      cpSync(demo, work, { recursive: true })
      writeFileSync(join(work, 'etl', 'Cut.dtsx'), cut('etl/LoadMonthlyFigures.dtsx'))
      writeFileSync(join(work, 'notebooks', 'cut.ipynb'), cut('notebooks/monthly_forecast.ipynb'))
    })
    const reads: Read[] = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 7, leftOut: { files: 1, groups: [{ reason: 'unknown_type', label: '.ipynb', files: 1 }], asText: [{ label: 'SSIS', files: 1 }] } })
    expect(reads).toEqual([{ commit: status.commit, report: { unknown_type: ['notebooks/cut.ipynb'], damaged: ['etl/Cut.dtsx'] }, cut: false }])
    const find = async (query: string) => (await index.indexes.search({ repository: 'acme/figures', query, maxHits: 20, maxChars: 60_000 })).hits
    const hits = await find('dwh.MonthlyFigure')
    expect(hits.map(h => h.path)).toEqual(expect.arrayContaining(['etl/LoadMonthlyFigures.dtsx', 'reports/MonthlyFigures.rdl', 'sas/monthly_figures.sas', 'sql/monthly_figure.sql']))
    const computed = (await find('AmountEur ROUND exchange rate')).filter(h => h.path === 'etl/LoadMonthlyFigures.dtsx')
    expect(computed[0]).toMatchObject({ inWords: 'SSIS' })
    expect(computed.map(h => h.text).join('\n')).toContain('AmountEur = ROUND(Amount * (ISNULL(Rate) ? 1 : Rate), 2)')
    for (const query of ['password connection', 'Sommer Regen', 'Beispielfrau', 'Mustermann customer']) {
      const text = JSON.stringify(await find(query))
      expect([query, text]).toEqual([query, expect.not.stringMatching(/Sommer.Regen.7|Winter.Sonne.9|Herbst.Laub.3|Fruehling.Bluete.5|Beispielfrau|Mustermann|Kaufhaus/)])
    }

    // the load is mended and the notebook gone: the next report is empty
    cpSync(join(demo, 'etl', 'LoadMonthlyFigures.dtsx'), join(r.work, 'etl', 'Cut.dtsx'))
    rmSync(join(r.work, 'notebooks', 'cut.ipynb'))
    r.push('mended')
    r.sync()
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 7, leftOut: { files: 0, groups: [] } })
    expect(index.indexes.status()[0]!.leftOut?.asText).toBeUndefined()
    expect(reads.at(-1)!.report).toEqual({})
  })

  it('a company whose rules were set up on platforms: their exports are found in words, without who changed them; a damaged one is left out and reported (DBR-9)', async () => {
    const demo = join(import.meta.dir, '../../../../infra/dev/fixtures/exports-demo')
    const set = 'servicenow/sys_remote_update_set_purchasing.xml'
    const cut = 'servicenow/sys_remote_update_set_cut.xml'
    const people = /lindqvist|admin@|okafor/i
    expect(readFileSync(join(demo, set), 'utf8')).toMatch(people)
    const r = repo('acme/purchasing', work => {
      cpSync(demo, work, { recursive: true })
      writeFileSync(join(work, cut), readFileSync(join(demo, set), 'utf8').slice(0, -60))
      writeFileSync(join(work, 'power-platform', 'Photos_1_0.zip'), readFileSync(join(demo, 'power-platform', 'Purchasing_1_2_0_5.zip')).subarray(0, 300))
    })
    const reads: Read[] = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    // the words of the README, the program of SAP, and four exports
    expect(status).toMatchObject({ state: 'ready', fileCount: 6, leftOut: { files: 2, groups: [{ reason: 'binary', label: null, files: 1 }, { reason: 'unknown_type', label: '.xml', files: 1 }] } })
    expect(status.leftOut?.asText).toBeUndefined()
    expect(reads).toEqual([{ commit: status.commit, report: { unknown_type: [cut], binary: ['power-platform/Photos_1_0.zip'] }, cut: false }])
    const find = async (query: string) => (await index.indexes.search({ repository: 'acme/purchasing', query, maxHits: 20, maxChars: 60_000 })).hits
    const rule = (await find('large requests without a cost center'))[0]!
    expect(rule).toMatchObject({ path: set, inWords: 'ServiceNow' })
    expect(rule.text).toContain('Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty')
    expect((await find('Approve large purchase requests'))[0]).toMatchObject({ path: 'power-platform/Purchasing_1_2_0_5.zip', inWords: 'Power Platform' })
    expect((await find('invoice tolerance price'))[0]).toMatchObject({ path: 'sap/data/t169g.tabu.json', inWords: 'SAP' })
    // the program that says what the company's own table means is found by the table's name
    expect((await find('ZPUR_LIMITS')).map(h => h.path)).toEqual(expect.arrayContaining(['sap/data/zpur_limits.tabu.json', 'sap/src/zcl_pur_release.clas.abap']))
    for (const query of ['lindqvist', 'sys_created_by admin', 'who changed the update set', 'okafor']) expect([query, JSON.stringify(await find(query))]).toEqual([query, expect.not.stringMatching(people)])

    // exported again: the next report is empty
    cpSync(join(demo, set), join(r.work, cut))
    rmSync(join(r.work, 'power-platform', 'Photos_1_0.zip'))
    r.push('exported again')
    r.sync()
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 7, leftOut: { files: 0, groups: [] } })
    expect(reads.at(-1)!.report).toEqual({})
  })

  it('a shop with its rules in a process and decision tables: found and shown in words, and the damaged ones are reported as plain text (CIX-8)', async () => {
    const r = repo('acme/rules', work => cpSync(join(import.meta.dir, '../../../../infra/dev/fixtures/rules-demo'), work, { recursive: true }))
    const reads: Read[] = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 10, leftOut: { files: 0, groups: [], asText: [{ label: 'BPMN', files: 2 }] } })
    expect(reads).toEqual([{ commit: status.commit, report: { damaged: ['imported/', 'processes/old-approval.bpmn'] }, cut: false }])
    expect(reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', reads[0]!)).toMatchObject({ commit: status.commit, damaged: ['imported/', 'processes/old-approval.bpmn'], cut: false })
    const find = async (query: string) => (await index.indexes.search({ repository: 'acme/rules', query, maxHits: 5, maxChars: 20_000 })).hits
    const row = (await find('platinum framework contract'))[0]!
    expect(row).toMatchObject({ path: 'decisions/discount.dmn', inWords: 'DMN' })
    expect(row.text).toContain('| 11 | >= 5000 | "platinum" | 17.5 | Framework contract |')
    expect((await find('large order amount 25000'))[0]).toMatchObject({ path: 'processes/order-approval.bpmn', inWords: 'BPMN' })
    expect((await find('changed mind refund'))[0]).toMatchObject({ path: 'service/src/main/resources/shop/Returns.xlsx', inWords: 'Drools decision table' })

    // mended: it is read in words, and the next report no longer has it
    writeFileSync(join(r.work, 'processes', 'old-approval.bpmn'), readFileSync(join(r.work, 'processes', 'order-approval.bpmn'), 'utf8').replace('orderApproval', 'oldApproval'))
    r.push('mended')
    r.sync()
    await index.catchUp()
    expect(index.indexes.status()[0]!.leftOut!.asText).toEqual([{ label: 'BPMN', files: 1 }])
    expect(reads.at(-1)!.report).toEqual({ damaged: ['imported/'] })
  })

  it('a bank on a mainframe: a member without an extension is told by its text, in EBCDIC too, assembler is counted as read by its names, and both are reported (CIX-6)', async () => {
    const r = repo('acme/bank', work => {
      cpSync(join(import.meta.dir, '../../../../infra/dev/fixtures/bank-demo'), work, { recursive: true })
      writeFileSync(join(work, 'asm', 'ROUNDUP'), 'ROUNDUP  CSECT\n         BR    14\n         END\n')
      writeFileSync(join(work, 'cobol', 'NOTES'), 'what is still to do\n')
      writeFileSync(join(work, 'cobol', 'GEBUEHR'), onMainframe('       IDENTIFICATION DIVISION.\n       PROGRAM-ID. GEBUEHR.\n      * EINE GEBÜHR FÜR ÜBERWEISUNGEN.\n'))
    })
    const reads: Read[] = []
    let codePage: 'ibm1141' | undefined
    const index = make(r, { checkouts: () => r.connected().map(c => ({ ...c, ...(codePage ? { codePage } : {}) })), onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    // a member in EBCDIC is no text until the project says which code page it is in
    expect(status).toMatchObject({ state: 'ready', fileCount: 16, leftOut: { files: 2, groups: [{ reason: 'unknown_type', label: '', files: 2 }], asText: [{ label: 'Assembler', files: 3 }] } })
    expect(reads).toEqual([{ commit: status.commit, report: { member: ['cobol/FEECHECK', 'dds/'], names_only: ['asm/ROUNDUP'] }, cut: false }])
    expect(reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', reads[0]!)).toEqual({
      repositoryId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', commit: status.commit, generated: [], binary: [], tooLarge: [], members: ['cobol/FEECHECK', 'dds/'], namesOnly: ['asm/ROUNDUP'], cut: false,
    })
    const find = async (query: string) => (await index.indexes.search({ repository: 'acme/bank', query, maxHits: 5, maxChars: 20_000 })).hits
    expect((await find('2100-CALC-INTEREST'))[0]).toMatchObject({ path: 'cobol/INTCALC.cbl' })
    expect((await find('2000-TAKE-FEE'))[0]).toMatchObject({ path: 'cobol/FEECHECK' })
    expect(await find('INTC0430')).toEqual([])

    // the owner says which code page: the member comes in with its umlauts
    codePage = 'ibm1141'
    await index.catchUp()
    expect((await find('Überweisungen'))[0]).toMatchObject({ path: 'cobol/GEBUEHR', text: expect.stringContaining('EINE GEBÜHR FÜR ÜBERWEISUNGEN.') })
    expect(reads.at(-1)!.report).toEqual({ member: ['cobol/FEECHECK', 'cobol/GEBUEHR', 'dds/'], names_only: ['asm/ROUNDUP'] })
  })

  it('an order desk on Salesforce and SAP: the rules in its metadata are found, a LaTeX class is no Apex, layouts are counted as metadata without rules (CIX-7)', async () => {
    const r = repo('acme/platforms', work => cpSync(join(import.meta.dir, '../../../../infra/dev/fixtures/platforms-demo'), work, { recursive: true }))
    const reads: Read[] = []
    const index = make(r, { onContentRead: (_root, read) => reads.push(read as Read) })
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', fileCount: 17, leftOut: { files: 5, groups: [{ reason: 'ignored', label: 'metadata', files: 4 }, { reason: 'unknown_type', label: '.cls', files: 1 }] } })
    expect(reads).toEqual([{ commit: status.commit, report: { unknown_type: ['letters/'] }, cut: false }])
    const find = async (query: string) => (await index.indexes.search({ repository: 'acme/platforms', query, maxHits: 5, maxChars: 20_000 })).hits
    const flow = (await find('amount 10000'))[0]!
    expect(flow.path).toBe('force-app/main/default/flows/Order_Approval.flow-meta.xml')
    expect(flow.symbols).toContain('Amount greater than 10,000 (Order_Approval): Large order: $Record.Amount__c > 10000 → Ask the sales manager; otherwise Everyday order → Set to approved')
    expect((await find('say why the customer gets a rebate'))[0]!.path).toEndWith('Discount_Needs_Reason.validationRule-meta.xml')
    expect((await find('who releases more than 25000'))[0]!.path).toBe('sap/zcredit/zcredit.msag.xml')
    expect((await find('days until an order is urgent'))[0]!.path).toBe('client/COrder.cls')
    expect(await find('deskletter graphicx')).toEqual([])
  })

  it('an older .NET shop: pages, settings and projects are searched, the designer file is generated, no password leaves the runner (CIX-2)', async () => {
    const r = repo('acme/shop', work => cpSync(join(import.meta.dir, '../../../../infra/dev/fixtures/dotnet-demo'), work, { recursive: true }))
    const index = make(r)
    await index.catchUp()
    const status = index.indexes.status()[0]!
    expect(status).toMatchObject({ state: 'ready', leftOut: { files: 1, groups: [{ reason: 'generated', label: null, files: 1 }] } })
    const search = async (query: string) => (await index.indexes.search({ repository: 'acme/shop', query, maxHits: 20, maxChars: 20_000 })).hits
    const discount = await search('discount')
    for (const path of ['Shop.Web/Orders/Order.aspx', 'Shop.Web/Orders/Order.aspx.vb', 'Shop.Web/Web.config']) expect(discount.map(h => h.path)).toContain(path)
    expect((await search('btnSave_Click')).map(h => [h.path, h.related?.map(o => `${o.half} ${o.path}:${o.line}`)])).toEqual(expect.arrayContaining([
      ['Shop.Web/Orders/Order.aspx', ['code Shop.Web/Orders/Order.aspx.vb:16']],
      ['Shop.Web/Orders/Order.aspx.vb', ['page Shop.Web/Orders/Order.aspx:39']],
    ]))
    const settings = JSON.stringify([await search('ShopDb connection string'), await search('smtp password carrier api key')])
    expect(settings).toContain('Password=[REDACTED];MultipleActiveResultSets=True')
    expect(settings).not.toContain('example-only')
  })

  it('Count this folder brings a folder back and Leave this folder out takes one away, each within one refresh and without reading the rest again', async () => {
    const r = repo('acme/choices', shop)
    let folders: Array<{ folder: string; choice: 'count' | 'leave_out' }> = []
    const index = make(r, { checkouts: () => r.connected().map(c => ({ ...c, codeFolders: folders })) })
    await index.catchUp()
    expect(index.indexes.status()[0]!.fileCount).toBe(4)
    const first = index.indexes.filesRead('acme/choices')

    folders = [{ folder: 'vendor', choice: 'count' }, { folder: 'api', choice: 'count' }, { folder: 'src/vendor', choice: 'leave_out' }]
    await index.catchUp()
    const status = index.indexes.status()[0]!
    // 31 of vendor (its list is a text file) and two of api more, one of src/vendor less
    expect(status.fileCount).toBe(4 + 31 + 2 - 1)
    expect(status.leftOut!.groups).toContainEqual({ reason: 'setting', label: 'vendor', files: 1 })
    expect(index.indexes.filesRead('acme/choices')).toBe(first + 31 + 2)
    // nothing new: nothing is listed or read again
    const jobs = refreshes('acme/choices').length
    await index.catchUp()
    expect(refreshes('acme/choices').slice(jobs).map(e => e.mode)).toEqual(['none'])

    // the choices outlive a restart, and taking them back leaves the files out again
    await stop(index)
    const again = make(r, { checkouts: () => r.connected().map(c => ({ ...c, codeFolders: folders })) })
    await again.catchUp()
    expect(again.indexes.status()[0]!.fileCount).toBe(36)
    expect(again.indexes.filesRead('acme/choices')).toBe(0)
    folders = []
    await again.catchUp()
    expect(again.indexes.status()[0]!.fileCount).toBe(4)
  })

  it('a push that adds a sign, an attribute or a header changes the files around it', async () => {
    const r = repo('acme/signs', work => {
      for (let i = 0; i < 4; i++) write(work, `third_party/a/f${i}.c`, `int copied${i};\n`)
      write(work, 'src/a.ts', 'export const a = 1\n')
      write(work, 'src/b.ts', 'export const b = 1\n')
    })
    const index = make(r)
    await index.catchUp()
    const count = () => index.indexes.status()[0]!.fileCount
    const pushed = async (message: string) => index.indexes.refresh({ repository: 'acme/signs', commit: r.push(message) })
    expect(count()).toBe(6)
    write(r.work, 'third_party/a/LICENSE', 'a\n')
    write(r.work, 'third_party/b/LICENSE', 'b\n')
    await pushed('licences')
    expect(count()).toBe(2)
    write(r.work, 'src/a.ts', '// @generated\nexport const a = 1\n')
    await pushed('generated')
    expect(count()).toBe(1)
    write(r.work, '.gitattributes', 'src/a.ts linguist-generated=false\nsrc/b.ts linguist-vendored\nthird_party/** -linguist-vendored\n')
    await pushed('attributes')
    // a.ts, the four files and the two licences; not b.ts
    expect(count()).toBe(7)
    rmSync(join(r.work, '.gitattributes'))
    rmSync(join(r.work, 'third_party/b/LICENSE'))
    await pushed('no attributes, one licence')
    expect(count()).toBe(6)
    // the index of a runner that starts now holds the same
    const fresh = make(r, { cacheDir: null })
    await fresh.catchUp()
    expect(fresh.indexes.status()[0]!.leftOut).toEqual(index.indexes.status()[0]!.leftOut!)
  }, 30_000)

  it('switched off, the index is what it was before; the switch is followed without a push', async () => {
    const r = repo('acme/switch', shop)
    try {
      setDisabledFeatures(['specs.code_rules'])
      const index = make(r)
      await index.catchUp()
      // every file but the attributes and the ignore file
      expect(index.indexes.status()[0]!.fileCount).toBe(39)
      setDisabledFeatures([])
      await index.indexes.settled()
      expect(index.indexes.status()[0]!.fileCount).toBe(4)
    } finally {
      resetDisabledFeatures()
    }
  })
})

describe('large source files and older character sets (CIX-9)', () => {
  /** "Größe" in Windows-1252, in UTF-16 without a mark, and on a mainframe in Germany (IBM-273). */
  const words = 'public class Kran {\n  // Größe des Krans\n}\n'
  const host = onMainframe('Größe der Mühle\n'.repeat(8))
  const old = (work: string) => {
    write(work, 'src/Kran.java', Buffer.from(words, 'latin1'))
    write(work, 'src/Wide.java', Buffer.from(words, 'utf16le'))
    write(work, 'host/muehle.c', Buffer.from(host))
    write(work, 'src/Tariffs.java', `public class Tariffs {\n${Array.from({ length: 9_000 }, (_, i) => `  int tariff${i}(int age) {\n    // the rate of tariff ${i}, by the age of the insured person\n    return age * ${i};\n  }\n`).join('')}}\n`)
    write(work, 'data/export.json', `["${'x'.repeat(3 * 1024 * 1024)}"]\n`)
  }
  const found = async (index: RunnerCodeIndex, query: string) => Object.fromEntries((await index.indexes.search({ repository: 'acme/old', query, maxHits: 10, maxChars: 20_000 })).hits.map(h => [h.path, h.charset ?? null]))

  it("a search finds a routine deep in a file over 512 KB, and names the character set of a file; the mainframe's file is read with the project's code page, without a push", async () => {
    const r = repo('acme/old', old)
    let codePage: 'ibm273' | undefined
    const reports: Array<Record<string, readonly string[] | undefined>> = []
    const index = make(r, { checkouts: () => r.connected().map(c => ({ ...c, ...(codePage ? { codePage } : {}) })), onContentRead: (_name, read) => void reports.push(read.report) })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ state: 'ready', fileCount: 3, leftOut: { files: 2, groups: [{ reason: 'binary', files: 1 }, { reason: 'too_large', files: 1 }] } })
    const hit = (await index.indexes.search({ repository: 'acme/old', query: 'tariff8765', maxHits: 1, maxChars: 6000 })).hits[0]!
    // four lines each, after the first
    expect(hit.path).toBe('src/Tariffs.java')
    expect([hit.startLine <= 8765 * 4 + 2, hit.endLine >= 8765 * 4 + 5]).toEqual([true, true])
    expect(hit.text).toContain('int tariff8765(int age) {')
    expect(await found(index, 'Größe')).toEqual({ 'src/Kran.java': 'Windows-1252', 'src/Wide.java': 'UTF-16' })
    // the whole folder
    expect(reports.at(-1)).toEqual({ binary: ['host/'] })

    codePage = 'ibm273'
    await index.catchUp()
    expect(await found(index, 'Mühle')).toEqual({ 'host/muehle.c': 'EBCDIC (IBM-273)' })
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 4, leftOut: { files: 1 } })
    expect(reports.at(-1)).toEqual({})
    // nothing new: nothing is done
    const jobs = refreshes('acme/old').length
    await index.catchUp()
    expect(refreshes('acme/old').slice(jobs).map(e => e.mode)).toEqual(['none'])
  }, 20_000)

  it('switched off, 512 KB is the limit of every file and all are read as UTF-8; the switch is followed without a push', async () => {
    const r = repo('acme/old', old)
    try {
      setDisabledFeatures(['specs.code_files'])
      const index = make(r, { checkouts: () => r.connected().map(c => ({ ...c, codePage: 'ibm273' as const })) })
      await index.catchUp()
      // the file in Windows-1252, with a sign for each letter that is not in UTF-8
      expect(await found(index, 'Krans')).toEqual({ 'src/Kran.java': null })
      expect(await found(index, 'Größe')).toEqual({})
      setDisabledFeatures([])
      await index.indexes.settled()
      expect(await found(index, 'Größe')).toEqual({ 'src/Kran.java': 'Windows-1252', 'src/Wide.java': 'UTF-16', 'host/muehle.c': 'EBCDIC (IBM-273)' })
    } finally {
      resetDisabledFeatures()
    }
  }, 20_000)
})

describe('more files than there is room for (RPO-6)', () => {
  const MB = 1024 * 1024
  const deep = 'systems/billing/core/src/main/java/com/example'
  /** Four folders of 20 files, the billing code eight folders deep; each changed as often as `changes` says. */
  function systems(work: string): void {
    for (const [folder, name] of [['docs', 'guide'], ['web/pages', 'page'], ['data/db/payroll', 'table'], [deep, 'invoice']] as const) {
      for (let i = 0; i < 20; i++) write(work, `${folder}/${name}${String(i).padStart(2, '0')}.ts`, `export function ${name}${i}(value: number) {\n  return value + ${i}\n}\n`)
    }
  }
  const small = (minFiles: number, openBytes = 16 * MB) => () => ({ bytes: 0, openBytes, minFiles })
  const search = (index: RunnerCodeIndex, repository: string, query: string) => index.indexes.search({ repository, query, maxHits: 5, maxChars: 6000 })
  /** The repository's checkout with what the platform says about it. */
  const chosen = (r: Repo, areas: { codeAreas?: string[]; openAreas?: string[] }) => () => r.connected().map(c => ({ ...c, ...areas }))

  it('#codebase in a session has the same folders first and what only this index has; its own index stops when the memory is short', async () => {
    const r = repo('acme/session', systems)
    const index = make(r, { checkouts: chosen(r, { codeAreas: [deep] }), room: small(50) })
    let short = false
    serveSessions(index, () => short)
    try {
      await index.catchUp()
      configureCodebaseIndexes({ cacheDir: null, watch: false, limits: { maxFiles: 10 } })
      const { body } = await resolveCodebaseContext('invoice7', undefined, r.mountPath)
      expect(body).toContain(`### ${deep}/invoice07.ts:1-3 (line 1: invoice7)`)
      expect(body).toContain(`over 50 of 80 files, chosen by area: ${deep}, the others are not indexed`)
      expect((await resolveCodebaseContext('guide15', undefined, r.mountPath)).body).toContain('### docs/guide15.ts:1-3 (line 1: guide15)')
      disposeAllCodebaseIndexes()
      short = true
      // nothing could be read for the session: the larger index still answers
      expect((await resolveCodebaseContext('invoice7', undefined, r.mountPath)).body).toContain(`### ${deep}/invoice07.ts:1-3 (line 1: invoice7)`)
    } finally {
      disposeAllCodebaseIndexes()
      provideHostedCode(null)
      configureCodebaseIndexes({ mustStop: () => false, limits: DEFAULT_WALK_LIMITS })
    }
  })

  it("the project's folders come first, a file eight folders deep in one of them is found, and every file is counted", async () => {
    const r = repo('acme/areas', systems)
    const areas: { codeAreas?: string[]; openAreas?: string[] } = { codeAreas: [deep] }
    const index = make(r, { checkouts: () => chosen(r, areas)(), room: small(30) })
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({
      state: 'ready', fileCount: 30, fileTotal: 80, truncated: true,
      areas: [{ folder: deep, files: 20, indexed: 20 }],
      leftOut: { files: 50, groups: [{ reason: 'over_limit', label: null, files: 50 }] },
    })
    expect((await search(index, 'acme/areas', 'invoice7')).hits[0]?.path).toBe(`${deep}/invoice07.ts`)
    expect((await search(index, 'acme/areas', 'table7')).hits).toEqual([])

    // other areas, without a push: only the files that were not there are read
    areas.codeAreas = ['data', deep]
    await index.catchUp()
    expect(index.indexes.filesRead('acme/areas')).toBe(50)
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 30, areas: [{ folder: 'data', files: 20, indexed: 20 }, { folder: deep, files: 20, indexed: 10 }] })
    expect((await search(index, 'acme/areas', 'table7')).hits[0]?.path).toBe('data/db/payroll/table07.ts')
    // nothing new: nothing is done
    const jobs = refreshes('acme/areas').length
    await index.catchUp()
    expect(refreshes('acme/areas').slice(jobs).map(e => e.mode)).toEqual(['none'])

    // a restart has it from the kept copy
    await stop(index)
    const again = make(r, { checkouts: () => chosen(r, areas)(), room: small(30) })
    await again.catchUp()
    expect(again.indexes.filesRead('acme/areas')).toBe(0)
    expect(again.indexes.status()[0]).toMatchObject({ fileCount: 30, fileTotal: 80 })
  })

  it('the folders that a run works on are added for as long as it does, beside the rest', async () => {
    const r = repo('acme/open', systems)
    const areas: { codeAreas?: string[]; openAreas?: string[] } = {}
    const index = make(r, { checkouts: () => chosen(r, areas)(), room: small(40) })
    await index.catchUp()
    expect((await search(index, 'acme/open', 'invoice7')).hits).toEqual([])
    areas.openAreas = [deep]
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 60, fileTotal: 80, areas: [{ folder: deep, open: true, files: 20, indexed: 20 }] })
    expect((await search(index, 'acme/open', 'invoice7')).hits[0]?.path).toBe(`${deep}/invoice07.ts`)
    // a push while it is open keeps it
    write(r.work, `${deep}/late.ts`, 'export function lateInvoice() {}\n')
    await index.indexes.refresh({ repository: 'acme/open', commit: r.push('late') })
    expect((await search(index, 'acme/open', 'lateInvoice')).hits[0]?.path).toBe(`${deep}/late.ts`)
    delete areas.openAreas
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 40, fileTotal: 81 })
    expect(index.indexes.status()[0]!.areas).toBeUndefined()
    expect(index.indexes.filesRead('acme/open')).toBe(61)
  })

  it('two repositories share the room; with too little for either, each has the least number of files', async () => {
    const one = repo('acme/one', systems)
    const two = repo('acme/two', systems)
    const both = { ...one, connected: () => [...one.connected(), ...two.connected()] }
    // Every file here needs about 1.7 KB: 80 files are far below one step of 16 MB
    const index = make(both, { room: () => ({ bytes: 32 * MB, openBytes: 0, minFiles: 10 }) })
    await index.catchUp()
    expect(index.indexes.status().map(s => [s.fileCount, s.truncated])).toEqual([[80, false], [80, false]])
    const none = make({ ...both, cacheDir: `${one.cacheDir}-none` }, { room: () => ({ bytes: 16 * MB, openBytes: 0, minFiles: 10 }) })
    await none.catchUp()
    // half of one step is none
    expect(none.indexes.status().map(s => s.fileCount)).toEqual([10, 10])
  })

  it('switched off, the index holds the first 20,000 files as before, and follows the switch without a push', async () => {
    const r = repo('acme/off', systems)
    const index = make(r, { checkouts: chosen(r, { codeAreas: [deep], openAreas: ['data'] }), room: small(30) })
    try {
      setDisabledFeatures(['specs.code_areas'])
      await index.catchUp()
      expect(index.indexes.status()[0]).toMatchObject({ fileCount: 80, truncated: false })
      expect(index.indexes.status()[0]!.areas).toBeUndefined()
      setDisabledFeatures([])
      await index.indexes.settled()
      expect(index.indexes.status()[0]).toMatchObject({ fileCount: 50, fileTotal: 80, areas: [{ folder: deep, files: 20, indexed: 20 }, { folder: 'data', open: true, files: 20, indexed: 20 }] })
    } finally {
      resetDisabledFeatures()
    }
  })

  it('no memory left: what there is stays, and the next refresh goes on', async () => {
    const r = repo('acme/short', systems)
    let short = true
    const index = make(r, { room: () => ({ bytes: 160 * MB, openBytes: 0, minFiles: 10 }), mustStop: () => short })
    await index.catchUp()
    const first = index.indexes.status()[0]!
    expect(first).toMatchObject({ state: 'ready', truncated: true, fileTotal: 80 })
    expect(first.fileCount).toBeLessThan(80)
    short = false
    await index.catchUp()
    expect(index.indexes.status()[0]).toMatchObject({ fileCount: 80, truncated: false })
    expect(index.indexes.filesRead('acme/short')).toBe(80)
  })

  it('reports how often the folders changed, once a day, and only for a repository that is too large', async () => {
    const r = repo('acme/changes', systems)
    for (let i = 0; i < 3; i++) {
      write(r.work, `${deep}/invoice00.ts`, `export const invoice = ${i}\n`)
      r.push(`billing ${i}`)
    }
    r.sync()
    const reads: Array<{ changes?: Array<{ folder: string; changes: number }> }> = []
    const fits = make(r, { onContentRead: (_root, read) => reads.push(read) })
    await fits.catchUp()
    expect(reads.map(x => x.changes)).toEqual([undefined])
    await stop(fits)
    reads.length = 0
    const index = make(r, { room: small(30), onContentRead: (_root, read) => reads.push(read) })
    await index.catchUp()
    expect(reads[0]!.changes).toEqual([
      { folder: deep, changes: 23 },
      { folder: 'data/db/payroll', changes: 20 },
      { folder: 'docs', changes: 20 },
      { folder: 'web/pages', changes: 20 },
    ])
    write(r.work, 'docs/new.ts', 'export const added = 1\n')
    await index.indexes.refresh({ repository: 'acme/changes', commit: r.push('docs') })
    expect(reads.slice(1).map(x => x.changes)).toEqual([undefined])
  })
})

describe('the report to platform-api (CIX-5)', () => {
  const read = (commit: string, generated: string[] = []) => ({ commit: commit.repeat(40), report: { generated }, cut: false })
  const waitFor = async (until: () => boolean) => {
    for (let i = 0; i < 200 && !until(); i++) await new Promise(done => setTimeout(done, 5))
  }

  it('sends the newest report, keeps one that could not be sent, and drops one the platform refuses', async () => {
    const sent: Array<Record<string, unknown>> = []
    let fail: number | null = null
    const reporter = createCodeIndexReporter({
      api: {
        call: async <T>(request: { route: string; body?: unknown; token: string }) => {
          expect([request.route, request.token]).toEqual(['code-index', 'nrs_x'])
          if (fail !== null) throw new PlatformApiError('POST x', fail || null, undefined, 'no')
          sent.push(request.body as Record<string, unknown>)
          return { kept: true } as T
        },
      },
      token: () => 'nrs_x',
      repositoryId: name => (name === 'acme/gone' ? null : '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70'),
    })
    reporter.report({ repository: 'acme/a' }, read('a', ['gen/']))
    await waitFor(() => sent.length === 1)
    expect(sent).toEqual([{ repositoryId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', commit: 'a'.repeat(40), generated: ['gen/'], binary: [], tooLarge: [], cut: false }])
    fail = 0
    reporter.report({ repository: 'acme/a' }, read('b'))
    reporter.report({ repository: 'acme/a' }, read('c'))
    reporter.report({ repository: 'acme/gone' }, read('d'))
    await reporter.flush()
    await reporter.flush()
    expect(sent).toHaveLength(1)
    fail = null
    await reporter.flush()
    expect(sent.map(s => s.commit)).toEqual(['a'.repeat(40), 'c'.repeat(40)])
    fail = 404
    reporter.report({ repository: 'acme/a' }, read('e'))
    await reporter.flush()
    fail = null
    await reporter.flush()
    expect(sent).toHaveLength(2)
  })

  it('a body stays under a megabyte, and says when rows were cut', () => {
    const rows = Array.from({ length: 6000 }, (_, i) => `文件夹/${'長'.repeat(200)}/${i}.ts`)
    const body = reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', { commit: 'a'.repeat(40), report: { generated: rows, binary: ['x'.repeat(1001)] }, cut: false })
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(1024 * 1024)
    expect(body.generated.length).toBeGreaterThan(500)
    expect(body.binary).toEqual([])
    expect(body.cut).toBe(true)
    expect(CodeIndexContentReport.safeParse(body).success).toBe(true)
  })

  it('has the changes of at most 2,000 folders, those with the most, and still stays under a megabyte (RPO-6)', () => {
    const changes = Array.from({ length: 2500 }, (_, i) => ({ folder: `文件夹/${'長'.repeat(150)}/${i}`, changes: 9000 - i }))
    const body = reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', { commit: 'a'.repeat(40), report: { generated: Array.from({ length: 6000 }, (_, i) => `gen/${'x'.repeat(200)}/${i}.ts`) }, cut: false, changes })
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(1024 * 1024)
    expect(body.changes!.length).toBeGreaterThan(200)
    expect(body.changes).toEqual(changes.slice(0, body.changes!.length))
    expect(CodeIndexContentReport.safeParse(body).success).toBe(true)
    // no changes, no field: an older platform refuses nothing
    expect('changes' in reportBody('0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', { commit: 'a'.repeat(40), report: {}, cut: false, changes: [] })).toBe(false)
  })
})

describe('metrics', () => {
  it('counts builds, refreshes and errors from code_index.refresh, with no repository label', async () => {
    const m = new MetricsRegistry()
    setMetricsRegistry(m)
    try {
      const r = repo()
      const index = make(r)
      await index.catchUp()
      write(r.work, 'src/more.ts', 'export function moreCode() {}\n')
      await index.indexes.refresh({ repository: 'acme/app', commit: r.push('more') })
      await index.indexes.refresh({ repository: 'acme/app', commit: 'c'.repeat(40) })
      const names = m.collect().map(x => x.name)
      expect(names).toContain('runner_code_index_build_seconds')
      expect(names).toContain('runner_code_index_refresh_seconds')
      expect(m.value('runner_code_index_errors_total', { code: 'commit_not_found' })).toBe(1)
      const labels = JSON.stringify(m.collect().filter(x => x.name.startsWith('runner_code_index')), (_k, v) => (typeof v === 'bigint' ? String(v) : v))
      expect(labels).not.toContain('acme')
    } finally {
      setMetricsRegistry(null)
    }
  })
})
