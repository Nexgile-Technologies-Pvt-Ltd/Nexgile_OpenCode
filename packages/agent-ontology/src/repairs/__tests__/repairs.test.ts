/** DRF-5 (#2450): what a change of the map may say, and which mistakes the program thinks of, with a small made-up company. */
import { expect, test } from 'bun:test'
import type { EntryContent } from '../../entry/index.ts'
import { type Change, carriedOver, changed, type Idea, ideasFor, inventedNumber, isLessOfLess, isOfWords, keyOfChanges, type MapText, MOST_IDEAS } from '../index.ts'

const source = { kind: 'database', ref: 'shop' }
const all = ['show', 'group', 'join', 'add_up']
const text = { type: 'string', agents_may: ['show', 'group', 'join'] }
const money = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }
const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] }
const entry = (kind: string, content: EntryContent & { id: string }): MapText => ({ kind, id: content.id, content: { source, ...content } as EntryContent })
/** What is right. Each test breaks one thing of it. */
const map = (): MapText[] => [
  entry('object', {
    id: 'claim-letter', title: 'Claim letter', table: 'crm.letters', key: ['letter_no'],
    fields: {
      letter_no: { type: 'integer', agents_may: all }, claim_no: { ...text, title: 'Claim' }, came_on: day, closed_at: { ...day, nullable: true }, is_test: { type: 'boolean', agents_may: ['show'] },
      site: { ...text, value_words: [{ word: 'Hamburg', values: ['HAM'] }, { word: 'Lyon', values: ['LYS'] }] }, cost: money, cost_gross: money, agent_mail: { type: 'string', personal: true, agents_may: 'never' },
    },
  }),
  entry('object', { id: 'order', title: 'Order', table: 'erp.orders', key: ['order_no'], fields: { order_no: text, customer_no: text, old_customer_no: text, ordered_on: day, state: { ...text, value_words: [{ word: 'cancelled', values: ['X'] }] }, pieces: { type: 'integer', agents_may: ['show'] }, list_price: { ...money, agents_may: ['show'] }, unit_cost: { ...money, agents_may: ['show'] }, net_amount: money } }),
  entry('object', { id: 'customer-row', title: 'Customer in ERP', table: 'erp.customers', key: ['customer_no'], fields: { customer_no: text, name: { type: 'string', personal: true, agents_may: ['show'] } } }),
  entry('link', { id: 'order-customer', title: 'belongs to', from: { object: 'order', fields: ['customer_no'] }, to: { object: 'customer-row', fields: ['customer_no'] }, many: 'from' }),
  entry('number', { id: 'open-claims', title: 'Open claims', object: 'claim-letter', formula: 'count_different(claim_no)', where: 'is_missing(closed_at) and not is_test' }),
  entry('number', { id: 'all-claims', title: 'Claims', object: 'claim-letter', formula: 'count_different(claim_no)', where: 'not is_test' }),
  entry('number', { id: 'claim-cost', title: 'Cost of claims', object: 'claim-letter', formula: 'sum(cost)', unit: 'EUR', where: 'not is_test' }),
  entry('number', { id: 'share-closed', title: 'Closed', object: 'claim-letter', formula: '100 * count(not is_missing(closed_at)) / count()', unit: '%', where: 'not is_test' }),
  entry('number', { id: 'turnover', title: 'Turnover', object: 'order', formula: 'sum(net_amount)', unit: 'EUR', where: 'state != "X"', also: ['sales'] }),
  entry('number', { id: 'orders', title: 'Orders', object: 'order', formula: 'count()', where: 'state != "X"' }),
  entry('number', { id: 'margin', title: 'Margin', object: 'order', formula: 'sum(net_amount) - sum(pieces * unit_cost)', unit: 'EUR', where: 'state != "X"' }),
]
const broken = (kind: string, id: string, set: Record<string, unknown>): MapText[] => {
  const made = changed(map(), [{ kind, id, set } as Change])
  if (!made.ok) throw new Error(made.why)
  return map().map((one) => made.entries.find((other) => other.kind === one.kind && other.id === one.id) ?? one)
}
/** At which place the idea stands that says again what was right. */
const placeOf = (ideas: readonly Idea[], change: Change): number => ideas.findIndex(({ changes }) => keyOfChanges(changes) === keyOfChanges([change]))
const look = (now: MapText[], { query, rests, words = '', was, right }: { query: string; rests: Array<[string, string]>; words?: string; was: string; right: string }) =>
  ideasFor(now, { query, rests: rests.map(([kind, id]) => ({ kind, id })), words, now: was, right })

