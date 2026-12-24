/** **Check disk use**: what the threads' worktrees take on disk, links not followed, folders that are gone left out. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { measureWorktreeDiskUse, threadWorktreePaths } from './worktree-disk-use'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'worktree-disk-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const taken = (path: string): number => {
  const info = lstatSync(path)
  return info.blocks ? info.blocks * 512 : info.size
}

describe('measureWorktreeDiskUse', () => {
  it('adds up every file and folder, more of them than are looked at at once', async () => {
    const one = join(dir, 'one')
    const paths = [one]
    mkdirSync(one)
    for (let folder = 0; folder < 5; folder++) {
      const sub = join(one, `folder-${folder}`)
      mkdirSync(sub)
      paths.push(sub)
      for (let file = 0; file < 60; file++) {
        const path = join(sub, `${file}.txt`)
        writeFileSync(path, 'x'.repeat(file * 100))
        paths.push(path)
      }
    }
    expect(await measureWorktreeDiskUse([one])).toEqual({ worktrees: 1, bytes: paths.reduce((sum, path) => sum + taken(path), 0) })
  })

  it.skipIf(process.platform === 'win32')('counts a link as a link, and leaves out a worktree that is gone or is a file', async () => {
    const big = join(dir, 'big.bin')
    writeFileSync(big, Buffer.alloc(1_000_000, 1))
    const one = join(dir, 'one')
    mkdirSync(one)
    symlinkSync(big, join(one, 'link'))
    const { bytes, worktrees } = await measureWorktreeDiskUse([one, join(dir, 'gone'), big])
    expect(worktrees).toBe(1)
    expect(bytes).toBeLessThan(100_000)
  })
})

describe('threadWorktreePaths', () => {
  it('names each worktree of the threads once', () => {
    expect(threadWorktreePaths([{ worktree: '/w/a' }, { worktree: { path: '/w/b' } }, { worktree: ' /w/a ' }, {}, { worktree: '' }])).toEqual(['/w/a', '/w/b'])
  })
})
