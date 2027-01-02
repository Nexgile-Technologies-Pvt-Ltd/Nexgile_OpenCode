/** The index and the graph of a repository as files that platform-api takes (WIS-1): real Git repositories, the real index and the packed engine. */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { openPortableGraph } from '@nexgile/code-graph/portable'
import { INDEX_FORMAT_VERSION } from '@nexgile/shared/codebase-index'
import { PortableIndex } from '@nexgile/shared/codebase-index/portable'
import { checkCodePackReadRequest, checkCodePackRequest, CODE_PACK_LIMITS, type CodePackAnswer, type CodePackKind } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { CodeGraphs, hiddenFiles, resolveCodeGraphRuntime } from '../../code-graph/index.ts'
import { desktopLimits } from '../../code-graph/limits.ts'
import { CodePackFailure, CodePacks, RepoCodeIndexes, type CodeIndexRoot, type CodePacksOptions } from '../index.ts'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

let tmp: string
let n = 0
beforeAll(() => { tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-packs-'))) })
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string => {
  const run = Bun.spawnSync(['git', '-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@acme.test', '-c', 'commit.gpgsign=false', ...args])
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  return run.stdout.toString().trim()
}

const FILES = {
  'src/mail.ts': "export function sendMail(to: string) {\n  return smtp.send({ to, key: 'sk-made-up-0001-abcdefghijklmnop' })\n}\n",
  'src/orders.ts': "import { sendMail } from './mail'\nexport function confirmOrder(to: string) {\n  sendMail(to)\n}\n",
  'private/notes.ts': "import { sendMail } from '../src/mail'\nexport function secretCaller() {\n  sendMail('a')\n}\n",
  '.nexgileignore': 'private/\n',
  'README.md': '# Shop\n\nConfirms orders by mail.\n',
}

function world(overrides: Partial<CodePacksOptions> = {}, { isPushed = true, ownClone = false } = {}) {
  const base = join(tmp, `w${++n}`)
  const remote = join(base, 'remote.git')
  const work = join(base, 'work')
  mkdirSync(work, { recursive: true })
  git(tmp, 'init', '-q', '--bare', '-b', 'main', remote)
  git(tmp, 'clone', '-q', remote, work)
  const push = (message: string, files: Record<string, string>): string => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(work, path)), { recursive: true })
      writeFileSync(join(work, path), text)
    }
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', message)
    git(work, 'push', '-q', 'origin', 'HEAD:main')
    return git(work, 'rev-parse', 'HEAD')
  }
  const first = isPushed ? push('first', FILES) : ''
  const workspace = join(base, 'workspace')
  const mountPath = join(workspace, 'shop')
  mkdirSync(workspace, { recursive: true })
  git(base, 'clone', '-q', remote, mountPath)
  // `ownClone`: the hidden machine reads the files of its clone themselves
  const root: CodeIndexRoot = { repository: 'acme/shop', path: ownClone ? mountPath : join(workspace, '.index', 'acme__shop'), defaultBranch: 'main', mountPath, ...(ownClone ? { ownClone } : {}) }
  const indexes = new RepoCodeIndexes({ roots: () => [root], cacheDir: join(base, 'cache'), watch: false })
  const id = randomUUID()
  const lines: Array<Record<string, unknown>> = []
  const folder = join(base, 'packs')
  const packs = new CodePacks({
    indexes, folder, log: (_event, fields) => lines.push(fields),
    repositoryOf: async asked => (asked === id ? { name: 'acme/shop', onDemand: false } : null),
    ...overrides,
  })
  const ask = (kind: CodePackKind = 'index', more: { commit?: string; ask?: string; repositoryId?: string } = {}) =>
    packs.ask(checkCodePackRequest({ repositoryId: id, kind, ask: randomUUID(), ...more }), workspace)
  /** Asks as platform-api does: again, until it is there or failed. */
  const made = async (kind: CodePackKind = 'index', more: { commit?: string } = {}): Promise<Exclude<CodePackAnswer, { state: 'making' }>> => {
    const one = randomUUID()
    for (;;) {
      const answer = await ask(kind, { ...more, ask: one })
      if (answer.state !== 'making') return answer
      await packs.settled()
    }
  }
  const bytesOf = (kind: CodePackKind, { bytes, sha256 }: Extract<CodePackAnswer, { state: 'ready' }>, piece = 1_000): Buffer | null => {
    const parts: Buffer[] = []
    for (let from = 0; from < bytes; from += piece) {
      const { data } = packs.read(checkCodePackReadRequest({ repositoryId: id, kind, sha256, from, length: piece }))
      if (data === null) return null
      parts.push(Buffer.from(data, 'base64'))
    }
    return Buffer.concat(parts)
  }
  const open = (bytes: Buffer) => PortableIndex.open({ size: bytes.length, read: async (from, length) => bytes.subarray(from, from + length) })
  return { base, workspace, root, id, first, push, indexes, packs, folder, lines, ask, made, bytesOf, open }
}

