/** RPO-4 (#973): the diff of a whole comparison, as Git writes it, taken apart into its files (diff-text.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeGitRepository, type FileContent } from '../../../../test/fakes/git-repository.ts'
import { patchesOf } from '../diff-text.ts'
import { unifiedDiff } from '../unified-diff.ts'

const root = mkdtempSync(join(tmpdir(), 'diff-text-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('a diff of several files', () => {
  test('each file has its hunks, whatever its name and its lines look like', () => {
    const git = new FakeGitRepository(join(root, 'a'))
    const lines = (n: number, change = -1) => `${Array.from({ length: n }, (_, i) => (i === change ? 'changed' : `line ${i}`)).join('\n')}\n`
    const before: Record<string, FileContent> = {
      'plain.ts': lines(30),
      'with space.md': 'a\n',
      'Rückgaben/"quoted"\ttab.md': 'ä\n',
      'moved.ts': lines(20),
      'gone.sql': '-- a comment\n-- another\n--- three\n',
      'image.png': Uint8Array.from([0, 1, 2]),
      'no-end.txt': 'one\ntwo',
      'run.sh': 'echo\n',
    }
    const from = git.write('main', before)!
    const after: Record<string, FileContent> = {
      'plain.ts': lines(30, 2).replace('line 25', 'also changed'),
      'with space.md': 'b\n',
      'Rückgaben/"quoted"\ttab.md': 'ö\n',
      'moved.ts': null,
      'other/moved.ts': lines(20, 5),
      'gone.sql': null,
      'image.png': Uint8Array.from([0, 1, 3]),
      'no-end.txt': 'one\nthree',
      'run.sh': { executable: 'echo\n' },
      'new.md': '+++ b/new.md\n@@ -1 +1 @@\n--- a/x\n',
      'empty.md': '',
    }
    const to = git.write('main', after)!
    const patches = patchesOf(git.diff(from, to))
    expect([...patches.keys()].sort()).toEqual(['Rückgaben/"quoted"\ttab.md', 'gone.sql', 'new.md', 'no-end.txt', 'other/moved.ts', 'plain.ts', 'with space.md'].sort())
    expect(patches.get('with space.md')).toBe('@@ -1 +1 @@\n-a\n+b')
    expect(patches.get('gone.sql')).toBe('@@ -1,3 +0,0 @@\n--- a comment\n--- another\n---- three')
    expect(patches.get('new.md')).toBe('@@ -0,0 +1,3 @@\n++++ b/new.md\n+@@ -1 +1 @@\n+--- a/x')
    expect(patches.get('no-end.txt')).toBe('@@ -1,2 +1,2 @@\n one\n-two\n\\ No newline at end of file\n+three\n\\ No newline at end of file')
    expect(patches.get('plain.ts')!.match(/^@@ /gm)).toHaveLength(2)
    // the same as the one made here for a host that gives none, but for the line that Git repeats after the numbers
    const made = unifiedDiff(Buffer.from(before['plain.ts'] as string), Buffer.from(after['plain.ts'] as string))!
    expect(patches.get('plain.ts')!.replace(/^(@@ .+ @@).*$/gm, '$1')).toBe(made.patch)
  })

  test('nothing for an empty text and one that is no diff; one that ends early gives what is there', () => {
    expect(patchesOf('').size).toBe(0)
    expect(patchesOf('<html>--- a\n+++ b\n').size).toBe(0)
    expect(patchesOf('--- a/x\n+++ b/x\n@@ -1,9 +1,9 @@\n a\n-b').get('x')).toBe('@@ -1,9 +1,9 @@\n a\n-b')
    // hunks without an end cannot hold it up
    expect(patchesOf(`--- a/x\n+++ b/x\n@@ -1,99999999 +1,1 @@\n${'-x\n'.repeat(50_000)}`).size).toBe(1)
  })
})
