/**
 * The extract service of SAG-02 step 5 (`KNOWLEDGE_EXTRACT_MODE=service`): both `KnowledgeExtractor`s give the same
 * Markdown and reading report (DRD-1) for each fixture; the bearer token is checked (none or a wrong one: 401, nothing converted); the service
 * answers 415 and 413 before converting; its failures come back as the same reasons; and the service started as its
 * own process refuses an environment with platform credentials and serves with only its own variables. Scanned pages
 * (DRD-5) come back one by one, and a page that is damaged, too slow or too large does not cost the others.
 * DRD-11: the files attached to an email come through it, and it says whether it can read old Office files.
 * LNG-1.2: files are converted within the same limits while the model computes vectors, and neither waits for the other.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { serviceEmbedder } from '../embed/service.ts'
import { createExtractService, forbiddenVariables, hasToken } from '../extract-service.ts'
import { residentBytes } from '../converter-process.ts'
import { ExtractError, ExtractUnavailable, PAGES_HEADER, PICTURE_HEADER, processExtractor, serviceExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { readAttached } from '../attached-files.ts'
import { PHOTO_KEY, PHOTO_TYPE } from '../pictures/phone-photo.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import type { PageResult } from '../recognise/pages.ts'
import { FIXTURE_TYPES, notesOf } from './fixture-types.ts'
import { filledPdf } from '@nexgile/file-readers/testing/filled-pdf'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { OLD_OFFICE } from '@nexgile/file-readers/testing/old-office-files'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const CONVERTERS = join(import.meta.dir, 'converters')
const SERVICE = join(import.meta.dir, '..', 'extract-service.ts')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const TOKEN = 'k'.repeat(24) + 'ExtractToken42'

const local = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
let converted = 0
const counting: KnowledgeExtractor = { ...local, extract: (b, t, o) => (converted++, local.extract(b, t, o)) }

let server: ReturnType<typeof Bun.serve>
let url = ''
beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 4 * 1024 * 1024, extractor: counting }) })
  url = `http://127.0.0.1:${server.port}`
})
afterAll(() => {
  void server?.stop(true)
})

const remote = (token = TOKEN) => serviceExtractor({ url, token, timeoutMs: 30_000, maxChars: 2_000_000 })

describe('both extractors give the same Markdown and the same report', () => {
  for (const f of FIXTURE_TYPES) {
    test(f.file, async () => {
      const [a, b] = await Promise.all([local.extract(fixture(f.file), f.type), remote().extract(fixture(f.file), f.type)])
      expect(b.markdown).toBe(a.markdown)
      expect(b.report).toEqual(a.report)
      expect(b.report as unknown[]).toEqual(notesOf(f))
      expect([a.converterVersion, b.converterVersion]).toEqual([KNOWLEDGE_CONVERTER_VERSION, KNOWLEDGE_CONVERTER_VERSION])
      for (const s of f.expect) expect(b.markdown).toContain(s)
    }, 60_000)
  }
})

describe('files and vectors at the same time (LNG-1.2)', () => {
  /** The service with this extractor and a model that answers when it is told to. */
  function both(extractor: KnowledgeExtractor) {
    const model = serviceEmbedder({ url: 'http://127.0.0.1:1', token: TOKEN }).model
    let asked = 0
    let answer = () => {}
    const told = new Promise<void>((resolve) => (answer = resolve))
    const embedder: KnowledgeEmbedder = { model, warm: () => undefined, close: async () => undefined, embed: async (_kind, texts) => ((asked += texts.length), await told, texts.map(() => new Float32Array(384).fill(0.05))) }
    const s = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 4 * 1024 * 1024, extractor, embedder }) })
    const at = { url: `http://127.0.0.1:${s.port}`, token: TOKEN }
    return { convert: serviceExtractor({ ...at, timeoutMs: 30_000, maxChars: 2_000_000 }), vectors: serviceEmbedder(at), asked: () => asked, answer: () => answer(), stop: () => s.stop(true) }
  }
  const pdf = 'application/pdf'

  test('a file is converted while passages are computed, and its time and text limits hold', async () => {
    const limits = { timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 }
    for (const [options, reason] of [[limits, null], [{ ...limits, timeoutMs: 1 }, 'timeout'], [{ ...limits, maxChars: 100 }, 'too_large']] as const) {
      const s = both(processExtractor(options))
      try {
        const vectors = s.vectors.embed('passage', Array.from({ length: 16 }, (_, i) => `Passage ${i}`))
        while (s.asked() < 16) await Bun.sleep(5)
        const got = await s.convert.extract(fixture('rate-limits.pdf'), pdf).then((r) => r.markdown, (err: unknown) => (err as ExtractError).reason)
        if (reason) expect(got).toBe(reason)
        else expect(got).toContain('600 requests a minute')
        s.answer()
        expect((await vectors).map((v) => v?.length)).toEqual(Array.from({ length: 16 }, () => 384))
      } finally {
        await s.stop()
      }
    }
  }, 60_000)

  test('passages are computed while a file is converted', async () => {
    let done = () => {}
    const s = both({ ...local, extract: () => new Promise((resolve) => (done = () => resolve({ markdown: 'text', report: [], converterVersion: KNOWLEDGE_CONVERTER_VERSION }))) })
    try {
      const file = s.convert.extract(fixture('rate-limits.pdf'), pdf)
      s.answer()
      expect(await s.vectors.embed('passage', ['one'])).toHaveLength(1)
      done()
      expect((await file).markdown).toBe('text')
    } finally {
      await s.stop()
    }
  })
})

