/**
 * RPO-11: a repository's submodules as its Git host tells them, and the links into them, with hosts in memory (one per
 * repository): connected or not, nested, renamed, hostile addresses, a commit that is gone, a host that does not answer,
 * the switch, and a host that lists a tree in pages (GitLab).
 */
import { describe, expect, test } from 'bun:test'
import { REPOSITORY_SUBMODULE_STATES, REPOSITORY_SUBMODULES, type DocumentLinkStatus } from '@nexgile/platform-client'
import { SUBMODULE_LIMITS, SUBMODULE_STATES } from '@nexgile/shared/codebase-index/git-pointers'
import { GitHubRequestError } from '../../../modules/git/github/client.ts'
import type { GitTreeEntry, RepoRef } from '../../repo-sync/git-host.ts'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import { checkLinksAgainst, ReleaseGoneError, type CheckedLink } from '../link-check.ts'
import { submoduleFolderOf, submodulesOf, type SubmoduleRepository, type SubmodulesEnv, type SubmodulesOptions } from '../submodules.ts'
import { TreeCache, treeOf } from '../tree-cache.ts'

const ORG = '00000000-0000-4000-8000-0000000000e1'

/** GitLab's way: a tree comes in pages, and one folder can be listed. */
class PagedHost extends InMemoryGitHostClient {
  readonly folders: string[] = []
  async readFolder(_repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry[] | null> {
    this.folders.push(path)
    const tree = [...this.trees.get(this.commits.get(commitSha)!.treeSha)!.values()]
    const under = path ? tree.filter((e) => e.path.startsWith(`${path}/`)) : tree
    if (path && under.length === 0) return null
    const seen = new Map<string, GitTreeEntry>()
    for (const e of under) {
      const rest = e.path.slice(path ? path.length + 1 : 0)
      const name = rest.split('/')[0]!
      const at = path ? `${path}/${name}` : name
      if (!seen.has(at)) seen.set(at, rest === name ? { ...e } : { path: at, mode: '040000', type: 'tree', sha: 'f'.repeat(40) })
    }
    return [...seen.values()]
  }
}

/** GitHub's way with a large repository: its one list stops after `most` entries, and one path can be asked for. */
class CutHost extends InMemoryGitHostClient {
  most = 1
  readonly asked: string[] = []
  override async readTreeListing(repo: RepoRef, treeSha: string) {
    const { entries } = await super.readTreeListing(repo, treeSha)
    return { entries: entries.slice(0, this.most), truncated: true }
  }
  async pathAt(_repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry | null> {
    this.asked.push(path)
    const tree = this.trees.get(this.commits.get(commitSha)!.treeSha)!
    if (tree.has(path)) return { ...tree.get(path)! }
    return [...tree.keys()].some((p) => p.startsWith(`${path}/`)) ? { path, mode: '040000', type: 'tree', sha: 'f'.repeat(40) } : null
  }
}

const module = (sha: string) => ({ mode: '160000', type: 'commit' as const, sha })
const gitmodules = (entries: Record<string, string | null>) =>
  Object.entries(entries).map(([path, url], i) => `[submodule "m${i}"]\n\tpath = ${path}\n${url === null ? '' : `\turl = ${url}\n`}`).join('')

class World {
  readonly repositories: SubmoduleRepository[] = []
  readonly hosts = new Map<string, InMemoryGitHostClient>()
  readonly warned: Array<Record<string, unknown>> = []
  readonly trees = new TreeCache()
  on = true
  unread = new Set<string>()

  constructor(readonly paged: boolean | 'cut' = false) {}

  /** A connected repository with its files on the default branch; returns the commit. */
  connect(fullName: string, files: Record<string, string | ReturnType<typeof module>>, cloneUrl = `https://github.com/${fullName}.git`): string {
    const host = new (this.paged === 'cut' ? CutHost : this.paged ? PagedHost : InMemoryGitHostClient)('main', {})
    const commit = host.push('main', files)
    const n = this.repositories.length + 1
    const [owner, name] = [fullName.slice(0, fullName.lastIndexOf('/')), fullName.slice(fullName.lastIndexOf('/') + 1)]
    this.repositories.push({
      id: `00000000-0000-4000-8000-00000000000${n}`,
      projectId: '00000000-0000-4000-8000-0000000000b1',
      gitRepositoryId: `00000000-0000-4000-8000-0000000000c${n}`,
      installationId: '00000000-0000-4000-8000-0000000000d1',
      provider: 'github',
      fullName,
      owner,
      name,
      cloneUrl,
      defaultBranch: 'main',
      specsRoot: '.nexgile/specs',
      steeringRoot: '.nexgile/steering',
      removed: false,
    })
    this.hosts.set(fullName, host)
    return commit
  }

