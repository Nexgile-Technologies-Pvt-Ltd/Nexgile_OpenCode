import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
})
