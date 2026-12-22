/** RPO-2.1: the kept lists' stored form, a list made from a comparison, and what a failure is recorded as; no database. */
import { describe, expect, test } from 'bun:test'
import { GitLabAccessError, GitLabHostRequestError, GitLabScopeError } from '../../repo-sync/gitlab-host-client.ts'
import type { GitTreeEntry } from '../../repo-sync/git-host.ts'
import { treeOf } from '../tree-cache.ts'
import { applyChanges, knownBlob, packEntries, treeErrorCode, unpackEntries } from '../tree-store.ts'
import { PagedHost } from './paged-host.ts'

const sha = (c: string) => c.repeat(40)
const blob = (path: string, id = 'a', mode = '100644'): GitTreeEntry => ({ path, mode, type: 'blob', sha: id === '' ? '' : sha(id) })
const folder = (path: string): GitTreeEntry => ({ path, mode: '040000', type: 'tree', sha: sha('f') })

describe('the stored form', () => {
  test('any path comes back as it was: spaces, line ends, other scripts, a leading blank; links, programs and submodules by their mode', () => {
    const entries: GitTreeEntry[] = [
      folder('src'),
      blob('src/a b.ts'),
      blob('src/ leading.ts', 'b'),
      blob('src/line\nend.ts', 'c'),
      blob('src/日本語/ü.ts', 'd', '100755'),
      blob('link', 'e', '120000'),
      { path: 'vendor/lib', mode: '160000', type: 'commit', sha: sha('1') },
      blob('unknown.ts', ''),
    ]
    expect(unpackEntries(packEntries(entries))).toEqual(entries)
  })

  test('what several saves wrote is read as one list; nothing at all is an empty one', () => {
    const parts = [[blob('a')], [blob('b'), folder('c')], [blob('c/d')]]
    expect(unpackEntries(Buffer.concat(parts.map(packEntries)))).toEqual(parts.flat())
    expect(unpackEntries(new Uint8Array())).toEqual([])
    expect(unpackEntries(packEntries([]))).toEqual([])
  })
})

describe('a list from a comparison', () => {
  const before = [folder('src'), folder('src/old'), folder('docs'), blob('src/a.ts'), blob('src/old/only.ts'), blob('docs/x.md'), blob('README.md')]
  const tree = (entries: GitTreeEntry[]) => treeOf('r', sha('9'), { entries, truncated: false })

  test('added, changed and removed files; a folder goes with its last file and stays while another is in it', () => {
    const after = tree(applyChanges(before, [{ path: 'src/old/only.ts', mode: null }, { path: 'docs/x.md', mode: null }, { path: 'docs/y.md', mode: '100644' }, { path: 'src/a.ts', mode: '100755' }, { path: 'new/deep/b.ts', mode: '100644' }]))
    expect([...after.files.keys()].sort()).toEqual(['README.md', 'docs/y.md', 'new/deep/b.ts', 'src/a.ts'])
    expect([...after.folders].sort()).toEqual(['docs', 'new', 'new/deep', 'src'])
    // the comparison names no blob: unknown, never the one from before
    expect(after.files.get('src/a.ts')).toEqual({ sha: '', size: null, type: 'blob' })
    expect(after.files.get('README.md')!.sha).toBe(sha('a'))
  })

  test('a file that becomes a folder, and back', () => {
    const there = applyChanges([blob('a')], [{ path: 'a', mode: null }, { path: 'a/b.ts', mode: '100644' }])
    expect([...tree(there).files.keys()]).toEqual(['a/b.ts'])
    expect([...tree(there).folders]).toEqual(['a'])
    const back = tree(applyChanges(there, [{ path: 'a/b.ts', mode: null }, { path: 'a', mode: '120000' }]))
    expect([...back.files]).toEqual([['a', { sha: '', size: null, type: 'blob', link: true }]])
    expect(back.folders.size).toBe(0)
  })

  test('nothing changed: the same list', () => {
    expect(applyChanges(before, []).map((e) => e.path).sort()).toEqual(before.map((e) => e.path).sort())
  })
})

test('a blob nobody knew is asked for once, and only then', async () => {
  const host = new PagedHost()
  const commit = host.commit(new Map([['a.ts', 'one\n'], ['b.ts', 'two\n']]))
  const ref = { orgId: 'o', repositoryId: 'r', owner: 'x', name: 'y' }
  const tree = treeOf('r', commit, { entries: [blob('a.ts', ''), blob('b.ts', 'b'), blob('gone.ts', '')], truncated: false })
  expect(await knownBlob(host.client(), ref, tree, 'a.ts')).toMatchObject({ size: 4 })
  expect(await knownBlob(host.client(), ref, tree, 'a.ts')).toMatchObject({ size: 4 })
  expect(await knownBlob(host.client(), ref, tree, 'b.ts')).toMatchObject({ sha: sha('b') })
  expect(await knownBlob(host.client(), ref, tree, 'none.ts')).toBeNull()
  expect(await knownBlob(host.client(), ref, tree, 'gone.ts')).toMatchObject({ sha: '' })
  expect(host.blobs).toEqual(['a.ts', 'gone.ts'])
})

test('what is recorded for a list that cannot be read', () => {
  expect(treeErrorCode(new GitLabHostRequestError('tree.list', 404, 'x', false))).toBe('repository_removed')
  expect(treeErrorCode(new GitLabAccessError('token_refused'))).toBe('access_refused')
  expect(treeErrorCode(new GitLabScopeError('tree.list', 'read_api'))).toBe('missing_scope')
  expect(treeErrorCode(new GitLabHostRequestError('tree.list', 500, 'x', true))).toBe('host_unavailable')
  expect(treeErrorCode(new Error('something else'))).toBe('host_unavailable')
})
