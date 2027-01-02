/**
 * Recorded meetings against PostgreSQL (DRD-14): a private project with an Editor and a Viewer, the objects service on the
 * in-memory store, the converter as its own process, and speech models that are scripted (`heard`).
 *
 * - Off: a recording is refused as any unknown type is. On: refused where nobody can write it down, and without the
 *   confirmation, with nothing stored; the audit log says who gave it.
 * - A recording becomes a Markdown file with speakers and times in the same version, a search hit names the time, and the
 *   recording is gone from the store; an organisation that keeps recordings can download and delete it.
 * - Runs that go on after each other, two at once, a file that is deleted or replaced meanwhile, an instance that stops.
 * - Naming the speakers makes a new version; who may; what somebody decided about personal data stays decided.
 * - Personal data: a transcript that waits closes its recording, one whose values are hidden or refused loses it.
 * - Recordings that fail, wait, wait too long, or are too many.
 * - At the end: what was said is in no log line and no audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { KNOWLEDGE_CONTENT_TYPES, KnowledgeFileDetail, PERSONAL_DATA_KINDS } from '@nexgile/platform-client'
import { KnowledgeSpeakers } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { adjustUsage } from '../../modules/storage/quota.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { ExtractUnavailable, processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { usageOf } from '../files.ts'
import { createPurgeHandler } from '../purge.ts'
import { INGEST_JOB, PURGE_JOB, TRANSCRIBE_JOB } from '../queue.ts'
import { createTranscribeHandler, lookAfterWaiting, type TranscribeDeps, type TranscribeOutcome } from '../recordings/job.ts'
import type { WriteDownRequest } from '../recordings/protocol.ts'
import { CannotWriteDown, type KnowledgeTranscriber } from '../recordings/transcriber.ts'
import type { Speakers, Stretch } from '../recordings/write-down.ts'

setDefaultTimeout(60_000)

const MP4 = 'video/mp4'
const DAY = 86_400_000
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

let w: OrgsWorld
let on: WorldApp
let flags: FlagService
let A = ''
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const captured = createCapturingLogger()
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })

// ── the scripted speech models ──────────────────────────────────────────────

const LINES: Array<[start: number, end: number, voice: number, text: string]> = [
  [1, 8, 0, 'Good morning. Today we talk about returned parcels.'],
  [752, 760, 1, 'How long may a customer keep the marmalade glasses?'],
  [761, 770, 0, 'Fourteen days, and then we charge them.'],
]
const stretchOf = (from: number, to: number, seconds: number, lines: typeof LINES): Stretch => ({ from, to, seconds, lines: lines.map(([start, end, voice, text]) => ({ start, end, voice, text })) })
const MEETING: Stretch[] = [stretchOf(0, 300, 780, LINES.slice(0, 1)), stretchOf(300, 600, 780, []), stretchOf(600, 780, 780, LINES.slice(1))]
const SPEAKERS: Speakers = { 0: 'Speaker 1', 1: 'Speaker 2' }

/** What the models hear: the stretches after the request's second, then the speakers. A test puts its own in. */
let heard: (request: WriteDownRequest) => AsyncGenerator<Stretch, Speakers> = meeting()
let ready = true
/** What each run was asked, and how many bytes it was given. */
const asked: Array<WriteDownRequest & { bytes: number }> = []

function meeting(stretches: readonly Stretch[] = MEETING, speakers = SPEAKERS) {
  return async function* (request: WriteDownRequest): AsyncGenerator<Stretch, Speakers> {
    for (const stretch of stretches) if (stretch.from >= request.from) yield stretch
    return speakers
  }
}
const transcriber: KnowledgeTranscriber = {
  isReady: async () => ready,
  async *writeDown(recording, request) {
    asked.push({ ...request, bytes: (await new Response(recording).arrayBuffer()).byteLength })
    return yield* heard(request)
  },
}

const jobDeps = (enabled = true): TranscribeDeps => ({ objects: w.deps.objects, transcriber, enabled: () => enabled, auditSink: w.deps.auditSink })
const ctx = (attempt = 1) => ({ orgId: A, db: w.t.db, log: captured.logger, signal: new AbortController().signal, attempt, maxAttempts: 3, now: () => new Date(w.clock.now) })
const ingest = createIngestHandler(
  () => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 3, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }),
  conversionPlaces(() => 2),
)

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'rec')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_recordings', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await flags.start()
  on = w.app({ deps: { flags, knowledgeTranscriber: transcriber, objects: w.deps.objects, objectStore: w.deps.objectStore } })
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const made = await createProject(tx, sctx, owner, { name: 'Meetings', key: 'MTG', description: 'DRD-14', visibility: 'private' })
      await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)