const ready = (answer: CodePackAnswer) => {
  if (answer.state !== 'ready') throw new Error(JSON.stringify(answer))
  return answer
}

describe('the index as a file', () => {
  it('is of the newest commit, and answers what the index answers', async () => {
    const w = world()
    expect(await w.ask()).toEqual({ state: 'making', step: 'indexing' })
    expect(w.packs.busy()).toBe(true)
    const answer = ready(await w.made())
    expect(answer).toMatchObject({ commit: w.first, version: INDEX_FORMAT_VERSION })
    expect(answer.files).toBe(answer.filesTotal)
    const bytes = w.bytesOf('index', answer)!
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(answer.sha256)
    const [here, there] = [await w.open(bytes), await w.indexes.search({ repository: 'acme/shop', query: 'where do we send mail', maxHits: 5, maxChars: 6_000 })]
    expect(there.hits.length).toBeGreaterThan(1)
    const { hits } = await here.search('where do we send mail', { maxHits: 5, maxChars: 6_000 })
    expect(hits.map(hit => ({ ...hit, text: redactSecretsInText(hit.text) }))).toEqual(there.hits)
    expect(bytes.toString('latin1')).not.toContain('sk-made-up')
    expect(w.lines.at(-1)).toMatchObject({ repository: 'acme/shop', kind: 'index', result: 'ok', bytes: bytes.length })
    // What the agent may not see is in no index
    expect((await here.search('secretCaller')).hits).toEqual([])
    expect(await here.file('private/notes.ts')).toBeNull()
  })

  it('follows a push, also one that the clone does not have yet, and gives nobody a piece of another file', async () => {
    const w = world()
    const before = ready(await w.made())
    const commit = w.push('refund', { 'src/refund.ts': 'export function refundOrder() {}\n' })
    const after = ready(await w.made('index', { commit }))
    expect(after.commit).toBe(commit)
    expect((await (await w.open(w.bytesOf('index', after)!)).names('refund')).map(name => name.name)).toEqual(['refundOrder'])
    expect(w.bytesOf('index', before)).toBeNull()
    // An older commit is no step back
    expect(ready(await w.made('index', { commit: w.first })).commit).toBe(commit)
  })

  it('of a repository without a commit says so, and its first push is read; another default branch that is not there is something else', async () => {
    for (const ownClone of [false, true]) {
      const w = world({}, { isPushed: false, ownClone })
      expect(await w.made()).toEqual({ state: 'failed', code: 'empty' })
      const commit = w.push('first', FILES)
      const first = ready(await w.made('index', { commit }))
      expect(first.commit).toBe(commit)
      expect((await (await w.open(w.bytesOf('index', first)!)).names('confirmOrder')).map(name => name.name)).toEqual(['confirmOrder'])
      const next = w.push('refund', { 'src/refund.ts': 'export function refundOrder() {}\n' })
      expect(ready(await w.made('index', { commit: next })).commit).toBe(next)
    }

    const other = world()
    other.root.defaultBranch = 'trunk'
    expect(await other.made()).toEqual({ state: 'failed', code: 'commit_not_found' })
    // A clone that is not there says nothing
    other.root.mountPath = join(other.base, 'gone')
    expect(await other.indexes.hasNoCommit('acme/shop')).toBe(false)
    expect(await other.indexes.hasNoCommit('acme/none')).toBe(false)
  })

  it('is made once for two that ask at the same time, and not again for the same commit', async () => {
    let written = 0
    const w = world({ writeIndex: async (at, out) => { written++; await Bun.sleep(50); writeFileSync(out, at.commit); return { files: 1, total: 1, version: 7 } } })
    const [one, two] = await Promise.all([w.made(), w.made()])
    expect(one).toEqual(two)
    expect(await w.ask('index', { commit: w.first })).toEqual(one)
    expect(written).toBe(1)
    expect(readdirSync(w.folder)).toHaveLength(1)
  })

  it('keeps the files where they are while it is written, and answers questions meanwhile', async () => {
    let write!: () => void
    const written = new Promise<void>(done => { write = done })
    let begun!: () => void
    const begins = new Promise<void>(done => { begun = done })
    const seen: string[] = []
    const w = world({ writeIndex: async (at, out) => { begun(); await written; seen.push(git(at.root, 'rev-parse', 'HEAD'), at.commit); writeFileSync(out, 'x'); return { files: 1, total: 1, version: 7 } } })
    await w.ask()
    await begins
    const commit = w.push('second', { 'src/more.ts': 'export const more = 1\n' })
    const moved = w.indexes.refresh({ repository: 'acme/shop', commit })
    await Bun.sleep(100)
    expect(git(w.root.path, 'rev-parse', 'HEAD')).toBe(w.first)
    expect(await w.indexes.searchHeld({ repository: 'acme/shop' }, 'sendMail', { maxHits: 3, excerpt: 5 })).toMatchObject({ files: 3 })
    write()
    expect((await moved).commit).toBe(commit)
    await w.packs.settled()
    expect(seen).toEqual([w.first, w.first])
  })

  it('opens a repository that is opened on demand first, and says why that did not work', async () => {
    const opened: string[] = []
    const codes: Array<string | null> = [null, 'auth_failed', 'too_large', 'low_disk', 'something_new']
    const w = world({ repositoryOf: async () => ({ name: 'acme/shop', onDemand: true }), open: async id => { opened.push(id); return { failed: codes.shift()!, old: null } } })
    expect(ready(await w.made()).commit).toBe(w.first)
    for (const code of ['auth_failed', 'too_large', 'low_disk', 'fetch_failed']) expect(await w.made()).toEqual({ state: 'failed', code: code as never })
    expect(opened).toEqual(Array.from({ length: 5 }, () => w.id))
  })

  it('a Git host that does not give what was pushed: the files of before are not given out as the newest ones', async () => {
    const asked: boolean[] = []
    const w = world({ repositoryOf: async () => ({ name: 'acme/shop', onDemand: true }), open: async (_id, newest) => { asked.push(newest); return { failed: null, old: 'auth_failed' } } })
    expect(await w.made()).toEqual({ state: 'failed', code: 'auth_failed' })
    // A commit that is in the clone is what was asked for
    expect(ready(await w.made('index', { commit: w.first })).commit).toBe(w.first)
    // One that is not: why, and not that nobody knows the commit
    expect(await w.made('index', { commit: 'a'.repeat(40) })).toEqual({ state: 'failed', code: 'auth_failed' })
    expect(asked).toEqual([true, false, false])
  })

  it('says what is wrong: no such repository, a commit of nowhere, no room, a clone that is not there', async () => {
    const w = world()
    const one = randomUUID()
    await w.ask('index', { repositoryId: randomUUID(), ask: one })
    await w.packs.settled()
    expect(await w.made('index', { commit: 'a'.repeat(40) })).toEqual({ state: 'failed', code: 'commit_not_found' })
    expect(await world({ minFreeBytes: Number.MAX_SAFE_INTEGER }).made()).toEqual({ state: 'failed', code: 'low_disk' })
    const none = world({ repositoryOf: async () => null })
    expect(await none.made()).toEqual({ state: 'failed', code: 'unknown_repository' })
    expect(readdirSync(none.folder)).toEqual([])
    const gone = world()
    rmSync(gone.root.mountPath, { recursive: true })
    expect(await gone.made()).toEqual({ state: 'failed', code: 'fetch_failed' })
  })

  it('goes after half an hour without a reader, and with the process that made it', async () => {
    let now = Date.now()
    const w = world({ now: () => now })
    const answer = ready(await w.made())
    now += CODE_PACK_LIMITS.keptMs + 1
    ;(w.packs as unknown as { sweep(): void }).sweep()
    expect(w.bytesOf('index', answer)).toBeNull()
    expect(readdirSync(w.folder)).toEqual([])
    writeFileSync(join(w.folder, 'left-by-a-killed-runner'), 'x')
    new CodePacks({ indexes: w.indexes, folder: w.folder, repositoryOf: async () => null }).dispose()
    expect(readdirSync(w.folder)).toEqual([])
  })

  it('refuses what is no request', () => {
    const id = randomUUID()
    for (const raw of [null, [], {}, { repositoryId: 'acme/shop', kind: 'index', ask: id }, { repositoryId: id, kind: 'all', ask: id }, { repositoryId: id, kind: 'index' }, { repositoryId: id, kind: 'index', ask: '../..' }, { repositoryId: id, kind: 'index', ask: id, commit: 'main' }]) {
      expect(() => checkCodePackRequest(raw)).toThrow()
    }
    const piece = { repositoryId: id, kind: 'index', sha256: 'a'.repeat(64), from: 0, length: 10 }
    expect(checkCodePackReadRequest(piece)).toEqual(piece as never)
    for (const wrong of [{ sha256: 'x' }, { from: -1 }, { from: undefined }, { length: 0 }, { length: CODE_PACK_LIMITS.pieceBytes + 1 }, { length: undefined }, { kind: 'x' }]) expect(() => checkCodePackReadRequest({ ...piece, ...wrong })).toThrow()
  })
})

