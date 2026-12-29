/**
 * CWK-5: the film of a try on its way to the platform, against a fake of the platform's four routes. A walk that is whole, one that breaks off
 * at each of its calls, what the platform refuses, a later try, files that are gone or too large, giving up after an hour, a stop, and
 * that nothing of the film is in the log.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUN_FILM_LIMITS } from '@nexgile/platform-client'
import { RunFilmBegin } from '@nexgile/platform-client/internal'
import { setLogWriters } from '../log.ts'
import { createRunFilms, filmBegin, type RunFilmsOptions, type TriedFilm } from '../run-films.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })
const said = () => lines.filter(l => l.includes(' runner.run_film ')).map((l) => {
  const { outcome, reason, attempt } = JSON.parse(l.slice(l.indexOf('{'))) as Record<string, string | number | undefined>
  return [outcome, reason, attempt].filter(x => x !== undefined).join(' ')
})

const TOKEN = 'nrs_test-session-token'
const PART = 1000
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const bytesOf = (size: number, seed: number) => Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed) % 256)

/** The platform: what came of each film, by the run and its round; each call can be made to fail. */
function platform() {
  const films = new Map<string, { id: string; begin: RunFilmBegin; pictures: Map<number, Uint8Array>; parts: Map<number, Uint8Array>; arrived: boolean }>()
  const calls: string[] = []
  let fails: ((call: string, nth: number) => Response | 'no answer' | undefined) | null = null
  const refuse = (status: number, reason: string, headers = {}) => Response.json({ error: { code: 'conflict', message: 'refused', details: { reason } } }, { status, headers })
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const route = new URL(url).pathname.replace('/internal/v1/runner/run-films', '')
    const name = `${init.method} ${route.replace(/[0-9a-f-]{36}/, ':id') || '/'}`
    calls.push(name)
    // decided when the call is made: one that is on its way when the platform comes back was lost all the same
    const failed = fails?.(name, calls.filter(c => c === name).length)
    await Bun.sleep(0)
    if (failed === 'no answer') throw new TypeError('fetch failed')
    if (failed) return failed
    const headers = new Headers(init.headers)
    if (headers.get('authorization') !== `Bearer ${TOKEN}`) return refuse(401, 'token_expired')
    if (route === '') {
      const begin = RunFilmBegin.parse(JSON.parse(init.body as string))
      const key = `${begin.runId}/${begin.round}`
      const known = films.get(key)
      if (known && known.begin.time > begin.time) return refuse(409, 'film_outdated')
      const film = known && known.begin.time === begin.time ? known : { id: randomUUID(), begin, pictures: new Map(), parts: new Map(), arrived: false }
      films.set(key, film)
      return Response.json({
        id: film.id, arrived: film.arrived,
        video: film.arrived || !begin.video ? null : { partBytes: PART, partCount: Math.ceil(begin.video.bytes / PART) },
        pictures: begin.pictures.map((_, i) => i).filter(i => !film.pictures.has(i)),
      })
    }
    const [, id, kind, n] = /^\/([^/]+)\/(pictures|parts|complete)(?:\/(\d+))?$/.exec(route)!
    const film = [...films.values()].find(f => f.id === id)
    if (!film) return refuse(404, 'not_found')
    if (kind === 'complete') {
      const video = film.begin.video
      const whole = Buffer.concat([...film.parts].sort(([a], [b]) => a - b).map(([, p]) => p))
      if (video && whole.length !== video.bytes) return refuse(409, 'parts_missing')
      if (video && sha(whole) !== video.sha256) { film.parts.clear(); return refuse(422, 'checksum_mismatch') }
      film.arrived = true
      return Response.json({ id, video: video !== undefined })
    }
    const bytes = new Uint8Array(init.body as Uint8Array)
    if (headers.get('x-content-sha256') !== sha(bytes)) return refuse(422, 'checksum_mismatch')
    expect(headers.get('content-type')).toBe(kind === 'pictures' ? 'image/jpeg' : 'application/octet-stream')
    film[kind as 'pictures' | 'parts'].set(Number(n), bytes)
    return Response.json({ sizeBytes: bytes.length })
  }
  return { films, calls, fetch, refuse, fail: (f: typeof fails) => { fails = f }, only: () => [...films.values()][0]! }
}

let root: string
let at: ReturnType<typeof platform>
let clock: number
let waits: number[]
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'run-films-')); at = platform(); clock = 0; waits = [] })
afterEach(() => rmSync(root, { recursive: true, force: true }))
const sender = (o: Partial<RunFilmsOptions> = {}) =>
  createRunFilms({ baseUrl: 'http://platform.test/', token: () => TOKEN, fetch: at.fetch, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms }, ...o })

