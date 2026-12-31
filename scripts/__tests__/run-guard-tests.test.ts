import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { GUARD_TESTS, guardGroups, missingGuards } from '../run-guard-tests.ts'

const ROOT = resolve(import.meta.dir, '..', '..')

describe('test:guards', () => {
  it('names files and folders that exist, each once, with what it keeps in step', () => {
    expect(missingGuards(ROOT)).toEqual([])
    const paths = GUARD_TESTS.map(({ path }) => path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const { path, keeps } of GUARD_TESTS) {
      expect(path).not.toContain('\\')
      expect(keeps.length).toBeGreaterThan(5)
    }
  })

  it('runs each of them once, in groups that end before the memory does', () => {
    const groups = guardGroups()
    expect(groups.flat()).toEqual(GUARD_TESTS.map(({ path }) => path))
    expect(groups.length).toBeGreaterThan(3)
    expect(guardGroups(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([['a', 'b'], ['c', 'd'], ['e']])
    expect(guardGroups([], 2)).toEqual([])
  })

  it('names a guard whose file is gone', () => {
    const empty = mkdtempSync(join(tmpdir(), 'guards-'))
    try {
      expect(missingGuards(empty)).toHaveLength(GUARD_TESTS.length)
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
