import { expect } from 'bun:test'
import { type Clock, type DurableContext, type DurableEngine, type Json, NothingHappened, NotNow, RunCanceled, type RunState, StepFailed, type StepOptions } from '../contracts/index.ts'
import { type Case, gate, rejection, runCases, until } from './cases.ts'
import type { Program } from './memory-engine.ts'

/** An engine and what a test needs beside it. */
export interface EngineRig {
  /** The engine that works now. After `crash` it is another one. */
  readonly engine: DurableEngine
  /** The clock of the engine. */
  readonly clock: Clock
  /** The shortest time that the engine tells apart for sure, in milliseconds. All times of the tests are a few of these. */
  readonly tick: number
  /** Lets time go by. */
  pass(ms: number): Promise<void>
  /** Ends the engine in the middle of its work, as a kill of the process does, and begins another one with the same programs and all that was kept. `whileDown` happens between the two. */
  crash(whileDown?: () => Promise<void>): Promise<void>
  close(): Promise<void>
  /** How long a test waits for something that has to happen. 20 seconds when it is not given. */
  readonly patienceMs?: number
}

/** Gives a working engine that has these programs and has kept nothing yet. */
export type MakeEngine = (programs: Record<string, Program>) => Promise<EngineRig>

/** Tries once and does not hurry. */
const once: StepOptions = { timeoutMs: 600_000, attempts: 1, backoffMs: 0, retryOn: 'never' }
const never = new Promise<never>(() => {})
const END: ReadonlyArray<RunState | null> = ['done', 'failed', 'canceled']

/** Opens an engine for one test, and closes it afterwards. */
async function scene(
  make: MakeEngine,
  programs: Record<string, Program>,
  play: (rig: EngineRig, helpers: { start(input?: Json, runId?: string): Promise<'started' | 'exists'>; ended(state: RunState, runId?: string): Promise<void>; see(what: string, holds: () => boolean | Promise<boolean>): Promise<void> }) => Promise<void>,
): Promise<void> {
  const rig = await make(programs)
  const see = (what: string, holds: () => boolean | Promise<boolean>) => until(what, holds, rig.patienceMs)
  try {
    await play(rig, {
      see,
      start: (input = null, runId = 'run-1') => rig.engine.start({ runId, program: 'main', input }),
      async ended(state, runId = 'run-1') {
        let last = null as RunState | null
        await see(`the run ${runId} ends`, async () => END.includes((last = await rig.engine.status(runId))))
        expect(last).toBe(state)
      },
    })
  } finally {
    await rig.close()
  }
}

const say = (rig: EngineRig, name: string, signalId: string, value: Json, runId = 'run-1') => rig.engine.signal({ runId, name, signalId, value })

const isWaiting = (rig: EngineRig, runId = 'run-1') => async () => (await rig.engine.status(runId)) === 'waiting'

