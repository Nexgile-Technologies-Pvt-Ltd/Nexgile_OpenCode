/** The check of an index on the stores themselves, which `bun run test:indexes` starts one after the other, with as many parts as a person's check has. */
import { expect, test } from 'bun:test'
import { PLACES, PROGRAMS } from '../../../connectors/company-index/__tests__/programs.ts'
import { MANY_PARTS } from '../plan.ts'
import { ONLY_OWN, ONLY_READ, testRound } from './round.ts'

test('each program that is named can be checked', () => {
  expect(Object.keys(PLACES).filter((name) => !PROGRAMS.some(({ store }) => store === name))).toEqual([])
})
for (const { store, without } of PROGRAMS) {
  if (PLACES[store] === undefined) continue
  testRound(store, 'read', { open: { ...ONLY_READ, ...(without?.words && { words: 'not_there' }) } })
  testRound(store, 'write', { open: ONLY_OWN, parts: MANY_PARTS, within: 10 * 60_000 })
}
