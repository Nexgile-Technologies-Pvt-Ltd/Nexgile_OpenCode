/** All tests of a bench wait for a database once, and not each of them. */
import { describe, expect, test } from 'bun:test'
import { StoreError } from '@nexgile/agent-runtime/store'
import { SettingsError } from '../../settings.ts'
import { OneWait } from '../one-wait.ts'

const away = new StoreError('busy', 'The database server takes no more connections (open).')
/** As a program that starts says it. */
const refused = new SettingsError([{ field: 'database.url', message: away.message }], { cause: away })
/** A program that waits as long as it may, and then gives up. */
const waits = (tries: number[]) => async (ms: number): Promise<string> => {
  tries.push(Math.round(ms))
  await Bun.sleep(ms)
  throw refused
}
const outcome = (work: Promise<unknown>) => work.then((value) => value, (error: unknown) => error)

describe('one wait for all', () => {
  test('after one has waited in vain, whoever stands in the line hears the same, and whoever comes later tries once', async () => {
    const wait = new OneWait(60)
    const tries: number[] = []
    for (const turn of [1, 2, 3]) expect([turn, await outcome(wait.start(turn, () => 3, waits(tries)))]).toEqual([turn, away])
    // the clock of the wait and that of the program are not the same one: it may take one more try of almost nothing
    expect(tries[0]).toBe(60)
    expect(tries.slice(1).every((ms) => ms <= 1)).toBe(true)
    const before = tries.length
    expect(before).toBeLessThanOrEqual(2)
    expect(await outcome(wait.start(4, () => 5, waits(tries)))).toBe(away)
    expect(await outcome(wait.start(5, () => 5, waits(tries)))).toBe(away)
    expect(tries.slice(before)).toEqual([0])
  })

  test('while there is time left, the next one tries again, and waits for what is left', async () => {
    const wait = new OneWait(10_000)
    expect(await outcome(wait.start(1, () => 2, async () => { await Bun.sleep(30); throw refused }))).toBe(away)
    let left = 0
    expect(await wait.start(2, () => 2, async (ms) => { left = ms; return 'started' })).toBe('started')
    // a whole number of milliseconds: the settings of the engine take no part of one
    expect([left <= 9_971, left > 5_000, Number.isInteger(left)]).toEqual([true, true, true])
  })

  test('once a program has started, the next one waits its whole time again', async () => {
    const wait = new OneWait(40)
    const tries: number[] = []
    await outcome(wait.start(1, () => 1, waits(tries)))
    await outcome(wait.start(2, () => 2, waits(tries)))
    expect(await wait.start(3, () => 3, async () => 'started')).toBe('started')
    tries.length = 0
    await outcome(wait.start(4, () => 4, waits(tries)))
    expect(tries).toEqual([40])
  })

  test('without a time to wait, each one that comes tries once', async () => {
    const wait = new OneWait(0)
    const tries: number[] = []
    for (const turn of [1, 2]) await outcome(wait.start(turn, () => turn, waits(tries)))
    expect(tries).toEqual([0, 0])
  })

  test('what is no trouble of the database is said as it is, and the next one tries again', async () => {
    const wait = new OneWait(0)
    const wrong = new SettingsError([{ field: 'areas', message: 'has 2 areas' }])
    const broken = new StoreError('older_database', 'The database lacks 0001_start.sql.')
    for (const [turn, problem] of [wrong, broken, new Error('a defect')].entries()) {
      expect(await outcome(wait.start(turn + 1, () => 9, async () => { throw problem }))).toBe(problem)
    }
    expect(await wait.start(4, () => 9, async () => 'started')).toBe('started')
  })
})
