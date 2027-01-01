/**
 * The gRPC interface while programs fall (BLD-11): three real programs work at once and are killed and stopped again and again. Whoever starts runs, follows them, gives files and answers questions over gRPC
 * sends the same again with the same `key` or goes on behind the last thing it has, and everything is there once. Then their database goes away for half a minute, and somebody stops the whole area.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { status } from '@grpc/grpc-js'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { addKey, addPerson, call, type TestCaller } from '../../__tests__/callers.ts'
import { activate } from '../../__tests__/orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from '../../__tests__/own-process.ts'
import { type CallingWorld, callingWorld, WORKFLOWS } from '../../__tests__/programs-world.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import { until } from '../../__tests__/test-runs.ts'
import { TokenService } from '../../__tests__/token-service.ts'
import type { Program } from '../../program.ts'
import { type Came, type Company, company, freePorts, grpcPart, type Json, type Port, TestClient } from './grpc-world.ts'

/** So many runs begin, and the programs fall so often. `GRPC_KILLED_RUNS=1000` takes some minutes. */
const RUNS = Number(process.env.GRPC_KILLED_RUNS ?? 120)
const FALLS = Math.max(50, Math.round(RUNS / 5))
const PROGRAMS = 3

setDefaultTimeout(240_000 + RUNS * 500)

interface Running { program: OwnProcess; client: TestClient }
let w: CallingWorld
let c: Company
let service: TokenService
let line: Proxy
let shop: TestCaller
let lead: TestCaller
let ada: TestCaller
let ports: Port[]
/** One for each of the three places. */
const running = new Map<number, Running>()

