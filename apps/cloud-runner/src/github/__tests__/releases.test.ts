/**
 * RPO-10: the code of releases in an agent's workspace, with real repositories, worktrees and code indexes: what a chat
 * finds in a release's folder while the default branch stays as it is, two releases at once, an index made from the
 * default branch's, a branch that moves or goes, who holds what, room on the disk, and what differs between two.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { spawnCodeIndexGit, type CodeIndexRoot, type RepoCodeIndexes } from '@nexgile/server-core/services/code-index'
import { CODE_READING_LIMITS, CODE_RELEASE_LIMITS, type CodeReleaseCompareRequest, type CodeReleaseReading, type CodeReleaseRef } from '@nexgile/shared/protocol'
import { createRunnerCodeIndex, type RunnerCodeIndex } from '../../code-index.ts'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { UnknownReadingRepository } from '../reading.ts'
import { filesAndAreas, numberedPatch } from '../release-compare.ts'
import { ReleaseCheckouts, type ReleaseClone, type ReleasesOptions } from '../releases.ts'

setDefaultTimeout(30_000)

const SHOP = 'acme/shop'
const CHAT = 'chat:0190a000-0000-7000-8000-0000000000c1'
const OTHER = 'chat:0190a000-0000-7000-8000-0000000000c2'
const V5: CodeReleaseRef = { type: 'tag', name: 'v5.0.3' }
const V4: CodeReleaseRef = { type: 'branch', name: 'release/4' }
const GB = 1024 ** 3

let base: string
let tmp: string
let n = 0
const events: Array<{ event: string; fields: Record<string, unknown> }> = []
let stop: Array<() => void> = []

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

function commit(work: string, files: Record<string, string | null>, message = 'change'): string {
  for (const [path, text] of Object.entries(files)) {
    const file = join(work, path)
    if (text === null) rmSync(file)
    else {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
  }
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', message)
  return git(work, 'rev-parse', 'HEAD')
}

const session = (minutes: number) => `/** How long a session is valid. */\nexport const SESSION_MINUTES = ${minutes}\n\nexport function sessionEnds(startedAt: number) {\n  return startedAt + SESSION_MINUTES * 60_000\n}\n`

/** The repository of the story: releases 4 and 5 are live, and `main` is release 6. */
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'releases-'))
  const work = join(base, 'work')
  git(base, 'init', '--bare', '-q', '-b', 'main', 'shop.git')
  git(base, 'clone', '-q', join(base, 'shop.git'), work)
  const same = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/lib/part${i}.ts`, `export function partNumber${i}() {\n  return ${i}\n}\n`]))
  commit(work, {
    ...same,
    'src/session.ts': session(20),
    'src/discount.ts': 'export function discount(total: number) {\n  return total > 100 ? 5 : 0\n}\n',
    'src/pages/old-report.tsx': 'export default function OldReport() {\n  return null\n}\n',
    '.nexgileignore': 'secret-plans/\n',
    'secret-plans/next.md': 'nothing yet\n',
  })
  git(work, 'push', '-q', 'origin', 'HEAD:main', 'HEAD:release/4')
  commit(work, {
    'src/session.ts': session(30),
    'src/discount.ts': 'export function discount(total: number) {\n  return total > 200 ? 5 : 0\n}\n',
    'src/lockout.ts': `/** A user is locked after five wrong passwords. */\nexport const MAX_ATTEMPTS = 5\nconst key = '${'gh' + 'p_'}${'a1B2'.repeat(9)}'\n`,
    'src/pages/old-report.tsx': null,
    'secret-plans/next.md': 'buy the other shop\n',
  })
  git(work, 'tag', '-a', 'v5.0.3', '-m', 'release 5')
  git(work, 'push', '-q', 'origin', 'HEAD:main', 'v5.0.3')
  commit(work, { 'src/session.ts': null, 'src/auth/session.ts': session(60) })
  git(work, 'push', '-q', 'origin', 'HEAD:main')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(base, `case${++n}-`)))
  events.length = 0
  stop = [onLogEvent((event, fields) => events.push({ event, fields })), setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })]
})
afterEach(() => {
  for (const end of stop.reverse()) end()
})

