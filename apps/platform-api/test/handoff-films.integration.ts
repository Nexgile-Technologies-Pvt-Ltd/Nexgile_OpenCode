/**
 * CWK-5 on PostgreSQL: the film of how a cloud run's change was tried out, from the runner that sends it to who watches it.
 *
 * Covers: a film with its pictures, sent whole, in parts, twice, in another order, wrong, too large, for a try whose report comes later;
 * a later try of the round and an earlier one that comes late; a run that was stopped; no video, no room for it; who may see it (each role,
 * no role, another organisation, no session, another run's address, another workspace's runner); how long it is kept, by the project's own
 * number of days, and what is left then; the files of what is gone; the picture that a Git host fetches; the link that names only the run.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { CloudRunFilm, RUN_FILM_LIMITS, type CloudRunFilmNote } from '@nexgile/platform-client'
import { RunFilmWanted, TRANSFER_PART_BYTES } from '@nexgile/platform-client/internal'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { FILM_ARRIVES_MS } from '../src/handoff/films/store.ts'
import { sweepFilms } from '../src/handoff/films/keep.ts'
import type { RunRow } from '../src/handoff/store.ts'
import { TRIED_JOB } from '../src/handoff/tries.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { createObjectsService } from '../src/modules/storage/objects-service.ts'
import { createMemoryStore } from '../src/modules/storage/local-stores.ts'
import { createRunFilms } from '../../cloud-runner/src/run-films.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { HOME, OFFICE, onlyFromOffice } from './helpers/address-list.ts'
import { handoffWorld, type HandoffWorld } from './helpers/handoff-world.ts'
import { addMember, BASE, type Person, type WorldApp } from './helpers/two-orgs.ts'
import { whileShut } from './helpers/shut-organisation.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const file = (head: number[], size: number, seed: number) => {
  const out = new Uint8Array(size)
  for (let i = 0, x = seed; i < size; i++) out[i] = (x = (x * 1103515245 + 12345) & 0x7fffffff) & 0xff
  out.set(head)
  return out
}
const webm = (size: number, seed = 1) => file([0x1a, 0x45, 0xdf, 0xa3], size, seed)
const jpeg = (seed = 1, size = 3000) => file([0xff, 0xd8, 0xff], size, seed)

let h: HandoffWorld
let app: WorldApp
/** In the organisation, and in none of its private projects. */
let colleague: Person
const store = createMemoryStore({ baseUrl: BASE, now: () => h.w.clock.now })
/** The uploads of videos that were begun, and neither finished nor dropped: their parts cost room that nobody sees. */
const openUploads = new Set<string>()
/** What a new upload waits for before it is given. */
let uploadBegins: ((nth: number) => Promise<unknown>) | null = null
const { createMultipart, completeMultipart, abortMultipart } = store
store.createMultipart = async (...args) => {
  const begun = await createMultipart.apply(store, args)
  openUploads.add(begun.uploadId)
  await uploadBegins?.(openUploads.size)
  return begun
}
store.completeMultipart = async (...args) => {
  const done = await completeMultipart.apply(store, args)
  openUploads.delete(args[2])
  return done
}
store.abortMultipart = async (...args) => {
  await abortMultipart.apply(store, args)
  openUploads.delete(args[2])
}
/** An app whose runners sign in as `runner-session:<orgId>:<workspaceId>` (PLT-15's own tokens are checked in runner-control tests). */
function appWith(o: { bytesMax?: number } = {}): WorldApp {
  const runnerControl = new Proxy(h.w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated')
          return { kind: 'runner', runnerInstanceId: m[2]!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: 'c', credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  const objects = o.bytesMax === undefined ? undefined : createObjectsService({ db: h.w.t.db, store, env: 'test', queue: createJobQueue(h.w.t.db), defaultBytesMax: o.bytesMax, now: () => h.w.clock.now })
  return h.w.app({ deps: { runnerControl, objectStore: store, flags: h.app().deps.flags, ...(objects ? { objects } : {}) } })
}
beforeAll(async () => {
  h = await handoffWorld('film')
  app = appWith()
  colleague = await h.w.signIn(`film-colleague-${h.A.slice(-6)}@a.test`)
  await addMember(h.w, h.A, colleague, 'editor')
}, 120_000)
afterAll(async () => {
  await h?.close()
}, 60_000)
afterEach(async () => {
  await h.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now(), held_by = null where org_id = ${h.A} and status in ('queued', 'starting', 'running', 'needs_you')`
})

interface Sent {
  status: number
  body: any
  text: string
}
/** A call of a workspace's runner. */
async function runner(run: Pick<RunRow, 'workspaceId'>, method: 'POST' | 'PUT', path: string, body?: unknown, o: { type?: string; sha?: string | null; org?: string; via?: WorldApp } = {}): Promise<Sent> {
  const raw = body instanceof Uint8Array
  const declared = o.sha === undefined && raw ? sha(body) : o.sha
  const res = await (o.via ?? app).request(`/internal/v1/runner/run-films${path}`, {
    listener: 'internal',
    method,
    headers: {
      authorization: `Bearer runner-session:${o.org ?? h.A}:${run.workspaceId}`,
      ...(raw ? { 'content-type': o.type ?? 'application/octet-stream', ...(declared ? { 'x-content-sha256': declared } : {}) } : body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(raw ? { body } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  let parsed: any = {}
  try {
    parsed = JSON.parse(text)
  } catch {
    // not JSON
  }
  return { status: res.status, body: parsed, text }
}
const LINES = [
  { line: 1, text: 'The basket stays', result: 'holds' as const, sentence: 'It did.', second: 1 },
  { line: 2, text: 'A code counts once', result: 'does_not_hold' as const, sentence: 'It counted twice.', second: 14 },
]
interface Film {
  video?: Uint8Array | null
  pictures?: Uint8Array[]
  time?: number
  round?: number
  at?: string
  over?: Record<string, unknown>
}
const beginBody = (run: RunRow, f: Film) => ({
  runId: run.id, threadId: run.threadId, round: f.round ?? 1, time: f.time ?? 1, at: f.at ?? new Date(h.w.clock.now).toISOString(), width: 1280, height: 720,
  ...(f.video === null ? {} : { video: { seconds: 72, bytes: (f.video ?? webm(9000)).byteLength, sha256: sha(f.video ?? webm(9000)) } }),
  pictures: (f.pictures ?? [jpeg(1), jpeg(2)]).map((_, i) => (i < 2 ? { line: i + 1 } : { extra: i - 2 })),
  steps: [{ second: 0, did: 'open', what: '/basket' }, { second: 3, did: 'click', what: 'Take the code', browser: 'Kim' }],
  ...f.over,
})
const good = (res: Sent): any => {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text}`)
  return res.body
}
const begin = async (run: RunRow, f: Film = {}, via?: WorldApp) => RunFilmWanted.parse(good(await runner(run, 'POST', '', beginBody(run, f), via ? { via } : {})))
/** Sends all that is wanted, as the runner does. */
async function send(run: RunRow, f: Film = {}, via?: WorldApp): Promise<string> {
  const video = f.video === undefined ? webm(9000) : f.video
  const wanted = await begin(run, { ...f, video }, via)
  const o = via ? { via } : {}
  for (const place of wanted.pictures) good(await runner(run, 'PUT', `/${wanted.id}/pictures/${place}`, (f.pictures ?? [jpeg(1), jpeg(2)])[place], { type: 'image/jpeg', ...o }))
  for (let n = 1; wanted.video && n <= wanted.video.partCount; n++) good(await runner(run, 'PUT', `/${wanted.id}/parts/${n}`, video!.slice((n - 1) * TRANSFER_PART_BYTES, n * TRANSFER_PART_BYTES), o))
  good(await runner(run, 'POST', `/${wanted.id}/complete`, undefined, o))
  return wanted.id
}
/** A run whose change is tried out, with the report of the try at the same moment as its film. */
async function triedRun(o: { film?: Film | null; key?: string; time?: number } = {}): Promise<{ run: RunRow; id: string; at: string; key: string }> {
  const item = await h.newItem()
  const run = await h.running(h.P.dana, item.key)
  const at = new Date((h.w.clock.now += 1000)).toISOString()
  await h.steps(run, { steps: [{ step: 'try', state: 'running', seconds: 0, costUsd: 0 }], spentUsd: 0 })
  await h.tried(run, { lines: LINES, at, time: o.time ?? 1, recordingSeconds: 72 })
  const id = o.film === null ? '' : await send(run, { at, time: o.time ?? 1, ...o.film })
  return { run, id, at, key: item.key }
}
const get = (who: Person | null, path: string, org = h.A) => app.call(who, 'GET', `/api/v1/orgs/${org}/cloud-runs/${path}`)
const noteOf = async (run: RunRow, who = h.P.dana): Promise<CloudRunFilmNote | null> => {
  const res = await app.call(who, 'GET', `/api/v1/orgs/${h.A}/cloud-runs/${run.id}`)
  expect(res.status, res.text).toBe(200)
  return res.body.run.tries.at(-1)?.film
}
const filmOf = async (run: RunRow, id: string) => {
  const res = await get(h.P.dana, `${run.id}/films/${id}`)
  expect(res.status, res.text).toBe(200)
  return CloudRunFilm.parse(res.body)
}
/** The bytes behind a redirect of the API, or its status. */
async function fileOf(who: Person | null, path: string, org = h.A): Promise<Uint8Array | number> {
  const res = await get(who, path, org)
  if (res.status !== 302) return res.status
  // a browser that kept the address would show a video whose days are over
  expect(res.headers.get('cache-control')).toBe('private, no-store')
  const got = await app.fetch(res.headers.get('location')!)
  expect(got.status).toBe(200)
  return new Uint8Array(await got.arrayBuffer())
}
const objects = async (): Promise<Array<{ id: string; class: string; state: string }>> => [...((await h.w.t.admin`select id, class, state from objects where org_id = ${h.A} and class in ('run_film', 'run_film_picture') order by created_at, id`) as Array<{ id: string; class: string; state: string }>)]
const objectsOf = async (filmId: string) => (await h.w.t.admin`select id, class, state from objects where owner_ref = ${`run_film:${filmId}`} order by class, id`) as Array<{ id: string; class: string; state: string }>
const sweep = () => sweepFilms({ objects: app.deps.objects }, { db: h.w.t.db, signal: new AbortController().signal, now: () => new Date(h.w.clock.now) })
const settings = (body: Record<string, unknown>, who = h.P.owner) => app.call(who, 'PATCH', `/api/v1/orgs/${h.A}/spec-projects/${h.projectId}/settings`, { runVideos: body })

describe('a film comes', () => {
  test('the run says that it is on its way, and then how long it is kept; its video, pictures and what was done are as they were sent', async () => {
    const video = webm(200_000, 7)
    const { run, at } = await triedRun({ film: null })
    // the try is reported first: it says that there is a film
    expect(await noteOf(run)).toEqual({ id: null, video: 'coming', noRoom: false, until: null, pictures: 0 })
    const wanted = await begin(run, { at, video })
    expect(wanted).toEqual({ id: wanted.id, video: { partBytes: TRANSFER_PART_BYTES, partCount: 1 }, pictures: [0, 1], arrived: false })
    expect(await noteOf(run)).toMatchObject({ id: wanted.id, video: 'coming', pictures: 0 })
    good(await runner(run, 'PUT', `/${wanted.id}/pictures/0`, jpeg(1), { type: 'image/jpeg' }))
    expect(await noteOf(run)).toMatchObject({ video: 'coming', pictures: 1 })
    expect(await fileOf(h.P.dana, `${run.id}/films/${wanted.id}/video`)).toBe(404)
    good(await runner(run, 'PUT', `/${wanted.id}/pictures/1`, jpeg(2), { type: 'image/jpeg' }))
    good(await runner(run, 'PUT', `/${wanted.id}/parts/1`, video))
    expect(good(await runner(run, 'POST', `/${wanted.id}/complete`))).toEqual({ id: wanted.id, video: true })

    const until = new Date(h.w.clock.now + 90 * DAY).toISOString()
    expect(await noteOf(run)).toEqual({ id: wanted.id, video: 'there', noRoom: false, until, pictures: 2 })
    expect(await filmOf(run, wanted.id)).toEqual({
      id: wanted.id, runId: run.id, round: 1, width: 1280, height: 720, seconds: 72, video: 'there', noRoom: false, until,
      pictures: [{ place: 0, line: 1, extra: null }, { place: 1, line: 2, extra: null }],
      steps: [{ second: 0, did: 'open', what: '/basket' }, { second: 3, did: 'click', what: 'Take the code', browser: 'Kim' }],
    })
    expect(await fileOf(h.P.dana, `${run.id}/films/${wanted.id}/video`)).toEqual(video)
    expect(await fileOf(h.P.dana, `${run.id}/films/${wanted.id}/pictures/1`)).toEqual(jpeg(2))
    expect(await fileOf(h.P.dana, `${run.id}/films/${wanted.id}/pictures/2`)).toBe(404)
    const link = await get(h.P.dana, `${run.id}/films/${wanted.id}/video`)
    expect(link.headers.get('cache-control')).toContain('no-store')
    // a jump asks for a part of it
    const part = await app.fetch(link.headers.get('location')!, { headers: { range: 'bytes=100000-100099' } })
    expect([part.status, part.headers.get('content-range'), part.headers.get('content-type')]).toEqual([206, 'bytes 100000-100099/200000', 'video/webm'])
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(video.slice(100_000, 100_100))
  })

  test('a film before the report of its try is shown once that came, and one of another moment never', async () => {
    const { key } = await h.newItem()
    const run = await h.running(h.P.dana, key)
    await h.steps(run, { steps: [{ step: 'try', state: 'running', seconds: 0, costUsd: 0 }], spentUsd: 0 })
    const at = new Date((h.w.clock.now += 1000)).toISOString()
    const id = await send(run, { at })
    expect(await noteOf(run)).toBeUndefined()
    await h.tried(run, { lines: LINES, at, recordingSeconds: 72 })
    expect(await noteOf(run)).toMatchObject({ id, video: 'there' })
    await h.tried(run, { lines: LINES, at: new Date((h.w.clock.now += 1000)).toISOString(), time: 2 })
    expect(await noteOf(run)).toBeNull()
  })

  test('a large video comes in parts, in any order and again; what is wrong is refused, and sent anew it is good', async () => {
    const video = webm(TRANSFER_PART_BYTES + 70_000, 3)
    const [first, last] = [video.slice(0, TRANSFER_PART_BYTES), video.slice(TRANSFER_PART_BYTES)]
    const { run, at } = await triedRun({ film: null })
    const { id, video: parts } = await begin(run, { at, video, pictures: [] })
    expect(parts!.partCount).toBe(2)
    const put = (n: number, body: Uint8Array, o: { sha?: string | null; type?: string } = {}) => runner(run, 'PUT', `/${id}/parts/${n}`, body, o)
    good(await put(2, last))
    expect(await runner(run, 'POST', `/${id}/complete`)).toMatchObject({ status: 409, body: { error: { details: { reason: 'parts_missing' } } } })
    expect(await put(1, first.slice(1))).toMatchObject({ status: 400, body: { error: { details: { reason: 'part_size', } } } })
    expect(await put(1, first, { sha: sha(last) })).toMatchObject({ status: 422, body: { error: { code: 'checksum_mismatch' } } })
    expect(await put(1, first, { sha: null })).toMatchObject({ status: 400, body: { error: { details: { reason: 'part_sha256_missing' } } } })
    expect(await put(3, last)).toMatchObject({ status: 400, body: { error: { details: { reason: 'part_out_of_range' } } } })
    expect((await put(1, first, { type: 'text/html' })).status).toBe(415)
    expect((await put(1, new Uint8Array(TRANSFER_PART_BYTES + 1))).status).toBe(413)
    const noVideo = first.slice()
    noVideo.set([0x3c, 0x68, 0x74])
    expect(await put(1, noVideo)).toMatchObject({ status: 400, body: { error: { details: { reason: 'not_a_video' } } } })
    // begun again, after the runner was lost: nothing is lost
    expect(await begin(run, { at, video, pictures: [] })).toMatchObject({ id, video: { partCount: 2 } })
    good(await put(1, first))
    good(await put(1, first))
    good(await runner(run, 'POST', `/${id}/complete`))
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/video`)).toEqual(video)
    // what comes after it is there changes nothing
    expect(await put(1, first)).toMatchObject({ status: 409, body: { error: { details: { reason: 'film_there' } } } })
    expect(good(await runner(run, 'POST', `/${id}/complete`))).toEqual({ id, video: true })
    expect(await begin(run, { at, video, pictures: [] })).toEqual({ id, video: null, pictures: [], arrived: true })
  })

  test('two of everything at the same moment make one film', async () => {
    const { run, at } = await triedRun({ film: null })
    openUploads.clear()
    // each of them has begun an upload before the first one is written down
    const all = Promise.withResolvers<void>()
    uploadBegins = (nth) => { if (nth === 3) all.resolve(); return Promise.race([all.promise, Bun.sleep(5000)]) }
    const begun = await Promise.all([1, 2, 3].map(() => begin(run, { at }))).finally(() => { uploadBegins = null })
    expect(new Set(begun.map((b) => b.id)).size).toBe(1)
    expect(openUploads.size).toBe(1)
    const id = begun[0]!.id
    const pictures = await Promise.all([1, 2].map(() => runner(run, 'PUT', `/${id}/pictures/0`, jpeg(1), { type: 'image/jpeg' })))
    expect(pictures.map((p) => p.status).sort()[0]).toBe(200)
    await Promise.all([1, 2].map(() => runner(run, 'PUT', `/${id}/parts/1`, webm(9000))))
    const done = await Promise.all([1, 2].map(() => runner(run, 'POST', `/${id}/complete`)))
    expect(done.some((d) => d.status === 200)).toBe(true)
    expect(await noteOf(run)).toMatchObject({ id, video: 'there', pictures: 1 })
    expect((await objectsOf(id)).filter((o) => o.state === 'ready').map((o) => o.class)).toEqual(['run_film', 'run_film_picture'])
  })

  test('a picture is a JPEG of at most 2 MB, of a place that was named', async () => {
    const { run, at } = await triedRun({ film: null })
    const { id } = await begin(run, { at, video: null })
    const put = (place: number | string, body: Uint8Array, type = 'image/jpeg', o = {}) => runner(run, 'PUT', `/${id}/pictures/${place}`, body, { type, ...o })
    expect(await put(0, new TextEncoder().encode('<svg onload=alert(1)>'))).toMatchObject({ status: 400, body: { error: { details: { reason: 'not_a_picture' } } } })
    expect((await put(0, jpeg(1), 'image/svg+xml')).status).toBe(415)
    expect((await put(0, jpeg(1, RUN_FILM_LIMITS.pictureBytes + 1))).status).toBe(413)
    expect((await put(0, jpeg(1), 'image/jpeg', { sha: sha(jpeg(2)) })).status).toBe(422)
    expect((await put(2, jpeg(1))).status).toBe(404)
    expect((await put(99, jpeg(1))).status).toBe(400)
    expect((await put(0, new Uint8Array(0))).status).toBe(400)
    good(await put(0, jpeg(1, RUN_FILM_LIMITS.pictureBytes)))
    good(await put(0, jpeg(1, RUN_FILM_LIMITS.pictureBytes)))
    expect((await objectsOf(id)).map((o) => o.class)).toEqual(['run_film_picture'])
  })

  test('what is said of it is checked: too large, too many, of nothing', async () => {
    const { run, at } = await triedRun({ film: null })
    const refused = async (over: Record<string, unknown>) => (await runner(run, 'POST', '', beginBody(run, { at, over }))).status
    expect(await refused({ video: { seconds: 10, bytes: RUN_FILM_LIMITS.videoBytes + 1, sha256: sha(jpeg(1)) } })).toBe(400)
    expect(await refused({ video: { seconds: 10, bytes: 0, sha256: sha(jpeg(1)) } })).toBe(400)
    expect(await refused({ pictures: Array.from({ length: 24 }, () => ({ line: 1 })) })).toBe(400)
    expect(await refused({ pictures: [{ line: 1, extra: 0 }] })).toBe(400)
    expect(await refused({ pictures: [{}] })).toBe(400)
    expect(await refused({ steps: Array.from({ length: 201 }, () => ({ second: 1, did: 'click' })) })).toBe(400)
    expect(await refused({ steps: [{ second: 1, did: 'steal' }] })).toBe(400)
    expect(await refused({ round: 0 })).toBe(400)
    expect((await runner(run, 'POST', '')).status).toBe(400)
  })

  test('a secret in the name of a button is masked, and a name without words is left out', async () => {
    const { run, at } = await triedRun({ film: null })
    const key = ['AKIA', 'Z', 'Q7', 'X'.repeat(13)].join('')
    const { id } = await begin(run, { at, video: null, pictures: [], over: { steps: [{ second: 1, did: 'click', what: `Copy ${key}` }, { second: 2, did: 'click', what: ' \n ' }] } })
    good(await runner(run, 'POST', `/${id}/complete`))
    const film = await filmOf(run, id)
    expect(film.steps[0]!.what).toStartWith('Copy ')
    expect(film.steps[0]!.what).not.toContain(key)
    expect(film.steps[1]).toEqual({ second: 2, did: 'click' })
  })
})

describe('the sender of a workspace', () => {
  test('sends a film whole, also when the platform is away for a moment, and a second time without sending anything', async () => {
    const { run, at } = await triedRun({ film: null })
    const folder = mkdtempSync(join(tmpdir(), 'films-'))
    const video = webm(TRANSFER_PART_BYTES + 5000, 11)
    writeFileSync(join(folder, 'v.webm'), video)
    writeFileSync(join(folder, 'a.jpg'), jpeg(4))
    writeFileSync(join(folder, 'b.jpg'), jpeg(5))
    let calls = 0
    const films = createRunFilms({
      baseUrl: BASE, token: () => `runner-session:${h.A}:${run.workspaceId}`, backoffMs: 1,
      fetch: async (url, init) => (++calls === 4 ? new Response('', { status: 503 }) : app.request(new URL(url).pathname, { ...init, listener: 'internal' } as Parameters<WorldApp['request']>[1])),
    })
    const tried = { runId: run.id, threadId: run.threadId!, round: 1, time: 1, at, film: { folder, width: 1280, height: 720, video: { file: 'v.webm', seconds: 71.7, bytes: video.length }, pictures: [{ line: 2, file: 'a.jpg' }, { extra: 0, file: 'b.jpg' }], steps: [{ second: 0, did: 'open' as const, what: '/' }] } }
    try {
      films.send(tried)
      await films.idle()
      const note = await noteOf(run)
      expect(note).toMatchObject({ video: 'there', pictures: 2 })
      expect(await filmOf(run, note!.id!)).toMatchObject({ seconds: 72, pictures: [{ place: 0, line: 2, extra: null }, { place: 1, line: null, extra: 0 }], steps: [{ did: 'open', what: '/' }] })
      expect(await fileOf(h.P.dana, `${run.id}/films/${note!.id}/video`)).toEqual(video)
      expect(await fileOf(h.P.dana, `${run.id}/films/${note!.id}/pictures/1`)).toEqual(jpeg(5))
      calls = 100
      films.send(tried)
      await films.idle()
      expect(calls).toBe(101)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe('without a video', () => {
  test('a film that could not be made has its pictures, and says so', async () => {
    const { run, id } = await triedRun({ film: { video: null } })
    expect(await noteOf(run)).toEqual({ id, video: 'none', noRoom: false, until: null, pictures: 2 })
    expect(await filmOf(run, id)).toMatchObject({ video: 'none', seconds: null, pictures: [{ place: 0 }, { place: 1 }] })
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/video`)).toBe(404)
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/pictures/0`)).toEqual(jpeg(1))
  })

  test('an organisation without room keeps what fits: the run is not failed for it, and the reason is said', async () => {
    const used = Number(((await h.w.t.admin`select coalesce(sum(size_bytes), 0)::text as n from objects where org_id = ${h.A} and state in ('ready', 'pending', 'verifying')`) as Array<{ n: string }>)[0]!.n)
    const small = appWith({ bytesMax: used + 8000 })
    const { run, at } = await triedRun({ film: null })
    const id = await send(run, { at }, small)
    expect(await noteOf(run)).toEqual({ id, video: 'none', noRoom: true, until: null, pictures: 2 })
    expect((await h.row(run.id)).status).toBe('running')
    // it is said before the video is sent
    const told = await triedRun({ film: null })
    expect((await begin(told.run, { at: told.at, pictures: [] }, small)).video).toBeNull()
    // there was room when it began, and none when it came
    const second = await triedRun({ film: null })
    const wanted = await begin(second.run, { at: second.at, pictures: [] })
    good(await runner(second.run, 'PUT', `/${wanted.id}/parts/1`, webm(9000)))
    expect(good(await runner(second.run, 'POST', `/${wanted.id}/complete`, undefined, { via: small }))).toEqual({ id: wanted.id, video: false })
    expect(await noteOf(second.run)).toMatchObject({ video: 'none', noRoom: true })
    expect(await objectsOf(wanted.id)).toEqual([])
  })

  test('a film that never comes stops being on its way after an hour', async () => {
    const { run, at } = await triedRun({ film: null })
    h.w.clock.now += FILM_ARRIVES_MS - 1000
    expect(await noteOf(run)).toMatchObject({ video: 'coming' })
    const { id } = await begin(run, { at })
    good(await runner(run, 'PUT', `/${id}/pictures/0`, jpeg(1), { type: 'image/jpeg' }))
    // begun again, only what did not come is asked for
    expect(await begin(run, { at })).toMatchObject({ id, pictures: [1] })
    h.w.clock.now += FILM_ARRIVES_MS + 1000
    expect(await noteOf(run)).toEqual({ id, video: 'none', noRoom: false, until: null, pictures: 1 })
    const other = await triedRun({ film: null })
    h.w.clock.now += FILM_ARRIVES_MS + 1000
    expect(await noteOf(other.run)).toBeNull()
  })
})

describe('which film', () => {
  test('the film of a later try takes the place of the one before, whose files go; one that comes late is refused', async () => {
    const { run, id, at } = await triedRun()
    const later = new Date((h.w.clock.now += 5000)).toISOString()
    await h.tried(run, { lines: LINES, at: later, time: 2, recordingSeconds: 72 })
    const next = await send(run, { at: later, time: 2, video: webm(5000, 9) })
    expect(next).not.toBe(id)
    expect(await noteOf(run)).toMatchObject({ id: next, video: 'there' })
    expect((await get(h.P.dana, `${run.id}/films/${id}`)).status).toBe(404)
    expect((await objectsOf(id)).map((o) => o.state)).toEqual(['deleting', 'deleting', 'deleting'])
    expect(await runner(run, 'POST', '', beginBody(run, { at }))).toMatchObject({ status: 409, body: { error: { details: { reason: 'film_outdated' } } } })
    expect((await runner(run, 'POST', `/${id}/complete`)).status).toBe(404)
  })

  test('an upload that another try overtakes leaves nothing', async () => {
    const { run, at } = await triedRun({ film: null })
    openUploads.clear()
    const old = await begin(run, { at, video: webm(9000) })
    expect(openUploads.size).toBe(1)
    const later = new Date((h.w.clock.now += 5000)).toISOString()
    await begin(run, { at: later, time: 2, video: null, pictures: [] })
    expect((await runner(run, 'PUT', `/${old.id}/parts/1`, webm(9000))).status).toBe(404)
    expect(await objectsOf(old.id)).toEqual([])
    expect([...openUploads]).toEqual([])
  })

  test('a film that a later try replaces while its parts are joined leaves nothing', async () => {
    const { run, at } = await triedRun({ film: null })
    const { id } = await begin(run, { at, pictures: [] })
    good(await runner(run, 'PUT', `/${id}/parts/1`, webm(9000)))
    let done: Promise<Sent> | null = null
    await h.w.t.admin.begin(async (tx) => {
      await tx`select 1 from work_item_runs where id = ${run.id} for update`
      done = runner(run, 'POST', `/${id}/complete`)
      const waits = async () => ((await tx`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }])[0].n
      for (let i = 0; i < 200 && (await waits()) === 0; i++) await Bun.sleep(25)
      expect(await waits()).toBe(1)
      // what the first words of a later try do
      await tx`delete from work_item_run_films where id = ${id}`
    })
    expect(await done).toMatchObject({ status: 409, body: { error: { details: { reason: 'film_replaced' } } } })
    expect((await objectsOf(id)).filter((o) => o.state === 'ready')).toEqual([])
    expect(await noteOf(run)).toMatchObject({ id: null, video: 'coming' })
  })

  test('a run that was stopped takes none; one that finished does', async () => {
    const { run, at } = await triedRun({ film: null })
    await h.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now() where id = ${run.id}`
    expect(await runner(run, 'POST', '', beginBody(run, { at }))).toMatchObject({ status: 409, body: { error: { details: { reason: 'run_ended' } } } })
    await h.w.t.admin`update work_item_runs set status = 'finished' where id = ${run.id}`
    expect(await noteOf(run)).toMatchObject({ video: 'coming' })
    await send(run, { at })
    expect(await noteOf(run)).toMatchObject({ video: 'there' })
  })

  test('another workspace, another organisation, another thread and a run that is not there are not found', async () => {
    const { run, at } = await triedRun({ film: null })
    const { id } = await begin(run, { at })
    const other = { workspaceId: h.WS.ravi }
    for (const [who, org] of [[other, h.A], [run, h.c.orgB.id]] as const) {
      expect((await runner(who, 'POST', '', beginBody(run, { at }), { org })).status).toBe(404)
      expect((await runner(who, 'PUT', `/${id}/pictures/0`, jpeg(1), { type: 'image/jpeg', org })).status).toBe(404)
      expect((await runner(who, 'PUT', `/${id}/parts/1`, webm(9000), { org })).status).toBe(404)
      expect((await runner(who, 'POST', `/${id}/complete`, undefined, { org })).status).toBe(404)
    }
    for (const over of [{ threadId: 'another' }, { runId: Bun.randomUUIDv7() }, { runId: 'x' }, { round: 2 }]) expect((await runner(run, 'POST', '', beginBody(run, { at, over }))).status).toBe(404)
    const none = await app.request('/internal/v1/runner/run-films', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(none.status).toBe(401)
  })
})

describe('who may see it', () => {
  test('whoever may see the project, and nobody else: not one word of it', async () => {
    const { run, id } = await triedRun()
    const { run: another } = await triedRun()
    const paths = [`${run.id}/films/${id}`, `${run.id}/films/${id}/video`, `${run.id}/films/${id}/pictures/0`]
    for (const path of paths) {
      for (const who of [h.P.viewer, h.P.ravi, h.P.owner]) expect([path, (await get(who, path)).status]).toEqual([path, path.endsWith(id) ? 200 : 302])
      for (const [who, org, status] of [[colleague, h.A, 404], [h.P.outsider, h.A, 404], [h.P.outsider, h.c.orgB.id, 404], [null, h.A, 401]] as const) {
        const res = await get(who, path, org)
        expect([path, res.status]).toEqual([path, status])
        expect(res.text).not.toContain('basket')
      }
      // with the id of another run of the project
      expect((await get(h.P.dana, path.replace(run.id, another.id))).status).toBe(404)
    }
    expect((await get(h.P.dana, `${run.id}/films/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await get(h.P.dana, `${run.id}/films/nonsense`)).status).toBe(400)
  })

  test('no object route gives it', async () => {
    const { id } = await triedRun()
    for (const { id: object } of await objectsOf(id)) for (const who of [h.P.owner, h.P.dana]) expect((await app.call(who, 'GET', `/api/v1/orgs/${h.A}/objects/${object}/download-url`)).status).toBe(404)
  })

  test('a link that names only the run finds it for who may see it, in the right organisation', async () => {
    const { run, key } = await triedRun()
    const find = (who: Person | null, id = run.id) => app.call(who, 'GET', `/api/v1/me/cloud-runs/${id}`)
    const [org] = (await h.w.t.admin`select slug from organizations where id = ${h.A}`) as Array<{ slug: string }>
    for (const who of [h.P.dana, h.P.viewer, h.P.owner]) expect(await find(who)).toMatchObject({ status: 200, body: { orgSlug: org!.slug, projectKey: h.projectKey, itemKey: key, runId: run.id } })
    for (const who of [colleague, h.P.outsider]) expect((await find(who)).status).toBe(404)
    expect((await find(null)).status).toBe(401)
    expect((await find(h.P.dana, Bun.randomUUIDv7())).status).toBe(404)
    expect((await find(h.P.dana, 'x')).status).toBe(400)
    // CTL-4: from an address that the organisation did not list, who may see it hears that alone, and everybody else nothing new
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(['specs.run_steps', 'cloud.ip_list'].map((name) => [name, { enabled: true, percent: 100 }]))), logger: h.w.deps.logger })
    const copy = h.w.app({ deps: { objectStore: store, flags } })
    await onlyFromOffice(h.w, h.A, 'on', [copy])
    try {
      const from = async (ip: string, who: Person) => copy.call(who, 'GET', `/api/v1/me/cloud-runs/${run.id}`, undefined, { 'x-test-ip': ip })
      const refused = await from(HOME, h.P.dana)
      expect([refused.status, refused.body.error.code, refused.text.includes(key)]).toEqual([403, 'address_refused', false])
      expect([(await from(OFFICE, h.P.dana)).status, (await from(HOME, colleague)).body.error.code, (await from(HOME, h.P.outsider)).body.error.code]).toEqual([200, 'not_found', 'not_found'])
    } finally {
      await onlyFromOffice(h.w, h.A, null, [copy])
      flags.stop()
    }
  })
})

