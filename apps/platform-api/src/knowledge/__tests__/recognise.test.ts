/**
 * Text recognition (DRD-5): the text's tidying, the checks of an answer and of a request, the language files, the way up
 * of a photo; the parent that keeps one bad page from costing the others (crash, time limit, memory cap, too much
 * output), with a script in place of the engine; and the engine itself on pages turned, empty, damaged and very large.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { residentBytes } from '../converter-process.ts'
import { ExtractError, ExtractUnavailable, processExtractor } from '../extractor.ts'
import { DOTS_PER_INCH, dotsPerInchFor, PAGE_MAX_PIXELS, pagePicture } from '../recognise/draw.ts'
import { exifOrientation } from '../recognise/exif.ts'
import { languageFile, missingLanguages, readingOrder } from '@nexgile/text-recognition/languages'
import { linesOf, PAGE_MAX_CHARS, parsePageNumbers, parsePageResult, type PageResult } from '../recognise/pages.ts'
import { tidyText } from '../recognise/text.ts'
import { field, filledPdf } from '@nexgile/file-readers/testing/filled-pdf'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const PAGES_SCRIPT = join(import.meta.dir, 'converters', 'pages.ts')
const PDF = 'application/pdf'
const LINUX = process.platform === 'linux'
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))

const all = async (results: AsyncIterable<PageResult>): Promise<PageResult[]> => {
  const out: PageResult[] = []
  for await (const r of results) out.push(r)
  return out
}
const textOf = (r: PageResult | undefined) => (r && 'text' in r ? r.text : `no text: ${JSON.stringify(r)}`)

describe('the text of a page', () => {
  test('lines without a letter or a digit go, paragraphs keep one empty line, spaces are single', () => {
    expect(tidyText('1. Term\n| ; .\n\n\n\n  The  fee \u0007 is due.\n—\n\f')).toBe('1. Term\n\nThe fee is due.')
    expect(tidyText('| . ~\n ;')).toBe('')
  })

  test('a word cut at the end of a line is one word again; a compound with a capital keeps its hyphen', () => {
    expect(tidyText('Die Rück-\nsendung kostet\nnichts')).toBe('Die Rücksendung kostet\nnichts')
    expect(tidyText('Kosten der EU-\nLänder')).toBe('Kosten der EU-\nLänder')
    expect(tidyText('Rooms 3-\n5 are open')).toBe('Rooms 3-\n5 are open')
  })

  test('half a character becomes U+FFFD: PostgreSQL stores none', () => {
    expect(tidyText('a \ud800 b')).toBe('a \ufffd b')
  })
})

describe('requests and answers', () => {
  test('page numbers of the header', () => {
    expect(parsePageNumbers('3,4,9')).toEqual([3, 4, 9])
    for (const bad of [null, '', '0', '1,', '1,1', '-1', '1.5', 'x', ' 1', '99999999', Array.from({ length: 51 }, (_, i) => i + 1).join(',')]) expect([bad, parsePageNumbers(bad)]).toEqual([bad, null])
    expect(parsePageNumbers(Array.from({ length: 50 }, (_, i) => i + 1).join(','))).toHaveLength(50)
  })

  test('a line of the answer', () => {
    expect(parsePageResult('{"page":2,"text":"a","confidence":88.5}')).toEqual({ page: 2, text: 'a', confidence: 88.5 })
    expect(parsePageResult('{"page":2,"text":"a","confidence":300}')).toEqual({ page: 2, text: 'a', confidence: 100 })
    expect(parsePageResult('{"page":2,"failed":"timeout"}')).toEqual({ page: 2, failed: 'timeout' })
    expect(parsePageResult(JSON.stringify({ page: 2, text: 'x'.repeat(PAGE_MAX_CHARS + 1), confidence: 90 }))).toEqual({ page: 2, failed: 'too_large' })
    for (const bad of ['', 'x', 'null', '[]', '{}', '{"page":0,"text":"a","confidence":1}', '{"page":1,"text":"a"}', '{"page":1,"failed":"other"}', '{"page":"1","text":"a","confidence":1}']) expect([bad, parsePageResult(bad)]).toEqual([bad, null])
  })

  test('lines cut anywhere, also inside a letter', async () => {
    const bytes = new TextEncoder().encode('erste Zeile\nzweite für\nohne Ende')
    for (let cut = 0; cut <= bytes.length; cut++) {
      const lines: string[] = []
      for await (const line of linesOf((async function* () { yield bytes.slice(0, cut); yield bytes.slice(cut) })())) lines.push(line)
      expect(lines).toEqual(['erste Zeile', 'zweite für', 'ohne Ende'])
    }
  })
})

describe('languages', () => {
  test('English, German and the orientation come with the product; another needs its file, and a code never names a path', () => {
    expect(missingLanguages(['eng', 'deu', 'osd'], null)).toEqual([])
    expect(missingLanguages(['eng', 'fra', '../eng', 'eng/..', ''], null)).toEqual(['fra', '../eng', 'eng/..', ''])
    const dir = mkdtempSync(join(tmpdir(), 'ocr-languages-'))
    try {
      writeFileSync(join(dir, 'fra.traineddata'), 'x')
      writeFileSync(join(dir, 'eng.traineddata.gz'), 'x')
      expect(missingLanguages(['fra', 'eng'], dir)).toEqual([])
      expect(languageFile('eng', dir)).toBe(join(dir, 'eng.traineddata.gz'))
      expect(languageFile('deu', dir)).toContain('@tesseract.js-data')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('English comes after a language that has letters with marks, and keeps its place beside any other', () => {
    expect(readingOrder(['eng', 'deu'])).toEqual(['deu', 'eng'])
    expect(readingOrder(['deu', 'eng'])).toEqual(['deu', 'eng'])
    expect(readingOrder(['eng', 'fra', 'jpn', 'deu', 'rus'])).toEqual(['fra', 'jpn', 'deu', 'eng', 'rus'])
    expect(readingOrder(['eng', 'jpn'])).toEqual(['eng', 'jpn'])
    expect(readingOrder(['eng'])).toEqual(['eng'])
    expect(readingOrder(['jpn', 'deu'])).toEqual(['jpn', 'deu'])
  })
})

describe('the size of a page', () => {
  test('300 dots an inch, fewer for a page of more than 25 million pixels', () => {
    expect(dotsPerInchFor(595, 842)).toBe(DOTS_PER_INCH)
    expect(dotsPerInchFor(842, 1191)).toBe(DOTS_PER_INCH)
    for (const [w, h] of [[2384, 3370], [14_400, 14_400]] as const) {
      const dots = dotsPerInchFor(w, h)
      expect(dots).toBeLessThan(DOTS_PER_INCH)
      expect((w / 72) * dots * (h / 72) * dots).toBeLessThanOrEqual(PAGE_MAX_PIXELS)
    }
  })
})

test('a drawn page has the answers of its form on it', async () => {
  const size = async (value: string) => (await pagePicture(filledPdf([{ words: [[72, 720, 'Name']], things: [field('n', [160, 715, 380, 735], value)] }]), 1, 10_000_000))!.byteLength
  expect(await size('Rosa Winter from the workshop')).toBeGreaterThan((await size('')) + 500)
})

/** A JPEG's first bytes with an EXIF block that says `orientation`. */
function jpegWith(orientation: number, little: boolean): Uint8Array {
  const tiff = new DataView(new ArrayBuffer(26))
  tiff.setUint16(0, little ? 0x4949 : 0x4d4d)
  tiff.setUint16(2, 42, little)
  tiff.setUint32(4, 8, little)
  tiff.setUint16(8, 1, little)
  tiff.setUint16(10, 0x0112, little)
  tiff.setUint16(12, 3, little)
  tiff.setUint32(14, 1, little)
  tiff.setUint16(18, orientation, little)
  const jfif = [0xff, 0xe0, 0, 4, 1, 2]
  return new Uint8Array([0xff, 0xd8, ...jfif, 0xff, 0xe1, 0, 2 + 6 + 26, 0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer), 0xff, 0xda])
}

