/** Every kind of work on a bad day, small enough for CI (RTM-2, #1558): 32 cases at 16 places. The large one is `bun run load:bad-day`. */
import { expect, test } from 'bun:test'
import { badDay } from './bad-day.ts'

const MINUTE = 60_000

test('two cases at every place at which one can wait, while programs are killed, stand still and are replaced, the database goes away, and answers are lost', async () => {
  // it is short on time only when it fails: then its log says how far it came
  const lines: string[] = []
  const day = await badDay({ seed: 2, groups: 2, log: (line) => lines.push(`${new Date().toISOString().slice(11, 23)} ${line}`) }).catch((error) => {
    console.log(lines.join('\n'))
    throw error
  })
  expect(day).toMatchObject({ cases: 32, mistakes: {}, unreadable: [] })
  // of what failed, an operator reads why. "Something went wrong in the Runtime itself" is no answer, and nothing did
  expect(day.failures.filter((why) => why.endsWith(': internal'))).toEqual([])
  // the day was as bad as it should be
  expect(Object.values(day.happened).reduce((sum, times) => sum + times, 0)).toBeGreaterThan(5)
  expect(Object.values(day.lost).reduce((sum, times) => sum + times, 0)).toBeGreaterThan(20)
}, 15 * MINUTE)
