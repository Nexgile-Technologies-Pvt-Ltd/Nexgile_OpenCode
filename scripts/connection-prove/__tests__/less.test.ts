/** A connection whose settings allow only some of the actions (RDY-3): what they do not allow is refused, and rightly so. That a step before is missing is never said of the system, and nothing stays there. */
import { APPS } from '@nexgile/agent-connectors/all'
import { copyOf, sayDifference } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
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
  // what a round does by itself, such as a new spreadsheet, no settings name: it is never refused for that, and stands in no report
  expect(refused.filter((action) => !without.includes(action))).toEqual([])
}, 20_000)
test('most of what was left out was tried, and refused', () => expect(count).toBeGreaterThan(200))

/** With what a round finds again what a person has made at its word. */
const looksWith = async (name: string): Promise<string[]> => {
  const { finds = {} } = await ROUNDS[COPIES[name]!.system ?? name]!()
  return [...new Set(Object.values(finds).flatMap((find) => [...String(find).matchAll(/\bread\("([a-z-]+)"/g)].map(([, action]) => action!)))]
}
const looks = (await Promise.all(Object.keys(COPIES).map(async (name) => (await looksWith(name)).map((action) => [name, action] as const)))).flat()
test('persons do something for several systems, and most look in more than one place', () => expect(looks.length).toBeGreaterThan(10))
test.each(looks)('%s without %s: what nobody can find is not looked for in vain, and nothing of others is taken for it', async (name, action) => {
  world.reset()
  const id = COPIES[name]!.system ?? name
  const booked = () => (id === 'calendly' ? (world.apps.state('calendly') as { dates: Array<{ uri: string; canceled: unknown }> }).dates.filter(({ canceled }) => canceled === null).map(({ uri }) => uri) : [])
  const before = booked()
  const { run } = await world.check(name, { without: [action], copy: copyOf(await COPY_RECORDS[id]!()) })
  const began = world.now().getTime()
  const { report } = await run()
  expect(report.results.filter(({ state }) => state === 'differs').map(({ name: of, differences }) => `${of}: ${differences.map(sayDifference).join(', ')}`)).toEqual([])
  expect(report.left.filter(({ isForGood }) => !isForGood)).toEqual([])
  // a person has ten minutes, and nobody waits so long for something that they may not see
  expect(world.now().getTime() - began).toBeLessThan(600_000)
  expect(booked()).toEqual(before)
}, 20_000)