interface Runner {
  root: string
  releases: ReleaseCheckouts
  index: RunnerCodeIndex
  ofReleases: RepoCodeIndexes
  /** The connected clones; a test changes them. */
  clones: ReleaseClone[]
  read: Map<string, number>
}

/** A runner whose workspace has the shop checked out at `main`, with its index. `at`: the folder of an earlier one. */
async function runner(over: Partial<ReleasesOptions> = {}, at?: string): Promise<Runner> {
  const home = at ?? tmp
  const root = join(home, 'workspace')
  const clone = join(root, SHOP)
  if (!existsSync(clone)) {
    mkdirSync(dirname(clone), { recursive: true })
    git(home, 'clone', '-q', join(base, 'shop.git'), clone)
  }
  const clones: ReleaseClone[] = [{ id: 'shop', nameWithOwner: SHOP, path: clone }]
  const index = createRunnerCodeIndex({ workspaceRoot: root, cacheDir: join(home, 'code-index'), checkouts: () => clones.map(c => ({ ...c, defaultBranch: 'main' })), watch: false, lowPriority: false, shouldPause: () => false, mustStop: () => false })
  await index.catchUp()
  const ofReleases = index.releaseIndexes(() => releases.roots())
  const read = new Map<string, number>()
  const releases: ReleaseCheckouts = new ReleaseCheckouts({
    workspaceRoot: root,
    stateFile: join(home, 'cloud-releases.json'),
    clones: () => clones,
    reading: { openAndWait: async () => { throw new Error('no repository is opened on demand here') }, release: () => {}, repositoryOf: () => undefined },
    refresh: async () => {},
    git: spawnCodeIndexGit(),
    code: () => ({
      rootOf: repository => index.roots().find(r => r.repository === repository),
      open: async name => {
        const status = await ofReleases.open(name)
        read.set(name, ofReleases.filesRead(name))
        return status
      },
      close: name => ofReleases.close(name),
      searchHeld: (where, query, limits) => ofReleases.searchHeld(where, query, limits),
      dropCopy: path => ofReleases.dropCopy(path),
      changed: () => {},
    }),
    disk: () => ({ free: 100 * GB }),
    ...over,
  })
  stop.push(() => {
    index.indexes.dispose()
    ofReleases.dispose()
  })
  return { root, releases, index, ofReleases, clones, read }
}

async function open({ releases }: Runner, ref: CodeReleaseRef, chat = CHAT, repositoryId = 'shop'): Promise<CodeReleaseReading> {
  await releases.open({ repositoryId, ref, session: chat })
  return settled(releases, ref, chat)
}

async function settled(releases: ReleaseCheckouts, ref: CodeReleaseRef, chat = CHAT): Promise<CodeReleaseReading> {
  for (;;) {
    const at = releases.status(chat).releases.find(r => r.ref.type === ref.type && r.ref.name === ref.name)
    if (!at) throw new Error(`the workspace does not know ${ref.name}`)
    if (!releases.busy()) return at
    await Bun.sleep(5)
  }
}

const compare = (r: Runner, over: Partial<Required<CodeReleaseCompareRequest>> = {}) =>
  r.releases.compare({ repositoryId: 'shop', from: V4, to: V5, ofDefault: false, session: CHAT, area: '', paths: [], ...over }, r.root)