describe('the token', () => {
  test('no token, a wrong one or another scheme: 401 and nothing converted', async () => {
    const before = converted
    for (const authorization of [null, `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, `Basic ${TOKEN}`, 'Bearer ']) {
      const res = await fetch(`${url}/v1/extract`, { method: 'POST', headers: { 'content-type': 'text/markdown', ...(authorization ? { authorization } : {}) }, body: fixture('notes.md') })
      expect([authorization, res.status]).toEqual([authorization, 401])
    }
    expect(converted).toBe(before)
    const err = await remote('w'.repeat(40)).extract(fixture('notes.md'), 'text/markdown').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractUnavailable)
    expect(converted).toBe(before)
  })

  test('hasToken compares hashes (same time for any length) and only Bearer', () => {
    expect(hasToken(`Bearer ${TOKEN}`, TOKEN)).toBe(true)
    expect(hasToken(`bearer ${TOKEN}`, TOKEN)).toBe(false)
    expect(hasToken(TOKEN, TOKEN)).toBe(false)
    expect(hasToken(null, TOKEN)).toBe(false)
    expect(() => createExtractService({ token: 'short', maxBytes: 1, extractor: counting })).toThrow()
  })
})

describe('answers', () => {
  const post = (body: Uint8Array, type: string) => fetch(`${url}/v1/extract`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': type }, body })

  test('another type: 415; above the size limit: 413; both before converting', async () => {
    const before = converted
    expect((await post(fixture('notes.md'), 'application/x-msdownload')).status).toBe(415)
    expect((await post(new Uint8Array(4 * 1024 * 1024 + 1), 'text/plain')).status).toBe(413)
    expect(converted).toBe(before)
    expect((await fetch(`${url}/healthz`)).status).toBe(200)
    expect((await fetch(`${url}/v1/extract`)).status).toBe(405)
  })

  test("a converter failure comes back as its reason, and the client throws the same ExtractError", async () => {
    const failing = Bun.serve({
      port: 0,
      fetch: createExtractService({ token: TOKEN, maxBytes: 1024 * 1024, extractor: processExtractor({ timeoutMs: 500, maxChars: 1000, maxRssMb: 1024, command: [process.execPath, join(CONVERTERS, 'sleep.ts')] }) }),
    })
    try {
      const err = await serviceExtractor({ url: `http://127.0.0.1:${failing.port}`, token: TOKEN, timeoutMs: 500, maxChars: 1000 })
        .extract(fixture('notes.md'), 'text/markdown')
        .catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ExtractError)
      expect((err as ExtractError).reason).toBe('timeout')
    } finally {
      void failing.stop(true)
    }
  }, 30_000)

  test('a service of another release: an answer without a report is an empty report of an unknown converter, a note this release does not know is left out', async () => {
    const answers = async (body: unknown) => serviceExtractor({ url: 'http://extract.test', token: TOKEN, timeoutMs: 1000, maxChars: 1000, fetch: (async () => Response.json(body)) as unknown as typeof fetch }).extract(fixture('notes.md'), 'text/markdown')
    expect(await answers({ markdown: '# Notes' })).toEqual({ markdown: '# Notes', report: [], converterVersion: null })
    expect(await answers({ markdown: '', report: [{ code: 'no_text', count: 1, places: [] }, { code: 'not_known_yet', count: 4, places: ['page 1'] }], converterVersion: 9 })).toEqual({
      markdown: '',
      report: [{ code: 'no_text', count: 1, places: [] }],
      converterVersion: 9,
    })
    for (const body of [{ report: [] }, ['x'], 'text']) expect(await answers(body).catch((e: unknown) => e)).toBeInstanceOf(ExtractUnavailable)
  })

  test('a service that does not answer is ExtractUnavailable (the job retries), not a failed file', async () => {
    const err = await serviceExtractor({ url: 'http://127.0.0.1:1', token: TOKEN, timeoutMs: 1000, maxChars: 1000 })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractUnavailable)
  })
})