test('letters were counted in place of claims: that one comes first', () => {
  const ideas = look(broken('number', 'open-claims', { formula: 'count()' }), { query: 'SELECT open_claims FROM claim_letter', rests: [['number', 'open-claims'], ['object', 'claim-letter']], words: 'Claims count twice when a customer wrote two times.', was: '1620', right: '1451' })
  expect(ideas[0]).toEqual({ cause: 'meaning', changes: [{ kind: 'number', id: 'open-claims', set: { formula: 'count_different(claim_no)' } }] })
})

test('a rule that the other numbers have, one too many, a word of another value, another column, cents and a wrong comparison are among the ideas', () => {
  const claims = { query: 'SELECT open_claims FROM claim_letter', rests: [['number', 'open-claims'], ['object', 'claim-letter']] as Array<[string, string]> }
  const cases: Array<[string, Idea[], Change, number]> = [
    ['test accounts count', look(broken('number', 'open-claims', { where: 'is_missing(closed_at)' }), { ...claims, was: '1500', right: '1451' }), { kind: 'number', id: 'open-claims', set: { where: 'is_missing(closed_at) and not is_test' } }, 3],
    ['closed ones count', look(broken('number', 'open-claims', { where: 'not is_test' }), { ...claims, words: 'the closed ones are in it', was: '9000', right: '1451' }), { kind: 'number', id: 'open-claims', set: { where: 'not is_test and is_missing(closed_at)' } }, 8],
    ['one condition too many', look(broken('number', 'all-claims', { where: 'not is_test and site == "HAM"' }), { query: 'SELECT all_claims FROM claim_letter', rests: [['number', 'all-claims']], was: '20', right: '30' }), { kind: 'number', id: 'all-claims', set: { where: 'not is_test' } }, 5],
    ['the gross amount', look(broken('number', 'claim-cost', { formula: 'sum(cost_gross)' }), { query: 'SELECT claim_cost FROM claim_letter', rests: [['number', 'claim-cost']], was: '119', right: '103.1' }), { kind: 'number', id: 'claim-cost', set: { formula: 'sum(cost)' } }, 5],
    ['cents', look(broken('number', 'claim-cost', { formula: 'sum(cost) / 100' }), { query: 'SELECT claim_cost FROM claim_letter', rests: [['number', 'claim-cost']], was: '6879.73', right: '687973.15' }), { kind: 'number', id: 'claim-cost', set: { formula: 'sum(cost)' } }, 0],
    ['the average in place of the one in the middle', look(broken('number', 'claim-cost', { formula: 'average(cost)' }), { query: 'SELECT claim_cost FROM claim_letter', rests: [['number', 'claim-cost']], was: '119', right: '48' }), { kind: 'number', id: 'claim-cost', set: { formula: 'median(cost)' } }, 9],
    ['a share without its 100', look(broken('number', 'share-closed', { formula: 'count(not is_missing(closed_at)) / count()' }), { query: 'SELECT share_closed FROM claim_letter', rests: [['number', 'share-closed']], was: '0.42', right: '42' }), { kind: 'number', id: 'share-closed', set: { formula: '(count(not is_missing(closed_at)) / count()) * 100' } }, 0],
    ['the wrong way round', look(broken('number', 'share-closed', { formula: '100 * count(is_missing(closed_at)) / count()' }), { query: 'SELECT share_closed FROM claim_letter', rests: [['number', 'share-closed']], was: '58', right: '42' }), { kind: 'number', id: 'share-closed', set: { formula: '100 * count(not is_missing(closed_at)) / count()' } }, 8],
    ['the late ones in place of those in time', look(broken('number', 'share-closed', { formula: '100 * count(closed_at > came_on) / count()' }), { query: 'SELECT share_closed FROM claim_letter', rests: [['number', 'share-closed']], was: '12.5', right: '87.5' }), { kind: 'number', id: 'share-closed', set: { formula: '100 * count(closed_at <= came_on) / count()' } }, 12],
    ['a limit of three days where five were meant', look(broken('number', 'share-closed', { formula: '100 * count(days_between(came_on, closed_at) <= 3) / count()' }), { query: 'SELECT share_closed FROM claim_letter', rests: [['number', 'share-closed']], words: 'On time means within 5 days.', was: '12.5', right: '40' }), { kind: 'number', id: 'share-closed', set: { formula: '100 * count(days_between(came_on, closed_at) <= 5) / count()' } }, 3],
    ['another limit, and nobody says which', look(broken('number', 'open-claims', { where: 'is_missing(closed_at) and days_between(came_on, today()) > 31' }), { ...claims, was: '12', right: '14' }), { kind: 'number', id: 'open-claims', set: { where: 'is_missing(closed_at) and days_between(came_on, today()) > 30' } }, MOST_IDEAS],
    ['the price for the cost, where neither is added up alone', look(broken('number', 'margin', { formula: 'sum(net_amount) - sum(pieces * list_price)' }), { query: 'SELECT margin FROM orders', rests: [['number', 'margin']], words: 'The margin is what is left after what it costs us.', was: '5', right: '9' }), { kind: 'number', id: 'margin', set: { formula: 'sum(net_amount) - sum(pieces * unit_cost)' } }, 12],
    ['the wrong column of a link', look(broken('link', 'order-customer', { from: { object: 'order', fields: ['old_customer_no'] } }), { query: 'SELECT count(*) FROM orders', rests: [['link', 'order-customer'], ['object', 'order']], was: '3', right: '9' }), { kind: 'link', id: 'order-customer', set: { from: { object: 'order', fields: ['customer_no'] } } }, 3],
  ]
  for (const [name, ideas, change, most] of cases) {
    const place = placeOf(ideas, change)
    expect([name, place >= 0 && place <= most ? 'there' : `place ${place} of ${ideas.length}`]).toEqual([name, 'there'])
  }
})

