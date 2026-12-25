/**
 * SPC-09 step 5: link statuses against a repository tree, with SPC-13's `InMemoryGitHostClient` as the tree and blob
 * client: files, folders, line anchors, truncated trees, the 500 checked, the tree and line caches, what each GitHub
 * failure records, and the picker's ranking. Non-functional: 500 links on a cached 20,000-path tree in under 1 s.
 */
import { describe, expect, test } from 'bun:test'
import { cpus } from 'node:os'
import { GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError } from '../../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError } from '../../../modules/git/github/tokens.ts'
import type { RepoRef } from '../../repo-sync/git-host.ts'
import { onMainframe } from '../../../../../../packages/shared/src/codebase-index/__tests__/on-mainframe.ts'
import type { ConnectedRepository } from '../../repo-sync/store.ts'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import { checkLinksAgainst, failureOf, LINE_ANCHOR_MAX_BYTES, linkStatus, pickerFit, searchPaths, type CheckedLink } from '../link-check.ts'
import { countLines, LINES_UNKNOWN, TREE_TTL_MS, TreeCache, treeOf } from '../tree-cache.ts'

const REPO: ConnectedRepository = {
  id: '00000000-0000-4000-8000-0000000000a1',
  projectId: '00000000-0000-4000-8000-0000000000b1',
  gitRepositoryId: '00000000-0000-4000-8000-0000000000c1',
  installationId: '00000000-0000-4000-8000-0000000000d1',
  provider: 'github',
  fullName: 'acme-dev/specs-demo',
  owner: 'acme-dev',
  name: 'specs-demo',
  defaultBranch: 'main',
  specsRoot: '.nexgile/specs',
  steeringRoot: '.nexgile/steering',
  removed: false,
}
const REF: RepoRef = { orgId: '00000000-0000-4000-8000-0000000000e1', repositoryId: REPO.id, owner: REPO.owner, name: REPO.name }

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const link = (targetPath: string, lineFrom: number | null = null, lineTo: number | null = null): CheckedLink => ({ href: `${targetPath}${lineFrom ? `#L${lineFrom}${lineTo ? `-L${lineTo}` : ''}` : ''}`, targetPath, lineFrom, lineTo })

function hostWith(files: Record<string, string | Uint8Array>) {
  return new InMemoryGitHostClient('main', files)
}

describe('the tree', () => {
  test('folders are the tree entries and every parent of a path; submodules are files without lines', () => {
    const tree = treeOf('r', 'c', {
      entries: [
        { path: 'src/billing/invoice.ts', mode: '100644', type: 'blob', sha: 'a'.repeat(40), size: 10 },
        { path: 'docs', mode: '040000', type: 'tree', sha: 'b'.repeat(40) },
        { path: 'vendor/lib', mode: '160000', type: 'commit', sha: 'c'.repeat(40) },
      ],
      truncated: false,
    })
    expect([...tree.folders].sort()).toEqual(['docs', 'src', 'src/billing', 'vendor'])
    expect(tree.files.get('vendor/lib')).toEqual({ sha: 'c'.repeat(40), size: null, type: 'commit' })
    expect(linkStatus(link('vendor/lib'), tree, () => undefined)).toBe('ok')
    expect(linkStatus(link('vendor/lib', 3), tree, () => undefined)).toBe('unchecked')
  })

  const enc = (s: string) => new TextEncoder().encode(s)
  test('lines are counted as an editor numbers them', () => {
    expect([countLines(enc('')), countLines(enc('a')), countLines(enc('a\n')), countLines(enc('a\nb')), countLines(enc('a\n\n'))]).toEqual([0, 1, 1, 2, 2])
  })

  test('in other character sets too: UTF-16 has the byte of a newline in other characters, EBCDIC has another one (CIX-9)', () => {
    // each `ਊ` is the byte of a newline twice
    const wide = (s: string) => new Uint8Array(Buffer.from(s, 'utf16le'))
    expect([countLines(wide('\ufeffa\nਊਊ\nb')), countLines(wide('int a;\nint b;\n'))]).toEqual([3, 2])
    expect(countLines(Uint8Array.from([0x47, 0xf6, 10, 0x66]))).toBe(2)
    // two lines of a mainframe file, whose lines end with 0x15; without its code page nobody knows
    const host = onMainframe('Größe der Mühle\nMühle\n'.repeat(8))
    expect([countLines(host, 'ibm273'), countLines(host)]).toEqual([16, LINES_UNKNOWN])
    expect(countLines(enc('a\nb'), 'ibm273')).toBe(2)
    expect(countLines(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 10, 0, 0, 1, 2]))).toBe(LINES_UNKNOWN)
  })

  test('the cache keeps a tree 10 minutes per head commit, and the picker keeps a head 30 seconds', () => {
    let now = 0
    const cache = new TreeCache(() => now)
    const tree = treeOf('r', 'c1', { entries: [], truncated: false })
    cache.putTree(tree)
    cache.putHead('r', { commitSha: 'c1', treeSha: 't1' })
    now = 30_000
    expect([cache.tree('r', 'c1'), cache.head('r')]).toEqual([tree, { commitSha: 'c1', treeSha: 't1' }])
    now = 30_001
    expect(cache.head('r')).toBeNull()
    now = TREE_TTL_MS + 1
    expect(cache.tree('r', 'c1')).toBeNull()
  })
})

