import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { LEAST_MS, type StoodStill, watchStandstill } from '../stood-still.ts'

/** A clock that the test moves, and a process whose processor it gives out. */
function watched() {
  let [at, used] = [1_000, 40]
  let look = (): void => {}
  let isOver = false
  const told: StoodStill[] = []
  const end = watchStandstill({ tell: (one) => told.push(one), now: () => at, processorMs: () => used, every: (again) => ((look = again), () => void (isOver = true)) })
  /** The next look comes `late` milliseconds too late, and the process had a processor for so long. */
  const passes = (late = 0, worked = late): void => {
    at += 500 + late
    used += worked
    look()
  }
  return { told, passes, end, isOver: () => isOver }
}

describe('the Runtime stood still', () => {
  test('a clock that comes as it should says nothing, and neither does one that is a little late', () => {
    const { told, passes } = watched()
    for (let time = 0; time < 500; time++) passes(time % 7 === 0 ? LEAST_MS - 1 : 3)
    expect(told).toEqual([])
  })

  test('it was at work itself, or had no processor', () => {
    const own = watched()
    own.passes(5_400, 5_310)
    expect(own.told).toEqual([{ why: 'own_work', ms: 5_400, times: 1, allMs: 5_400, processorMs: 5_310 }])
    const none = watched()
    none.passes(5_400, 120)
    expect(none.told).toEqual([{ why: 'no_processor', ms: 5_400, times: 1, allMs: 5_400, processorMs: 120 }])
    // others of its threads work too, and that is no more than all of the time
    const threads = watched()
    threads.passes(2_000, 7_900)
    expect(threads.told).toMatchObject([{ why: 'own_work', processorMs: 2_000 }])
  })

  test('the first one is told at once, and those of the next minute together when it is over', () => {
    const { told, passes } = watched()
    passes(2_500)
    expect(told).toHaveLength(1)
    passes(3_000, 2_900)
    passes(9_000, 0)
    passes(2_000, 0)
    expect(told).toHaveLength(1)
    for (let time = 0; time < 120; time++) passes()
    expect(told.slice(1)).toEqual([{ why: 'no_processor', ms: 9_000, times: 3, allMs: 14_000, processorMs: 2_900 }])
    // after a minute without any, the next one is told at once again
    for (let time = 0; time < 120; time++) passes()
    passes(2_000)
    expect(told).toHaveLength(3)
    expect(told[2]).toMatchObject({ times: 1, ms: 2_000 })
  })

  test('whoever ends it hears nothing more', () => {
    const { end, isOver } = watched()
    end()
    expect(isOver()).toBe(true)
  })

  test('in a process of its own: one that calculates, one that the system holds, and one that has nothing to do', async () => {
    const file = JSON.stringify(join(import.meta.dir, '../stood-still.ts'))
    const program = `const { watchStandstill } = await import(${file})
      const end = watchStandstill({ tell: (one) => console.log(JSON.stringify(one)) })
      await Bun.sleep(700)
      console.log('ready')
      if (process.argv.at(-1) === 'works') for (const from = performance.now(); performance.now() - from < 2_900;) Math.sqrt(from)
      await Bun.sleep(process.argv.at(-1) === 'held' ? 4_500 : 900)
      end()`
    const says = async (how: 'works' | 'held' | 'rests'): Promise<Array<Partial<StoodStill>>> => {
      const child = Bun.spawn([process.execPath, '--no-env-file', '-e', program, how], { stdout: 'pipe', stderr: 'inherit' })
      if (how === 'held') {
        await Bun.sleep(1_500)
        child.kill('SIGSTOP')
        await Bun.sleep(2_900)
        child.kill('SIGCONT')
      }
      return (await new Response(child.stdout).text()).split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as StoodStill)
    }
    const [works, held, rests] = await Promise.all([says('works'), process.platform === 'win32' ? null : says('held'), says('rests')])
    expect(works).toMatchObject([{ why: 'own_work', times: 1 }])
    if (held) expect(held).toMatchObject([{ why: 'no_processor', times: 1 }])
    expect(rests).toEqual([])
  }, 30_000)
})
