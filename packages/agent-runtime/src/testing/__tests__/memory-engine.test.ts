import { describe, expect, test } from 'bun:test'
import type { Json, StepOptions } from '../../contracts/index.ts'
import { engineCases, engineTests, failedCases, gate, ManualClock, MemoryEngine, memoryRig, type Program, rejection, type StopPlace, until } from '../index.ts'

const once: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 0, retryOn: 'never' }

describe('MemoryEngine', () => engineTests(memoryRig()))

describe('the tests of the engines find an engine that', () => {
  test('repeats a finished step after a restart', async () => {
    class Forgets extends MemoryEngine {
      protected override recall(run: { kept: Map<string, string> }, name: string) {
        return name.startsWith('step:') ? undefined : super.recall(run, name)
      }
    }
    const failed = await failedCases(engineCases, memoryRig(Forgets, 300))
    expect(failed).toContain('after a stop in the middle of a step, the finished steps are not done again and the step that was at work is')
    expect(failed).toContain('all: after a stop in the middle, the branches that ended are not done again')
  })

  test('begins its waits anew after a restart', async () => {
    class Forgets extends MemoryEngine {
      protected override recall(run: { kept: Map<string, string> }, name: string) {
        return name.startsWith('wait:') ? undefined : super.recall(run, name)
      }
    }
    const failed = await failedCases(engineCases, memoryRig(Forgets, 300))
    expect(failed).toContain('when a signal and the deadline come at the same moment, one of the two wins, and the same one after a restart')
  })

  test('takes a second start for a new run', async () => {
    class Restarts extends MemoryEngine {
      override start(input: { runId: string; program: string; input: Json }) {
        this.store.runs.delete(input.runId)
        return super.start(input)
      }
    }
    expect(await failedCases(engineCases, memoryRig(Restarts, 300))).toContain('a second start with the same runId gives "exists", and the first input stays, also when the run is over')
  })

  test('takes the same signal twice', async () => {
    let count = 0
    class Takes extends MemoryEngine {
      override signal(input: { runId: string; name: string; signalId: string; value: Json }) {
        return super.signal({ ...input, signalId: `${input.signalId}-${count++}` })
      }
    }
    expect(await failedCases(engineCases, memoryRig(Takes, 300))).toEqual(['the same signalId a second time is "repeated" and changes nothing, but another run has its own'])
  })

  test('forgets a cancel', async () => {
    class GoesOn extends MemoryEngine {
      override async cancel() {}
    }
    const failed = await failedCases(engineCases, memoryRig(GoesOn, 300))
    expect(failed).toContain('a cancel holds after a restart')
    expect(failed).toContain('all: a cancel in the middle ends the branches that wait, and no other branch begins')
  })
})

describe('what the memory engine has beside the interface', () => {
  const three =
    (done: string[]): Program =>
    async ctx => {
      const results: string[] = []
      for (const key of ['one', 'two', 'three']) results.push(await ctx.step(key, async () => (done.push(key), `${key}!`), once))
      return results
    }

  test.each<[number, StopPlace, string[]]>([
    [1, 'before', ['one', 'two', 'three']],
    [2, 'before', ['one', 'two', 'three']],
    [2, 'during', ['one', 'two', 'two', 'three']],
    [2, 'after', ['one', 'two', 'three']],
    [3, 'during', ['one', 'two', 'three', 'three']],
    [3, 'after', ['one', 'two', 'three']],
  ])('it stops at step %i, %s the work, and goes on', async (step, place, expected) => {
    const done: string[] = []
    const engine = new MemoryEngine().stopAt(step, place)
    engine.register('three', three(done))
    await engine.start({ runId: 'r', program: 'three', input: null })
    await engine.stopped
    expect(done).toHaveLength(place === 'before' ? step - 1 : step)
    const next = engine.restart()
    expect(await next.over('r')).toEqual({ state: 'done', output: ['one!', 'two!', 'three!'], reason: null })
    expect(done).toEqual(expected)
  })

  test('nothing answers after the stop, and a late result is dropped', async () => {
    const late = gate()
    const engine = new MemoryEngine()
    engine.register('slow', async ctx => ctx.step('slow', async () => (await late.opened, 'late'), once))
    await engine.start({ runId: 'r', program: 'slow', input: null })
    await until('the step is at work', () => engine.begun.length === 1)
    engine.stop()
    late.open()
    const answer = await Promise.race([engine.status('r'), new Promise(resolve => setImmediate(resolve, 'silence'))])
    expect(answer).toBe('silence')
    expect(engine.dropped).toEqual(['r/slow'])
    expect(engine.store.runs.get('r')!.kept.size).toBe(0)
  })

  test('over() says how a run ended, also to one who asked an engine before the restart', async () => {
    const engine = new MemoryEngine()
    engine.register('wait', async (ctx, input) => {
      if (input === 'throw') throw new Error('a mistake')
      if (input === 'odd') return new Date(0) as unknown as Json
      return (await ctx.waitFor('go', {})) as Json
    })
    for (const runId of ['throw', 'odd', 'wait', 'cancel']) await engine.start({ runId, program: 'wait', input: runId })
    expect(await engine.over('throw')).toEqual({ state: 'failed', output: null, reason: 'a mistake' })
    expect((await engine.over('odd')).reason).toContain('not JSON')
    const asked = engine.over('wait')
    const next = engine.restart()
    await next.cancel('cancel', 'not needed')
    await next.signal({ runId: 'wait', name: 'go', signalId: '1', value: 5 })
    expect(await asked).toEqual({ state: 'done', output: { kind: 'signal', value: 5 }, reason: null })
    expect(await next.over('cancel')).toEqual({ state: 'canceled', output: null, reason: 'not needed' })
    expect((await rejection(next.over('nobody'))).name).toBe('UnknownRun')
  })

  test('quiet() waits for the steps, and not for the clock or a signal', async () => {
    const clock = new ManualClock()
    const engine = new MemoryEngine({ clock })
    const done: string[] = []
    engine.register('main', async ctx => {
      await ctx.step('io', async () => (await new Promise(resolve => setTimeout(resolve, 5)), done.push('io')), once)
      await ctx.step('retry', async attempt => (attempt === 1 ? Promise.reject(new Error('no')) : done.push('retry')), { ...once, attempts: 2, backoffMs: 1000, retryOn: 'any_error' })
      await ctx.waitFor('go', {})
      return null
    })
    await engine.start({ runId: 'r', program: 'main', input: null })
    await engine.quiet()
    expect(done).toEqual(['io'])
    expect(await engine.status('r')).toBe('waiting')
    await clock.advance(1000)
    await engine.quiet()
    expect(done).toEqual(['io', 'retry'])
    expect(await engine.status('r')).toBe('waiting')
  })

  test('options that make no sense are refused', async () => {
    const engine = new MemoryEngine()
    const wrong: Array<Partial<StepOptions>> = [{ attempts: 0 }, { attempts: 1.5 }, { timeoutMs: 0 }, { timeoutMs: Number.NaN }, { backoffMs: -1 }]
    engine.register('main', async ctx => {
      const errors: string[] = []
      for (const [at, options] of wrong.entries()) errors.push((await rejection(ctx.step(`s${at}`, async () => null, { ...once, ...options }))).name)
      errors.push((await rejection(ctx.all([async () => 1], { atOnce: 0 }))).name)
      return errors
    })
    await engine.start({ runId: 'r', program: 'main', input: null })
    expect((await engine.over('r')).output).toEqual(Array.from({ length: 6 }, () => 'RangeError'))
    expect(() => engine.stopAt(0)).toThrow(RangeError)
  })
})
