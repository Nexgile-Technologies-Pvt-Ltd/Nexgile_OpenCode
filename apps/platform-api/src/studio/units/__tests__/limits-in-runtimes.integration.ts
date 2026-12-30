/**
 * BLD-10 with real programs: one limit of the organisation in Studio, and two Runtimes (`apps/agent-runtime`, each with a database of its own) whose people
 * talk with an agent. The line of one of them is cut while both work. What really began and what the models really used is counted in the databases of the
 * Runtimes, and is never more than the limit. Run by `bun run test:platform studio/units/__tests__/limits-in` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { resolve } from 'node:path'
import { type StudioUnitLimit, type StudioUnitLimitNow, StudioUnitRules } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { Asked, Said } from './runtime-place.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(180_000)

let s: UnitsWorld
let olivia: Person

/** Waits until it is so. */
async function until(what: string, holds: () => Promise<boolean>, withinMs: number): Promise<void> {
  const began = performance.now()
  while (!(await holds())) {
    if (performance.now() - began > withinMs) throw new Error(`It did not come to this: ${what}. ${JSON.stringify(await seen())}`)
    await Bun.sleep(250)
  }
}

/** The way from a Runtime to Studio, over a real port. */
class Line {
  private server = this.open(0)
  readonly port = this.server.port!
  private open(port: number) {
    return Bun.serve({
      port, hostname: '127.0.0.1', idleTimeout: 0,
      fetch: async (request) => {
        const { pathname, search } = new URL(request.url)
        return s.w.fetch(`http://api.test${pathname}${search}`, { method: request.method, headers: request.headers, signal: request.signal, ...(request.method === 'POST' && { body: await request.arrayBuffer() }) })
      },
    })
  }
  /** Nobody answers any more, and what is open is cut. */
  cut = () => this.server.stop(true)
  back(): void {
    this.server = this.open(this.port)
  }
}

/** A Runtime in a process of its own. */
class Place {
  id = ''
  readonly line = new Line()
  private child!: ReturnType<typeof Bun.spawn>
  private asked = 0
  private readonly open = new Map<number, { done(said: never): void; failed(error: Error): void }>()

  static async named(name: string): Promise<Place> {
    const place = new Place()
    places.push(place)
    const { runtime, pairing } = await s.ok(olivia, 'POST', '/runtimes', { name, unitId: null })
    place.id = runtime.id
    await new Promise<void>((ready, failed) => {
      place.child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'runtime-place.ts'), `http://127.0.0.1:${place.line.port}`, pairing.code], {
        stdout: 'ignore', stderr: 'inherit',
        ipc(message: { ready?: true; id: number; said?: unknown; error?: string }) {
          if (message.ready) return ready()
          const one = place.open.get(message.id)
          place.open.delete(message.id)
          message.error === undefined ? one?.done(message.said as never) : one?.failed(new Error(message.error))
        },
        onExit: (_child, code) => failed(new Error(`${name} ended with ${code}`)),
      })
    })
    return place
  }
  does<A extends Asked>(asked: A): Promise<Said[A['do']]> {
    const id = ++this.asked
    return new Promise((done, failed) => {
      this.open.set(id, { done, failed })
      this.child.send({ ...asked, id })
    })
  }
  async ends(): Promise<void> {
    await this.does({ do: 'ends' }).catch(() => {})
    this.child.kill()
    await this.child.exited
    await this.line.cut()
  }
}
const places: Place[] = []

beforeAll(async () => {
  s = await unitsWorld('limits-real')
  // the Runtimes and their databases have the time of the machine
  Object.defineProperty(s.w.clock, 'now', { get: () => Date.now() })
  olivia = s.c.members.A.owner
})
afterAll(async () => {
  await Promise.all(places.map((place) => place.ends()))
  await s?.w.deps.studioLink.close()
  await s?.close()
})