afterAll(async () => {
  const audits = w ? JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.knowledge.%' or action like 'org.keep%'`) : ''
  const logs = [...captured.lines, ...(w?.lines ?? [])].join('\n')
  await flags?.stop()
  await w?.close()
  for (const said of ['marmalade', 'returned parcels', 'Anna Schmidt']) {
    expect(logs).not.toContain(said)
    expect(audits).not.toContain(said)
  }
}, 120_000)
beforeEach(() => {
  w.clock.now += 3_601_000
  heard = meeting()
  ready = true
  asked.length = 0
})

// ── helpers ─────────────────────────────────────────────────────────────────

const files = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`
const file = (fileId: string) => `/api/v1/orgs/${A}/knowledge/${fileId}`
let count = 0
const recordingBytes = () => new TextEncoder().encode(`recording ${++count} ${'~'.repeat(3000)}`)
const named = (name: string, bytes: Uint8Array, over: object = {}) => ({ name, contentType: MP4, sizeBytes: bytes.byteLength, sha256: sha(bytes), recordingAgreed: true, ...over })

interface Upload {
  fileId: string
  objectId: string
  version: number
}

async function upload(name: string, over: object = {}, bytes = recordingBytes()): Promise<Upload> {
  const res = await on.call(P.editor, 'POST', files(), { files: [named(name, bytes, over)] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const u = res.body.uploads[0] as Upload & { url: string; headers: Record<string, string> }
  expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await on.call(P.editor, 'POST', `/api/v1/orgs/${A}/objects/${u.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, u.objectId)
  return u
}

async function jobsOf(kind: string, fileId: string): Promise<Array<{ id: string; payload: Record<string, unknown> }>> {
  return (await w.t.admin`select id, payload from jobs where kind = ${kind} and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at, id`) as never
}
async function next<T>(kind: string, fileId: string, handler: (payload: Record<string, unknown>, c: ReturnType<typeof ctx>) => Promise<T>, attempt = 1): Promise<T | null> {
  const [job] = await jobsOf(kind, fileId)
  if (!job) return null
  await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  return handler(job.payload, ctx(attempt))
}
const convert = (fileId: string) => next(INGEST_JOB, fileId, (p, c) => ingest(p, c))
const transcribe = (fileId: string, o: { runMs?: number; attempt?: number; deps?: TranscribeDeps } = {}): Promise<TranscribeOutcome | null> =>
  next(TRANSCRIBE_JOB, fileId, createTranscribeHandler(o.deps ?? jobDeps(), { runMs: o.runMs ?? 600_000 }), o.attempt)

/** Uploads a meeting and writes it down; it is `ready` or `held` after that. */
async function written(name: string): Promise<Upload> {
  const u = await upload(name)
  expect(await convert(u.fileId)).toBe('waiting')
  expect(await transcribe(u.fileId)).toBe('written')
  expect(['ready', 'held', 'refused']).toContain((await convert(u.fileId))!)
  return u
}

