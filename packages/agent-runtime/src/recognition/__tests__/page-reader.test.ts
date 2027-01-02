/** The process that reads a page: what it is given, what ends it, and the real one with real pictures. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { given } from '../../own-process/__tests__/of-windows.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { createPageReader, linesOf, type PageAnswer, type PageForm } from '../index.ts'

const folder = mkdtempSync(join(tmpdir(), 'page-reader-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const child = (name: string, code: string): string => {
  const path = join(folder, `${name}.ts`)
  writeFileSync(path, `${code}\nexport {}\n`)
  return path
}
const order = (form: PageForm = 'picture', page = 1) => ({ form, page, languages: ['eng', 'deu'], languageFolder: null })
const linesIn = (answer: PageAnswer) => (answer.ok ? linesOf(answer.read) : [answer.why])

describe('the process', () => {
  test('knows nothing of the program: no variable of its environment, only the order and the bytes', async () => {
    process.env.MADE_UP_SECRET = 'made-up-secret'
    const reader = createPageReader({ child: child('names', `await Bun.write(Bun.stdout, JSON.stringify({ names: Object.keys(process.env), order: JSON.parse(process.argv[2]), text: await Bun.stdin.text() }))`) })
    const answer = await reader.read(new TextEncoder().encode('a picture'), order('pdf', 7))
    delete process.env.MADE_UP_SECRET
    const { names, ...rest } = (answer as { read: unknown }).read as { names: string[] }
    expect(rest).toEqual({ order: order('pdf', 7), text: 'a picture' } as never)
    expect(given(names).filter((name) => name !== 'BUN_RUNTIME_TRANSPILER_CACHE_PATH')).toEqual([])
  })

  test('is ended when it takes too long, and by whoever ends the step', async () => {
    const slow = child('slow', 'for (;;) {}')
    expect(await createPageReader({ child: slow, mostMs: 300 }).read(new Uint8Array(1), order())).toEqual({ ok: false, why: 'too_much' })
    await expect(createPageReader({ child: slow }).read(new Uint8Array(1), order(), AbortSignal.timeout(200))).rejects.toThrow()
  })

  test.skipIf(process.platform !== 'linux')('is ended when it takes too much memory', async () => {
    const large = child('large', 'const all = []; for (;;) { all.push(new Uint8Array(20_000_000).fill(1)); await Bun.sleep(5) }')
    expect(await createPageReader({ child: large, mostMemory: 200 * 1024 * 1024 }).read(new Uint8Array(1), order())).toEqual({ ok: false, why: 'too_much' })
  })
})

describe('the real one', () => {
  const reader = createPageReader()

  test('reads a photo and a page of a scanned PDF, and the words of the photo have their places in it', async () => {
    const photo = await madeUpPicture('photo-24.jpg').bytes()
    const { width, height } = await new Bun.Image(photo).metadata()
    const answer = await reader.read(photo, order())
    const invoice = (await madeUpPicture('invoices.json').json()).find(({ file }: { file: string }) => file === 'photo-24.jpg')
    expect(linesIn(answer).join('\n')).toContain(invoice.number)
    expect(answer).toMatchObject({ ok: true, read: { width, height, isBlank: false } })

    const scan = await new Bun.Image(await madeUpPicture('table.webp').bytes()).jpeg({ quality: 80 }).bytes()
    const pdf = pdfFile([{ lines: ['A letter'] }, { photo: { jpeg: scan, ...(await new Bun.Image(scan).metadata()) } }])
    expect(linesIn(await reader.read(pdf, order('pdf', 2)))).toEqual(expect.arrayContaining(['Position | Article | Ordered | Delivered', '3 | Pump P-20 | 4 | 3']))
  }, 60_000)

  test('reads a photo of 48 million dots, as newer phones take them, in the memory that the process has', async () => {
    const answer = await reader.read(await madeUpPicture('photo-48.heic').bytes(), order())
    expect(linesIn(answer).join('\n')).toMatch(/KESTREL BAKERY[^]*Receipt 20931[^]*12\.40[^]*TOTAL EUR \|? ?34\.00/)
  }, 60_000)

  test('reads the same photo in an archive (FIL-3)', async () => {
    const table = await madeUpPicture('table.webp').bytes()
    const answer = await reader.read(zipFile([{ name: 'a.txt', bytes: 'x' }, { name: 'in/table.webp', bytes: table }]), { ...order(), inside: { type: 'application/zip', at: [1] } })
    expect(linesIn(answer)).toEqual(expect.arrayContaining(['Position | Article | Ordered | Delivered', '3 | Pump P-20 | 4 | 3']))
  }, 60_000)

  test('gives up on what is no picture, on a page that is not there and on a language that is not there', async () => {
    const pdf = pdfFile([{ lines: ['one page'] }])
    expect(await reader.read(new TextEncoder().encode('no picture'), order())).toEqual({ ok: false, why: 'broken' })
    expect(await reader.read(pdf.subarray(0, 100), order('pdf'))).toEqual({ ok: false, why: 'broken' })
    expect(await reader.read(pdf, order('pdf', 2))).toEqual({ ok: false, why: 'broken' })
    expect(await reader.read(await madeUpPicture('empty.webp').bytes(), { ...order(), languages: ['fra'] })).toEqual({ ok: false, why: 'broken' })
    // a library of pictures writes about this one to the standard output
    expect(await reader.read((await madeUpPicture('photo.heic').bytes()).subarray(0, 900), order())).toEqual({ ok: false, why: 'broken' })
  }, 60_000)
})