describe('opening a release', () => {
  test('its files are those of its commit, in a folder of its own, while the default branch stays as it is', async () => {
    const r = await runner()
    const { release, closed } = await r.releases.open({ repositoryId: 'shop', ref: V5, session: CHAT })
    expect(release).toMatchObject({ state: 'waiting', mine: true, repository: SHOP, folder: '.releases/acme/shop@v5.0.3', commit: null })
    expect(closed).toBeNull()

    const at = await settled(r.releases, V5)
    expect(at).toMatchObject({ state: 'open', commit: git(join(base, 'work'), 'rev-parse', 'v5.0.3^{commit}'), files: 43 })
    expect(readFileSync(join(r.root, at.folder, 'src/session.ts'), 'utf8')).toContain('SESSION_MINUTES = 30')
    expect(readFileSync(join(r.root, SHOP, 'src/auth/session.ts'), 'utf8')).toContain('SESSION_MINUTES = 60')
    expect(git(join(r.root, SHOP), 'status', '--porcelain')).toBe('')
    expect(git(join(r.root, SHOP), 'branch', '-a', '--format=%(refname:short)').split('\n').sort()).toEqual(['main', 'origin', 'origin/main', 'origin/release/4'])
    // A search over the whole workspace does not enter it
    expect(readFileSync(join(r.root, '.ignore'), 'utf8')).toBe('/.releases/\n')
    expect(r.releases.openOf(CHAT)).toEqual([{ repository: 'acme/shop@v5.0.3', path: join(r.root, at.folder), commit: at.commit }])
    expect(r.releases.openOf(OTHER)).toEqual([])
    expect(events.filter(e => e.event === 'github.release').map(e => e.fields)).toEqual([expect.objectContaining({ repository: SHOP, action: 'open', result: 'ok', kept: false, index: 'ok' })])
  })

  test('two releases at once: each one is searched by itself, and neither is in an answer about today', async () => {
    const r = await runner()
    const [four, five] = [await open(r, V4), await open(r, V5)]
    expect([four.state, five.state]).toEqual(['open', 'open'])
    const minutes = async (ref: CodeReleaseRef) => {
      const found = await r.releases.search({ repositoryId: 'shop', ref, session: CHAT, query: 'SESSION_MINUTES' })
      expect(found.state).toBe('searched')
      return found.hits.map(h => [h.path, /MINUTES = (\d+)/.exec(h.text ?? '')?.[1]])
    }
    expect(await minutes(V4)).toEqual([['src/session.ts', '20']])
    expect(await minutes(V5)).toEqual([['src/session.ts', '30']])
    expect((await r.index.indexes.searchHeld({ repository: SHOP }, 'SESSION_MINUTES', { maxHits: 5, excerpt: 3 }))!.hits.map(h => h.path)).toEqual(['src/auth/session.ts'])
    // Another chat has neither open
    expect(await r.releases.search({ repositoryId: 'shop', ref: V5, session: OTHER, query: 'SESSION_MINUTES' })).toMatchObject({ state: 'not_open', hits: [] })
    // Nothing of a release stays in the memory
    expect(r.ofReleases.fileCount()).toBe(0)
  })

  test('the index starts from the one of the default branch: only the files that differ are read', async () => {
    const r = await runner()
    expect(r.index.indexes.filesRead(SHOP)).toBe(43)
    await open(r, V5)
    // src/session.ts, which `main` moved
    expect(r.read.get('acme/shop@v5.0.3')).toBe(1)
    await open(r, V4)
    expect(r.read.get(`acme/shop@${r.releases.openOf(CHAT)[1]!.repository.split('@')[1]}`)).toBe(3)
    // and it says what one that read every file says
    const alone = createRunnerCodeIndex({ workspaceRoot: join(tmp, 'alone'), cacheDir: null, checkouts: () => [], watch: false, shouldPause: () => false })
    const root: CodeIndexRoot = { ...r.releases.roots()[0]!, startFrom: undefined }
    const whole = alone.releaseIndexes(() => [root])
    await whole.open(root.repository)
    expect(whole.filesRead(root.repository)).toBe(43)
    for (const query of ['partNumber7', 'SESSION_MINUTES', 'discount total', 'MAX_ATTEMPTS']) {
      const limits = { maxHits: 10, excerpt: 3 }
      expect(await r.ofReleases.searchHeld({ repository: root.repository, path: root.path }, query, limits)).toEqual((await whole.searchHeld({ repository: root.repository }, query, limits))!)
    }
    whole.dispose()
    alone.indexes.dispose()
  })

  test('a file of the default branch that somebody changed on the disk is no start for the release', async () => {
    const r = await runner()
    writeFileSync(join(r.index.roots()[0]!.path, 'src/lib/part7.ts'), 'export function partNumber8() {\n  return 8\n}\n')
    await open(r, V5)
    expect(r.read.get('acme/shop@v5.0.3')).toBe(2)
    const found = await r.releases.search({ repositoryId: 'shop', ref: V5, session: CHAT, query: 'partNumber7' })
    expect(found.hits[0]).toMatchObject({ path: 'src/lib/part7.ts', text: expect.stringContaining('return 7') })
  })

  test('a commit is read by its whole name or a part of it; one that the host does not have is not found', async () => {
    const r = await runner()
    const first = git(join(base, 'shop.git'), 'rev-parse', 'release/4')
    expect(await open(r, { type: 'commit', name: first })).toMatchObject({ state: 'open', commit: first, folder: `.releases/acme/shop@${first.slice(0, 12)}` })
    expect(await open(r, { type: 'commit', name: first.slice(0, 9) })).toMatchObject({ state: 'open', commit: first })
    for (const ref of [{ type: 'commit', name: 'abcdef1' }, { type: 'commit', name: 'a'.repeat(40) }, { type: 'tag', name: 'v9' }, { type: 'branch', name: 'v5.0.3' }] as CodeReleaseRef[]) {
      expect(await open(r, ref)).toMatchObject({ state: 'failed', commit: null, error: { code: 'release_not_found', message: expect.stringContaining('does not have') } })
    }
    expect(events.at(-1)!.fields).toEqual({ repository: SHOP, action: 'open', result: 'error', code: 'release_not_found' })
  })

  test('a repository that is not connected is refused, also after the list was read again', async () => {
    let asked = 0
    const r = await runner({ refresh: async () => { asked++ } })
    await expect(r.releases.open({ repositoryId: 'other', ref: V5, session: CHAT })).rejects.toBeInstanceOf(UnknownReadingRepository)
    expect(asked).toBe(1)
  })

  test('one that the workspace opens on demand is opened first, and held for as long as somebody reads its release', async () => {
    const root = join(tmp, 'workspace')
    const listed = { id: 'pay', fullName: 'acme/pay', mountPath: join(root, 'acme/pay') } as RunnerRepository
    const calls: string[] = []
    const r = await runner({
      reading: {
        repositoryOf: id => (id === 'pay' ? listed : undefined),
        openAndWait: async (id, who) => {
          calls.push(`open ${id} ${who}`)
          if (!existsSync(listed.mountPath)) git(tmp, 'clone', '-q', join(base, 'shop.git'), listed.mountPath)
          r.clones.push({ id: 'pay', nameWithOwner: 'acme/pay', path: listed.mountPath })
          return { state: 'open' } as never
        },
        release: who => { calls.push(`release ${who}`) },
      },
    })
    expect(await open(r, V5, CHAT, 'pay')).toMatchObject({ state: 'open', repository: 'acme/pay', folder: '.releases/acme/pay@v5.0.3' })
    expect(calls).toEqual(['open pay release:acme/pay@v5.0.3'])
    r.releases.release(CHAT)
    expect(calls.slice(1)).toEqual(['release release:acme/pay@v5.0.3'])
  })
})