describe('old Office files and saved emails (DRD-11)', () => {
  const DOC = 'application/msword'
  const EMAIL = 'message/rfc822'
  const doc = () => new Uint8Array(readFileSync(join(OLD_OFFICE, 'terms.doc')))
  /** A service with this extractor, and its client. */
  async function serving<T>(extractor: KnowledgeExtractor, work: (client: KnowledgeExtractor, at: string) => Promise<T>): Promise<T> {
    const s = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 4 * 1024 * 1024, extractor }) })
    try {
      return await work(serviceExtractor({ url: `http://127.0.0.1:${s.port}`, token: TOKEN, timeoutMs: 30_000, maxChars: 2_000_000 }), `http://127.0.0.1:${s.port}`)
    } finally {
      await s.stop(true)
    }
  }

  test('both extractors give the same files attached to an email or a PDF; another type and a damaged email are refused', async () => {
    const email = emlFile({ subject: 'Offer', text: 'See the files.', attachments: [{ name: 'prices.pdf', bytes: fixture('rate-limits.pdf') }, { name: 'a.txt', bytes: 'one' }, { name: 'tool.exe', bytes: 'MZ' }] })
    const [here, there] = await Promise.all([local.attachments(email, EMAIL), remote().attachments(email, EMAIL)])
    expect(here.map((f) => [f.name, f.contentType, f.bytes.byteLength])).toEqual([['prices.pdf', 'application/pdf', fixture('rate-limits.pdf').byteLength], ['a.txt', 'text/plain', 3]])
    expect(there).toEqual(here)
    const pdf = filledPdf([{ words: [[72, 760, 'See the files']] }], [{ name: 'a.txt', content: 'one' }, { name: 'plan.dwg', content: 'x' }, { name: 'empty.csv', content: '' }])
    const inPdf = await local.attachments(pdf, 'application/pdf')
    expect(inPdf.map((f) => [f.name, f.contentType, f.bytes.byteLength])).toEqual([['a.txt', 'text/plain', 3], ['empty.csv', 'text/csv', 0]])
    expect(await remote().attachments(pdf, 'application/pdf')).toEqual(inPdf)
    for (const e of [local, remote()]) expect(((await e.attachments(new Uint8Array([1, 2, 3]), EMAIL).catch((err: unknown) => err)) as ExtractError).reason).toBe('convert_error')
    const other = await fetch(`${url}/v1/attachments`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'text/markdown' }, body: fixture('notes.md') })
    expect(other.status).toBe(415)
  }, 60_000)

  test('without LibreOffice the service says so and answers 415 for an old file; the client knows, and asks once a minute at most', async () => {
    const without: KnowledgeExtractor = { ...local, reads: async (type) => type !== DOC }
    await serving(without, async (client, at) => {
      expect(await (await fetch(`${at}/healthz`)).json()).toEqual({ ok: true, oldOffice: false, recordings: false })
      const res = await fetch(`${at}/v1/extract`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': DOC }, body: doc() })
      expect(res.status).toBe(415)
      expect([await client.reads(DOC), await client.reads('application/pdf'), await client.reads(EMAIL)]).toEqual([false, true, true])
    })
    await serving({ ...local, reads: async () => true }, async (client, at) => {
      expect(await (await fetch(`${at}/healthz`)).json()).toEqual({ ok: true, oldOffice: true, recordings: false })
      expect(await client.reads(DOC)).toBe(true)
    })
    let asked = 0
    const answering = (answer: () => Response | Promise<Response>) => serviceExtractor({ url: 'http://extract.test', token: TOKEN, timeoutMs: 1000, maxChars: 1000, fetch: (async () => (asked++, answer())) as unknown as typeof fetch })
    const older = answering(() => Response.json({ ok: true }))
    expect(await Promise.all([older.reads(DOC), older.reads(DOC), older.reads(DOC)])).toEqual([false, false, false])
    expect(await older.reads(DOC)).toBe(false)
    expect(asked).toBe(1)
    // a service that is starting: the file is taken, and waits for it like any other
    expect(await answering(() => Promise.reject(new Error('refused'))).reads(DOC)).toBe(true)
  }, 30_000)

  test.skipIf(process.platform === 'win32')('an old file that hangs is stopped at the time limit, and the next one converts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-office-'))
    const before = process.env.PATH
    const officeDoes = (script: string) => writeFileSync(join(dir, 'soffice'), `#!/bin/sh\nfor last; do :; done\n${script}\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'answer.docx'), fixture('word-struck.docx'))
    process.env.PATH = `${dir}${delimiter}${before}`
    try {
      await serving(processExtractor({ timeoutMs: 3_000, maxChars: 2_000_000, maxRssMb: 1024 }), async (client) => {
        officeDoes('sleep 60')
        expect(((await client.extract(doc(), DOC).catch((err: unknown) => err)) as ExtractError).reason).toBe('timeout')
        officeDoes(`mkdir -p "$(dirname "$last")/out"; cp ${dir}/answer.docx "$(dirname "$last")/out/file.docx"`)
        expect((await client.extract(doc(), DOC)).markdown).toContain('~~Refunds within 14 days~~ (removed)')
      })
    } finally {
      process.env.PATH = before
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('a picture of a file (DRD-8)', () => {
  const PDF = 'application/pdf'
  const get = (key: string | null, token = TOKEN) => fetch(`${url}/v1/picture`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': PDF, ...(key === null ? {} : { [PICTURE_HEADER]: key }) }, body: fixture('pictures.pdf') })

  test('both extractors give the same picture for its key, and null for one the file does not have', async () => {
    const { pictures } = await remote().extract(fixture('pictures.pdf'), PDF)
    expect(pictures).toHaveLength(2)
    const [here, there, none] = await Promise.all([
      local.picture(fixture('pictures.pdf'), PDF, pictures![0]!.key),
      remote().picture(fixture('pictures.pdf'), PDF, pictures![0]!.key),
      remote().picture(fixture('pictures.pdf'), PDF, 'f'.repeat(32)),
    ])
    expect([...here!.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG')
    expect(there).toEqual(here)
    expect(none).toBeNull()
  }, 60_000)

  test('no key or one that is none: 400; another token: 401; a file that cannot be opened is the same error on both sides', async () => {
    expect((await get(null)).status).toBe(400)
    expect((await get('../../etc/passwd')).status).toBe(400)
    expect((await get('a'.repeat(32), `${TOKEN}x`)).status).toBe(401)
    expect((await get('f'.repeat(32))).status).toBe(204)
    const broken = fixture('pictures.pdf').slice(0, 40)
    const errors = await Promise.all([local, remote()].map((e) => e.picture(broken, PDF, 'a'.repeat(32)).catch((err: unknown) => err)))
    expect(errors.map((e) => (e instanceof ExtractError ? e.reason : e))).toEqual([(errors[0] as ExtractError).reason, (errors[0] as ExtractError).reason])
  }, 60_000)
})

describe('photos of iPhones (HEIC)', () => {
  const EMAIL = 'message/rfc822'
  const photo = () => madeUpPicture('photo.heic').bytes()
  const formOf = async (bytes: Uint8Array) => {
    const { format, width, height } = await new Bun.Image(bytes).metadata()
    return [format, width, height]
  }

  test('attached to an email they come back as JPEG files, by what is in them and not by their names; one that cannot be opened stays as one that cannot be read', async () => {
    const heic = await photo()
    const small = new Uint8Array(await new Bun.Image(await madeUpPicture('photo-24.jpg').bytes()).resize(300).jpeg().bytes())
    const email = emlFile({
      subject: 'Receipts',
      text: 'See the photos.',
      attachments: [
        { name: 'IMG_0001.HEIC', type: 'image/heic', bytes: heic },
        { name: 'IMG_0002.jpg', type: 'image/jpeg', bytes: heic },
        { name: 'IMG_0003.jpg', type: 'image/jpeg', bytes: small },
        { name: 'broken.heic', type: 'image/heic', bytes: heic.subarray(0, 900) },
        { name: 'words.heif', bytes: 'no photo' },
      ],
    })
    const [here, there] = await Promise.all([local.attachments(email, EMAIL), remote().attachments(email, EMAIL)])
    expect(there).toEqual(here)
    expect(here.map((f) => [f.name, f.contentType, f.bytes.byteLength > 0, f.isMade ?? false])).toEqual([
      ['IMG_0001.jpg', 'image/jpeg', true, true],
      ['IMG_0002.jpg', 'image/jpeg', true, true],
      ['IMG_0003.jpg', 'image/jpeg', true, false],
      ['broken.heic', 'image/jpeg', false, false],
      ['words.heif', 'image/jpeg', false, false],
    ])
    expect(here[2]!.bytes).toEqual(small)
    expect(await formOf(here[0]!.bytes)).toEqual(['jpeg', 1654, 2339])
    // the text of the email names them as they were sent
    expect((await local.extract(email, EMAIL)).markdown).toContain('IMG_0001.HEIC')
  }, 60_000)

  test('one photo alone is a JPEG on both sides; another question about it is 415, a damaged one the same error', async () => {
    const heic = await photo()
    const [here, there] = await Promise.all([local.picture(heic, PHOTO_TYPE, PHOTO_KEY), remote().picture(heic, PHOTO_TYPE, PHOTO_KEY)])
    expect(there).toEqual(here)
    expect(await formOf(here!)).toEqual(['jpeg', 1654, 2339])
    for (const e of [local, remote()]) expect(((await e.picture(heic.subarray(0, 900), PHOTO_TYPE, PHOTO_KEY).catch((err: unknown) => err)) as ExtractError).reason).toBe('convert_error')
    for (const path of ['/v1/extract', '/v1/attachments', '/v1/recognise']) {
      const res = await fetch(`${url}${path}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': PHOTO_TYPE, [PAGES_HEADER]: '1' }, body: heic })
      expect([path, res.status]).toEqual([path, 415])
    }
  }, 60_000)

  test('48 million dots have room in the memory of the converter, and a photo that comes too late is named as one that cannot be read', async () => {
    const large = await local.picture(await madeUpPicture('photo-48.heic').bytes(), PHOTO_TYPE, PHOTO_KEY)
    expect(await formOf(large!)).toEqual(['jpeg', 4096, 3072])
    const late = await readAttached(emlFile({ text: 'x', attachments: [{ name: 'a.heic', bytes: await photo() }] }), EMAIL, 0)
    expect(late.map((f) => [f.name, f.bytes.byteLength])).toEqual([['a.heic', 0]])
  }, 60_000)
})

