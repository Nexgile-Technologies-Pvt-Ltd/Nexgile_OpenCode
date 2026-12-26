/**
 * The run with faults through the open door (ADK-7): the 300 orders and the bad day of `faults.integration.ts`, with agents of another kit
 * that give their orders through the door, all with one access key. By hand: `bun run load:faults --through door`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mistakesOf } from './compare.ts'
import { runWithFaults } from './run.ts'

const MINUTE = 60_000

describe('300 orders on a bad day, given through the open door', () => {
  // it is short on time only when it fails: then its log says how far it came
  const lines: string[] = []
  afterEach(() => void (lines.length > 0 && console.log(lines.join('\n'))))

  test('nothing is wrong that nobody was told of, a single silent duplicate is found, and the agents sent again what got no answer', async () => {
    const result = await runWithFaults({ seed: 1, actions: 300, share: 0.3, stops: 3, databaseStops: 1, systemStops: 1, casesAtOnce: 8, plant: true, through: 'door', log: (line) => lines.push(line) })
    const { comparison, faults, outside } = result
    expect([mistakesOf(comparison), comparison.examples]).toEqual([[], []])
    expect(result).toMatchObject({ options: { through: 'door' }, databaseStops: 1, systemStops: 1, planted: { silentDuplicates: 1 } })
    expect(result.hardStops).toBeGreaterThanOrEqual(3)
    expect(result.tried).toBeGreaterThan(240)
    // the day was as bad as it should be: with a run in which nothing happens, nothing can go wrong
    expect(comparison.right).toBeGreaterThan(150)
    expect(Object.values(faults.write).reduce((sum, one) => sum + one, 0) / result.calls.write).toBeGreaterThan(0.2)
    // the agents wrote the accounts themselves, and the door keeps a sign for each
    expect(result.readable).toEqual({ places: [], signs: expect.any(Number) })
    expect(result.readable.signs).toBeGreaterThan(150)
    // every order that an agent got to has an answer of the door. Many calls were sent again: a Runtime was gone, or the kit had waited long enough
    expect(outside!.answered).toBeGreaterThanOrEqual(300 - comparison.notAsked)
    expect(outside!.againAfterNoAnswer).toBeGreaterThan(30)
    // the business system was busy or away, and each of these orders was done in the end
    expect(outside!.againAfterFailed).toBeGreaterThan(0)
    expect(comparison.notDoneBecause).not.toContainAnyKeys(['too_many_calls', 'not_reachable'])
    lines.length = 0
  }, 3 * MINUTE)
})

describe('through the door without the key', () => {
  test('an order is done again, and the comparison finds it', async () => {
    const { comparison } = await runWithFaults({ seed: 1, actions: 120, share: 0.3, stops: 1, off: 'key', through: 'door' })
    expect(comparison.doneAgain).toBeGreaterThan(0)
  }, 3 * MINUTE)
})