describe('a branch that moves or goes', () => {
  /** A copy of the shop that this test may push to. */
  async function own(): Promise<{ r: Runner; push: (minutes: number) => string; remote: string; now: { at: number } }> {
    git(tmp, 'clone', '-q', '--bare', join(base, 'shop.git'), 'own.git')
    const work = join(tmp, 'own-work')
    git(tmp, 'clone', '-q', '-b', 'release/4', join(tmp, 'own.git'), work)
    const clone = join(tmp, 'workspace', SHOP)
    mkdirSync(dirname(clone), { recursive: true })
    git(tmp, 'clone', '-q', join(tmp, 'own.git'), clone)
    const now = { at: 1_000_000 }
    const r = await runner({ now: () => now.at })
    const push = (minutes: number) => {
      const made = commit(work, { 'src/session.ts': session(minutes) })
      git(work, 'push', '-q', '--force', 'origin', 'HEAD:release/4')
      return made
    }
    return { r, push, remote: join(tmp, 'own.git'), now }
  }
  const minutesIn = (r: Runner, at: CodeReleaseReading) => /MINUTES = (\d+)/.exec(readFileSync(join(r.root, at.folder, 'src/session.ts'), 'utf8'))![1]

  test('a chat that reads it keeps its files; the next opening after everybody let go has the new ones, and reads only those', async () => {
    const { r, push, now } = await own()
    const before = await open(r, V4)
    const moved = push(25)
    now.at += CODE_READING_LIMITS.freshMs + 1
    // Another chat joins what the first one reads
    expect(await open(r, V4, OTHER)).toMatchObject({ state: 'open', commit: before.commit })
    expect(minutesIn(r, before)).toBe('20')
    r.releases.release(OTHER)
    r.releases.release(CHAT)
    const after = await open(r, V4)
    expect(after).toMatchObject({ state: 'open', commit: moved, folder: before.folder })
    expect(minutesIn(r, after)).toBe('25')
    expect(r.read.get(r.releases.openOf(CHAT)[0]!.repository)).toBe(1)
    expect((await r.releases.search({ repositoryId: 'shop', ref: V4, session: CHAT, query: 'SESSION_MINUTES' })).hits[0]!.text).toContain('= 25')
  })

  test('a branch that is deleted is not found, whatever was read of it before', async () => {
    const { r, remote, now } = await own()
    await open(r, V4)
    r.releases.release(CHAT)
    git(remote, 'update-ref', '-d', 'refs/heads/release/4')
    now.at += CODE_READING_LIMITS.freshMs + 1
    expect(await open(r, V4)).toMatchObject({ state: 'failed', error: { code: 'release_not_found' } })
    expect(r.releases.openOf(CHAT)).toEqual([])
  })
})

