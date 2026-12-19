/**
 * SYNC-1.1: how `get_push_changes` shapes the files of a comparison (mcp/tools/get-push-changes.ts): diffs while the push
 * has at most 200 files and 400 KB of diff last, credentials masked, paths cut; and the details it reads from GitHub's
 * compare answer (`parseComparison` with `details`). Pure; the tool on PostgreSQL and the fake GitHub is tested in
 * test/mcp-push-changes.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { pushFiles } from '../tools/get-push-changes.ts'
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
