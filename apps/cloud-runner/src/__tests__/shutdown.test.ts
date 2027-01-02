/**
 * RUN-01 step 8: the graceful stop: order, the watchdog (exit 1 naming the hung step) and the
 * second signal (exit 130).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { setLogWriters } from '../log.ts'
import { createShutdown } from '../shutdown.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

const stepLines = () => lines.filter(l => l.includes('runner.shutdown_step')).map(l => JSON.parse(l.split(' runner.shutdown_step ')[1]!) as Record<string, unknown>)

describe('createShutdown', () => {
  it('marks the runner stopping first, runs the steps in order and exits 0', async () => {
    const order: string[] = []
    const exits: number[] = []
    const announced: string[] = []
    const ctl = createShutdown({
      limitMs: 2_000,
      beginStopping: () => order.push('beginStopping'),
      steps: [
        { name: 'engine', run: async () => { await Bun.sleep(20); order.push('engine') } },
        { name: 'jwks', run: () => { order.push('jwks') } },
        { name: 'health', run: () => { order.push('health') } },
      ],
      exit: code => exits.push(code),
      announce: line => announced.push(line),
    })
    expect(ctl.stopping).toBe(false)
    const done = ctl.trigger('SIGTERM')
    expect(ctl.stopping).toBe(true)
    expect(order).toEqual(['beginStopping'])
    await done
    expect(order).toEqual(['beginStopping', 'engine', 'jwks', 'health'])
    expect(exits).toEqual([0])
    expect(announced).toEqual(['Shutting down (SIGTERM)...'])
    expect(stepLines().map(s => [s.step, s.result])).toEqual([['engine', 'ok'], ['jwks', 'ok'], ['health', 'ok'], ['done', 'ok']])
  })

  it('exits with the code that whoever stops it named, and the steps run as ever', async () => {
    const exits: number[] = []
    const ran: string[] = []
    await createShutdown({
      limitMs: 2_000,
      beginStopping: () => {},
      steps: [{ name: 'volume', run: () => { ran.push('volume') } }],
      exit: code => exits.push(code),
    }).trigger('the platform refuses this runner', 75)
    expect(ran).toEqual(['volume'])
    expect(exits).toEqual([75])
    expect(stepLines().at(-1)).toMatchObject({ step: 'done', result: 'ok', exitCode: 75 })
  })

  it('logs a failed step and goes on with the next ones', async () => {
    const exits: number[] = []
    const ran: string[] = []
    await createShutdown({
      limitMs: 2_000,
      beginStopping: () => {},
      steps: [
        { name: 'engine', run: () => { throw new Error('engine stop failed') } },
        { name: 'health', run: () => { ran.push('health') } },
      ],
      exit: code => exits.push(code),
    }).trigger('SIGINT')
    expect(ran).toEqual(['health'])
    expect(exits).toEqual([0])
    expect(stepLines()[0]).toMatchObject({ step: 'engine', result: 'failed', error: 'engine stop failed' })
  })

  it('exits 1 naming the step that hangs past the limit, and runs no later step', async () => {
    const exits: number[] = []
    const ran: string[] = []
    let release!: () => void
    const ctl = createShutdown({
      limitMs: 150,
      beginStopping: () => {},
      steps: [
        { name: 'engine', run: () => new Promise<void>(r => { release = r }) },
        { name: 'health', run: () => { ran.push('health') } },
      ],
      exit: code => exits.push(code),
    })
    const done = ctl.trigger('SIGTERM')
    await Bun.sleep(300)
    expect(exits).toEqual([1])
    const hung = stepLines().find(s => s.result === 'hung')
    expect(hung).toMatchObject({ step: 'engine', exitCode: 1, limitMs: 150 })
    release()
    await done
    expect(ran).toEqual([])
    expect(exits).toEqual([1])
  })

  it('exits 130 at once on a second signal', async () => {
    const exits: number[] = []
    let release!: () => void
    const ctl = createShutdown({
      limitMs: 5_000,
      beginStopping: () => {},
      steps: [{ name: 'engine', run: () => new Promise<void>(r => { release = r }) }],
      exit: code => exits.push(code),
    })
    const first = ctl.trigger('SIGTERM')
    await Bun.sleep(20)
    await ctl.trigger('SIGINT')
    expect(exits).toEqual([130])
    release()
    await first
    expect(exits).toEqual([130])
    expect(stepLines().some(s => s.step === 'second_signal' && s.exitCode === 130)).toBe(true)
  })
})