describe('room', () => {
  const tags = (count: number): CodeReleaseRef[] => Array.from({ length: count }, (_, i) => ({ type: 'tag', name: `v1.${i}` }))
  /** A clone whose remote has as many tags as the test wants. */
  async function tagged(count: number, over: Partial<ReleasesOptions> = {}): Promise<Runner> {
    git(tmp, 'clone', '-q', '--bare', join(base, 'shop.git'), 'own.git')
    for (const { name } of tags(count)) git(join(tmp, 'own.git'), 'tag', name, 'v5.0.3^{commit}')
    const clone = join(tmp, 'workspace', SHOP)
    mkdirSync(dirname(clone), { recursive: true })
    git(tmp, 'clone', '-q', '--no-tags', join(tmp, 'own.git'), clone)
    let at = 1_000_000
    return runner({ now: () => at++, ...over })
  }
  const folders = (r: Runner) => readdirSync(join(r.root, '.releases/acme')).sort()

  test('a chat has four at once: the next one closes the one it used longest ago, whose files stay', async () => {
    const r = await tagged(5)
    for (const ref of tags(4)) await open(r, ref)
    await r.releases.search({ repositoryId: 'shop', ref: { type: 'tag', name: 'v1.0' }, session: CHAT, query: 'discount' })
    const { closed } = await r.releases.open({ repositoryId: 'shop', ref: { type: 'tag', name: 'v1.4' }, session: CHAT })
    expect(closed).toBe('.releases/acme/shop@v1.1')
    expect(await settled(r.releases, { type: 'tag', name: 'v1.1' })).toMatchObject({ state: 'kept', mine: false })
    expect(folders(r)).toHaveLength(5)
  })

  test('at most eight are on the disk: the one nobody reads that was used longest ago goes, and one that is read never does', async () => {
    const r = await tagged(CODE_RELEASE_LIMITS.onDisk + 2)
    const all = tags(CODE_RELEASE_LIMITS.onDisk + 2)
    await open(r, all[0]!, OTHER)
    for (const ref of all.slice(1)) await open(r, ref)
    expect(folders(r)).toEqual(all.filter((_, i) => i !== 1 && i !== 2).map(ref => `shop@${ref.name}`).sort())
    expect(existsSync(join(r.root, '.releases/acme/shop@v1.0/src/discount.ts'))).toBe(true)
    // What went left no worktree and no ref in the clone
    expect(git(join(r.root, SHOP), 'worktree', 'list').split('\n')).toHaveLength(2 + CODE_RELEASE_LIMITS.onDisk)
    expect(git(join(r.root, SHOP), 'for-each-ref', '--format=%(refname)', 'refs/nexgile').split('\n')).toHaveLength(CODE_RELEASE_LIMITS.onDisk)
    expect(events.filter(e => e.fields.action === 'remove').map(e => e.fields.reason)).toEqual(['room', 'room'])
  })

  test('nothing is checked out with less than 2 GB free once the others are gone', async () => {
    let free = 100 * GB
    const r = await tagged(2, { disk: () => ({ free }) })
    await open(r, tags(2)[0]!)
    free = GB
    expect(await open(r, tags(2)[1]!)).toMatchObject({ state: 'failed', error: { code: 'low_disk' } })
    expect(folders(r)).toEqual(['shop@v1.0'])
    r.releases.release(CHAT)
    expect(await open(r, tags(2)[1]!)).toMatchObject({ state: 'failed', error: { code: 'low_disk' } })
    expect(folders(r)).toEqual([])
  })

  test('after 7 days without a question it goes, with its index; not while a chat holds it', async () => {
    const now = { at: 1_000_000 }
    const r = await runner({ now: () => now.at })
    const at = await open(r, V5)
    const path = join(r.root, at.folder)
    now.at += CODE_RELEASE_LIMITS.unusedMs + 1
    await r.releases.sweep()
    expect(existsSync(path)).toBe(true)
    r.releases.release(CHAT)
    expect(r.ofReleases.copyBytes(path)).toBeGreaterThan(0)
    await r.releases.sweep()
    expect(existsSync(path)).toBe(false)
    expect(r.ofReleases.copyBytes(path)).toBeNull()
    expect(r.releases.status(CHAT).releases).toEqual([])
    expect(r.releases.roots()).toEqual([])
  })

  test('a repository that is disconnected takes its releases with it, also from a chat that reads one', async () => {
    const r = await runner()
    const at = await open(r, V5)
    r.clones.length = 0
    await r.releases.sweep()
    expect(existsSync(join(r.root, at.folder))).toBe(false)
    expect(r.releases.openOf(CHAT)).toEqual([])
    expect(events.at(-1)!.fields).toMatchObject({ action: 'remove', reason: 'disconnected' })
  })

  test('the next runner of the workspace has them on the disk, and reads only a file that was left half written', async () => {
    const first = await runner()
    const at = await open(first, V5)
    writeFileSync(join(first.root, at.folder, 'src/lib/part3.ts'), 'export func')
    const next = await runner({}, tmp)
    expect(next.releases.status(CHAT).releases).toMatchObject([{ state: 'kept', commit: at.commit, files: 43, mine: false }])
    expect(next.releases.roots().map(r => r.repository)).toEqual(['acme/shop@v5.0.3'])
    expect(await open(next, V5)).toMatchObject({ state: 'open', commit: at.commit })
    expect(next.read.get('acme/shop@v5.0.3')).toBe(1)
    expect(readFileSync(join(next.root, at.folder, 'src/lib/part3.ts'), 'utf8')).toContain('partNumber3')
    expect(events.at(-1)!.fields).toMatchObject({ kept: true })
  })

  test('a state file that names a folder outside removes nothing', async () => {
    const outside = join(tmp, 'keep')
    mkdirSync(outside)
    writeFileSync(join(tmp, 'cloud-releases.json'), JSON.stringify({ releases: [{ repositoryId: 'x', repository: SHOP, ref: V5, clone: tmp, path: outside, commit: 'a'.repeat(40), usedAt: 0 }, null, 7] }))
    const r = await runner()
    await r.releases.sweep()
    expect(existsSync(outside)).toBe(true)
    expect(r.releases.status(CHAT).releases).toEqual([])
  })
})

