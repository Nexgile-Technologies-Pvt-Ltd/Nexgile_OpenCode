/**
 * The converter process of SAG-02 step 5 (`ingest-worker.ts` through `processExtractor`): each fixture type converts
 * to Markdown with its reading report (DRD-1); a converter that sleeps past the timeout is killed and gone; one that floods its output stops at the
 * character cap; one that allocates past the memory cap is killed (Linux, /proc); the child's environment holds only
 * PATH and TMPDIR (no DATABASE_URL, no storage key), and its temp folder is removed. Prints the converter's peak
 * resident memory on requirements-3mb.docx (the issue's bound: under 512 MB).
 *
 * Fixtures (no customer data) in fixtures/: requirements-3mb.docx (three headed sections and a 3 MB image),
 * rate-limits.pdf, handbook-80-pages.pdf, scan-2-pages.pdf (two pictures of text), one-line-10-pages.pdf (text on the
 * first page only), pricing.xlsx (one sheet holding 4711), roadmap.pptx, regions.csv, glossary.html (with a script,
 * which the conversion drops) and notes.md; made with python-docx, reportlab, Pillow, openpyxl and python-pptx; word-*.docx by word-file.ts,
 * excel-*.xlsx by excel-file.ts, slides-*.pptx by powerpoint-file.ts, flow.* by drawing-file.ts, pictures.pdf (two pictures,
 * an icon and a scanned page) with reportlab and Pillow.
 */
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addedByWindows } from '../../__tests__/windows-environment.ts'
import { residentBytes } from '../converter-process.ts'
import { ExtractError, ExtractUnavailable, processExtractor } from '../extractor.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { FIXTURE_TYPES, notesOf } from './fixture-types.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { box, powerPointFile } from '@nexgile/file-readers/testing/powerpoint-file'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const CONVERTERS = join(import.meta.dir, 'converters')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const LINUX = process.platform === 'linux'


const extractor = (o: Partial<Parameters<typeof processExtractor>[0]> = {}) => processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024, ...o })

/** Our own temp folders before the tests, to check none is left behind. */
const ownTemps = () => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('nexgile-knowledge-')))
const before = ownTemps()
afterAll(() => {
  const left = [...ownTemps()].filter((n) => !before.has(n))
  expect(left).toEqual([])
})

const gone = async (pid: number) => {
  for (let i = 0; i < 40 && (await residentBytes(pid)) !== null; i++) await Bun.sleep(25)
  return (await residentBytes(pid)) === null
}

describe('personal data that is broken over a line end', () => {
  const found = async (file: Uint8Array, type: string) => Object.fromEntries(((await extractor().extract(file, type)).personalData ?? []).map((f) => [f.kind, f.count]))

  test('is found in a PDF, whose lines end where the page is full', async () => {
    const pdf = pdfFile([{ lines: ['Mrs Berg called again from +43', '660 1234567 and asked where the refund', 'for the card 4006 7346 9252', '3202 is. She was born on', '3 May 1980.'] }])
    expect(await found(pdf, 'application/pdf')).toEqual({ phone: 1, birth_date: 1, card: 1 })
  })

  test('is none in two paragraphs of a text box, where nothing could hide it', async () => {
    const slides = powerPointFile({ slides: [{ shapes: [box(null, ['Mrs Berg called from +43', '660 1234567 pieces'])] }] })
    const { markdown, personalData } = await extractor().extract(slides, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
    expect(markdown).toContain('+43')
    expect(personalData).toEqual([])
  })
})

describe('each fixture type converts', () => {
  for (const f of FIXTURE_TYPES) {
    test(f.file, async () => {
      let peak = 0
      // Sampled every 25 ms: on a fast runner (GitHub's arm64 one) the 3 MB document converts within one 500 ms interval
      const { markdown, report, converterVersion } = await extractor({ onPeakRss: (b) => (peak = b), rssIntervalMs: 25 }).extract(fixture(f.file), f.type)
      for (const s of f.expect) expect(markdown).toContain(s)
      for (const s of f.not ?? []) expect(markdown).not.toContain(s)
      expect(report as unknown[]).toEqual(notesOf(f))
      expect(converterVersion).toBe(KNOWLEDGE_CONVERTER_VERSION)
      if (f.file === 'requirements-3mb.docx' && LINUX) {
        console.log(`[sag-02] converter peak resident memory on requirements-3mb.docx: ${(peak / 1024 / 1024).toFixed(1)} MB`)
        expect(peak).toBeGreaterThan(0)
        expect(peak).toBeLessThan(512 * 1024 * 1024)
      }
    }, 60_000)
  }

  test('a file that is not what its type says is a convert_error', async () => {
    for (const type of ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/pdf']) {
      const err = await extractor().extract(new TextEncoder().encode('not a zip at all'), type).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ExtractError)
      expect((err as ExtractError).reason).toBe('convert_error')
      expect(String(err)).not.toContain('not a zip')
    }
  }, 30_000)

  test('an empty text file has no text, and says so', async () => {
    for (const body of ['', '\n \n']) {
      const { markdown, report } = await extractor().extract(new TextEncoder().encode(body), 'text/plain')
      expect([markdown, report]).toEqual([body, [{ code: 'no_text', count: 1, places: [] }]])
    }
  }, 30_000)

  test('output that is not the JSON answer is a convert_error, and none of it is told', async () => {
    const err = await extractor({ command: [process.execPath, join(CONVERTERS, 'print-text.ts')] })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractError)
    expect((err as ExtractError).reason).toBe('convert_error')
    expect(String(err)).not.toContain('Text of the file')
  }, 30_000)
})

