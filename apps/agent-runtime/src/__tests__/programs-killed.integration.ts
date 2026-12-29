/**
 * Other programs that follow runs and are called (OPN-2), and the real program as processes of its own: three of them work at once and are killed
 * and stopped again and again, and their database goes away. Whoever follows has each event once, and whoever is called has each at least once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { doubles, EventReader, type HeardEvent } from './event-reader.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { calls, type CallingWorld, callingWorld, FOLLOWS, STARTS, WORKFLOWS } from './programs-world.ts'

/** So many runs begin. `PROGRAMS_RUNS=2000` makes 10,000 events, which takes about ten minutes. */
const RUNS = Number(process.env.PROGRAMS_RUNS ?? 200)
const FALLS = Math.max(55, Math.round(RUNS / 10))

setDefaultTimeout(240_000 + (RUNS - 200) * 400)

let w: CallingWorld
let line: Proxy
let shop: TestCaller
let lead: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  w = await callingWorld()
  const program = await w.t.start({ fetch: undefined })
  await activate(program, WORKFLOWS)
  shop = await addKey(program, 'finance', 'operator')
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead', 'operator'] })
  await calls(program, w.receiver, { path: 'area' })
  await calls(program, w.receiver, { asHost: true })
  await program.stop()
  const database = new URL(w.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  w.t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await w?.t.drop()
  await w?.receiver.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(w.t, w.text)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  running.delete(program)
  await killProcess(program, signal)
}
const anyone = (): OwnProcess | undefined => [...running][Math.floor(Math.random() * running.size)]

