/**
 * Very long knowledge files against PostgreSQL (DRD-12): a private project with an Editor and a Viewer, the objects service
 * on the in-memory store, and the converter as its own process where a real file is read.
 *
 * - A made-up PDF of 900 pages becomes ready in several runs, a word on page 850 is found, and no page is read twice; a run
 *   that is stopped in the middle is followed by one that goes on after the last page that was kept.
 * - While it is read, the file says how far it is, and the search answers from the version before; the parts are in the
 *   table only until then, whatever the file comes to (ready, a secret, personal data, a failure).
 * - A file that is deleted, or gets another version, while it is read stops there.
 * - 120 MB are accepted for a PDF and 201 MB are not, with the limit in the answer; other types keep their limit, and with
 *   the kill switch off every type does.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { KnowledgeFile, KnowledgeFileDetail, PERSONAL_DATA_KINDS } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { MiB } from '../config.ts'
import { ExtractError, processExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { partLeftOut, type FilePart } from '../file-parts.ts'
import { conversionPlaces, createIngestHandler, type IngestDeps } from '../ingest.ts'
import type { FileReading } from '../parts-run.ts'
import { INGEST_JOB } from '../queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'

setDefaultTimeout(60_000)

const PDF = 'application/pdf'
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

let w: OrgsWorld
let A = ''
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const real = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })

const files = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`
const file = (fileId: string) => `/api/v1/orgs/${A}/knowledge/${fileId}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'long')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const made = await createProject(tx, sctx, owner, { name: 'Long files', key: 'LNG', description: 'DRD-12', visibility: 'private' })
      await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
  await policy('allow')
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})

async function policy(rule: 'allow' | 'ask' | 'refuse'): Promise<void> {
  const res = await w.call(P.admin, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rule])) })
  expect(res.status).toBe(200)
}

/** Uploads a file or a new version of it; its conversion waits in the queue. */
async function upload(name: string, bytes: Uint8Array, contentType = PDF): Promise<string> {
  const res = await w.call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const sent = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await w.fetch(sent.url, { method: 'PUT', headers: { ...sent.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/objects/${sent.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, sent.objectId)
  return sent.fileId
}

/** The conversion's handler over `extractor`; `every`: how often it keeps the parts, `run`: how long a run takes. */
function worker(extractor: KnowledgeExtractor, o: { every?: number; run?: number; isOn?: boolean; maxChars?: number } = {}) {
  const deps: IngestDeps = {
    objects: w.deps.objects,
    extractor,
    config: { fileMaxBytes: 50 * MiB, versionsKept: 20, ingestConcurrency: 2 },
    enabled: () => true,
    long: { enabled: () => o.isOn ?? true, maxBytes: 200 * MiB, maxChars: o.maxChars ?? 10_000_000 },
    auditSink: w.deps.auditSink,
  }
  const ingest = createIngestHandler(deps, conversionPlaces(() => 2), { keepEveryMs: o.every ?? 0, runMs: o.run ?? 60_000 })
  /** Runs the next conversion that waits for the file; null when none does. A run that throws leaves its job, as the queue does. */
  return async (fileId: string, more: { signal?: AbortSignal; attempt?: number } = {}): Promise<string | null> => {
    const [job] = (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at, id limit 1`) as Array<{ id: string; payload: Record<string, unknown> }>
    if (!job) return null
    const outcome = await ingest(job.payload, { orgId: A, db: w.t.db, log: w.deps.logger, signal: more.signal ?? new AbortController().signal, attempt: more.attempt ?? 1, maxAttempts: 3, now: () => new Date(w.clock.now) })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    return outcome
  }
}

const part = (number: number, markdown = `\n\nThe text of page ${number}.`, more: Partial<FilePart> = {}): FilePart => ({ part: number, markdown, notes: [], pictures: [], characters: 200, personalData: [], ...more })
/** A converter whose parts the test hands over, one after the other. */
function told(total: number, reads: (n: number, signal?: AbortSignal) => Promise<FilePart> | FilePart = (n) => part(n)): KnowledgeExtractor & { asked: number[] } {
  const asked: number[] = []
  return {
    ...real,
    asked,
    async *parts(_bytes, _type, { from, signal }): AsyncGenerator<FileReading> {
      asked.push(from)
      yield { total, converterVersion: KNOWLEDGE_CONVERTER_VERSION, personalData: null }
      for (let n = from; n <= total; n++) yield await reads(n, signal)
    },
  }
}
/** The extractor, with the numbers of the parts it answered. `waits`: the parts before which it takes that many milliseconds. */
function counted(extractor: KnowledgeExtractor, waits: Record<number, number> = {}): KnowledgeExtractor & { read: number[] } {
  const read: number[] = []
  return {
    ...extractor,
    read,
    async *parts(...args) {
      for await (const said of extractor.parts(...args)) {
        if ('part' in said) {
          if (waits[said.part]) await Bun.sleep(waits[said.part]!)
          read.push(said.part)
        }
        yield said
      }
    },
  }
}

const detail = async (fileId: string) => {
  const res = await w.call(P.viewer, 'GET', file(fileId))
  expect(res.status).toBe(200)
  return KnowledgeFileDetail.parse(res.body).file
}
const kept = async (fileId: string) => ((await w.t.admin`select version, part from knowledge_parts where file_id = ${fileId} order by version, part`) as Array<{ version: number; part: number }>).map((r) => `${r.version}:${r.part}`)
/** The files that the search finds; one passage ends with the words the next begins with, so a file can have two hits. */
const found = async (q: string) => [...new Set(((await w.call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string }>).map((h) => h.name))]
const manual = (pages: number, words: Record<number, string> = {}) =>
  pdfFile(Array.from({ length: pages }, (_, i) => ({ lines: [`Section ${i + 1} of the manual`, ...Array.from({ length: 12 }, (_, k) => `Step ${k + 1}: the pump runs until the tank is full, then it stops by itself.`), ...(words[i + 1] ? [words[i + 1]!] : [])] })))

describe('a PDF of 900 pages', () => {
  test('becomes ready run after run, a word on page 850 is found, and no page is read twice', async () => {
    const id = await upload('Manual.pdf', manual(900, { 850: 'The word xylophonist is only on this page.' }))
    // two pages take longer than a run may, so there are three runs, or more on a slow machine
    const extractor = counted(real, { 300: 2_100, 600: 2_100 })
    const run = worker(extractor, { every: 40, run: 2_000 })
    const outcomes: Array<string | null> = []
    do outcomes.push(await run(id))
    while (outcomes.at(-1) === 'continues' && outcomes.length < 25)
    expect([outcomes.length > 2, outcomes.at(-1), new Set(outcomes.slice(0, -1))]).toEqual([true, 'ready', new Set(['continues'])])
    expect(await detail(id)).toMatchObject({ status: 'ready', reading: null, readingReport: [] })
    expect(await found('xylophonist')).toEqual(['Manual.pdf'])
    // a run ends right after it kept its parts, so the next one starts with the page after them
    expect(new Set(extractor.read).size).toBe(900)
    expect(extractor.read.length - 900).toBeLessThanOrEqual(outcomes.length)
    expect([await kept(id), await run(id)]).toEqual([[], null])
  })

  test('a run that is stopped in the middle is followed by one that goes on', async () => {
    const id = await upload('Stopped.pdf', manual(300, { 299: 'The word bassoonist is only on this page.' }))
    const stop = new AbortController()
    const first = counted(real)
    // stopped as soon as the converter says page 120: while the run still keeps the pages before, it could read all 300
    const reading = worker({ ...first, async *parts(...args) {
      const heard: FileReading[] = []
      const end = await (async () => {
        for await (const said of first.parts(...args)) {
          heard.push(said)
          if ('part' in said && said.part === 120) stop.abort()
        }
      })().then(() => null, (err: Error) => err)
      yield* heard
      if (end) throw end
    } })(id, { signal: stop.signal })
    await expect(reading).rejects.toThrow('stopped')
    const there = await kept(id)
    expect(there.length).toBeGreaterThanOrEqual(118)
    expect(await detail(id)).toMatchObject({ status: 'processing', reading: { part: there.length, total: 300 } })

    const second = counted(real)
    expect(await worker(second)(id, { attempt: 2 })).toBe('ready')
    expect([second.read[0], second.read.length]).toEqual([there.length + 1, 300 - there.length])
    expect([await found('bassoonist'), await kept(id)]).toEqual([['Stopped.pdf'], []])
  })
})

describe('while a long file is read', () => {
  /** Reads up to page `at` and waits there until the test goes on. */
  function paused(at: number, total: number, extractorOf = (n: number) => part(n)) {
    const [here, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const extractor = told(total, async (n) => {
      if (n === at) {
        here.resolve()
        await go.promise
      }
      return extractorOf(n)
    })
    return { extractor, here: here.promise, go: go.resolve }
  }

  test('it says how far it is, and the version before answers the search until the new one is ready', async () => {
    const id = await upload('Handbook.pdf', manual(3, { 2: 'The word harpsichord is in the first version.' }))
    expect(await worker(real)(id)).toBe('ready')
    expect(await upload('Handbook.pdf', manual(4))).toBe(id)
    const { extractor, here, go } = paused(31, 90, (n) => part(n, n === 90 ? '\n\nThe word clavichord is in the second version.' : undefined))
    const reading = worker(extractor)(id)
    await here
    expect(await detail(id)).toMatchObject({ status: 'processing', currentVersion: 2, reading: { part: 30, total: 90 } })
    const list = await w.call(P.viewer, 'GET', files())
    expect((list.body.items as unknown[]).map((f) => KnowledgeFile.parse(f)).find((f) => f.id === id)?.reading).toEqual({ part: 30, total: 90 })
    expect([await found('harpsichord'), await found('clavichord'), await found('"The text of page 7"')]).toEqual([['Handbook.pdf'], [], []])
    go()
    expect(await reading).toBe('ready')
    expect([await found('harpsichord'), await found('clavichord'), (await detail(id)).reading, await kept(id)]).toEqual([[], ['Handbook.pdf'], null, []])
  })

  test('it is deleted: the run stops, and nothing of it stays', async () => {
    const id = await upload('Deleted.pdf', manual(1))
    const { extractor, here, go } = paused(5, 40, (n) => part(n, `\n\nThe word deletedpage${n}.`))
    const reading = worker(extractor)(id)
    await here
    expect((await w.call(P.editor, 'DELETE', file(id))).status).toBe(204)
    go()
    expect(await reading).toBe('skipped')
    expect((await kept(id)).length).toBeLessThanOrEqual(4)
    expect(await found('deletedpage3')).toEqual([])
  })

  test('a second upload: the run of the first stops, and the new version is read from its start', async () => {
    const id = await upload('Twice.pdf', manual(1))
    const { extractor, here, go } = paused(5, 40)
    const first = worker(extractor)(id)
    await here
    await upload('Twice.pdf', manual(2))
    go()
    expect(await first).toBe('skipped')
    expect(await kept(id)).toEqual(['1:1', '1:2', '1:3', '1:4'])
    expect((await detail(id)).reading).toBeNull()
    const second = told(6)
    expect([await worker(second)(id), second.asked, await kept(id)]).toEqual(['ready', [1], []])
  })

  test('parts that another converter read are not used', async () => {
    const id = await upload('Older.pdf', manual(1))
    const stopping = worker(told(8, (n) => (n === 5 ? Promise.reject(new Error('the instance went away')) : part(n))))(id)
    await expect(stopping).rejects.toThrow('went away')
    await w.t.admin`update knowledge_parts set converter_version = 3, markdown = 'The word tromboneless is from before.' where file_id = ${id}`
    const next = told(8)
    expect([await worker(next)(id, { attempt: 2 }), next.asked]).toEqual(['ready', [5, 1]])
    expect([await found('tromboneless'), (await detail(id)).readingReport]).toEqual([[], []])
  })
})

describe('what a long file can come to', () => {
  const secret = ['ghp', '_', 'R7dK2mPq9XvB4nLw8TzY3cFh6JsA1eUg5oIk'].join('')

  test('a page that cannot be read is named, and the rest is found', async () => {
    const id = await upload('Broken page.pdf', manual(1))
    expect(await worker(told(9, (n) => (n === 7 ? partLeftOut(7, 'timeout') : part(n, `\n\nThe word page${n}page.`))))(id)).toBe('ready')
    expect((await detail(id)).readingReport as unknown[]).toEqual([{ code: 'pages_left_out', count: 1, places: ['page 7'] }])
    expect([await found('page8page'), await found('page7page')]).toEqual([['Broken page.pdf'], []])
  })

  test('a line with a secret is hidden before its page is kept, and named when the file is ready (DRD-9)', async () => {
    const id = await upload('One secret.pdf', manual(1))
    const pages = (n: number) => part(n, n === 3 || n === 28 ? `\n\nThe word secretline${n}.\ntoken: ${secret}` : `\n\nThe word secretline${n}.`)
    const stored = async () => (await w.t.admin`select part, markdown, facts->'hidden' as hidden from knowledge_parts where file_id = ${id} order by part`) as Array<{ part: number; markdown: string; hidden: unknown }>
    await expect(worker(told(60, (n) => (n === 20 ? Promise.reject(new Error('the instance went away')) : pages(n))))(id)).rejects.toThrow('went away')
    const there = await stored()
    expect([there.length, JSON.stringify(there).includes(secret)]).toEqual([19, false])
    expect(there[2]).toEqual({ part: 3, markdown: '\n\nThe word secretline3.\n[line hidden: looks like a secret]', hidden: [{ rules: ['secret.api-token'], line: 4 }] })
    expect(await worker(told(60, pages))(id, { attempt: 2 })).toBe('ready')
    expect((await detail(id)).readingReport as unknown[]).toEqual([{ code: 'hidden_lines', count: 2, places: ['page 3, line 4: an API token', 'page 28, line 4: an API token'] }])
    expect([await found('secretline28'), await found(secret), await kept(id)]).toEqual([['One secret.pdf'], [], []])
  })

  test('21 secrets on the last page refuse it, and its parts go', async () => {
    const id = await upload('Secret.pdf', manual(1))
    expect(await worker(told(30, (n) => (n === 30 ? part(n, `\n\ntoken: ${secret}`.repeat(21)) : part(n, `\n\nThe word secretpage${n}.`))))(id)).toBe('refused')
    expect([(await detail(id)).status, await kept(id), await found('secretpage2')]).toEqual(['refused', [], []])
  })

  test('personal data on one of its pages holds it, and its parts go', async () => {
    await policy('ask')
    try {
      const id = await upload('People.pdf', manual(1))
      const people = [{ kind: 'email', count: 2, columns: [], lines: [3] }] as FilePart['personalData']
      expect(await worker(told(30, (n) => part(n, undefined, n === 12 ? { personalData: people } : {})))(id)).toBe('held')
      expect([(await detail(id)).status, await kept(id)]).toEqual(['held', []])
    } finally {
      await policy('allow')
    }
  })

  test('a file that no converter can open fails, also after parts of it were kept', async () => {
    const id = await upload('Gone wrong.pdf', manual(1))
    const reading = worker(told(30, (n) => (n === 20 ? Promise.reject(new ExtractError('too_large')) : part(n))))(id)
    expect(await reading).toBe('failed')
    expect([(await detail(id)).failedReason, await kept(id)]).toEqual(['too_large', []])
  })

  test('with the kill switch off it is read as a whole, also when parts of it are there', async () => {
    const id = await upload('Switched.pdf', manual(2, { 2: 'The word glockenspiel is on the second page.' }))
    const stopping = worker(told(30, (n) => (n === 10 ? Promise.reject(new Error('the instance went away')) : part(n))))(id)
    await expect(stopping).rejects.toThrow('went away')
    expect((await kept(id)).length).toBe(9)
    const asked = told(30)
    expect([await worker(asked, { isOn: false })(id, { attempt: 2 }), asked.asked]).toEqual(['ready', []])
    expect([await found('glockenspiel'), await kept(id)]).toEqual([['Switched.pdf'], []])
  })
})

describe('how large a file may be', () => {
  const ask = async (name: string, contentType: string, megabytes: number, app: Pick<WorldApp, 'call'> = w) => {
    const res = await app.call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: Math.round(megabytes * MiB), sha256: sha(new TextEncoder().encode(name)) }] })
    return res.status === 201 ? 'accepted' : `${res.status} ${res.body.error.code} ${res.body.error.details?.maxBytes / MiB}`
  }
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

  test('200 MB for a PDF and a Word file, 50 MB for the others; with the kill switch off 50 MB for all', async () => {
    expect(await ask('a.pdf', PDF, 120)).toBe('accepted')
    expect(await ask('b.pdf', PDF, 201)).toBe('413 payload_too_large 200')
    expect([await ask('c.docx', DOCX, 60), await ask('d.csv', 'text/csv', 60)]).toEqual(['accepted', '413 payload_too_large 50'])
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_long_files', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    expect([await ask('e.pdf', PDF, 60, off), await ask('f.pdf', PDF, 40, off)]).toEqual(['413 payload_too_large 50', 'accepted'])
    flags.stop()
  })
})
