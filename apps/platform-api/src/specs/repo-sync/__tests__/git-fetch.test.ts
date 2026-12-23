/**
 * RPO-4 (#973): reading a repository over Git itself (git-fetch.ts), against `git http-backend` with a real repository, and
 * packs, differences and trees made by hand that no honest server sends.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { bitbucketUnderTest, type BitbucketUnderTest } from '../../../../test/helpers/host-clients.ts'
import { GitObjects, gitObjectSha } from '../../code-imports/git-objects.ts'
import { applyDelta, entriesOf, fetchObjects, GitFetchError, lsRefs, pathsBetween, readPack, treeOfCommit, type GitObjectRead, type GitRemote } from '../git-fetch.ts'
import { gitBlobSha } from '../git-host.ts'

setDefaultTimeout(60_000)

const TOKEN = 'made-up-token-of-git-fetch'
let w: BitbucketUnderTest
let remote: GitRemote
beforeAll(async () => {
  w = await bitbucketUnderTest()
  w.fake.token(TOKEN, { kind: 'repository', target: w.repository.fullName, scopes: ['repository'] })
  remote = { cloneUrl: `https://bitbucket.org/${w.repository.fullName}.git`, authorization: `Bearer ${TOKEN}`, rules: { resolve: w.net.resolve, fetch: w.net.fetch } }
})
afterAll(async () => {
  expect(w.net.calls.join('\n')).not.toContain(TOKEN)
  await w.stop()
})
const reasonOf = (p: Promise<unknown>) => p.then(() => 'none', (err: unknown) => (err instanceof GitFetchError ? err.reason : String(err)))
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

describe('from a server', () => {
  test('branches and tags by the beginning of their name; an annotated tag as the commit it names; HEAD with its branch', async () => {
    const main = w.git.head('main')!
    const other = w.git.write('main-2/ä-b', { 'x.md': 'x\n' }, { parent: main })!
    w.git.tag('v1', main)
    const object = w.git.tag('v2', other, 'The second')
    expect(object).not.toBe(other)
    const refs = await lsRefs(remote, ['refs/heads/main', 'refs/tags/', 'HEAD'])
    expect(refs).toContainEqual({ name: 'refs/heads/main', sha: main, target: null })
    expect(refs).toContainEqual({ name: 'refs/heads/main-2/ä-b', sha: other, target: null })
    expect(refs).toContainEqual({ name: 'refs/tags/v2', sha: other, target: null })
    expect(refs).toContainEqual({ name: 'HEAD', sha: main, target: 'refs/heads/main' })
    expect(await lsRefs(remote, ['refs/heads/none'])).toEqual([])
  })

  test('a repository without a commit has no branches', async () => {
    const empty = w.fake.workspace('contoso').repository('empty')
    const value = 'made-up-token-of-the-empty-one'
    w.fake.token(value, { kind: 'repository', target: empty.fullName, scopes: ['repository'] })
    expect(await lsRefs({ ...remote, cloneUrl: `https://bitbucket.org/${empty.fullName}.git`, authorization: `Bearer ${value}` }, ['HEAD', 'refs/heads/'])).toEqual([])
  })

  test('a commit alone, all of its trees without a file, one file, and the commits since another', async () => {
    const one = w.git.write('since', { 'a/b/c.txt': 'c\n', 'd.txt': 'd\n' })!
    const two = w.git.write('since', { 'd.txt': 'd2\n' })!
    const three = w.git.write('since', { 'd.txt': 'd3\n' })!
    const alone = await fetchObjects(remote, [three], { filter: 'tree:0' })
    expect([...alone.keys()]).toEqual([three])
    const tree = treeOfCommit(alone.get(three)!.content)!
    expect(tree).toBe(w.git.commit(three)!.tree)

    const trees = await fetchObjects(remote, [three], { filter: 'blob:none' })
    expect([...trees.values()].map((o) => o.type).sort()).toEqual(['commit', 'tree', 'tree', 'tree'])
    expect(entriesOf(trees, tree, { recursive: true, max: 100 })).toEqual({
      entries: w.git.tree(tree, true)!.map(({ path, mode, type, sha }) => ({ path, mode, type, sha })),
      truncated: false,
    })
    // a folder is asked for by its tree
    const folder = w.git.entry(three, 'a')!.sha
    expect([...(await fetchObjects(remote, [folder], { filter: 'tree:0' })).keys()]).toEqual([folder])

    const blob = gitBlobSha('d3\n')
    expect(utf8((await fetchObjects(remote, [blob])).get(blob)!.content)).toBe('d3\n')

    const since = await fetchObjects(remote, [three], { filter: 'tree:0', since: one })
    expect(new Set(since.keys())).toEqual(new Set([two, three]))
    expect((await fetchObjects(remote, [one], { filter: 'tree:0', since: three })).size).toBe(0)
    expect((await fetchObjects(remote, [])).size).toBe(0)
  })

  test('objects that the server sends as differences from others are put together', async () => {
    const lines = Array.from({ length: 4_000 }, (_, i) => `line ${i} ${gitBlobSha(String(i))}`)
    const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`large/${i}.txt`, [...lines.slice(0, i * 100), `changed in ${i}`, ...lines.slice(i * 100)].join('\n')]))
    const sha = w.git.write('differences', { ...files, 'large/image.bin': new Uint8Array(200_000).map((_, i) => (i * 7919) % 251) })!
    expect(git(['repack', '-a', '-d', '-f', '-q', '--depth=50', '--window=50'], { cwd: w.git.dir }).code).toBe(0)
    const objects = await fetchObjects(remote, [sha])
    for (const [path, content] of Object.entries(files)) {
      const at = w.git.entry(sha, path)!.sha
      expect(utf8(objects.get(at)!.content)).toBe(content)
    }
    // the pack was much smaller than its files, so there were differences in it
    expect(Object.values(files).join('').length).toBeGreaterThan(2_000_000)
    expect(await reasonOf(fetchObjects(remote, [sha], { maxBytes: 1_000_000 }))).toBe('none')
  })

  test('what is larger than the caller takes, and what is not there', async () => {
    const sha = w.git.write('large', { 'large.txt': 'A'.repeat(3_000_000), 'noise.bin': crypto.getRandomValues(new Uint8Array(60_000)) })!
    const large = w.git.entry(sha, 'large.txt')!.sha
    // packed it is small: its size is what counts
    expect(await reasonOf(fetchObjects(remote, [large], { maxObjectBytes: 2_999_999 }))).toBe('too_large')
    expect((await fetchObjects(remote, [large], { maxObjectBytes: 3_000_000 })).get(large)!.content.byteLength).toBe(3_000_000)
    expect(await reasonOf(fetchObjects(remote, [w.git.entry(sha, 'noise.bin')!.sha], { maxBytes: 50_000 }))).toBe('too_large')
    expect(await reasonOf(fetchObjects(remote, ['f'.repeat(40)]))).toBe('no_object')
    await expect(fetchObjects(remote, ['main'])).rejects.toBeInstanceOf(TypeError)
    await expect(fetchObjects(remote, ['a'.repeat(40)], { since: 'x\nwant y' })).rejects.toBeInstanceOf(TypeError)
  })

  test('each refusal has its reason', async () => {
    const refs = () => reasonOf(lsRefs(remote, ['HEAD']))
    const status = async (n: number, headers?: Record<string, string>) => {
      w.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: n, ...(headers ? { headers } : {}) })
      return refs()
    }
    expect([await status(401), await status(403), await status(404), await status(429), await status(500), await status(503), await status(400)]).toEqual(['refused', 'refused', 'not_found', 'busy', 'unavailable', 'unavailable', 'bad_answer'])
    // a page of a proxy that asks to sign in
    expect(await status(200, { 'content-type': 'text/html' })).toBe('bad_answer')
    w.server.fail({ path: 'git-upload-pack' }, { kind: 'cut' })
    expect(await refs()).toBe('unavailable')
    // a cut in the middle of the answer
    w.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: 200, headers: { 'content-type': 'application/x-git-upload-pack-result' }, body: '00ff' })
    expect(await refs()).toBe('bad_answer')
    w.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: 200, headers: { 'content-type': 'application/x-git-upload-pack-result' }, body: 'not Git' })
    expect(await refs()).toBe('bad_answer')
    expect(await reasonOf(lsRefs({ ...remote, authorization: 'Bearer other' }, ['HEAD']))).toBe('refused')
    expect(await refs()).toBe('none')
  })
})

// ── by hand ─────────────────────────────────────────────────────────────────

const number = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...number(Math.floor(n / 128))])
/** The head of an object in a pack: its kind and its size. */
const head = (kind: number, size: number): number[] => {
  const rest = Math.floor(size / 16)
  return [(kind << 4) | (size & 15) | (rest > 0 ? 128 : 0), ...(rest > 0 ? number(rest) : [])]
}
const pack = (objects: ReadonlyArray<Uint8Array | number[]>, count = objects.length): Buffer => {
  const start = Buffer.alloc(12)
  start.write('PACK')
  start.writeUInt32BE(2, 4)
  start.writeUInt32BE(count, 8)
  return Buffer.concat([start, ...objects.map((o) => Buffer.from(o)), Buffer.alloc(20)])
}
const blob = (text: string, size = Buffer.byteLength(text)) => Buffer.concat([Buffer.from(head(3, size)), deflateSync(Buffer.from(text))])
const reason = (run: () => unknown) => {
  try {
    run()
    return 'none'
  } catch (err) {
    return err instanceof GitFetchError ? err.reason : String(err)
  }
}

