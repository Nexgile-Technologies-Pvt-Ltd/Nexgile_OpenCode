/**
 * Made-up teams of agents in any order (`team-story.ts`; what has to hold is in `team-rules.ts`).
 *
 * Each team has a number. To repeat one: `ANY_ORDER=17 bun run test:platform teams/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 * Each of the tests plays it with its own kind of trouble; pick one with `-t`, in `bun test ./<this file>`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { TeamStory, type Trouble } from './team-story.ts'

const [FIRST, LAST = FIRST] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
/** So many made-up teams, unless somebody asks for others. */
const seeds = (from: number, count: number) => (FIRST === undefined ? Array.from({ length: count }, (_, at) => from + at) : Array.from({ length: LAST! - FIRST + 1 }, (_, at) => FIRST + at))
const LONG = FIRST === undefined ? 180_000 : 3 * 3_600_000

let s: TeamStory
beforeAll(async () => {
  s = await TeamStory.open()
}, 30_000)
afterAll(() => s?.w.drop())

/** `worth`: what has to have happened at least so often, or the plays say nothing. */
async function play(from: number, count: number, trouble: Trouble, worth: Record<string, number>): Promise<void> {
  const before = { ...s.counts }
  await s.play(seeds(from, count), trouble)
  expect(s.wrong).toEqual([])
  const happened = Object.entries(s.counts).map(([what, times]) => [what, times - (before[what] ?? 0)] as const)
  if (FIRST !== undefined) return console.log(Object.fromEntries(happened))
  const tooFew = Object.entries(worth).filter(([what, times]) => (new Map(happened).get(what) ?? 0) < times)
  expect({ tooFew, happened: Object.fromEntries(happened) }).toMatchObject({ tooFew: [] })
}

describe('a team keeps rights, limits, budgets and the order of its writers', () => {
  test('when nothing goes wrong but what the agents do wrong', () => play(1, 40, {}, { changed: 30, 'run done': 20, 'helper asked': 80, 'question answered': 20, 'called by an agent that began anew': 5 }), LONG)
  test('when agents are stopped and let go on, people answer late, and runs are canceled', () => play(500, 40, { stops: true, cancels: true }, { stopped: 15, canceled: 3, 'run done': 15 }), LONG)
  test('when the program ends in the middle', () => play(300, 15, { crashes: true }, { crashed: 3, 'run done': 6 }), LONG)
  test('when answers get lost, somebody has to look, and what failed is tried again', () => play(400, 15, { losses: true, unknown: true, again: true }, { 'tried again': 2, 'looked, and it had happened': 2, 'run done': 6 }), LONG)
  test('when all of this comes together', () => play(3200, 15, { crashes: true, stops: true, cancels: true, again: true, losses: true, unknown: true }, { stopped: 20, crashed: 2 }), LONG)
})
