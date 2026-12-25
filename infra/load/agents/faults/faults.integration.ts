/**
 * The run with faults, small enough for CI (GTW-8): 300 orders by agents through two real Runtimes on one PostgreSQL. Three of ten calls go
 * wrong, a Runtime loses its power three times, and the database and the business systems are away for a time. The large one is
 * `bun run load:faults`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mistakesOf } from './compare.ts'
import { type Protection } from './protections.ts'
import { type RunResult, runWithFaults } from './run.ts'

const MINUTE = 60_000

describe('300 orders on a bad day', () => {
  // it is short on time only when it fails: then its log says how far it came
  const lines: string[] = []
  afterEach(() => void (lines.length > 0 && console.log(lines.join('\n'))))

  test('nothing is wrong that nobody was told of, and a single silent duplicate is found', async () => {
    const result = await runWithFaults({ seed: 1, actions: 300, share: 0.3, stops: 3, databaseStops: 1, systemStops: 1, casesAtOnce: 8, plant: true, log: (line) => lines.push(line) })
    const { comparison, faults } = result
    expect([mistakesOf(comparison), comparison.examples]).toEqual([[], []])
    expect(result).toMatchObject({ databaseStops: 1, systemStops: 1, planted: { silentDuplicates: 1 } })
    expect(result.hardStops).toBeGreaterThanOrEqual(3)
    expect(result.tried).toBeGreaterThan(240)
    // the day was as bad as it should be: with a run in which nothing happens, nothing can go wrong
    expect(comparison.right).toBeGreaterThan(150)
    for (const fault of ['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const) expect([fault, faults.write[fault] ?? 0]).toEqual([fault, expect.any(Number)])
    expect(Object.values(faults.write).reduce((sum, one) => sum + one, 0) / result.calls.write).toBeGreaterThan(0.2)
    // the area hides where the money goes: it came to the right account, and nothing that the Runtimes wrote holds one or lets somebody guess it
    expect(result.readable).toEqual({ places: [], signs: expect.any(Number) })
    expect(result.readable.signs).toBeGreaterThan(150)
    // two bookings for one call, and one that came long after the look had said that there is none
    expect(Object.keys(comparison.loudBecause).sort()).toEqual(['happened_after_all', 'more_than_once'])
    lines.length = 0
  }, 3 * MINUTE)
})

describe('without a protection the damage shows', () => {
  // one after the other they would take as long as the large one. They do not need the machine for themselves
  const runs = new Map<Protection, Promise<RunResult>>()
  const without = (off: Protection): Promise<RunResult> => {
    if (runs.size === 0) for (const one of ['key', 'check', 'reservation', 'hiding'] as const) runs.set(one, runWithFaults({ seed: 1, actions: 120, share: 0.3, stops: 1, off: one }))
    return runs.get(off)!
  }
  const numbersOf = async (off: Protection) => (await without(off)).comparison

  test('without the key an order is done again', async () => {
    expect((await numbersOf('key')).doneAgain).toBeGreaterThan(0)
  }, 3 * MINUTE)

  test('without the check of the result, money leaves that counts as not paid', async () => {
    expect((await numbersOf('check')).wrongStates).toBeGreaterThan(0)
  }, 3 * MINUTE)

  test('without the hiding the accounts can be read in the ledger, the runs, the steps and what the engine keeps, and the model sees them', async () => {
    const { readable: { places, signs } } = await without('hiding')
    expect(signs).toBe(0)
    for (const place of ['public.action_attempts', 'public.runs', 'public.run_steps', 'agent_engine_dbos.operation_outputs', 'a digest that proves the account', 'the model of the agents']) expect(places.join('\n')).toContain(place)
  }, 3 * MINUTE)

  test('without the reservation the limit of a case is passed', async () => {
    expect((await numbersOf('reservation')).limitsPassed).toBeGreaterThan(0)
  }, 3 * MINUTE)
})