describe('statuses', () => {
  const tree = treeOf('r', 'c', {
    entries: [
      { path: 'src/a.ts', mode: '100644', type: 'blob', sha: '1'.repeat(40), size: 1200 },
      { path: 'src/huge.ts', mode: '100644', type: 'blob', sha: '2'.repeat(40), size: LINE_ANCHOR_MAX_BYTES + 1 },
    ],
    truncated: false,
  })
  const known = (sha: string) => (sha === '1'.repeat(40) ? 120 : undefined)

  test('a file or folder on the branch is ok, anything else missing; anchors within the file are ok', () => {
    expect(linkStatus(link('src/a.ts'), tree, known)).toBe('ok')
    expect(linkStatus(link('src'), tree, known)).toBe('ok')
    expect(linkStatus(link('src/nope.ts'), tree, known)).toBe('missing')
    expect(linkStatus(link('src/a.ts', 120), tree, known)).toBe('ok')
    expect(linkStatus(link('src/a.ts', 100, 120), tree, known)).toBe('ok')
    expect(linkStatus(link('src/a.ts', 900), tree, known)).toBe('missing')
    expect(linkStatus(link('src/a.ts', 100, 121), tree, known)).toBe('missing')
    expect(linkStatus(link('src', 1), tree, known)).toBe('missing')
  })

  test('an anchor needs the lines of its file (read once), except over 1 MB: unchecked', () => {
    expect(linkStatus(link('src/a.ts', 3), tree, () => undefined)).toBe('read')
    expect(linkStatus(link('src/huge.ts', 3), tree, () => undefined)).toBe('unchecked')
    expect(linkStatus(link('src/huge.ts'), tree, () => undefined)).toBe('ok')
  })

  test('a path a truncated tree does not list is unchecked, one it lists is checked', () => {
    const cut = { ...tree, truncated: true }
    expect(linkStatus(link('src/nope.ts'), cut, known)).toBe('unchecked')
    expect(linkStatus(link('src/a.ts', 900), cut, known)).toBe('missing')
  })
})

