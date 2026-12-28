/**
 * DRD-12: files that are read part by part. Where a long Word file and a long text are cut, how the parts become one file
 * again and how missing ones are named (`page 7`, `pages 801 to 900`), what happens to a part that stops the converter, and
 * a reading that goes on after a run that stopped. The converter process is real where a file is; `converters/parts.ts`
 * stands in for it where one has to crash, hang or fill its memory at a certain part. The job is tested in
 * long-files.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { DEFAULT_KNOWLEDGE_CONFIG, MiB } from '../config.ts'
import { openDocx } from '@nexgile/file-readers/docx'
import { cutBody } from '@nexgile/file-readers/docx-parts'
import { cutText } from '@nexgile/file-readers/text-parts'
import type { ExtractFailure } from '../converter-process.ts'
import { createExtractService } from '../extract-service.ts'
import { ExtractError, ExtractUnavailable, processExtractor, serviceExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { leftOutNote, parsePartLine, partLeftOut, wholeFile, type FilePart } from '../file-parts.ts'
import { convertFile } from '../ingest-worker.ts'
import { fileLimit, isReadInParts, readAgain, readInParts, STOPPED_MAX, storedLimit, type LongFileSettings, type ReadInParts } from '../long-files.ts'
import type { FileReading } from '../parts-run.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { heading, inList, listLevel, listNamed, listOf, p, run, section, wordFile } from '@nexgile/file-readers/testing/word-file'

const PDF = 'application/pdf'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const signal = new AbortController().signal
const part = (number: number, markdown = `part ${number}\n`, more: Partial<FilePart> = {}): FilePart => ({ part: number, markdown, notes: [], pictures: [], characters: 5, personalData: [], ...more })

describe('where a long text is cut', () => {
  test('before a heading, else after an empty line, else after a line, and nothing is lost', () => {
    const chapters = Array.from({ length: 30 }, (_, i) => `# Chapter ${i + 1}\n\n${'Words of the chapter.\n'.repeat(4)}`).join('\n')
    const parts = cutText(chapters, 500)
    expect(parts.join('')).toBe(chapters)
    expect(parts.length).toBeGreaterThan(5)
    for (const text of parts) expect([text.length <= 500, text.startsWith('# Chapter')]).toEqual([true, true])
    // every part but the last is at least half as long as it may be
    for (const text of parts.slice(0, -1)) expect(text.length).toBeGreaterThanOrEqual(250)

    expect(cutText(`${'a'.repeat(70)}\n\n${'b'.repeat(20)}\n${'c'.repeat(60)}`, 100)).toEqual([`${'a'.repeat(70)}\n\n`, `${'b'.repeat(20)}\n${'c'.repeat(60)}`])
    expect(cutText(`${'a'.repeat(70)}\n${'b'.repeat(80)}`, 100)).toEqual([`${'a'.repeat(70)}\n`, 'b'.repeat(80)])
  })

  test('a text without lines is cut at its length, never inside a character; a short one is one part', () => {
    const parts = cutText(`x${'😀'.repeat(300)}`, 100)
    expect(parts.join('')).toBe(`x${'😀'.repeat(300)}`)
    expect(parts.every((text) => text.isWellFormed() && text.length <= 100)).toBe(true)
    expect([cutText('short', 100), cutText('', 100), cutText('x'.repeat(100), 100)]).toEqual([['short'], [''], ['x'.repeat(100)]])
  })
})

const chapter = (n: number) => `${heading(`Chapter ${n}`)}${Array.from({ length: 6 }, (_, i) => p(`Chapter ${n}, paragraph ${i + 1} of the handbook.`)).join('')}`
const chapters = (count: number) => Array.from({ length: count }, (_, i) => chapter(i + 1)).join('')

describe('where a long Word file is cut', () => {
  const xml = (body: string) => `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}<w:sectPr><w:pgSz w:w="1"/></w:sectPr></w:body></w:document>`
  const isTop = (style: string) => style === 'Heading1'

  test('at its top headings; each part has the whole document around it, and the last may be short', () => {
    const cut = cutBody(xml(chapters(10)), isTop, chapter(1).length * 3)!
    expect(cut.parts.map((text) => [...text.matchAll(/>(Chapter \d+)</g)].map((m) => m[1]))).toEqual([
      ['Chapter 1', 'Chapter 2'],
      ['Chapter 3', 'Chapter 4'],
      ['Chapter 5', 'Chapter 6'],
      ['Chapter 7', 'Chapter 8'],
      ['Chapter 9', 'Chapter 10'],
    ])
    for (const text of cut.parts) expect(text.startsWith('<?xml version="1.0"?><w:document xmlns:w="w"><w:body>') && text.endsWith('</w:body></w:document>')).toBe(true)
    expect(cut.sections).toContain('<w:pgSz w:w="1"/>')
    expect(cutBody(xml(chapters(11)), isTop, chapter(1).length * 3)!.parts.at(-1)).toContain('Chapter 11')
  })

  test('without a heading after a paragraph, never inside a table', () => {
    const table = `<w:tbl>${'<w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r></w:p></w:tc></w:tr>'.repeat(50)}</w:tbl>`
    const cut = cutBody(xml(`${p('before').repeat(20)}${table}${p('after').repeat(20)}`), isTop, 1000)!
    expect(cut.parts.length).toBeGreaterThan(2)
    expect(cut.parts.filter((text) => text.includes('<w:tbl>')).map((text) => text.includes('</w:tbl>'))).toEqual([true])
    for (const text of cut.parts) expect(text.match(/<w:p>/g)?.length).toBe(text.match(/<\/w:p>/g)?.length)
  })

  test('a document that is short, damaged or of an unknown shape is not cut', () => {
    expect([cutBody(xml(chapter(1)), isTop, 100_000), cutBody('<w:document><w:body><w:p></w:body>', isTop, 10), cutBody('no xml', isTop, 10), cutBody('<other><thing/></other>', isTop, 1)]).toEqual([null, null, null, null])
  })
})

describe('the numbers of a long Word file', () => {
  const styles = '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>'
  const numbering = listOf(1, [listLevel(0, 'decimal', '%1', '<w:pStyle w:val="Heading1"/>'), listLevel(1, 'decimal', '%1.%2')]) + listNamed(1)
  const chapter = (n: number, first = `Demand ${n}a`) => heading(`Chapter ${n}`) + p(first, inList(1, 1)) + p(`Demand ${n}b`, inList(1, 1)) + p('More words. '.repeat(40)).repeat(5)
  const linesFrom = async (file: Uint8Array, from: number) => {
    const { total, parts } = openDocx(file, 6_000)
    const lines: string[] = []
    for await (const part of parts(from)) lines.push(...(part?.markdown.split('\n').filter((line) => /Chapter|Demand/.test(line)) ?? ['(not read)']))
    return { total, lines }
  }
  const expected = (n: number) => [`# ${n} Chapter ${n}`, `${n}.1 Demand ${n}a`, `${n}.2 Demand ${n}b`]

  test('go on from one part to the next, also when the reading begins at a later one', async () => {
    const file = wordFile({ body: Array.from({ length: 6 }, (_, i) => chapter(i + 1)).join(''), parts: { styles, numbering } })
    const all = await linesFrom(file, 1)
    expect(all.total).toBeGreaterThan(2)
    expect(all.lines).toEqual([1, 2, 3, 4, 5, 6].flatMap(expected))
    const last = await linesFrom(file, all.total)
    expect(last.lines.length).toBeGreaterThan(0)
    expect(last.lines).toEqual(all.lines.slice(-last.lines.length))
  })
})

describe('a file from its parts', () => {
  const picture = (key: string, at: number) => ({ key, at, number: 1, type: 'png' }) as unknown as FilePart['pictures'][number]

  test('the texts follow each other, the notes are counted together, and personal data is where it is in the whole file', () => {
    const encoding = (places: string[]) => [{ code: 'hidden_text', count: places.length, places }] as FilePart['notes']
    const email = (lines: number[]) => [{ kind: 'email', count: lines.length, columns: [], lines }] as unknown as FilePart['personalData']
    const whole = wholeFile([part(1, 'a\nb\n', { notes: encoding(['one']), personalData: email([2]) }), part(2, 'c\n', { notes: encoding(['two']), personalData: email([1]) })], 'text/plain', 2)
    expect(whole.markdown).toBe('a\nb\nc\n')
    expect(whole.notes as unknown[]).toEqual([{ code: 'hidden_text', count: 2, places: ['one', 'two'] }])
    expect(whole.personalData as unknown[]).toEqual([{ kind: 'email', count: 2, columns: [], lines: [2, 3] }])
  })

  test('missing pages are named one by one or as a range, missing parts of a text by the heading before them', () => {
    const pages = [part(1), partLeftOut(2, 'convert_error'), part(3), partLeftOut(4, 'timeout'), partLeftOut(5, 'timeout'), part(6)]
    expect(leftOutNote(pages, PDF, 900)).toEqual({ code: 'pages_left_out', count: 897, places: ['page 2', 'pages 4 to 5', 'pages 7 to 900'] })
    expect(leftOutNote([part(1), part(2)], PDF, 2)).toBeNull()
    expect(leftOutNote([part(1, '# Terms\n\n## Payment *terms*\n\nWords'), partLeftOut(2, 'too_large'), part(3)], DOCX, 3)).toEqual({ code: 'pages_left_out', count: 1, places: ['part 2 of 3, after "Payment terms"'] })
  })

  test('a line of the converter is checked before anything is believed', () => {
    expect([parsePartLine('no json'), parsePartLine('null'), parsePartLine('{"total":0}'), parsePartLine('{"part":0,"markdown":"x"}'), parsePartLine('{"total":"9"}')]).toEqual([null, null, null, null, null])
    expect(parsePartLine('{"part":3,"left":"timeout","markdown":"x"}')).toEqual(partLeftOut(3, 'timeout'))
    expect(parsePartLine('{"part":3,"markdown":"a\\u0000b","characters":-1,"notes":"x"}') as unknown).toEqual({ part: 3, markdown: 'ab', notes: [], pictures: [], characters: 0, personalData: [] })
  })

  test('a picture on every page is one picture of the file', () => {
    const words = (n: number) => `\n\nPage ${n}\n\n`
    const pages = [1, 2, 3].map((n) => part(n, `${words(n)}[Picture 1]`, { pictures: [picture('logo', words(n).length)] }))
    const whole = wholeFile(pages, PDF, 3)
    expect(whole.pictures.map((one) => [one.key, one.number])).toEqual([['logo', 1]])
    expect(whole.markdown).toContain('Page 3')
  })
})

/** The file through the stand-in of the converter: its parts in words, or why nothing of it was read. */
const PARTS = join(import.meta.dir, 'converters', 'parts.ts')
const limits = { timeoutMs: 20_000, maxChars: 1000, maxRssMb: 1024 }
const standIn = (plan: Record<string, unknown>, more: Partial<typeof limits> = {}) => processExtractor({ ...limits, ...more, command: [process.execPath, PARTS, JSON.stringify(plan)] })
const NOTHING = new Uint8Array([1])
async function readingOf(extractor: KnowledgeExtractor, from = 1): Promise<string[] | string> {
  const said: string[] = []
  const words = (one: FileReading) => ('total' in one ? `of ${one.total}` : one.left ? `${one.part} ${one.left}` : one.markdown.trim())
  try {
    for await (const one of extractor.parts(NOTHING, PDF, { from, signal })) said.push(words(one))
    return said
  } catch (err) {
    return err instanceof ExtractError ? err.reason : `${(err as Error).name} after ${said.length}`
  }
}

