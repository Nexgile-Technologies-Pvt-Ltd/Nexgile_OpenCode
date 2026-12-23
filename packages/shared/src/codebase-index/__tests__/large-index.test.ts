/**
 * RPO-6: a repository with more files than the index has room for. The index takes the project's areas first, then the
 * files nearest the root, stays inside its budget on the way, and reads nothing again that stays.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { areaFinder } from '../areas.ts'
import { CodebaseIndex, indexCacheFileName, type CodebaseIndexOptions, type IndexBudget } from '../codebase-index.ts'
import { walkIndexableFiles } from '../walker.ts'
import { madeUpFile } from './made-up-repository.ts'

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

/** The index of a workspace: a commit's files only, no watcher. */
function open(options: CodebaseIndexOptions = {}): CodebaseIndex {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true, ...options })
  indexes.push(index)
  return index
}

function write(rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), text)
}

/** `files` files of one folder that define `<name>0`, `<name>1` …, each of about the same size. */
function fill(folder: string, name: string, files: number): void {
  for (let i = 0; i < files; i++) write(`${folder}/${name}${String(i).padStart(3, '0')}.ts`, `export function ${name}${i}(value: number) {\n  return value + ${i}\n}\n`)
}

const room = (minFiles: number, bytes = 0, openBytes = 0): IndexBudget => ({ minFiles, bytes, openBytes })
const deep = 'systems/billing/core/src/main/java/com/example'

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'large-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'large-index-kept-'))
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

/** Four folders of 20 files, from the root down: docs, web, db and, eight folders deep, the billing code. */
function fourFolders(): void {
  fill('docs', 'guide', 20)
  fill('apps/web', 'page', 20)
  fill('data/db/payroll', 'table', 20)
  fill(deep, 'invoice', 20)
}
const filesOf = (index: CodebaseIndex) => {
  const { fileCount, fileTotal, truncated, areas } = index.status()
  return { fileCount, fileTotal, truncated, areas }
}

describe('the order of the files', () => {
  it('has the areas first, in their order, and each other file as before', async () => {
    fourFolders()
    const plain = (await walkIndexableFiles(root, null)).paths
    const walk = await walkIndexableFiles(root, null, {}, undefined, [deep, 'data', 'nowhere'])
    expect(walk.paths.slice(0, 20)).toEqual(plain.filter(p => p.startsWith(`${deep}/`)))
    expect(walk.paths.slice(20, 40)).toEqual(plain.filter(p => p.startsWith('data/')))
    expect(walk.paths.slice(40)).toEqual(plain.filter(p => !p.startsWith(`${deep}/`) && !p.startsWith('data/')))
    expect((await walkIndexableFiles(root, null, {}, undefined, [])).paths).toEqual(plain)
  })

  it('gives a file to the first area that holds it, by whole folder names', () => {
    const find = areaFinder(['src/billing', 'src', 'docs/readme.md'])
    expect(['src/billing/a.ts', 'src/billing/x/y/a.ts', 'src/billing2/a.ts', 'src/a.ts', 'docs/readme.md', 'docs/other.md', 'a.ts'].map(find)).toEqual([0, 0, 1, 1, 2, 3, 3])
    expect(areaFinder(['src', 'src/billing'])('src/billing/a.ts')).toBe(0)
    expect(areaFinder([])('a/b.ts')).toBe(0)
  })
})

