/**
 * RPO-5.1: the repositories an agent opens on demand. First twelve real repositories of the fake GitHub, through the
 * real checkouts, the credential socket and the real code index: opening one in every chat's folder, sharing its clone,
 * the five a chat has at once, closing and opening again, a push between two openings, a repository that leaves the list
 * and a restart. Then the rules about room, failures and turns of the class alone, with a disk and clones the test sets.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { CODE_READING_LIMITS, type CodeIndexRepoStatus, type CodeReadingRepository } from '@nexgile/shared/protocol'
import { bareRepoPath } from '../../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { codeIndexPath, createRunnerCodeIndex, type RunnerCodeIndex } from '../../code-index.ts'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { Checkouts, cloneProgress, type ReadingCheckout, type ReadingCheckoutHooks } from '../checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { ReadingRepositories, readingLimitBytes, UnknownReadingRepository, type ReadingOptions } from '../reading.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const MB = 1024 ** 2
const lines: string[] = []
const events: Array<{ event: string; fields: Record<string, unknown> }> = []
let restore: () => void
let stopListening: () => void
let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'reading-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => {
  lines.length = 0
  events.length = 0
  stopListening = onLogEvent((event, fields) => events.push({ event, fields }))
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  stopListening()
  restore()
})

const logged = () => events.filter(e => e.event === 'github.reading').map(e => e.fields)
const until = async (what: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(10)
  }
}

// ─── twelve repositories ─────────────────────────────────────────────────────

// The Git credential socket is a Unix socket: the runner runs in its Linux image
describe.skipIf(process.platform === 'win32')('twelve repositories of a Git host', () => {
  const names = Array.from({ length: 12 }, (_, i) => `acme-dev/svc-${String(i + 1).padStart(2, '0')}`)
  let fake: FakeGitHub
  let host: GitHubHost
  let socket: CredentialSocket
  let env: NodeJS.ProcessEnv
  let connected = new Set<string>()
  let ids: string[] | null = null
  const running: RunnerCodeIndex[] = []

  function git(cwd: string, ...args: string[]): string {
    const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(`git ${args[0]}: ${run.stderr.toString()}`)
    return run.stdout.toString().trim()
  }

  function push(name: string, file: string, text: string): string {
    const work = join(dir, 'work', name)
    if (!existsSync(work)) {
      mkdirSync(join(dir, 'work', 'acme-dev'), { recursive: true })
      git(dir, 'clone', '-q', bareRepoPath(fake.state.gitRoot, name), work)
    }
    mkdirSync(join(work, 'src'), { recursive: true })
    writeFileSync(join(work, 'src', file), text)
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', `Add ${file}`)
    git(work, 'push', '-q', 'origin', 'HEAD:main')
    return git(work, 'rev-parse', 'HEAD')
  }

  beforeAll(async () => {
    fake = await startFakeGitHub({ port: 0 })
    for (const name of names) {
      fake.state.createRepository({ owner: 'acme-dev', name: name.split('/')[1]!, template: null, private: true, grant: true })
      const n = name.slice(-2)
      push(name, `handler${n}.ts`, `export function handlerOfService${n}(order: string) {\n  return 'service ${n} ' + order\n}\n`)
    }
    host = readGitHubHost(n => ({ GITHUB_API_URL: fake.webUrl, GITHUB_WEB_URL: fake.webUrl } as Record<string, string>)[n], 'test', []).github
    const t = fake.state.createInstallationToken(1001, names.map(n => n.split('/')[1]!))
    const access = { token: t.token, expiresAt: t.expiresAt, repositories: names, installations: [{ token: t.token, repositories: names }], botLogin: 'nexgile-dev[bot]', commitIdentity: { name: 'b', email: 'b@x' } }
    const path = join(mkdtempSync('/tmp/rd-'), 'git.sock')
    const broker = { get: async () => access, current: () => access, allows: (name: string) => connected.has(name.toLowerCase()) }
    socket = await startCredentialSocket({ path, broker, host, allowHttp: true })
    mkdirSync(join(dir, 'home'))
    env = { ...process.env, HOME: join(dir, 'home'), NEXGILE_GIT_CREDENTIAL_SOCKET: path, GIT_CONFIG_NOSYSTEM: '1' }
  }, 60_000)

  afterEach(() => {
    for (const r of running.splice(0)) r.indexes.dispose()
  })
  afterAll(async () => {
    await socket?.close()
    await fake?.stop()
  })

  const repo = (name: string, root: string): RunnerRepository => ({ id: `id-${name.slice(-2)}`, fullName: name, cloneUrl: `${fake.webUrl}/${name}.git`, defaultBranch: 'main', mountPath: join(root, name) })

  /** A runner's part: the first five are the workspace's own, the other seven are opened on demand. */
  function runner(name: string, over: Partial<ReadingOptions> = {}, room?: () => { bytes: number; openBytes: number; minFiles?: number }) {
    const root = join(dir, name, 'workspace')
    mkdirSync(root, { recursive: true })
    const broker = { get: async () => ({ token: 't', expiresAt: Date.now() + 3_600_000, repositories: names, installations: [{ token: 't', repositories: names }], botLogin: 'b', commitIdentity: { name: 'b', email: 'b@x' } }), current: () => null, allows: () => true }
    const checkouts = new Checkouts({
      workspaceRoot: root,
      runnerId: 'runner-1',
      host,
      broker,
      stateFile: join(dir, name, 'repositories.json'),
      helpersDir: HELPERS,
      allowHttp: true,
      followDefault: true,
      env: () => env,
      onConnected: (list, repositoryIds) => {
        connected = new Set(list.map(n => n.toLowerCase()))
        ids = repositoryIds
      },
    })
    const index = createRunnerCodeIndex({ workspaceRoot: root, cacheDir: join(dir, name, 'code-index'), checkouts: () => checkouts.connected(), env: () => env, watch: false, lowPriority: false, ...(room ? { room } : {}) })
    running.push(index)
    const main = names.slice(0, 5).map(n => repo(n, root))
    const more = names.slice(5).map(n => repo(n, root))
    checkouts.setRepositories(main, '1')
    const reading = new ReadingRepositories({
      workspaceRoot: root,
      stateFile: join(dir, name, 'reading.json'),
      checkouts,
      index: () => index.indexes,
      refresh: async () => {},
      limitBytes: 500 * MB,
      disk: () => ({ free: 50 * 1024 ** 3, size: 100 * 1024 ** 3 }),
      ...over,
    })
    reading.setRepositories(more, main)
    const find = async (name: string, query: string) => (await index.indexes.search({ repository: name, query, maxHits: 5, maxChars: 4_000 })).hits.map(h => h.path)
    return { root, checkouts, index, reading, main, more, find }
  }

  test('nothing is cloned until a chat asks; then the ninth is in its folder, indexed, and found', async () => {
    const r = runner('ninth')
    expect(r.reading.status().repositories.map(x => x.state)).toEqual(Array(7).fill('on_demand'))
    expect(existsSync(join(r.root, 'acme-dev'))).toBe(false)
    expect(connected.size).toBe(5)
    expect(ids).toBeNull()

    const { repository, closed } = await r.reading.open('id-09', 'chat:a')
    expect(repository).toMatchObject({ repository: 'acme-dev/svc-09', state: 'waiting', mine: true, commit: null })
    expect(closed).toBeNull()
    // its token is asked for by its id, with the workspace's own
    expect(connected.has('acme-dev/svc-09')).toBe(true)
    expect(ids).toEqual(['id-01', 'id-02', 'id-03', 'id-04', 'id-05', 'id-09'])
    expect(r.reading.busy()).toBe(true)
    await until(() => !r.reading.busy())

    const now = r.reading.status('chat:a').repositories.find(x => x.repositoryId === 'id-09')!
    expect(now).toMatchObject({ state: 'open', mine: true, commit: expect.stringMatching(/^[0-9a-f]{40}$/) })
    expect(now.bytes).toBeGreaterThan(0)
    expect(now.files).toBeGreaterThan(0)
    expect(now.ms).toBeGreaterThan(0)
    expect(readFileSync(join(r.root, 'acme-dev/svc-09/src/handler09.ts'), 'utf8')).toContain('service 09')
    expect(await r.find('acme-dev/svc-09', 'handlerOfService09')).toEqual(['src/handler09.ts'])
    // indexed where it is, without a second copy, and nothing else was cloned
    expect(existsSync(codeIndexPath(r.root, 'acme-dev/svc-09'))).toBe(false)
    expect(readdirSync(join(r.root, 'acme-dev'))).toEqual(['svc-09'])
    expect(r.reading.openOf('chat:a')).toEqual([{ repository: 'acme-dev/svc-09', path: join(r.root, 'acme-dev/svc-09'), commit: now.commit }])
    expect(r.reading.openOf('chat:b')).toEqual([])
    expect(logged()).toEqual([expect.objectContaining({ repository: 'acme-dev/svc-09', action: 'open', result: 'ok', kept: false, fetched: true, index: 'ok' })])
  }, 60_000)

  test('a second chat shares the clone, also while it is made; it stays open until both let go', async () => {
    const r = runner('shared')
    await Promise.all([r.reading.open('id-09', 'chat:a'), r.reading.open('id-09', 'chat:b')])
    await until(() => !r.reading.busy())
    await r.reading.open('id-09', 'chat:c')
    expect(r.reading.busy()).toBe(false)
    expect(lines.filter(l => l.includes('"action":"clone"'))).toHaveLength(1)
    r.reading.release('chat:a')
    r.reading.release('chat:b')
    expect(r.reading.status('chat:a').repositories.find(x => x.repositoryId === 'id-09')).toMatchObject({ state: 'open', mine: false })
    r.reading.release('chat:c')
    expect(r.reading.status().repositories.find(x => x.repositoryId === 'id-09')).toMatchObject({ state: 'kept' })
    expect(connected.has('acme-dev/svc-09')).toBe(false)
    expect(ids).toBeNull()
    expect(existsSync(join(r.root, 'acme-dev/svc-09/.git'))).toBe(true)
  }, 60_000)

  test('one with more files than the index has room for (RPO-6) says how many there are, also after a restart', async () => {
    const none = () => ({ bytes: 0, openBytes: 0, minFiles: 0 })
    expect(Object.keys(await runner('all').reading.openAndWait('id-09', 'chat:a'))).not.toContain('filesTotal')
    const r = runner('part', {}, none)
    const { files, filesTotal } = await r.reading.openAndWait('id-09', 'chat:a')
    expect(files).toBe(0)
    expect(filesTotal).toBeGreaterThan(0)
    const again = runner('part', {}, none)
    again.reading.setRepositories(again.more)
    expect(again.reading.status().repositories.find(x => x.repositoryId === 'id-09')).toMatchObject({ state: 'kept', files, filesTotal })
  })

  test('opened again after a push: the clone is fetched, and its files and its index are the new ones', async () => {
    const r = runner('again')
    const first = await r.reading.openAndWait('id-10', 'chat:a')
    r.reading.release('chat:a')
    const head = push(names[9]!, 'refund.ts', 'export function refundTheOrder(id: string) {\n  return id\n}\n')
    const second = await r.reading.openAndWait('id-10', 'chat:b')
    expect(second).toMatchObject({ state: 'open', commit: head, lastMs: first.ms })
    expect(first.commit).not.toBe(head)
    expect(existsSync(join(r.root, 'acme-dev/svc-10/src/refund.ts'))).toBe(true)
    expect((await r.find('acme-dev/svc-10', 'refundTheOrder'))[0]).toBe('src/refund.ts')
    expect(logged().map(l => l.kept)).toEqual([false, true])
  }, 60_000)

  test('all twelve in turn: a chat has five open, the sixth closes the one it used longest ago', async () => {
    const r = runner('turn')
    await r.checkouts.sync()
    await r.index.catchUp()
    const closed: Array<string | null> = []
    for (const n of [6, 7, 8, 9, 10, 11, 12]) {
      const id = `id-${String(n).padStart(2, '0')}`
      closed.push((await r.reading.open(id, 'chat:a')).closed)
      await until(() => !r.reading.busy())
      expect(await r.find(`acme-dev/svc-${id.slice(3)}`, `handlerOfService${id.slice(3)}`)).toEqual([`src/handler${id.slice(3)}.ts`])
    }
    expect(closed).toEqual([null, null, null, null, null, 'acme-dev/svc-06', 'acme-dev/svc-07'])
    const states = Object.fromEntries(r.reading.status('chat:a').repositories.map(x => [x.repository.slice(-2), x.state]))
    expect(states).toEqual({ '06': 'kept', '07': 'kept', '08': 'open', '09': 'open', '10': 'open', '11': 'open', '12': 'open' })
    expect(r.checkouts.connected().map(c => c.nameWithOwner.slice(-2))).toEqual(['01', '02', '03', '04', '05', '08', '09', '10', '11', '12'])
    expect(r.checkouts.connected('synced')).toHaveLength(5)
    // the workspace's own are as they were
    expect(await r.find('acme-dev/svc-01', 'handlerOfService01')).toEqual(['src/handler01.ts'])
    // a closed one is not searched, and opens again from its clone
    expect(r.index.indexes.repositories()).not.toContain('acme-dev/svc-06')
    expect((await r.reading.openAndWait('id-06', 'chat:a')).state).toBe('open')
    expect(lines.filter(l => l.includes('"action":"clone"') && l.includes('svc-06'))).toHaveLength(1)
  }, 120_000)

  test('a main repository follows the default branch with each sync of an agent\'s workspace', async () => {
    const r = runner('follow')
    await r.checkouts.sync()
    push(names[0]!, 'newer.ts', 'export const newer = 1\n')
    await r.checkouts.sync()
    expect(existsSync(join(r.root, 'acme-dev/svc-01/src/newer.ts'))).toBe(true)
  }, 60_000)

  test('a repository that leaves the list is closed and its clone goes; one made a main one keeps its files', async () => {
    const r = runner('leaves')
    await r.reading.openAndWait('id-11', 'chat:a')
    await r.reading.openAndWait('id-12', 'chat:a')
    const promoted = r.more.find(x => x.id === 'id-12')!
    const main = [...r.main.slice(0, 4), promoted]
    r.reading.setRepositories(r.more.filter(x => x.id !== 'id-11' && x.id !== 'id-12'), main)
    r.checkouts.setRepositories(main, '2')
    await until(() => !existsSync(join(r.root, 'acme-dev/svc-11')))
    expect(existsSync(join(r.root, 'acme-dev/svc-12/.git'))).toBe(true)
    expect(r.reading.openOf('chat:a')).toEqual([])
    expect((await r.checkouts.sync()).repositories.find(x => x.nameWithOwner === 'acme-dev/svc-12')?.state).toBe('ready')
    expect(lines.filter(l => l.includes('"action":"clone"') && l.includes('svc-12'))).toHaveLength(1)
    await r.index.catchUp()
    expect(await r.find('acme-dev/svc-12', 'handlerOfService12')).toEqual(['src/handler12.ts'])
    await expect(r.reading.open('id-11', 'chat:a')).rejects.toBeInstanceOf(UnknownReadingRepository)
  }, 60_000)

  test('after a restart what is on disk is kept, and what left the list meanwhile is removed', async () => {
    const r = runner('restart')
    const before = await r.reading.openAndWait('id-06', 'chat:a')
    await r.reading.openAndWait('id-07', 'chat:a')
    r.index.indexes.dispose()
    const again = runner('restart')
    expect(again.reading.status().repositories.find(x => x.repositoryId === 'id-06')).toMatchObject({ state: 'kept', commit: before.commit, bytes: before.bytes, ms: before.ms })
    const third = new ReadingRepositories({ workspaceRoot: r.root, stateFile: join(dir, 'restart', 'reading.json'), checkouts: { checkoutReading: async () => { throw new Error('no') }, setReading: () => {} }, index: () => null, refresh: async () => {} })
    third.setRepositories(r.more.filter(x => x.id !== 'id-06'), r.main)
    expect(existsSync(join(r.root, 'acme-dev/svc-06'))).toBe(false)
    expect(existsSync(join(r.root, 'acme-dev/svc-07/.git'))).toBe(true)
  }, 60_000)

  test('a repository Git cannot clone fails with a code, leaves nothing, and does not stop another', async () => {
    const r = runner('broken')
    const broken = { ...r.more[0]!, id: 'id-xx', fullName: 'acme-dev/no-such', cloneUrl: `${fake.webUrl}/acme-dev/no-such.git`, mountPath: join(r.root, 'acme-dev/no-such') }
    r.reading.setRepositories([...r.more, broken], r.main)
    const [bad, good] = await Promise.all([r.reading.openAndWait('id-xx', 'chat:a'), r.reading.openAndWait('id-09', 'chat:a')])
    expect(bad).toMatchObject({ state: 'failed', mine: false, commit: null, error: { message: expect.any(String) } })
    expect(['auth_failed', 'git_error']).toContain(bad.error!.code)
    expect(good.state).toBe('open')
    expect(readdirSync(join(r.root, 'acme-dev'))).toEqual(['svc-09'])
    expect(connected.has('acme-dev/no-such')).toBe(false)
  }, 60_000)
})