describe('a part that stops the converter', () => {
  test('is left out, and the parts after it are read', async () => {
    const [crash, sleep, flood] = await Promise.all([readingOf(standIn({ total: 4, crash: [2] })), readingOf(standIn({ total: 3, sleep: [1] }, { timeoutMs: 1500 })), readingOf(standIn({ total: 3, flood: [3] }))])
    expect(crash).toEqual(['of 4', 'part 1', '2 convert_error', 'part 3', 'part 4'])
    expect(sleep).toEqual(['of 3', '1 timeout', 'part 2', 'part 3'])
    expect(flood).toEqual(['of 3', 'part 1', 'part 2', '3 too_large'])
  }, 60_000)

  test('a converter that only had read too much is followed by a new one, and no part is missing', async () => {
    expect(await readingOf(standIn({ total: 5, dies: 2 }))).toEqual(['of 5', 'part 1', 'part 2', 'part 3', 'part 4', 'part 5'])
  }, 60_000)

  test('a file of one part, or one that cannot be opened, fails with the reason', async () => {
    const answers = await Promise.all([readingOf(standIn({ total: 1, crash: [1] })), readingOf(standIn({ total: 1, sleep: [1] }, { timeoutMs: 1500 })), readingOf(standIn({ total: 1, flood: [1] })), readingOf(standIn({ total: 3, locked: true }))])
    expect(answers).toEqual(['convert_error', 'timeout', 'too_large', 'needs_password'])
  }, 60_000)

  test('from a certain part on', async () => {
    expect(await readingOf(standIn({ total: 4 }), 3)).toEqual(['of 4', 'part 3', 'part 4'])
  }, 60_000)

  test('work that is stopped from outside is no fault of the file', async () => {
    const stop = new AbortController()
    const seen: number[] = []
    const reading = (async () => {
      for await (const one of standIn({ total: 3, sleep: [2] }).parts(NOTHING, PDF, { from: 1, signal: stop.signal })) if ('part' in one && seen.push(one.part) === 1) stop.abort()
    })()
    await expect(reading).rejects.toThrow(ExtractUnavailable)
    expect(seen).toEqual([1])
  }, 60_000)
})

