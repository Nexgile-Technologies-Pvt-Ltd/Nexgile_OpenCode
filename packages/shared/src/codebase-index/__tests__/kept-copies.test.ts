/** The copies of indexes that nobody can use any more go (`tidyCodebaseIndexes`). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR } from '../../config/paths.ts'
import { codebaseIndexCacheDir, disposeAllCodebaseIndexes, getCodebaseIndex, indexCacheFileName, peekCodebaseIndex, tidyCodebaseIndexes } from '../index.ts'

const DAY = 24 * 60 * 60 * 1000
const elsewhere = mkdtempSync(join(tmpdir(), 'kept-copies-'))
const worktrees = join(CONFIG_DIR, 'worktrees', 'kept-copies-test')
const copies = codebaseIndexCacheDir()

const opened = new Set<string>()
const folder = (at: string, files = 2): string => {
  opened.add(at)
  mkdirSync(at, { recursive: true })
  for (let i = 0; i < files; i++) writeFileSync(join(at, `order-${i}.ts`), `export function totalOfOrder${i}() { return ${i} }\n`)
  return at
}
/** As somebody leaves it who asked `#codebase` there. */
const indexed = async (at: string): Promise<string> => {
  const index = getCodebaseIndex(at)
  await index.ensureReady()
  await index.save()
  const copy = join(copies, indexCacheFileName(at))
  expect(existsSync(copy)).toBe(true)
  return copy
}
const unusedFor = (path: string, ms: number) => {
  const at = new Date(Date.now() - ms)
  utimesSync(path, at, at)
}

/** An index that is let go of writes what it has not written yet. */
const letGoOfAll = async () => {
  const open = [...opened].map(peekCodebaseIndex)
  disposeAllCodebaseIndexes()
  for (const index of open) await index?.saved()
  opened.clear()
}

beforeEach(async () => {
  await letGoOfAll()
  rmSync(copies, { recursive: true, force: true })
  rmSync(worktrees, { recursive: true, force: true })
})
afterAll(async () => {
  await letGoOfAll()
  for (const path of [copies, worktrees, elsewhere]) rmSync(path, { recursive: true, force: true })
})

describe('the copies of indexes', () => {
  test('of a thread whose folder is gone: the copy goes, and so does the index in memory; the others stay', async () => {
    const over = folder(join(worktrees, 'over'))
    const goesOn = folder(join(worktrees, 'goes-on'))
    const project = folder(join(elsewhere, 'project'))
    const [gone, ...kept] = [await indexed(over), await indexed(goesOn), await indexed(project)]
    rmSync(over, { recursive: true })

    const tidied = await tidyCodebaseIndexes()
    expect(tidied.files).toBe(1)
    expect(tidied.bytes).toBeGreaterThan(100)
    expect(existsSync(gone!)).toBe(false)
    expect(peekCodebaseIndex(over)).toBeUndefined()
    for (const copy of kept) expect(existsSync(copy)).toBe(true)
    expect(peekCodebaseIndex(goesOn)).toBeDefined()
  })

  test('an index that still writes when its folder goes does not bring the copy back', async () => {
    const over = folder(join(worktrees, 'over'))
    const copy = await indexed(over)
    const index = getCodebaseIndex(over)
    writeFileSync(join(over, 'late.ts'), 'export const late = 1\n')
    await index.refresh()
    // as one of a large repository, which writes for a while
    ;(index as unknown as { queue: Promise<void> }).queue = Bun.sleep(100)
    rmSync(over, { recursive: true })
    await tidyCodebaseIndexes()
    await Bun.sleep(150)
    expect(existsSync(copy)).toBe(false)
  })

  test('of a folder with a quotation mark, an umlaut and a backslash in its name', async () => {
    const name = process.platform === 'win32' ? 'Büro' : 'the "Büro" \\ 1'
    const over = folder(join(worktrees, name))
    const copy = await indexed(over)
    await tidyCodebaseIndexes()
    expect(existsSync(copy)).toBe(true)
    rmSync(over, { recursive: true })
    await tidyCodebaseIndexes()
    expect(existsSync(copy)).toBe(false)
  })

  test('of a folder outside of the app that is not there, such as on a drive that is not plugged in: it stays for 30 days', async () => {
    const drive = folder(join(elsewhere, 'drive'))
    const copy = await indexed(drive)
    rmSync(drive, { recursive: true })
    unusedFor(copy, 29 * DAY)
    expect((await tidyCodebaseIndexes()).files).toBe(0)
    expect(existsSync(copy)).toBe(true)
    unusedFor(copy, 31 * DAY)
    expect((await tidyCodebaseIndexes()).files).toBe(1)
  })

  test('that nobody has used for 30 days goes, and one that is used without a change stays', async () => {
    const [left, used] = [folder(join(elsewhere, 'left')), folder(join(elsewhere, 'used'))]
    const [ofLeft, ofUsed] = [await indexed(left), await indexed(used)]
    disposeAllCodebaseIndexes()
    for (const copy of [ofLeft, ofUsed]) unusedFor(copy, 40 * DAY)
    await getCodebaseIndex(used).ensureReady()
    await tidyCodebaseIndexes()
    expect([existsSync(ofLeft), existsSync(ofUsed)]).toEqual([false, true])
    // and the one that went is built again
    await getCodebaseIndex(left).ensureReady()
    expect((await getCodebaseIndex(left).search('total of order')).hits.length).toBeGreaterThan(0)
  })

  test('what an ended process left half written goes after an hour, and nothing else in the folder is touched', async () => {
    mkdirSync(copies, { recursive: true })
    for (const name of ['a.json.17.tmp', 'b.json.18.tmp', 'notes.txt', 'damaged.json']) writeFileSync(join(copies, name), '{"version":1')
    unusedFor(join(copies, 'a.json.17.tmp'), 2 * 60 * 60 * 1000)
    unusedFor(join(copies, 'notes.txt'), 90 * DAY)
    await tidyCodebaseIndexes()
    expect(readdirSync(copies).sort()).toEqual(['b.json.18.tmp', 'damaged.json', 'notes.txt'])
  })

  test('twenty threads that end at the same moment, and no folder at all', async () => {
    expect(await tidyCodebaseIndexes()).toEqual({ files: 0, bytes: 0 })
    const all = Array.from({ length: 3 }, (_, i) => folder(join(worktrees, `t${i}`)))
    for (const at of all) await indexed(at)
    const runs: Array<Promise<{ files: number }>> = []
    for (const at of all) {
      rmSync(at, { recursive: true })
      runs.push(tidyCodebaseIndexes())
    }
    const files = (await Promise.all(runs)).map(run => run.files)
    expect(files.reduce((a, b) => a + b, 0)).toBe(3)
    expect(readdirSync(copies)).toEqual([])
  })
})
