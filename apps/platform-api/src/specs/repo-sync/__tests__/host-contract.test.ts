/**
 * RPO-3.2 (#971): what every Git host does alike (`GitHostClient`), on GitHub, GitLab, Azure DevOps, Bitbucket Cloud and
 * Bitbucket Data Center with the same cases: each over its fake and a real repository. What only one of them does is in its own test
 * (`export.test.ts`, `gitlab-host-client.test.ts`, `azure-host-client.test.ts`, `bitbucket-host-client.test.ts`).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FileContent } from '../../../../test/fakes/git-repository.ts'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest, type HostUnderTest } from '../../../../test/helpers/host-clients.ts'
import { refusalOf } from '../export.ts'
import { blobUpTo, gitBlobSha, GitHostBranchMovedError, type GitFileChange, type HistoryPage } from '../git-host.ts'
import { pathsOfPush } from '../push-files.ts'

setDefaultTimeout(60_000)

const NOWHERE = 'f'.repeat(40)
/** Paths that need care in an address. */
const ODD = 'docs/Rückgaben & Co/100% sicher #1?.md'
const BYTES = Uint8Array.from([0, 255, 13, 10, 128, 0, 7])

const FILES: Record<string, FileContent> = {
  'README.md': '# Shop\n',
  'src/app.ts': 'export {}\r\n',
  'src/refunds/refund.ts': 'export const refund = 1\n',
  'src/refunds/deep/er.ts': 'export const deeper = 1\n',
  'src/empty.txt': '',
  'assets/logo.png': BYTES,
  'bin/run': { executable: '#!/bin/sh\n' },
  'link.md': { link: 'README.md' },
  'vendor/lib': { submodule: '1'.repeat(40) },
  [ODD]: 'Ä\n',
}