const detail = async (fileId: string) => {
  const res = await on.call(P.viewer, 'GET', file(fileId))
  expect(res.status).toBe(200)
  return KnowledgeFileDetail.parse(res.body)
}
const search = async (q: string) => (await on.call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ fileId: string; name: string; headingPath: string[]; snippet: string }>
const chunks = async (fileId: string) => ((await w.t.admin`select array_to_string(heading_path, ' > ') as h, text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ h: string; text: string }>)
const audits = async (fileId: string, action: string) => ((await w.t.admin`select actor_type as type, actor_id as actor, details from audit_events where action = ${`specs.knowledge.${action}`} and target_id = ${fileId} order by id`) as Array<{ type: string; actor: string; details: Record<string, unknown> }>)
const objectRows = async (objectId: string) => (await w.t.admin`select 1 from objects where id = ${objectId}`).length
const keep = async (enabled: boolean) => expect((await on.call(P.admin, 'PUT', `/api/v1/orgs/${A}/settings/keep-recordings`, { enabled })).body).toEqual({ enabled })
const speakers = async (fileId: string) => KnowledgeSpeakers.parse((await on.call(P.viewer, 'GET', `${file(fileId)}/speakers`)).body)
const name = (fileId: string, version: number, names: Record<string, string>, who = P.editor) =>
  on.call(who, 'PUT', `${file(fileId)}/speakers`, { version, names: Object.entries(names).map(([label, to]) => ({ label, name: to })) })
const policy = async (rule: 'ask' | 'refuse' | 'mask') =>
  expect((await on.call(P.admin, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rule])) })).status).toBe(200)

// ── the upload ──────────────────────────────────────────────────────────────

describe('uploading a recording', () => {
  test('is refused as any unknown type while the switch is off', async () => {
    const bytes = recordingBytes()
    const off = await w.call(P.editor, 'POST', files(), { files: [named('Off.mp4', bytes)] })
    const unknown = await w.call(P.editor, 'POST', files(), { files: [named('Off.webm', bytes, { contentType: 'video/webm' })] })
    expect([off.status, off.body.error.code, off.body.error.details]).toEqual([415, 'unsupported_media_type', { accepted: [...KNOWLEDGE_CONTENT_TYPES], file: 0 }])
    expect(off.body.error).toEqual({ ...unknown.body.error, requestId: off.body.error.requestId })
    // beside other files it is named, so that they can be sent without it
    const among = await w.call(P.editor, 'POST', files(), { files: [{ name: 'Before.md', contentType: 'text/markdown', sizeBytes: 5, sha256: sha(new Uint8Array(5)) }, named('Off.mp4', bytes)] })
    expect([among.status, among.body.error.details.file]).toEqual([415, 1])
    // and while it is on, an unknown type still is
    expect((await on.call(P.editor, 'POST', files(), { files: [named('Off.webm', bytes, { contentType: 'video/webm' })] })).status).toBe(415)
  })

  test('is refused where nobody can write it down', async () => {
    ready = false
    const res = await on.call(P.editor, 'POST', files(), { files: [named('Nobody.mp4', recordingBytes())] })
    expect([res.status, res.body.error.details]).toEqual([415, { reason: 'cannot_write_down_here', file: 0 }])
  })

  test('needs the word that everyone agreed: without it nothing is stored, with it the audit log says whose word it is', async () => {
    const before = await w.t.admin`select (select count(*) from knowledge_files) as files, (select count(*) from objects) as objects, (select count(*) from knowledge_recordings) as recordings`
    const bytes = recordingBytes()
    const notes = { name: 'notes.md', contentType: 'text/markdown', sizeBytes: 5, sha256: sha(new Uint8Array(5)) }
    for (const over of [{ recordingAgreed: undefined }]) {
      const res = await on.call(P.editor, 'POST', files(), { files: [notes, named('Unsaid.mp4', bytes, over)] })
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'recording_not_agreed', { name: 'Unsaid.mp4' }])
    }
    expect((await on.call(P.editor, 'POST', files(), { files: [named('Unsaid.mp4', bytes, { recordingAgreed: false })] })).status).toBe(400)
    expect(await w.t.admin`select (select count(*) from knowledge_files) as files, (select count(*) from objects) as objects, (select count(*) from knowledge_recordings) as recordings`).toEqual(before)

    const u = await upload('Agreed.mp4', {}, bytes)
    expect(await audits(u.fileId, 'recording_agreed')).toEqual([{ type: 'user', actor: P.editor.userId, details: { version: 1, content_type: MP4, size_bytes: bytes.byteLength } }])
    const { file: f } = await detail(u.fileId)
    expect(f.contentType).toBe(MP4)
    expect(f.recording).toMatchObject({ state: 'waiting', seconds: null, doneSeconds: 0, isKept: true, agreedBy: P.editor.userId })
    // nobody looked at what is said in it, so nobody downloads it
    const link = await on.call(P.editor, 'GET', `${file(u.fileId)}/versions/1/download`)
    expect([link.status, link.body.error.details]).toEqual([409, { reason: 'processing' }])
    expect((await on.call(P.owner, 'GET', `${file(u.fileId)}/recording`)).status).toBe(404)
  })

  test('has a size limit of its own, and rights as every file', async () => {
    const big = named('Big.mp4', recordingBytes(), { sizeBytes: 480 * 1024 * 1024 + 1 })
    const res = await on.call(P.editor, 'POST', files(), { files: [big] })
    expect([res.status, res.body.error.details]).toEqual([413, { maxBytes: 480 * 1024 * 1024, file: 0 }])
    expect((await on.call(P.viewer, 'POST', files(), { files: [named('V.mp4', recordingBytes())] })).status).toBe(403)
    expect((await on.call(P.outsider, 'POST', files(), { files: [named('O.mp4', recordingBytes())] })).status).toBe(404)
  })

  test('at most 20 wait to be written down', async () => {
    const waiting = async () => ((await w.t.admin`select count(*)::int as n from knowledge_recordings r join knowledge_files f on f.id = r.file_id where r.finished_at is null and r.deleted_at is null and f.status in ('uploading', 'processing')`) as Array<{ n: number }>)[0]!.n
    const free = 20 - (await waiting())
    for (let sent = 0; sent < free; sent += 10) {
      const some = Array.from({ length: Math.min(10, free - sent) }, (_, i) => named(`Wait ${sent + i}.mp4`, recordingBytes()))
      expect((await on.call(P.editor, 'POST', files(), { files: some })).status).toBe(201)
    }
    const res = await on.call(P.editor, 'POST', files(), { files: [named('One more.mp4', recordingBytes())] })
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_recordings_waiting', max: 20 }])
    // a document is not one of them
    const notes = new TextEncoder().encode('Notes')
    expect((await on.call(P.editor, 'POST', files(), { files: [named('Notes.md', notes, { contentType: 'text/markdown', recordingAgreed: undefined })] })).status).toBe(201)
    await w.t.admin`delete from knowledge_files where name like 'Wait %' or name = 'Agreed.mp4'`
    expect((await on.call(P.editor, 'POST', files(), { files: [named('One more.mp4', recordingBytes())] })).status).toBe(201)
  })
})

// ── writing it down ─────────────────────────────────────────────────────────

describe('a recording becomes its transcript', () => {
  test('with speakers and times, in the same version; a search hit names the time; the recording is gone', async () => {
    const u = await upload('Returns meeting.mp4')
    expect(await convert(u.fileId)).toBe('waiting')
    expect(await transcribe(u.fileId)).toBe('written')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ from: 0, earlier: [] })
    expect(asked[0]!.bytes).toBeGreaterThan(3000)
    // its bytes and its row are gone at once
    expect(await objectRows(u.objectId)).toBe(0)
    expect(await convert(u.fileId)).toBe('ready')

    const { file: f, versions } = await detail(u.fileId)
    expect(f).toMatchObject({ name: 'Returns meeting.mp4', status: 'ready', currentVersion: 1, contentType: 'text/markdown' })
    expect(f.recording).toMatchObject({ state: 'written', seconds: 780, doneSeconds: 780, isKept: false, agreedBy: P.editor.userId })
    // people and agents hear that a computer wrote it down
    expect(f.readingReport).toEqual([{ code: 'transcribed', count: 1, places: [] }])
    expect(versions).toHaveLength(1)
    const [hit] = await search('marmalade glasses')
    expect(hit).toMatchObject({ fileId: u.fileId, headingPath: ['00:12:32 Speaker 2, Speaker 1'] })
    expect(hit!.snippet).toContain('**Speaker 2** (00:12:32)')

    const link = await on.call(P.viewer, 'GET', `${file(u.fileId)}/versions/1/download`)
    expect(link.status).toBe(302)
    const text = await (await w.fetch(link.headers.get('location')!)).text()
    expect(text).toBe('## 00:00:01 Speaker 1\n\nGood morning. Today we talk about returned parcels.\n\n## 00:12:32 Speaker 2, Speaker 1\n\n**Speaker 2** (00:12:32): How long may a customer keep the marmalade glasses?\n\n**Speaker 1** (00:12:41): Fourteen days, and then we charge them.\n')
    expect(await audits(u.fileId, 'recording_transcribed')).toEqual([{ type: 'system', actor: TRANSCRIBE_JOB, details: { version: 1, seconds: 780, speakers: 2, kept: false } }])
    expect((await on.call(P.owner, 'GET', `${file(u.fileId)}/recording`)).status).toBe(404)
    // the job does nothing a second time
    expect(await createTranscribeHandler(jobDeps())({ fileId: u.fileId, version: 1 }, ctx())).toBe('skipped')
  })

  test('a run that takes long queues the next one, which goes on where it ended', async () => {
    const u = await upload('Long meeting.mp4')
    await convert(u.fileId)
    expect(await transcribe(u.fileId, { runMs: 0 })).toBe('continues')
    expect((await detail(u.fileId)).file.recording).toMatchObject({ state: 'waiting', seconds: 780, doneSeconds: 300 })
    expect(await transcribe(u.fileId, { runMs: 0 })).toBe('continues')
    expect(await transcribe(u.fileId, { runMs: 0 })).toBe('written')
    expect(asked.map((a) => [a.from, a.earlier])).toEqual([[0, []], [300, [{ start: 1, end: 8, voice: 0 }]], [600, [{ start: 1, end: 8, voice: 0 }]]])
    expect((await w.t.admin`select 1 from knowledge_recording_parts where file_id = ${u.fileId}`).length).toBe(0)
    expect(await convert(u.fileId)).toBe('ready')
    expect((await chunks(u.fileId)).map((c) => c.h)).toEqual(['00:00:01 Speaker 1', '00:12:32 Speaker 2, Speaker 1'])
  })

  test('of two runs at once one stops, and no stretch is there twice', async () => {
    const u = await upload('Twice.mp4')
    await convert(u.fileId)
    const run = createTranscribeHandler(jobDeps())
    const outcomes = await Promise.all([run({ fileId: u.fileId, version: 1 }, ctx()), run({ fileId: u.fileId, version: 1 }, ctx())])
    expect(outcomes.sort()).toEqual(['skipped', 'written'])
    await convert(u.fileId)
    expect((await chunks(u.fileId)).map((c) => c.h)).toEqual(['00:00:01 Speaker 1', '00:12:32 Speaker 2, Speaker 1'])
  })

  test('a file that is deleted or gets a new version meanwhile is left alone', async () => {
    const gone = await upload('Deleted.mp4')
    await convert(gone.fileId)
    heard = async function* (request) {
      yield MEETING[0]!
      expect((await on.call(P.editor, 'DELETE', file(gone.fileId))).status).toBe(204)
      return yield* meeting()({ ...request, from: 300 })
    }
    expect(await transcribe(gone.fileId)).toBe('skipped')

    const replaced = await upload('Replaced.mp4')
    await convert(replaced.fileId)
    heard = async function* (request) {
      yield* meeting()(request)
      await upload('Replaced.mp4')
      return SPEAKERS
    }
    expect(await transcribe(replaced.fileId)).toBe('skipped')
    expect((await detail(replaced.fileId)).file).toMatchObject({ currentVersion: 2, contentType: MP4, status: 'processing' })
    heard = meeting()
    await convert(replaced.fileId)
    expect(await transcribe(replaced.fileId)).toBe('written')
  })

  test('the switch off: it waits, and is written down once the switch is on again', async () => {
    const u = await upload('Later.mp4')
    await convert(u.fileId)
    expect(await transcribe(u.fileId, { deps: jobDeps(false) })).toBe('waiting')
    expect(asked).toEqual([])
    expect((await lookAfterWaiting(jobDeps(false), ctx())).queued).toBe(0)
    expect((await lookAfterWaiting(jobDeps(), ctx())).queued).toBeGreaterThan(0)
    expect(await jobsOf(TRANSCRIBE_JOB, u.fileId)).toHaveLength(1)
    // one that has a job gets no other
    await lookAfterWaiting(jobDeps(), ctx())
    expect(await jobsOf(TRANSCRIBE_JOB, u.fileId)).toHaveLength(1)
    expect(await transcribe(u.fileId)).toBe('written')
  })
})

describe('a recording that cannot be written down', () => {
  test('nobody speaks, or it is too long: the file says so, and Retry starts from the beginning', async () => {
    const quiet = await upload('Quiet.mp4')
    await convert(quiet.fileId)
    heard = meeting([stretchOf(0, 40, 40, [])], {})
    expect(await transcribe(quiet.fileId)).toBe('failed')
    expect((await detail(quiet.fileId)).file).toMatchObject({ status: 'failed', failedReason: 'no_speech' })
    expect(await audits(quiet.fileId, 'file_failed')).toEqual([{ type: 'system', actor: TRANSCRIBE_JOB, details: { version: 1, reason: 'no_speech' } }])

    const long = await upload('Too long.mp4')
    await convert(long.fileId)
    heard = async function* () {
      yield MEETING[0]!
      throw new CannotWriteDown('too_long')
    }
    expect(await transcribe(long.fileId)).toBe('failed')
    expect((await detail(long.fileId)).file).toMatchObject({ status: 'failed', failedReason: 'too_long', recording: { state: 'waiting', doneSeconds: 0 } })
    expect((await on.call(P.editor, 'POST', `${file(long.fileId)}/retry`)).status).toBe(202)
    await convert(long.fileId)
    heard = meeting()
    expect(await transcribe(long.fileId)).toBe('written')
    expect(asked.at(-1)!.from).toBe(0)
  })

  test('nobody can try now: tried again, and then it waits; a process that always breaks fails it', async () => {
    const u = await upload('Away.mp4')
    await convert(u.fileId)
    heard = async function* () {
      throw new ExtractUnavailable('away')
    }
    await expect(transcribe(u.fileId)).rejects.toThrow(ExtractUnavailable)
    await lookAfterWaiting(jobDeps(), ctx())
    expect(await transcribe(u.fileId, { attempt: 3 })).toBe('waiting')
    expect((await detail(u.fileId)).file.status).toBe('processing')
    await lookAfterWaiting(jobDeps(), ctx())
    heard = async function* () {
      throw new Error('broken')
    }
    expect(await transcribe(u.fileId, { attempt: 3 })).toBe('failed')
    expect((await detail(u.fileId)).file.failedReason).toBe('convert_error')
  })

  test('after 7 days it is deleted, one that failed too', async () => {
    const [waits, failed, fresh] = [await upload('Old.mp4'), await upload('Old and quiet.mp4'), await upload('New.mp4')]
    await convert(failed.fileId)
    heard = meeting([], {})
    expect(await transcribe(failed.fileId)).toBe('failed')
    await w.t.admin`update knowledge_recordings set created_at = ${new Date(w.clock.now - 7 * DAY - 1000)} where file_id in (${waits.fileId}, ${failed.fileId})`
    await w.t.admin`update knowledge_recordings set created_at = ${new Date(w.clock.now - 7 * DAY + 60_000)} where file_id = ${fresh.fileId}`
    expect((await lookAfterWaiting(jobDeps(), ctx())).deleted).toBe(2)
    expect([await objectRows(waits.objectId), await objectRows(failed.objectId), await objectRows(fresh.objectId)]).toEqual([0, 0, 1])
    const { file: f, versions } = await detail(waits.fileId)
    expect([f.status, f.failedReason, f.recording!.isKept, versions.length]).toEqual(['failed', 'recording_deleted', false, 1])
    expect((await detail(failed.fileId)).file.failedReason).toBe('no_speech')
    expect(await audits(waits.fileId, 'recording_deleted')).toEqual([{ type: 'system', actor: 'knowledge.transcribe_due', details: { version: 1, waited: true } }])
    const retry = await on.call(P.editor, 'POST', `${file(waits.fileId)}/retry`)
    expect([retry.status, retry.body.error.details]).toEqual([409, { reason: 'not_stored' }])
    expect((await lookAfterWaiting(jobDeps(), ctx())).deleted).toBe(0)
  })
})

// ── keeping the recording ───────────────────────────────────────────────────

describe('an organisation that keeps recordings', () => {
  test('owners and admins say so; it counts for what is written down from then on', async () => {
    const setting = `/api/v1/orgs/${A}/settings/keep-recordings`
    expect((await on.call(P.viewer, 'GET', setting)).body).toEqual({ enabled: false })
    expect((await on.call(P.editor, 'PUT', setting, { enabled: true })).status).toBe(403)
    expect((await on.call(P.outsider, 'GET', setting)).status).toBe(404)
    await keep(true)
    await keep(true)
    expect(((await w.t.admin`select details from audit_events where org_id = ${A} and action = 'org.keep_recordings_changed'`) as Array<{ details: object }>).map((r) => r.details)).toEqual([{ enabled: true }])
  })

  test('whoever reads the transcript can download it, a person with rights deletes it', async () => {
    await keep(true)
    const bytes = recordingBytes()
    const u = await upload('Kept.mp4', {}, bytes)
    await convert(u.fileId)
    expect(await transcribe(u.fileId)).toBe('written')
    // not before the transcript was looked at
    expect((await on.call(P.viewer, 'GET', `${file(u.fileId)}/recording`)).status).toBe(404)
    await convert(u.fileId)
    expect((await detail(u.fileId)).file).toMatchObject({ contentType: 'text/markdown', recording: { state: 'written', isKept: true } })
    const link = await on.call(P.viewer, 'GET', `${file(u.fileId)}/recording`)
    expect(link.status).toBe(302)
    expect(new Uint8Array(await (await w.fetch(link.headers.get('location')!)).arrayBuffer())).toEqual(bytes)
    expect(await audits(u.fileId, 'recording_downloaded')).toEqual([{ type: 'user', actor: P.viewer.userId, details: { version: 1, size_bytes: bytes.byteLength } }])
    expect((await on.call(P.outsider, 'GET', `${file(u.fileId)}/recording`)).status).toBe(404)

    expect((await on.call(P.viewer, 'DELETE', `${file(u.fileId)}/recording`)).status).toBe(403)
    expect((await on.call(P.outsider, 'DELETE', `${file(u.fileId)}/recording`)).status).toBe(404)
    // it counts for the storage that the organisation may use, as long as it is there
    const used = async () => (await w.t.db.withOrg(A, (tx) => usageOf(tx, null), { files: 'platform' })).orgBytes
    const withRecording = await used()
    expect((await on.call(P.editor, 'DELETE', `${file(u.fileId)}/recording`)).status).toBe(204)
    expect(withRecording - (await used())).toBe(bytes.byteLength)
    expect(await objectRows(u.objectId)).toBe(0)
    expect((await on.call(P.editor, 'DELETE', `${file(u.fileId)}/recording`)).status).toBe(404)
    expect((await detail(u.fileId)).file.recording).toMatchObject({ state: 'written', isKept: false })
    expect(await audits(u.fileId, 'recording_deleted')).toEqual([{ type: 'user', actor: P.editor.userId, details: { version: 1, waited: false } }])
    expect(await search('marmalade')).not.toEqual([])
  })

  test('it goes with the file, and with its version', async () => {
    await keep(true)
    const u = await written('Goes.mp4')
    expect(await objectRows(u.objectId)).toBe(1)
    expect((await on.call(P.editor, 'DELETE', file(u.fileId))).status).toBe(204)
    expect(await next(PURGE_JOB, u.fileId, createPurgeHandler({ objects: w.deps.objects }))).toMatchObject({ status: 'purged', objects: 2 })
    expect(await objectRows(u.objectId)).toBe(0)

    // the second version is a recording; three newer ones push it out (three are kept, and the first)
    const notes = new TextEncoder().encode('# Notes')
    await upload('Pruned', { contentType: 'text/markdown' }, notes)
    const recording = await upload('Pruned')
    while (await convert(recording.fileId));
    expect(await transcribe(recording.fileId)).toBe('written')
    await convert(recording.fileId)
    for (let i = 0; i < 4; i++) {
      await upload('Pruned', { contentType: 'text/markdown' }, new TextEncoder().encode(`# Notes ${i}`))
      while (await convert(recording.fileId));
    }
    expect(((await w.t.admin`select version from knowledge_versions where file_id = ${recording.fileId} order by version`) as Array<{ version: number }>).map((v) => v.version)).not.toContain(2)
    expect((await w.t.admin`select 1 from objects where id = ${recording.objectId} and state <> 'deleting'`).length).toBe(0)
  })
})

