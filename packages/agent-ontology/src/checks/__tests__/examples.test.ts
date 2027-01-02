/** An example of the map is right when somebody can ask it over all sources of the map, and wrong with the reason. */
import { expect, test } from 'bun:test'
import type { EntryContent, MapEntry } from '../../entry/index.ts'
import { company, number } from '../../numbers/__tests__/company.ts'
import { askableMap, checkExampleEntry, exampleProblems, wordsOfDays } from '../examples.ts'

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

test('a part of a thing that only a match finds can be asked with the match, and not without it', () => {
  const plain = (kind: MapEntry['kind'], content: object): MapEntry => ({ ...papers, kind, content: content as unknown as EntryContent })
  const fields = { id: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, name: { type: 'string', title: 'Name', agents_may: ['show', 'join'] }, town: { type: 'string', title: 'Town', agents_may: ['show', 'group', 'join'] } }
  const head = { state: 'approved', source: { kind: 'person', ref: 'sales' }, owner: 'role:sales', valid: { from: '2027-01-01', until: null } }
  const table = (id: string, connection: string) => plain('object', { ...head, id, title: id, table: id, key: ['id'], fields, questions: { connection, rows: [{ who: 'role:sales', all: true }] } })
  const count = (id: string, object: string) => plain('number', { ...head, id, title: id, object, formula: 'count()' })
  const match = plain('match', { ...head, id: 'callers', title: 'Callers', from: { object: 'caller' }, to: { object: 'account' }, compare: [{ as: 'name', from: ['name'], to: ['name'] }] })
  const all = [table('account', 'crm'), table('caller', 'support'), count('accounts', 'account'), count('calls', 'caller'), match,
    plain('thing', { ...head, id: 'customer', title: 'Customer', in: { crm: { object: 'account', key: 'id' }, support: { object: 'caller', key: 'id', match: 'callers' } }, leading: 'crm' })]
  const query = 'SELECT town, calls, accounts FROM customer GROUP BY town'
  expect(problems(query, all)).toBe('')
  expect(problems(query, all.filter((entry) => entry !== match))).toContain('match')
})

test('one about a business year or about working days that have a name of the map goes by the words of the map, and says what is missing without them', () => {
  const word = (title: string, more: object): MapEntry => ({ ...papers, kind: 'word', content: { id: title.toLowerCase(), title, description: 'What we mean by it.', ...more, source: { kind: 'person', ref: 'finance' }, owner: 'role:finance', valid: { from: '2026-01-01', until: null } } as unknown as EntryContent })
  const words = [word('Year', { business_year: { begins_in: 4 } }), word('Shop', { working_days: { week: ['tue', 'wed', 'thu', 'fri', 'sat'] } }), word('Depot', { working_days: { holidays: 'de-be' } }), word('Lamp', { stands_for: 'order' })]
  expect(Object.keys(wordsOfDays(words))).toEqual(['year', 'shop', 'depot'])
  const year = "SELECT turnover WHERE during('last business year')"
  const days = (name = '') => `SELECT avg(working_days_between(ordered_on, today()${name})) AS days FROM order`
  expect([year, days(", 'Shop'")].map((query) => problems(query, [...entries, ...words]))).toEqual(['', ''])
  expect(problems(year)).toContain('The map does not say when the business year of the company begins')
  // two that differ: the one that is meant has to be named
  expect(problems(days(), [...entries, ...words])).toContain('Name the one that is meant')
  expect([problems(days()), problems(days(), [...entries, words[1]!])]).toEqual(['', ''])
  expect(problems(days(", 'Shop'"))).not.toBe('')
  // what no longer holds says nothing
  expect(problems(days(", 'Shop'"), [...entries, { ...words[1]!, state: 'outdated' }])).not.toBe('')
})