describe('an index without room for every file', () => {
  it('takes the ones nearest the root when no area is named, as before', async () => {
    fourFolders()
    const index = open({ budget: room(40) })
    await index.ensureReady()
    expect(filesOf(index)).toEqual({ fileCount: 40, fileTotal: 80, truncated: true, areas: undefined })
    expect((await index.search('guide3')).hits[0]?.path).toBe('docs/guide003.ts')
    expect((await index.search('invoice7')).hits).toEqual([])
  })

  it('finds a file eight folders deep in an area, and says how much of each area it has', async () => {
    fourFolders()
    const index = open({ budget: room(50), areas: { first: [deep, 'data/db', 'apps/web'], open: [] } })
    await index.ensureReady()
    expect((await index.search('invoice7')).hits[0]?.path).toBe(`${deep}/invoice007.ts`)
    expect(filesOf(index)).toEqual({
      fileCount: 50,
      fileTotal: 80,
      truncated: true,
      areas: [
        { folder: deep, files: 20, indexed: 20 },
        { folder: 'data/db', files: 20, indexed: 20 },
        { folder: 'apps/web', files: 20, indexed: 10 },
      ],
    })
  })

  it('has no word of it with room for all of them', async () => {
    fourFolders()
    const index = open({ budget: room(80) })
    await index.ensureReady()
    expect(filesOf(index)).toEqual({ fileCount: 80, fileTotal: 80, truncated: false, areas: undefined })
  })

  it('reads only what is new when the areas change', async () => {
    fourFolders()
    const index = open({ budget: room(60), areas: { first: [deep], open: [] } })
    await index.ensureReady()
    expect(index.filesRead).toBe(60)
    expect(index.setAreas({ first: [deep], open: [] })).toBe(false)
    expect(index.setAreas({ first: ['data'], open: [] })).toBe(true)
    await index.refresh()
    // docs, web and data have been there or come; the billing code goes
    expect(filesOf(index)).toMatchObject({ fileCount: 60, areas: [{ folder: 'data', files: 20, indexed: 20 }] })
    expect(index.filesRead).toBe(80)
    expect((await index.search('invoice7')).hits).toEqual([])
    // another order of what is there reads nothing
    expect(index.setAreas({ first: ['apps', 'data', 'docs'], open: [] })).toBe(true)
    await index.refresh()
    expect(index.filesRead).toBe(80)
  })

  it('goes on from the kept copy with other areas, and reads only what it does not have', async () => {
    fourFolders()
    const first = open({ cacheDir, budget: room(40), areas: { first: [deep], open: [] } })
    await first.ensureReady()
    await first.save()
    const second = open({ cacheDir, budget: room(40), areas: { first: ['docs', deep], open: [] } })
    await second.ensureReady()
    expect(second.filesRead).toBe(0)
    expect(filesOf(second)).toEqual({ ...filesOf(first), areas: [{ folder: 'docs', files: 20, indexed: 20 }, { folder: deep, files: 20, indexed: 20 }] })
  })

  it('counts by reason what it has no room for, each file once', async () => {
    fourFolders()
    write('docs/picture.png', 'x')
    write(`${deep}/gen.ts`, '// Code generated by a tool. DO NOT EDIT.\nexport const madeByATool = 1\n')
    const index = open({ budget: room(40), areas: { first: [deep], open: [] } })
    await index.ensureReady()
    const tracked = [...(await walkIndexableFiles(root, null)).paths, 'docs/picture.png'].map(path => ({ path, size: 60 }))
    const leftOut = await index.leftOut(tracked)
    expect(leftOut.files + index.status().fileCount).toBe(tracked.length)
    expect(leftOut.groups.map(g => [g.reason, g.files])).toEqual([['over_limit', 40], ['binary', 1], ['generated', 1]])
    // the generated one is none that had no room
    expect(index.status().fileTotal).toBe(80)
    expect(index.contentReport(tracked, 100).report).toEqual({ generated: [`${deep}/gen.ts`] })
  })
})

