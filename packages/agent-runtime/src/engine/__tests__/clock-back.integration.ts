/** Somebody puts a clock right that was ahead, while the engine works. The queues of the library count with the clock of the machine. */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { machineIsAhead } from '../../testing/machine-clock.ts'
import type { PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

setDefaultTimeout(60_000)
let world: World
let engine: PostgresEngine
afterEach(async () => {
  machineIsAhead(0)
  await engine?.close()
  await world?.drop()
})

test.each([3, 40 * 24])('the clock was %d hours ahead: a failed run that somebody lets go on begins at once, and not when the clock is there again', async (hours) => {
  world = await createWorld()
  engine = world.engine({ workerId: 'one', deadAfterMs: 2_000 })
  let isBroken = true
  engine.register('fails@1', async (ctx) => ctx.step('breaks', async () => (isBroken ? Promise.reject(new Error('no')) : 'whole'), { timeoutMs: 1_000, attempts: 1, backoffMs: 1, retryOn: 'never' }))
  machineIsAhead(hours * 3_600_000)
  await engine.open()
  await engine.start({ runId: 'r', program: 'fails@1', input: null })
  expect((await until(() => engine.result('r'))).status).toBe('failed')
  machineIsAhead(0)
  isBroken = false
  expect(await engine.retryStep({ runId: 'r', step: 'breaks', by: 'mia', reason: 'It works again' })).toBe('started')
  expect(await until(async () => { const over = await engine.result('r'); return over?.status === 'failed' ? null : over }, { withinMs: 15_000 })).toEqual({ status: 'done', output: 'whole' })
})