/** Asks as a careful program does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const program = anyone()
    const answer = program && (await call({ url: program.url } as Program, who, method, path, body, { 'idempotency-key': key }).catch(() => null))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}

/** Falls again and again, at a moment that nobody chose, until it has fallen `falls` times and `work` is done. */
async function whileFalling<T>(programs: number, falls: number, work: () => Promise<T>): Promise<{ result: T; falls: number }> {
  let fell = 0
  const loops = Array.from({ length: programs }, async (_, n) => {
    await Bun.sleep(n * 500)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(100 + Math.random() * 1_200)
      if (fell >= falls) return program
      await end(program, fell++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  try {
    return { result: await work(), falls: fell }
  } finally {
    for (const program of await Promise.all(loops)) await end(program, 'SIGTERM')
  }
}

const isLast = ({ type }: Pick<HeardEvent, 'type'>): boolean => type === 'run.done' || type === 'run.failed'
/** The numbers of each run, as they came. */
const numbersOf = (events: readonly HeardEvent[]): Map<string, number[]> => {
  const all = new Map<string, number[]>()
  for (const { data: { run, number } } of events) all.set(run, [...(all.get(run) ?? []), number])
  return all
}
const countTo = (end: number): number[] => Array.from({ length: end }, (_, n) => n + 1)
/** Waits until `holds`, and says what is missing. */
async function untilAll(what: string, missing: () => unknown[], withinMs = 90_000): Promise<void> {
  for (const last = Date.now() + withinMs; missing().length > 0; await Bun.sleep(100)) if (Date.now() > last) throw new Error(`${what}: ${JSON.stringify(missing().slice(0, 3))} of ${missing().length}`)
}

test(`three programs are killed more than 50 times while ${RUNS} runs begin, wait and end: each event is in the stream once, and each call arrives`, async () => {
  // whoever is called has a bad day too: it breaks at every ninth call that is new to it
  const known = new Set<string>()
  const refused = new Set<string>()
  w.receiver.says = ({ id }) => (known.has(id) || known.add(id).size % 9 !== 0 ? 200 : (refused.add(id), 500))
  const follows = [new EventReader(anyone, shop, FOLLOWS), new EventReader(anyone, shop, `${FOLLOWS}?events=run.waits,run.done,run.failed`)]
  const { result, falls } = await whileFalling(3, FALLS, async () => {
    for (const one of follows) void one.stay()
    await untilAll('they follow', () => follows.filter(({ last }) => last === null))
    return await Promise.all(Array.from({ length: RUNS }, (_, n) => oneRun(n)))
  })
  async function oneRun(n: number) {
    await Bun.sleep(Math.random() * Math.max(45_000, RUNS * 90))
    const waits = n % 4 === 0
    const { runId } = await ask(shop, 'POST', STARTS(waits ? 'asks' : 'returns'), { input: { order: `K-${n}` }, ...(n % 10 === 0 && { webhook: { address: w.receiver.address(`run-${n}`) } }) })
    const own = n % 5 === 0 ? new EventReader(anyone, shop, `/api/v1/areas/finance/runs/${runId}/events`) : null
    const followed = own?.stay()
    if (waits) {
      let id: string | undefined
      for (; id === undefined; await Bun.sleep(200)) id = (await ask(lead, 'GET', `/api/v1/areas/finance/inbox?search=${runId}`)).entries[0]?.id
      // somebody whose answer got lost on the way sends it again, and it counts once
      await ask(lead, 'POST', `/api/v1/areas/finance/questions/${id}/answer`, { answer: { note: 'It is broken.' } }).catch((error: Error) => { if (!error.message.includes(' 409 ')) throw error })
    }
    await followed
    return { n, runId: runId as string, waits, own }
  }
  expect(falls).toBeGreaterThanOrEqual(50)
  expect(follows.every(({ times }) => times > 10)).toBe(true)
  await start()
  const [all, few] = follows
  const wanted = (waits: boolean) => (waits ? 8 : 4)
  await untilAll('the end of each run in the stream', () => { const ends = new Set(all!.events.filter(isLast).map(({ data }) => data.run)); return result.filter(({ runId }) => !ends.has(runId)) })
  await untilAll('the end of each run in the stream with few events', () => { const ends = new Set(few!.events.filter(isLast).map(({ data }) => data.run)); return result.filter(({ runId }) => !ends.has(runId)) })
  expect([doubles(all!.events), doubles(few!.events)]).toEqual([[], []])
  const numbers = numbersOf(all!.events)
  for (const { runId, waits, own } of result) {
    expect(numbers.get(runId)).toEqual(countTo(wanted(waits)))
    if (own) expect([own.status, own.events.map(({ id }) => Number(id))]).toEqual([204, countTo(wanted(waits))])
  }
  expect([all!.events.length, few!.events.length]).toEqual([RUNS * 5, RUNS * 1.25])
  // each call at least once, a second time with the same number, and those of a run in their order
  const got = (path: string, run: string) => w.receiver.got.filter((one) => one.path === path && one.body.data.run === run)
  const wants = result.flatMap(({ n, runId, waits }) => ['/area', ...(n % 10 === 0 ? [`/run-${n}`] : [])].flatMap((path) => [...(waits ? ['run.waits'] : []), 'run.done'].map((type) => ({ path, runId, type }))))
  await untilAll('the calls', () => wants.filter(({ path, runId, type }) => !got(path, runId).some(({ body }) => body.type === type)))
  for (const { path, runId } of wants) {
    const first = got(path, runId).filter((one, index, those) => those.findIndex(({ id }) => id === one.id) === index)
    expect(first.map(({ body }) => body.type)).toEqual(wants.filter((one) => one.path === path && one.runId === runId).map(({ type }) => type))
  }
  expect(new Set(w.receiver.got.map(({ id }) => id)).size).toBe(wants.length)
  await untilAll('what was refused', () => [...refused].filter((id) => w.receiver.got.filter((one) => one.id === id).length < 2))
  expect(refused.size).toBe(Math.floor(wants.length / 9))
  const again = w.receiver.got.length - wants.length
  w.receiver.says = 200
  for (const one of follows) one.close()
  for (const program of running) await end(program, 'SIGTERM')
  console.log(`${all!.events.length} events, ${falls} falls, ${wants.length} calls, ${refused.size} refused, ${again} again with the same number, the stream was opened ${all!.times} times`)
})

test('the database is away for 30 seconds: the streams stay open, and afterwards everything is there once', async () => {
  const program = await start()
  const area = new EventReader(() => program, shop, FOLLOWS)
  void area.stay()
  await untilAll('it follows', () => (area.last === null ? [1] : []))
  const { runId } = await ask(shop, 'POST', STARTS('asks'), { input: { order: 'away' } })
  const own = new EventReader(() => program, shop, `/api/v1/areas/finance/runs/${runId}/events`)
  const followed = own.stay()
  await untilAll('it waits', () => (own.types().includes('run.waits') && area.types().includes('run.waits') ? [] : [1]))
  w.receiver.got.length = 0
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  expect([own.times, area.times, own.events.length]).toEqual([1, 1, 3])
  await line.fault('none')
  const [{ id }] = (await ask(lead, 'GET', `/api/v1/areas/finance/inbox?search=${runId}`)).entries
  await ask(lead, 'POST', `/api/v1/areas/finance/questions/${id}/answer`, { answer: { note: 'It is broken.' } })
  await followed
  expect(own.events.map((one) => Number(one.id))).toEqual(countTo(8))
  await untilAll('the stream of the area', () => (area.events.some(isLast) ? [] : [1]))
  expect(area.events.map(({ data }) => data.number)).toEqual(countTo(8))
  await untilAll('the call', () => (w.receiver.said.includes('run.done') ? [] : [1]))
  expect(program.lines.filter(({ event }) => event === 'stream_failed')).toEqual([])
  area.close()
  await end(program, 'SIGTERM')
})
