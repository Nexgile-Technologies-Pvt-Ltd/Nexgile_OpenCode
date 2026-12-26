/** How often a step waits for the engine's own tables. Each time is the distance to the database, which a customer cannot make shorter (#1648). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import type { PostgresEngine } from '../index.ts'
import { STEP } from './trial.ts'
import { createWorld, until, type World } from './world.ts'

/** What a step needs today: that it begins, whether it is done already, that it ended, and its result. */
const MOST = 4

let world: World
let proxy: TcpProxy
let engine: PostgresEngine
beforeAll(async () => {
  world = await createWorld()
  const { hostname, port } = new URL(world.url)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  engine = world.engine({
    databaseUrl: Object.assign(new URL(world.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href,
    // what the engine asks by itself, and not for a step, comes too seldom to be in the numbers
    beatEveryMs: 60_000, deadAfterMs: 600_000, lookEveryMs: 60_000, silentAfterMs: 60_000,
  })
  engine.register('steps@1', async (ctx, input) => {
    for (let at = 0; at < Number(input); at++) await ctx.step(`step-${at}`, async () => at, STEP)
    return null
  })
  await engine.open()
}, 60_000)
afterAll(async () => {
  await engine?.close({ graceMs: 1_000 })
  proxy?.stop()
  await world?.drop()
})

test('a step asks the database no more often than today', async () => {
  let runs = 0
  async function trips(steps: number): Promise<number> {
    const before = proxy.trips
    const runId = `run-${runs++}`
    await engine.start({ runId, program: 'steps@1', input: steps })
    await until(async () => ((await world.counts()).SUCCESS ?? 0) === runs, { withinMs: 30_000 })
    await Bun.sleep(30)
    return proxy.trips - before
  }
  let [leastOfMany, leastOfFew] = [Infinity, Infinity]
  for (let i = 0; i < 8; i++) {
    leastOfMany = Math.min(leastOfMany, await trips(60))
    leastOfFew = Math.min(leastOfFew, await trips(10))
  }
  expect((leastOfMany - leastOfFew) / 50).toBe(MOST)
}, 120_000)