describe('a check against the host', () => {
  test("a missing file, an anchor past the end, a folder: the tree is read once per head, each anchored file once; no file text is kept", async () => {
    const host = hostWith({ 'src/a.ts': lines(120), 'src/b.ts': 'b\n', 'docs/readme.md': '# Read me\n' })
    const env = { trees: new TreeCache() }
    const links = [link('src/a.ts'), link('src/a.ts', 10, 20), link('src/a.ts', 900), link('src/nope.ts'), link('docs'), link('src/b.ts', 1)]
    const first = await checkLinksAgainst(env, host, REF, REPO, links)
    expect([...first.statuses.values()]).toEqual(['ok', 'ok', 'missing', 'missing', 'ok', 'ok'])
    expect([host.count('getBranchHead'), host.count('readTreeListing'), host.count('readBlob')]).toEqual([1, 1, 2])
    // the same head: the cached tree and line counts, one call for the head
    await checkLinksAgainst(env, host, REF, REPO, links)
    expect([host.count('getBranchHead'), host.count('readTreeListing'), host.count('readBlob')]).toEqual([2, 1, 2])
    // a push: the new head's tree is read; the unchanged blobs' line counts stay known
    host.push('main', { 'src/nope.ts': 'now here\n' })
    const after = await checkLinksAgainst(env, host, REF, REPO, links)
    expect(after.commitSha).not.toBe(first.commitSha)
    expect(after.statuses.get('src/nope.ts')).toBe('ok')
    expect([host.count('readTreeListing'), host.count('readBlob')]).toEqual([2, 2])
    expect(JSON.stringify([...((env.trees as unknown as { lines: Map<string, number> }).lines.entries())])).not.toContain('line 1')
  })

  test('only the first 500 links are checked; a truncated tree leaves what it does not list unchecked', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 600; i++) files[`src/f${i}.ts`] = `${i}\n`
    const host = hostWith(files)
    const links = Array.from({ length: 501 }, (_, i) => link(`src/f${i}.ts`))
    const { statuses } = await checkLinksAgainst({ trees: new TreeCache() }, host, REF, REPO, links)
    expect(statuses.size).toBe(500)
    expect(statuses.has('src/f500.ts')).toBe(false)
    host.truncateTreesAt = 10
    const cut = await checkLinksAgainst({ trees: new TreeCache() }, host, REF, REPO, [link('src/f0.ts'), link('src/f599.ts'), link('src/none.ts')])
    // the listing holds the first 10 files (src/f0.ts to src/f9.ts)
    expect([...cut.statuses.values()]).toEqual(['ok', 'unchecked', 'unchecked'])
  })

  test('a branch that is gone, or a failing call, is thrown; the calls are counted by result', async () => {
    const host = hostWith({ 'a.ts': 'a\n' })
    const calls: string[] = []
    const env = { trees: new TreeCache(), metrics: { githubCalls: { inc: (l: { result: string }) => void calls.push(l.result) } } }
    host.failNext('readTreeListing', new GitHubRequestError('git.tree', 500, 'boom', true))
    await expect(checkLinksAgainst(env, host, REF, REPO, [link('a.ts')])).rejects.toBeInstanceOf(GitHubRequestError)
    await expect(checkLinksAgainst(env, host, REF, { ...REPO, defaultBranch: 'gone' }, [link('a.ts')])).rejects.toBeInstanceOf(GitHubNotFoundError)
    expect(calls).toEqual(['ok', 'error', 'ok'])
  })

  test('non-functional: 500 links on a cached 20,000-path tree in under 1 s', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 20_000; i++) files[`packages/p${i % 97}/src/mod${i % 31}/file${i}.ts`] = lines(1 + (i % 50))
    const host = hostWith(files)
    const env = { trees: new TreeCache() }
    const links = Array.from({ length: 500 }, (_, i) => (i % 5 === 0 ? link(`packages/p${i % 97}/src/mod${i % 31}/file${i}.ts`, 1) : link(i % 7 === 0 ? `src/gone${i}.ts` : `packages/p${i % 97}/src/mod${i % 31}/file${i}.ts`)))
    await checkLinksAgainst(env, host, REF, REPO, links) // the tree and the anchored files are read and cached
    const started = performance.now()
    const { statuses } = await checkLinksAgainst(env, host, REF, REPO, links)
    const ms = performance.now() - started
    console.log(`[link-check] 500 links on a cached 20,000-path tree: ${ms.toFixed(1)} ms (${cpus()[0]?.model ?? 'unknown cpu'}, ${cpus().length} cores)`)
    expect(statuses.size).toBe(500)
    expect(ms).toBeLessThan(1000)
  })
})