  repo(fullName: string): SubmoduleRepository {
    return this.repositories.find((r) => r.fullName === fullName)!
  }

  readonly env: SubmodulesEnv = {
    host: (_org, repo) => this.hosts.get(repo.fullName)!,
    trees: this.trees,
    logger: { warn: (_message: string, fields?: Record<string, unknown>) => void this.warned.push(fields ?? {}) } as SubmodulesEnv['logger'],
    submodules: () => this.on,
  }

  readable = (r: SubmoduleRepository) => !this.unread.has(r.fullName)

  async list(fullName: string, opts: Partial<SubmodulesOptions> = {}) {
    const parent = this.repo(fullName)
    const host = this.hosts.get(fullName)!
    const head = (await host.getBranchHead({ orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }, 'main'))!
    const tree = treeOf(parent.id, head.commitSha, await host.readTreeListing({ orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }, head.treeSha))
    return submodulesOf(this.env, ORG, parent, tree, this.repositories, { readable: this.readable, ...opts })
  }

  async states(fullName: string, opts: Partial<SubmodulesOptions> = {}) {
    return (await this.list(fullName, opts)).map((s) => `${s.path} ${s.host ? `${s.host}/` : ''}${s.repository ?? '-'} ${s.state}`)
  }

  async check(fullName: string, targets: ReadonlyArray<string | [string, number]>) {
    const parent = this.repo(fullName)
    const links: CheckedLink[] = targets.map((t) => (typeof t === 'string' ? { href: t, targetPath: t, lineFrom: null, lineTo: null } : { href: `${t[0]}#L${t[1]}`, targetPath: t[0], lineFrom: t[1], lineTo: null }))
    const ref = { orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }
    const { statuses, through } = await checkLinksAgainst({ trees: this.trees }, this.hosts.get(fullName)!, ref, parent, links, { env: this.env, repositories: this.repositories, readable: this.readable })
    const nameOf = (id: string) => this.repositories.find((r) => r.id === id)!.fullName
    return Object.fromEntries(links.map((l) => {
      const at = through.get(l.href)
      return [l.href, [statuses.get(l.href), at ? `${nameOf(at.repositoryId)}//${at.path}` : null] as [DocumentLinkStatus | undefined, string | null]]
    }))
  }
}

const calls = (host: InMemoryGitHostClient) => Object.fromEntries(host.calls)

test('the answer has the states and the limit of the rules that the runners have too', () => {
  expect([...REPOSITORY_SUBMODULE_STATES]).toEqual([...SUBMODULE_STATES])
  expect(REPOSITORY_SUBMODULES).toBe(SUBMODULE_LIMITS.perRepository)
})

describe('the submodules of a repository', () => {
  test('each with what became of it; nothing is asked of an address that is written in .gitmodules', async () => {
    const w = new World()
    const core = w.connect('acme/core', { 'src/tax.ts': 'export {}\n' })
    const pin = 'a'.repeat(40)
    w.connect('acme/shop', {
      '.gitmodules': gitmodules({
        'libs/core': '../core.git',
        'libs/ssh': 'git@github.com:acme/core.git',
        'libs/auth': 'https://github.com/acme/auth.git',
        'libs/old': 'https://github.com/acme/core-old-name',
        'vendor/other': 'https://git.example.test/team/thing.git',
        'vendor/local': '/etc/passwd',
        'vendor/file': 'file:///srv/git/x.git',
        'vendor/ext': 'ext::sh -c touch% /tmp/pwned',
        'vendor/none': null,
        '../escape': 'https://github.com/acme/core.git',
      }),
      'libs/core': module(core),
      'libs/ssh': module(core),
      'libs/auth': module(pin),
      'libs/old': module(pin),
      'libs/gone': module(pin),
      'vendor/other': module(pin),
      'vendor/local': module(pin),
      'vendor/file': module(pin),
      'vendor/ext': module(pin),
      'vendor/none': module(pin),
      'src/a.ts': 'a\n',
    })
    expect(await w.states('acme/shop')).toEqual([
      'libs/auth acme/auth not_connected',
      'libs/core acme/core read',
      'libs/gone - no_address',
      'libs/old acme/core-old-name not_connected',
      'libs/ssh acme/core read',
      'vendor/ext - refused',
      'vendor/file - refused',
      'vendor/local - refused',
      'vendor/none - no_address',
      'vendor/other git.example.test/team/thing other_host',
    ])
    // the pinned commit and its own .gitmodules, once each although two folders are pinned to it; no list of files
    const asked = calls(w.hosts.get('acme/core')!)
    expect(asked.readTreeListing).toBeUndefined()
    await w.states('acme/shop')
    expect(calls(w.hosts.get('acme/core')!)).toEqual(asked)
  })

  test('submodules of submodules to a depth of 3, their addresses read against the repository that has them', async () => {
    const w = new World()
    const e = w.connect('team/e', { 'e.ts': 'e\n' })
    const d = w.connect('team/d', { '.gitmodules': gitmodules({ e: '../e.git' }), e: module(e) })
    const c = w.connect('team/c', { '.gitmodules': gitmodules({ 'in/d': '../d.git' }), 'in/d': module(d) })
    const b = w.connect('team/b', { '.gitmodules': gitmodules({ c: '../c.git' }), c: module(c) })
    w.connect('acme/a', { '.gitmodules': gitmodules({ b: 'https://github.com/team/b.git' }), b: module(b) })
    expect(await w.states('acme/a')).toEqual(['b team/b read', 'b/c team/c read', 'b/c/in/d team/d read', 'b/c/in/d/e team/e too_deep'])
    // only what a link needs is looked at
    expect(await w.states('acme/a', { within: ['b/x.ts'] })).toEqual(['b team/b read'])
    expect(await w.states('acme/a', { within: ['src/x.ts'] })).toEqual([])
    expect(await w.states('acme/a', { within: ['b/c/x.ts'] })).toEqual(['b team/b read', 'b/c team/c read'])
  })

  test('a repository that has itself as a submodule ends at the depth; at most 100 are looked at', async () => {
    const w = new World()
    const files: Record<string, string | ReturnType<typeof module>> = {}
    const urls: Record<string, string> = {}
    for (let i = 0; i < 120; i++) {
      urls[`m/${String(i).padStart(3, '0')}`] = '../x.git'
      files[`m/${String(i).padStart(3, '0')}`] = module('b'.repeat(40))
    }
    w.connect('acme/many', { '.gitmodules': gitmodules(urls), ...files })
    expect(await w.states('acme/many')).toHaveLength(100)
    const host = w.hosts.get('acme/many')!
    // a commit cannot name itself: an earlier one of the same repository, again and again
    let at = (await host.getBranchHead({} as RepoRef, 'main'))!.commitSha
    for (let i = 0; i < 6; i++) at = host.push('main', { '.gitmodules': gitmodules({ me: '../many.git' }), me: module(at) })
    const mine = (await w.states('acme/many', { within: ['me/me/me/me/me/x'] })).filter((s) => s.startsWith('me'))
    expect(mine).toEqual(['me acme/many read', 'me/me acme/many read', 'me/me/me acme/many read', 'me/me/me/me acme/many too_deep'])
  })

  test('a commit that its repository does not have, a repository that is not read for the person, and one that does not answer', async () => {
    const w = new World()
    const core = w.connect('acme/core', { 'a.ts': 'a\n' })
    w.connect('acme/auth', { 'b.ts': 'b\n' })
    w.connect('acme/shop', { '.gitmodules': gitmodules({ core: '../core', auth: '../auth' }), core: module(core), auth: module('c'.repeat(40)) })
    expect(await w.states('acme/shop')).toEqual(['auth acme/auth commit_missing', 'core acme/core read'])
    w.unread.add('acme/core')
    expect(await w.states('acme/shop')).toEqual(['auth acme/auth commit_missing', 'core acme/core unavailable'])
    w.unread.clear()
    w.trees.clear()
    w.hosts.get('acme/core')!.failNext('getCommit', new GitHubRequestError('git.commit', 502, 'boom', true))
    expect(await w.states('acme/shop')).toEqual(['auth acme/auth commit_missing', 'core acme/core unavailable'])
    expect(w.warned).toEqual([{ event: 'specs.submodules.unavailable', repository_id: w.repo('acme/core').id, error: 'unavailable', status: 502 }])
    // the next time it answers; a check of links tries again instead of saying something wrong
    expect(await w.states('acme/shop')).toEqual(['auth acme/auth commit_missing', 'core acme/core read'])
    w.trees.clear()
    w.hosts.get('acme/core')!.failNext('getCommit', new GitHubRequestError('git.commit', 502, 'boom', true))
    await expect(w.states('acme/shop', { strict: true })).rejects.toBeInstanceOf(GitHubRequestError)
  })

  test('the switch: off, nothing is read of a submodule', async () => {
    const w = new World()
    const core = w.connect('acme/core', { 'a.ts': 'a\n' })
    w.connect('acme/shop', { '.gitmodules': gitmodules({ core: '../core' }), core: module(core), 'x.ts': 'x\n' })
    w.on = false
    expect(await w.states('acme/shop')).toEqual([])
    expect(await w.check('acme/shop', ['core/a.ts', 'core', 'x.ts'])).toEqual({ 'core/a.ts': ['unchecked', null], core: ['ok', null], 'x.ts': ['ok', null] })
    expect(calls(w.hosts.get('acme/core')!)).toEqual({})
  })
})

describe('links into submodules', () => {
  for (const paged of [false, true]) {
    test(`are checked in the submodule's repository at the pinned commit${paged ? ', where a tree comes in pages' : ''}`, async () => {
      const w = new World(paged)
      const util = w.connect('acme/util', { 'src/log.ts': 'log\n' })
      const core = w.connect('acme/core', { '.gitmodules': gitmodules({ 'vendor/util': '../util.git' }), 'vendor/util': module(util), 'src/tax/vat.ts': 'one\ntwo\nthree\n', 'README.md': '# Core\n' })
      // the default branch moved on: the file is gone there, and is still in the shop
      w.hosts.get('acme/core')!.push('main', { 'src/new.ts': 'new\n' })
      w.connect('acme/shop', {
        '.gitmodules': gitmodules({ 'libs/core': 'git@github.com:acme/core.git', 'libs/auth': '../auth.git' }),
        'libs/core': module(core),
        'libs/auth': module('d'.repeat(40)),
        'src/a.ts': 'a\n',
      })
      expect(
        await w.check('acme/shop', [
          'src/a.ts',
          'src/b.ts',
          'libs',
          'libs/core',
          ['libs/core', 3],
          'libs/core/README.md',
          'libs/core/src/tax',
          'libs/core/src/tax/vat.ts',
          ['libs/core/src/tax/vat.ts', 3],
          ['libs/core/src/tax/vat.ts', 9],
          'libs/core/src/new.ts',
          'libs/core/vendor/util',
          'libs/core/vendor/util/src/log.ts',
          'libs/core/vendor/util/src/none.ts',
          'libs/auth',
          'libs/auth/src/login.ts',
          'libs/authority.ts',
        ]),
      ).toEqual({
        'src/a.ts': ['ok', null],
        'src/b.ts': ['missing', null],
        libs: ['ok', null],
        'libs/core': ['ok', 'acme/core//'],
        'libs/core#L3': ['unchecked', 'acme/core//'],
        'libs/core/README.md': ['ok', 'acme/core//README.md'],
        'libs/core/src/tax': ['ok', 'acme/core//src/tax'],
        'libs/core/src/tax/vat.ts': ['ok', 'acme/core//src/tax/vat.ts'],
        'libs/core/src/tax/vat.ts#L3': ['ok', 'acme/core//src/tax/vat.ts'],
        'libs/core/src/tax/vat.ts#L9': ['missing', null],
        'libs/core/src/new.ts': ['missing', null],
        'libs/core/vendor/util': ['ok', 'acme/util//'],
        'libs/core/vendor/util/src/log.ts': ['ok', 'acme/util//src/log.ts'],
        'libs/core/vendor/util/src/none.ts': ['missing', null],
        'libs/auth': ['ok', null],
        'libs/auth/src/login.ts': ['unchecked', null],
        'libs/authority.ts': ['missing', null],
      })
      if (paged) {
        // only the folders that a link or a .gitmodules names, never the whole list
        expect([...new Set((w.hosts.get('acme/core') as PagedHost).folders)].sort()).toEqual(['', 'libs', 'src', 'src/tax', 'vendor'].filter((f) => f !== 'libs'))
        expect(w.hosts.get('acme/core')!.count('readTreeListing')).toBe(0)
      } else expect(w.hosts.get('acme/core')!.count('readTreeListing')).toBe(1)
    })
  }

  test('a list that does not say which commit a submodule is pinned to asks for it', async () => {
    const w = new World(true)
    const core = w.connect('acme/core', { 'a.ts': 'a\n' })
    const shop = w.connect('acme/shop', { '.gitmodules': gitmodules({ 'libs/core': '../core' }), 'libs/core': module(core) })
    const parent = w.repo('acme/shop')
    const host = w.hosts.get('acme/shop')!
    const tree = treeOf(parent.id, shop, { entries: [...host.trees.get(host.commits.get(shop)!.treeSha)!.values()].map((e) => (e.type === 'commit' ? { ...e, sha: '' } : e)), truncated: false })
    const list = await submodulesOf(w.env, ORG, parent, tree, w.repositories, { readable: () => true })
    expect(list.map((s) => [s.path, s.state, s.at?.commitSha])).toEqual([['libs/core', 'read', core]])
    expect(tree.files.get('libs/core')!.sha).toBe(core)
  })

  test('the folder of a submodule is told from one of its name only in part', () => {
    const tree = treeOf('r', 'c', { entries: [{ path: 'libs/core', mode: '160000', type: 'commit', sha: 'a'.repeat(40) }, { path: 'libs/core.ts', mode: '100644', type: 'blob', sha: 'b'.repeat(40) }], truncated: false })
    expect(['libs', 'libs/core', 'libs/core/a/b.ts', 'libs/core.ts', 'libs/corex/a.ts', 'x'].map((p) => submoduleFolderOf(tree, p))).toEqual([null, 'libs/core', 'libs/core', null, null, null])
  })
})

// RPO-10: a document about a release
describe('links at the commit that a release names', () => {
  for (const paged of [false, true]) {
    test(paged ? 'from the folders of the links, where the host lists a repository in pages' : 'from the list of that commit, asked for once', async () => {
      const w = new World(paged)
      const util = w.connect('acme/util', { 'src/log.ts': 'log\n' })
      w.connect('acme/shop', { '.gitmodules': gitmodules({ 'libs/util': '../util' }), 'libs/util': module(util), 'src/session/limits.ts': '1\n2\n3\n', 'docs/a.md': 'a\n' })
      const [parent, host] = [w.repo('acme/shop'), w.hosts.get('acme/shop')!]
      const old = host.branches.get('main')!
      host.tags.set('v5', old)
      host.push('main', { 'src/session/limits.ts': null, 'src/auth/limits.ts': '1\n' })
      w.hosts.get('acme/util')!.push('main', { 'src/log.ts': null })
      const ref = { orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }
      const links: CheckedLink[] = [
        ['src/session', null],
        ['src/session/limits.ts', 3],
        ['src/session/limits.ts', 4],
        ['src/auth/limits.ts', null],
        ['libs/util', null],
        ['libs/util/src/log.ts', null],
        ['docs/a.md', null],
      ].map(([path, line]) => ({ href: `${path}${line ? `#L${line}` : ''}`, targetPath: path as string, lineFrom: line as number | null, lineTo: null }))
      const at = (name: string, type: 'tag' | 'branch' = 'tag') => checkLinksAgainst({ trees: w.trees }, host, ref, parent, links, { env: w.env, repositories: w.repositories, readable: w.readable }, { type, name })
      const out = await at('v5')
      expect([out.commitSha, links.map((l) => out.statuses.get(l.href))]).toEqual([old, ['ok', 'ok', 'missing', 'missing', 'ok', 'ok', 'ok']])
      expect([...out.through.values()].map((t) => t?.repositoryId)).toEqual([w.repo('acme/util').id, w.repo('acme/util').id])
      const lists = host.count('readTreeListing')
      expect(lists).toBe(paged ? 0 : 1)
      await at('v5')
      expect(host.count('readTreeListing')).toBe(lists)
      // main's own check is not answered from the release's files, nor the other way round
      const today = await checkLinksAgainst({ trees: w.trees }, host, ref, parent, links)
      expect([today.commitSha, today.statuses.get('src/session'), today.statuses.get('src/auth/limits.ts')]).toEqual([host.branches.get('main')!, 'missing', 'ok'])
      expect((await at('v5')).statuses.get('src/session')).toBe('ok')
      for (const [name, type] of [['v6', 'tag'], ['v5', 'branch']] as const) expect(await at(name, type).then(() => 'read', (err: unknown) => err instanceof ReleaseGoneError)).toBe(true)
    })
  }

  test('a list that was cut is not taken for the whole, where the folders can be listed', async () => {
    const w = new World(true)
    const sha = w.connect('acme/shop', { 'src/a.ts': 'a\n', 'z/b.ts': 'b\n' })
    const [parent, host] = [w.repo('acme/shop'), w.hosts.get('acme/shop')!]
    host.tags.set('v5', sha)
    const entries = [...host.trees.get(host.commits.get(sha)!.treeSha)!.values()]
    w.trees.putTree(treeOf(parent.id, sha, { entries: entries.filter((e) => e.path !== 'z/b.ts'), truncated: true }))
    const links: CheckedLink[] = ['src/a.ts', 'z/b.ts', 'z/c.ts'].map((p) => ({ href: p, targetPath: p, lineFrom: null, lineTo: null }))
    const out = await checkLinksAgainst({ trees: w.trees }, host, { orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }, parent, links, undefined, { type: 'tag', name: 'v5' })
    expect(links.map((l) => out.statuses.get(l.href))).toEqual(['ok', 'ok', 'missing'])
  })

  test('a large repository whose one list GitHub cuts: a path that the list does not have is asked for, so that a file that is gone is said to be missing', async () => {
    const w = new World('cut')
    const util = w.connect('acme/util', { 'src/log.ts': 'log\n' })
    const sha = w.connect('acme/shop', { '.gitmodules': gitmodules({ 'z/util': '../util' }), 'src/a.ts': 'a\n', 'z/deep/b.ts': '1\n2\n', 'z/deep/c.ts': 'c\n', 'z/util': module(util) })
    const [parent, host] = [w.repo('acme/shop'), w.hosts.get('acme/shop') as CutHost]
    host.most = 2
    host.tags.set('v5', sha)
    const ref = { orgId: ORG, repositoryId: parent.id, owner: parent.owner, name: parent.name }
    const check = async (paths: Array<[string, number?]>) => {
      host.asked.length = 0
      const links: CheckedLink[] = paths.map(([p, line]) => ({ href: `${p}${line ? `#L${line}` : ''}`, targetPath: p, lineFrom: line ?? null, lineTo: null }))
      const out = await checkLinksAgainst({ trees: w.trees }, host, ref, parent, links, { env: w.env, repositories: w.repositories, readable: w.readable }, { type: 'tag', name: 'v5' })
      return links.map((l) => out.statuses.get(l.href))
    }
    expect(await check([['src/a.ts'], ['z/deep/b.ts'], ['z/deep/b.ts', 2], ['z/deep/b.ts', 3], ['z/deep'], ['z/deep/gone.ts'], ['gone/at/all.ts'], ['z/util/src/log.ts']]))
      .toEqual(['ok', 'ok', 'ok', 'missing', 'ok', 'missing', 'missing', 'ok'])
    // what one that is there tells is not asked for: its folders
    expect(host.asked).not.toContain('z/deep')
    expect(host.asked).not.toContain('src/a.ts')
    expect(await check([['src/a.ts']])).toEqual(['ok'])
    expect(host.asked).toEqual([])
    // more than 200 paths are not asked for: what was not looked at is not said to be gone
    const many = await check(Array.from({ length: 300 }, (_, i): [string] => [`none/${i}.ts`]))
    expect(new Set(many)).toEqual(new Set(['unchecked']))
    expect(host.asked.length).toBe(200)
    // the cut list itself was asked for once
    expect(host.count('readTreeListing')).toBe(1)
  })
})
