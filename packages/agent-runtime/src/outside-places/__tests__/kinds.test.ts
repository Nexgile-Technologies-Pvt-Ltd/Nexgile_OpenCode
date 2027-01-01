/** The list of places here is the one that whoever writes the rules of an organisation chooses from (packages/agent-spec). */
import { KNOWN_OUTSIDE_PLACES } from '@nexgile/agent-spec/content-rules'
import { expect, test } from 'bun:test'
import { OUTSIDE_PLACES, PLACE_NAMES } from '../index.ts'

test('both lists have the same places with the same names', () => {
  expect(Object.fromEntries(PLACE_NAMES.map((name) => [name, OUTSIDE_PLACES[name].title]))).toMatchObject(KNOWN_OUTSIDE_PLACES)
})