test('two words of a column that stand at each other\'s value: the map is put right, and the question is asked with the right value', () => {
  const ideas = look(broken('object', 'claim-letter', { 'fields.site.value_words': [{ word: 'Hamburg', values: ['LYS'] }, { word: 'Lyon', values: ['HAM'] }] }), { query: "SELECT all_claims FROM claim_letter WHERE site = 'LYS'", rests: [['number', 'all-claims'], ['object', 'claim-letter']], words: 'How many claims has Hamburg?', was: '12', right: '30' })
  const found = ideas.find(({ changes: [change] }) => change!.kind === 'object')!
  expect(found).toEqual({ cause: 'meaning', changes: [{ kind: 'object', id: 'claim-letter', set: { 'fields.site.value_words': [{ word: 'Hamburg', values: ['HAM'] }, { word: 'Lyon', values: ['LYS'] }] } }], query: "SELECT all_claims FROM claim_letter WHERE site = 'HAM'" })
  expect(isOfWords(found.changes)).toBe(true)
})

test('fewer rows give a smaller sum or count, and of a share or an average nobody knows it', () => {
  expect(['count()', 'sum(cost)', 'count_different(claim_no, not is_test)', 'sum(cost) / 100'].map(isLessOfLess)).toEqual([true, true, true, true])
  expect(['100 * count(not is_missing(closed_at)) / count()', 'average(cost)', 'sum(cost) - sum(cost_gross)', 'no formula ('].map(isLessOfLess)).toEqual([false, false, false, false])
})