describe('scanned pages', () => {
  const PDF = 'application/pdf'
  const all = async (results: AsyncIterable<PageResult>) => {
    const out: PageResult[] = []
    for await (const r of results) out.push(r)
    return out
  }
  const post = (body: Uint8Array, type: string, pages: string | null, token = TOKEN) =>
    fetch(`${url}/v1/recognise`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type, ...(pages === null ? {} : { [PAGES_HEADER]: pages }) }, body })
  /** A service whose pages are read by the script converters/pages.ts, and its client. */
  async function withPages<T>(plan: object, limits: { pageTimeoutMs?: number; maxRssMb?: number }, work: (client: KnowledgeExtractor, spawned: number[]) => Promise<T>): Promise<T> {
    const spawned: number[] = []
    const extractor = processExtractor({
      timeoutMs: 1000,
      maxChars: 1000,
      maxRssMb: limits.maxRssMb ?? 1024,
      rssIntervalMs: 50,
      onSpawn: (pid) => spawned.push(pid),
      recognise: { pageTimeoutMs: limits.pageTimeoutMs ?? 20_000, command: [process.execPath, join(CONVERTERS, 'pages.ts'), JSON.stringify(plan)] },
    })
    const other = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 1024, extractor }) })
    try {
      return await work(serviceExtractor({ url: `http://127.0.0.1:${other.port}`, token: TOKEN, timeoutMs: 1000, maxChars: 1000, pageTimeoutMs: 20_000 }), spawned)
    } finally {
      void other.stop(true)
    }
  }
  const good = (page: number): PageResult => ({ page, text: `page ${page}`, confidence: 90 })

  test('one page of a scan: its text and how sure it is; a damaged page fails and the next one is read', async () => {
    const [page] = await all(remote().recognise(fixture('scan-2-pages.pdf'), PDF, [2]))
    expect(page).toMatchObject({ page: 2 })
    // without its full stop, which is read as a comma since German comes before English (readingOrder)
    expect((page as { text: string }).text).toContain('The monthly fee is 4,200 euros')
    expect((page as { confidence: number }).confidence).toBeGreaterThan(80)
    const file = pdfFile([{ lines: ['Hall 1 is closed'] }, { lines: ['lost'], damaged: true }, { lines: ['Hall 3 is open'] }])
    expect((await all(remote().recognise(file, PDF, [1, 2, 3]))).map((r) => ('text' in r ? r.text : r.failed))).toEqual(['Hall 1 is closed', 'convert_error', 'Hall 3 is open'])
  }, 60_000)

  test('each page has the time limit for itself; the page that is too slow fails alone', async () => {
    await withPages({ sleep: [2] }, { pageTimeoutMs: 1500 }, async (client) => {
      expect(await all(client.recognise(new Uint8Array(3), PDF, [1, 2, 3]))).toEqual([good(1), { page: 2, failed: 'timeout' }, good(3)])
    })
  }, 30_000)

  test.if(process.platform === 'linux')('the page that needs too much memory fails alone, and so does one that crashes the engine', async () => {
    await withPages({ allocate: [1], crash: [3] }, { maxRssMb: 200 }, async (client) => {
      expect(await all(client.recognise(new Uint8Array(3), PDF, [1, 2, 3, 4]))).toEqual([{ page: 1, failed: 'too_large' }, good(2), { page: 3, failed: 'convert_error' }, good(4)])
    })
  }, 30_000)

  test('more pages than one request takes: asked for in parts, answered in order', async () => {
    await withPages({}, {}, async (client, spawned) => {
      const pages = Array.from({ length: 120 }, (_, i) => i + 1)
      expect((await all(client.recognise(new Uint8Array(3), PDF, pages))).map((r) => r.page)).toEqual(pages)
      expect(spawned).toHaveLength(3)
    })
  }, 30_000)

  test('platform-api going away stops the page at hand', async () => {
    await withPages({ sleep: [2] }, {}, async (client, spawned) => {
      for await (const r of client.recognise(new Uint8Array(3), PDF, [1, 2])) {
        expect(r).toEqual(good(1))
        break
      }
      let gone = false
      for (let i = 0; i < 100 && !gone; i++) {
        await Bun.sleep(50)
        gone = (await residentBytes(spawned[0]!)) === null
      }
      expect(gone).toBe(true)
    })
  }, 30_000)

  test('without the token 401, without pages 400, for a type without pages 415, for a file that cannot be opened 422', async () => {
    const pdf = fixture('scan-2-pages.pdf')
    expect((await post(pdf, PDF, '1', 'w'.repeat(40))).status).toBe(401)
    for (const pages of [null, '', '0', '1,1', 'all']) expect([pages, (await post(pdf, PDF, pages)).status]).toEqual([pages, 400])
    expect((await post(fixture('notes.md'), 'text/markdown', '1')).status).toBe(415)
    const refused = await post(fixture('notes.md'), PDF, '1')
    expect([refused.status, await refused.json()]).toEqual([422, { reason: 'convert_error' }])
    const err = await all(remote().recognise(fixture('notes.md'), PDF, [1])).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractError)
  }, 30_000)

  test('an answer that ends early, or a service of an older release, is ExtractUnavailable: the job goes on later', async () => {
    const answering = (res: () => Response) => serviceExtractor({ url: 'http://extract.test', token: TOKEN, timeoutMs: 1000, maxChars: 1000, fetch: (async () => res()) as unknown as typeof fetch })
    const seen: PageResult[] = []
    const err = await (async () => {
      for await (const r of answering(() => new Response(`${JSON.stringify(good(1))}\n`)).recognise(new Uint8Array(3), PDF, [1, 2])) seen.push(r)
    })().catch((e: unknown) => e)
    expect(seen).toEqual([good(1)])
    expect(err).toBeInstanceOf(ExtractUnavailable)
    for (const res of [() => Response.json({ error: 'not_found' }, { status: 404 }), () => new Response('no lines'), () => new Response(null)]) {
      expect(await all(answering(res).recognise(new Uint8Array(3), PDF, [1])).catch((e: unknown) => e)).toBeInstanceOf(ExtractUnavailable)
    }
  })
})

