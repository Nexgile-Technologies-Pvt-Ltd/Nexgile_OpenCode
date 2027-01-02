/**
 * RPO-5.1: the repositories an agent opens on demand. First twelve real repositories of the fake GitHub, through the
 * real checkouts, the credential socket and the real code index: opening one in every chat's folder, sharing its clone,
 * the five a chat has at once, closing and opening again, a push between two openings, a repository that leaves the list
 * and a restart; searching all of them, open or not (RPO-5.2). Then the rules about room, failures, turns and first
 * readings of the class alone, with a disk and clones the test sets.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { CODE_READING_LIMITS, type CodeIndexRepoStatus, type CodeReadingRepository, type CodeReadingSearchRequest, type CodeReadingSearchResult } from '@nexgile/shared/protocol'
import { bareRepoPath } from '../../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { codeIndexPath, createRunnerCodeIndex, type RunnerCodeIndex } from '../../code-index.ts'
import { lineIn, shortFolder } from '../../__tests__/helpers/line-in.ts'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { Checkouts, cloneProgress, runnerGitTransportArgs, type ReadingCheckout, type ReadingCheckoutHooks } from '../checkouts.ts'
import { startCredentialSocket, type CredentialSocket } from '../credential-socket.ts'
import { readGitHubHost, type GitHubHost } from '../host.ts'
import { folderBytes, ReadingRepositories, readingLimitBytes, UnknownReadingRepository, type ReadingOptions } from '../reading.ts'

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
describe('twelve repositories of a Git host', () => {
  const names = Array.from({ length: 12 }, (_, i) => `acme-dev/svc-${String(i + 1).padStart(2, '0')}`)
  let fake: FakeGitHub
  let host: GitHubHost
  let socket: CredentialSocket
  let env: NodeJS.ProcessEnv
  let connected = new Set<string>()
  let ids: string[] | null = null
  /** The runner of this test. One of a test before may still put something away, and what it lists is no longer what the socket goes by. */
  let latest = ''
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
    const path = lineIn(shortFolder('rd-'), 'git.sock')
    const broker = { get: async () => access, current: () => access, allows: (name: string) => connected.has(name.toLowerCase()), refused: () => false }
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
    latest = name
    mkdirSync(root, { recursive: true })
    const broker = { get: async () => ({ token: 't', expiresAt: Date.now() + 3_600_000, repositories: names, installations: [{ token: 't', repositories: names }], botLogin: 'b', commitIdentity: { name: 'b', email: 'b@x' } }), current: () => null, allows: () => true, refused: () => false }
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
        if (latest !== name) return
        connected = new Set(list.map(n => n.toLowerCase()))
        ids = repositoryIds
      },
    })
    const index = createRunnerCodeIndex({ workspaceRoot: root, cacheDir: join(dir, name, 'code-index'), checkouts: () => checkouts.connected(), gitTransportArgs: () => runnerGitTransportArgs({ helpersDir: HELPERS, allowHttp: true }), env: () => env, watch: false, lowPriority: false, ...(room ? { room } : {}) })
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

  const all = Array.from({ length: 12 }, (_, i) => `id-${String(i + 1).padStart(2, '0')}`)
  const search = (r: ReturnType<typeof runner>, query: string, over: Partial<CodeReadingSearchRequest> = {}) => r.reading.search({ query, repositoryIds: all, session: 'chat:a', waitMs: 15_000, ...over })
  const byId = (found: CodeReadingSearchResult) => Object.fromEntries(found.repositories.map(x => [x.repositoryId.slice(3), x]))

  test('RPO-5.2: a word that is only in the eleventh is found, whether it was opened, is open, or its clone is gone', async () => {
    const r = runner('search', { sizeOf: async path => (existsSync(path) ? 100 * MB : 0), limitBytes: 250 * MB })
    await r.checkouts.sync()
    await r.index.catchUp()

    // Nobody opened one of the seven yet: they are read one after another while the search waits
    const first = await search(r, 'handlerOfService11')
    const old = byId(first)['11']!.commit
    expect(first.repositories.map(x => x.state)).toEqual(Array(12).fill('searched'))
    expect(first.hits[0]).toMatchObject({ repositoryId: 'id-11', path: 'src/handler11.ts', line: 1, matched: first.words })
    expect(byId(first)['11']).toMatchObject({ repository: 'acme-dev/svc-11', open: false, commit: expect.stringMatching(/^[0-9a-f]{40}$/), partly: false })
    expect(byId(first)['11']!.indexedAt).toBeGreaterThan(0)
    // the clones stayed within their limit: two of the seven are on the disk, all seven indexes are kept
    const states = r.reading.status('chat:a').repositories
    expect(states.filter(x => x.state === 'kept')).toHaveLength(2)
    expect(states.filter(x => x.state === 'on_demand')).toHaveLength(5)
    expect(r.reading.status().bytes).toBeLessThanOrEqual(250 * MB)
    expect(connected.size).toBe(5)

    // The sixth's clone is gone: the hit has its place, not its text; a main one's and a kept one's have it
    const sixth = await search(r, 'handlerOfService06', { waitMs: 0 })
    expect(sixth.hits[0]).toMatchObject({ repositoryId: 'id-06', path: 'src/handler06.ts', line: 1, symbols: ['handlerOfService06'], text: null })
    expect((await search(r, 'handlerOfService12', { waitMs: 0 })).hits[0]!.text).toContain('handlerOfService12')
    const main = await search(r, 'handlerOfService02', { waitMs: 0 })
    expect(main.hits[0]).toMatchObject({ repositoryId: 'id-02', text: expect.stringContaining('handlerOfService02') })
    expect(byId(main)['02']).toMatchObject({ open: true, commit: expect.stringMatching(/^[0-9a-f]{40}$/) })

    // Its index is as old as its last opening, and says so; opened, it is as new as the branch
    const head = push(names[10]!, 'quokka.ts', 'export const quokkaRate = 11\n')
    expect((await search(r, 'quokkaRate', { waitMs: 0 })).hits).toEqual([])
    expect(byId(await search(r, 'quokkaRate', { waitMs: 0 }))['11']!.commit).toBe(old)
    await r.reading.openAndWait('id-11', 'chat:a')
    const now = await search(r, 'quokkaRate', { waitMs: 0 })
    expect(now.hits.map(h => [h.repositoryId, h.path])).toEqual([['id-11', 'src/quokka.ts']])
    expect(byId(now)['11']).toMatchObject({ commit: head, open: true })
    expect(byId(await search(r, 'quokkaRate', { waitMs: 0, session: 'chat:b' }))['11']!.open).toBe(false)

    // Only those asked for are searched, and after a restart the kept indexes answer without a clone
    expect((await search(r, 'quokkaRate', { repositoryIds: ['id-07'] })).repositories.map(x => x.repositoryId)).toEqual(['id-07'])
    r.index.indexes.dispose()
    lines.length = 0
    const again = runner('search')
    const restarted = await search(again, 'quokkaRate', { waitMs: 0 })
    expect(restarted.hits.map(h => h.repositoryId)).toEqual(['id-11'])
    expect(byId(restarted)['11']).toMatchObject({ commit: head, open: false })
    expect(lines.filter(l => l.includes('"action":"clone"'))).toEqual([])
  }, 120_000)

  test('RPO-5.2: a repository that leaves the list loses its index too, also when it left while the runner was stopped', async () => {
    const r = runner('forget')
    const copies = () => readdirSync(join(dir, 'forget', 'code-index')).length
    await r.reading.openAndWait('id-06', 'chat:a')
    await r.reading.openAndWait('id-07', 'chat:a')
    expect(copies()).toBe(2)
    r.reading.setRepositories(r.more.filter(x => x.id !== 'id-06'), r.main)
    await until(() => copies() === 1)
    expect((await search(r, 'handlerOfService06', { waitMs: 0 })).repositories.map(x => x.repositoryId)).not.toContain('id-06')
    r.index.indexes.dispose()
    // the list comes before the code index at a start: what is not listed any more goes once that runs
    let index: ReturnType<NonNullable<ReadingOptions['index']>> = null
    const later = new ReadingRepositories({ workspaceRoot: r.root, stateFile: join(dir, 'forget', 'reading.json'), checkouts: { checkoutReading: async () => { throw new Error('no') }, setReading: () => {} }, index: () => index, refresh: async () => {} })
    later.setRepositories(r.more.filter(x => x.id !== 'id-06' && x.id !== 'id-07'), r.main)
    expect(copies()).toBe(1)
    index = r.index.indexes
    later.indexReady()
    expect(copies()).toBe(0)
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

const noIndex: NonNullable<ReturnType<ReadingOptions['index']>> = {
  open: async () => { throw new Error('not here') },
  close: async () => {},
  status: () => [],
  searchHeld: async () => null,
  copyBytes: () => null,
  dropCopy: () => {},
}

/** Clones that take what the test says, on a disk of the test. */
function rules(name: string, over: { count?: number; main?: number; indexLimit?: number; sizes?: Record<string, number>; limit?: number; free?: () => number; checkout?: (repo: RunnerRepository, hooks: ReadingCheckoutHooks) => Promise<ReadingCheckout>; syncMain?: () => void; index?: ReadingOptions['index'] } = {}) {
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
    ...(over.syncMain ? { syncMain: over.syncMain } : {}),
    limitBytes: over.limit ?? 1_000 * MB,
    ...(over.indexLimit !== undefined ? { indexLimitBytes: over.indexLimit } : {}),
    disk: () => ({ free: over.free?.() ?? 100 * 1024 ** 3, size: 200 * 1024 ** 3 }),
    sizeOf: async path => (existsSync(path) ? (over.sizes?.[basename(path)] ?? 100) * MB : 0),
    now: () => (clock += 10),
  })
  reading.setRepositories(repos.slice(over.main ?? 0), repos.slice(0, over.main ?? 0))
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

  test('a folder is measured on Windows as well, which has no `du` (MCH-11)', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'folder-bytes-'))
    mkdirSync(join(folder, 'a', 'b'), { recursive: true })
    writeFileSync(join(folder, 'one'), 'x'.repeat(5_000))
    writeFileSync(join(folder, 'a', 'b', 'two'), 'x'.repeat(70_000))
    expect(await folderBytes(folder, 'win32')).toBe(75_000)
    expect(await folderBytes(folder)).toBeGreaterThanOrEqual(75_000)
    expect(await folderBytes(join(folder, 'gone'), 'win32')).toBe(0)
    expect(await folderBytes(join(folder, 'gone'))).toBe(0)
    rmSync(folder, { recursive: true })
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
    const r = rules('noindex', { index: () => ({ ...noIndex, open: async () => status, close: async name => { closed.push(name) } }) })
    expect(await r.reading.openAndWait('r1', 'chat:a')).toMatchObject({ state: 'open', commit: null, files: null })
    r.reading.release('chat:a')
    expect(closed).toEqual(['acme/r1'])
  })

  test('HLP-4: one that failed is fetched once more for a person, without a chat that holds it; one on its way, one that is there and an unknown one start nothing', async () => {
    let works = false
    let free = () => {}
    const cloned: string[] = []
    let synced = 0
    const r = rules('again', {
      main: 1,
      syncMain: () => { synced++ },
      checkout: async (repo) => {
        cloned.push(repo.id)
        if (!works) return { path: repo.mountPath, error: { code: 'auth_failed', message: 'no' }, fetched: false }
        await new Promise<void>(resolve => (free = resolve))
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      },
    })
    expect(await r.reading.openAndWait('r2', 'chat:a')).toMatchObject({ state: 'failed', error: { code: 'auth_failed' } })
    works = true
    await r.reading.again('r2')
    // its token is asked for while it is on its way, though nobody holds it
    expect(r.held.at(-1)).toEqual(['r2'])
    await until(() => cloned.length === 2)
    await r.reading.again('r2')
    free()
    await until(() => !r.reading.busy())
    expect(cloned).toEqual(['r2', 'r2'])
    expect(r.state('r2')).toMatchObject({ state: 'kept', mine: false })
    expect(r.state('r2').error).toBeUndefined()
    expect(r.held.at(-1)).toEqual([])
    // the ones kept checked out are the checkouts' own work
    expect(synced).toBe(0)
    await r.reading.again('r1')
    expect([synced, cloned.length]).toEqual([1, 2])
    await expect(r.reading.again('nobody')).rejects.toBeInstanceOf(UnknownReadingRepository)
    expect([synced, cloned.length]).toEqual([1, 2])
  })

  test('WIS-1: asked for the newest commit it is fetched though it was fetched just now, and it says when the fetch brought nothing', async () => {
    let refuses: 'auth_failed' | null = null
    let fetches = 0
    const r = rules('newest', {
      checkout: async (repo) => {
        fetches++
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: refuses === null, ...(refuses ? { notFetched: refuses } : {}) }
      },
    })
    expect(await r.reading.openAndWait('r1', 'chat:a')).toMatchObject({ state: 'open' })
    expect([fetches, r.reading.notFetched('r1'), r.reading.notFetched('nobody')]).toEqual([1, null, null])
    await r.reading.openAndWait('r1', 'chat:a')
    expect(fetches).toBe(1)
    await r.reading.openAndWait('r1', 'chat:a', { newest: true })
    expect(fetches).toBe(2)
    // The files of before stay open
    refuses = 'auth_failed'
    expect(await r.reading.openAndWait('r1', 'chat:a', { newest: true })).toMatchObject({ state: 'open' })
    expect([fetches, r.reading.notFetched('r1')]).toEqual([3, 'auth_failed'])
    refuses = null
    await r.reading.openAndWait('r1', 'chat:a', { newest: true })
    expect([fetches, r.reading.notFetched('r1')]).toEqual([4, null])
    // Somebody else reads it: their files do not change under them
    await r.reading.open('r1', 'chat:b')
    await r.reading.openAndWait('r1', 'chat:a', { newest: true })
    expect(fetches).toBe(4)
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

// ─── searching all of them: the rules alone (RPO-5.2) ────────────────────────

/** An index whose kept copies are what the test says: each opened repository gets one of 10 MB with its own name in it. */
function copies(over: { fails?: (repository: string) => boolean } = {}) {
  const root = new Map<string, string>()
  const kept = new Map<string, number>()
  const asked: string[] = []
  let gate: Promise<void> | null = null
  let reads = 0
  const most = { reads: 0 }
  const index = (at: (repository: string) => string): NonNullable<ReturnType<ReadingOptions['index']>> => ({
    ...noIndex,
    open: async (repository) => {
      await gate
      if (over.fails?.(repository)) return { repository, commit: '', fileCount: 0, lastError: { code: 'index_failed', message: '' } } as unknown as CodeIndexRepoStatus
      root.set(at(repository), repository)
      kept.set(at(repository), 10 * MB)
      return { repository, commit: 'c'.repeat(40), fileCount: 3 } as unknown as CodeIndexRepoStatus
    },
    searchHeld: async ({ repository, path }, query, { maxHits }) => {
      asked.push(repository)
      most.reads = Math.max(most.reads, ++reads)
      await Bun.sleep(1)
      reads--
      if (!kept.has(path ?? '')) return null
      return { files: 3, truncated: false, hits: Array.from({ length: maxHits }, (_, i) => ({ path: `f${i}.ts`, startLine: 1, endLine: 9, line: 2, score: 10 - i, matched: repository.endsWith('r2') ? 2 : 1, symbols: [], text: query })) }
    },
    copyBytes: path => kept.get(path) ?? null,
    dropCopy: (path) => { kept.delete(path) },
  })
  return { index, kept, asked, most, hold: (until: Promise<void>) => { gate = until } }
}

describe('searching all of them: the rules', () => {
  const ask = (r: ReturnType<typeof rules>, over: Partial<CodeReadingSearchRequest> = {}) => r.reading.search({ query: 'quokka rate', repositoryIds: r.repos.map(x => x.id), session: 'chat:a', waitMs: 5_000, ...over })
  const states = (found: CodeReadingSearchResult) => found.repositories.map(x => x.error?.code ?? x.state)
  const made = (name: string, c: ReturnType<typeof copies>, over: Parameters<typeof rules>[1] = {}) => {
    const root = join(dir, name, 'workspace')
    const index = c.index(repository => join(root, repository))
    return rules(name, { count: 4, ...over, index: () => index })
  }

  test('the ones nobody opened are read one at a time; a search does not wait longer than it was told, and says which it did not search', async () => {
    const c = copies()
    const go = Promise.withResolvers<void>()
    c.hold(go.promise)
    const r = made('first', c)
    const early = await ask(r, { waitMs: 20 })
    expect(states(early)).toEqual(['reading', 'reading', 'reading', 'reading'])
    expect(early.hits).toEqual([])
    // only the first is on its way, and a second search starts nothing more
    await ask(r, { waitMs: 0 })
    expect(r.calls).toEqual(['r1'])
    expect(r.reading.busy()).toBe(true)
    expect(r.state('r1').state).toBe('indexing')
    go.resolve()
    const all = await ask(r)
    expect(states(all)).toEqual(['searched', 'searched', 'searched', 'searched'])
    expect(r.calls).toEqual(['r1', 'r2', 'r3', 'r4'])
    // the ones with more of the words come first, at most three of a repository
    expect(all.hits.map(h => h.repositoryId)).toEqual(['r2', 'r2', 'r2', 'r1', 'r3', 'r4', 'r1', 'r3', 'r4', 'r1', 'r3', 'r4'])
    // named alone, a repository gives more
    expect((await ask(r, { repositoryIds: ['r3'] })).hits).toHaveLength(10)
    // nobody holds one of them, and nothing is read twice
    expect(r.held.at(-1)).toEqual([])
    expect(r.reading.busy()).toBe(false)
    expect(r.calls).toHaveLength(4)
  })

  test('an opening that somebody asked for comes before the first readings, and joins one that runs', async () => {
    const c = copies()
    const go = Promise.withResolvers<void>()
    c.hold(go.promise)
    const r = made('before', c)
    const opened = r.reading.openAndWait('r4', 'chat:b')
    await until(() => r.state('r4').state === 'indexing')
    const found = ask(r)
    await Bun.sleep(30)
    // r4 is being opened, so no first reading starts beside it
    expect(r.calls).toEqual(['r4'])
    go.resolve()
    expect(states(await found)).toEqual(['searched', 'searched', 'searched', 'searched'])
    expect((await opened).state).toBe('open')

    const d = copies()
    const later = Promise.withResolvers<void>()
    d.hold(later.promise)
    const s = made('joined', d)
    void ask(s, { waitMs: 0 })
    await until(() => s.state('r1').state === 'indexing')
    const mine = s.reading.openAndWait('r1', 'chat:b')
    later.resolve()
    expect(await mine).toMatchObject({ state: 'open', mine: true })
    expect(s.calls.filter(x => x === 'r1')).toHaveLength(1)
    await until(() => !s.reading.busy())
    expect(s.state('r1', 'chat:b').state).toBe('open')
  })

  test('one that cannot be read says why, does not stop the others, and is not tried again for ten minutes', async () => {
    const c = copies({ fails: repository => repository.endsWith('r3') })
    const tried: string[] = []
    const r = made('fails', c, {
      checkout: async (repo) => {
        tried.push(repo.id)
        if (repo.id === 'r1') return { path: repo.mountPath, error: { code: 'auth_failed', message: '' }, fetched: false } as unknown as ReadingCheckout
        mkdirSync(join(repo.mountPath, '.git'), { recursive: true })
        return { path: repo.mountPath, error: null, fetched: true }
      },
    })
    const found = await ask(r)
    expect(states(found)).toEqual(['auth_failed', 'searched', 'no_index', 'searched'])
    expect(found.repositories[0]!.error!.message).toContain('refused access')
    expect(states(await ask(r))).toEqual(['auth_failed', 'searched', 'no_index', 'searched'])
    expect(tried).toEqual(['r1', 'r2', 'r3', 'r4'])
    r.tick(CODE_READING_LIMITS.firstReadAgainMs)
    await ask(r)
    expect(tried).toEqual(['r1', 'r2', 'r3', 'r4', 'r1', 'r3'])
  })

  test('with less than 2 GB free nobody is read for the first time; what has an index is still searched', async () => {
    let free = 100 * 1024 ** 3
    const c = copies()
    const r = made('low', c, { free: () => free })
    await r.reading.openAndWait('r2', 'chat:a')
    free = 1024 ** 3
    expect(states(await ask(r))).toEqual(['low_disk', 'searched', 'low_disk', 'low_disk'])
    expect(r.calls).toEqual(['r2'])
  })

  test('the clones of first readings are the first to be removed; one too large for the space is still searched', async () => {
    const c = copies()
    const r = made('clones', c, { limit: 250 * MB, sizes: { r4: 300 } })
    await r.reading.openAndWait('r2', 'chat:a')
    r.reading.release('chat:a')
    expect(states(await ask(r))).toEqual(['searched', 'searched', 'searched', 'searched'])
    expect(r.state('r4')).toMatchObject({ state: 'failed', bytes: null, error: { code: 'too_large' } })
    expect(r.reading.status().bytes).toBeLessThanOrEqual(250 * MB)
    const all = await ask(r)
    expect(all.hits.filter(h => h.repositoryId === 'r4').length).toBeGreaterThan(0)
  })

  test('the indexes have a limit of their own: a first reading gives way to what was opened, one used longest ago to a newer one', async () => {
    const c = copies()
    const r = made('indexes', c, { indexLimit: 25 * MB })
    for (const id of ['r1', 'r2']) {
      await r.reading.openAndWait(id, 'chat:a')
      r.reading.release('chat:a')
    }
    expect(states(await ask(r))).toEqual(['searched', 'searched', 'index_space', 'index_space'])
    // it is not tried again with each search
    expect(states(await ask(r))).toEqual(['searched', 'searched', 'index_space', 'index_space'])
    expect(r.calls).toEqual(['r1', 'r2', 'r3', 'r4'])
    // an open one is not counted; once it is closed the one used longest ago goes
    const names = () => [...c.kept.keys()].map(p => p.slice(-2)).sort()
    await r.reading.openAndWait('r3', 'chat:a')
    expect(names()).toEqual(['r1', 'r2', 'r3'])
    r.reading.release('chat:a')
    expect(names()).toEqual(['r2', 'r3'])
    expect(states(await ask(r, { waitMs: 0 }))).toEqual(['index_space', 'searched', 'searched', 'index_space'])
  })

  test('searches of several chats read the kept indexes one after another', async () => {
    const c = copies()
    const r = made('queue', c)
    await ask(r)
    c.asked.length = 0
    const found = await Promise.all(['chat:a', 'chat:b', 'chat:c'].map(session => ask(r, { session })))
    expect(found.map(f => states(f))).toEqual(Array.from({ length: 3 }, () => ['searched', 'searched', 'searched', 'searched']))
    expect(c.asked).toHaveLength(12)
    expect(c.most.reads).toBe(1)
  })

  test('while a repository is brought to a new commit its hits are places without text: the files are no longer those of the index', async () => {
    const c = copies()
    const r = made('moving', c)
    await r.reading.openAndWait('r1', 'chat:a')
    const one = () => ask(r, { repositoryIds: ['r1'], waitMs: 0 })
    expect((await one()).hits[0]).toMatchObject({ path: 'f0.ts', line: 2, text: expect.any(String) })
    const go = Promise.withResolvers<void>()
    c.hold(go.promise)
    r.tick(60 * 60_000)
    const again = r.reading.openAndWait('r1', 'chat:a')
    await until(() => r.state('r1').state === 'indexing')
    const meanwhile = await one()
    expect(states(meanwhile)).toEqual(['searched'])
    expect(meanwhile.hits[0]).toMatchObject({ path: 'f0.ts', line: 2, text: null })
    go.resolve()
    await again
    expect((await one()).hits[0]!.text).not.toBeNull()
  })

  test('the main ones are searched too: open, or being indexed, and never cloned here', async () => {
    const c = copies()
    const r = made('main', c, { main: 2 })
    const found = await ask(r, { waitMs: 5_000 })
    // their index is the workspace's own, which the test's index does not have
    expect(states(found)).toEqual(['reading', 'reading', 'searched', 'searched'])
    expect(r.calls).toEqual(['r3', 'r4'])
    expect(c.asked).toContain('acme/r1')
  })

  test('words that no index has are said, and no repository is read for them; an unknown repository is left out', async () => {
    const c = copies()
    const r = made('words', c)
    const none = await ask(r, { query: 'where is the ???' })
    expect(none).toMatchObject({ words: 0, hits: [] })
    expect(r.calls).toEqual([])
    expect((await ask(r, { repositoryIds: ['r1', 'nobody'] })).repositories.map(x => x.repositoryId)).toEqual(['r1'])
  })

  test('another repository in the folder of one that left does not answer with the old one\'s index', async () => {
    const c = copies()
    const r = made('taken', c)
    await r.reading.openAndWait('r1', 'chat:a')
    r.reading.release('chat:a')
    const go = Promise.withResolvers<void>()
    c.hold(go.promise)
    r.reading.setRepositories([{ ...r.repos[0]!, id: 'new' }, ...r.repos.slice(1)], [])
    const found = await r.reading.search({ query: 'quokka', repositoryIds: ['new'], session: 'chat:a', waitMs: 0 })
    expect(found).toMatchObject({ hits: [], repositories: [{ state: 'reading' }] })
    go.resolve()
    await until(() => !r.reading.busy())
    expect((await r.reading.search({ query: 'quokka', repositoryIds: ['new'], session: 'chat:a', waitMs: 5_000 })).repositories[0]!.state).toBe('searched')
    expect(r.calls).toEqual(['r1', 'new'])
  })
})