const runtime = resolveCodeGraphRuntime()
describe.skipIf(!runtime.ok)('the graph as a file', () => {
  it('says who calls something, and leaves out what the agent may not see', async () => {
    const holder: { graphs?: CodeGraphs } = {}
    const w = world({
      graph: async ({ repository, path, commit, workspaceRootPath }, out) => {
        const made = await holder.graphs!.pack({ path, label: repository, commit }, out, (files, database) => hiddenFiles(files, database, path, { folder: path, workspaceRootPath }))
        if (!made.ok) throw new CodePackFailure('index_failed', made.detail)
        return made
      },
    })
    holder.graphs = new CodeGraphs({ storeDir: join(w.base, 'graphs'), runtime: (runtime as Extract<typeof runtime, { ok: true }>).runtime, limits: () => desktopLimits(), launcher: null })
    try {
      const answer = ready(await w.made('graph'))
      expect(answer.commit).toBe(w.first)
      const graph = openPortableGraph(Database.deserialize(zstdDecompressSync(w.bytesOf('graph', answer)!)))
      const { rows } = graph.usesOf({ symbol: 'sendMail' }, () => null)
      expect(rows.filter(row => row.how === 'calls').map(row => `${row.name} ${row.file}:${row.line}`)).toEqual(['confirmOrder src/orders.ts:3'])
      expect(readdirSync(w.folder).filter(name => !name.startsWith('graph-'))).toEqual([])
      // The next commit: the graph follows, although nobody asked it anything
      const commit = w.push('refund', { 'src/refund.ts': "import { sendMail } from './mail'\nexport function refundOrder() {\n  sendMail('b')\n}\n" })
      const next = ready(await w.made('graph', { commit }))
      expect(next.commit).toBe(commit)
      const names = openPortableGraph(Database.deserialize(zstdDecompressSync(w.bytesOf('graph', next)!))).usesOf({ symbol: 'sendMail' }, () => null).rows.map(row => row.name)
      expect(names).toContain('refundOrder')
    } finally {
      await holder.graphs.dispose()
    }
  }, 60_000)

  it('is not there where the runner makes none', async () => {
    expect(await world().made('graph')).toEqual({ state: 'failed', code: 'not_available' })
  })
})