test('a question that joins as the map said joins over the other column, by the names and the short names that it uses', () => {
  const change: Change = { kind: 'link', id: 'order-customer', set: { from: { object: 'order', fields: ['customer_no'] } } }
  const now = broken('link', 'order-customer', { from: { object: 'order', fields: ['old_customer_no'] } })
  const queryFor = (query: string) => look(now, { query, rests: [['link', 'order-customer'], ['object', 'order']], was: '3', right: '9' }).find(({ changes }) => keyOfChanges(changes) === keyOfChanges([change]))?.query
  expect(queryFor('SELECT count(*) FROM order JOIN customer_row ON order.old_customer_no = customer_row.customer_no')).toBe('SELECT count(*) FROM order JOIN customer_row ON order.customer_no = customer_row.customer_no')
  expect(queryFor('SELECT count(*) FROM customer_row AS c LEFT JOIN order o ON c.customer_no = o.old_customer_no WHERE o.site = \'old_customer_no\'')).toBe('SELECT count(*) FROM customer_row AS c LEFT JOIN order o ON c.customer_no = o.customer_no WHERE o.site = \'old_customer_no\'')
  // another table has a column of the same name, and that one stays
  expect(queryFor('SELECT count(*) FROM order o JOIN customer_row c ON c.old_customer_no = c.customer_no')).toBeUndefined()
})

test('a word that stands at the wrong number moves to the other one, in one change of both', () => {
  const now = broken('number', 'turnover', { also: null }).map((one) => (one.id === 'orders' ? { ...one, content: { ...one.content, also: ['sales'] } } : one))
  const ideas = look(now, { query: 'SELECT orders FROM orders', rests: [['number', 'orders']], words: 'What were our sales?', was: '40', right: '4000' })
  const found = ideas.find(({ query }) => query === 'SELECT turnover FROM turnover' || query?.startsWith('SELECT turnover'))!
  expect(found.changes).toEqual([{ kind: 'number', id: 'orders', set: { also: null } }, { kind: 'number', id: 'turnover', set: { also: ['sales'] } }])
})

test('no idea uses a column that agents never use, or that is about a person; none is there twice, and there are not too many', () => {
  const ideas = [...map()].flatMap(({ kind, id }) => look(map(), { query: `SELECT ${id.replaceAll('-', '_')}`, rests: [[kind, id]], words: 'agent mail name', was: '10', right: '20' }))
  expect(ideas.length).toBeGreaterThan(20)
  for (const { changes } of ideas) expect(JSON.stringify(changes)).not.toMatch(/agent_mail|\bname\b/)
  const one = look(map(), { query: 'SELECT open_claims FROM claim_letter', rests: [['number', 'open-claims'], ['object', 'claim-letter']], was: '10', right: '20' })
  expect(one.length).toBeLessThanOrEqual(MOST_IDEAS)
  expect(new Set(one.map(({ changes, query }) => `${keyOfChanges(changes)} ${query}`)).size).toBe(one.length)
  // and an answer that rests on nothing of the map has none
  expect(look(map(), { query: 'SELECT 1', rests: [], was: '1', right: '2' })).toEqual([])
})

test('a change says only what it may: no owner, no source, no rights, no type, nothing that is not there, and no entry that is none', () => {
  const why = (...changes: unknown[]): string => { const made = changed(map(), changes as Change[]); return made.ok ? 'ok' : made.why }
  const on = (set: unknown, kind = 'number', id = 'open-claims') => ({ kind, id, set })
  expect(why(on({ where: 'not is_test' }))).toBe('ok')
  for (const path of ['owner', 'source', 'object', 'valid', 'title', 'id', 'open', '__proto__', 'constructor', 'where.x']) expect([path, why(on(JSON.parse(`{${JSON.stringify(path)}: "x"}`)))]).toEqual([path, expect.stringContaining('cannot change here')])
  for (const path of ['fields.site.agents_may', 'fields.agent_mail.personal', 'fields.site.type', 'fields.site', 'table', 'key', 'rows_for']) expect([path, why(on({ [path]: ['read'] }, 'object', 'claim-letter'))]).toEqual([path, expect.stringMatching(/can(?:not)? change here/)])
  expect(why(on({ 'fields.nowhere.title': 'x' }, 'object', 'claim-letter'))).toBe('The table has no field "nowhere".')
  expect(why(on({ where: 'x' }, 'number', 'nobody'))).toBe('The map has no entry number/nobody.')
  expect(why(on({ x: 1 }, 'rule', 'all'))).toContain('cannot change here')
  expect(why(on({ where: 'is_missing(closed_at) and not is_test' }))).toBe('number/open-claims says this already.')
  expect(why(on({ formula: null }))).toContain('number/open-claims: formula')
  expect(why(on({ where: 1.5 }))).toContain('no entry can have')
  expect(why()).toBe('This changes nothing.')
  expect(why(on({}))).toContain('one to 6 fields')
  expect(why(on({ where: 'not is_test' }), on({ formula: 'count()' }))).toContain('twice')
  expect(why(on({ where: 'not is_test' }), on({ where: 'x' }, 'number', 'orders'), on({ where: 'x' }, 'number', 'turnover'), on({ where: 'x' }, 'number', 'all-claims'))).toContain('At most 3')
  // what was there stays as it is
  const before = map()
  changed(before, [on({ 'fields.site.title': 'Site', 'fields.site.value_words': null }, 'object', 'claim-letter') as Change])
  expect(before).toEqual(map())
})

