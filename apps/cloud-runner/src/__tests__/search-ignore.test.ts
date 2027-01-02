import { afterEach, describe, expect, test } from 'bun:test'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leaveOutOfSearches } from '../search-ignore.ts'

const roots: string[] = []
const root = () => {
  const folder = mkdtempSync(join(tmpdir(), 'search-ignore-'))
  roots.push(folder)
  return folder
}
afterEach(() => {
  for (const folder of roots.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('the folders a search over the whole workspace leaves out', () => {
  test('are named once, however often the runner starts', () => {
    const folder = root()
    leaveOutOfSearches(folder, ['.index', '.code-graph'])
    leaveOutOfSearches(folder, ['.index', '.code-graph', '.releases'])
    expect(readFileSync(join(folder, '.ignore'), 'utf8')).toBe('/.index/\n/.code-graph/\n/.releases/\n')
  })

  test("a person's own lines stay, with or without a line break at the end", () => {
    const folder = root()
    writeFileSync(join(folder, '.ignore'), 'vendor/')
    leaveOutOfSearches(folder, ['.index'])
    expect(readFileSync(join(folder, '.ignore'), 'utf8')).toBe('vendor/\n/.index/\n')
  })

  // No command runs beside a runner on Windows, and a link needs rights of its own there
  test.skipIf(process.platform === 'win32')('a command that puts a link to another file there has nothing written into that file, and it may be a folder', () => {
    const folder = root()
    const hidden = join(root(), 'settings')
    writeFileSync(hidden, 'of the runner')
    symlinkSync(hidden, join(folder, '.ignore'))
    leaveOutOfSearches(folder, ['.index'])
    expect(readFileSync(hidden, 'utf8')).toBe('of the runner')
    expect(lstatSync(join(folder, '.ignore')).isSymbolicLink()).toBe(true)
    // one that leads to nothing makes nothing
    const other = root()
    symlinkSync(join(hidden, '..', 'new'), join(other, '.ignore'))
    leaveOutOfSearches(other, ['.index'])
    expect(readdirSync(join(hidden, '..'))).toEqual(['settings'])
    const third = root()
    mkdirSync(join(third, '.ignore'))
    leaveOutOfSearches(third, ['.index'])
    expect(readdirSync(join(third, '.ignore'))).toEqual([])
  })
})