describe('comparing two releases', () => {
  test('finds the added rule, the changed limits and the removed page, and no more', async () => {
    const r = await runner()
    await open(r, V4)
    await open(r, V5)
    const all = await compare(r)
    expect(all).toMatchObject({
      state: 'compared',
      total: { folder: '', files: 4, added: 1, removed: 1, changed: 2, renamed: 0 },
      areas: [],
      hidden: 1,
      differences: [],
    })
    expect(all.files).toEqual([
      { path: 'src/discount.ts', change: 'changed', added: 1, removed: 1 },
      { path: 'src/lockout.ts', change: 'added', added: 3, removed: 0 },
      { path: 'src/pages/old-report.tsx', change: 'removed', added: 0, removed: 3 },
      { path: 'src/session.ts', change: 'changed', added: 1, removed: 1 },
    ])
    expect(JSON.stringify(all)).not.toContain('secret-plans')

    const { differences } = await compare(r, { paths: ['src/session.ts', 'src/lockout.ts', 'secret-plans/next.md', 'src/lib/part1.ts'] })
    expect(differences.map(d => [d.path, d.cut])).toEqual([['src/session.ts', false], ['src/lockout.ts', false]])
    expect(differences[0]!.text.split('\n').slice(0, 4)).toEqual([
      '    1     1   /** How long a session is valid. */',
      '    2       - export const SESSION_MINUTES = 20',
      '          2 + export const SESSION_MINUTES = 30',
      '    3     3   ',
    ])
    expect(differences[1]!.text).toContain('MAX_ATTEMPTS = 5')
    expect(differences[1]!.text).not.toContain('a1B2a1B2')
  })

  test('one release with the default branch as it is read now; a file that moved has both paths', async () => {
    const r = await runner()
    await open(r, V5)
    const now = await compare(r, { from: V5, to: null, paths: ['src/session.ts'] })
    expect(now.to).toBe(git(join(r.root, SHOP), 'rev-parse', 'HEAD'))
    expect(now.files).toEqual([{ path: 'src/auth/session.ts', change: 'renamed', was: 'src/session.ts', added: 1, removed: 1 }])
    expect(now.differences.map(d => d.path)).toEqual(['src/auth/session.ts'])
    // either folder has it
    expect((await compare(r, { from: V5, to: null, area: 'src/auth' })).files).toHaveLength(1)
    expect((await compare(r, { from: V5, to: null, area: 'src/pages' })).files).toHaveLength(0)
  })

  test('#1325: a release of the default branch that is newer than the clone is not compared the wrong way round', async () => {
    const r = await runner()
    const clone = join(r.root, SHOP)
    const newest = { type: 'commit' as const, name: git(clone, 'rev-parse', 'HEAD') }
    await open(r, newest)
    expect(await compare(r, { from: newest, to: null, ofDefault: true })).toMatchObject({ state: 'compared', total: { files: 0 } })
    // the clone has not heard of the last push yet
    git(clone, 'checkout', '--quiet', '--detach', 'HEAD~1')
    const behind = await compare(r, { from: newest, to: null, ofDefault: true })
    expect(behind).toEqual({ state: 'behind', from: newest.name, to: git(clone, 'rev-parse', 'HEAD'), files: [], areas: [], total: { folder: '', files: 0, added: 0, removed: 0, changed: 0, renamed: 0 }, hidden: 0, differences: [] })
    // a release branch may have what the default branch does not have
    expect((await compare(r, { from: newest, to: null })).state).toBe('compared')
  })

  test('says so when one of them is not open for the chat', async () => {
    const r = await runner()
    await open(r, V4)
    expect(await compare(r)).toMatchObject({ state: 'not_open', files: [] })
    await open(r, V5, OTHER)
    expect(await compare(r)).toMatchObject({ state: 'not_open', files: [] })
  })

  test('with many files its folders are listed, below the folder they share', () => {
    const file = (path: string, change: 'added' | 'changed' = 'changed') => ({ path, change, added: 1, removed: 0 })
    const files = [file('app/src/a.ts'), file('app/src/api/x.ts', 'added'), file('app/src/api/y/z.ts'), file('app/src/web/w.ts')]
    expect(filesAndAreas(files, 4)).toEqual({ files, areas: [] })
    expect(filesAndAreas(files, 3)).toEqual({
      files: [files[0]!],
      areas: [
        { folder: 'app/src/api', files: 2, added: 1, removed: 0, changed: 1, renamed: 0 },
        { folder: 'app/src/web', files: 1, added: 0, removed: 0, changed: 1, renamed: 0 },
      ],
    })
    expect(filesAndAreas([], 0)).toEqual({ files: [], areas: [] })
  })

  test('each line of a patch has its number in its own release', () => {
    const patch = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -9,2 +9,3 @@ head\n a\n+b\n c\n@@ -40 +41,0 @@\n-gone\n\\ No newline at end of file\n'
    expect(numberedPatch(patch).split('\n')).toEqual(['    9     9   a', '         10 + b', '   10    11   c', '  …', '   40       - gone'])
    expect(numberedPatch('Binary files a/x and b/x differ\n')).toBe('')
  })
})
