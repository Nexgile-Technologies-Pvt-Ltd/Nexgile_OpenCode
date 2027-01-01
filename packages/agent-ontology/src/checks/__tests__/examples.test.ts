/** An example of the map is right when somebody can ask it over all sources of the map, and wrong with the reason. */
import { expect, test } from 'bun:test'
import type { EntryContent, MapEntry } from '../../entry/index.ts'
import { company, number } from '../../numbers/__tests__/company.ts'
import { askableMap, checkExampleEntry, exampleProblems } from '../examples.ts'

const TODAY = '2026-12-31'
const map = company()
map.numbers['kilos'] = number('kilos', { title: 'Kilos', object: 'order', formula: 'sum(weight)', day: 'ordered_on', unit: 'kg' })
const papers = { state: 'approved' as const, writtenBy: { kind: 'program' as const, name: 'test' }, writtenAt: '2027-01-01T00:00:00Z' }
const entries = (['object', 'thing', 'link', 'number'] as const).flatMap((kind) => Object.values(map[`${kind}s`]).map((content): MapEntry => ({ ...papers, kind, content: content as unknown as EntryContent })))
const problems = (query: string, among = entries): string => exampleProblems({ query }, among, TODAY).map(({ message }) => message).join(' ')

test('examples go over things, links between sources and numbers that are made of several sources', () => {
  for (const query of [
    'SELECT region, claims_per_thousand, turnover FROM customer GROUP BY region', "SELECT date_trunc('month'), turnover WHERE during('this year') GROUP BY 1", 'SELECT region, kilos, claims FROM customer GROUP BY region',
    'SELECT c.region, sum(o.weight) AS kilos FROM order o JOIN customer c GROUP BY c.region', "SELECT count(*) FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = c.account_no AND l.reason = 'broken')",
    // and one about a single table as before
    'SELECT channel, kilos FROM order GROUP BY channel',
  ]) expect([query, problems(query)]).toEqual([query, ''])
})

test('one that nobody can ask says why, also when something of the map is gone', () => {
  expect(problems('SELECT p."group", turnover FROM product p GROUP BY 1')).toContain('One row of "Orders" can have several of "Order lines"')
  expect(problems('SELECT region, claims_per_thousand FROM customer GROUP BY region', entries.filter(({ content }) => content.id !== 'claims'))).not.toBe('')
  const content = { id: 'by-region', title: 'By region', question: 'Which region?', query: 'SELECT colour, turnover FROM customer GROUP BY colour', source: { kind: 'person', ref: 'finance' }, owner: 'role:finance', valid: { from: '2026-01-01', until: null }, state: 'approved' } as unknown as EntryContent
  expect(checkExampleEntry(content, askableMap(entries), TODAY)).toMatchObject([{ name: 'query', outcome: 'failed', note: expect.stringContaining('It cannot be asked. There is no column "colour"') }])
  expect(checkExampleEntry({ ...content, query: 'SELECT region, turnover FROM customer GROUP BY region' } as EntryContent, askableMap(entries), TODAY)).toMatchObject([{ name: 'query', outcome: 'passed' }])
})
