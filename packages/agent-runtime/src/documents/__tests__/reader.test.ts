/** The process that reads a file: what it is given, and what ends it. The files of the last tests are read by the real one. */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDocumentReader } from '../reader.ts'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'

const folder = mkdtempSync(join(tmpdir(), 'document-reader-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let count = 0
/** A process that does something else. `say` answers as the real one does. */
function child(code: string): string {
  const path = join(folder, `child-${++count}.ts`)
  writeFileSync(path, `const say = (text: string) => Bun.write(Bun.stdout, JSON.stringify({ kind: 'text', notes: [], parts: [{ place: '', text }] }))\n${code}\nexport {}\n`)
  return path
}
const bytes = (text: string) => new TextEncoder().encode(text)
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))
  } catch {
    return false
  }
}
const pidIn = async (path: string): Promise<number> => {
  while (!existsSync(path) || readFileSync(path, 'utf8') === '') await Bun.sleep(5)
  return Number(readFileSync(path, 'utf8'))
}

describe('the process', () => {
  test('knows nothing of the program: no variable of its environment, only the form and the bytes', async () => {
    process.env.MADE_UP_SECRET = 'made-up-secret'
    const reader = createDocumentReader({ child: child(`await say(JSON.stringify({ names: Object.keys(process.env), form: process.argv[2], text: await Bun.stdin.text() }))`) })
    const result = await reader.read('markdown', bytes('# x'))
    delete process.env.MADE_UP_SECRET
    const { names, form, text } = JSON.parse(result.kind === 'text' ? result.parts[0]!.text : '')
    expect([form, text]).toEqual(['markdown', '# x'])
    expect(names.filter((name: string) => !/^(BUN_RUNTIME_TRANSPILER_CACHE_PATH|SystemRoot)$/.test(name))).toEqual([])
  })

  test('is ended when it takes too long, and nothing of it is left', async () => {
    const pid = join(folder, 'slow.pid')
    const reader = createDocumentReader({ mostMs: 400, child: child(`await Bun.write(${JSON.stringify(pid)}, String(process.pid)); for (;;) {}`) })
    expect(await reader.read('pdf', bytes('x'))).toEqual({ kind: 'unreadable', why: 'too_much' })
    expect(isAlive(await pidIn(pid))).toBe(false)
  })

  test.skipIf(process.platform !== 'linux')('is ended when it takes too much memory', async () => {
    const reader = createDocumentReader({ mostMemory: 200_000_000, mostMs: 20_000, child: child(`const all: Uint8Array[] = []; for (;;) { all.push(new Uint8Array(20_000_000).fill(1)); await Bun.sleep(20) }`) })
    expect(await reader.read('pdf', bytes('x'))).toEqual({ kind: 'unreadable', why: 'too_much' })
  })

  test('that breaks down is a damaged file', async () => {
    expect(await createDocumentReader({ child: child('process.exit(3)') }).read('pdf', bytes('x'))).toEqual({ kind: 'unreadable', why: 'damaged' })
  })

  test('ends with the call that asked for it', async () => {
    const pid = join(folder, 'canceled.pid')
    const reader = createDocumentReader({ child: child(`await Bun.write(${JSON.stringify(pid)}, String(process.pid)); await Bun.sleep(60_000)`) })
    const canceled = new AbortController()
    const reading = reader.read('pdf', bytes('x'), canceled.signal)
    const at = await pidIn(pid)
    canceled.abort(new Error('canceled'))
    await expect(reading).rejects.toThrow('canceled')
    expect(isAlive(at)).toBe(false)
    await expect(reader.read('pdf', bytes('x'), canceled.signal)).rejects.toThrow('canceled')
  })

  test('three at the same time, and the next one when one of them has ended; one that waits can be canceled', async () => {
    const open = join(folder, 'open-')
    const reader = createDocumentReader({ child: child(`const name = await Bun.stdin.text(); await Bun.write(${JSON.stringify(open)} + name, '1'); while (!(await Bun.file(${JSON.stringify(open)} + name + '.go').exists())) await Bun.sleep(5); await say(name)`) })
    const isOpen = (name: string) => existsSync(open + name)
    const canceled = new AbortController()
    const readings = ['a', 'b', 'c'].map((name) => reader.read('text', bytes(name)))
    const fourth = reader.read('text', bytes('d'), canceled.signal)
    const fifth = reader.read('text', bytes('e'))
    while (!['a', 'b', 'c'].every(isOpen)) await Bun.sleep(5)
    canceled.abort(new Error('canceled'))
    await expect(fourth).rejects.toThrow('canceled')
    expect([isOpen('d'), isOpen('e')]).toEqual([false, false])
    writeFileSync(`${open}a.go`, '')
    await readings[0]
    while (!isOpen('e')) await Bun.sleep(5)
    for (const name of ['b', 'c', 'e']) writeFileSync(`${open}${name}.go`, '')
    expect((await Promise.all([...readings, fifth])).map((result) => result.kind === 'text' && result.parts[0]!.text)).toEqual(['a', 'b', 'c', 'e'])
    expect(isOpen('d')).toBe(false)
  })
})

describe('the real process', () => {
  const reader = createDocumentReader()
  test('reads a PDF, a Word file and a page', async () => {
    expect(await Promise.all([reader.read('pdf', pdfFile([{ lines: ['Returns'] }])), reader.read('docx', docxFile(paragraph('Fees'))), reader.read('html', bytes('<h1>注文</h1>'))])).toEqual([
      { kind: 'text', parts: [{ text: 'Returns', place: 'Page 1' }], notes: [] }, { kind: 'text', parts: [{ text: 'Fees', place: '' }], notes: [] }, { kind: 'text', parts: [{ text: '注文', place: '' }], notes: [] },
    ])
  })

  test('pages that are pictures stand in the notes, or apart for whoever has them read', async () => {
    const [both, scan] = [pdfFile([{ lines: ['Returns'] }, { isScan: true }, { isDamaged: true }]), pdfFile([{ isScan: true }])]
    const parts = [{ text: 'Returns', place: 'Page 1' }]
    expect([await reader.read('pdf', both), await reader.read('pdf', scan)]).toEqual([
      { kind: 'text', parts, notes: ['Page 2 of 3 is a picture without a text. What stands there is not known.', 'Page 3 of 3 is damaged and was not read.'] }, { kind: 'unreadable', why: 'scan' },
    ])
    expect([await reader.readApart('pdf', both), await reader.readApart('pdf', scan)]).toEqual([
      { kind: 'text', parts, scans: { pages: [2], of: 3 }, notes: ['Page 3 of 3 is damaged and was not read.'] }, { kind: 'unreadable', why: 'scan', scans: { pages: [1], of: 1 } },
    ])
  })

  test('a file of 20 MB goes in and comes out', async () => {
    const result = await reader.read('text', bytes('Rules '.repeat(3_500_000)))
    expect(result.kind === 'text' && [result.parts.map(({ text }) => text).join(' ').length, result.notes.length]).toEqual([5_999_999, 1])
  })
})
