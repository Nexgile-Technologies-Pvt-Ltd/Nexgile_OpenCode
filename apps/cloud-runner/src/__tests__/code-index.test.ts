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
import { walkIndexableFiles } from '@nexgile/shared/codebase-index'
import { createCodeIndexReporter, reportBody } from '../code-index-report.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { PlatformApiError } from '../platform-api.ts'
import { spawnCodeIndexGit, type CodeIndexGit } from '@nexgile/server-core/services/code-index'
import { makeCodeIndexFixture } from '../../scripts/make-code-index-fixture.ts'
import {
  codeIndexPath,
  codeIndexRootsOf,
  createRunnerCodeIndex,
  memoryNearLimit,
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
    expect(codeIndexRootsOf('/w', [{ nameWithOwner: 'Acme/My.Repo_v2', path: '/w/Acme/My.Repo_v2', defaultBranch: 'trunk' }]).map(({ codeRules, ...root }) => root)).toEqual([
      { repository: 'Acme/My.Repo_v2', path: join('/w', '.index', 'Acme__My.Repo_v2'), defaultBranch: 'trunk', mountPath: '/w/Acme/My.Repo_v2' },
    ])
  })

  it('pauses near the memory limit only when the cgroup says so', () => {
    const files = (current: string, max: string) => (path: string) => (path.endsWith('memory.current') ? current : max)
    expect(memoryNearLimit('/cg', files('950', '1000'))).toBe(true)
    expect(memoryNearLimit('/cg', files('899', '1000'))).toBe(false)
    expect(memoryNearLimit('/cg', files('950', 'max'))).toBe(false)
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
    expect(ready).toMatchObject({ state: 'ready', commit: head, fileCount: walked.files.length, truncated: false, root: '.index/acme__big' })
    expect(walked.files.length).toBe(5000)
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

  it('a file over 512 KB is left out, and past the file limit the status says truncated', async () => {
    const r = repo('acme/limits', work => {
      for (let i = 0; i < 60; i++) write(work, `src/f${String(i).padStart(2, '0')}.ts`, `export function limitedSymbol${i}() {}\n`)
      write(work, 'src/huge.ts', `export function hugeFileSymbol() {}\n// ${'x'.repeat(600 * 1024)}\n`)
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
    write(work, 'src/huge.ts', `// ${'x'.repeat(600 * 1024)}\n`)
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
  })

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
