/**
 * WIS-1: the portable form of an index answers every question as the index itself does, down to the order and the letter,
 * from a file that it reads in small pieces; it has no credential of the repository; and a file that is damaged, cut or
 * of another version is an error and never a wrong answer.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, closeSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { redactSecretsInText } from '../../utils/redaction.ts'
import { CodebaseIndex, indexCacheFileName, type CodebaseSearchOptions } from '../codebase-index.ts'
import { PortableFormatError, PortableIndex, PortableSourceError, writePortableIndex, type PortableInput, type PortableSource } from '../portable/index.ts'
import { onMainframe } from './on-mainframe.ts'
import { madeUpFile } from './made-up-repository.ts'
import { FIXTURES } from './shops.ts'

const COMMIT = 'c'.repeat(40)
let dir: string
let root: string
const open: CodebaseIndex[] = []
let fds: number[] = []

const fresh = () => {
  dir = mkdtempSync(join(tmpdir(), 'portable-'))
  root = join(dir, 'repo')
  mkdirSync(root)
}
const clear = () => {
  for (const index of open.splice(0)) index.dispose()
  for (const fd of fds.splice(0)) closeSync(fd)
  rmSync(dir, { recursive: true, force: true })
}

function write(path: string, text: string | Uint8Array): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

async function live(): Promise<CodebaseIndex> {
  const index = new CodebaseIndex(root, { cacheDir: join(dir, 'cache'), watch: false, tracked: true })
  open.push(index)
  await index.ensureReady()
  await index.save()
  return index
}

let made = 0
const input = (more: Partial<PortableInput> = {}): PortableInput => ({ copy: join(dir, 'cache', indexCacheFileName(root)), root, out: join(dir, `${++made}.nxindex`), commit: COMMIT, ...more })

/** A file as a storage gives it: only the bytes that are asked for, counted. */
function sourceOf(path: string): PortableSource & { bytes: number; reads: number } {
  const fd = openSync(path, 'r')
  fds.push(fd)
  return {
    size: statSync(path).size,
    bytes: 0,
    reads: 0,
    async read(from, length) {
      const out = Buffer.allocUnsafe(length)
      if (readSync(fd, out, 0, length, from) !== length) throw new Error('short read')
      this.bytes += length
      this.reads++
      return out
    },
  }
}

async function portable(more: Partial<PortableInput> = {}) {
  const at = input(more)
  const head = await writePortableIndex(at)
  const source = sourceOf(at.out)
  return { head, path: at.out, source, index: await PortableIndex.open(source) }
}

/** What a workspace answers: the hits of its index, masked (`RepoCodeIndexes.search`). */
const shown = <T extends { hits: Array<{ text: string }> }>(found: T) => ({ ...found, hits: found.hits.map(hit => ({ ...hit, text: redactSecretsInText(hit.text) })) })

const OPTIONS: CodebaseSearchOptions[] = [{}, { maxHits: 3, excerpt: 5 }, { maxHits: 20, maxChars: 20_000 }, { maxHits: 5, maxHitsPerFile: 1, maxChars: 2_000 }]