describe('what a failure records', () => {
  const now = 1_000_000
  test('suspended or removed installations and gone repositories stop; rate limits wait; 5xx and timeouts retry; 4xx stop', () => {
    expect(failureOf(new GitHubInstallationUnavailableError('suspended'), now)).toEqual({ error: 'installation_suspended', githubStatus: null, retry: 'no' })
    expect(failureOf(new GitHubInstallationUnavailableError('removed'), now)).toEqual({ error: 'installation_removed', githubStatus: null, retry: 'no' })
    expect(failureOf(new GitHubNotFoundError('git.tree', 404, 'x'), now)).toEqual({ error: 'repository_removed', githubStatus: 404, retry: 'no' })
    expect(failureOf(new GitHubRateLimitError('git.tree', 403, 'x', now + 60_000), now)).toEqual({ error: 'rate_limited', githubStatus: 403, retry: new Date(now + 60_000) })
    expect(failureOf(new GitHubRequestError('git.tree', 502, 'x', true), now)).toEqual({ error: 'github_unavailable', githubStatus: 502, retry: 'backoff' })
    expect(failureOf(new GitHubRequestError('git.tree', null, 'timeout', true), now)).toEqual({ error: 'github_unavailable', githubStatus: null, retry: 'backoff' })
    expect(failureOf(new GitHubRequestError('git.tree', 422, 'x', false), now)).toEqual({ error: 'github_unavailable', githubStatus: 422, retry: 'no' })
  })
})

describe('the path picker', () => {
  test('`billing inv` gives src/billing/invoice.ts first; a name that starts with the last word comes before a fuzzy match', () => {
    const files: Record<string, string> = {}
    for (const p of ['src/billing-invoice-legacy/x.ts', 'src/billing/invoice.test.ts', 'src/billing/invoice.ts', 'src/billing/invoices/list.ts', 'docs/billing/inventory.md', 'src/bill/inv.ts']) files[p] = 'x\n'
    for (let i = 0; i < 20_000; i++) files[`packages/p${i % 97}/src/mod${i % 31}/file${i}.ts`] = 'x\n'
    const host = hostWith(files)
    const tree = treeOf(REPO.id, 'c', { entries: [...host.trees.get(host.commits.get(host.branches.get('main')!)!.treeSha)!.values()], truncated: false })
    const cache = new TreeCache()
    cache.putTree(tree)
    const out = searchPaths(cache, tree, 'billing inv')
    expect(out.items.slice(0, 4)).toEqual([
      { path: 'src/billing/invoice.ts', type: 'file' },
      { path: 'src/billing/invoice.test.ts', type: 'file' },
      { path: 'src/billing/invoices', type: 'folder' },
      { path: 'docs/billing/inventory.md', type: 'file' },
    ])
    expect(out.items.map((i) => i.path)).toContain('src/billing-invoice-legacy/x.ts')
    expect(searchPaths(cache, tree, 'file').items).toHaveLength(50)
    // a whole file name finds the file of that name first, not another file of the folder it names
    expect(['invoice.test.ts', 'billing/invoice.ts'].map((q) => searchPaths(cache, tree, q).items[0]!.path)).toEqual(['src/billing/invoice.test.ts', 'src/billing/invoice.ts'])
    expect([pickerFit('src/billing/invoice.ts', ['billing', 'inv']), pickerFit('src/billing-invoice-legacy/x.ts', ['billing', 'inv']), pickerFit('docs/billing/inventory.md', ['billing', 'inv'])]).toEqual([3, 1, 3])
  })

  test('a file typed by its whole name comes before the other files of the folder with that name', () => {
    const cache = new TreeCache()
    const host = hostWith({ 'src/accounts/sessions.ts': 's', 'src/accounts/accounts.ts': 'a', 'src/a.ts': 'x' })
    const tree = treeOf(REPO.id, 'c', { entries: [...host.trees.get(host.commits.get(host.branches.get('main')!)!.treeSha)!.values()], truncated: false })
    cache.putTree(tree)
    expect(searchPaths(cache, tree, 'accounts.ts').items.map((i) => i.path)).toEqual(['src/accounts/accounts.ts', 'src/accounts/sessions.ts'])
  })

  test('a folder typed by its whole name comes before one that has a part of it', () => {
    const cache = new TreeCache()
    const host = hostWith({ 'gate/gate-core/src/web/Filter.java': 'f', 'gate/gate-web/gate-web.gradle': 'g', 'gate/gate-web/src/WebConfig.java': 'c' })
    const tree = treeOf(REPO.id, 'c', { entries: [...host.trees.get(host.commits.get(host.branches.get('main')!)!.treeSha)!.values()], truncated: false })
    cache.putTree(tree)
    for (const q of ['gate gate-web', 'gate-web']) expect(searchPaths(cache, tree, q).items[0]!.path).toBe('gate/gate-web')
  })
})