test('a number that comes from nowhere is none, and what somebody calls a colleague stays out of the map', () => {
  const change = (set: Record<string, unknown>, kind: Change['kind'] = 'number', id = 'open-claims'): Change[] => [{ kind, id, set }]
  const question = 'How many claims came in 2026 with more than 250 euros?'
  expect(inventedNumber(map(), change({ formula: 'count() - 169' }), question)).toBe('169')
  expect(inventedNumber(map(), change({ formula: 'count() * 0 + 1451' }), question)).toBe('1451')
  expect(inventedNumber(map(), change({ where: 'cost > 250' }), question)).toBeNull()
  expect(inventedNumber(map(), change({ formula: '100 * sum(cost) / 1000' }), question)).toBeNull()
  expect(inventedNumber(map(), change({ where: 'site == "1451"' }), question)).toBeNull()
  // a limit that people set says which rows count, and another one fits today's number alone. In a sum it is no limit
  expect(inventedNumber(map(), change({ formula: '100 * count(days_between(came_on, closed_at) <= 5) / count()' }), question)).toBeNull()
  expect(inventedNumber(map(), change({ where: 'cost > 37' }), question)).toBe('37')
  expect(inventedNumber(map(), change({ where: 'cost > 5.25' }), question)).toBe('5.25')
  expect(inventedNumber(map(), change({ formula: 'count() + 5' }), question)).toBe('5')

  const said = 'Anna Brandt (anna.brandt@lichtbau.test) says claim 4711 counts twice. Hamburg is right. Please change it.'
  const over = (set: Record<string, unknown>) => carriedOver(map(), change(set), { said, question })
  expect(over({ description: 'As Brandt says, one claim is one claim.' })?.toLowerCase()).toBe('brandt')
  expect(over({ description: 'Ask anna.brandt@lichtbau.test.' })).toBe('anna.brandt@lichtbau.test')
  expect(over({ where: 'claim_no != "4711"' })).toBe('4711')
  const within = { said: 'On time means within 5 days.', question }
  expect(carriedOver(map(), change({ where: 'days_between(came_on, closed_at) <= 5', description: 'Closed within 5 days.' }), within)).toBeNull()
  // a place that the map has, and words that only begin a sentence, say nothing of anybody
  expect(over({ description: 'Please count each claim of Hamburg once.' })).toBeNull()
})

test('the same change is the same, whoever writes it, and only words are no other way to count', () => {
  const one: Change = { kind: 'number', id: 'orders', set: { where: 'x', formula: 'count()' } }
  const other: Change = { kind: 'number', id: 'turnover', set: { also: ['sales'] } }
  expect(keyOfChanges([one, other])).toBe(keyOfChanges([other, { kind: 'number', id: 'orders', set: { formula: 'count()', where: 'x' } }]))
  expect([isOfWords([other]), isOfWords([one]), isOfWords([one, other])]).toEqual([true, false, false])
})