describe('the same answers as the index in a workspace', () => {
  let index: CodebaseIndex
  let made: Awaited<ReturnType<typeof portable>>
  const questions: string[] = []

  beforeAll(async () => {
    fresh()
    // Old systems, shops, reports, processes, workbooks, pages with their code: every kind of file that has a reader
    cpSync(FIXTURES, root, { recursive: true })
    for (let i = 0; i < 300; i++) write(`made-up/${madeUpFile(i).path}`, madeUpFile(i).text)
    write('db/orders.sql', 'create or replace trigger trg_orders_audit\nafter insert on orders\nbegin\n  insert into order_log values (1);\nend;\n/\ncreate or replace trigger trg_order_lines\nbefore delete on hr.order_lines\nbegin\n  null;\nend;\n/\n')
    for (const release of ['r1', 'r2', 'r3', 'r4']) {
      write(`oracle/${release}/pay.pks`, 'create or replace package pay_api as\n  procedure settle(p_id number);\nend pay_api;\n/\n')
      write(`oracle/${release}/pay.pkb`, `create or replace package body pay_api as\n  procedure settle(p_id number) is\n  begin\n    update payslips set settled = '${release}' where id = p_id;\n  end settle;\nend pay_api;\n/\n`)
    }
    index = await live()
    made = await portable()
    const files = [...(index as unknown as { files: Map<string, { rel: string; symbols: Array<{ name: string; of?: string }> }> }).files.values()]
    const words = (index as unknown as { terms: string[] }).terms
    let seed = 11
    const next = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n
    questions.push('where do we send mails', 'which trigger fires on orders', 'trigger on order_lines', 'how does pay_api settle', 'the tests of approveLateInvoice', 'über 10.000 Euro', '10,000 limit', 'the', '', '   ', '<b>عربي</b> 🌙', 'e2e tests of orders')
    while (questions.length < 260) {
      const file = files[next(files.length)]!
      const symbol = file.symbols[next(Math.max(1, file.symbols.length))]
      const word = () => words[next(words.length)]!
      questions.push([symbol?.name ?? word(), `${word()} ${word()} ${symbol?.name ?? ''}`, `where is ${symbol?.name ?? word()} in ${file.rel.split('/').at(-1)}`, `${symbol?.of ?? word()} ${symbol?.name ?? ''}`, word()][next(5)]!)
    }
  })
  afterAll(clear)

  it.each(OPTIONS.map(options => [JSON.stringify(options), options] as const))('to 260 questions, with %s', async (_, options) => {
    let hits = 0
    for (const question of questions) {
      const own = shown(await index.searchNow(question, options))
      const { files, truncated, ...found } = await made.index.search(question, options)
      expect({ question, ...shown(found) }).toEqual({ question, ...own })
      expect({ files, truncated }).toEqual({ files: index.status().fileCount, truncated: false })
      hits += own.hits.length
    }
    expect(hits).toBeGreaterThan(questions.length)
  })

  it('names the other half of a package, the code of a page and its pages', async () => {
    const related = new Set<string>()
    for (const question of [...questions, 'pay_api settle payslips']) for (const hit of (await made.index.search(question, { maxHits: 20 })).hits) for (const other of hit.related ?? []) related.add(other.half)
    expect([...related].sort()).toEqual(['body', 'code', 'page', 'spec'])
  })

  it('in the folders that are asked for', async () => {
    const only = (path: string) => path.startsWith('oracle/')
    const [own, found] = [await index.searchNow('settle the payslips', { only }), await made.index.search('settle the payslips', { only })]
    expect(found.hits).toEqual(own.hits)
    expect(found.hits.length).toBeGreaterThan(0)
    expect(found.hits.every(hit => only(hit.path))).toBe(true)
  })

  it('to a name, a part of one, one with its package and a table of a trigger', async () => {
    const names = ['settle', 'pay_api', 'pay_api.settle', 'PAY', 'orders', 'order', 'trg', 'nothing_has_this_name', ...questions.filter(q => q.trim().length > 2).slice(0, 80).map(q => q.trim().split(/\s/)[0]!).filter(q => q.length > 1)]
    for (const name of names) for (const limit of [1, 20]) expect({ name, found: await made.index.names(name, limit) }).toEqual({ name, found: index.symbolsNow(name, limit) })
  })

  it('says before it reads a text how good the best passages are', async () => {
    const ranked = await made.index.rank('approve the late invoice', { maxHits: 3, excerpt: 5 })
    const { hits } = await index.searchNow('approve the late invoice', { maxHits: 3, excerpt: 5 })
    expect(ranked.hits.map(h => `${h.matched} ${h.score}`).sort()).toEqual(hits.map(h => `${h.matched} ${h.score}`).sort())
    expect(ranked.hits).toHaveLength(3)
  })

  it('reads a small part of the file for each question, and holds little', async () => {
    const { source } = made
    source.bytes = source.reads = 0
    for (const question of questions.slice(0, 50)) await made.index.search(question, { maxHits: 3, excerpt: 5 })
    expect(source.bytes / 50).toBeLessThan(source.size / 5)
    expect(made.index.memoryBytes).toBeLessThan(200 * made.head.files)
  })

  it('has the files with their text, lines and symbols', async () => {
    const [paths, sizes] = await made.index.paths()
    expect(paths).toHaveLength(index.status().fileCount)
    const at = paths.indexOf('oracle/r1/pay.pkb')
    expect(sizes[at]).toBe(statSync(join(root, 'oracle/r1/pay.pkb')).size)
    const file = (await made.index.file('oracle/r1/pay.pkb'))!
    expect(file.bytes!.toString()).toBe(readFileSync(join(root, 'oracle/r1/pay.pkb'), 'utf8'))
    expect(file.symbols.map(s => s.name)).toContain('settle')
    for (const path of ['oracle/r1/PAY.pkb', 'oracle/r1', '../repo/oracle/r1/pay.pkb', '/etc/passwd', '']) expect(await made.index.file(path)).toBeNull()
  })

  it('is the same file however many postings are sorted at once', async () => {
    const small = await portable({ postingsAtOnce: 1_000 })
    expect(readFileSync(small.path).equals(readFileSync(made.path))).toBe(true)
  })

  it('has no password of the repository, neither in a text nor in a name', async () => {
    const secrets = ['Herbst-Laub-3', 'example-only']
    const inRepository = new Map(secrets.map(secret => [secret, 0]))
    for (const path of (await made.index.paths())[0]) {
      const own = readFileSync(join(root, path), 'latin1')
      const { bytes } = (await made.index.file(path))!
      for (const secret of secrets) {
        // a connection string is one place where they stand; a guide that names them is another
        if (!new RegExp(`(?:password|pwd)=["']?[^;"'<]{0,30}${secret}`, 'i').test(own)) continue
        inRepository.set(secret, inRepository.get(secret)! + 1)
        expect({ path, has: new RegExp(`(?:password|pwd)=["']?[^;"'<]{0,30}${secret}`, 'i').test(bytes!.toString('latin1')) }).toEqual({ path, has: false })
        expect(bytes!.toString('latin1').split('\n').length).toBe(own.split('\n').length)
      }
    }
    for (const [secret, places] of inRepository) expect({ secret, isThere: places > 0 }).toEqual({ secret, isThere: true })
  })
})