/** What every durable engine has to do. The names are the sentences that a failed run shows. */
export const engineCases: ReadonlyArray<Case<MakeEngine>> = [
  {
    name: 'a run does its steps one after the other and ends',
    async run(make) {
      const seen: Json[] = []
      const main: Program = async (ctx, input) => {
        const one = await ctx.step('one', async attempt => ({ got: input, attempt }), once)
        const two = await ctx.step('two', async () => [one, ctx.runId], once)
        seen.push(two)
        return two
      }
      await scene(make, { main }, async ({ engine }, { start, ended }) => {
        expect(await engine.status('run-1')).toBeNull()
        expect(await start({ order: 7, text: 'مرحبا 你好 🙂' })).toBe('started')
        await ended('done')
        expect(seen).toEqual([[{ got: { order: 7, text: 'مرحبا 你好 🙂' }, attempt: 1 }, 'run-1']])
      })
    },
  },
  {
    name: 'a second start with the same runId gives "exists", and the first input stays, also when the run is over',
    async run(make) {
      const inputs: Json[] = []
      const main: Program = async (ctx, input) => {
        await ctx.step('note', async () => inputs.push(input), once)
        await ctx.waitFor('go', {})
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        expect(await Promise.all([start('first'), start('second')])).toEqual(['started', 'exists'])
        await see('the run waits', isWaiting(rig))
        expect(await start('third')).toBe('exists')
        await say(rig, 'go', 's1', null)
        await ended('done')
        expect(await start('fourth')).toBe('exists')
        expect(await rig.engine.status('run-1')).toBe('done')
        expect(inputs).toEqual(['first'])
      })
    },
  },
  {
    name: 'a start is refused when no program has the name, and when the input is not JSON',
    async run(make) {
      await scene(make, { main: async () => null }, async ({ engine }) => {
        expect((await rejection(engine.start({ runId: 'run-1', program: 'other', input: null }))).name).toBe('UnknownProgram')
        await rejection(engine.start({ runId: 'run-1', program: 'main', input: { when: new Date(0) } as unknown as Json }))
        expect(await engine.status('run-1')).toBeNull()
      })
    },
  },
  {
    name: 'a name is registered once',
    async run(make) {
      await scene(make, { main: async () => null }, async ({ engine }) => {
        expect(() => engine.register('main', async () => null)).toThrow()
      })
    },
  },
  {
    name: 'a program that throws ends its run as failed',
    async run(make) {
      const main: Program = async () => {
        throw new Error('a mistake in the program')
      }
      await scene(make, { main }, async (_, { start, ended }) => {
        await start()
        await ended('failed')
      })
    },
  },
  {
    name: 'a second call of a step with the same key gives the first result, or the first error, and does no work',
    async run(make) {
      const done: string[] = []
      const seen: Json[] = []
      const main: Program = async ctx => {
        for (const value of ['a', 'b']) seen.push(await ctx.step('good', async () => (done.push(`good ${value}`), value), once))
        for (const value of ['a', 'b']) {
          const error = await rejection(ctx.step('bad', async () => (done.push(`bad ${value}`), Promise.reject(new Error(`no ${value}`))), once))
          seen.push((error as StepFailed).reason)
        }
        return null
      }
      await scene(make, { main }, async (_, { start, ended }) => {
        await start()
        await ended('done')
        expect(seen).toEqual(['a', 'a', 'no a', 'no a'])
        expect(done).toEqual(['good a', 'bad a'])
      })
    },
  },
  {
    name: 'after a stop in the middle of a step, the finished steps are not done again and the step that was at work is',
    async run(make) {
      for (const stopIn of [1, 2, 3, 4]) {
        const done: number[] = []
        const seen: Json[][] = []
        let stopped = false
        const main: Program = async ctx => {
          const results: Json[] = []
          for (const step of [1, 2, 3, 4])
            results.push(
              await ctx.step(
                `step-${step}`,
                async () => {
                  done.push(step)
                  if (step === stopIn && !stopped) await never
                  return { step, time: done.length }
                },
                once,
              ),
            )
          seen.push(results)
          return null
        }
        await scene(make, { main }, async (rig, { start, ended, see }) => {
          await start()
          await see(`step ${stopIn} is at work`, () => done.at(-1) === stopIn)
          stopped = true
          await rig.crash()
          await ended('done')
          expect(done).toEqual([1, 2, 3, 4].flatMap(step => (step === stopIn ? [step, step] : [step])))
          expect(seen).toEqual([[1, 2, 3, 4].map(step => ({ step, time: step < stopIn ? step : step + 1 }))])
        })
      }
    },
  },
  {
    name: 'the work hears how often a program stopped in the middle of it; an attempt that failed, and one of another step, does not count',
    async run(make) {
      const heard: Record<string, number[]> = { before: [], one: [], two: [] }
      const main: Program = async ctx => {
        const note = (key: string, interrupted: number) => heard[key]!.push(interrupted)
        await ctx.step('before', async (_, __, interrupted) => note('before', interrupted), once)
        const again: StepOptions = { ...once, attempts: 2, retryOn: 'any_error' }
        await ctx.step('one', async (_, __, interrupted) => {
          const begun = note('one', interrupted)
          if (begun === 1 || begun === 2) await never
          if (begun === 3) throw new Error('cut off')
          return null
        }, again)
        return ctx.step('two', async (_, __, interrupted) => (note('two', interrupted) === 1 ? await never : null), once)
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('the first is at work', () => heard.one!.length === 1)
        await rig.crash()
        await see('the first is at work again', () => heard.one!.length === 2)
        await rig.crash()
        await see('the second is at work', () => heard.two!.length === 1)
        await rig.crash()
        await ended('done')
        expect(heard).toEqual({ before: [0], one: [0, 1, 2, 2], two: [0, 1] })
      })
    },
  },
  {
    name: 'a run that is over is not begun again after a restart',
    async run(make) {
      let begun = 0
      const main: Program = async (_, input) => {
        begun++
        if (input === 'fail') throw new Error('no')
        return null
      }
      await scene(make, { main }, async (rig, { start, ended }) => {
        await start('work', 'good')
        await start('fail', 'bad')
        await ended('done', 'good')
        await ended('failed', 'bad')
        await rig.crash()
        expect(await rig.engine.status('good')).toBe('done')
        expect(await rig.engine.status('bad')).toBe('failed')
        await start(null, 'last')
        await ended('done', 'last')
        expect(begun).toBe(3)
      })
    },
  },
  {
    name: 'retryOn says which errors are worth another attempt, and `attempts` how many there are',
    async run(make) {
      const tries: Record<string, number> = {}
      const seen: Record<string, Json> = {}
      const main: Program = async (ctx, tick) => {
        const attempt = async (key: string, retryOn: StepOptions['retryOn'], fail: (attempt: number) => Error | null) => {
          try {
            seen[key] = await ctx.step(
              key,
              async attempt => {
                tries[key] = attempt
                const error = fail(attempt)
                if (error) throw error
                return `at ${attempt}`
              },
              { timeoutMs: 600_000, attempts: 3, backoffMs: tick as number, retryOn },
            )
          } catch (error) {
            seen[key] = StepFailed.is(error) ? [error.step, error.code, error.reason, error.attempts] : String(error)
          }
        }
        await attempt('never', 'never', () => new NothingHappened('refused'))
        await attempt('proven', 'before_effect', at => (at < 3 ? new NothingHappened('refused') : null))
        await attempt('not proven', 'before_effect', at => (at < 2 ? new NothingHappened('refused') : new Error('cut off')))
        await attempt('any', 'any_error', at => (at < 2 ? new Error('cut off') : null))
        await attempt('always', 'any_error', at => new Error(`cut off ${at}`))
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        await start(rig.tick)
        await see('all steps have ended', async () => (await rig.pass(rig.tick), 'always' in seen))
        expect(seen).toEqual({
          never: ['never', 'error', 'refused', 1],
          proven: 'at 3',
          'not proven': ['not proven', 'error', 'cut off', 2],
          any: 'at 2',
          always: ['always', 'error', 'cut off 3', 3],
        })
        expect(tries).toEqual({ never: 1, proven: 3, 'not proven': 2, any: 2, always: 3 })
      })
    },
  },
  {
    name: 'what is away for now is no failed attempt, whatever is allowed: the step waits until it is back, also after a stop, and errors count as before',
    async run(make) {
      const away = (at: number, until: number, then: () => Error | null) => (at <= until ? new NotNow('the store is away') : then())
      const seen: Record<string, Json> = {}
      const tries: Record<string, number> = {}
      const main: Program = async ctx => {
        const attempt = async (key: string, options: Pick<StepOptions, 'attempts' | 'retryOn'>, fail: (time: number) => Error | null) => {
          const work = async () => {
            const error = fail((tries[key] = (tries[key] ?? 0) + 1))
            if (error) throw error
            return 'done'
          }
          seen[key] = await ctx.step(key, work, { timeoutMs: 600_000, backoffMs: 0, ...options }).catch(error => (StepFailed.is(error) ? [error.reason, error.attempts] : String(error)))
        }
        await ctx.all([
          () => attempt('proven', { attempts: 1, retryOn: 'before_effect' }, at => away(at, 3, () => null)),
          () => attempt('any', { attempts: 1, retryOn: 'any_error' }, at => away(at, 3, () => null)),
          () => attempt('between', { attempts: 3, retryOn: 'any_error' }, at => (at === 2 || at === 4 ? new NotNow('the store is away') : at < 5 ? new Error('cut off') : null)),
          () => attempt('and then', { attempts: 2, retryOn: 'before_effect' }, at => away(at, 2, () => new NothingHappened('refused'))),
          () => attempt('never', { attempts: 5, retryOn: 'never' }, at => away(at, 1, () => null)),
        ], { atOnce: 5 })
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('they were tried', async () => (await rig.pass(rig.tick), (tries.proven ?? 0) >= 2))
        await rig.crash()
        await see('all steps have ended', async () => (await rig.pass(rig.tick), Object.keys(seen).length === 5))
        await ended('done')
        expect(seen).toEqual({ proven: 'done', any: 'done', between: 'done', 'and then': ['refused', 2], never: ['the store is away', 1] })
        expect(tries).toEqual({ proven: 4, any: 4, between: 5, 'and then': 4, never: 1 })
      })
    },
  },
  {
    name: 'a run that waits for what is away can be canceled',
    async run(make) {
      let tries = 0
      const main: Program = async ctx => {
        await ctx.step('away', async () => (tries++, Promise.reject(new NotNow('the store is away'))), { timeoutMs: 600_000, attempts: 1, backoffMs: 0, retryOn: 'any_error' })
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('it was tried', () => tries > 0)
        await rig.engine.cancel('run-1', 'enough')
        await ended('canceled')
        const before = tries
        await rig.pass(5 * rig.tick)
        expect(tries).toBe(before)
      })
    },
  },
  {
    name: 'the wait between two attempts doubles',
    async run(make) {
      const times: number[] = []
      let now!: () => Date
      const main: Program = async (ctx, tick) => {
        await ctx.step('one', async () => (times.push(now().getTime()), Promise.reject(new Error('no'))), { timeoutMs: 600_000, attempts: 4, backoffMs: tick as number, retryOn: 'any_error' }).catch(() => {})
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        now = () => rig.clock.now()
        await start(rig.tick)
        await see('four attempts', async () => (await rig.pass(rig.tick), times.length === 4))
        const waits = times.slice(1).map((time, at) => time - times[at]!)
        for (const [at, factor] of [1, 2, 4].entries()) expect(waits[at]!).toBeGreaterThanOrEqual(factor * rig.tick)
      })
    },
  },
  {
    name: 'a step that takes too long is told to stop, fails with "timeout", and its late result is dropped',
    async run(make) {
      const late = gate()
      let told = false
      const seen: Json[] = []
      const main: Program = async (ctx, tick) => {
        const slow = async (attempt: number, signal: AbortSignal) => {
          signal.addEventListener('abort', () => (told = true))
          if (attempt === 1) await late.opened
          return `attempt ${attempt}`
        }
        const error = await rejection(ctx.step('slow', slow, { ...once, timeoutMs: tick as number }))
        seen.push(StepFailed.is(error) && [error.step, error.code, error.attempts])
        seen.push(await ctx.step('again', slow, { timeoutMs: tick as number, attempts: 2, backoffMs: 0, retryOn: 'any_error' }))
        await ctx.waitFor('look', {})
        seen.push((await rejection(ctx.step('slow', slow, once))).name)
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start(rig.tick)
        await see('both steps have ended', async () => (await rig.pass(rig.tick), seen.length === 2))
        expect(told).toBe(true)
        late.open()
        await say(rig, 'look', 's1', null)
        await ended('done')
        expect(seen).toEqual([['slow', 'timeout', 1], 'attempt 2', 'StepFailed'])
      })
    },
  },
  {
    name: 'a step that returns undefined, a Date, NaN or a function is refused with an error that names it, and is not tried again',
    async run(make) {
      const wrong: Record<string, unknown> = { nothing: undefined, 'a date': new Date(0), 'not a number': Number.NaN, 'a function': () => 1, 'a date inside': { rows: [{ when: new Date(0) }] } }
      const tries: string[] = []
      const errors: Error[] = []
      const main: Program = async ctx => {
        for (const [key, value] of Object.entries(wrong))
          errors.push(await rejection(ctx.step(key, async () => (tries.push(key), value as Json), { timeoutMs: 600_000, attempts: 3, backoffMs: 0, retryOn: 'any_error' })))
        return null
      }
      await scene(make, { main }, async (_, { start, ended }) => {
        await start()
        await ended('done')
        expect(tries).toEqual(Object.keys(wrong))
        expect(errors.map(error => StepFailed.is(error) && [error.step, error.code, error.attempts])).toEqual(Object.keys(wrong).map(key => [key, 'not_json', 1]))
        for (const [at, key] of Object.keys(wrong).entries()) expect(errors[at]!.message).toContain(key)
      })
    },
  },
  {
    name: 'a step that failed gives the same error after a restart, and is not tried again',
    async run(make) {
      let tries = 0
      const seen: Json[] = []
      const main: Program = async ctx => {
        const error = await rejection(ctx.step('bad', async () => (tries++, Promise.reject(new Error('the bank said no'))), once))
        seen.push(StepFailed.is(error) && [error.message, error.step, error.code, error.reason, error.attempts])
        await ctx.waitFor('go', {})
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('the run waits', isWaiting(rig))
        await rig.crash()
        await say(rig, 'go', 's1', null)
        await ended('done')
        expect(seen).toHaveLength(2)
        expect(seen[0]).toEqual(['Step "bad" failed: the bank said no', 'bad', 'error', 'the bank said no', 1])
        expect(seen[1]).toEqual(seen[0]!)
        expect(tries).toBe(1)
      })
    },
  },
  {
    name: 'now() stands still while the program computes, goes on with each step and sleep, and is the same after a restart',
    async run(make) {
      const passes: number[][] = []
      let rig!: EngineRig
      const main: Program = async (ctx, tick) => {
        const times: number[] = []
        passes.push(times)
        const look = () => times.push(ctx.now().getTime())
        look()
        await ctx.step('work', async () => (await rig.clock.waitUntil(new Date(rig.clock.now().getTime() + 2 * (tick as number))), null), once)
        look()
        await Promise.resolve()
        look()
        await ctx.sleepUntil(new Date(ctx.now().getTime() + 3 * (tick as number)))
        look()
        await ctx.waitFor('go', {})
        look()
        await ctx.waitFor('end', {})
        return null
      }
      await scene(make, { main }, async (opened, { start, ended, see }) => {
        rig = opened
        await start(rig.tick)
        await see('the program has slept', async () => (await rig.pass(rig.tick), passes[0]?.length === 4))
        await rig.pass(rig.tick)
        await say(rig, 'go', 's1', null)
        await see('the program goes on', () => passes[0]!.length === 5)
        await see('the run waits', isWaiting(rig))
        await rig.crash(() => rig.pass(5 * rig.tick))
        await say(rig, 'end', 's2', null)
        await ended('done')
        const [begun, worked, same, slept, told] = passes[0] as [number, number, number, number, number]
        expect(worked - begun).toBeGreaterThanOrEqual(2 * rig.tick)
        expect(same).toBe(worked)
        expect(slept - worked).toBeGreaterThanOrEqual(3 * rig.tick)
        expect(told).toBeGreaterThan(slept)
        expect(passes).toHaveLength(2)
        expect(passes[1]).toEqual(passes[0]!)
      })
    },
  },
  {
    name: 'a signal that comes before the wait is kept; the oldest comes first, each one once, and each name for itself',
    async run(make) {
      const seen: Json[] = []
      const ready = gate()
      const main: Program = async (ctx, tick) => {
        await ctx.step('work', async () => (await ready.opened, null), once)
        for (let at = 0; at < 2; at++) seen.push((await ctx.waitFor('answer', {})) as Json)
        seen.push((await ctx.waitFor('answer', { until: new Date(ctx.now().getTime() + (tick as number)) })) as Json)
        seen.push((await ctx.waitFor('other', {})) as Json)
        return null
      }
      await scene(make, { main }, async (rig, { start, see, ended }) => {
        await start(rig.tick)
        expect(await say(rig, 'other', 's0', 'o')).toBe('taken')
        expect(await say(rig, 'answer', 's1', { text: 'first' })).toBe('taken')
        expect(await say(rig, 'answer', 's2', { text: 'second' })).toBe('taken')
        ready.open()
        await see('all waits have ended', async () => (await rig.pass(rig.tick), seen.length === 4))
        await ended('done')
        expect(seen).toEqual([{ kind: 'signal', value: { text: 'first' } }, { kind: 'signal', value: { text: 'second' } }, { kind: 'deadline' }, { kind: 'signal', value: 'o' }])
      })
    },
  },
  {
    name: 'the same signalId a second time is "repeated" and changes nothing, but another run has its own',
    async run(make) {
      const seen: Json[] = []
      const main: Program = async ctx => {
        seen.push([ctx.runId, (await ctx.waitFor('answer', {})) as Json])
        await ctx.waitFor('end', {})
        return null
      }
      await scene(make, { main }, async (rig, { start, see, ended }) => {
        await start(null, 'a')
        await start(null, 'b')
        expect(await say(rig, 'answer', 's1', 'yes', 'a')).toBe('taken')
        expect(await say(rig, 'answer', 's1', 'no', 'a')).toBe('repeated')
        await see('the first run has its answer', () => seen.length === 1)
        await rig.crash()
        expect(await say(rig, 'answer', 's1', 'no', 'a')).toBe('repeated')
        expect(await say(rig, 'answer', 's1', 'no', 'b')).toBe('taken')
        await see('the second run has its answer', () => seen.some(one => (one as Json[])[0] === 'b'))
        for (const run of ['a', 'b']) await say(rig, 'end', 's2', null, run)
        for (const run of ['a', 'b']) await ended('done', run)
        for (const one of seen) expect(one).toEqual((one as Json[])[0] === 'a' ? ['a', { kind: 'signal', value: 'yes' }] : ['b', { kind: 'signal', value: 'no' }])
      })
    },
  },
  {
    name: 'a signal for a run that is over is "run_over", and one for a run that never was is an error',
    async run(make) {
      const main: Program = async (ctx, input) => {
        if (input === 'fail') throw new Error('no')
        if (input === 'wait') await ctx.waitFor('answer', {})
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start('end', 'done')
        await start('fail', 'failed')
        await start('wait', 'canceled')
        await see('the run waits', isWaiting(rig, 'canceled'))
        await rig.engine.cancel('canceled', 'not needed')
        for (const state of ['done', 'failed', 'canceled'] as const) {
          await ended(state, state)
          expect(await say(rig, 'answer', 's1', null, state)).toBe('run_over')
        }
        expect((await rejection(say(rig, 'answer', 's1', null, 'nobody'))).name).toBe('UnknownRun')
      })
    },
  },
  {
    name: 'a signal that was taken is not lost in a restart, whether the run waits for it already or not',
    async run(make) {
      const seen: Json[] = []
      let stopped = false
      const main: Program = async (ctx, input) => {
        if (input === 'busy') await ctx.step('work', async () => (stopped ? null : await never), once)
        seen.push([ctx.runId, (await ctx.waitFor('answer', {})) as Json])
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start('busy', 'busy')
        await start('idle', 'idle')
        await see('one run waits', isWaiting(rig, 'idle'))
        await say(rig, 'answer', 's1', 'early', 'busy')
        stopped = true
        await rig.crash()
        await say(rig, 'answer', 's1', 'late', 'idle')
        await ended('done', 'busy')
        await ended('done', 'idle')
        expect(seen).toHaveLength(2)
        expect(seen).toContainEqual(['busy', { kind: 'signal', value: 'early' }])
        expect(seen).toContainEqual(['idle', { kind: 'signal', value: 'late' }])
      })
    },
  },
  {
    name: 'a wait ends at its deadline and not before it',
    async run(make) {
      const seen: Array<{ kind: string; at: number }> = []
      let deadline = 0
      const main: Program = async (ctx, tick) => {
        const until = new Date((deadline = ctx.now().getTime() + 5 * (tick as number)))
        const { kind } = await ctx.waitFor('answer', { until })
        seen.push({ kind, at: ctx.now().getTime() })
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start(rig.tick)
        await see('the run waits', isWaiting(rig))
        await rig.pass(2 * rig.tick)
        expect(await rig.engine.status('run-1')).toBe('waiting')
        await see('the wait has ended', async () => (await rig.pass(rig.tick), seen.length === 1))
        await ended('done')
        expect(seen[0]!.kind).toBe('deadline')
        expect(seen[0]!.at).toBeGreaterThanOrEqual(deadline)
      })
    },
  },
  {
    name: 'a deadline in the past is over at once, but a signal that is there wins against it',
    async run(make) {
      const seen: Json[] = []
      const ready = gate()
      const main: Program = async ctx => {
        await ctx.step('work', async () => (await ready.opened, null), once)
        const until = new Date(ctx.now().getTime() - 1000)
        for (let at = 0; at < 2; at++) seen.push((await ctx.waitFor('answer', { until })) as Json)
        return null
      }
      await scene(make, { main }, async (rig, { start, ended }) => {
        await start()
        await say(rig, 'answer', 's1', 'yes')
        ready.open()
        await ended('done')
        expect(seen).toEqual([{ kind: 'signal', value: 'yes' }, { kind: 'deadline' }])
      })
    },
  },
  {
    name: 'when a signal and the deadline come at the same moment, one of the two wins, and the same one after a restart',
    async run(make) {
      for (const first of ['the signal is on its way first', 'the program waits first']) {
        const seen: Json[] = []
        const main: Program = async (ctx, until) => {
          seen.push((await ctx.waitFor('answer', { until: new Date(until as number) })) as Json)
          await ctx.waitFor('end', {})
          return null
        }
        await scene(make, { main }, async (rig, { start, ended, see }) => {
          const deadline = new Date(rig.clock.now().getTime() + 5 * rig.tick)
          const send = () => rig.clock.waitUntil(deadline).then(() => say(rig, 'answer', 's1', 'yes'))
          const early = first === 'the signal is on its way first' ? send() : null
          await start(deadline.getTime())
          await see('the run waits', isWaiting(rig))
          const sent = early ?? send()
          await see('the wait has ended', async () => (await rig.pass(rig.tick), seen.length > 0))
          expect(await sent).toBe('taken')
          await see('the run waits again', isWaiting(rig))
          await rig.crash()
          await say(rig, 'end', 's2', null)
          await ended('done')
          expect([{ kind: 'signal', value: 'yes' }, { kind: 'deadline' }]).toContainEqual(seen[0] as never)
          expect(seen).toHaveLength(2)
          expect(seen[1]).toEqual(seen[0]!)
        })
      }
    },
  },
  {
    name: 'two branches that wait for the same signal at the same time: the second one is an error',
    async run(make) {
      const seen: Json[] = []
      const main: Program = async ctx => {
        const wait = async () => ((await ctx.waitFor('answer', {})) as { value: Json }).value
        await ctx.all(
          [async () => seen.push(await wait()), async () => seen.push(await wait().then(String, (error: unknown) => (error instanceof Error ? 'refused' : 'odd')))],
          { atOnce: 2 },
        )
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('one is refused', () => seen.length === 1)
        await say(rig, 'answer', 's1', 'yes')
        await ended('done')
        expect(seen).toEqual(['refused', 'yes'])
      })
    },
  },
  {
    name: 'who waits with `as` shares the signal: each one has it, at the same time or later, also in the same branch, and nobody has it twice',
    async run(make) {
      const seen: Array<[string, Json]> = []
      const [late, later] = [gate(), gate()]
      const main: Program = async (ctx, until) => {
        const wait = async (as: string, what = as, end = until as number) => void seen.push([what, (await ctx.waitFor('answer', { until: new Date(end), as })) as Json])
        const after = (key: string, opened: Promise<unknown>) => ctx.step(key, async () => (await opened, null), once)
        await ctx.all(
          [
            async () => {
              await wait('first')
              // what this one had already does not come again
              await wait('first', 'first again', ctx.now().getTime())
              await wait('first', 'first once more', ctx.now().getTime())
              await wait('next')
            },
            () => wait('second'),
            async () => {
              await after('late', late.opened)
              await wait('late')
            },
            async () => {
              await after('later', later.opened)
              await wait('later')
              // also in another branch it is the same one
              await ctx.all([() => wait('later', 'later again', ctx.now().getTime())], { atOnce: 1 })
            },
          ],
          { atOnce: 4 },
        )
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        const has = (what: string, times = 1) => seen.filter(([one]) => one === what).length >= times
        await start(rig.clock.now().getTime() + 1000 * rig.tick)
        await say(rig, 'answer', 's1', 'yes')
        await see('both that wait have it, and the next one after the first', () => has('next') && has('second'))
        late.open()
        await see('the late one has it', () => has('late'))
        await rig.crash()
        await see('it is the same after a restart', () => has('late', 2))
        later.open()
        await ended('done')
        for (const [what, got] of seen) expect([what, got]).toEqual([what, what.startsWith('first ') || what === 'later again' ? { kind: 'deadline' } : { kind: 'signal', value: 'yes' }])
        expect([...new Set(seen.map(([what]) => what))].sort()).toEqual(['first', 'first again', 'first once more', 'late', 'later', 'later again', 'next', 'second'])
      })
    },
  },
  {
    name: 'two signals come to each one who waits with `as`, in their order',
    async run(make) {
      const seen: Record<string, Json[]> = { a: [], b: [] }
      const main: Program = async (ctx) => {
        const branch = (as: string) => async () => {
          for (let at = 0; at < 2; at++) seen[as]!.push(((await ctx.waitFor('answer', { as })) as { value: Json }).value)
        }
        await ctx.all([branch('a'), branch('b')], { atOnce: 2 })
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('the run waits', isWaiting(rig))
        await say(rig, 'answer', 's1', 'one')
        await see('both have the first', () => seen.a!.length === 1 && seen.b!.length === 1)
        await see('the run waits again', isWaiting(rig))
        await say(rig, 'answer', 's2', 'two')
        await ended('done')
        expect(seen).toEqual({ a: ['one', 'two'], b: ['one', 'two'] })
      })
    },
  },
  {
    name: 'a sleep ends at its time, does not begin anew after a restart, and one whose time came meanwhile ends at once',
    async run(make) {
      const seen: Array<[string, number]> = []
      let begun = 0
      const main: Program = async (ctx, tick) => {
        if (begun === 0) begun = ctx.now().getTime()
        await ctx.sleepUntil(new Date(begun - 1000))
        await ctx.sleepUntil(new Date(begun + 10 * (tick as number)))
        seen.push([ctx.runId, ctx.now().getTime()])
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start(rig.tick)
        await see('the run sleeps', isWaiting(rig))
        await rig.pass(3 * rig.tick)
        await rig.crash()
        await see('the run sleeps again', isWaiting(rig))
        expect(seen).toEqual([])
        await rig.crash(() => rig.pass(10 * rig.tick))
        // The clock does not move any more: what ends now ends because its time is over
        await ended('done')
        expect(seen).toHaveLength(1)
        expect(seen[0]![1]).toBeGreaterThanOrEqual(begun + 10 * rig.tick)
      })
    },
  },
  {
    name: 'all: no branches give an empty list; results come in the order of the branches, and at most `atOnce` are at work',
    async run(make) {
      const gates = [gate(), gate(), gate(), gate()]
      let atWork = 0
      let most = 0
      const begun: number[] = []
      const seen: Json[] = []
      const main: Program = async ctx => {
        seen.push(await ctx.all<Json>([], { atOnce: 2 }))
        const branch = (at: number) => () =>
          ctx.step(
            `branch-${at}`,
            async () => {
              begun.push(at)
              most = Math.max(most, ++atWork)
              await gates[at]!.opened
              atWork--
              return at
            },
            once,
          )
        seen.push(await ctx.all(gates.map((_, at) => branch(at)), { atOnce: 2 }))
        return null
      }
      await scene(make, { main }, async (_, { start, ended, see }) => {
        await start()
        await see('two have begun', () => begun.length === 2)
        gates[1]!.open()
        await see('the third has begun', () => begun.length === 3)
        gates[2]!.open()
        await see('the fourth has begun', () => begun.length === 4)
        gates[3]!.open()
        gates[0]!.open()
        await ended('done')
        expect(begun.slice(0, 2).sort()).toEqual([0, 1])
        expect(begun.slice(2)).toEqual([2, 3])
        expect(most).toBe(2)
        expect(seen).toEqual([[], [0, 1, 2, 3]])
      })
    },
  },
  {
    name: 'all: when a branch fails, the others go to their end, and the error is that of the first failed branch by its place',
    async run(make) {
      const done: string[] = []
      const seen: string[] = []
      const slow = gate()
      const main: Program = async ctx => {
        const step = (key: string, work: () => Promise<Json>) => () => ctx.step(key, async () => (done.push(key), work()), once)
        const branches = [
          step('good', async () => (await slow.opened, 1)),
          step('fails late', async () => (await slow.opened, Promise.reject(new Error('late')))),
          step('fails early', async () => Promise.reject(new Error('early'))),
          step('last', async () => 1),
        ]
        seen.push((await rejection(ctx.all(branches, { atOnce: 3 }))).message)
        await ctx.waitFor('go', {})
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('all have begun', () => done.length === 4)
        expect(seen).toEqual([])
        slow.open()
        await see('the run waits', isWaiting(rig))
        await rig.crash()
        await say(rig, 'go', 's1', null)
        await ended('done')
        expect(seen).toEqual(['Step "fails late" failed: late', 'Step "fails late" failed: late'])
        expect([...done].sort()).toEqual(['fails early', 'fails late', 'good', 'last'])
      })
    },
  },
  {
    name: 'all: after a stop in the middle, the branches that ended are not done again',
    async run(make) {
      const done: string[] = []
      const seen: Json[] = []
      let stopped = false
      const main: Program = async ctx => {
        const branch = (key: string) => async () => {
          const first = await ctx.step(`${key} first`, async () => (done.push(`${key} first`), key), once)
          return ctx.step(`${key} second`, async () => (done.push(`${key} second`), key === 'b' && !stopped ? await never : `${first}!`), once)
        }
        seen.push(await ctx.all([branch('a'), branch('b'), branch('c')], { atOnce: 3 }))
        return null
      }
      await scene(make, { main }, async (rig, { start, ended, see }) => {
        await start()
        await see('two branches have ended and one is at work', () => done.length === 6)
        // What a and c have done last is kept when the engine answers again
        await rig.engine.status('run-1')
        await rig.pass(rig.tick)
        stopped = true
        await rig.crash()
        await ended('done')
        expect(seen).toEqual([['a!', 'b!', 'c!']])
        expect(done.slice(6)).toEqual(['b second'])
      })
    },
  },
  {
    name: 'a cancel ends a waiting run at once; the program sees it and can do no step after it; the second cancel changes nothing',
    async run(make) {
      const seen: string[] = []
      const main: Program = async (ctx, input) => {
        const caught = await rejection(input === 'sleep' ? ctx.sleepUntil(new Date(ctx.now().getTime() + 1e9)) : ctx.waitFor('answer', {}))
        seen.push(RunCanceled.is(caught) ? caught.reason : `odd: ${caught}`)
        seen.push((await rejection(ctx.step('after', async () => (seen.push('worked'), null), once))).name)
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        for (const [runId, input] of [['a', 'signal'], ['b', 'sleep']] as const) {
          seen.length = 0
          await start(input, runId)
          await see('the run waits', isWaiting(rig, runId))
          await rig.engine.cancel(runId, 'the order is gone')
          expect(await rig.engine.status(runId)).toBe('canceled')
          await rig.engine.cancel(runId, 'another reason')
          await see('the program has seen it', () => seen.length === 2)
          expect(seen).toEqual(['the order is gone', 'RunCanceled'])
          expect(await rig.engine.status(runId)).toBe('canceled')
          expect(await start(input, runId)).toBe('exists')
        }
      })
    },
  },
  {
    name: 'a cancel of a run that is over, or that never was, changes nothing',
    async run(make) {
      await scene(make, { main: async () => null }, async (rig, { start, ended }) => {
        await start()
        await ended('done')
        await rig.engine.cancel('run-1', 'too late')
        await rig.engine.cancel('nobody', 'who')
        expect(await rig.engine.status('run-1')).toBe('done')
        expect(await rig.engine.status('nobody')).toBeNull()
      })
    },
  },
  {
    name: 'a cancel tells the step at work, does not wait for it, and there is no other attempt',
    async run(make) {
      const late = gate()
      let tries = 0
      let told: unknown = null
      const seen: string[] = []
      const main: Program = async ctx => {
        const work = async (_: number, signal: AbortSignal) => {
          tries++
          signal.addEventListener('abort', () => (told = signal.reason ?? 'no reason'))
          await late.opened
          throw new Error('late')
        }
        seen.push((await rejection(ctx.step('slow', work, { timeoutMs: 600_000, attempts: 5, backoffMs: 0, retryOn: 'any_error' }))).name)
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        await start()
        await see('the step is at work', () => tries === 1)
        expect(await rig.engine.status('run-1')).toBe('running')
        await rig.engine.cancel('run-1', 'not needed')
        expect(await rig.engine.status('run-1')).toBe('canceled')
        await see('the program has seen it', () => seen.length === 1)
        await see('the step was told', () => told !== null)
        late.open()
        await rig.pass(rig.tick)
        expect(seen).toEqual(['RunCanceled'])
        expect(tries).toBe(1)
        expect(await rig.engine.status('run-1')).toBe('canceled')
      })
    },
  },
  {
    name: 'all: a cancel in the middle ends the branches that wait, and no other branch begins',
    async run(make) {
      const begun: string[] = []
      const seen: string[] = []
      const main: Program = async ctx => {
        const branch = (key: string) => async () => {
          begun.push(key)
          const error = await rejection(ctx.waitFor(key, {}))
          seen.push(`${key} ${error.name}`)
          throw error
        }
        seen.push(`all ${(await rejection(ctx.all(['a', 'b', 'c', 'd'].map(branch), { atOnce: 2 }))).name}`)
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        await start()
        await see('two branches wait', async () => begun.length === 2 && (await isWaiting(rig)()))
        await rig.engine.cancel('run-1', 'not needed')
        await see('all has ended', () => seen.length === 3)
        expect(begun).toEqual(['a', 'b'])
        expect(seen.slice(0, 2).sort()).toEqual(['a RunCanceled', 'b RunCanceled'])
        expect(seen[2]).toBe('all RunCanceled')
      })
    },
  },
  {
    name: 'a cancel holds after a restart',
    async run(make) {
      let done = 0
      const main: Program = async ctx => {
        await ctx.step('one', async () => (done++, null), once)
        await ctx.waitFor('go', {}).catch(() => never)
        return null
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        await start()
        await see('the run waits', isWaiting(rig))
        await rig.engine.cancel('run-1', 'not needed')
        await rig.crash()
        expect(await rig.engine.status('run-1')).toBe('canceled')
        expect(await say(rig, 'go', 's1', null)).toBe('run_over')
        await rig.pass(rig.tick)
        expect(await rig.engine.status('run-1')).toBe('canceled')
        expect(done).toBe(1)
      })
    },
  },
  {
    name: 'a run that the program cannot go on with stands still with all that it did and heard, goes on once the program can, and can be canceled meanwhile',
    async run(make) {
      let can = true
      const looks = new Set<string>()
      const done: string[] = []
      const main: Program = async ctx => {
        if (!can) {
          looks.add(ctx.runId)
          return ctx.standStill('version', 'It needs another version.')
        }
        await ctx.goesOn()
        await ctx.step('one', async () => (done.push(`${ctx.runId}:one`), null), once)
        const { value } = (await ctx.waitFor('go', {})) as { value: Json }
        await ctx.step('two', async () => (done.push(`${ctx.runId}:two`), null), once)
        return value
      }
      await scene(make, { main }, async (rig, { start, see }) => {
        for (const runId of ['stays', 'goes']) {
          await start(null, runId)
          await see(`the run ${runId} waits`, isWaiting(rig, runId))
        }
        can = false
        await rig.crash()
        await see('the program looks at both', () => looks.size === 2)
        await rig.pass(rig.tick)
        expect(await rig.engine.status('goes')).toBe('running')
        expect(await say(rig, 'go', 's1', 7, 'goes')).toBe('taken')
        await rig.engine.cancel('stays', 'not needed')
        can = true
        await see('the run goes on by itself', async () => {
          await rig.pass(1000)
          return (await rig.engine.status('goes')) === 'done'
        })
        expect(await rig.engine.status('stays')).toBe('canceled')
        expect(done).toEqual(['stays:one', 'goes:one', 'goes:two'])
      })
    },
  },
  {
    name: 'many runs at the same time do not get in each other\'s way',
    async run(make) {
      const seen = new Map<string, Json>()
      const main: Program = async (ctx: DurableContext, input) => {
        const twice = await ctx.step('twice', async () => (input as number) * 2, once)
        const { value } = (await ctx.waitFor('answer', {})) as { value: Json }
        seen.set(ctx.runId, [twice, value])
        return null
      }
      await scene(make, { main }, async (rig, { start, ended }) => {
        const runs = Array.from({ length: 50 }, (_, at) => at)
        await Promise.all(runs.map(at => start(at, `run-${at}`)))
        await Promise.all(runs.map(at => say(rig, 'answer', 's1', `answer ${at}`, `run-${at}`)))
        for (const at of runs) await ended('done', `run-${at}`)
        for (const at of runs) expect(seen.get(`run-${at}`)).toEqual([at * 2, `answer ${at}`])
      })
    },
  },
]

/** Registers the tests of every durable engine. Call it in a `describe`. */
export const engineTests = (make: MakeEngine): void => runCases(engineCases, make)
