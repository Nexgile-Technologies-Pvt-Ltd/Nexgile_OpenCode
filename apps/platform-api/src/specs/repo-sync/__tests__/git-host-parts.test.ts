/**
 * RPO-6: a tree that GitHub cuts (`truncated`), read folder by folder (`GitHubHostClient.readTreePart`), with a GitHub in
 * memory that cuts where it is told to and counts every call. The stored lists it is read with are tree-store.ts'.
 */
import { describe, expect, test } from 'bun:test'
import { GitHubNotFoundError, type GitHubClient, type GitHubRequest } from '../../../modules/git/github/client.ts'
import { knownTree } from '../../design-docs/tree-store.ts'
import { gitBlobSha, GitHubHostClient, type GitHostClient, type GitTreeEntry, type KnownTree } from '../git-host.ts'

const REF = { orgId: 'o', repositoryId: 'r', owner: 'acme', name: 'big' }
const id = (text: string) => new Bun.CryptoHasher('sha1').update(text).digest('hex')

/** Trees by content, as Git has them: the same folder in two commits is the same tree. */
class MemoryGitHub {
  readonly trees = new Map<string, GitTreeEntry[]>()
  readonly commits = new Map<string, string>()
  /** `<path or ''>` of each folder asked for, with `*` when it was asked for whole. */
  readonly calls: string[] = []
  private readonly names = new Map<string, string>()
  limit = 100
  failAt: number | null = null