describe('what a repository can be', () => {
  beforeEach(fresh)
  afterEach(clear)

  it('without a file, or with one that is empty', async () => {
    await live()
    const none = await portable()
    expect(none.head).toMatchObject({ files: 0, passages: 0, commit: COMMIT, truncated: false })
    expect(await none.index.search('anything at all')).toEqual({ hits: [], otherFiles: [], terms: [], files: 0, truncated: false })
    expect(await none.index.names('anything')).toEqual([])
    expect(await none.index.paths()).toEqual([[], []])
    write('src/empty.ts', '')
    write('src/one.ts', 'export const lamp = 1\n')
    const again = open[0]!
    await again.refresh()
    await again.save()
    const one = await portable()
    expect((await one.index.search('lamp')).hits).toEqual((await again.searchNow('lamp')).hits)
    expect((await one.index.file('src/empty.ts'))?.bytes).toEqual(again.status().fileCount === 2 ? Buffer.alloc(0) : undefined)
  })

  it('in other character sets, with a password in them', async () => {
    write('old/Kunden.vb', Buffer.from("' Rückgabe für Kündigung\nPublic Class Kunden\n  Const conn = \"Server=db;Uid=app;Pwd=Gr\xfcn-Tee-77;\"\n  Sub Kuendigen()\n  End Sub\nEnd Class\n", 'latin1'))
    write('old/wide.sql', Buffer.from('\ufeffcreate table lamps (id int);\n-- password=Blau-Tee-88\ncreate table shades (id int);\n', 'utf16le'))
    write('mf/PAYROLL.cbl', onMainframe(`       IDENTIFICATION DIVISION.\n       PROGRAM-ID. PAYROLL.\n       PROCEDURE DIVISION.\n       2100-CALC-NET.\n           DISPLAY 'NET'.\n`))
    const index = new CodebaseIndex(root, { cacheDir: join(dir, 'cache'), watch: false, tracked: true, codeRules: { choices: [], codePage: 'ibm037' } })
    open.push(index)
    await index.ensureReady()
    await index.save()
    const { index: found } = await portable({ codeRules: { codePage: 'ibm037' } })
    for (const question of ['Kündigung Kunden', 'create table lamps shades', '2100-CALC-NET', 'payroll net']) {
      const own = shown(await index.searchNow(question))
      expect({ question, hits: shown(await found.search(question)).hits }).toEqual({ question, hits: own.hits })
      expect(own.hits.length).toBeGreaterThan(0)
    }
    for (const path of (await found.paths())[0]) expect((await found.file(path))!.bytes!.toString('latin1')).not.toMatch(/Tee-\d\d/)
  })

  it('with a private key: no line of it is kept', async () => {
    const line = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj'
    write('deploy/key.ts', `export const key = \`-----BEGIN PRIVATE KEY-----\n${`${line}\n`.repeat(20)}-----END PRIVATE KEY-----\`\nexport const lampKey = 1\n`)
    await live()
    const { index } = await portable()
    const text = (await index.file('deploy/key.ts'))!.bytes!.toString()
    expect(text).not.toContain('MIIEvQ')
    expect(text.split('\n')).toHaveLength(24)
    expect((await index.search('lampKey')).hits[0]!.text).toContain('export const lampKey = 1')
  })

  it('with a file too large for its text to be kept: a hit has its line and no text', async () => {
    write('src/large.ts', `export function lampOfTheYear() {}\n${'// filler words of a long file\n'.repeat(500)}`)
    write('src/small.ts', 'export function lampOfTheDay() {}\n')
    await live()
    const { index } = await portable({ textMaxBytes: 1_000 })
    const { hits } = await index.search('lampOfTheYear', { maxHits: 3, excerpt: 5 })
    expect(hits.find(h => h.path === 'src/large.ts')).toMatchObject({ line: 1, text: '' })
    expect(await index.file('src/large.ts')).toMatchObject({ bytes: null })
  })
})