// ─── the rules alone ─────────────────────────────────────────────────────────

/** Clones that take what the test says, on a disk of the test. */
function rules(name: string, over: { count?: number; sizes?: Record<string, number>; limit?: number; free?: () => number; checkout?: (repo: RunnerRepository, hooks: ReadingCheckoutHooks) => Promise<ReadingCheckout>; index?: ReadingOptions['index'] } = {}) {
  const root = join(dir, name, 'workspace')
  mkdirSync(root, { recursive: true })
  let clock = 1_000
  const calls: string[] = []
  const held: string[][] = []
  const repos = Array.from({ length: over.count ?? 8 }, (_, i): RunnerRepository => ({ id: `r${i + 1}`, fullName: `acme/r${i + 1}`, cloneUrl: 'https://git.example/x.git', defaultBranch: 'main', mountPath: join(root, 'acme', `r${i + 1}`) }))
  const reading = new ReadingRepositories({
    workspaceRoot: root,
    stateFile: join(dir, name, 'reading.json'),
    checkouts: {
      setReading: list => { held.push(list.map(r => r.id)) },
      checkoutReading: over.checkout ?? (async (repo) => {
        calls.push(repo.id)
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      }),
    },
    index: over.index ?? (() => null),
    refresh: async () => {},
    limitBytes: over.limit ?? 1_000 * MB,
    disk: () => ({ free: over.free?.() ?? 100 * 1024 ** 3, size: 200 * 1024 ** 3 }),
    sizeOf: async path => (existsSync(path) ? (over.sizes?.[path.split('/').at(-1)!] ?? 100) * MB : 0),
    now: () => (clock += 10),
  })
  reading.setRepositories(repos, [])
  const state = (id: string, session: string | null = null): CodeReadingRepository => reading.status(session).repositories.find(r => r.repositoryId === id)!
  return { root, reading, repos, calls, held, state, tick: (ms: number) => { clock += ms } }
}