const VIDEO = bytesOf(2500, 1)
/** A try with its files on the disk, as the engine leaves them. */
function tried(o: { runId?: string; threadId?: string; time?: number; video?: Uint8Array | null; pictures?: number } = {}): TriedFilm {
  const { runId = 'run-1', threadId = 'thread-1', time = 1 } = o
  const video = o.video === undefined ? VIDEO : o.video
  const folder = join(root, threadId)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  if (video) writeFileSync(join(folder, `1-${time}.webm`), video)
  const pictures = Array.from({ length: o.pictures ?? 2 }, (_, i) => ({ ...(i < 2 ? { line: i + 1 } : { extra: i - 2 }), file: `1-${time}-${i}.jpg` }))
  pictures.forEach(({ file }, i) => writeFileSync(join(folder, file), bytesOf(300 + i, i)))
  return {
    runId, threadId, round: 1, time, at: `2026-12-03T10:0${time}:00.000Z`,
    film: { folder, width: 1280, height: 720, ...(video ? { video: { file: `1-${time}.webm`, seconds: 71.6, bytes: video.length } } : {}), pictures, steps: [{ second: 0, did: 'open', what: '/secret-basket' }, { second: 2, did: 'click', what: 'Pay', browser: 'Kim' }] },
  }
}
const send = async (film: TriedFilm, o: Partial<RunFilmsOptions> = {}) => { const films = sender(o); films.send(film); await films.idle() }
const whole = () => {
  const { arrived, pictures, parts } = at.only()
  expect([arrived, [...pictures.keys()].sort(), sha(Buffer.concat([...parts].sort(([a], [b]) => a - b).map(([, p]) => p)))]).toEqual([true, [0, 1], sha(VIDEO)])
}

describe('a film goes to the platform', () => {
  it('says what it is of, sends the pictures, the parts and the end', async () => {
    await send(tried())
    expect(at.calls).toEqual(['POST /', 'PUT /:id/pictures/0', 'PUT /:id/pictures/1', 'PUT /:id/parts/1', 'PUT /:id/parts/2', 'PUT /:id/parts/3', 'POST /:id/complete'])
    whole()
    expect(at.only().begin).toEqual({
      runId: 'run-1', threadId: 'thread-1', round: 1, time: 1, at: '2026-12-03T10:01:00.000Z', width: 1280, height: 720,
      video: { seconds: 72, bytes: 2500, sha256: sha(VIDEO) }, pictures: [{ line: 1 }, { line: 2 }], steps: [{ second: 0, did: 'open', what: '/secret-basket' }, { second: 2, did: 'click', what: 'Pay', browser: 'Kim' }],
    })
    expect(said()).toEqual(['sent 1'])
    for (const word of ['secret-basket', 'Pay', '.webm', root, TOKEN]) expect(lines.join('\n')).not.toContain(word)
  })

  it('has nothing to send for a try without a film; a film without a video has its pictures', async () => {
    await send({ ...tried(), film: undefined })
    expect(at.calls).toEqual([])
    await send(tried({ video: null, pictures: 3 }))
    expect(at.calls).toEqual(['POST /', 'PUT /:id/pictures/0', 'PUT /:id/pictures/1', 'PUT /:id/pictures/2', 'POST /:id/complete'])
    expect(at.only().begin.pictures).toEqual([{ line: 1 }, { line: 2 }, { extra: 0 }])
    expect(at.only().begin.video).toBeUndefined()
  })

  it('told again after a restart, a film that is there is not sent again', async () => {
    const film = tried()
    await send(film)
    at.calls.length = 0
    await send(film)
    expect(at.calls).toEqual(['POST /'])
  })

  it('goes on where it stopped, whichever call fails: no answer, 500, 429, a session that was just replaced, bytes that changed on the way', async () => {
    for (const name of ['POST /', 'PUT /:id/pictures/1', 'PUT /:id/parts/2', 'POST /:id/complete']) {
      for (const [what, failure] of [['network', 'no answer'], ['status_500', new Response('', { status: 500 })], ['rate_limited', at.refuse(429, 'rate_limited', { 'retry-after': '7' })], ['token_expired', at.refuse(401, 'token_expired')], ['checksum_mismatch', at.refuse(422, 'checksum_mismatch')]] as const) {
        at = platform(); lines = []; waits = []
        at.fail((call, nth) => (call === name && nth <= 2 ? (failure === 'no answer' ? failure : failure.clone() as Response) : undefined))
        await send(tried())
        expect([name, said()]).toEqual([name, [`waits ${what} 1`, `waits ${what} 2`, 'sent 3']])
        whole()
        // a picture that came is not sent a second time
        expect(at.calls.filter(c => c === 'PUT /:id/pictures/0').length).toBe(1)
        expect(waits.length).toBe(2)
        if (what === 'rate_limited') expect(Math.min(...waits)).toBeGreaterThanOrEqual(7000)
      }
    }
  })

  it('sends the parts again when the platform has not all of them at the end', async () => {
    at.fail((call, nth) => {
      if (call !== 'POST /:id/complete' || nth > 1) return undefined
      at.only().parts.delete(2) // the storage lost one
      return at.refuse(409, 'parts_missing')
    })
    await send(tried())
    expect(said()).toEqual(['waits parts_missing 1', 'sent 2'])
    whole()
  })

  it('waits longer each time, at most a minute and a half, and gives up after an hour', async () => {
    at.fail(() => 'no answer')
    await send(tried())
    expect(clock).toBeLessThanOrEqual(3_600_000)
    expect(clock).toBeGreaterThan(3_600_000 - 90_000)
    expect(waits[0]).toBeLessThanOrEqual(1500)
    expect(Math.max(...waits)).toBeLessThanOrEqual(90_000)
    expect(waits.length).toBeGreaterThan(40)
    expect(said().at(-1)).toStartWith('given_up network')
  })

  it('does not ask again when the platform refuses it', async () => {
    for (const [status, reason] of [[404, 'not_found'], [409, 'run_ended'], [409, 'film_outdated'], [400, 'validation_failed'], [403, 'forbidden'], [413, 'payload_too_large']] as const) {
      at = platform(); lines = []
      at.fail(() => at.refuse(status, reason))
      await send(tried())
      expect([at.calls, said()]).toEqual([['POST /'], [`refused ${reason} 1`]])
    }
    at = platform(); lines = []
    at.fail(() => Response.json({ id: 'x' }))
    await send(tried())
    expect(said()).toEqual(['refused invalid_answer 1'])
  })
})

