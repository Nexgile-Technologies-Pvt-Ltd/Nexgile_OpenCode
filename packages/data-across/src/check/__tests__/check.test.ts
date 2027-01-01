/** What the check of a known answer does with a number over several sources that no key alone brings together. */
import { expect, test } from 'bun:test'
import type { TableThere } from '@nexgile/agent-ontology/checks'
import { NoNumber, type PartQuestion } from '@nexgile/agent-ontology/numbers'
import { askableOf } from '@nexgile/agent-spec/asked'
import { isWay, type MapForNumbers, Reach } from '@nexgile/agent-spec/meanings'
import { pairedMap, THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import { askSeveral } from '../index.ts'

/** How many clients there are in each country: the clients are in one source, the countries in another. */
async function clientsByCountry(entries: typeof THREE_MAP) {
  const map = entries as unknown as MapForNumbers
  const asked: string[] = []
  const tables = askableOf(entries, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS).tables.map((one): TableThere => ({
    asked: one, engine: 'postgresql', clock: 'UTC',
    table: { name: one.id, rows: { count: 100, isExact: true }, columns: Object.keys(one.fields).map((name) => ({ name, type: 'text' })) } as unknown as TableThere['table'],
    lines: async () => { asked.push(one.connection); return { ok: true, value: [] } },
  }))
  const way = new Reach(map).to('client', 'debtor')
  if (!isWay(way)) throw new Error('No way from a client to a debtor.')
  const question: PartQuestion = { object: 'client', ways: new Map([['debtor', way]]), where: null, days: null, keys: [{ by: 'field', field: { object: 'debtor', field: 'country' } }], calls: [{ name: 'count', args: [] }] }
  const answer = await askSeveral({ map, tables, today: THREE_TODAY, signal: new AbortController().signal }).part(question).then((lines) => lines.length, (problem: unknown) => problem)
  return { answer, asked }
}

test('a known answer that only a match can give is not checked, says why, and no source is asked', async () => {
  const { answer, asked } = await clientsByCountry(pairedMap('erp', false).map)
  expect(answer).toBeInstanceOf(NoNumber)
  expect([(answer as NoNumber).message, (answer as NoNumber).why]).toEqual(['It needs the match "Clients", and this check compares no two lists. Ask an agent for it, and hold its answer against the known one.', 'too_much'])
  expect(asked).toEqual([])
  // without a match in the map the same number is asked. There is no client, so nobody asks for their countries
  const without = await clientsByCountry(THREE_MAP)
  expect([without.answer, [...new Set(without.asked)].sort()]).toEqual([0, ['support']])
})