describe('a pack', () => {
  test('its objects by the ids that their contents have; a difference from one before it, from one after it, and of a difference', () => {
    const base = 'Hello, wide world!\n'
    const id = gitBlobSha(base)
    // copy "Hello, " (0..7), insert "small", copy " world!\n" (11..19)
    const delta = Buffer.from([...number(19), ...number(20), 0b1001_0000, 7, 5, ...Buffer.from('small'), 0b1001_0001, 11, 8])
    const byId = Buffer.concat([Buffer.from(head(7, delta.length)), Buffer.from(id, 'hex'), deflateSync(delta)])
    const wanted = 'Hello, small world!\n'
    for (const order of [[blob(base), byId], [byId, blob(base)]]) {
      const objects = readPack(pack(order))
      expect(new Set(objects.keys())).toEqual(new Set([id, gitBlobSha(wanted)]))
      expect(utf8(objects.get(gitBlobSha(wanted))!.content)).toBe(wanted)
    }
    // a difference that is told by how far back its object starts, from an object that itself still waits
    const again = Buffer.from([...number(20), ...number(5), 0b1001_0000, 5])
    const back = Buffer.concat([Buffer.from([...head(6, again.length), byId.length]), deflateSync(again)])
    expect([...readPack(pack([byId, back, blob(base)])).values()].map((o) => utf8(o.content)).sort()).toEqual(['Hello', wanted, base].sort())
  })

  test('is refused when it is none, ends early, or says another size than it has', () => {
    expect(reason(() => readPack(new Uint8Array()))).toBe('bad_answer')
    expect(reason(() => readPack(Buffer.from('PACKwhatever this is')))).toBe('bad_answer')
    expect(reason(() => readPack(pack([blob('a')]).subarray(0, 14)))).toBe('bad_answer')
    expect(reason(() => readPack(pack([blob('a')], 5)))).toBe('bad_answer')
    expect(reason(() => readPack(pack([blob('abc', 2)])))).toBe('bad_answer')
    expect(reason(() => readPack(pack([blob('abc', 4)])))).toBe('bad_answer')
    expect(reason(() => readPack(pack([[...head(5, 1), 0]])))).toBe('bad_answer')
    // a difference from an object that never comes, and from a place before the pack
    const alone = Buffer.concat([Buffer.from(head(7, 3)), Buffer.alloc(20, 7), deflateSync(Buffer.from([1, 1, 1]))])
    expect(reason(() => readPack(pack([alone])))).toBe('bad_answer')
    expect(reason(() => readPack(pack([Buffer.concat([Buffer.from([...head(6, 3), 100]), deflateSync(Buffer.from([1, 1, 1]))])])))).toBe('bad_answer')
  })

  test('an object that unpacks to far more than it says is not unpacked, and neither is one that is too large', () => {
    const bomb = deflateSync(Buffer.alloc(50_000_000))
    expect(bomb.length).toBeLessThan(100_000)
    expect(reason(() => readPack(pack([Buffer.concat([Buffer.from(head(3, 10)), bomb])])))).toBe('bad_answer')
    expect(reason(() => readPack(pack([Buffer.concat([Buffer.from(head(3, 50_000_000)), bomb])]), 1_000_000))).toBe('too_large')
    // together more than a pack may unpack to
    expect(reason(() => readPack(pack(Array.from({ length: 6 }, () => Buffer.concat([Buffer.from(head(3, 50_000_000)), bomb])))))).toBe('too_large')
    expect(reason(() => readPack(pack([], 2_000_000_000)))).toBe('too_large')
    // a small difference that copies its object many times over
    const big = Buffer.alloc(16_000_000, 65)
    const copies = Buffer.from([...number(big.length), ...number(big.length * 20), ...Array.from({ length: 20 }, () => [0b1100_0000, 0]).flat()])
    expect(reason(() => readPack(pack([Buffer.concat([Buffer.from(head(3, big.length)), deflateSync(big)]), Buffer.concat([Buffer.from(head(7, copies.length)), Buffer.from(gitObjectSha('blob', big), 'hex'), deflateSync(copies)])])))).toBe('too_large')
  })

  test('a difference that does not fit its object, reaches past its end or stops in the middle makes nothing', () => {
    const base = Buffer.from('0123456789')
    const ok = [10, 3, 0b1001_0001, 7, 3]
    expect(utf8(applyDelta(base, Uint8Array.from(ok))!)).toBe('789')
    for (const wrong of [
      [9, 3, 0b1001_0001, 7, 3],
      [10, 4, 0b1001_0001, 7, 4],
      [10, 4, 0b1001_0001, 7, 3],
      [10, 2, 0b1001_0001, 7, 3],
      [10, 3, 0b1001_0001, 7],
      [10, 3, 3, 65, 66],
      [10, 3, 0],
      [10],
      [138],
      [],
    ]) {
      expect(applyDelta(base, Uint8Array.from(wrong))).toBeNull()
    }
  })
})