describe('the budget', () => {
  /** What `files` files of `folder` need, as the index reckons it. */
  async function needs(folder: string): Promise<number> {
    const index = new CodebaseIndex(join(root, folder), { watch: false, cacheDir: null, tracked: true })
    await index.ensureReady()
    return index.memoryBytes
  }

  it('is by memory: larger files are fewer files, and it is never exceeded on the way', async () => {
    for (let i = 0; i < 300; i++) {
      const file = madeUpFile(i)
      write(file.path, file.text)
    }
    const all = open()
    await all.ensureReady()
    const half = all.memoryBytes / 2
    const index = open({ budget: room(10, half) })
    let highest = 0
    const { indexFile } = index as unknown as { indexFile(file: unknown): Promise<void> }
    ;(index as unknown as { indexFile(file: unknown): Promise<void> }).indexFile = async function (this: CodebaseIndex, file) {
      await indexFile.call(this, file)
      highest = Math.max(highest, this.memoryBytes)
    }
    await index.ensureReady()
    const { fileCount } = index.status()
    expect(fileCount).toBeGreaterThan(80)
    expect(fileCount).toBeLessThan(220)
    // other folders: what is there goes before the new files come
    index.setAreas({ first: ['systems/ledger', 'systems/claims', 'systems/payroll', 'db'], open: [] })
    await index.refresh()
    expect(index.status().areas!.map(a => a.indexed === a.files)).toContain(true)
    expect(highest).toBeLessThan(half * 1.05)
    expect(index.memoryBytes).toBeLessThan(half * 1.05)
  })

  it('takes the least number of files whatever they need', async () => {
    fourFolders()
    const index = open({ budget: room(30, 1) })
    await index.ensureReady()
    expect(index.status().fileCount).toBe(30)
    // a file that changed is read, and nothing else
    write('docs/guide000.ts', 'export function guideAnew(value: string) {\n  return value\n}\n')
    await index.refresh()
    expect(index.filesRead).toBe(31)
    expect(index.status().fileCount).toBe(30)
  })

  it('that grows takes more files, and one that shrinks lets the last ones go', async () => {
    fourFolders()
    const index = open({ budget: room(40) })
    await index.ensureReady()
    expect(index.setBudget(room(40))).toBe(false)
    expect(index.setBudget(room(60))).toBe(true)
    await index.refresh()
    expect([index.status().fileCount, index.filesRead]).toEqual([60, 60])
    expect(index.setBudget(room(20))).toBe(true)
    await index.refresh()
    expect([index.status().fileCount, index.filesRead]).toEqual([20, 60])
  })

  it('has nothing to do with a new one that all files fit in', async () => {
    fourFolders()
    const index = open({ budget: room(10, 50_000_000) })
    await index.ensureReady()
    expect(index.setBudget(room(10, 60_000_000))).toBe(false)
  })

  it('has room of its own for what a run works on, for as long as it does', async () => {
    fourFolders()
    const index = open({ budget: room(40, 0, 10_000_000), areas: { first: ['docs'], open: [] } })
    await index.ensureReady()
    expect((await index.search('invoice7')).hits).toEqual([])
    // a run can name a folder that is not there, or one of another repository: the list does not show it
    index.setAreas({ first: ['docs'], open: [deep, 'no/such/folder'] })
    await index.refresh()
    expect(filesOf(index)).toEqual({ fileCount: 60, fileTotal: 80, truncated: true, areas: [{ folder: 'docs', files: 20, indexed: 20 }, { folder: deep, open: true, files: 20, indexed: 20 }] })
    expect((await index.search('invoice7')).hits[0]?.path).toBe(`${deep}/invoice007.ts`)
    expect(index.filesRead).toBe(60)
    index.setAreas({ first: ['docs'], open: [] })
    await index.refresh()
    expect(filesOf(index)).toEqual({ fileCount: 40, fileTotal: 80, truncated: true, areas: [{ folder: 'docs', files: 20, indexed: 20 }] })
    // what was there before the run has been there all the time
    expect(index.filesRead).toBe(60)
  })

  it('of a run ends too', async () => {
    fourFolders()
    const one = await needs(deep)
    const index = open({ budget: room(40, 0, one / 2), areas: { first: [], open: [deep] } })
    await index.ensureReady()
    const { fileCount, areas } = index.status()
    expect(fileCount).toBeGreaterThan(43)
    expect(fileCount).toBeLessThan(60)
    expect(areas).toEqual([{ folder: deep, open: true, files: 20, indexed: fileCount - 40 }])
  })

  it('stops where the computer has no memory left, keeps what it has, and goes on later', async () => {
    fill('docs', 'guide', 120)
    let short = false
    const index = open({ budget: room(1000), mustStop: () => short })
    await index.ensureReady()
    expect(index.isCutShort).toBe(false)
    fill('apps', 'page', 120)
    short = true
    await index.refresh()
    expect(filesOf(index)).toMatchObject({ fileCount: 120, fileTotal: 240, truncated: true })
    expect(index.isCutShort).toBe(true)
    expect((await index.search('guide7')).hits[0]?.path).toBe('docs/guide007.ts')
    short = false
    await index.refresh()
    expect(filesOf(index)).toMatchObject({ fileCount: 240, fileTotal: 240, truncated: false })
    expect([index.isCutShort, index.filesRead]).toEqual([false, 240])
  })
})