describe('the whole file, whatever stopped on the way', () => {
  /** An extractor that answers these parts, and remembers from which one it was asked. */
  function fake(total: number, left: Record<number, ExtractFailure> = {}, converterVersion = 14): { extractor: KnowledgeExtractor; asked: number[] } {
    const asked: number[] = []
    const extractor = {
      async *parts(_bytes: Uint8Array, _type: string, { from }: { from: number }): AsyncGenerator<FileReading> {
        asked.push(from)
        yield { total, converterVersion, personalData: null }
        for (let n = from; n <= total; n++) yield left[n] ? partLeftOut(n, left[n]) : part(n)
      },
    } as unknown as KnowledgeExtractor
    return { extractor, asked }
  }
  const read = (extractor: KnowledgeExtractor, more: Partial<ReadInParts<never>> = {}) => readInParts<never>(extractor, NOTHING, PDF, { maxChars: 1000, signal, ...more })
  const reasonOf = (reading: Promise<unknown>) => reading.then(() => 'read', (err: unknown) => (err instanceof ExtractError ? err.reason : String(err)))

  test('what an earlier run read is not read again', async () => {
    const { extractor, asked } = fake(4)
    const result = await read(extractor, { kept: { total: 4, converterVersion: 14, parts: [part(1), part(2)] } })
    expect([result.markdown, asked]).toEqual(['part 1\npart 2\npart 3\npart 4\n', [3]])
    expect((await read(extractor, { kept: { total: 4, converterVersion: 14, parts: [1, 2, 3, 4].map((n) => part(n)) } })).markdown).toBe(result.markdown)
  })

  test('what another converter read is read again from the start', async () => {
    const { extractor, asked } = fake(4)
    let dropped = 0
    const result = await read(extractor, { kept: { total: 4, converterVersion: 13, parts: [part(1, 'old\n')] }, outdated: async () => void (dropped += 1) })
    expect([result.markdown, asked, dropped]).toEqual(['part 1\npart 2\npart 3\npart 4\n', [2, 1], 1])
  })

  test('between two parts the reading can be ended', async () => {
    const { extractor } = fake(5)
    const counts: number[] = []
    const ended = await readInParts<'enough'>(extractor, NOTHING, PDF, { maxChars: 1000, signal, between: async (_start, parts) => (counts.push(parts.length), parts.length === 3 ? 'enough' : null) })
    expect([ended, counts]).toEqual(['enough', [1, 2, 3]])
  })

  test('more text than is kept of one file is left out and named', async () => {
    const result = await read(fake(9).extractor, { maxChars: 30 })
    expect(result.markdown).toBe('part 1\npart 2\npart 3\npart 4\n')
    expect(result.report as unknown[]).toContainEqual({ code: 'pages_left_out', count: 5, places: ['pages 5 to 9'] })
  })

  test('a file of which no part can be read fails; so does one that stops the converter again and again', async () => {
    const all = Object.fromEntries([1, 2, 3].map((n) => [n, 'convert_error' as const]))
    const many = (reason: ExtractFailure, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 2, reason]))
    expect(await reasonOf(read(fake(3, all).extractor))).toBe('convert_error')
    expect(await reasonOf(read(fake(50, many('timeout', STOPPED_MAX + 1)).extractor))).toBe('timeout')
    // pages that are only broken cost no time: the rest of the file is worth reading
    expect(await reasonOf(read(fake(50, many('convert_error', STOPPED_MAX + 1)).extractor))).toBe('read')
  })

  test('an extract service from before is asked for the whole file', async () => {
    const older = { parts: () => (async function* () { throw new ExtractUnavailable('the extract service answered 404', 404) })(), extract: async () => ({ markdown: 'whole', report: [], converterVersion: 13 }) } as unknown as KnowledgeExtractor
    expect((await read(older)).markdown).toBe('whole')
  })

  test('the switch, the types and the limits', async () => {
    const long: LongFileSettings = { enabled: (orgId) => orgId === 'on', maxBytes: 200 * MiB, maxChars: 1000 }
    const d = { config: { fileMaxBytes: 50 * MiB }, long }
    expect(['on', 'off'].map((org) => [PDF, DOCX, 'text/plain', 'text/csv'].map((type) => fileLimit(d, org, type) / MiB))).toEqual([[200, 200, 50, 50], [50, 50, 50, 50]])
    expect([storedLimit(d) / MiB, storedLimit({ config: d.config }) / MiB]).toEqual([200, 50])
    expect(fileLimit({ ...d, config: { fileMaxBytes: 300 * MiB } }, 'on', PDF) / MiB).toBe(300)
    expect([isReadInParts(long, 'on', PDF), isReadInParts(long, 'on', 'text/html'), isReadInParts(long, 'off', PDF), isReadInParts(undefined, 'on', PDF)]).toEqual([true, false, false, false])
    const extractor = { ...fake(2).extractor, extract: async () => ({ markdown: 'at once', report: [], converterVersion: 14 }) } as unknown as KnowledgeExtractor
    const again = (org: string) => readAgain({ extractor, long }, org, NOTHING, PDF, signal).then((r) => r.markdown)
    expect([await again('on'), await again('off')]).toEqual(['part 1\npart 2\n', 'at once'])
    expect([DEFAULT_KNOWLEDGE_CONFIG.largeFileMaxBytes / MiB, DEFAULT_KNOWLEDGE_CONFIG.largeFileMaxChars]).toEqual([200, 10_000_000])
  })
})