describe('how long it is kept', () => {
  test('90 days to the minute, and then only its pictures', async () => {
    const { run, id } = await triedRun()
    const cameBefore = (ms: number) => h.w.t.admin`update work_item_run_films set arrived_at = ${new Date(h.w.clock.now - ms)} where id = ${id}`
    const states = async () => (await objectsOf(id)).map((o) => [o.class, o.state])
    const all = [['run_film', 'ready'], ['run_film_picture', 'ready'], ['run_film_picture', 'ready']]
    await cameBefore(90 * DAY - 60_000)
    expect((await sweep()).videos).toBe(0)
    expect(await states()).toEqual(all)
    expect(await noteOf(run)).toMatchObject({ video: 'there', until: new Date(h.w.clock.now + 60_000).toISOString() })
    await cameBefore(90 * DAY)
    expect((await sweep()).videos).toBe(1)
    expect(await states()).toEqual([['run_film', 'deleting'], ...all.slice(1)])
    expect((await sweep()).videos).toBe(0)
    expect(await noteOf(run)).toEqual({ id, video: 'gone', noRoom: false, until: null, pictures: 2 })
    expect(await filmOf(run, id)).toMatchObject({ video: 'gone', until: null, pictures: [{ place: 0 }, { place: 1 }], steps: [{ did: 'open' }, { did: 'click' }] })
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/video`)).toBe(404)
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/pictures/0`)).toEqual(jpeg(1))
  })

  test('from the minute on that its days are over nobody gets it, also before it is deleted', async () => {
    const { run, id } = await triedRun()
    expect(await settings({ days: 1 })).toMatchObject({ status: 200, body: { runVideos: { days: 1, pictureInPullRequest: true }, prSync: { moveItems: true } } })
    await h.w.t.admin`update work_item_run_films set arrived_at = ${new Date(h.w.clock.now - DAY)} where id = ${id}`
    expect(await noteOf(run)).toMatchObject({ video: 'gone' })
    expect(await fileOf(h.P.dana, `${run.id}/films/${id}/video`)).toBe(404)
    // longer again before the night: it is there still
    expect((await settings({ days: 365 })).status).toBe(200)
    expect((await sweep()).videos).toBe(0)
    expect(await noteOf(run)).toMatchObject({ video: 'there' })
    await settings({ days: 90 })
  })

  test('a project that keeps them longer while the night is at work loses no other one', async () => {
    const [first, second] = [await triedRun(), await triedRun()]
    await h.w.t.admin`update work_item_run_films set arrived_at = ${new Date(h.w.clock.now - 91 * DAY)} where id = ${first.id}`
    await h.w.t.admin`update work_item_run_films set arrived_at = ${new Date(h.w.clock.now - 90.5 * DAY)} where id = ${second.id}`
    const { objects } = app.deps
    let longer: { status: number } | null = null
    const swept = await sweepFilms(
      { objects: { abortServerUpload: objects.abortServerUpload.bind(objects), delete: async (tx, org, id) => { longer ??= await settings({ days: 365 }); return objects.delete(tx, org, id) } } },
      { db: h.w.t.db, signal: new AbortController().signal, now: () => new Date(h.w.clock.now) },
    )
    expect(longer).toMatchObject({ status: 200 })
    expect(swept.videos).toBe(1)
    expect([(await noteOf(first.run))!.video, (await noteOf(second.run))!.video]).toEqual(['gone', 'there'])
    await settings({ days: 90 })
    expect((await sweep()).videos).toBe(1)
  })

  test('who may manage the project says it, with a record; a wrong number changes nothing', async () => {
    const audits = async () => (await h.w.t.admin`select details from audit_events where action = 'specs.run_videos.settings_changed' and org_id = ${h.A} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>
    const before = (await audits()).length
    for (const days of [0, 366, 1.5, '30', null, -1]) expect([days, (await settings({ days })).status]).toEqual([days, 400])
    expect((await settings({})).status).toBe(400)
    expect((await settings({ days: 30, more: 1 })).status).toBe(400)
    for (const who of [h.P.dana, h.P.viewer]) expect((await settings({ days: 30 }, who)).status).toBe(403)
    expect((await settings({ days: 30 }, h.P.outsider)).status).toBe(404)
    expect((await audits()).length).toBe(before)
    expect((await settings({ days: 30, pictureInPullRequest: false })).body.runVideos).toEqual({ days: 30, pictureInPullRequest: false })
    expect((await settings({ days: 30 })).status).toBe(200)
    expect((await audits()).slice(before).map((a) => a.details)).toEqual([{ project_id: h.projectId, changed: ['days', 'pictureInPullRequest'], days: 30, pictureInPullRequest: false }])
    const read = await app.call(h.P.viewer, 'GET', `/api/v1/orgs/${h.A}/spec-projects/${h.projectId}/settings`)
    expect(read.body.runVideos).toEqual({ days: 30, pictureInPullRequest: false })
    await settings({ days: 90, pictureInPullRequest: true })
  })

  test('the files of a run that is deleted go, those of a try that was made again too, and an upload that nobody finished', async () => {
    const gone = await triedRun()
    const again = await triedRun()
    const kept = await triedRun()
    const lost = await triedRun({ film: null })
    openUploads.clear()
    const { id: lostId } = await begin(lost.run, { at: lost.at })
    expect(openUploads.size).toBe(1)
    good(await runner(lost.run, 'PUT', `/${lostId}/pictures/0`, jpeg(1), { type: 'image/jpeg' }))
    await h.w.t.admin`delete from work_item_runs where id = ${gone.run.id}`
    await h.tried(again.run, { lines: LINES, time: 2, state: 'not_started', why: 'It ended.', at: new Date(h.w.clock.now + 1000).toISOString() })
    expect(await sweep()).toEqual({ videos: 0, films: 0, uploads: 0, files: 0 })
    const now = h.w.clock.now
    h.w.clock.now += DAY + 2000
    const swept = await sweep()
    expect(swept.films).toBeGreaterThan(0)
    expect(swept.uploads).toBeGreaterThan(0)
    expect([...openUploads]).toEqual([])
    expect(swept.files).toBeGreaterThan(0)
    h.w.clock.now = now
    for (const { id } of [gone, again]) expect((await objectsOf(id)).map((o) => o.state)).toEqual(['deleting', 'deleting', 'deleting'])
    expect((await objectsOf(kept.id)).map((o) => o.state)).toEqual(['ready', 'ready', 'ready'])
    expect(await noteOf(again.run)).toBeNull()
    expect(await noteOf(lost.run)).toMatchObject({ id: lostId, video: 'none', pictures: 1 })
    expect((await runner(lost.run, 'PUT', `/${lostId}/parts/1`, webm(9000))).status).toBe(409)
    expect((await objects()).filter((o) => o.state === 'pending')).toEqual([])
  })
})

describe('the picture in a pull request', () => {
  test('is given without a sign-in to who has its address, for pages of other hosts; nothing else of the film is', async () => {
    const { run, id } = await triedRun()
    const [{ token }] = (await h.w.t.admin`select picture_token as token from work_item_run_films where id = ${id}`) as [{ token: string }]
    const picture = (file = `${token}.jpg`, org = h.A) => app.fetch(`${BASE}/api/v1/orgs/${org}/run-pictures/${file}`)
    const res = await picture()
    expect([res.status, res.headers.get('content-type'), res.headers.get('cross-origin-resource-policy'), res.headers.get('x-content-type-options'), res.headers.get('cache-control')]).toEqual([200, 'image/jpeg', 'cross-origin', 'nosniff', 'public, max-age=3600'])
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg(1))
    expect((await picture(`${token}.jpg`, h.c.orgB.id)).status).toBe(404)
    expect((await picture(`${'x'.repeat(43)}.jpg`)).status).toBe(404)
    expect((await picture(`${id}.jpg`)).status).toBe(404)
    expect((await picture(token)).status).toBe(400)
    // the project does not want it, or everybody could read the pull request
    await settings({ pictureInPullRequest: false })
    expect((await picture()).status).toBe(404)
    await settings({ pictureInPullRequest: true })
    await h.w.t.admin`update repositories set private = false where id = ${h.repoId}`
    expect((await picture()).status).toBe(404)
    await h.w.t.admin`update repositories set private = true where id = ${h.repoId}`
    expect((await picture()).status).toBe(200)
    const off = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.run_in_cloud', { enabled: true, percent: 100, denyOrgs: [h.A] }]])), logger: h.w.deps.logger })
    await off.start()
    const shut = h.w.app({ deps: { objectStore: store, flags: off } })
    const refused = await shut.fetch(`${BASE}/api/v1/orgs/${h.A}/run-pictures/${token}.jpg`)
    expect([refused.status, ((await refused.json()) as { error: { code: string } }).error.code]).toEqual([403, 'feature_disabled'])
    off.stop()
    await whileShut(h.w.t.admin, h.A, async (state) => expect([state, (await picture()).status]).toEqual([state, 404]))
    expect((await picture()).status).toBe(200)
    // the run is told without the address: whoever may see it has the pictures by their own right
    expect(JSON.stringify((await get(h.P.dana, run.id)).body)).not.toContain(token)
    expect(JSON.stringify(await filmOf(run, id))).not.toContain(token)
  })

  test('the pull request is written when the change was tried out, and again when the film came: with the minutes, the picture and where to watch', async () => {
    let n = 700
    const told = async (o: { film?: Film; before?: (run: RunRow) => Promise<unknown> } = {}) => {
      const { run, at } = await triedRun({ film: null })
      const number = ++n
      h.pulls.set(number, { state: 'open', branch: run.branch!, body: 'What was done' })
      await h.steps(run, { steps: [{ step: 'try', state: 'done', seconds: 60, costUsd: 0 }], spentUsd: 0 })
      await h.event(run, { state: 'working', pr: h.pr(number) })
      expect((await h.jobs(TRIED_JOB, run.id)).filter(Boolean)).toEqual([])
      const first = h.pulls.get(number)!.body
      await o.before?.(run)
      const id = await send(run, { at, ...o.film })
      expect((await h.jobs(TRIED_JOB, run.id)).filter(Boolean)).toEqual([])
      const [{ token }] = (await h.w.t.admin`select picture_token as token from work_item_run_films where id = ${id}`) as [{ token: string }]
      return { run, number, first, text: h.pulls.get(number)!.body, link: `${h.env.publicUrl}/run/${run.id}?round=1`, picture: `${h.env.publicUrl}/api/v1/orgs/${h.A}/run-pictures/${token}.jpg` }
    }
    const it = await told()
    expect(it.first).toContain(`[See what was tried](${it.link})`)
    expect(it.first).toContain('| The basket stays | Holds | none |')
    expect(it.first).not.toContain('![')
    expect(it.text).toContain(`[Watch the agent use it](${it.link})\n\n[![What the agent saw](${it.picture})](${it.link})\n`)
    expect(it.text).toContain(`| The basket stays | Holds | none | [0:01](${it.link}&at=1) |\n| A code counts once | **Does not hold** | none | [0:14](${it.link}&at=14) |`)
    expect(it.text).toEndWith('What was done')
    // the address of the picture is the one that is served
    const { pathname } = new URL(it.picture)
    expect((await app.fetch(`${BASE}${pathname}`)).status).toBe(200)
    // the same report again writes nothing
    const { writes } = h.pulls
    await h.jobs(TRIED_JOB, it.run.id)
    expect(h.pulls.writes).toBe(writes)

    const none = await told({ film: { video: null } })
    expect(none.text).toContain(`[See what was tried](${none.link})\n\n[![What the agent saw](${none.picture})]`)
    expect(none.text).not.toContain('In the video')

    await settings({ pictureInPullRequest: false })
    const plain = await told()
    expect(plain.text).toContain(`[Watch the agent use it](${plain.link})\n\n| "Done when" |`)
    expect(plain.text).not.toContain('run-pictures')
    await settings({ pictureInPullRequest: true })

    await h.w.t.admin`update repositories set private = false where id = ${h.repoId}`
    try {
      const open = await told()
      expect(open.text).toContain(`| Line 1 | Holds | none | [0:01](${open.link}&at=1) |`)
      for (const word of ['run-pictures', 'basket', 'It counted twice']) expect(open.text).not.toContain(word)
    } finally {
      await h.w.t.admin`update repositories set private = true where id = ${h.repoId}`
    }
    // merged before the film came: it stays as it was
    const merged = await told({ before: async (run) => { for (const [k, pr] of h.pulls) if (k === n) h.pulls.set(k, { ...pr, state: 'merged' }); expect(run.id).toBeTruthy() } })
    expect(merged.text).toBe(merged.first)
  })

  test('the first one that came, also when the first line has none', async () => {
    const { run, at } = await triedRun({ film: null })
    const { id } = await begin(run, { at, video: null })
    good(await runner(run, 'PUT', `/${id}/pictures/1`, jpeg(2), { type: 'image/jpeg' }))
    const [{ token }] = (await h.w.t.admin`select picture_token as token from work_item_run_films where id = ${id}`) as [{ token: string }]
    expect(new Uint8Array(await (await app.fetch(`${BASE}/api/v1/orgs/${h.A}/run-pictures/${token}.jpg`)).arrayBuffer())).toEqual(jpeg(2))
  })
})