// ── the speakers ────────────────────────────────────────────────────────────

describe('naming the speakers', () => {
  test('makes a new version that search and readers see, and the recording goes along', async () => {
    await keep(true)
    const u = await written('Names.mp4')
    expect(await speakers(u.fileId)).toEqual({
      version: 1,
      speakers: [
        { label: 'Speaker 1', turns: 2, at: '00:00:01', example: 'Good morning. Today we talk about returned parcels.' },
        { label: 'Speaker 2', turns: 1, at: '00:12:32', example: 'How long may a customer keep the marmalade glasses?' },
      ],
    })
    const res = await name(u.fileId, 1, { 'Speaker 1': ' **Anna** Schmidt ' })
    expect([res.status, res.body.file.currentVersion, res.body.file.status]).toEqual([200, 2, 'processing'])
    expect(await convert(u.fileId)).toBe('ready')
    expect((await chunks(u.fileId)).map((c) => c.h)).toEqual(['00:00:01 Anna Schmidt', '00:12:32 Speaker 2, Anna Schmidt'])
    const hit = (await search('marmalade')).find((h) => h.fileId === u.fileId)
    expect(hit!.headingPath).toEqual(['00:12:32 Speaker 2, Anna Schmidt'])
    const { file: f, versions } = await detail(u.fileId)
    expect([f.recording, versions.map((v) => v.version)]).toMatchObject([{ state: 'written', isKept: true }, [2, 1]])
    expect((await on.call(P.viewer, 'GET', `${file(u.fileId)}/recording`)).status).toBe(302)
    expect(await audits(u.fileId, 'speakers_named')).toEqual([{ type: 'user', actor: P.editor.userId, details: { version: 2, named: 1 } }])

    // two voices that were one person
    expect((await name(u.fileId, 2, { 'Speaker 2': 'Anna Schmidt' })).body.file.currentVersion).toBe(3)
    await convert(u.fileId)
    expect((await speakers(u.fileId)).speakers.map((s) => [s.label, s.turns])).toEqual([['Anna Schmidt', 3]])
  })

  test('at the moment at which somebody gives storage of the same file free: the one waits for the file, not for the count, and both are done', async () => {
    const u = await written('at-once.mp3')
    let naming: ReturnType<typeof name> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await tx.named('test.deletes')`select 1 from knowledge_files where id = ${u.fileId} for no key update`
        naming = name(u.fileId, 1, { 'Speaker 1': 'Anna Schmidt' })
        for (let i = 0; ; i++) {
          const [waiting] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
          if (waiting.n > 0) break
          if (i > 400) throw new Error('the new version did not wait for the file')
          await Bun.sleep(25)
        }
        await adjustUsage(tx, A, -1)
      },
      { files: 'platform' },
    )
    const named = await naming!
    expect([named.status, named.body.file.currentVersion]).toEqual([200, 2])
  })

  test('refuses what is not there, and does nothing when nothing changes', async () => {
    await keep(false)
    const u = await written('Wrong names.mp4')
    const old = await name(u.fileId, 2, { 'Speaker 1': 'Anna' })
    expect([old.status, old.body.error.details]).toEqual([409, { reason: 'changed' }])
    for (const names of <Array<Record<string, string>>>[{ 'Speaker 7': 'Anna' }, { 'Speaker 1': '  ' }, { 'Speaker 1': '***' }, { 'Speaker 1': 'x'.repeat(81) }, { 'Speaker 1': 'a\u202Eb' }, {}]) {
      expect([names, (await name(u.fileId, 1, names)).status]).toEqual([names, 400])
    }
    const same = await name(u.fileId, 1, { 'Speaker 1': 'Speaker 1' })
    expect([same.status, same.body.file.currentVersion]).toEqual([200, 1])
    expect((await name(u.fileId, 1, { 'Speaker 1': 'Anna' }, P.viewer)).status).toBe(403)
    expect((await name(u.fileId, 1, { 'Speaker 1': 'Anna' }, P.outsider)).status).toBe(404)
    expect((await on.call(P.outsider, 'GET', `${file(u.fileId)}/speakers`)).status).toBe(404)
    // two people at once: the second is told that the file changed, not that there is none; several times, for the moment between two reads
    let label = 'Speaker 1'
    for (let version = 1; version <= 10; version++) {
      const [mine, theirs] = [`Anna ${version}`, `Zoë 王 ${version}`]
      const both = await Promise.all([name(u.fileId, version, { [label]: mine }), name(u.fileId, version, { [label]: theirs })])
      expect([version, both.map((r) => r.status).sort()]).toEqual([version, [200, 409]])
      expect(both.find((r) => r.status === 409)!.body.error.details).toEqual({ reason: 'changed' })
      label = both[0].status === 200 ? mine : theirs
      await convert(u.fileId)
    }
  })

  test('the transcript that Teams wrote is read at once, and a hit names the time and who spoke', async () => {
    const bytes = new Uint8Array(await Bun.file(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'teams.vtt')).arrayBuffer())
    const u = await upload('Kick-off.vtt', { contentType: 'text/vtt', recordingAgreed: undefined }, bytes)
    expect(await convert(u.fileId)).toBe('ready')
    const { file: f } = await detail(u.fileId)
    expect(f).toMatchObject({ contentType: 'text/vtt', readingReport: [] })
    expect(f.recording).toBeUndefined()
    const [hit] = await search('hired scaffold deposit')
    expect(hit).toMatchObject({ fileId: u.fileId, headingPath: ["00:12:31 Marta Lindqvist, Tomás O'Brien"] })
    expect(hit!.snippet).toContain("**Tomás O'Brien** (00:12:35): Six weeks.")
  })

  test('a file that is no transcript has no speakers', async () => {
    const u = await upload('Plain.md', { contentType: 'text/markdown' }, new TextEncoder().encode('## 00:00:01 Speaker 1\n\nHello.'))
    await convert(u.fileId)
    expect((await on.call(P.viewer, 'GET', `${file(u.fileId)}/speakers`)).status).toBe(404)
    expect((await name(u.fileId, 1, { 'Speaker 1': 'Anna' })).status).toBe(404)
  })
})

