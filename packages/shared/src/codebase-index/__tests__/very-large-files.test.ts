/** CIX-9: source files of up to 4 MB, and files in older character sets. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, type CodebaseIndexOptions } from '../codebase-index.ts'
import { indexedMaxBytes, INDEXED_FILE_MAX_BYTES, SOURCE_FILE_MAX_BYTES } from '../file-rules.ts'
import { largeSource, routineText } from './made-up-large-file.ts'
import { onMainframe } from './on-mainframe.ts'

const MB = 1024 * 1024
let root: string
const indexes: CodebaseIndex[] = []

function open(options: CodebaseIndexOptions = {}): CodebaseIndex {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true, ...options })
  indexes.push(index)
  return index
}

function write(rel: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}

const sizeOf = (rel: string) => statSync(join(root, rel)).size
const lineOf = (text: string, part: string) => text.slice(0, text.indexOf(part)).split('\n').length

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'very-large-'))
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
})

describe('a very large source file (CIX-9)', () => {
  it('a file of 900 KB with 300 routines is indexed, and a search finds a routine in it with the right line', async () => {
    const text = largeSource('java', 900 * 1024, 300)
    write('src/PremiumEngine.java', text)
    write('src/Other.java', 'class Other { int a; }\n')
    const index = open()
    await index.ensureReady()
    expect(index.status()).toMatchObject({ state: 'ready', fileCount: 2 })
    expect(index.symbolsNow('premiumOfTariff', 1_000).length).toBe(300)
    for (const at of [0, 137, 299]) {
      const name = `premiumOfTariff${at}x`
      const { hits } = await index.search(`where is ${name} worked out`)
      const hit = hits.find(h => h.symbols.includes(name))!
      const line = lineOf(text, ` ${name}(`)
      expect(hit.path).toBe('src/PremiumEngine.java')
      expect([hit.startLine <= line, hit.endLine >= line]).toEqual([true, true])
      expect(hit.text.split('\n')[line - hit.startLine]).toContain(` ${name}(`)
      expect((await index.searchSymbols(name))[0]).toMatchObject({ name, path: 'src/PremiumEngine.java', line })
    }
  })

  it('a routine of more than 400 lines is cut further, and its middle is found', async () => {
    const long = Array.from({ length: 1_200 }, (_, i) => `    total = total.add(step${i}(policy));${i === 700 ? ' // the hail surcharge' : ''}`)
    write('src/Long.java', `class Long {\n  private BigDecimal everything(Policy policy) {\n${long.join('\n')}\n    return total;\n  }\n}\n${'// filler of the file\n'.repeat(30_000)}`)
    expect(sizeOf('src/Long.java')).toBeGreaterThan(INDEXED_FILE_MAX_BYTES)
    const index = open()
    const [hit] = (await index.search('hail surcharge')).hits
    expect(hit!.text).toContain('the hail surcharge')
    expect(hit!.endLine - hit!.startLine).toBeLessThan(80)
    expect(hit!.startLine).toBeGreaterThan(600)
  })

  it('a source file of 4.1 MB is too large, one of just 4 MB is not, and data keeps its own limit', async () => {
    write('src/Exact.cs', largeSource('java', SOURCE_FILE_MAX_BYTES))
    write('src/Huge.cs', largeSource('java', Math.round(4.1 * MB)))
    write('data/rates.json', JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ tariff: i, rate: i / 7, name: `rate ${i}` }))).slice(0, 3 * MB))
    write('data/dump.sql', `insert into rates values (1, 2);\n`.repeat(20_000))
    write('docs/log.md', 'a line\n'.repeat(90_000))
    write('db/premiums.pkb', largeSource('plsql', 900 * 1024, 300))
    expect([sizeOf('src/Exact.cs'), sizeOf('data/rates.json') > 2.9 * MB]).toEqual([SOURCE_FILE_MAX_BYTES, true])
    const index = open()
    await index.ensureReady()
    const files = ['src/Exact.cs', 'src/Huge.cs', 'data/rates.json', 'data/dump.sql', 'docs/log.md', 'db/premiums.pkb']
    expect(files.filter(f => index.has(f))).toEqual(['src/Exact.cs', 'db/premiums.pkb'])
    const tracked = files.map(path => ({ path, size: sizeOf(path) }))
    expect(await index.leftOut(tracked)).toEqual({ files: 4, groups: [{ reason: 'too_large', label: null, files: 4 }] })
    // platform-api knows the sizes itself
    expect(index.contentReport(tracked, 10).report).toEqual({})
    expect(['a.java', 'a.CS', 'x/y.pkb', 'a.json', 'a.xml', 'a.md', 'a.jsp', 'a.sql', 'makefile', 'a.unknown'].map(f => indexedMaxBytes(f) / MB)).toEqual([4, 4, 4, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
    expect((await index.searchSymbols('premium_of_tariff_299x'))[0]).toMatchObject({ path: 'db/premiums.pkb' })
  })

  it('is read after all others, which are found meanwhile, and keeps its place in the order of the areas', async () => {
    write('a/Large.java', largeSource('java', 2 * MB))
    for (let i = 0; i < 40; i++) write(`b/small${i}.ts`, `export const small${i} = ${i}\n`)
    const seen: string[] = []
    const index = open({ budget: { minFiles: 5, bytes: 2 * MB + 20_000, openBytes: 0 }, areas: { first: ['a'], open: [] } })
    let last = ''
    let running = true
    const look = () => {
      const now = `${index.has('a/Large.java') ? 'large' : ''} ${index.status().fileCount}`
      if (now !== last) seen.push((last = now))
      if (running) setImmediate(look)
    }
    look()
    await index.ensureReady()
    running = false
    // the room that the large file takes is held for it: not every small one gets in
    const { fileCount, truncated } = index.status()
    expect(truncated).toBe(true)
    expect(fileCount).toBeLessThan(41)
    expect(index.has('a/Large.java')).toBe(true)
    // the small ones were there before it, and the event loop had its turns
    expect(seen).toContain(` ${fileCount - 1}`)
    expect(index.status().areas).toEqual([{ folder: 'a', files: 1, indexed: 1 }])
  })

  it('does not hold the event loop: 4 MB are read with a turn after each 200 KB', async () => {
    write('src/Small.java', 'class Small { }\n')
    const index = open()
    await index.ensureReady()
    write('src/A.java', largeSource('java', SOURCE_FILE_MAX_BYTES))
    write('src/B.vb', largeSource('vb', SOURCE_FILE_MAX_BYTES))
    let turns = 0
    let longest = 0
    let running = true
    let at = performance.now()
    const look = () => {
      const now = performance.now()
      longest = Math.max(longest, now - at)
      at = now
      turns++
      if (running) setImmediate(look)
    }
    setImmediate(look)
    await index.refresh()
    running = false
    expect([index.has('src/A.java'), index.has('src/B.vb')]).toEqual([true, true])
    // 20 pieces of each file for its symbols and 20 for its words
    expect(turns).toBeGreaterThan(60)
    // Reading B.vb at once takes 1,300 ms on the machine this was written on, a piece of it 70 ms
    expect(longest).toBeLessThan(1_000)
  })

  it('a change of it is followed by the watcher, after the small files of the same moment', async () => {
    const text = largeSource('java', 700 * 1024)
    write('src/Large.java', text)
    write('src/small.ts', 'export const before = 1\n')
    const index = open()
    await index.ensureReady()
    write('src/Large.java', text.replace('premiumOfTariff3x', 'premiumOfTheFourth'))
    write('src/small.ts', 'export const afterwards = 1\n')
    await index.applyChanges(['src/Large.java', 'src/small.ts'])
    expect((await index.searchSymbols('premiumOfTheFourth')).map(s => s.path)).toEqual(['src/Large.java'])
    expect((await index.searchSymbols('afterwards')).length).toBe(1)
    // it grows over the limit, and goes
    write('src/Large.java', largeSource('java', SOURCE_FILE_MAX_BYTES + 10_000))
    await index.applyChanges(['src/Large.java'])
    expect(index.has('src/Large.java')).toBe(false)
    expect((await index.search('premiumOfTheFourth')).hits).toEqual([])
  })

  it('stops for want of memory before it, and goes on with it later', async () => {
    write('a/Large.java', largeSource('java', MB))
    write('b/small.ts', 'export const small = 1\n')
    let none = false
    const index = open({ budget: { minFiles: 100, bytes: 100 * MB, openBytes: 0 }, mustStop: () => none })
    await index.ensureReady()
    write('a/Large.java', largeSource('java', MB + 100_000))
    none = true
    await index.refresh()
    // the older copy stays, and the check is not over
    expect([index.has('a/Large.java'), index.isCutShort]).toEqual([true, true])
    none = false
    await index.refresh()
    expect([index.isCutShort, index.status().truncated]).toEqual([false, false])
  })
})

describe('ten files of 4 MB (CIX-9)', () => {
  // in a process of its own, so that nothing else is counted
  it('add less than 100 MB to the memory of the process, and no more than the index says', async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'very-large-files-memory.ts')], { stdout: 'pipe', stderr: 'inherit' })
    const { files, heap, reckoned } = JSON.parse(await new Response(child.stdout).text()) as { files: number; heap: number; reckoned: number }
    expect(files).toBe(11)
    expect(heap).toBeLessThan(100 * MB)
    expect(heap).toBeLessThan(reckoned * 1.5)
  }, 60_000)
})

describe('the character sets of an old repository (CIX-9)', () => {
  const words = 'class Flaeche {\n  // Größe der Fläche\n  int groesse;\n}\n'
  const latin = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0))
  const cobolish = onMainframe('Größe der Mühle\n'.repeat(8))

  it('a file in UTF-16 and one in Windows-1252 are found by "Größe", and say what they are in', async () => {
    write('src/utf16.java', Buffer.from(`\ufeff${words}`, 'utf16le'))
    write('src/unmarked.java', Buffer.from(words, 'utf16le').swap16())
    write('src/windows.java', latin(words))
    write('src/utf8.java', words)
    write('src/binary.java', Uint8Array.from({ length: 400 }, (_, i) => i % 7))
    const index = open()
    const { hits } = await index.search('Größe', { maxHits: 10 })
    expect(Object.fromEntries(hits.map(h => [h.path, h.charset ?? null]))).toEqual({
      'src/utf16.java': 'UTF-16', 'src/unmarked.java': 'UTF-16 (big-endian)', 'src/windows.java': 'Windows-1252', 'src/utf8.java': null,
    })
    for (const hit of hits) expect(hit).toMatchObject({ startLine: 1, endLine: 4, text: words.trimEnd() })
    expect(index.contentReport(['src/binary.java', 'src/utf8.java'].map(path => ({ path, size: sizeOf(path) })), 10).report).toEqual({ binary: ['src/binary.java'] })
  })

  it('EBCDIC is read with the page of the repository only; another page reads those files again, and no other', async () => {
    write('src/a.java', words)
    write('src/b.java', latin(words))
    write('src/host.c', cobolish)
    const index = open()
    await index.ensureReady()
    expect([index.filesRead, index.has('src/host.c')]).toEqual([3, false])
    expect(index.setCodeRules({ choices: [], codePage: 'ibm273' })).toBe(true)
    expect(index.setCodeRules({ choices: [], codePage: 'ibm273' })).toBe(false)
    await index.refresh()
    // the file in UTF-8 is the same with any page
    expect([index.filesRead, index.has('src/host.c')]).toEqual([5, true])
    const hit = (await index.search('Mühle')).hits[0]!
    expect(hit).toMatchObject({ path: 'src/host.c', charset: 'EBCDIC (IBM-273)', startLine: 1, endLine: 8 })
    expect((await index.search('Fläche', { maxHits: 5 })).hits.map(h => [h.path, h.charset ?? null]).sort()).toEqual([['src/a.java', null], ['src/b.java', 'Windows-1252']])
    index.setCodeRules({ choices: [] })
    await index.refresh()
    expect([index.filesRead, index.has('src/host.c')]).toEqual([7, false])
  })

  it('is kept: a restart reads nothing again and still says it, and a page chosen meanwhile is followed', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'very-large-kept-'))
    try {
      write('src/a.java', words)
      write('src/b.java', latin(words))
      write('src/host.c', cobolish)
      const first = open({ cacheDir, codeRules: { choices: [], codePage: 'ibm273' } })
      await first.ensureReady()
      await first.save()
      const second = open({ cacheDir, codeRules: { choices: [], codePage: 'ibm273' } })
      await second.ensureReady()
      expect(second.filesRead).toBe(0)
      expect((await second.search('Mühle')).hits[0]).toMatchObject({ charset: 'EBCDIC (IBM-273)' })
      const third = open({ cacheDir })
      await third.ensureReady()
      expect([third.filesRead, third.has('src/host.c'), third.has('src/b.java')]).toEqual([2, false, true])
      await third.save()
      const fourth = open({ cacheDir, codeRules: { choices: [], codePage: 'ibm273' } })
      await fourth.ensureReady()
      expect([fourth.filesRead, fourth.has('src/host.c')]).toEqual([2, true])
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })

  it('switched off, the limit is 512 KB again and every file is read as UTF-8, as before', async () => {
    write('src/Large.java', largeSource('java', 700 * 1024))
    write('src/utf16.java', Buffer.from(`\ufeff${words}`, 'utf16le'))
    write('src/windows.java', latin(words))
    write('src/utf8.java', words)
    const index = open({ codeRules: { choices: [], plainFiles: true, codePage: 'ibm273' } })
    await index.ensureReady()
    expect(['src/Large.java', 'src/utf16.java', 'src/windows.java', 'src/utf8.java'].map(f => index.has(f))).toEqual([false, false, true, true])
    expect((await index.search('Größe')).hits.map(h => [h.path, h.charset])).toEqual([['src/utf8.java', undefined]])
    index.setCodeRules({ choices: [] })
    await index.refresh()
    expect((await index.search('Größe')).hits.length).toBe(3)
    expect(index.has('src/Large.java')).toBe(true)
    index.setCodeRules({ choices: [], plainFiles: true })
    await index.refresh()
    expect((await index.search('Größe')).hits.map(h => h.path)).toEqual(['src/utf8.java'])
    expect(index.has('src/Large.java')).toBe(false)
  })
})

describe('the made-up large file', () => {
  it('has exactly the size that was asked for', () => {
    for (const language of ['java', 'vb', 'plsql'] as const) expect(Buffer.byteLength(largeSource(language, 600_000))).toBe(600_000)
    expect(routineText('java', 3, 9)).toContain('premiumOfTariff3x')
  })
})
