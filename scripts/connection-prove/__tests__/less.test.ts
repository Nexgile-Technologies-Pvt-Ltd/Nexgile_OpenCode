/** A connection whose settings allow only some of the actions (RDY-3): what they do not allow is refused, and rightly so. That a step before is missing is never said of the system, and nothing stays there. */
import { APPS } from '@nexgile/agent-connectors/all'
import { copyOf, sayDifference } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { afterAll, expect, test } from 'bun:test'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import { copyWorld } from './copies-world.ts'

const world = await copyWorld()
afterAll(() => world.stop())

let count = 0
/** Two halves, so that each action is left out in one of the two runs. Which ones go together says a number, and not the alphabet. */
const isInFirst = (at: number): boolean => (Math.imul(at + 1, 2_654_435_761 | 1) >>> 13) % 2 === 0

test.each(Object.keys(COPIES).flatMap((name) => [true, false].map((first) => [name, first ? 'first' : 'second', first] as const)))('%s without the %s half of its actions', async (name, _half, first) => {
  world.reset()
  const id = COPIES[name]!.system ?? name
  const { actions } = APPS[id]!
  const without = Object.keys(actions).filter((action) => actions[action]!.changes).filter((_, at) => isInFirst(at) === first)
  const { report } = await (await world.check(name, { without, copy: copyOf(await COPY_RECORDS[id]!()) })).run()
  expect(report.results.filter(({ state }) => state === 'differs').map(({ name: action, differences }) => `${action}: ${differences.map(sayDifference).join(', ')}`)).toEqual([])
  expect(report.left.filter(({ isForGood }) => !isForGood)).toEqual([])
  const refused = report.results.filter(({ kind, state, why }) => kind === 'action' && state === 'refused' && why === 'settings').map(({ name: action }) => action)
  count += refused.length
  // what a round does by itself, such as a new spreadsheet, no settings name
  expect(refused.filter((action) => Object.hasOwn(actions, action) && !without.includes(action))).toEqual([])
}, 20_000)
test('most of what was left out was tried, and refused', () => expect(count).toBeGreaterThan(200))
