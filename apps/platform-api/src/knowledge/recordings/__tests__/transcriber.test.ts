/** Where a recording is written down, with a small program instead of the worker with its models. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ExtractUnavailable } from '../../extractor.ts'
import { SPEECH_MODEL } from '../model.ts'
import type { WriteDownRequest } from '../protocol.ts'
import { answerTranscribe } from '../service.ts'
import { CannotWriteDown, processTranscriber, serviceTranscriber, type KnowledgeTranscriber, type ProcessTranscriberOptions } from '../transcriber.ts'
import type { Speakers, Stretch } from '../write-down.ts'

const RECORDING = new Uint8Array(300_000).fill(7)
const START: WriteDownRequest = { from: 0, earlier: [] }
const STRETCH: Stretch = { from: 0, to: 60, seconds: 60, lines: [{ start: 1, end: 5, voice: 0, text: 'Guten Tag.' }] }
const bytes = (data: Uint8Array = RECORDING) => new Blob([data as Uint8Array<ArrayBuffer>]).stream() as ReadableStream<Uint8Array>

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'recording-transcriber-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** A transcriber whose worker is `code`; it has the worker's arguments in `args`, its request in `request` and `say` for its lines. */
async function withWorker(code: string, options: Partial<ProcessTranscriberOptions> = {}): Promise<KnowledgeTranscriber> {
  const path = join(dir, `${Bun.randomUUIDv7()}.ts`)
  await Bun.write(path, `const args = process.argv.slice(2); const request = await Bun.stdin.json(); const say = (line: unknown) => process.stdout.write(JSON.stringify(line) + '\\n')\n${code}`)
  return processTranscriber({ modelDir: dir, threads: 2, maxRssMb: 1024, maxBytes: 1_000_000, maxSeconds: 3600, stretchTimeoutMs: 20_000, command: [process.execPath, path], ...options })
}

async function all(run: AsyncGenerator<Stretch, Speakers>): Promise<{ stretches: Stretch[]; speakers: Speakers }> {
  const stretches: Stretch[] = []
  for (;;) {
    const next = await run.next()
    if (next.done) return { stretches, speakers: next.value }
    stretches.push(next.value)
  }
}
const problemOf = (run: AsyncGenerator<Stretch, Speakers>) =>
  all(run).then(
    () => null,
    (err: unknown) => (err instanceof CannotWriteDown ? err.reason : err instanceof ExtractUnavailable ? 'unavailable' : err),
  )
const leftovers = async () => (await readdir(tmpdir())).filter((name) => name.startsWith('nexgile-recording-'))

