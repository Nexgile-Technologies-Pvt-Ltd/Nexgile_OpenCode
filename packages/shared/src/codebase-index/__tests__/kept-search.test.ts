/**
 * RPO-5.2: `searchKeptIndex` finds in the kept copy of an index what the index itself finds, without the repository's
 * files and without loading the copy; and says that it has none when the copy is missing, cut off or another version's.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, indexCacheFileName, searchKeptIndex } from '../codebase-index.ts'
import { madeUpFile } from './made-up-repository.ts'

let dir: string
let root: string
let cacheDir: string
const open: CodebaseIndex[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kept-search-'))
  root = join(dir, 'repo')
  cacheDir = join(dir, 'cache')
})
afterEach(() => {
  for (const index of open.splice(0)) index.dispose()
  rmSync(dir, { recursive: true, force: true })
})

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

async function kept(): Promise<CodebaseIndex> {
  const index = new CodebaseIndex(root, { cacheDir, watch: false })
  open.push(index)
  await index.ensureReady()
  await index.save()
  return index
}

const copy = () => join(cacheDir, indexCacheFileName(root))

describe('searchKeptIndex', () => {
  it('answers as the index in memory does: the same passages, scores and order', async () => {
    for (let i = 0; i < 300; i++) {
      const file = madeUpFile(i)
      write(file.path, file.text)
    }
    write('db/orders.sql', 'create or replace trigger trg_orders_audit\nafter insert on orders\nbegin\n  insert into order_log values (1);\nend;\n/\n')
    write('src/order.test.ts', 'export function approveLateInvoice() { return 1 }\n')
    const index = await kept()
    const queries = ['approve the late invoice', 'LIMIT_12 compareTo', 'which trigger fires on orders', 'the tests of approveLateInvoice', 'billing settlement repository', 'Übergröße 東京']
    for (const query of queries) {
      const live = await index.searchNow(query, { maxHits: 6 })
      const found = await searchKeptIndex(cacheDir, root, query, { maxHits: 6 })
      expect({ query, hits: found?.hits, otherFiles: found?.otherFiles, terms: found?.terms }).toEqual({ query, ...live })
      expect(found).toMatchObject({ files: index.status().fileCount, truncated: false })
    }
    expect((await searchKeptIndex(cacheDir, root, queries[0]!))!.hits.length).toBeGreaterThan(0)
  })

  it('needs no files: a hit then has its passage, its line and its symbols, and no text', async () => {
    write('src/tax.ts', `${'// about rates\n'.repeat(3)}export function applyReducedVat(amount: number) {\n  return amount * 1.07\n}\n`)
    write('src/other.ts', 'export const other = 1\n')
    await kept()
    const there = await searchKeptIndex(cacheDir, root, 'reduced vat of an amount', { excerpt: 2 })
    expect(there!.hits[0]).toMatchObject({ path: 'src/tax.ts', line: 4, matched: 3, symbols: ['applyReducedVat'], text: '// about rates\nexport function applyReducedVat(amount: number) {' })
    rmSync(root, { recursive: true })
    const gone = await searchKeptIndex(cacheDir, root, 'reduced vat of an amount', { excerpt: 2 })
    expect(gone!.hits[0]).toEqual({ ...there!.hits[0]!, text: '' })
    // without `excerpt` a file that cannot be read is no hit, as before
    expect((await searchKeptIndex(cacheDir, root, 'reduced vat'))!.hits).toEqual([])
  })

  it('names the first line with a word where nothing the passage defines has one', async () => {
    write('notes/run.md', ['# Night run', '', 'It starts at ten.', '', 'The quokka job is last.', 'Then it ends.'].join('\n'))
    await kept()
    expect((await searchKeptIndex(cacheDir, root, 'quokka', { excerpt: 3 }))!.hits[0]).toMatchObject({ line: 5, matched: 1, text: '\nThe quokka job is last.\nThen it ends.' })
  })

  it('masks credentials in the lines it shows', async () => {
    write('deploy/run.sh', 'export QUOKKA_PASSWORD="hunter2hunter2"\n')
    await kept()
    const [hit] = (await searchKeptIndex(cacheDir, root, 'quokka password', { excerpt: 5 }))!.hits
    expect(hit!.text).toContain('QUOKKA_PASSWORD')
    expect(hit!.text).not.toContain('hunter2')
  })

  it('a word nobody wrote finds nothing, and says how many files were searched', async () => {
    write('a.ts', 'export const a = 1\n')
    await kept()
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toEqual({ hits: [], otherFiles: [], terms: [], files: 1, truncated: false })
    // only words of every text, and no word at all
    expect((await searchKeptIndex(cacheDir, root, 'where is the'))!.hits).toEqual([])
    expect((await searchKeptIndex(cacheDir, root, '???'))!.hits).toEqual([])
  })

  it('is null without a copy, with one that was cut off, one of another version, or one of another folder', async () => {
    write('a.ts', 'export const quokka = 1\n')
    write('b.ts', 'export const quokka = 2\n')
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toBeNull()
    await kept()
    const text = readFileSync(copy(), 'utf8')
    const [header, first] = text.split('\n')
    writeFileSync(copy(), `${header}\n${first}\n`)
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toBeNull()
    writeFileSync(copy(), text.slice(0, -20))
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toBeNull()
    writeFileSync(copy(), text.replace(/"version":\d+/, '"version":1'))
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toBeNull()
    writeFileSync(copy(), text.replace(JSON.stringify(root), JSON.stringify('/elsewhere')))
    expect(await searchKeptIndex(cacheDir, root, 'quokka')).toBeNull()
    writeFileSync(copy(), text)
    expect((await searchKeptIndex(cacheDir, root, 'quokka'))!.hits).toHaveLength(2)
  })
})