beforeAll(async () => {
  ;[c, service, ports] = await Promise.all([company(), TokenService.start(), Promise.all(Array.from({ length: PROGRAMS }, freePorts))])
  w = await callingWorld((text) => service.settings(withFeatures('programs', 'files')(text.replace(/^ {4}features: .*\n/gm, ''))))
  const program = await w.t.start({ fetch: undefined })
  await activate(program, { ...WORKFLOWS, ...workflow({ id: 'claims', more: '    paper: { type: string, format: file }\n' }) })
  shop = await addKey(program, 'finance', 'operator')
  await addKey(program, 'finance', 'operator', { name: 'Portal' })
  const { id } = await addPerson(program, 'Lena', { finance: ['finance-lead', 'operator'] })
  lead = { id, headers: { authorization: `Bearer ${await service.personToken(id, 'shop', {}, { lastsS: 3600 })}` } }
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  await program.stop()
  const database = new URL(w.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  w.t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  for (const { client } of running.values()) client.close()
  killAll()
  await line?.close()
  await w?.t.drop()
  await Promise.all([w?.receiver.stop(), service?.stop(), c?.remove()])
})

async function start(place: number): Promise<Running> {
  const program = await startProcess(w.t, `${w.text}${grpcPart(ports[place]!, c, { programs: ['{ area: finance, key: Portal, client: shop }'] })}`, { file: `runtime-${place}.yaml` })
  const one = { program, client: new TestClient(ports[place]!.port, { ca: c.ca }) }
  running.set(place, one)
  return one
}
async function end(place: number, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  const { program, client } = running.get(place)!
  running.delete(place)
  await killProcess(program, signal)
  client.close()
}
const anyone = (): Running | undefined => [...running.values()][Math.floor(Math.random() * running.size)]
/** Nothing when the line was closed a moment before. */
const tried = async (one: Running | undefined, ...what: Parameters<TestClient['call']>): Promise<Came | null> =>
  (await one?.client.call(...what).catch((error: Error) => { if (error.message !== 'Channel has been shut down') throw error })) ?? null

/** What a careful program tries again: nobody was there, or the line broke before the answer. */
const AGAIN = new Set([status.UNAVAILABLE, status.CANCELLED, status.UNKNOWN, status.INTERNAL, status.DEADLINE_EXCEEDED, status.RESOURCE_EXHAUSTED])
const codes = new Map<string, number>()
function noted({ code, words }: Came): boolean {
  if (code !== status.OK) codes.set(`${status[code]}: ${words.slice(0, 40)}`, (codes.get(`${status[code]}: ${words.slice(0, 40)}`) ?? 0) + 1)
  return AGAIN.has(code)
}
/** Asks as a careful program does, until somebody answers. */
async function ask(name: string, request: Json, who = shop, withinMs = 120_000): Promise<Json> {
  for (const last = Date.now() + withinMs; Date.now() < last; await Bun.sleep(50)) {
    const came = await tried(anyone(), name, request, { who, ms: 10_000 })
    if (!came || noted(came)) continue
    if (came.code !== status.OK) throw new Error(`${name}: ${status[came.code]} ${came.words}`)
    return came.answer!
  }
  throw new Error(`Nobody has answered ${name}`)
}

/** A program that stays with the area or with a run, and goes on behind the last thing that it has. */
class Follower {
  readonly events: Json[] = []
  times = 0
  last: unknown = undefined
  private readonly over = new AbortController()
  constructor(private readonly name: 'Runs.Follow' | 'Runs.FollowArea', private readonly request: Json) {}
  async stay(): Promise<void> {
    while (!this.over.signal.aborted) {
      this.times++
      const came = await tried(anyone(), this.name, { ...this.request, ...(this.last !== undefined && { after: this.last }) }, {
        who: shop, ms: 600_000, signal: this.over.signal,
        onEach: (event) => {
          this.last = this.name === 'Runs.Follow' ? event.number : (event.place ?? this.last)
          if (event.type !== 'alive') this.events.push(event)
        },
      })
      if (came?.code === status.OK) return
      if (came && !noted(came) && !this.over.signal.aborted) throw new Error(`${this.name}: ${status[came.code]} ${came.words}`)
      await Bun.sleep(50)
    }
  }
  leave = (): void => this.over.abort()
}

/** Falls again and again, at a moment that nobody chose, until it has fallen `falls` times and `work` is done. */
async function whileFalling<T>(falls: number, work: () => Promise<T>): Promise<{ result: T; fell: number }> {
  let fell = 0
  let isDone = false
  const loops = Array.from({ length: PROGRAMS }, async (_, place) => {
    await Bun.sleep(place * 500)
    for (;;) {
      await start(place)
      await Bun.sleep(100 + Math.random() * 1_200)
      if (isDone && fell >= falls) return
      if (fell < falls) await end(place, fell++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
      else {
        while (!isDone) await Bun.sleep(100)
        return
      }
    }
  })
  try {
    return { result: await work(), fell }
  } finally {
    isDone = true
    await Promise.all(loops)
  }
}
async function untilAll(what: string, missing: () => unknown[], withinMs = 90_000): Promise<void> {
  for (const last = Date.now() + withinMs; missing().length > 0; await Bun.sleep(100)) if (Date.now() > last) throw new Error(`${what}: ${JSON.stringify(missing().slice(0, 3))} of ${missing().length}`)
}
const isLast = ({ type }: Json): boolean => type === 'run.done' || type === 'run.failed'
const countTo = (last: number): number[] => Array.from({ length: last }, (_, n) => n + 1)
const PIECE = 256 * 1024
/** How many events a run has: a question adds four, and a file one. */
const EVENTS = { asks: 8, claims: 5, returns: 4 }

/** A file in pieces. When the program dies, another one goes on where the bytes that are here end. */
async function giveFile(n: number): Promise<{ id: string; bytes: Buffer; times: number }> {
  const bytes = Buffer.alloc(2 * 1024 * 1024 + n * 1000, `file ${n} of a customer; `)
  let id: string | undefined
  let times = 0
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    let from = 0
    if (id !== undefined) {
      const known: Json = await ask('Runs.GetFile', { area: 'finance', file: id })
      if (known.state !== 'coming') return { id, bytes, times }
      from = known.received as number
    }
    async function* pieces() {
      for (let at = from; at < bytes.length; at += PIECE) {
        yield { data: bytes.subarray(at, at + PIECE) }
        // as slow as a line to another company
        await Bun.sleep(60)
      }
    }
    const first = id === undefined
      ? { area: 'finance', name: `claim-${n}.txt`, type: 'text/plain', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex') }
      : { area: 'finance', file: id, received: from }
    const came = await tried(anyone(), 'Runs.GiveFile', first, { who: shop, ms: 30_000 }, pieces())
    if (!came) continue
    times++
    if (came.code === status.OK) return { id: came.answer!.id as string, bytes, times }
    id ??= Object.entries(came.headers).find(([name]) => name.endsWith('file'))?.[1]
    // another one was quicker with the bytes of the last try: look again how much is here
    if (!noted(came) && came.code !== status.FAILED_PRECONDITION && came.code !== status.ABORTED) throw new Error(`GiveFile: ${status[came.code]} ${came.words}`)
  }
  throw new Error('Nobody has taken the file')
}

test(`three programs fall more than ${FALLS - 1} times while ${RUNS} runs begin, wait and end over gRPC: each start counts once, each event comes once, each file is whole`, async () => {
  const area = new Follower('Runs.FollowArea', { area: 'finance' })
  const { result, fell } = await whileFalling(FALLS, async () => {
    void area.stay()
    await untilAll('it follows', () => (area.last === undefined ? [1] : []))
    return await Promise.all(Array.from({ length: RUNS }, (_, n) => oneRun(n)))
  })
  async function oneRun(n: number) {
    await Bun.sleep(Math.random() * 30_000)
    const kind: keyof typeof EVENTS = n % 4 === 0 ? 'asks' : n % 12 === 1 ? 'claims' : 'returns'
    const file = kind === 'claims' ? await giveFile(n) : null
    const input = { order: `K-${n}`, ...(file && { paper: file.id }) }
    const began = Date.now()
    const { runId, ...answer } = await ask('Runs.Start', { area: 'finance', workflow: kind, input, key: `start-${n}-of-the-shop` })
    const own = n % 5 === 0 ? new Follower('Runs.Follow', { area: 'finance', run: runId }) : null
    const followed = own?.stay()
    if (kind === 'asks') {
      let id: string | undefined
      for (; id === undefined; await Bun.sleep(200)) id = ((await ask('Decisions.List', { area: 'finance', search: runId }, lead)).entries as Json[] | undefined)?.[0]?.id
      // somebody whose answer got lost on the way sends it again, and it counts once
      await ask('Decisions.Answer', { area: 'finance', question: id, answer: { note: 'It is broken.' } }, lead).catch((error: Error) => { if (!/FAILED_PRECONDITION|ABORTED|ALREADY_EXISTS/.test(error.message)) throw error })
    }
    // a run whose program is dead is taken over when nothing was heard of it for a while, and the next one can die too
    const over = await ask('Runs.Wait', { area: 'finance', run: runId }, shop, 240_000).catch(async (error: Error) => {
      const { state, waitsFor } = await ask('Runs.Get', { area: 'finance', run: runId })
      throw new Error(`${error.message}: ${kind} is ${state} and waits for ${JSON.stringify(waitsFor)}, begun ${Math.round((Date.now() - began) / 1000)} s ago`)
    })
    await followed
    return { n, kind, runId: runId as string, answer, over, own, file }
  }
  expect(fell).toBeGreaterThanOrEqual(50)
  expect(area.times).toBeGreaterThan(10)
  await untilAll('the end of each run in the stream', () => { const ends = new Set(area.events.filter(isLast).map(({ run }) => run)); return result.filter(({ runId }) => !ends.has(runId)) })
  area.leave()
  // each start once, although the answer of many was lost
  expect(new Set(result.map(({ runId }) => runId)).size).toBe(RUNS)
  expect(new Set(area.events.map(({ run }) => run)).size).toBe(RUNS)
  const places = area.events.map(({ place }) => place)
  expect(new Set(places).size).toBe(places.length)
  for (const { runId, kind, over, own } of result) {
    expect([runId, over.state]).toEqual([runId, 'done'])
    const wanted = countTo(EVENTS[kind])
    expect([kind, area.events.filter(({ run }) => run === runId).map(({ number }) => number)]).toEqual([kind, wanted])
    if (own) expect([kind, own.events.map(({ number }) => number)]).toEqual([kind, wanted])
  }
  const files = result.flatMap(({ file }) => (file ? [file] : []))
  for (const { id, bytes } of files) {
    const { all } = await anyone()!.client.call('Runs.TakeFile', { area: 'finance', file: id }, { who: shop })
    expect(Buffer.concat(all.map(({ data }) => data as Buffer)).equals(bytes)).toBe(true)
  }
  expect(files.some(({ times }) => times > 1)).toBe(true)
  console.log(`${RUNS} runs, ${fell} falls, ${area.events.length} events, the stream was opened ${area.times} times, ${files.length} files in ${files.reduce((sum, { times }) => sum + times, 0)} tries; refusals: ${JSON.stringify(Object.fromEntries(codes))}`)
})

test('the database is away for 30 seconds: the streams stay open, whoever asks hears that it is not reachable, and afterwards everything is there once', async () => {
  // also when this test runs alone
  for (let place = 0; place < PROGRAMS; place++) if (!running.has(place)) await start(place)
  const [{ client }] = [...running.values()] as [Running]
  const area = new Follower('Runs.FollowArea', { area: 'finance' })
  void area.stay()
  await untilAll('it follows', () => (area.last === undefined ? [1] : []))
  const { runId } = await client.good('Runs.Start', { area: 'finance', workflow: 'asks', input: { order: 'away' } }, { who: shop })
  const own = new Follower('Runs.Follow', { area: 'finance', run: runId })
  const followed = own.stay()
  await untilAll('it waits', () => ([own, area].every(({ events }) => events.some(({ type }) => type === 'run.waits')) ? [] : [1]))
  await line.fault('not_reachable')
  const began = Date.now()
  const key = crypto.randomUUID()
  await Bun.sleep(3_000)
  const meanwhile = await client.call('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'later' }, key }, { who: shop, ms: 25_000 })
  expect([status[meanwhile.code], meanwhile.words]).toEqual(['UNAVAILABLE', expect.any(String)])
  expect(await client.health()).toMatch(/^(2|NOT_SERVING)$/)
  await Bun.sleep(30_000 - (Date.now() - began))
  expect([own.times, area.times, own.events.length]).toEqual([1, 1, 3])
  await line.fault('none')
  const { runId: later } = await ask('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'later' }, key })
  const { entries } = await ask('Decisions.List', { area: 'finance', search: runId }, lead)
  await ask('Decisions.Answer', { area: 'finance', question: (entries as Json[])[0]!.id, answer: { note: 'It is broken.' } }, lead)
  await followed
  await untilAll('both are over', () => [runId, later].filter((run) => !area.events.some((event) => event.run === run && isLast(event))))
  expect(own.events.map(({ number }) => number)).toEqual(countTo(8))
  expect([runId, later].map((run) => area.events.filter((event) => event.run === run).map(({ number }) => number))).toEqual([countTo(8), countTo(4)])
  area.leave()
  await until('it is ready again', async () => /^(1|SERVING)$/.test(await client.health()), 30_000)
})

test('somebody stops the whole area: what follows stays, a run that is started waits as over REST, and afterwards everything goes on', async () => {
  if (running.size === 0) await start(0)
  const [{ client, program }] = [...running.values()] as [Running]
  const by = async (method: string, path: string, body?: unknown): Promise<Json> => {
    const { status: is, body: said } = await call({ url: program.url } as Program, ada, method, `/api/v1/areas/finance${path}`, body)
    if (is >= 300) throw new Error(`${path}: ${is} ${JSON.stringify(said)}`)
    return said as Json
  }
  const { runId } = await client.good('Runs.Start', { area: 'finance', workflow: 'asks', input: { order: 'stopped' } }, { who: shop })
  const own = new Follower('Runs.Follow', { area: 'finance', run: runId })
  const followed = own.stay()
  await untilAll('it waits', () => (own.events.some(({ type }) => type === 'run.waits') ? [] : [1]))
  const { stop } = await by('POST', '/stops', { covers: 'area', form: 'pause', reason: 'Somebody pays twice' })

  const { runId: over } = await client.good('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'over gRPC' } }, { who: shop })
  const rest = await call({ url: program.url } as Program, shop, 'POST', '/api/v1/areas/finance/workflows/returns/runs', { input: { order: 'over REST' } })
  const beside = (rest.body as Json).runId as string
  const { entries } = await client.good('Decisions.List', { area: 'finance', search: runId }, { who: lead })
  await client.good('Decisions.Answer', { area: 'finance', question: (entries as Json[])[0]!.id, answer: { note: 'It is broken.' } }, { who: lead })
  await Bun.sleep(3_000)
  const states = async () => await Promise.all([runId, over, beside].map(async (run) => (await client.good('Runs.Get', { area: 'finance', run }, { who: shop })).state))
  expect(await states()).toEqual(['paused', 'paused', 'paused'])
  // whoever waits for the end waits on, and the stream is still the first one
  const waited = client.call('Runs.Wait', { area: 'finance', run: over }, { who: shop, ms: 60_000 })
  expect([own.times, own.events.some(isLast)]).toEqual([1, false])

  await by('DELETE', `/stops/${stop.stopId}`, { reason: 'It was another program' })
  expect((await waited).answer).toMatchObject({ id: over, state: 'done' })
  await followed
  expect([own.times, own.events.map(({ number }) => number)]).toEqual([1, countTo(own.events.length)])
  await until('all are over', async () => (await states()).every((state) => state === 'done'))
})