let number = 0
async function limit(...limits: StudioUnitLimit[]): Promise<void> {
  await s.ok(olivia, 'PUT', '/units/company/rules', { rules: { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits }, was: number })
  number++
}
const seen = async (): Promise<StudioUnitLimitNow> => StudioUnitRules.parse(await s.ok(olivia, 'GET', '/units/company/rules')).limitsNow[0]!
const of = (now: StudioUnitLimitNow, { id }: Place) => now.runtimes.find((runtime) => runtime.id === id)!
const shares = async (...those: Place[]): Promise<number[]> => {
  const now = await seen()
  return those.map((place) => Number(of(now, place)?.share ?? -1))
}
test('ten runs a day for everybody: the line of one Runtime is cut in the middle, and both together still begin ten', async () => {
  const [a, b] = await Promise.all([Place.named('Lisbon'), Place.named('Riga')])
  await limit({ per: 'any_24_hours', what: 'runs', amount: '10', atEnd: 'refuse', says: 'Ask the head of the help desk.', timeZone: null })
  await until('each has half', async () => JSON.stringify(await shares(a, b)) === '[5,5]' && of(await seen(), a).state === 'goes' && of(await seen(), b).state === 'goes', 20_000)
  const before = [await a.does({ do: 'counts' }), await b.does({ do: 'counts' })]

  // a needs more than its half: it gets some of what b does not use
  const first = await a.does({ do: 'asks', most: 6 })
  expect(first).toMatchObject({ answered: 6, last: null })
  // whoever asked the sixth question waited until Studio had asked b for it
  expect(first.longestMs).toBeLessThan(8_000)
  await until('b goes by less', async () => of(await seen(), b).state === 'goes', 20_000)
  const [, left] = await shares(a, b)
  expect(left).toBeLessThan(5)
  await b.line.cut()
  // b goes on by itself with what it has, and a gets nothing of that. Both say so, as soon as it is clear that Studio cannot give them more
  const [inA, inB] = await Promise.all([a.does({ do: 'asks', most: 10 }), b.does({ do: 'asks', most: 10 })])
  expect([inB.answered, 6 + inA.answered + inB.answered]).toEqual([left!, 10])
  for (const { last } of [inA, inB]) expect(last).toContain('Ask the head of the help desk.')
  for (const { last, longestMs } of [inA, inB]) expect([last!.includes('"share":"grows"'), last!.includes('is used up'), longestMs < 8_000]).toEqual([false, true, true])
  const after = [await a.does({ do: 'counts' }), await b.does({ do: 'counts' })]
  expect(after.map(({ runs }, n) => runs - before[n]!.runs)).toEqual([6 + inA.answered, inB.answered])
  // Studio shows what it knows, until the line is back
  await b.line.back()
  await until('Studio has all of it', async () => (await seen()).used === '10', 40_000)
  expect((await seen()).runtimes.map(({ name, used, state }) => [name, used, state])).toEqual([['Lisbon', String(6 + inA.answered), 'goes'], ['Riga', String(inB.answered), 'goes']])
  // somebody raises it, and both hear of it without a restart
  await limit({ per: 'any_24_hours', what: 'runs', amount: '12', atEnd: 'refuse', says: 'Ask the head of the help desk.', timeZone: null })
  // one waits in the line of each. They begin by themselves, and before anybody who comes later
  const began = async () => (await Promise.all([a, b].map((place) => place.does({ do: 'counts' })))).map(({ runs }, n) => runs - before[n]!.runs)
  await until('both begin', async () => JSON.stringify(await began()) === JSON.stringify([7 + inA.answered, inB.answered + 1]), 20_000)
  expect([(await a.does({ do: 'asks', most: 3 })).answered, (await b.does({ do: 'asks', most: 3 })).answered]).toEqual([0, 0])
})

test('tokens of any hour, many questions at once: together never more than the limit and the last call of each, also with a line that comes and goes', async () => {
  const [a, b] = places as [Place, Place]
  // whoever still waits for the limit of before goes on without it
  await limit()
  await until('nobody waits', async () => (await Promise.all([a, b].map((place) => place.does({ do: 'counts' })))).every(({ waiting }) => waiting === 0), 20_000)
  const before = [await a.does({ do: 'counts' }), await b.does({ do: 'counts' })]
  const already = before[0]!.tokens + before[1]!.tokens
  // every answer is one call here, and all are the same
  const oneCall = already / (before[0]!.runs + before[1]!.runs)
  const most = already + 60_000
  await limit({ per: 'any_60_minutes', what: 'tokens', amount: String(most), atEnd: 'wait', timeZone: null })
  await until('what was used before counts too', async () => (await seen()).what === 'tokens' && (await seen()).used === String(already), 20_000)
  let isOver = false
  const cuts = (async () => {
    while (!isOver) {
      await Bun.sleep(1_500)
      await b.line.cut()
      await Bun.sleep(1_500)
      b.line.back()
    }
  })()
  await Promise.all([a, b].map((place) => place.does({ do: 'asks', most: 200, atOnce: 5, patienceMs: 20_000 })))
  isOver = true
  await cuts
  const after = [await a.does({ do: 'counts' }), await b.does({ do: 'counts' })]
  const used = after[0]!.tokens + after[1]!.tokens
  // the last call of each Runtime begins while something is left, and nobody cuts it
  expect(used).toBeLessThan(most + 2 * oneCall)
  expect(used).toBeGreaterThan(already + 50_000)
  // Studio counts exactly what the models have used
  await until('Studio has all of it', async () => (await seen()).used === String(used), 40_000)
})
