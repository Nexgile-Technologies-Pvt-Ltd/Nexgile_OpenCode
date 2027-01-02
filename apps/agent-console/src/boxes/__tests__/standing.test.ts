/** What the page about the sealed boxes says first, and under which reason. */
import { expect, test } from 'bun:test'
import { type Box, standingOf, type State, whyNot } from '../standing.ts'

const stateOf = (more: Pick<State, 'way' | 'why'>): State =>
  ({ limits: { seconds: 30, memory: 1, processes: 1, disk: 1, output: 1, files: 1 }, atWork: 0, most: 1, waiting: 0, startMs: null, trials: [], triedAt: null, ...more })
const KEY = 'The service of the sealed boxes does not take the key of this Runtime.'

test.each<[string, Pick<Box, 'service' | 'why' | 'state'>, ReturnType<typeof standingOf>, string | null]>([
  ['a service at work', { service: 'there', why: null, state: stateOf({ way: 'gvisor', why: null }) }, 'works', null],
  ['one that found a hole in its own walls', { service: 'there', why: null, state: stateOf({ way: null, why: 'Docker does not answer.' }) }, 'broken', 'Docker does not answer.'],
  ['none in the settings', { service: 'none', why: null, state: null }, 'none', null],
  ['one that does not answer', { service: 'silent', why: null, state: null }, 'silent', null],
  // it answers: whoever reads "does not answer" would look at the network, and the key is wrong
  ['one that refuses the key', { service: 'silent', why: KEY, state: null }, 'broken', KEY],
])('%s', (_, box, standing, why) => {
  expect([standingOf(box), whyNot(box)]).toEqual([standing, why])
})