describe('what is on the disk', () => {
  it('a video that is gone or cannot be read is nothing to send; a picture that is gone is left out, and the others keep their places', async () => {
    const film = tried({ pictures: 3 })
    rmSync(join(film.film!.folder, '1-1-0.jpg'))
    await send(film)
    expect(at.only().begin.pictures).toEqual([{ line: 2 }, { extra: 0 }])
    expect([...at.only().pictures].map(([place, bytes]) => [place, sha(bytes)])).toEqual([[0, sha(bytesOf(301, 1))], [1, sha(bytesOf(302, 2))]])
    at = platform(); lines = []
    rmSync(film.film!.folder, { recursive: true })
    await send(film)
    expect([at.calls, said()]).toEqual([[], ['refused files_gone 1']])
  })

  it('never says more than the platform takes: a video or picture that is too large is left out, words are cut', () => {
    const film = tried({ pictures: 2 }) as Parameters<typeof filmBegin>[0]
    film.film.steps = Array.from({ length: 300 }, () => ({ second: 1, did: 'click' as const, what: '😀'.repeat(300), browser: 'x'.repeat(90) }))
    const { begin, video, pictures } = filmBegin(film, { video: new Uint8Array(RUN_FILM_LIMITS.videoBytes + 1), pictures: [new Uint8Array(RUN_FILM_LIMITS.pictureBytes + 1), bytesOf(10, 1)] })
    expect(begin.video).toBeUndefined()
    expect([video, begin.pictures, pictures.length]).toEqual([null, [{ line: 2 }], 1])
    expect(begin.steps.length).toBe(200)
    expect([...begin.steps[0]!.what!].length).toBe(200)
    expect(filmBegin(film, { video: new Uint8Array(0), pictures: [new Uint8Array(0), null] }).begin.pictures).toEqual([])
    film.film.steps = [{ second: 1, did: 'click', what: 'x'.repeat(250), browser: 'y'.repeat(90) }]
    expect(RunFilmBegin.safeParse(filmBegin(film, { video: null, pictures: [] }).begin).success).toBe(true)
  })
})

describe('more than one', () => {
  it('one after the other; a later try of the thread ends the one before', async () => {
    const films = sender({ sleep: async () => { await Bun.sleep(1) } })
    let isDown = true
    at.fail(() => (isDown ? 'no answer' : undefined))
    films.send(tried({ time: 1 }))
    films.send(tried({ runId: 'run-2', threadId: 'thread-2' }))
    await Bun.sleep(5)
    films.send(tried({ time: 2, video: bytesOf(1500, 9) }))
    isDown = false
    await films.idle()
    expect([...at.films].map(([key, { begin, arrived }]) => [key, begin.time, arrived])).toEqual([['run-2/1', 1, true], ['run-1/1', 2, true]])
  })

  it('a later try in the middle of the walk: nothing more of the earlier one is sent', async () => {
    const films = sender()
    let later: TriedFilm | null = tried({ time: 1 })
    const first = later
    at.fail((call) => {
      if (call === 'PUT /:id/parts/1' && later) { later = null; films.send(tried({ time: 2 })) }
      return undefined
    })
    films.send(first)
    while (later) await Bun.sleep(1)
    await films.idle()
    expect(at.calls.filter(c => c === 'POST /:id/complete').length).toBe(1)
    expect([at.only().begin.time, at.only().arrived]).toEqual([2, true])
  })

  it('a stop ends it at once, without a word', async () => {
    const films = sender({ sleep: undefined, backoffMs: 60_000 })
    at.fail(() => 'no answer')
    films.send(tried())
    while (said().length === 0) await Bun.sleep(1)
    films.stop()
    await films.idle()
    expect(said()).toEqual(['waits network 1'])
    films.send(tried({ time: 2 }))
    await films.idle()
    expect(at.calls).toEqual(['POST /'])
  })
})