  commit(files: Record<string, string>): string {
    const build = (at: Record<string, string>, path: string): string => {
      const own = new Map<string, GitTreeEntry>()
      const below = new Map<string, Record<string, string>>()
      for (const [p, text] of Object.entries(at)) {
        const cut = p.indexOf('/')
        if (cut < 0) own.set(p, { path: p, mode: text === 'link' ? '120000' : text === 'module' ? '160000' : '100644', type: text === 'module' ? 'commit' : 'blob', sha: gitBlobSha(text), ...(text === 'module' ? {} : { size: text.length }) })
        else (below.get(p.slice(0, cut)) ?? below.set(p.slice(0, cut), {}).get(p.slice(0, cut))!)[p.slice(cut + 1)] = text
      }
      for (const [name, inner] of below) own.set(name, { path: name, mode: '040000', type: 'tree', sha: build(inner, path ? `${path}/${name}` : name) })
      const entries = [...own.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
      const sha = id(JSON.stringify(entries))
      this.trees.set(sha, entries)
      this.names.set(sha, path)
      return sha
    }
    const tree = build(files, '')
    const sha = id(`commit ${tree}`)
    this.commits.set(sha, tree)
    return sha
  }

  private recursive(sha: string, prefix = ''): GitTreeEntry[] {
    return this.trees.get(sha)!.flatMap((e) => [{ ...e, path: prefix + e.path }, ...(e.type === 'tree' ? this.recursive(e.sha, `${prefix}${e.path}/`) : [])])
  }

  readonly client = {
    request: async (req: GitHubRequest) => {
      const sha = req.path.split('/').at(-1)!
      if (this.failAt !== null && this.calls.length >= this.failAt) throw new Error('GitHub is away')
      if (req.endpoint === 'git.commit') return { data: { sha, tree: { sha: this.commits.get(sha) } }, status: 200, headers: new Headers() }
      const whole = req.query?.recursive === 1
      this.calls.push(`${this.names.get(sha)}${whole ? '*' : ''}`)
      const all = whole ? this.recursive(sha) : this.trees.get(sha)!
      return { data: { tree: all.slice(0, this.limit), truncated: all.length > this.limit }, status: 200, headers: new Headers() }
    },
  } as unknown as GitHubClient

  host(): GitHostClient {
    return new GitHubHostClient(this.client, async () => 'ghs_x', 'inst-1', { parts: true })
  }
}

/** Reads the whole list; a new client for each page, as after a restart, when `restarts`. */
async function readAll(gh: MemoryGitHub, commit: string, o: { known?: KnownTree | null; restarts?: boolean } = {}) {
  let host = gh.host()
  const entries: GitTreeEntry[] = []
  const cursors: string[] = []
  let truncated = false
  for (let cursor: string | null = null, first = true; first || cursor !== null; first = false) {
    if (o.restarts) host = gh.host()
    const page = await host.readTreePart!(REF, commit, cursor, async () => o.known ?? null)
    entries.push(...page!.entries)
    truncated ||= page!.truncated === true
    cursor = page!.next
    if (cursor !== null) cursors.push(cursor)
    if (cursors.length > 1000) throw new Error('no end')
  }
  return { entries, cursors, truncated }
}

const many = (folder: string, n: number, text = 'x') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${folder}/f${String(i).padStart(3, '0')}.ts`, `${text}${i}`]))
const BIG = { 'README.md': 'read me', link: 'link', lib: 'module', ...many('docs', 20), ...many('systems/billing/core/src/main', 80), ...many('systems/claims', 60), ...many('systems/ledger/a/b', 30), ...many('web', 5) }
const paths = (entries: readonly GitTreeEntry[]) => entries.map((e) => e.path).sort()

describe('a tree that GitHub cuts', () => {
  test('has every file and folder once, with its size and mode; a folder that is cut too is split further', async () => {
    const gh = new MemoryGitHub()
    const commit = gh.commit(BIG)
    const { entries, truncated } = await readAll(gh, commit)
    const files = entries.filter((e) => e.type !== 'tree')
    expect(paths(files)).toEqual(Object.keys(BIG).sort())
    expect(new Set(entries.map((e) => e.path)).size).toBe(entries.length)
    expect(paths(entries.filter((e) => e.type === 'tree'))).toEqual(['docs', 'systems', 'systems/billing', 'systems/billing/core', 'systems/billing/core/src', 'systems/billing/core/src/main', 'systems/claims', 'systems/ledger', 'systems/ledger/a', 'systems/ledger/a/b', 'web'])
    expect(entries.find((e) => e.path === 'link')!.mode).toBe('120000')
    expect(entries.find((e) => e.path === 'lib')!.type).toBe('commit')
    expect(entries.find((e) => e.path === 'systems/claims/f007.ts')).toMatchObject({ size: 2, mode: '100644', sha: gitBlobSha('x7') })
    expect(truncated).toBe(false)
    expect(gh.calls).toEqual(['', 'docs*', 'systems*', 'systems', 'systems/billing*', 'systems/claims*', 'systems/ledger*', 'web*'])
  })

  test('goes on from any page in another process, by a cursor that stays short', async () => {
    const gh = new MemoryGitHub()
    const commit = gh.commit(BIG)
    const whole = await readAll(gh, commit)
    gh.calls.length = 0
    const again = await readAll(gh, commit, { restarts: true })
    expect(again.entries).toEqual(whole.entries)
    expect(again.cursors).toEqual(['0', '1', '1.0', '1.1', '1.2', '2'])
    // each start goes down from the root, and asks for no folder's files twice
    expect(gh.calls.filter((c) => c.endsWith('*'))).toEqual(['docs*', 'systems*', 'systems/billing*', 'systems/claims*', 'systems/ledger*', 'web*'])
  })

  test('after a push only the folders that changed are read; the rest is copied, with the sizes', async () => {
    const gh = new MemoryGitHub()
    const before = await readAll(gh, gh.commit(BIG))
    const known = knownTree(before.entries)
    gh.calls.length = 0
    const next = { ...BIG, 'systems/claims/f007.ts': 'changed', 'systems/claims/new.ts': 'new' } as Record<string, string>
    delete next['docs/f001.ts']
    const after = await readAll(gh, gh.commit(next), { known })
    expect(paths(after.entries.filter((e) => e.type !== 'tree'))).toEqual(Object.keys(next).sort())
    expect(after.entries.find((e) => e.path === 'systems/claims/f007.ts')!.sha).toBe(gitBlobSha('changed'))
    expect(after.entries.find((e) => e.path === 'systems/ledger/a/b/f003.ts')).toMatchObject({ size: 2 })
    expect(gh.calls).toEqual(['', 'docs*', 'systems*', 'systems', 'systems/claims*'])
    // nothing changed: the root alone
    gh.calls.length = 0
    const same = await readAll(gh, gh.commit(BIG), { known })
    expect(same.cursors).toEqual([])
    expect(paths(same.entries)).toEqual(paths(before.entries))
    expect(gh.calls).toEqual([''])
  })

  test('a folder with more files of its own than GitHub gives says that the list is not whole', async () => {
    const gh = new MemoryGitHub()
    const { entries, truncated } = await readAll(gh, gh.commit({ ...many('flat', 150), ...many('web', 5) }))
    expect(truncated).toBe(true)
    expect(entries.filter((e) => e.path.startsWith('flat/'))).toHaveLength(100)
    expect(entries.filter((e) => e.path.startsWith('web/'))).toHaveLength(5)
  })

  test('a commit that is not there is null; a cursor of another tree is refused, so that the list is read again; an error is thrown', async () => {
    const gh = new MemoryGitHub()
    const commit = gh.commit(BIG)
    const none = { request: async (req: GitHubRequest) => { throw new GitHubNotFoundError(req.endpoint, 404, 'Not Found') } } as unknown as GitHubClient
    expect(await new GitHubHostClient(none, async () => 't', 'i', { parts: true }).readTreePart!(REF, commit, null, async () => null)).toBeNull()
    for (const cursor of ['99', '1.77', 'x']) expect(await gh.host().readTreePart!(REF, commit, cursor, async () => null).catch((e: { status?: number }) => e.status)).toBe(422)
    gh.failAt = gh.calls.length + 1
    await expect(readAll(gh, commit)).rejects.toThrow('GitHub is away')
    expect(new GitHubHostClient(gh.client, async () => 't', 'i').readTreePart).toBeUndefined()
  })

  test('an empty commit, and one with files at its root only', async () => {
    const gh = new MemoryGitHub()
    expect((await readAll(gh, gh.commit({}))).entries).toEqual([])
    expect(paths((await readAll(gh, gh.commit({ 'a.ts': '1' }))).entries)).toEqual(['a.ts'])
  })
})

describe('what is known of an earlier list', () => {
  test('below a folder is what is in it, not what begins with its name', () => {
    const entry = (path: string, type: 'blob' | 'tree' = 'blob'): GitTreeEntry => ({ path, type, mode: type === 'tree' ? '040000' : '100644', sha: id(path) })
    const known = knownTree([entry('src', 'tree'), entry('src-old', 'tree'), entry('src-old/a.ts'), entry('src/z.ts'), entry('src/a', 'tree'), entry('src/a/b.ts'), entry('src.ts'), entry('src/ü.ts'), entry('zz')])
    expect(known.below('src').map((e) => e.path)).toEqual(['src/a', 'src/a/b.ts', 'src/z.ts', 'src/ü.ts'])
    expect(known.below('src/a').map((e) => e.path)).toEqual(['src/a/b.ts'])
    expect(known.below('nothing')).toEqual([])
    expect(known.folder('src')).toBe(id('src'))
    expect([known.folder('src.ts'), known.folder('nothing')]).toEqual([undefined, undefined])
  })
})
