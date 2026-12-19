import { describe, expect, test } from 'bun:test'
import { ALWAYS_SKIPPED_DIRS, INDEXED_FILE_MAX_BYTES, isIndexedPath } from '../file-rules.ts'
import { DEFAULT_WALK_LIMITS, isIndexableFileName } from '../walker.ts'

describe('isIndexedPath (BRN-2: the index rules on a repository path)', () => {
  test('a text file anywhere outside the skipped folders', () => {
    expect(isIndexedPath('README.md')).toBe(true)
    expect(isIndexedPath('src/billing/invoice.ts')).toBe(true)
    expect(isIndexedPath('services/api/Dockerfile')).toBe(true)
    expect(isIndexedPath('src/ünïcødé/文件.py')).toBe(true)
  })

  test('nothing inside an always-skipped folder, at any depth; a file named like one is still indexed', () => {
    expect(isIndexedPath('node_modules/left-pad/index.js')).toBe(false)
    expect(isIndexedPath('packages/web/node_modules/x/y.ts')).toBe(false)
    expect(isIndexedPath('.git/config')).toBe(false)
    expect(isIndexedPath('.nexgile/specs/demo/design.md')).toBe(false)
    expect(isIndexedPath('docs/venv.md')).toBe(true)
    expect(isIndexedPath('src/node_modules.ts')).toBe(true)
  })

  test('binaries, lock files and generated files are not indexed', () => {
    expect(isIndexedPath('assets/logo.png')).toBe(false)
    expect(isIndexedPath('bun.lock')).toBe(false)
    expect(isIndexedPath('web/package-lock.json')).toBe(false)
    expect(isIndexedPath('dist/app.min.js')).toBe(false)
    expect(isIndexedPath('src/__snapshots__/a.test.ts.snap')).toBe(false)
  })

  test('the walker uses the same rules and size', () => {
    expect(ALWAYS_SKIPPED_DIRS.has('node_modules')).toBe(true)
    expect(DEFAULT_WALK_LIMITS.maxFileBytes).toBe(INDEXED_FILE_MAX_BYTES)
    expect(isIndexableFileName('src/a.ts')).toBe(isIndexedPath('src/a.ts'))
  })
})