describe('trees', () => {
  const tree = (entries: ReadonlyArray<[mode: string, name: string, sha: string]>): Uint8Array => Buffer.concat(entries.flatMap(([mode, name, sha]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]))
  const made = (objects: Map<string, GitObjectRead>, entries: ReadonlyArray<[mode: string, name: string, sha: string]>): string => {
    const content = tree(entries)
    const sha = gitObjectSha('tree', content)
    objects.set(sha, { type: 'tree', content })
    return sha
  }

  test('a small tree that stands for billions of files is read as far as asked', () => {
    const objects = new Map<string, GitObjectRead>()
    let at = made(objects, [['100644', 'file', gitBlobSha('x')]])
    for (let level = 0; level < 12; level++) at = made(objects, Array.from({ length: 10 }, (_, i) => ['40000', `d${i}`, at]))
    const start = performance.now()
    const { entries, truncated } = entriesOf(objects, at, { recursive: true, max: 1_000 })
    expect([entries.length, truncated]).toEqual([1_000, true])
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  test('a folder that is missing, and one that cannot be read', () => {
    const objects = new Map<string, GitObjectRead>()
    const root = made(objects, [['40000', 'gone', '1'.repeat(40)]])
    expect(reason(() => entriesOf(objects, root, { recursive: true, max: 10 }))).toBe('bad_answer')
    expect(entriesOf(objects, root, { recursive: false, max: 10 }).entries).toHaveLength(1)
    objects.set('2'.repeat(40), { type: 'tree', content: Buffer.from('no tree') })
    expect(reason(() => entriesOf(objects, '2'.repeat(40), { recursive: false, max: 10 }))).toBe('bad_answer')
  })

  test('what differs between two trees: a file that became a folder and back, a mode, a link; folders with the same tree are not looked into', () => {
    const objects = new Map<string, GitObjectRead>()
    const [x, y] = [gitBlobSha('x'), gitBlobSha('y')]
    const inner = made(objects, [['100644', 'in.md', x]])
    const from = made(objects, [['100644', 'mode.sh', x], ['100644', 'to-folder', x], ['40000', 'to-file', inner], ['100644', 'same', x], ['100644', 'gone', x], ['40000', 'not-sent', '3'.repeat(40)]])
    const to = made(objects, [['100755', 'mode.sh', x], ['40000', 'to-folder', inner], ['100644', 'to-file', y], ['100644', 'same', x], ['100644', 'new', y], ['40000', 'not-sent', '3'.repeat(40)]])
    const { paths, truncated } = pathsBetween(objects, from, to, 100)
    expect(truncated).toBe(false)
    expect(paths.sort()).toEqual(['gone', 'mode.sh', 'new', 'to-file', 'to-file/in.md', 'to-folder', 'to-folder/in.md'])
    expect(pathsBetween(objects, from, from, 0)).toEqual({ paths: [], truncated: false })
    expect(pathsBetween(objects, from, to, 3)).toMatchObject({ truncated: true })
  })
})
