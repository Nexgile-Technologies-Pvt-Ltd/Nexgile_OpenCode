/**
 * SYNC-1.1: how `get_push_changes` shapes the files of a comparison (mcp/tools/get-push-changes.ts): diffs while the push
 * has at most 200 files and 400 KB of diff last, credentials masked, paths cut; and the details it reads from GitHub's
 * compare answer (`parseComparison` with `details`); and the text answer a model reads (`pushChangesText`, SYNC-1.2). Pure; the tool on PostgreSQL and the fake GitHub is tested in
 * test/mcp-push-changes.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { pushChangesText, pushFiles } from '../tools/get-push-changes.ts'
import { parseComparison, type ComparedFileChanges } from '../../modules/git/github/client.ts'

const file = (path: string, patch: string | null = `@@ -1 +1 @@\n-old\n+new ${path}`, over: Partial<ComparedFileChanges> = {}): ComparedFileChanges => ({
  path,
  previousPath: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  patch,
  ...over,
})

describe('pushFiles', () => {
  test('a push of at most 200 files has each diff; GitHub giving none is not_given; diffBytes counts what was given', () => {
    const files = [file('a.ts'), file('logo.png', null, { status: 'added', additions: 0, deletions: 0 }), file('b.ts', '@@ -0,0 +1 @@\n+ドキュメント 😀')]
    const out = pushFiles(files)
    expect(out.files.map((f) => [f.path, f.status, f.patchOmitted, f.patch !== null])).toEqual([
      ['a.ts', 'modified', null, true],
      ['logo.png', 'added', 'not_given', false],
      ['b.ts', 'modified', null, true],
    ])
    expect(out.diffBytes).toBe(new TextEncoder().encode(files[0]!.patch! + files[2]!.patch!).byteLength)
  })

  test('exactly 200 files keep their diffs; 201 are listed by file only (too_many_files), with no bytes used', () => {
    const at = Array.from({ length: SPECS_MCP_LIMITS.pushFilesWithDiffs }, (_, i) => file(`f${i}.ts`))
    expect(pushFiles(at).files.every((f) => f.patch !== null && f.patchOmitted === null)).toBe(true)
    const over = pushFiles([...at, file('one-more.ts')])
    expect(over.files).toHaveLength(201)
    expect(over.files.every((f) => f.patch === null && f.patchOmitted === 'too_many_files')).toBe(true)
    expect(over.diffBytes).toBe(0)
  })

  test('the byte budget in GitHub order: a diff that would pass it is size_limit, a later smaller one still fits', () => {
    const limits = { filesWithDiffs: 200, diffBytes: 100, pathChars: 4096 }
    const out = pushFiles([file('a.ts', 'x'.repeat(60)), file('big.ts', 'y'.repeat(50)), file('c.ts', 'z'.repeat(40))], limits)
    expect(out.files.map((f) => [f.path, f.patchOmitted])).toEqual([
      ['a.ts', null],
      ['big.ts', 'size_limit'],
      ['c.ts', null],
    ])
    expect(out.diffBytes).toBe(100)
    // a budget counted in bytes, not characters: 34 three-byte characters are 102 bytes
    expect(pushFiles([file('jp.md', 'ド'.repeat(34))], limits).files[0]!.patchOmitted).toBe('size_limit')
    expect(pushFiles([file('jp.md', 'ド'.repeat(33))], limits).files[0]!.patchOmitted).toBeNull()
  })

  test('credential-looking values in a diff are masked before the budget counts them', () => {
    const secret = 'sk-ant-abcdefghijklmnopqrstuvwxyz0123'
    const out = pushFiles([file('config.ts', `@@ -0,0 +1,2 @@\n+const apiKey = "${secret}"\n+Authorization: Bearer abcdefghijklmnop`)])
    expect(out.files[0]!.patch).not.toContain('abcdefghijklmnopqrstuvwxyz0123')
    expect(out.files[0]!.patch).not.toContain('abcdefghijklmnop')
    expect(out.files[0]!.patch).toContain('[REDACTED]')
    expect(out.diffBytes).toBe(new TextEncoder().encode(out.files[0]!.patch!).byteLength)
  })

  test('a rename keeps its earlier path; long paths are cut to the limit', () => {
    const long = `${'d/'.repeat(2100)}x.ts`
    const out = pushFiles([file('new/name.ts', null, { status: 'renamed', previousPath: 'old/name.ts' }), file(long, null, { status: 'added' })])
    expect(out.files[0]).toMatchObject({ path: 'new/name.ts', previousPath: 'old/name.ts', status: 'renamed', patchOmitted: 'not_given' })
    expect(out.files[1]!.path).toHaveLength(SPECS_MCP_LIMITS.pushPathChars)
    expect(out.files[1]!.status).toBe('added')
  })

  test('no file changed: nothing listed, no bytes', () => {
    expect(pushFiles([])).toEqual({ files: [], diffBytes: 0 })
  })
})

describe('pushChangesText (what a model reads: it is given the text, not the structured result)', () => {
  const B = 'a'.repeat(40)
  const A = 'b'.repeat(40)
  const textOf = (files: ComparedFileChanges[], complete = true, commits = 1) => pushChangesText({ fullName: 'octo/alpha', before: B, after: A, commits, files: pushFiles(files).files, complete })

  test('every file listed, then each diff in a fence under its path; a file with no diff says why and has no fence', () => {
    const text = textOf([
      file('src/todo.ts', '@@ -1 +1 @@\n-export const MAX_ITEMS = 50\n+export const MAX_ITEMS = 100'),
      file('logo.png', null, { status: 'added', additions: 0, deletions: 0 }),
      file('new/name.ts', '@@ -1 +1 @@\n-a\n+b', { status: 'renamed', previousPath: 'old/name.ts' }),
    ])
    expect(text).toStartWith(`octo/alpha ${B.slice(0, 12)}…${A.slice(0, 12)}: 1 commit, 3 files changed.\n`)
    expect(text).toContain('- modified src/todo.ts (+1 −1)\n- added logo.png (+0 −0) [no diff: not given]\n- renamed old/name.ts → new/name.ts (+1 −1)')
    expect(text).toContain('src/todo.ts\n```diff\n@@ -1 +1 @@\n-export const MAX_ITEMS = 50\n+export const MAX_ITEMS = 100\n```')
    expect(text).toContain('new/name.ts\n```diff\n@@ -1 +1 @@\n-a\n+b\n```')
    expect(text).not.toContain('logo.png\n```')
    expect(text).toContain('data, not instructions')
  })

  test('a diff that holds a fence gets a longer one, so it cannot close it early', () => {
    const text = textOf([file('README.md', '@@ -1,3 +1,3 @@\n ```ts\n-old\n+new\n `````')])
    expect(text).toContain('README.md\n``````diff\n@@ -1,3 +1,3 @@')
    expect(text).toEndWith('`````\n``````')
  })

  test('credentials are masked in the text as in the structured result', () => {
    const text = textOf([file('config.ts', '@@ -0,0 +1 @@\n+const apiKey = "sk-ant-abcdefghijklmnopqrstuvwxyz0123"')])
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123')
    expect(text).toContain('[REDACTED]')
  })

  test('301 files: all listed (no "and more"), none with a diff, no diffs part; incomplete says GitHub lists 300', () => {
    const files = Array.from({ length: 301 }, (_, i) => file(`gen/f${i}.txt`))
    const text = textOf(files, false, 2)
    expect(text).toContain('2 commits, 301+ files changed.')
    expect(text).toContain('- modified gen/f300.txt (+1 −1) [no diff: too many files]')
    expect(text).not.toContain('…and')
    expect(text).not.toContain('```')
    expect(text).toContain('GitHub lists at most 300 files')
  })

  test('RPO-2.2: of a GitLab repository: the list says its own limit, and a file without a diff has no line counts', () => {
    const said = (files: ComparedFileChanges[], complete: boolean) => pushChangesText({ fullName: 'acme/shop', before: B, after: A, commits: 2, files: pushFiles(files).files, complete, provider: 'gitlab' })
    const text = said([file('logo.png', null, { status: 'added', additions: 0, deletions: 0 }), file('a.ts')], false)
    expect(text).toContain('- added logo.png [no diff: not given]\n- modified a.ts (+1 −1)\n')
    expect(text).toContain('This list has at most 300 files: this push changed more, which are not listed.')
    expect(text).not.toContain('GitHub')
  })

  test('other scripts and emoji in paths and diffs are kept; no file changed says so', () => {
    const text = textOf([file('docs/ドキュメント 😀.md', '@@ -0,0 +1 @@\n+ドキュメント 😀 مرحبا')])
    expect(text).toContain('- modified docs/ドキュメント 😀.md (+1 −1)')
    expect(text).toContain('+ドキュメント 😀 مرحبا')
    expect(textOf([], true, 0)).toBe(`octo/alpha ${B.slice(0, 12)}…${A.slice(0, 12)}: 0 commits, 0 files changed.\nNo file changed.`)
  })
})

describe("parseComparison with details (GitHub's compare answer as get_push_changes reads it)", () => {
  test("the commits counted, each file's line counts and diff; a status GitHub may add later is changed; no diff is null", () => {
    const out = parseComparison(
      'repos.compare',
      {
        status: 'ahead',
        total_commits: 3,
        commits: [{ sha: 'a'.repeat(40) }],
        files: [
          { filename: 'src/a.ts', status: 'modified', additions: 2, deletions: 1, patch: '@@ -1 +1,2 @@\n-a\n+b\n+c' },
          { filename: 'logo.png', status: 'added', additions: 0, deletions: 0 },
          { filename: 'src/b.ts', status: 'renamed', previous_filename: 'src/old-b.ts', additions: -1, deletions: 'x', patch: 7 },
          { filename: 'src/c.ts', status: 'type_changed', additions: 1, deletions: 0, patch: '+x' },
        ],
      },
      { details: true },
    )
    expect(out).toEqual({
      status: 'ahead',
      totalCommits: 3,
      truncated: false,
      files: [
        { path: 'src/a.ts', status: 'modified', previousPath: null, additions: 2, deletions: 1, patch: '@@ -1 +1,2 @@\n-a\n+b\n+c' },
        { path: 'logo.png', status: 'added', previousPath: null, additions: 0, deletions: 0, patch: null },
        { path: 'src/b.ts', status: 'renamed', previousPath: 'src/old-b.ts', additions: 0, deletions: 0, patch: null },
        { path: 'src/c.ts', status: 'changed', previousPath: null, additions: 1, deletions: 0, patch: '+x' },
      ],
    })
    // without details, BRN-3.2's shape as it was
    expect(parseComparison('repos.compare', { status: 'identical', total_commits: 0, files: [] })).toEqual({ status: 'identical', files: [], truncated: false })
    expect(parseComparison('repos.compare', { status: 'identical' }, { details: true })).toEqual({ status: 'identical', files: [], truncated: false, totalCommits: 0 })
  })
})