describe('files through the real converter', () => {
  const extractor = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const TOKEN = 'k'.repeat(24) + 'ExtractToken42'
  let server: ReturnType<typeof Bun.serve>
  let remote: KnowledgeExtractor
  beforeAll(() => {
    server = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 8 * MiB, extractor }) })
    remote = serviceExtractor({ url: `http://127.0.0.1:${server.port}`, token: TOKEN, timeoutMs: 30_000, maxChars: 2_000_000 })
  })
  afterAll(() => void server?.stop(true))
  const inParts = (from: KnowledgeExtractor, bytes: Uint8Array, type: string) => readInParts(from, bytes, type, { maxChars: 10_000_000, signal })

  test('a PDF with a broken page keeps every other page, and the file names the one that is missing', async () => {
    const pages = Array.from({ length: 12 }, (_, i) => ({ lines: [`This is page ${i + 1} of the manual.`, ...Array.from({ length: 6 }, () => 'The pump runs until the tank is full, then it stops by itself.')], damaged: i === 6 }))
    const [here, there] = await Promise.all([inParts(extractor, pdfFile(pages), PDF), inParts(remote, pdfFile(pages), PDF)])
    expect(there).toEqual(here)
    expect([...here.markdown.matchAll(/This is page (\d+) of/g)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12])
    expect(here.report as unknown[]).toEqual([{ code: 'pages_left_out', count: 1, places: ['page 7'] }])
  }, 60_000)

  test('a long Word file in parts says what it says as a whole', async () => {
    // over 2,000,000 characters of XML, so it is cut
    const long = Array.from({ length: 300 }, (_, i) => `${heading(`Chapter ${i + 1}`)}${Array.from({ length: 60 }, (_, k) => p(run(`Chapter ${i + 1}, paragraph ${k + 1}: the pump runs until the tank is full, then it stops.`))).join('')}`).join('')
    const bytes = wordFile({ body: `${long}${section('')}` })
    const starts: number[] = []
    for await (const said of extractor.parts(bytes, DOCX, { from: 1 })) starts.push('total' in said ? said.total : said.part)
    expect([starts[0]! >= 3, starts.slice(1)]).toEqual([true, Array.from({ length: starts[0]! }, (_, i) => i + 1)])
    const [here, there] = [await inParts(extractor, bytes, DOCX), await inParts(remote, bytes, DOCX)]
    expect(there).toEqual(here)
    expect(here.report).toEqual([])
    expect([...here.markdown.matchAll(/^# Chapter (\d+)$/gm)].map((m) => Number(m[1]))).toEqual(Array.from({ length: 300 }, (_, i) => i + 1))
    expect(here.markdown).toBe((await convertFile(bytes, DOCX)).markdown)
    expect(here.markdown).toContain('Chapter 300, paragraph 60: the pump')
  }, 60_000)

  test('a text of many megabytes is read whole, where it was too large before', async () => {
    const text = Array.from({ length: 2600 }, (_, i) => `## Entry ${i + 1}\n\n${'The service was restarted and answered again. '.repeat(20)}\n`).join('\n')
    expect(text.length).toBeGreaterThan(2_000_000)
    const bytes = new TextEncoder().encode(text)
    await expect(extractor.extract(bytes, 'text/markdown')).rejects.toThrow(ExtractError)
    expect((await inParts(extractor, bytes, 'text/markdown')).markdown).toBe(text)
  }, 60_000)

  test('a file with a password is read part by part with it, through the service too', async () => {
    const bytes = new Uint8Array(await Bun.file(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'locked', 'rate-limits.pdf')).arrayBuffer())
    const ask = (from: KnowledgeExtractor, password?: string) => readInParts(from, bytes, PDF, { maxChars: 1_000_000, signal, password }).then((r) => r.markdown.includes('600 requests a minute'), (err: unknown) => (err as ExtractError).reason)
    expect(await Promise.all([ask(extractor), ask(extractor, 'maple-43'), ask(extractor, 'maple-42'), ask(remote), ask(remote, 'maple-43'), ask(remote, 'maple-42')])).toEqual(['needs_password', 'wrong_password', true, 'needs_password', 'wrong_password', true])
  }, 60_000)
})