describe('room', () => {
  test('past the limit the kept ones go, the one used longest ago first; one that is read never goes', async () => {
    const r = rules('room', { limit: 300 * MB })
    for (const id of ['r1', 'r2', 'r3']) await r.reading.openAndWait(id, `chat:${id}`)
    r.reading.release('chat:r2')
    r.reading.release('chat:r3')
    expect(r.reading.status().bytes).toBe(300 * MB)
    await r.reading.openAndWait('r4', 'chat:x')
    expect(['r1', 'r2', 'r3', 'r4'].map(id => r.state(id).state)).toEqual(['open', 'on_demand', 'kept', 'open'])
    expect(existsSync(join(r.root, 'acme/r2'))).toBe(false)
    expect(r.reading.status()).toMatchObject({ bytes: 300 * MB, limitBytes: 300 * MB })
    expect(logged().filter(l => l.action === 'remove')).toEqual([expect.objectContaining({ repository: 'acme/r2', reason: 'room', megabytes: 100 })])
  })

  test('with everything read by others nothing more is opened, and nobody loses a file', async () => {
    const r = rules('full', { limit: 300 * MB })
    for (const id of ['r1', 'r2', 'r3']) await r.reading.openAndWait(id, `chat:${id}`)
    const refused = await r.reading.openAndWait('r4', 'chat:x')
    expect(refused).toMatchObject({ state: 'failed', error: { code: 'cache_full' } })
    expect(r.calls).toEqual(['r1', 'r2', 'r3'])
    expect(['r1', 'r2', 'r3'].map(id => r.state(id).state)).toEqual(['open', 'open', 'open'])
    // room again: asking once more opens it
    r.reading.release('chat:r1')
    expect((await r.reading.openAndWait('r4', 'chat:x')).state).toBe('open')
  })

  test('one larger than the whole limit is taken off the disk again, and says so', async () => {
    const r = rules('large', { limit: 300 * MB, sizes: { r2: 301 } })
    await r.reading.openAndWait('r1', 'chat:a')
    expect(await r.reading.openAndWait('r2', 'chat:a')).toMatchObject({ state: 'failed', error: { code: 'too_large', message: expect.stringContaining('larger') } })
    expect(existsSync(join(r.root, 'acme/r2'))).toBe(false)
    expect(r.reading.status().bytes).toBe(100 * MB)
    expect(r.state('r1').state).toBe('open')
  })

  test('with less than 2 GB free the kept ones go first, then nothing more is cloned; what is on disk still opens', async () => {
    let free = 100 * 1024 ** 3
    const r = rules('disk', { free: () => free })
    await r.reading.openAndWait('r1', 'chat:a')
    await r.reading.openAndWait('r2', 'chat:b')
    r.reading.release('chat:b')
    free = CODE_READING_LIMITS.minFreeBytes - 1
    expect(await r.reading.openAndWait('r3', 'chat:a')).toMatchObject({ state: 'failed', error: { code: 'low_disk' } })
    expect(r.state('r2').state).toBe('on_demand')
    expect(r.state('r1').state).toBe('open')
    r.reading.release('chat:a')
    expect((await r.reading.openAndWait('r1', 'chat:a')).state).toBe('open')
  })

  test('a clone that takes the disk below half of that is stopped', async () => {
    let free = 100 * 1024 ** 3
    let asked = false
    const r = rules('stop', {
      free: () => free,
      checkout: async (repo, hooks) => {
        expect(hooks.stopWhen!()).toBe(false)
        free = CODE_READING_LIMITS.minFreeBytes / 2 - 1
        asked = hooks.stopWhen!()
        return { path: repo.mountPath, error: { code: 'stopped', message: '' }, fetched: false }
      },
    })
    expect(await r.reading.openAndWait('r1', 'chat:a')).toMatchObject({ state: 'failed', error: { code: 'low_disk' } })
    expect(asked).toBe(true)
  })

  test('the limit is 30% of the volume, at most 10 GB', () => {
    expect(readingLimitBytes(20 * 1024 ** 3)).toBe(6 * 1024 ** 3)
    expect(readingLimitBytes(500 * 1024 ** 3)).toBe(10 * 1024 ** 3)
    expect(readingLimitBytes(null)).toBe(CODE_READING_LIMITS.minFreeBytes)
  })
})