describe('the service process and its environment', () => {
  test('forbiddenVariables names database URLs, OBJECT_STORAGE_* and platform keys, and nothing of its own', () => {
    expect(forbiddenVariables({ DATABASE_URL: 'x', TEST_DATABASE_URL: 'y', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'z', PLATFORM_MASTER_KEY: 'k', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, PATH: '/bin', EMPTY_DATABASE_URL: '' })).toEqual([
      'DATABASE_URL',
      'OBJECT_STORAGE_SECRET_ACCESS_KEY',
      'PLATFORM_MASTER_KEY',
      'TEST_DATABASE_URL',
    ])
  })

  test('started with a DATABASE_URL or an OBJECT_STORAGE_* variable it refuses to start, naming them', async () => {
    for (const extra of [{ DATABASE_URL: 'postgres://x@127.0.0.1:1/db' }, { OBJECT_STORAGE_ACCESS_KEY_ID: 'id' }]) {
      const child = Bun.spawn([process.execPath, SERVICE], { env: { PATH: process.env.PATH ?? '', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, KNOWLEDGE_EXTRACT_PORT: '0', ...extra }, stdout: 'pipe', stderr: 'pipe' })
      expect(await child.exited).toBe(78)
      const stderr = await new Response(child.stderr).text()
      expect(stderr).toContain(Object.keys(extra)[0]!)
      expect(stderr).not.toContain(Object.values(extra)[0]!)
    }
  }, 30_000)

  test('with a language of scanned pages that has no file it refuses to start, naming it', async () => {
    const child = Bun.spawn([process.execPath, SERVICE], { env: { PATH: process.env.PATH ?? '', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, KNOWLEDGE_OCR_LANGUAGES: 'eng,fra' }, stdout: 'pipe', stderr: 'pipe' })
    expect(await child.exited).toBe(78)
    expect(await new Response(child.stderr).text()).toContain('KNOWLEDGE_OCR_LANGUAGES: there is no fra.traineddata')
  }, 30_000)

  test('with only its own variables it serves: the ingest side converts a fixture through it', async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const child = Bun.spawn([process.execPath, SERVICE], { env: { PATH: process.env.PATH ?? '', TMPDIR: process.env.TMPDIR ?? '/tmp', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, KNOWLEDGE_EXTRACT_PORT: String(port) }, stdout: 'pipe', stderr: 'pipe' })
    try {
      let up = false
      for (let i = 0; i < 100 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false)
        if (!up) await Bun.sleep(50)
      }
      expect(up).toBe(true)
      const viaService = await serviceExtractor({ url: `http://127.0.0.1:${port}`, token: TOKEN, timeoutMs: 30_000, maxChars: 2_000_000 }).extract(fixture('pricing.xlsx'), FIXTURE_TYPES.find((f) => f.file === 'pricing.xlsx')!.type)
      expect(viaService.markdown).toContain('4711')
    } finally {
      child.kill()
      await child.exited
    }
  }, 30_000)
})