describe('changes to a repository larger than its index', () => {
  it('a new file of an area comes in, and the last one goes', async () => {
    fourFolders()
    const index = open({ budget: room(40), areas: { first: [deep], open: [] } })
    await index.ensureReady()
    write(`${deep}/late.ts`, 'export function lateInvoice() {}\n')
    await index.applyChanges([`${deep}/late.ts`])
    expect((await index.search('lateInvoice')).hits[0]?.path).toBe(`${deep}/late.ts`)
    expect(filesOf(index)).toMatchObject({ fileCount: 40, fileTotal: 81 })
    expect(index.filesRead).toBe(41)
  })

  it('a file that has no room and changes is not read; a deleted one makes room', async () => {
    fourFolders()
    const index = open({ budget: room(40), areas: { first: [deep], open: [] } })
    await index.ensureReady()
    write('data/db/payroll/table001.ts', 'export function changedMeanwhile() {}\n')
    await index.applyChanges(['data/db/payroll/table001.ts'])
    expect([index.filesRead, index.status().fileCount]).toEqual([40, 40])
    rmSync(join(root, deep, 'invoice000.ts'))
    await index.applyChanges([`${deep}/invoice000.ts`])
    expect([index.filesRead, index.status().fileCount, index.status().fileTotal]).toEqual([41, 40, 79])
  })

  it('a file whose time alone changed is read once more, not left out', async () => {
    fourFolders()
    const index = open({ budget: room(40) })
    await index.ensureReady()
    const path = join(root, 'docs/guide001.ts')
    utimesSync(path, new Date(1), new Date(1))
    await index.refresh()
    expect([index.filesRead, index.status().fileCount]).toEqual([41, 40])
  })
})

describe('the kept copy', () => {
  it('has a line for each file, so that it is written and read in pieces', async () => {
    fourFolders()
    const index = open({ cacheDir })
    await index.ensureReady()
    await index.save()
    const lines = readFileSync(join(cacheDir, indexCacheFileName(root)), 'utf8').trimEnd().split('\n')
    expect(lines).toHaveLength(81)
    expect(JSON.parse(lines[0]!)).toMatchObject({ root, files: 80, truncated: false })
    expect(lines.slice(1).map(l => (JSON.parse(l) as { p: string }).p).sort()).toEqual([...(await walkIndexableFiles(root, null)).paths].sort())
  })

  it('answers as the index it was written from, also with words of other scripts', async () => {
    fourFolders()
    write('docs/größe.md', '# Größe der Kapitänskajüte\n\nКапитан проверяет 船長 список 🚢.\n')
    const first = open({ cacheDir })
    const asked = ['invoice7', 'Kapitänskajüte', 'Капитан', 'table3 value', 'return']
    const before = []
    for (const q of asked) before.push(await first.search(q))
    await first.save()
    const second = open({ cacheDir })
    for (const [i, q] of asked.entries()) expect(await second.search(q)).toEqual(before[i]!)
    expect(second.filesRead).toBe(0)
    expect(before[1]!.hits[0]?.path).toBe('docs/größe.md')
  })

  it('that ends too early is read as far as it goes', async () => {
    fourFolders()
    const first = open({ cacheDir })
    await first.ensureReady()
    await first.save()
    const file = join(cacheDir, indexCacheFileName(root))
    const text = readFileSync(file, 'utf8')
    writeFileSync(file, text.slice(0, Math.floor(text.length * 0.7)))
    const second = open({ cacheDir })
    await second.ensureReady()
    expect(second.status()).toMatchObject({ state: 'ready', fileCount: 80 })
    expect(second.filesRead).toBeGreaterThan(5)
    expect(second.filesRead).toBeLessThan(80)
  })

  it('is written once all changes before it are in, and leaves no half copy when it cannot be', async () => {
    fourFolders()
    const index = open({ cacheDir })
    await index.ensureReady()
    write('docs/new.ts', 'export function writtenAtTheEnd() {}\n')
    void index.applyChanges(['docs/new.ts'])
    await index.save()
    expect(readFileSync(join(cacheDir, indexCacheFileName(root)), 'utf8')).toContain('docs/new.ts')
    const nowhere = join(cacheDir, 'file')
    writeFileSync(nowhere, 'no folder')
    const other = open({ cacheDir: nowhere })
    await other.ensureReady()
    await other.save()
    expect(other.status().state).toBe('ready')
    expect(statSync(nowhere).isFile()).toBe(true)
    expect(existsSync(`${nowhere}/x`)).toBe(false)
  })
})
