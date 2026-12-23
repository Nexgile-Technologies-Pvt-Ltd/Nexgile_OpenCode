/** RPO-6: how much of a workspace's memory and disk its code indexes may use, and which folders people change. */
import { describe, expect, it } from 'bun:test'
import { changesLogArgs, foldersOfChanges } from '../folder-changes.ts'
import { budgetOf, codeIndexRoom, DISK_RESERVE_MB, INDEX_MIN_FILES, indexMustStop } from '../room.ts'

const MB = 1024 * 1024
/** What a file of real code needs, as the index reckons (docs/cloud/code-index.md, "Memory and time"). */
const PER_FILE = 7.6 * 1024

describe('the room of the indexes', () => {
  it("is a share of the workspace's memory: about 40,000 files on the smallest, 90,000 on the largest", () => {
    const files = [2048, 4096, 8192].map(memory => Math.floor(codeIndexRoom(memory).bytes / PER_FILE))
    expect(files[0]).toBeGreaterThan(38_000)
    expect(files[0]).toBeLessThan(50_000)
    expect(files[1]).toBeGreaterThan(75_000)
    expect(files[2]).toBeGreaterThan(150_000)
  })
  it('has a part of its own for what a run works on', () => {
    const room = codeIndexRoom(2048)
    expect(room.openBytes).toBeGreaterThan(80 * MB)
    expect(room.bytes + room.openBytes).toBeLessThanOrEqual(2048 * MB * 0.2)
  })
  it('is less with a small disk, and none on a full one', () => {
    const all = codeIndexRoom(4096)
    expect(codeIndexRoom(4096, 50_000)).toEqual(all)
    // 200 MB beside the reserve hold the copies of 400 MB of index
    const some = codeIndexRoom(4096, DISK_RESERVE_MB + 200)
    expect(some.bytes + some.openBytes).toBeLessThanOrEqual(400 * MB)
    expect(some.bytes).toBeGreaterThan(250 * MB)
    expect(codeIndexRoom(4096, DISK_RESERVE_MB)).toEqual({ bytes: 0, openBytes: 0 })
    expect(codeIndexRoom(4096, 10)).toEqual({ bytes: 0, openBytes: 0 })
  })
  it('each repository may use an equal share, and what the others leave', () => {
    const room = { bytes: 320 * MB, openBytes: 96 * MB }
    expect(budgetOf(room, 1, [])).toEqual({ bytes: 320 * MB, openBytes: 96 * MB, minFiles: INDEX_MIN_FILES })
    expect(budgetOf(room, 2, [10 * MB]).bytes).toBe(304 * MB)
    // the other was not indexed yet, or uses all of it
    expect(budgetOf(room, 2, [null]).bytes).toBe(160 * MB)
    expect(budgetOf(room, 2, [320 * MB]).bytes).toBe(160 * MB)
    expect(budgetOf(room, 4, [null, 0, 200 * MB]).bytes).toBe(80 * MB)
    expect(budgetOf(room, 3, [0, 0], 2).openBytes).toBe(48 * MB)
    expect(budgetOf({ bytes: 0, openBytes: 0 }, 2, [null], 0)).toEqual({ bytes: 0, openBytes: 0, minFiles: INDEX_MIN_FILES })
  })
  it('stops only when the memory is short after what is not used was given back', () => {
    const answers = [true, false]
    expect(indexMustStop(() => answers.shift()!)).toBe(false)
    expect(answers).toEqual([])
    expect(indexMustStop(() => true)).toBe(true)
    expect(indexMustStop(() => false)).toBe(false)
  })
})

describe('the folders people change', () => {
  it('are counted by the folder each file is in, the most changed first', () => {
    const list = ['src/a.ts', 'src/b.ts', 'README.md', 'src/x/c.ts', 'src/a.ts', 'docs/größe 1.md', ''].join('\u0000')
    expect(foldersOfChanges(list)).toEqual([
      { folder: 'src', changes: 3 },
      { folder: '', changes: 1 },
      { folder: 'docs', changes: 1 },
      { folder: 'src/x', changes: 1 },
    ])
    expect(foldersOfChanges(list, 2).map(f => f.folder)).toEqual(['src', ''])
    expect(foldersOfChanges('')).toEqual([])
  })
  it('come from the names alone, so that no text of a commit is fetched or read', () => {
    const args = changesLogArgs('/w/a', 'a'.repeat(40))
    expect(args).toContain('--name-only')
    expect(args).toContain('--no-renames')
    expect(args.at(-1)).toBe('--')
  })
})