describe('which way up a photo is', () => {
  test('its EXIF orientation in both byte orders; upright for anything else', () => {
    for (const little of [true, false]) {
      expect(exifOrientation(jpegWith(6, little))).toBe(6)
      expect(exifOrientation(jpegWith(9, little))).toBe(1)
      const whole = jpegWith(6, little)
      // cut anywhere it answers a number and does not throw
      for (let n = 0; n < whole.length; n++) expect([1, 6]).toContain(exifOrientation(whole.slice(0, n)))
    }
    expect(exifOrientation(fixture('checkout-screen.png'))).toBe(1)
    expect(exifOrientation(fixture('whiteboard.jpg'))).toBe(1)
  })
})

describe('one bad page does not cost the others', () => {
  const pids: number[] = []
  const reader = (plan: object, limits: { pageTimeoutMs?: number; maxRssMb?: number } = {}) =>
    processExtractor({
      timeoutMs: 1,
      maxChars: 1,
      maxRssMb: limits.maxRssMb ?? 1024,
      rssIntervalMs: 50,
      onSpawn: (pid) => pids.push(pid),
      recognise: { pageTimeoutMs: limits.pageTimeoutMs ?? 20_000, command: [process.execPath, PAGES_SCRIPT, JSON.stringify(plan)] },
    })
  const good = (page: number): PageResult => ({ page, text: `page ${page}`, confidence: 90 })
  const read = (plan: object, pages: number[], limits = {}) => all(reader(plan, limits).recognise(new Uint8Array(3), PDF, pages))

  test('a crash: that page fails, a new process reads the rest', async () => {
    pids.length = 0
    expect(await read({ crash: [2] }, [1, 2, 3])).toEqual([good(1), { page: 2, failed: 'convert_error' }, good(3)])
    expect(pids).toHaveLength(2)
  }, 30_000)

  test('a page the reader answers as failed: not counted twice', async () => {
    expect(await read({ failed: [1, 3] }, [1, 2, 3])).toEqual([{ page: 1, failed: 'convert_error' }, good(2), { page: 3, failed: 'convert_error' }])
  }, 30_000)

  test('the time limit is for each page, not for all of them', async () => {
    expect(await read({ sleep: [2] }, [1, 2, 3], { pageTimeoutMs: 1500 })).toEqual([good(1), { page: 2, failed: 'timeout' }, good(3)])
    // four pages of 0.7 seconds take longer than the limit of one
    expect(await read({ slow: [1, 2, 3, 4] }, [1, 2, 3, 4], { pageTimeoutMs: 1500 })).toEqual([1, 2, 3, 4].map(good))
  }, 30_000)

  test('a page that was late because the machine was busy is read once more, with three times as long; one that is late again is given up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'late-pages-'))
    try {
      pids.length = 0
      expect(await read({ late: [2, 3], sleep: [4], mark: join(dir, 'late') }, [1, 2, 3, 4, 5], { pageTimeoutMs: 1500 })).toEqual([good(1), good(2), good(3), { page: 4, failed: 'timeout' }, good(5)])
      // 1 and 2; 2 alone; 3; 3 alone; 4; 4 alone; 5
      expect(pids).toHaveLength(7)
      // the machine is as busy as before: the page needs two seconds both times
      expect(await read({ slower: [2] }, [1, 2, 3], { pageTimeoutMs: 1500 })).toEqual([good(1), good(2), good(3)])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  test.if(LINUX)('the memory cap', async () => {
    expect(await read({ allocate: [1] }, [1, 2], { maxRssMb: 200 })).toEqual([{ page: 1, failed: 'too_large' }, good(2)])
  }, 30_000)

  test('more output than a page may have', async () => {
    expect(await read({ flood: [1] }, [1, 2])).toEqual([{ page: 1, failed: 'too_large' }, good(2)])
  }, 30_000)

  test('an answer for a page nobody asked for is no answer', async () => {
    expect(await read({ other: [1] }, [1, 2])).toEqual([good(1), good(2)])
  }, 30_000)

  test('who leaves early, or aborts, stops the process', async () => {
    pids.length = 0
    for await (const r of reader({ sleep: [2] }).recognise(new Uint8Array(3), PDF, [1, 2])) {
      expect(r).toEqual(good(1))
      break
    }
    const stop = new AbortController()
    const err = await (async () => {
      for await (const _ of reader({ sleep: [2] }).recognise(new Uint8Array(3), PDF, [1, 2], { signal: stop.signal })) stop.abort()
    })().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractUnavailable)
    expect(pids).toHaveLength(2)
    if (LINUX) for (const pid of pids) expect(await residentBytes(pid)).toBeNull()
  }, 30_000)
})

describe('the engine', () => {
  let temp: string
  const before = process.env.TMPDIR
  const reader = processExtractor({ timeoutMs: 1, maxChars: 1, maxRssMb: 1024 })
  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), 'ocr-test-'))
    process.env.TMPDIR = temp
  })
  afterAll(() => {
    if (before === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = before
    rmSync(temp, { recursive: true, force: true })
  })

  const sentence = ['The caretaker locks the garden gate at nine', 'in the evening and opens it at seven in the', 'morning. Visitors ring the bell at the side', 'entrance. Bicycles stand behind the building.']

  test('pages turned by the PDF, laid into the scanner sideways or upside down, an empty one, a damaged one and a very large one; nothing stays on the disk', async () => {
    const file = pdfFile([
      { lines: sentence, rotate: 90 },
      { lines: sentence, turned: 90, width: 842, height: 595 },
      { lines: sentence, turned: 180 },
      { lines: sentence, turned: 270, width: 842, height: 595 },
      {},
      { lines: sentence, damaged: true },
      { lines: sentence, width: 3000, height: 4200 },
      { lines: ['Pump 7: out of order'], turned: 180 },
      { lines: Array.from({ length: 4 }, () => '_'.repeat(40)) },
    ])
    const results = await all(reader.recognise(file, PDF, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))
    expect(results.map((r) => r.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    for (const page of [1, 2, 3, 4]) expect([page, textOf(results[page - 1])]).toEqual([page, sentence.join('\n')])
    // blank: sure that nothing is missing
    expect(results[4]).toEqual({ page: 5, text: '', confidence: 100 })
    expect(results[5]).toEqual({ page: 6, failed: 'convert_error' })
    // 14 point letters on a page of over a metre: drawn at fewer dots, and still read
    expect(textOf(results[6])).toContain('garden gate')
    expect(textOf(results[7])).toBe('Pump 7: out of order')
    // something is on it, and no word of it was read
    expect(results[8]).toEqual({ page: 9, text: '', confidence: 0 })
    // the file has nine pages
    expect(results[9]).toEqual({ page: 10, failed: 'convert_error' })
    expect(readdirSync(temp)).toEqual([])
  }, 60_000)

  test('image files of each type', async () => {
    for (const [file, type] of [['checkout-screen.png', 'image/png'], ['whiteboard.jpg', 'image/jpeg'], ['wireframe.webp', 'image/webp'], ['wireframe-lossless.webp', 'image/webp']] as const) {
      const [r] = await all(reader.recognise(fixture(file), type, [1]))
      expect([file, textOf(r)]).toEqual([file, 'Card number'])
    }
    expect(await all(reader.recognise(fixture('diagram.gif'), 'image/gif', [1]))).toEqual([{ page: 1, text: '', confidence: 0 }])
  }, 60_000)

  test('a German page keeps its umlauts, with English among the languages', async () => {
    const [r] = await all(reader.recognise(fixture('loan-slip-german.png'), 'image/png', [1]))
    expect(textOf(r).replace(/\n+/g, '\n')).toBe('Das Gerät ist bis 18 Uhr zurückzubringen.\nDie Kaution beträgt 50 Euro.\nSchäden sind sofort zu melden.')
  }, 60_000)

  test('a file that is no PDF, or a type without pages, is refused as a whole; a missing language is not the file\'s fault', async () => {
    for (const [bytes, type] of [[fixture('notes.md'), PDF], [fixture('notes.md'), 'text/markdown'], [fixture('notes.md'), 'image/png']] as const) {
      const err = await all(reader.recognise(bytes, type, [1])).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ExtractError)
      expect((err as ExtractError).reason).toBe('convert_error')
    }
    const french = processExtractor({ timeoutMs: 1, maxChars: 1, maxRssMb: 1024, recognise: { languages: ['fra'] } })
    expect(await all(french.recognise(pdfFile([{}]), PDF, [1])).catch((e: unknown) => e)).toBeInstanceOf(ExtractUnavailable)
  }, 60_000)
})