describe('the caps', () => {
  test('a converter that sleeps past the timeout is killed: failed with timeout, and the process is gone', async () => {
    let pid = 0
    const started = Date.now()
    const err = await extractor({ timeoutMs: 800, command: [process.execPath, join(CONVERTERS, 'sleep.ts')], onSpawn: (p) => (pid = p) })
      .extract(fixture('rate-limits.pdf'), 'application/pdf')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractError)
    expect((err as ExtractError).reason).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(pid).toBeGreaterThan(0)
    if (LINUX) expect(await gone(pid)).toBe(true)
  }, 30_000)

  test('an abort signal (the job lost its lock) kills it too', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 300)
    const err = await extractor({ command: [process.execPath, join(CONVERTERS, 'sleep.ts')] })
      .extract(fixture('notes.md'), 'text/markdown', { signal: controller.signal })
      .catch((e: unknown) => e)
    expect((err as ExtractError).reason).toBe('timeout')
  }, 30_000)

  test('output past the character cap stops the converter: too_large', async () => {
    let pid = 0
    const err = await extractor({ maxChars: 50_000, command: [process.execPath, join(CONVERTERS, 'flood.ts')], onSpawn: (p) => (pid = p) })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect((err as ExtractError).reason).toBe('too_large')
    if (LINUX) expect(await gone(pid)).toBe(true)
  }, 30_000)

  test('the character cap counts the text, not its JSON: at the cap it is read, one character over it is too_large', async () => {
    const lines = (maxChars: number) => extractor({ maxChars, command: [process.execPath, join(CONVERTERS, 'print-lines.ts')] }).extract(fixture('notes.md'), 'text/markdown')
    expect((await lines(50_000)).markdown).toHaveLength(50_000)
    const err = await lines(49_999).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractError)
    expect((err as ExtractError).reason).toBe('too_large')
  }, 30_000)

  test.if(LINUX)('a converter that allocates past the memory cap is killed: too_large', async () => {
    let pid = 0
    const err = await extractor({ maxRssMb: 160, rssIntervalMs: 100, command: [process.execPath, join(CONVERTERS, 'allocate.ts')], onSpawn: (p) => (pid = p) })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractError)
    expect((err as ExtractError).reason).toBe('too_large')
    expect(await gone(pid)).toBe(true)
  }, 30_000)

  test('a converter that exits with an error is a convert_error', async () => {
    const err = await extractor({ command: [process.execPath, join(CONVERTERS, 'fail.ts')] })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect((err as ExtractError).reason).toBe('convert_error')
  }, 30_000)

  test('a full disk for temporary files says nothing about the file, so the job tries it again: in the converter, and before one begins', async () => {
    const [full, reads] = [extractor({ command: [process.execPath, join(CONVERTERS, 'no-room.ts')] }), extractor()]
    const errorOf = (work: Promise<unknown>) => work.catch((e: unknown) => e)
    expect(await errorOf(full.extract(fixture('notes.md'), 'text/markdown'))).toBeInstanceOf(ExtractUnavailable)
    const make = spyOn(fs, 'mkdtempSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
    })
    try {
      expect(await errorOf(reads.extract(fixture('notes.md'), 'text/markdown'))).toBeInstanceOf(ExtractUnavailable)
      expect((await reads.extract(fixture('notes.md'), 'text/markdown')).markdown).not.toBe('')
    } finally {
      make.mockRestore()
    }
  }, 30_000)
})

describe('isolation', () => {
  test('the child gets only PATH and TMPDIR: no DATABASE_URL or storage key even when the parent has them', async () => {
    const saved = { db: process.env.DATABASE_URL, key: process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY }
    process.env.DATABASE_URL = 'postgres://parent-only@127.0.0.1:1/never'
    process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY = 'parent-only-key'
    try {
      const { markdown } = await extractor({ command: [process.execPath, join(CONVERTERS, 'print-env.ts')] }).extract(fixture('notes.md'), 'text/markdown')
      const names = JSON.parse(markdown) as string[]
      expect(names).not.toContain('DATABASE_URL')
      expect(names.filter((n) => n.startsWith('OBJECT_STORAGE_'))).toEqual([])
      expect(names.filter((n) => !['PATH', 'TMPDIR'].includes(n) && !/^(BUN_|NODE_|_$|PWD$|SHLVL$|OLDPWD$)/.test(n) && !addedByWindows(n))).toEqual([])
    } finally {
      if (saved.db === undefined) delete process.env.DATABASE_URL
      else process.env.DATABASE_URL = saved.db
      if (saved.key === undefined) delete process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY
      else process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY = saved.key
    }
  }, 30_000)

  test('the temp folder the child wrote into is removed', async () => {
    const at = ownTemps()
    await extractor().extract(fixture('pricing.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect([...ownTemps()].filter((n) => !at.has(n))).toEqual([])
    expect(existsSync(join(tmpdir(), 'convert-'))).toBe(false)
  }, 30_000)
})