describe('what is no whole index', () => {
  beforeEach(async () => {
    fresh()
    for (let i = 0; i < 40; i++) write(madeUpFile(i).path, madeUpFile(i).text)
    await live()
  })
  afterEach(clear)

  it('is not made of a copy that is missing, of another version or cut off', async () => {
    const at = input()
    const whole = readFileSync(at.copy, 'utf8')
    for (const text of [null, whole.replace(/^\{"version":\d+/, '{"version":1'), whole.slice(0, whole.lastIndexOf('\n', whole.length - 2) + 1)]) {
      if (text === null) rmSync(at.copy)
      else writeFileSync(at.copy, text)
      const error = await writePortableIndex(input()).catch(e => e as PortableSourceError)
      expect(error).toBeInstanceOf(PortableSourceError)
      expect((error as PortableSourceError).reason).toBe('no_copy')
    }
  })

  it('is not made of files that changed since', async () => {
    const path = join(root, madeUpFile(3).path)
    appendFileSync(path, '\n// later\n')
    expect(await writePortableIndex(input()).catch(e => (e as PortableSourceError).reason)).toBe('changed')
    rmSync(path)
    expect(await writePortableIndex(input()).catch(e => (e as PortableSourceError).reason)).toBe('changed')
  })

  it('is an error where it was cut or is something else, and never a wrong answer', async () => {
    const { path } = await portable()
    const whole = readFileSync(path)
    const opened = async (bytes: Buffer) => {
      const file = join(dir, `${++made}.other`)
      writeFileSync(file, bytes)
      return PortableIndex.open(sourceOf(file))
    }
    for (const bytes of [Buffer.alloc(0), Buffer.from('NXINDEX1'), whole.subarray(0, -1), whole.subarray(0, whole.length / 2), Buffer.from('x'.repeat(5_000))]) {
      expect(await opened(bytes).catch(e => (e as PortableFormatError).reason)).toBe('not_portable')
    }
    const other = Buffer.from(whole)
    other.write('{"v":2', whole.lastIndexOf('{"v":1'))
    expect(await opened(other).catch(e => (e as PortableFormatError).reason)).toBe('other_version')
  })
})