for (const start of [githubUnderTest, gitlabUnderTest, azureUnderTest, bitbucketUnderTest, bitbucketServerUnderTest]) {
  describe(start.name.replace('UnderTest', ''), () => {
    let h: HostUnderTest
    let first = ''
    let branches = 0
    /** A branch of its own for a case, from the first commit. */
    const branch = (files: Record<string, FileContent> = {}): { name: string; sha: string } => {
      const name = `case/${++branches}`
      const sha = Object.keys(files).length > 0 ? h.git.write(name, files, { parent: first })! : first
      if (sha === first) h.git.setRef(`refs/heads/${name}`, first, null)
      return { name, sha }
    }
    const pathsOf = (entries: ReadonlyArray<{ path: string }>) => entries.map((e) => e.path).sort()
    /** One commit, and the branch at it, as an export does both. */
    const commit = async (name: string, parentSha: string, files: GitFileChange[], message = 'Export') => {
      const isNew = h.git.head(name) === null
      const parent = await h.host.getCommit(h.ref, parentSha)
      const { commitSha } = await h.host.createCommit(h.ref, { parentSha, baseTreeSha: parent!.treeSha, files, message, branch: name })
      if (isNew) await h.host.createBranch(h.ref, name, commitSha)
      else if ((await h.host.updateBranch(h.ref, name, commitSha)) === 'not_fast_forward') throw new GitHostBranchMovedError(name)
      return commitSha
    }

    beforeAll(async () => {
      h = await start()
      first = h.git.write('main', FILES, { message: 'The first files', at: new Date('2026-11-01T10:00:00Z') })!
    })
    afterAll(() => h.stop())

    test("a branch's head and a commit; null for a branch and a commit that are not there", async () => {
      const head = await h.host.getBranchHead(h.ref, 'main')
      expect(head?.commitSha).toBe(first)
      expect(await h.host.getCommit(h.ref, first)).toEqual(head)
      expect(await h.host.getBranchHead(h.ref, 'mai')).toBeNull()
      expect(await h.host.getBranchHead(h.ref, 'nexgile/specs/none')).toBeNull()
      expect(await h.host.getCommit(h.ref, NOWHERE)).toBeNull()
      // a name that is the start of another, and one with signs that need care in an address
      const name = 'main-2/ä&b#c%25+d'
      const sha = h.git.write(name, { 'a.md': 'a\n' }, { parent: first })
      expect((await h.host.getBranchHead(h.ref, name))?.commitSha).toBe(sha!)
      expect((await h.host.getBranchHead(h.ref, 'main'))?.commitSha).toBe(first)
    })

    test('RPO-10: what a release names: a branch, a tag of either kind, a commit; null for what is not there or is of another kind', async () => {
      const head = (await h.host.getBranchHead(h.ref, 'main'))!
      const at = (type: 'branch' | 'tag' | 'commit', name: string) => h.host.getReleaseCommit(h.ref, { type, name })
      h.git.tag('v5.0.3', first)
      h.git.tag('releases/v5&more#ü', first, 'The fifth release')
      // a branch and a tag of one name are two things
      const other = h.git.write('v5.0.3', { 'b.md': 'b\n' }, { parent: first })!
      h.git.tag('only-a-tag', other)
      expect(await at('branch', 'main')).toEqual(head)
      expect(await at('tag', 'v5.0.3')).toEqual(head)
      expect(await at('tag', 'releases/v5&more#ü')).toEqual(head)
      expect((await at('branch', 'v5.0.3'))?.commitSha).toBe(other)
      expect(await at('commit', first)).toEqual(head)
      expect(await at('branch', 'only-a-tag')).toBeNull()
      expect(await at('tag', 'main')).toBeNull()
      // a tag whose name only begins so
      expect(await at('tag', 'v5.0')).toBeNull()
      expect(await at('commit', NOWHERE)).toBeNull()
      expect(await at('commit', 'main')).toBeNull()
      // the beginning of an id: Azure DevOps finds a commit by its whole id only
      expect(await at('commit', first.slice(0, 10))).toEqual(h.name === 'Azure DevOps' ? null : head)
      expect(await at('commit', NOWHERE.slice(0, 10))).toBeNull()
    })

    test('the whole tree with kinds, modes and blobs; the folders asked for, one below another and one that is not there', async () => {
      const { treeSha } = (await h.host.getBranchHead(h.ref, 'main'))!
      const { entries, truncated } = await h.host.readTreeListing(h.ref, treeSha)
      expect(truncated).toBe(false)
      const by = new Map(entries.map((e) => [e.path, e]))
      expect(pathsOf(entries.filter((e) => e.type === 'blob'))).toEqual(Object.keys(FILES).filter((p) => p !== 'vendor/lib').sort())
      expect(pathsOf(entries.filter((e) => e.type === 'tree'))).toEqual(['assets', 'bin', 'docs', 'docs/Rückgaben & Co', 'src', 'src/refunds', 'src/refunds/deep', 'vendor'].sort())
      expect(by.get('src/app.ts')).toMatchObject({ mode: '100644', sha: gitBlobSha('export {}\r\n') })
      expect(by.get('src')!.mode).toBe('040000')
      expect(by.get('bin/run')!.mode).toBe('100755')
      expect(by.get('link.md')!.mode).toBe('120000')
      expect(by.get('vendor/lib')).toMatchObject({ mode: '160000', type: 'commit', sha: '1'.repeat(40) })
      expect(by.get(ODD)!.sha).toBe(gitBlobSha('Ä\n'))

      const roots = ['src/refunds/deep', 'src/refunds', 'docs', 'nowhere/at/all', 'README.md']
      const some = (await h.host.readTree(h.ref, treeSha, roots)).filter((e) => roots.some((r) => e.path.startsWith(`${r}/`)))
      expect(pathsOf(some.filter((e) => e.type === 'blob'))).toEqual([ODD, 'src/refunds/deep/er.ts', 'src/refunds/refund.ts'])
      expect(new Set(some.map((e) => e.path)).size).toBe(some.length)
    })

    test('single files beside the folders asked for: at the top, deep down, inside one of the folders, and one that is not there', async () => {
      const { treeSha } = (await h.host.getBranchHead(h.ref, 'main'))!
      const files = ['README.md', 'src/refunds/refund.ts', ODD, 'bin/run', 'src/nothing.ts', 'gone/away.md', 'link.md', 'src']
      const entries = await h.host.readTree(h.ref, treeSha, ['bin', 'nowhere'], files)
      const by = new Map(entries.map((e) => [e.path, e]))
      expect(new Set(entries.map((e) => e.path)).size).toBe(entries.length)
      expect(by.get('README.md')).toMatchObject({ type: 'blob', mode: '100644', sha: gitBlobSha('# Shop\n') })
      expect(by.get('src/refunds/refund.ts')!.sha).toBe(gitBlobSha('export const refund = 1\n'))
      expect(by.get(ODD)!.sha).toBe(gitBlobSha('Ä\n'))
      expect(by.get('bin/run')!.mode).toBe('100755')
      expect(by.get('link.md')!.mode).toBe('120000')
      expect(by.get('src')!.type).toBe('tree')
      expect(by.has('src/nothing.ts') || by.has('gone/away.md')).toBe(false)
    })

    test('the bytes of a blob as they are, and none that are over the limit', async () => {
      expect(await h.host.readBlob(h.ref, gitBlobSha(BYTES))).toEqual(BYTES)
      expect(await h.host.readBlob(h.ref, gitBlobSha(''))).toEqual(new Uint8Array())
      expect(await blobUpTo(h.host, h.ref, gitBlobSha(BYTES), 7)).toEqual(BYTES)
      expect(await blobUpTo(h.host, h.ref, gitBlobSha(BYTES), 6)).toBeNull()
    })

    test('a file at a commit, and nothing for a folder, a submodule, a path or a commit that is not there', async () => {
      const read = (path: string, max = 1_000_000, at = first) => h.host.readFileAt(h.ref, at, path, max)
      expect(await read(ODD)).toEqual({ sha: gitBlobSha('Ä\n'), bytes: new TextEncoder().encode('Ä\n') })
      expect((await read('assets/logo.png'))?.bytes).toEqual(BYTES)
      expect((await read('src/empty.txt'))?.bytes).toEqual(new Uint8Array())
      expect(await read('src/refunds')).toBeNull()
      expect(await read('vendor/lib')).toBeNull()
      expect(await read('src/none.ts')).toBeNull()
      expect(await read('README.md', 1_000_000, NOWHERE)).toBeNull()
      const { sha } = branch({ 'large.bin': new Uint8Array(3_000_000).fill(65), 'README.md': '# Changed\n' })
      expect((await read('large.bin', 1_000_000, sha))?.bytes).toBeNull()
      expect((await read('README.md', 1_000_000, sha))?.sha).toBe(gitBlobSha('# Changed\n'))
      expect((await read('README.md'))?.sha).toBe(gitBlobSha('# Shop\n'))
    })

    test('RPO-10: what is at one path of a commit, where a host tells it', async () => {
      if (!h.host.pathAt) return
      const at = (path: string, commit = first) => h.host.pathAt!(h.ref, commit, path)
      expect(await at(ODD)).toEqual({ path: ODD, mode: '100644', type: 'blob', sha: gitBlobSha('Ä\n'), size: 3 })
      expect(await at('src/refunds')).toMatchObject({ path: 'src/refunds', mode: '040000', type: 'tree' })
      expect(await at('vendor/lib')).toMatchObject({ mode: '160000', type: 'commit', sha: '1'.repeat(40) })
      expect(await at('link.md')).toMatchObject({ mode: '120000', type: 'blob' })
      for (const nothing of ['src/none.ts', 'src/refunds/none', 'none/at/all.ts']) expect(await at(nothing)).toBeNull()
      expect(await at('README.md', NOWHERE)).toBeNull()
    })

    test('RPO-14: the commits a commit came after, and the last one that two have in common', async () => {
      const { sha: made, name } = branch({ 'src/fix.ts': 'export const fix = 1\n' })
      const other = branch({ 'src/other.ts': 'export const other = 1\n' })
      const parents = (sha: string) => h.host.parentsOf!(h.ref, sha)
      const [root] = (await parents(first))!
      expect(await parents(root!)).toEqual([])
      expect(await parents(made)).toEqual([first])
      const merged = h.git.write(name, { 'src/other.ts': 'export const other = 1\n' }, { parent: made, merges: [other.sha] })!
      // the branch it is on comes first, the one that was merged after it
      expect(await parents(merged)).toEqual([made, other.sha])
      expect(await parents(NOWHERE)).toBeNull()

      expect(await h.host.mergeBaseOf!(h.ref, other.sha, made)).toBe(first)
      expect(await h.host.mergeBaseOf!(h.ref, other.sha, merged)).toBe(other.sha)
      expect(await h.host.mergeBaseOf!(h.ref, merged, first)).toBe(first)
      expect(await h.host.mergeBaseOf!(h.ref, NOWHERE, first)).toBeNull()
    })

    test('RPO-15: a history a page at a time, the newest first, with the time of each commit; the commits of a branch that was merged are in it', async () => {
      const at = (minute: number) => new Date(Date.UTC(2026, 10, 2, 0, minute))
      const { name } = branch()
      const side = h.git.write(`${name}-side`, { 'side.ts': '1\n' }, { parent: first, at: at(5) })!
      let last = first
      for (let i = 10; i < 120; i++) last = h.git.write(name, { 'src/n.ts': `${i}\n` }, { parent: last, at: at(i) })!
      const merged = h.git.write(name, { 'side.ts': '1\n' }, { parent: last, merges: [side], at: at(200) })!
      const all: Array<{ sha: string; at: Date }> = []
      let pages = 0
      for (let cursor: string | null = null; pages === 0 || cursor !== null; pages++) {
        const page: HistoryPage = (await h.host.historyPage!(h.ref, merged, cursor))!
        all.push(...page.commits)
        cursor = page.next
      }
      expect(pages).toBe(h.name.startsWith('Bitbucket') ? 1 : 2)
      expect(all.slice(0, 3)).toEqual([{ sha: merged, at: at(200) }, { sha: last, at: at(119) }, expect.objectContaining({ at: at(118) })])
      expect(all.map((c) => c.sha)).toContain(side)
      expect(new Set(all.map((c) => c.sha)).size).toBe(all.length)
      expect(all.map((c) => c.sha).indexOf(first)).toBe(112)
      expect((await h.host.historyPage!(h.ref, first, null))!.commits[0]!.sha).toBe(first)
      expect(await h.host.historyPage!(h.ref, NOWHERE, null)).toBeNull()
    })

    test('a comparison from the common commit: what came, changed, went and moved, and how the two commits are related', async () => {
      const text = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
      const base = branch({ 'src/long.ts': text, 'src/gone.ts': 'gone\n' })
      const other = h.git.write(base.name, { 'only/here.ts': 'x\n' })!
      const head = h.git.write(`${base.name}-b`, { 'src/long.ts': null, 'lib/long name.ts': `${text}\nmore`, 'src/gone.ts': null, 'src/app.ts': 'export const app = 1\n', [`${ODD}.new`]: 'new\n' }, { parent: base.sha })!
      const c = (await h.host.compareCommits!(h.ref, base.sha, head))!
      expect(c).toMatchObject({ status: 'ahead', truncated: false, totalCommits: 1 })
      expect(c.files.map((f) => [f.status, f.path, f.previousPath]).sort()).toEqual(
        [
          ['added', `${ODD}.new`, null],
          ['modified', 'src/app.ts', null],
          ['removed', 'src/gone.ts', null],
          ['renamed', 'lib/long name.ts', 'src/long.ts'],
        ].sort(),
      )
      const diverged = (await h.host.compareCommits!(h.ref, other, head))!
      expect(diverged.status).toBe('diverged')
      expect(diverged.files.map((f) => f.path)).not.toContain('only/here.ts')
      expect((await h.host.compareCommits!(h.ref, head, base.sha))!).toMatchObject({ status: 'behind', files: [] })
      expect((await h.host.compareCommits!(h.ref, head, head))!).toMatchObject({ status: 'identical', files: [] })
      expect(await h.host.compareCommits!(h.ref, NOWHERE, head)).toBeNull()
      expect(await h.host.compareCommits!(h.ref, head, NOWHERE)).toBeNull()
    })

    test('every path a push changed: a rename is its two paths, and a forced push counts what it dropped too', async () => {
      const base = branch({ 'src/gone.ts': 'gone\n', 'src/old name.ts': 'the same\n' })
      const other = h.git.write(base.name, { 'only/here.ts': 'x\n' })!
      const head = h.git.write(`${base.name}-b`, { 'src/gone.ts': null, 'src/old name.ts': null, 'src/new name.ts': 'the same\n', 'src/app.ts': 'export const app = 1\n', [`${ODD}.new`]: 'new\n' }, { parent: base.sha })!
      const moved = [`${ODD}.new`, 'src/app.ts', 'src/gone.ts', 'src/new name.ts', 'src/old name.ts']
      const paths = async (from: string, to: string) => (await pathsOfPush(h.host, h.ref, from, to))?.sort() ?? null
      // GitHub compares from the common commit only and lists the files in its event: it is not asked
      if (!h.host.changedPaths && !h.host.changedFiles) return expect(await paths(base.sha, head)).toBeNull()
      expect(await paths(base.sha, head)).toEqual([...moved].sort())
      expect(await paths(head, base.sha)).toEqual([...moved].sort())
      expect(await paths(other, head)).toEqual([...moved, 'only/here.ts'].sort())
      expect(await paths(head, head)).toEqual([])
      expect([await paths(NOWHERE, head), await paths(head, NOWHERE)]).toEqual([null, null])
    })

    test('when a file or a folder changed last, on a branch and at a commit', async () => {
      const { name } = branch()
      const at = new Date('2026-12-02T08:30:00Z')
      const sha = h.git.write(name, { 'src/refunds/refund.ts': 'export const refund = 2\n' }, { at })!
      expect(await h.host.lastChangeOf!(h.ref, name, 'src/refunds')).toEqual({ commitSha: sha, at })
      expect(await h.host.lastChangeOf!(h.ref, first, 'src/refunds/refund.ts')).toEqual({ commitSha: first, at: new Date('2026-11-01T10:00:00Z') })
      expect(await h.host.lastChangeOf!(h.ref, name, 'src/none')).toBeNull()
      // the commit that took the folder away, also when others came after it
      const gone = h.git.write(name, { 'src/refunds': null })!
      h.git.write(name, { 'beside.md': 'x\n' })
      expect((await h.host.lastChangeOf!(h.ref, name, 'src/refunds'))?.commitSha).toBe(gone)
    })

    test('one commit makes a branch, the next one goes on it: new and changed files, text and bytes, everything else as it was', async () => {
      const name = 'nexgile/specs/SHOP-1'
      const one = await commit(name, first, [{ path: ODD, content: 'Ö\n' }, { path: '.nexgile/specs/a b/design.md', content: '# Design\r\n' }, { path: '.nexgile/specs/a b/x.png', content: BYTES }], 'Export of SHOP\n\nTwo lines.')
      expect(h.git.head(name)).toBe(one)
      expect(h.git.commit(one)).toMatchObject({ parents: [first] })
      expect(h.git.commit(one)!.message.trim()).toBe('Export of SHOP\n\nTwo lines.')
      expect(h.git.changes(first, one).map((c) => [c.status, c.path])).toEqual([['A', '.nexgile/specs/a b/design.md'], ['A', '.nexgile/specs/a b/x.png'], ['M', ODD]])
      expect(new Uint8Array(h.git.blob(h.git.entry(one, '.nexgile/specs/a b/x.png')!.sha))).toEqual(BYTES)
      expect(h.git.blob(h.git.entry(one, '.nexgile/specs/a b/design.md')!.sha).toString()).toBe('# Design\r\n')
      const two = await commit(name, one, [{ path: '.nexgile/specs/a b/design.md', content: '# Design 2\n' }])
      expect(h.git.commit(two)!.parents).toEqual([one])
      expect(h.git.head(name)).toBe(two)
    })

    test('a commit changes a file that stands beside its folders, and adds one there', async () => {
      const { name, sha } = branch({ '.nexgile/specs/a/design.md': '# One\n', 'docs/architecture/ledger.md': '# Ledger\n', 'LEDGER.md': '# Top\n' })
      const parent = await h.host.getCommit(h.ref, sha)
      const files = [{ path: '.nexgile/specs/a/design.md', content: '# Two\n' }, { path: 'docs/architecture/ledger.md', content: '# Ledger 2\n' }, { path: 'docs/architecture/new.md', content: '# New\n' }, { path: 'LEDGER.md', content: '# Top 2\n' }]
      const { commitSha } = await h.host.createCommit(h.ref, { parentSha: sha, baseTreeSha: parent!.treeSha, files, message: 'Export', branch: name, roots: ['.nexgile/specs', '.nexgile/steering'] })
      expect(await h.host.updateBranch(h.ref, name, commitSha)).toBe('updated')
      expect(h.git.changes(sha, commitSha).map((c) => [c.status, c.path]).sort()).toEqual([['A', 'docs/architecture/new.md'], ['M', '.nexgile/specs/a/design.md'], ['M', 'LEDGER.md'], ['M', 'docs/architecture/ledger.md']])
    })

    test('STU-11: a commit takes files away beside new and changed ones, and a folder without a file goes', async () => {
      const { name, sha } = branch({ 'pack/one.yaml': 'one\n', 'pack/two.yaml': 'two\n', 'pack/deep/er/three.yaml': 'three\n', 'pack/run': { executable: 'run\n' }, 'packs/one.yaml': 'beside\n' })
      const parent = await h.host.getCommit(h.ref, sha)
      const make = async (from: string, tree: string, c: { files: GitFileChange[]; deleted: string[] }) => {
        const made = await h.host.createCommit(h.ref, { parentSha: from, baseTreeSha: tree, ...c, message: 'Version 2', branch: name, roots: ['pack'] })
        expect(await h.host.updateBranch(h.ref, name, made.commitSha)).toBe('updated')
        return made.commitSha
      }
      const one = await make(sha, parent!.treeSha, { files: [{ path: 'pack/one.yaml', content: 'one 2\n' }, { path: 'pack/deep/four.yaml', content: 'four\n' }], deleted: ['pack/two.yaml', 'pack/deep/er/three.yaml', ODD] })
      expect(h.git.head(name)).toBe(one)
      expect(h.git.commit(one)!.parents).toEqual([sha])
      expect(h.git.changes(sha, one).map((c) => [c.status, c.path]).sort()).toEqual([['A', 'pack/deep/four.yaml'], ['D', ODD], ['D', 'pack/deep/er/three.yaml'], ['D', 'pack/two.yaml'], ['M', 'pack/one.yaml']].sort())
      const { treeSha } = (await h.host.getCommit(h.ref, one))!
      const after = await h.host.readTreeListing(h.ref, treeSha, ['pack', 'docs'])
      expect(pathsOf(after.entries.filter((e) => e.path.startsWith('pack/') || e.path.startsWith('docs')))).toEqual(['pack/deep', 'pack/deep/four.yaml', 'pack/one.yaml', 'pack/run'])
      // only taking away, down to the last file: the folder is gone, and what is beside it is there
      const two = await make(one, treeSha, { files: [], deleted: ['pack/one.yaml', 'pack/run', 'pack/deep/four.yaml'] })
      expect(h.git.entry(two, 'pack')).toBeNull()
      expect(h.git.entry(two, 'packs/one.yaml')).not.toBeNull()
      expect(h.git.changes(one, two).map((c) => c.status)).toEqual(['D', 'D', 'D'])
    })

    test('STU-11: what a commit says and who wrote it', async () => {
      const { name } = branch()
      const sha = h.git.write(name, { 'a.md': 'a\n' }, { message: 'Rückgaben up to 200\n\nauthor nobody <x> 1 +0000\nSecond line', author: { name: 'Zoë Ö. Person', email: 'zoe@example.test' } })!
      expect(await h.host.textOfCommit!(h.ref, sha)).toEqual({ message: 'Rückgaben up to 200\n\nauthor nobody <x> 1 +0000\nSecond line', author: 'Zoë Ö. Person' })
      expect(await h.host.textOfCommit!(h.ref, NOWHERE)).toBeNull()
      expect(() => h.host.textOfCommit!(h.ref, 'main')).toThrow()
    })

    test('a branch that moved is not overwritten, and one that somebody made meanwhile is not taken', async () => {
      const mine = branch()
      const theirs = h.git.write(mine.name, { 'theirs.md': 'theirs\n' })
      await expect(commit(mine.name, mine.sha, [{ path: 'mine.md', content: 'mine\n' }])).rejects.toBeInstanceOf(GitHostBranchMovedError)
      expect(h.git.head(mine.name)).toBe(theirs)
      await expect(h.host.createBranch(h.ref, mine.name, first)).rejects.toBeInstanceOf(Error)
      expect(h.git.head(mine.name)).toBe(theirs)
    })

    test('a pull request is opened, found by its branches and gets another text', async () => {
      const { name, sha } = branch({ 'spec.md': 'a spec\n' })
      expect(await h.host.findOpenPullRequest(h.ref, name, 'main')).toBeNull()
      const opened = await h.host.openPullRequest(h.ref, { head: name, base: 'main', title: 'Specs of SHOP: Rückgaben & <b>', body: 'First\n\n- a list' })
      expect(opened.url).toMatch(h.pullRequestUrl)
      expect(await h.host.findOpenPullRequest(h.ref, name, 'main')).toEqual(opened)
      expect(await h.host.findOpenPullRequest(h.ref, `${name}-other`, 'main')).toBeNull()
      expect(await h.pullRequest(opened.number)).toEqual({ title: 'Specs of SHOP: Rückgaben & <b>', body: 'First\n\n- a list', head: name, base: 'main' })
      await h.host.updatePullRequestBody(h.ref, opened.number, 'Second')
      expect((await h.pullRequest(opened.number)).body).toBe('Second')
      // STU-11: how far it is; null for one that is not there
      expect(await h.host.readPullRequest!(h.ref, opened.number)).toEqual({ state: 'open', branch: name, headSha: sha, mergeCommitSha: null, body: 'Second' })
      const next = h.git.write(name, { 'spec.md': 'another spec\n' })!
      expect(await h.host.readPullRequest!(h.ref, opened.number)).toMatchObject({ headSha: next })
      expect(await h.host.readPullRequest!(h.ref, 99_999)).toBeNull()
      // BLD-9: closed without a merge, and the branch is still there
      expect(await h.host.closePullRequest(h.ref, opened.number)).toBeUndefined()
      expect(await h.host.readPullRequest!(h.ref, opened.number)).toEqual({ state: 'closed', branch: name, headSha: next, mergeCommitSha: null, body: 'Second' })
      expect(await h.host.findOpenPullRequest(h.ref, name, 'main')).toBeNull()
      expect(await h.host.getBranchHead(h.ref, name)).toMatchObject({ commitSha: next })
    })

    test('STU-11: the repository itself can be read', async () => {
      expect(await h.host.assertReadable!(h.ref)).toBeUndefined()
    })
  })
}

test('STU-11: a repository on GitHub that is gone is said as on the other hosts, and is no refusal', async () => {
  const h = await githubUnderTest()
  try {
    const err = await h.host.assertReadable!({ ...h.ref, name: 'not-there' }).then(() => null, (e: unknown) => e)
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'repository_not_there', provider: 'github', githubStatus: 404 } })
  } finally {
    await h.stop()
  }
})