describe('turns', () => {
  test('two clones run at once, the others wait and say so; the percent is Git\'s', async () => {
    const go: Array<() => void> = []
    const r = rules('slots', {
      checkout: async (repo, hooks) => {
        hooks.onPercent!(40)
        await new Promise<void>(done => go.push(done))
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      },
    })
    for (const id of ['r1', 'r2', 'r3']) await r.reading.open(id, 'chat:a')
    await until(() => go.length === 2)
    expect(['r1', 'r2', 'r3'].map(id => [r.state(id).state, r.state(id).percent])).toEqual([['cloning', 40], ['cloning', 40], ['waiting', null]])
    go.shift()!()
    await until(() => go.length === 2)
    expect(r.state('r1').state).toBe('open')
    for (const f of go) f()
    await until(() => !r.reading.busy())
    expect(r.state('r3').state).toBe('open')
  })

  test('a chat that ends while its repository is cloned: the clone ends, stays, and nobody holds it', async () => {
    let done = () => {}
    const r = rules('left', {
      checkout: async (repo) => {
        await new Promise<void>(go => { done = go })
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      },
    })
    await r.reading.open('r1', 'chat:a')
    await until(() => r.state('r1').state === 'cloning')
    r.reading.release('chat:a')
    // still connected while Git works, or its token would be refused halfway
    expect(r.held.at(-1)).toEqual(['r1'])
    done()
    await until(() => !r.reading.busy())
    expect(r.state('r1').state).toBe('kept')
    expect(r.held.at(-1)).toEqual([])
  })

  test('a repository taken off the list while it is cloned: the clone is told to stop and is removed', async () => {
    let stop: () => boolean = () => false
    let done = () => {}
    const r = rules('gone', {
      checkout: async (repo, hooks) => {
        stop = hooks.stopWhen!
        await new Promise<void>(go => { done = go })
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      },
    })
    await r.reading.open('r1', 'chat:a')
    await until(() => r.state('r1').state === 'cloning')
    r.reading.setRepositories(r.repos.slice(1), [])
    expect(stop()).toBe(true)
    done()
    await until(() => logged().some(l => l.action === 'remove' && l.reason === 'disconnected'))
    expect(existsSync(join(r.root, 'acme/r1'))).toBe(false)
  })

  test('another repository in the folder of one that left (a database imported again under its name): the old files are gone before it is cloned', async () => {
    const r = rules('again')
    await r.reading.openAndWait('r1', 'chat:a')
    writeFileSync(join(r.root, 'acme/r1/OLD'), 'x')
    expect([r.reading.owns(join(r.root, 'acme/r1')), r.reading.owns(join(r.root, 'acme/other'))]).toEqual([true, false])
    r.reading.setRepositories([{ ...r.repos[0]!, id: 'r1-new' }, ...r.repos.slice(1)], [])
    const opened = await r.reading.openAndWait('r1-new', 'chat:a')
    expect(opened.state).toBe('open')
    expect([existsSync(join(r.root, 'acme/r1/OLD')), existsSync(join(r.root, 'acme/r1/.git'))]).toEqual([false, true])
    expect(r.calls).toEqual(['r1', 'r1-new'])
    expect(r.reading.status().bytes).toBe(100 * MB)
  })

  test('opened again within a minute it is not fetched again; later it is, unless another chat reads it', async () => {
    const r = rules('fresh')
    await r.reading.openAndWait('r1', 'chat:a')
    await r.reading.openAndWait('r1', 'chat:a')
    expect(r.calls).toEqual(['r1'])
    r.tick(CODE_READING_LIMITS.freshMs)
    await r.reading.openAndWait('r1', 'chat:b')
    expect(r.calls).toEqual(['r1'])
    r.reading.release('chat:b')
    await r.reading.openAndWait('r1', 'chat:a')
    expect(r.calls).toEqual(['r1', 'r1'])
  })

  test('twenty are open in a workspace at most, over all its chats', async () => {
    const r = rules('twenty', { count: 22, limit: 100_000 * MB })
    for (let i = 1; i <= 20; i++) await r.reading.openAndWait(`r${i}`, `chat:${Math.ceil(i / 5)}`)
    expect((await r.reading.open('r21', 'chat:9')).repository).toMatchObject({ state: 'failed', mine: false, error: { code: 'cache_full' } })
    expect(r.held.at(-1)).toHaveLength(20)
    // a chat that has five gives one of its own back instead
    expect(await r.reading.open('r21', 'chat:1')).toMatchObject({ closed: 'acme/r1', repository: { mine: true } })
  })

  test('a fetch that fails reads the files of the last opening, and says they were not fetched', async () => {
    let fetched = true
    const r = rules('offline', {
      checkout: async (repo) => {
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched }
      },
    })
    await r.reading.openAndWait('r1', 'chat:a')
    r.reading.release('chat:a')
    fetched = false
    expect((await r.reading.openAndWait('r1', 'chat:a')).state).toBe('open')
    expect(logged().map(l => l.fetched)).toEqual([true, false])
  })

  test('an index that cannot be built does not close the repository: its files are there to read', async () => {
    const closed: string[] = []
    const status = { repository: 'acme/r1', commit: '', fileCount: 0, lastError: { code: 'worktree_failed', message: '' } } as unknown as CodeIndexRepoStatus
    const r = rules('noindex', { index: () => ({ open: async () => status, close: async name => { closed.push(name) } }) })
    expect(await r.reading.openAndWait('r1', 'chat:a')).toMatchObject({ state: 'open', commit: null, files: null })
    r.reading.release('chat:a')
    expect(closed).toEqual(['acme/r1'])
  })

  test('an unknown repository is looked up once in the list of now, then refused', async () => {
    let reads = 0
    const root = join(dir, 'unknown', 'workspace')
    mkdirSync(root, { recursive: true })
    const late: RunnerRepository = { id: 'late', fullName: 'acme/late', cloneUrl: 'https://git.example/x.git', defaultBranch: 'main', mountPath: join(root, 'acme/late') }
    const reading: ReadingRepositories = new ReadingRepositories({
      workspaceRoot: root,
      stateFile: join(dir, 'unknown', 'reading.json'),
      checkouts: { setReading: () => {}, checkoutReading: async repo => ({ path: repo.mountPath, error: null, fetched: true }) },
      index: () => null,
      refresh: async () => {
        reads++
        reading.setRepositories([late], [])
      },
    })
    expect((await reading.open('late', 'chat:a')).repository.repository).toBe('acme/late')
    await expect(reading.open('nobody', 'chat:a')).rejects.toBeInstanceOf(UnknownReadingRepository)
    expect(reads).toBe(2)
  })

  test('an entry outside the workspace\'s folder, at its root or at a main repository\'s place is never touched', async () => {
    const r = rules('outside', { count: 1 })
    const outside = join(dir, 'outside', 'config')
    mkdirSync(join(outside, '.git'), { recursive: true })
    const at = (id: string, mountPath: string): RunnerRepository => ({ ...r.repos[0]!, id, fullName: `acme/${id}`, mountPath })
    const main = at('main', join(r.root, 'acme/main'))
    mkdirSync(join(r.root, 'acme/main/.git'), { recursive: true })
    r.reading.setRepositories([at('a', outside), at('b', r.root), at('c', `${r.root}/../config`), at('d', main.mountPath)], [main])
    expect(r.reading.status().repositories).toEqual([])
    r.reading.setRepositories([], [main])
    await Bun.sleep(20)
    expect(existsSync(join(outside, '.git'))).toBe(true)
    expect(existsSync(join(r.root, 'acme/main/.git'))).toBe(true)
  })

  test('a state file that names a folder outside is not followed', () => {
    const root = join(dir, 'state', 'workspace')
    const outside = join(dir, 'state', 'config')
    mkdirSync(root, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(dir, 'state', 'reading.json'), JSON.stringify({ repositories: [{ id: 'x', path: outside, bytes: 1 }, { id: 'y', path: `${root}/../config` }, null, 7] }))
    const reading = new ReadingRepositories({ workspaceRoot: root, stateFile: join(dir, 'state', 'reading.json'), checkouts: { setReading: () => {}, checkoutReading: async () => { throw new Error('no') } }, index: () => null, refresh: async () => {} })
    reading.setRepositories([], [])
    expect(existsSync(outside)).toBe(true)
  })
})

test('Git\'s progress is one number that never goes back', () => {
  const p = cloneProgress()
  expect(p('Cloning into …\n')).toBeNull()
  expect(p('remote: Counting objects: 50% (1/2)\rReceiving objects:  50% (1/2)\r')).toBe(10)
  expect(p('Receiving objects: 100% (2/2), done.\n')).toBe(20)
  expect(p('Resolving deltas: 100%\nReceiving objects:   0% (0/9)\rReceiving objects:  10% (1/9)\r')).toBe(27)
  expect(p('Receiving objects: 100% (9/9), done.\n')).toBe(90)
  expect(p('Updating files:  50% (1/2)\r')).toBe(95)
  expect(p('Receiving objects:   1% (1/90)\r')).toBe(95)
  expect(p('Updating files: 100% (2/2), done.\n')).toBe(100)
})