// ── personal data ───────────────────────────────────────────────────────────

describe('personal data in what is said', () => {
  const CONTACT = 'Write to anna.schmidt@web-post.net about it.'
  const withContact = () => meeting([stretchOf(0, 60, 60, [[1, 8, 0, 'Good morning.'], [10, 20, 1, CONTACT]])])

  test('the transcript waits for a decision and closes its recording; keeping it opens both, and naming does not ask again', async () => {
    await policy('ask')
    await keep(true)
    heard = withContact()
    const u = await written('Contact.mp4')
    expect((await detail(u.fileId)).file.status).toBe('held')
    expect((await on.call(P.owner, 'GET', `${file(u.fileId)}/recording`)).status).toBe(404)
    expect((await on.call(P.editor, 'GET', `${file(u.fileId)}/speakers`)).body.error.details).toEqual({ reason: 'held' })
    const decided = await on.call(P.editor, 'POST', `${file(u.fileId)}/personal-data`, { version: 1, decision: 'store', hide: [], leaveOut: [], reason: 'The address of our own help desk' })
    expect(decided.status).toBe(202)
    expect(await convert(u.fileId)).toBe('ready')
    expect((await on.call(P.viewer, 'GET', `${file(u.fileId)}/recording`)).status).toBe(302)
    expect((await name(u.fileId, 1, { 'Speaker 2': 'Ben' })).status).toBe(200)
    expect(await convert(u.fileId)).toBe('ready')
    expect((await chunks(u.fileId)).map((c) => c.h).join()).toContain('Ben')
  })

  test('hidden in the transcript, the values are still said in the recording: it is deleted', async () => {
    await policy('mask')
    await keep(true)
    heard = withContact()
    const u = await written('Masked.mp4')
    const { file: f } = await detail(u.fileId)
    expect([f.status, f.personalData!.state, f.recording!.isKept]).toEqual(['ready', 'hidden', false])
    expect(await objectRows(u.objectId)).toBe(0)
    expect((await chunks(u.fileId)).map((c) => c.text).join()).not.toContain('anna.schmidt')
  })

  test('refused with the transcript', async () => {
    await policy('refuse')
    await keep(true)
    heard = withContact()
    const u = await written('Refused.mp4')
    expect((await detail(u.fileId)).file).toMatchObject({ status: 'refused', refused: { rule: 'personal_data' }, recording: { isKept: false } })
    expect(await objectRows(u.objectId)).toBe(0)
    await policy('ask')
  })
})
