/**
 * The tests that every durable engine has to pass, on this one with its real database. A crash is what a kill of the process leaves behind: the
 * connection is cut first, so that the old engine can write nothing more and hands nothing over, and a new engine finds a worker that is silent.
 * `stops.integration.ts` kills real processes.
 */
import { afterAll, beforeAll, describe } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { systemClock } from '../../clock/index.ts'
import { engineTests, type EngineRig } from '../../testing/index.ts'
import type { PostgresEngine } from '../index.ts'
import { createWorld, type World } from './world.ts'

let world: World
beforeAll(async () => {
  world = await createWorld()
})
afterAll(() => world?.drop())

describe('the engine on PostgreSQL', () => {
  engineTests(async (programs) => {
    await world.empty()
    const { hostname, port } = new URL(world.url)
    const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
    const through = new URL(world.url)
    through.host = `127.0.0.1:${proxy.port}`
    let started = 0
    const begin = async (): Promise<PostgresEngine> => {
      const engine = world.engine({ databaseUrl: through.href, workerId: `rig-${started++}` })
      for (const [name, program] of Object.entries(programs)) engine.register(name, program)
      await engine.open()
      return engine
    }
    let engine = await begin()
    return {
      get engine() {
        return engine
      },
      clock: systemClock,
      tick: 60,
      pass: (ms) => Bun.sleep(ms),
      async crash(whileDown) {
        proxy.down()
        await engine.close()
        await whileDown?.()
        proxy.up()
        engine = await begin()
      },
      async close() {
        await engine.close()
        proxy.stop()
      },
    } satisfies EngineRig
  })
})