describe('a process beside platform-api', () => {
  test('gets the recording as a file, and where to go on', async () => {
    const before = await leftovers()
    const transcriber = await withWorker(`
      const file = Bun.file(args[1])
      say({ stretch: { from: request.from, to: 60, seconds: 60, lines: [{ start: 40, end: 41, voice: request.earlier.length, text: [file.size, args[2], args[3]].join() }] } })
      say({ speakers: { 0: 'Speaker 1', 1: 'Speaker 2' } })`)
    const { stretches, speakers } = await all(transcriber.writeDown(bytes(), { from: 30, earlier: [{ start: 1, end: 2, voice: 0 }] }))
    expect(stretches).toEqual([{ from: 30, to: 60, seconds: 60, lines: [{ start: 40, end: 41, voice: 1, text: '300000,2,3600' }] }])
    expect(speakers).toEqual({ 0: 'Speaker 1', 1: 'Speaker 2' })
    expect(await leftovers()).toEqual(before)
  })

  test('a recording that cannot be written down says why; a process that breaks is tried again', async () => {
    const before = await leftovers()
    expect(await problemOf((await withWorker(`say({ failed: 'no_speech' })`)).writeDown(bytes(), START))).toBe('no_speech')
    expect(await problemOf((await withWorker(`say({ stretch: ${JSON.stringify(STRETCH)} }); process.exit(3)`)).writeDown(bytes(), START))).toBe('unavailable')
    // it ended well, but never said who speaks
    expect(await problemOf((await withWorker(`say({ stretch: ${JSON.stringify(STRETCH)} })`)).writeDown(bytes(), START))).toBe('unavailable')
    expect(await problemOf((await withWorker(`await Bun.sleep(30_000)`, { stretchTimeoutMs: 300 })).writeDown(bytes(), START))).toBe('timeout')
    expect(await problemOf((await withWorker(`say({ speakers: {} })`, { maxBytes: 299_999 })).writeDown(bytes(), START))).toBe('too_large')
    expect(await leftovers()).toEqual(before)
  })

  test('is stopped when nobody waits for it any more, and its file goes', async () => {
    const before = await leftovers()
    let pid = 0
    const transcriber = await withWorker(`say({ stretch: ${JSON.stringify(STRETCH)} }); await Bun.sleep(30_000)`, { onSpawn: (p) => (pid = p) })
    const run = transcriber.writeDown(bytes(), START)
    expect((await run.next()).value).toEqual(STRETCH)
    await run.return({})
    expect(await leftovers()).toEqual(before)
    for (let i = 0; i < 50 && isAlive(pid); i++) await Bun.sleep(20)
    expect(isAlive(pid)).toBe(false)

    const stop = new AbortController()
    const other = transcriber.writeDown(bytes(), START, { signal: stop.signal })
    await other.next()
    stop.abort(new Error('the instance stops'))
    expect(await problemOf(other)).toEqual(new Error('the instance stops'))
    expect(await leftovers()).toEqual(before)
  })

  test('is ready once every file of the models is there', async () => {
    const models = join(dir, 'models')
    await mkdir(models, { recursive: true })
    const transcriber = await withWorker('', { modelDir: models })
    expect(await transcriber.isReady()).toBe(false)
    for (const { as } of SPEECH_MODEL.repositories.flatMap((r) => r.files)) await Bun.write(join(models, as), 'x')
    expect(await transcriber.isReady()).toBe(true)
    const none = processTranscriber({ modelDir: null, threads: 1, maxRssMb: 100, maxBytes: 1, maxSeconds: 1, stretchTimeoutMs: 1 })
    expect(await none.isReady()).toBe(false)
    expect(await problemOf(none.writeDown(bytes(), START))).toBe('unavailable')
  })
})

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('the extract service', () => {
  /** The service's answer without a network in between. */
  const over = (transcriber: KnowledgeTranscriber | null, seen: Request[] = []) =>
    serviceTranscriber({
      url: 'http://extract.test',
      token: 'the-token-of-the-tests',
      fetch: (async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/healthz')) return Response.json({ status: 'ok', recordings: (await transcriber?.isReady()) ?? false })
        const req = new Request(url, init)
        seen.push(req)
        return answerTranscribe(req, transcriber)
      }) as unknown as typeof fetch,
    })

  test('gives the same stretches, speakers and reasons', async () => {
    const seen: Request[] = []
    let given: { bytes: number; request: WriteDownRequest } | null = null
    const service = over(
      {
        isReady: async () => true,
        async *writeDown(recording, request) {
          given = { bytes: (await new Response(recording).arrayBuffer()).byteLength, request }
          yield STRETCH
          return { 0: 'Speaker 1' }
        },
      },
      seen,
    )
    const request = { from: 10, earlier: [{ start: 1, end: 3, voice: 2 }] }
    expect(await service.isReady()).toBe(true)
    expect(await all(service.writeDown(bytes(), request))).toEqual({ stretches: [STRETCH], speakers: { 0: 'Speaker 1' } })
    expect(given!).toEqual({ bytes: RECORDING.byteLength, request })
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer the-token-of-the-tests')

    const fails = (err: Error) => over({ isReady: async () => true, writeDown: async function* () { throw err } as never }) // eslint-disable-line require-yield
    expect(await problemOf(fails(new CannotWriteDown('too_long')).writeDown(bytes(), START))).toBe('too_long')
    expect(await problemOf(fails(new Error('it broke')).writeDown(bytes(), START))).toBe('unavailable')
  })

  test('without models it says so, and nothing is lost', async () => {
    expect(await over(null).isReady()).toBe(false)
    expect(await problemOf(over(null).writeDown(bytes(), START))).toBe('unavailable')
  })

  test('a service that does not answer now is not one that cannot', async () => {
    const away = serviceTranscriber({ url: 'http://extract.test', token: 't', fetch: (() => Promise.reject(new TypeError('no route'))) as unknown as typeof fetch })
    expect(await away.isReady()).toBe(true)
    expect(await problemOf(away.writeDown(bytes(), START))).toBe('unavailable')
  })

  test('a body that is not ours is a wrong request', async () => {
    const ready: KnowledgeTranscriber = { isReady: async () => true, writeDown: () => { throw new Error('never asked') } }
    const res = await answerTranscribe(new Request('http://extract.test/v1/transcribe', { method: 'POST', body: 'hello' }), ready)
    expect([res.status, await res.json()]).toEqual([400, { error: 'validation_failed' }])
  })
})
