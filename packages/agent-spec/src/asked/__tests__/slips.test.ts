/** What a real model wrote by mistake in the measurement of the company map (PRV-2), and every database would have taken. */
import { describe, expect, test } from 'bun:test'
import { company, link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type Askable, askableOf, checkQuestion, COUNTED_ALWAYS, COUNTED_NUMBERS, GONE_SINCE, LEFT_OUT, LOOKED_IN_MORE, ONE_CURRENCY, OWN_NAMES } from '../index.ts'
import { asked, ASKABLE, said } from './world.ts'

const COMPANY = company()
const over = (map: MapForNumbers = COMPANY): Askable => askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const ALL = over()
const FIRM = fixture('one-customer')
/** Here a sum of one table is written as the sum that it is. */
const ONE = askableOf(FIRM, Object.keys(FIRM.objects).filter((id) => !Object.hasOwn(FIRM.things, id)), () => true, ['finance-lead'], { things: ['customer', 'plant', 'order-line'], connections: ['crm', 'erp', 'support', 'freight'] })
/** Of a question over several sources. */
const notes = (query: string, askable = ALL): string[] => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question.notes
}
const starting = (begin: string) => (query: string, askable = ALL): string[] => notes(query, askable).filter((note) => note.startsWith(begin))
const LETTER = 'SELECT 1 FROM letter l WHERE l.client_ref = c.account_no'

describe('HAVING where nothing is grouped', () => {
  test('is refused with the way to choose rows: it gives the number of everybody, or nothing', () => {
    for (const query of ['select turnover from order having count(*) > 3', "select sum(net_amount) from order where region = 'DE' having sum(net_amount) > 0", 'select 1, count(*) from order having max(net_amount) > 1 order by 2']) {
      const [problem, ...more] = said(query)
      expect([more, problem!.slice(0, 13), problem!.includes('choose them in WHERE'), problem!.includes('name them in GROUP BY')]).toEqual([[], 'not_allowed: ', true, true])
    }
    const found = checkQuestion('SELECT turnover FROM customer HAVING claims_per_thousand > 2', ALL, { today: '2026-12-31', limit: 500 })
    expect(found.ok || found.problems.map(({ code, from, to }) => [code, from, to])).toEqual([['not_allowed', 37, 60]])
  })
  test('is as it was where something is', () => {
    expect(said('select region, turnover from order group by region having turnover > 3')).toEqual([])
    expect(said('select region from order group by region having count(*) > 3')).toEqual([])
    expect(notes('SELECT region, turnover FROM customer GROUP BY region HAVING claims_per_thousand > 2')).toEqual([])
  })
})

describe('the largest one of a single line', () => {
  const refused = (query: string, overLines?: number): string => { const found = checkQuestion(query, ALL, { today: '2026-12-31', limit: 500, ...(overLines && { overLines }) }); return found.ok ? 'asked' : found.problems.map(({ code, message }) => `${code}: ${message}`).join('\n') }
  test('is the sum of everything, so it is refused with the way to the largest one', () => {
    for (const query of ['SELECT turnover FROM order ORDER BY turnover DESC LIMIT 1', "SELECT claims_per_thousand WHERE during('2026') ORDER BY 1 DESC LIMIT 1"]) expect([query, refused(query)]).toEqual([query, expect.stringContaining('without GROUP BY there is only one')])
    // the way is told where somebody may go it
    const WAY = 'SELECT max(turnover) FROM (SELECT order_no, turnover FROM order GROUP BY order_no), with the WHERE inside.'
    expect([refused('SELECT turnover FROM order ORDER BY turnover DESC LIMIT 1', 500).includes(WAY), refused('SELECT turnover FROM order ORDER BY turnover DESC LIMIT 1').includes('SELECT max(')]).toEqual([true, false])
    expect(said('select sum(net_amount) from order order by sum(net_amount) desc limit 1')).toEqual([expect.stringContaining('without GROUP BY there is only one, with the number of all rows together')])
  })
  test('an order that chooses nothing is no mistake, and the smallest one is refused as the largest one is', () => {
    for (const query of ['SELECT turnover FROM order ORDER BY 1', 'SELECT count(*) AS n FROM order ORDER BY n LIMIT 7']) expect([query, refused(query)]).toEqual([query, 'asked'])
    expect(refused('SELECT turnover FROM order ORDER BY turnover LIMIT 1')).toContain('without GROUP BY there is only one')
  })
  test('with lines to choose from it is as it was', () => {
    for (const query of ['select region, turnover from order group by region order by turnover desc limit 1', 'select order_day, net_amount from order order by net_amount desc limit 1', 'select turnover from order limit 1']) expect([query, said(query)]).toEqual([query, []])
  })
})

describe('a time that stands only where rows are looked for', () => {
  const always = starting(COUNTED_ALWAYS)
  test('is said, because the number beside it is then of all days', () => {
    const inside = `EXISTS (${LETTER} AND during(l.written_at, '2025'))`
    const says = (numbers: string) => [`Counted over all days: the time in this query chooses only among the rows of letter, and ${numbers} none here.`]
    expect(always(`SELECT turnover FROM customer c WHERE ${inside}`)).toEqual(says('"Turnover" has'))
    expect(always(`SELECT c.region, turnover, claims FROM customer c WHERE c.region <> 'North' AND NOT ${inside} GROUP BY c.region`)).toEqual(says('"Turnover" and "Claims" have'))
    expect(always(`SELECT claims_per_thousand FROM customer c WHERE ${inside}`)).toEqual(says('"Claims for each 1,000 orders" has'))
    expect(always("SELECT turnover FROM customer c WHERE c.account_no IN (SELECT l.client_ref FROM letter l WHERE during(l.written_at, '2025'))")).toEqual(says('"Turnover" has'))
    // the same time without its word
    expect(always(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER} AND l.written_at >= '2025-01-01')`)).toEqual(says('"Turnover" has'))
    expect(always(`SELECT turnover FROM customer c WHERE NOT EXISTS (${LETTER} AND l.written_at BETWEEN '2025-01-01' AND '2025-12-31') AND EXISTS (${LETTER})`)).toEqual(says('"Turnover" has'))
  })
  test('and not when the number has a time too, of whatever kind', () => {
    const inside = `EXISTS (${LETTER} AND during(l.written_at, '2025'))`
    for (const query of [
      `SELECT turnover FROM customer c WHERE during('2026') AND ${inside}`, `SELECT turnover FILTER (WHERE during('2026')) AS now, turnover AS ever FROM customer c WHERE ${inside}`,
      `SELECT date_trunc('month'), turnover FROM customer c WHERE ${inside} GROUP BY 1`, `SELECT turnover FROM customer c WHERE c.since > '2024-01-01' AND ${inside}`, `SELECT turnover FROM customer c WHERE during('2026') AND EXISTS (${LETTER} AND l.written_at >= '2025-01-01')`, `SELECT year(c.since), turnover FROM customer c WHERE ${inside} GROUP BY 1`,
    ]) expect([query, always(query)]).toEqual([query, []])
    // whether a day stands there at all chooses who has gone, and no time
    const gone = over({ ...COMPANY, objects: { ...COMPANY.objects, account: object('account', 'crm', ['account_no'], { ...COMPANY.objects['account']!.fields, since: { type: 'string', format: 'date', nullable: true, agents_may: ['show', 'group'] } }) } } as MapForNumbers)
    for (const query of [`SELECT turnover FROM customer c WHERE c.since IS NOT NULL AND ${inside}`, `SELECT turnover FROM customer c WHERE is_missing(c.since) AND ${inside}`]) expect([query, always(query, gone).length]).toEqual([query, 1])
    expect(always(`SELECT turnover FROM customer c WHERE c.since IS NOT NULL AND c.since < '2024-01-01' AND ${inside}`, gone)).toEqual([])
    // no time anywhere, or nothing that is counted by a number of the company
    expect(always(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER})`)).toEqual([])
    expect(always(`SELECT c.region FROM customer c WHERE ${inside}`)).toEqual([])
    expect(always(`SELECT count(*) FROM customer c WHERE ${inside}`)).toEqual([])
  })
  test('the same for a number of one table. One that has no day of its own cannot forget it', () => {
    const query = "select turnover from invoice i where exists (select 1 from customer c where c.account_no = i.customer_no and during(c.since, '2024'))"
    expect(always(query, ONE)).toEqual(['Counted over all days: the time in this query chooses only among the rows of customer, and "Turnover" has none here.'])
    for (const more of [" and during('2026')", " and i.day >= '2026-01-01'"]) expect([more, always(`${query}${more}`, ONE)]).toEqual([more, []])
    expect(always(query.replace('select turnover from', "select turnover filter (where during('2026')) from"), ONE)).toEqual([])
    expect(always(query.replace('select turnover', "select date_trunc('month', day), turnover").concat(' group by 1'), ONE)).toEqual([])
    expect(always(query, { ...ONE, numbers: ONE.numbers.map((one) => ({ ...one, day: null })) })).toEqual([])
  })
})

describe('a time that only puts the lines in order, or chooses them', () => {
  const always = starting(COUNTED_ALWAYS)
  const then = "turnover FILTER (WHERE during('2025'))"
  const only = (what: string, numbers = '"Turnover" has') => [`Counted over all days: the time in this query chooses only ${what}, and ${numbers} none here.`]
  test('is said, because the number beside them is of all days', () => {
    expect(always(`SELECT c.region, turnover FROM customer c GROUP BY c.region ORDER BY ${then} DESC LIMIT 3`)).toEqual(only('the order of the lines'))
    expect(always(`SELECT c.region, turnover, claims FROM customer c GROUP BY c.region HAVING ${then} > 50`)).toEqual(only('which lines there are', '"Turnover" and "Claims" have'))
    expect(always(`SELECT c.region, claims FROM customer c GROUP BY c.region HAVING ${then} > 50 ORDER BY ${then} DESC`)).toEqual(only('the order of the lines and which lines there are', '"Claims" has'))
    const one = `SELECT c.name, turnover FROM invoice i JOIN customer c ON i.customer_no = c.account_no GROUP BY c.name ORDER BY ${then} DESC`
    expect(always(one, ONE)).toEqual(only('the order of the lines'))
  })
  test('and not when the number that is shown has a time too, or none is anywhere', () => {
    for (const query of [
      `SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region ORDER BY before DESC`, `SELECT c.region, ${then} FROM customer c GROUP BY c.region ORDER BY ${then} DESC`, `SELECT c.region, turnover, ${then} AS before FROM customer c GROUP BY c.region ORDER BY before DESC`,
      `SELECT c.region, turnover FROM customer c WHERE during('2025') GROUP BY c.region ORDER BY ${then} DESC`, 'SELECT c.region, turnover FROM customer c GROUP BY c.region HAVING claims > 2 ORDER BY turnover DESC', `SELECT c.region FROM customer c GROUP BY c.region ORDER BY ${then} DESC`,
    ]) expect([query, always(query)]).toEqual([query, []])
  })
})

describe('a time that only the number has that is shown', () => {
  const always = starting(COUNTED_ALWAYS)
  const then = "turnover FILTER (WHERE during('2025'))"
  const by = (what: string) => [`Counted over all days: "Turnover" decides ${what} by all days, and what is shown has a time.`]
  test('is said, because all days decide which lines there are, or their order', () => {
    expect(always(`SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING turnover > 50`)).toEqual(by('which lines there are'))
    expect(always(`SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region ORDER BY turnover DESC LIMIT 3`)).toEqual(by('the order of the lines'))
    expect(always(`SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING turnover > 50 ORDER BY turnover DESC`)).toEqual(by('the order of the lines and which lines there are'))
    expect(always(`SELECT c.region, 100 * ${then} / 7 AS share FROM customer c GROUP BY c.region HAVING 2 * turnover > 50`)).toEqual(by('which lines there are'))
    expect(always(`SELECT c.name, ${then} AS before FROM invoice i JOIN customer c ON i.customer_no = c.account_no GROUP BY c.name HAVING turnover > 50`, ONE)).toEqual(by('which lines there are'))
  })
  test('and not when it chooses by the same time, or the number of all days stands there too, or another one chooses', () => {
    for (const query of [
      `SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING ${then} > 50`, `SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING before > 50 ORDER BY before`, `SELECT c.region, turnover, ${then} AS before FROM customer c GROUP BY c.region HAVING turnover > 50`,
      `SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING claims > 2`, "SELECT c.region, turnover FROM customer c WHERE during('2025') GROUP BY c.region HAVING turnover > 50", 'SELECT c.region, turnover FROM customer c GROUP BY c.region HAVING turnover > 50',
    ]) expect([query, always(query)]).toEqual([query, []])
  })
  test('in HAVING a name that stands behind AS is what it names, also when a number of the company is called so', () => {
    const asks = (query: string) => {
      const found = checkQuestion(query, ALL, { today: '2026-12-31', limit: 500 })
      return found.ok ? found.question.across?.asked.map(({ number, wanted }) => [number.id, wanted.days]) : found.problems
    }
    const same = asks(`SELECT c.region, ${then} AS turnover FROM customer c GROUP BY c.region HAVING turnover > 50`)
    expect(same).toEqual(asks(`SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region HAVING ${then} > 50`))
    expect(same).toEqual([['turnover', expect.any(Array)]])
    expect(always(`SELECT c.region, ${then} AS turnover FROM customer c GROUP BY c.region HAVING turnover > 50`)).toEqual([])
    // one number below the name of another one is refused before anybody asks which of them HAVING means (misread.ts)
    expect(asks('SELECT c.region, claims AS turnover FROM customer c GROUP BY c.region HAVING turnover > 2')).toEqual([expect.objectContaining({ code: 'two_meanings' })])
    expect(asks('SELECT c.region, round(turnover) AS turnover FROM customer c GROUP BY c.region HAVING turnover > 2')).toEqual([['turnover', null]])
  })
})

describe('rows that the query leaves out by something that they have', () => {
  const left = starting(LEFT_OUT)
  const account = COMPANY.objects['account']!
  type Fields = Parameters<typeof object>[3]
  const field = (more: object) => ({ nullable: true, agents_may: ['show', 'group'], ...more }) as Fields[string]
  const fields: Fields = { ...account.fields, left_on: field({ type: 'string', format: 'date', title: 'Left us on' }), merged_into: field({ type: 'string' }), is_closed: field({ type: 'boolean', title: 'Closed, or not' }), is_test: field({ type: 'boolean', title: 'Test' }) }
  const MORE = over({ ...COMPANY, objects: { ...COMPANY.objects, account: object('account', 'crm', ['account_no'], fields) } })
  const title = MORE.tables.find(({ id }) => id === 'customer')!.title
  test('are named: without them another number comes out, and whoever reads it cannot see why', () => {
    for (const where of ['c.left_on IS NULL', 'is_missing(c.left_on)', "c.left_on IS NULL AND c.region = 'North'", "(c.region = 'North' AND (c.left_on IS NULL))"]) {
      expect([where, left(`SELECT count(*) FROM customer c WHERE ${where}`, MORE)]).toEqual([where, [`Not counted here: rows of "${title}" that have "Left us on".`]])
    }
    for (const where of ['NOT c.is_closed', 'c.is_closed = false']) expect([where, left(`SELECT turnover FROM customer c WHERE ${where}`, MORE)]).toEqual([where, [`Not counted here: rows of "${title}" where "Closed, or not" is yes.`]])
    expect(left('SELECT count(*) FROM customer c WHERE c.left_on IS NULL AND c.merged_into IS NULL AND NOT c.is_closed AND NOT c.is_test', MORE)).toEqual([
      `Not counted here: rows of "${title}" that have "Left us on" or "merged_into".`, `Not counted here: rows of "${title}" where "Closed, or not" or "Test" is yes.`,
    ])
  })
  test('and not when most numbers of the company leave them out too', () => {
    const usual: Askable = { ...MORE, numbers: ['one', 'two'].map((id) => ({ ...ONE.numbers[0]!, id, name: id, table: 'customer', written: { ...ONE.numbers[0]!.written, where: 'not is_test and left_on == null' } })) }
    expect(left('SELECT count(*) FROM customer c WHERE NOT c.is_test AND c.left_on IS NULL', usual)).toEqual([])
    expect(left('SELECT count(*) FROM customer c WHERE NOT c.is_test AND NOT c.is_closed', usual)).toEqual([`Not counted here: rows of "${title}" where "Closed, or not" is yes.`])
  })
  test('and not where the condition is another one, or looks for what has no partner', () => {
    for (const query of [
      'SELECT count(*) FROM customer c WHERE c.left_on IS NOT NULL', 'SELECT count(*) FROM customer c WHERE c.is_closed', "SELECT count(*) FROM customer c WHERE c.left_on IS NULL OR c.region = 'North'", "SELECT count(*) FROM customer c WHERE NOT (c.left_on IS NULL)",
      'SELECT count(*) FROM customer c LEFT JOIN letter l ON l.client_ref = c.account_no WHERE l.client_ref IS NULL', `SELECT count(*) FROM customer c WHERE NOT EXISTS (${LETTER})`, 'SELECT count(*) FILTER (WHERE c.left_on IS NULL) AS here, count(*) AS every FROM customer c',
    ]) expect([query, left(query, MORE)]).toEqual([query, []])
  })
})

describe('rows that are looked for beside a number of the company', () => {
  const among = starting(LOOKED_IN_MORE)
  const lettersWith = (where: string): Askable => ({ ...ALL, numbers: [0, 1].map((at) => ({ ...(ALL.numbers[0] ?? { formula: null, also: [], description: null }), id: `made-${at}`, name: `made_${at}`, title: `Made ${at}`, table: 'letter', written: { formula: 'count()', where } })) as unknown as Askable['numbers'] })
  test('are all of them, unless the query says something about what most numbers leave out', () => {
    const askable = lettersWith('reason != "test"')
    expect(among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER})`, askable)).toEqual(["Looked for among all rows of letter: most numbers of the company take only those with reason != 'test', and this question says nothing about that."])
    expect(among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER} AND l.reason <> 'test')`, askable)).toEqual([])
    expect(among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER} AND l.reason = 'late')`, askable)).toEqual([])
    // it leaves something out, and not what the company leaves out
    for (const other of ["l.reason <> 'late'", "l.reason NOT IN ('late', 'broken')", "l.reason != 'late' AND l.reason != 'broken'"]) expect([other, among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER} AND ${other})`, askable).length]).toEqual([other, 1])
    for (const both of ["l.reason NOT IN ('late', 'test')", "l.reason <> 'late' AND l.reason IN ('a', 'b')"]) expect([both, among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER} AND ${both})`, askable)]).toEqual([both, []])
    expect(among('SELECT turnover FROM customer c', askable)).toEqual([])
  })
  test('and what holds today is no habit of a question about another time', () => {
    const askable = lettersWith('sent_on <= today() and reason != "test"')
    const says = (where: string): string => `Looked for among all rows of letter: most numbers of the company take only those with ${where}, and this question says nothing about that.`
    expect(among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER})`, askable)).toEqual([says("sent_on <= today() and reason != 'test'")])
    for (const query of [`SELECT turnover FROM customer c WHERE EXISTS (${LETTER}) AND during('2026')`, `SELECT turnover FILTER (WHERE during('2026')) AS t FROM customer c WHERE EXISTS (${LETTER})`, `SELECT turnover FROM customer c JOIN order o ON o.buyer_no = c.buyer_no WHERE EXISTS (${LETTER}) AND o.ordered_on >= '2026-01-01'`]) expect([query, among(query, askable)]).toEqual([query, [says("reason != 'test'")]])
    // a number of four digits is no year
    expect(among(`SELECT turnover FROM customer c WHERE c.region = '2026' AND EXISTS (${LETTER})`, askable)).toEqual([says("sent_on <= today() and reason != 'test'")])
  })
  test('and not what a line of the order leads to: the article only says what this line is', () => {
    const made = Object.fromEntries(['stocked', 'sold'].map((id) => [id, number(id, { object: 'article', where: 'group != "old"' })]))
    const ofArticles = over({ ...COMPANY, numbers: { ...COMPANY.numbers, ...made } })
    const LINE = "SELECT 1 FROM order_line l JOIN article a ON a.product_no = l.product_no WHERE l.order_no = o.order_no AND a.cost > 5"
    const said = (query: string): string[] => notes(query, ofArticles).filter((note) => note.includes("group != 'old'"))
    // "turnover of the running contracts" was heard as a rule of the company, and a right turnover by class of machine came without everything that is over
    for (const what of ['turnover', 'count(*) AS n', "sum(o.net_amount) FILTER (WHERE o.currency = 'EUR') AS t"]) expect([what, said(`SELECT ${what} FROM order o WHERE EXISTS (${LINE})`)]).toEqual([what, []])
    // what is looked for of a customer, or counted itself, is one of them
    const ORDER = 'SELECT 1 FROM order o JOIN order_line l ON l.order_no = o.order_no JOIN article a ON a.product_no = l.product_no WHERE o.buyer_no = c.buyer_no AND a.cost > 5'
    for (const query of [`SELECT turnover FROM customer c WHERE EXISTS (${ORDER})`, `SELECT count(*) AS n FROM customer c WHERE EXISTS (${ORDER})`, 'SELECT count(*) AS n FROM article']) expect([query, said(query).length]).toEqual([query, 1])
  })
  test('what most of them say of the thing around belongs there, and nobody is told to write it inside', () => {
    const askable = lettersWith('reason != "test" and customer.region != "North"')
    expect(among(`SELECT turnover FROM customer c WHERE EXISTS (${LETTER})`, askable)).toEqual(["Looked for among all rows of letter: most numbers of the company take only those with reason != 'test', and this question says nothing about that."])
    // the customer of the letter stands nowhere in this one
    expect(among('SELECT turnover FROM order o WHERE EXISTS (SELECT 1 FROM letter l WHERE l.order_ref = o.order_no)', askable)).toEqual(["Looked for among all rows of letter: most numbers of the company take only those with reason != 'test' and customer.region != 'North', and this question says nothing about that."])
  })
})

describe('numbers of a source in place of customers', () => {
  /** Whoever got a new number has two rows in the ERP, and the old one names the new one. */
  const moved = over({
    ...COMPANY, objects: { ...COMPANY.objects, buyer: { ...COMPANY.objects.buyer!, fields: { ...COMPANY.objects.buyer!.fields, new_no: { type: 'string', nullable: true, agents_may: ['show', 'join'] } } } },
    things: { ...COMPANY.things, customer: { ...COMPANY.things.customer!, in: { ...COMPANY.things.customer!.in, erp: { object: 'buyer', key: 'buyer_no', moved_to: 'new_no' } } } },
  })
  const twice = starting(COUNTED_NUMBERS)
  const says = (table: string) => [`Counted by "buyer_no" of ${table}: two of them can stand for one and the same of "Customers", and then it counts twice. To count each once, join customer and take customer.account_no.`]
  test('are said to count twice, as different ones and as lines', () => {
    for (const query of ['SELECT count(DISTINCT o.buyer_no) FROM order o', "SELECT o.channel, count(DISTINCT CASE WHEN o.state = 'open' THEN o.buyer_no END) FROM order o GROUP BY o.channel", 'SELECT o.buyer_no, turnover FROM order o GROUP BY o.buyer_no', 'SELECT o.channel, count(*) FROM order o GROUP BY o.channel HAVING count(DISTINCT o.buyer_no) > 3', 'SELECT o.buyer_no, count(DISTINCT o.buyer_no) FROM order o GROUP BY o.buyer_no']) expect([query, twice(query, moved)]).toEqual([query, says('order')])
    expect(twice('SELECT count(DISTINCT b.buyer_no) FROM buyer b', moved)).toEqual(says('buyer'))
  })
  test('and not where each of them is there once, or nothing is counted by them', () => {
    for (const query of ['SELECT count(DISTINCT c.account_no) FROM order o JOIN customer c ON c.buyer_no = o.buyer_no', 'SELECT count(DISTINCT c.buyer_no) FROM customer c', 'SELECT o.buyer_no, o.state FROM order o', 'SELECT count(DISTINCT o.channel) FROM order o', 'SELECT count(DISTINCT l.client_ref) FROM letter l', "SELECT count(DISTINCT o.channel) FILTER (WHERE o.buyer_no = '7') FROM order o"]) expect([query, twice(query, moved)]).toEqual([query, []])
    // a claim is a thing of several letters, and it leads to one order: two orders are two
    for (const query of ['SELECT count(DISTINCT o.order_no) FROM order o', 'SELECT o.channel, count(DISTINCT o.order_no) FROM order o JOIN claim l ON l.order_ref = o.order_no GROUP BY o.channel']) expect([query, twice(query, moved)]).toEqual([query, []])
    // without a rule for two numbers nobody has two
    expect(twice('SELECT count(DISTINCT o.buyer_no) FROM order o')).toEqual([])
  })
})

describe('a number of those who are still there', () => {
  const withNumber = (where: string, formula = 'count_different(customer.account_no)') => over({
    ...COMPANY,
    objects: { ...COMPANY.objects, account: { ...COMPANY.objects.account!, fields: { ...COMPANY.objects.account!.fields, left_at: { type: 'string', format: 'date', title: 'Left us on', nullable: true, agents_may: ['show'] } } } },
    numbers: { ...COMPANY.numbers, patrons: { ...COMPANY.numbers.orders!, id: 'patrons', title: 'Patrons', formula, where, day: undefined } },
  } as MapForNumbers)
  const gone = (query: string, askable: Askable) => notes(query, askable).filter((note) => note.endsWith(GONE_SINCE))
  const PATRONS = withNumber('state != "cancelled" and is_missing(customer.left_at) and not customer.is_test')
  const SAYS = ['"Patrons" counts only what has no "Left us on" until today. What has one by now is left out, also of the time that this question names.']
  test('leaves out who has gone since the time that is asked about, and the answer says so', () => {
    for (const query of ["SELECT patrons FILTER (WHERE during(ordered_on, '2025')) AS n FROM order", "SELECT patrons FROM order WHERE during(ordered_on, '2025')", "SELECT channel, patrons FROM order WHERE during(ordered_on, 'last month') GROUP BY channel"]) expect([query, gone(query, PATRONS)]).toEqual([query, SAYS])
  })
  test('and nothing is said without a time, of another number, or when what is missing is asked for', () => {
    for (const query of ['SELECT patrons FROM order', "SELECT orders FROM order WHERE during(ordered_on, '2025')", "SELECT patrons FROM order o WHERE EXISTS (SELECT 1 FROM letter l WHERE l.order_ref = o.order_no AND during(l.written_at, '2025'))"]) expect([query, gone(query, PATRONS)]).toEqual([query, []])
    // what was not sent yet, of the orders themselves, and who has left
    for (const where of ['is_missing(sent_on)', 'not is_missing(customer.left_at)', 'is_missing(customer.left_at) or customer.is_test', 'is_missing(customer.region)']) expect([where, gone("SELECT patrons FROM order WHERE during(ordered_on, '2025')", withNumber(where))]).toEqual([where, []])
  })
})

describe('names that another system says in its own way', () => {
  const MAY = ['show', 'group', 'join']
  interface World { region?: Record<string, unknown>; system?: string; name?: Record<string, unknown>; without?: string }
  const world = ({ region = {}, system = 'erp', name = {}, without }: World = {}): Askable => {
    const { account, ...objects } = COMPANY.objects
    const fields = { ...account!.fields, region: { type: 'string', title: 'Region', enum: ['North', 'South', 'East'], agents_may: MAY, ...region } }
    const map = {
      ...COMPANY, things: { ...COMPANY.things, area: thing('area', { [system]: { object: 'office', key: 'code' } }) }, links: { ...COMPANY.links, 'account-area': link('account-area', 'account', 'region', { thing: 'area' }) },
      objects: { ...objects, account: object('account', 'crm', ['account_no'], fields), office: object('office', system, ['code'], { code: { type: 'string', agents_may: ['show', 'join'] }, name: { type: 'string', title: 'Name of the office', agents_may: MAY, ...name } }) },
    } as unknown as MapForNumbers
    return askableOf({ ...map, examples: {} }, Object.entries(map.objects).filter(([, one]) => one.questions!.connection !== without).map(([id]) => id), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'].filter((one) => one !== without) })
  }
  const own = (query: string, askable = world()) => notes(query, askable).filter((note) => note.includes(OWN_NAMES))
  const BY_OFFICE = 'SELECT a.name, count(*) FROM customer c JOIN area a ON a.code = c.region GROUP BY a.name'
  const SAYS = ['"Name of the office" comes from "Offices". "Region" of "Customers" has names of its own for the same ones, such as "North" and "South".']
  test('the answer says whose names stand there, and who has others for the same ones', () => {
    for (const query of [BY_OFFICE, 'SELECT name, count(*) FROM office GROUP BY name', 'SELECT name, count(*) FROM area GROUP BY name']) expect([query, own(query)]).toEqual([query, SAYS])
  })
  test('and nothing where both stand there, where those of the other one are shown, or where no line stands for a name', () => {
    for (const query of ['SELECT a.name, c.region, count(*) FROM customer c JOIN area a ON a.code = c.region GROUP BY a.name, c.region', 'SELECT region, count(*) FROM customer GROUP BY region', 'SELECT count(DISTINCT name) FROM office', "SELECT count(*) FROM office WHERE name = 'Nord'"]) {
      expect([query, own(query)]).toEqual([query, []])
    }
  })
  test('nor where the map does not know what stands there, or knows only codes, or where both are names of one system', () => {
    const no: World[] = [{ region: { enum: undefined } }, { region: { enum: ['N', 'S', 'E'] } }, { region: { enum: ['NORTH', 'SOUTH', 'EAST'] } }, { region: { enum: ['North', 'S'] } }, { region: { enum: ['North'] } }, { system: 'crm' }, { name: { enum: ['Nord', 'South'] } }, { name: { format: 'date' } }]
    for (const one of no) expect([one, own('SELECT name, count(*) FROM office GROUP BY name', world(one))]).toEqual([one, []])
  })
  test('nor of a system that is not for whoever asks, or of a column by which nobody may group', () => {
    expect(own('SELECT name, count(*) FROM office GROUP BY name', world({ without: 'crm' }))).toEqual([])
    expect(own('SELECT name, count(*) FROM office GROUP BY name', world({ region: { agents_may: ['show', 'join'] } }))).toEqual([])
  })
  test('in signs without capitals too', () => {
    expect(own(BY_OFFICE, world({ region: { enum: ['北部', '南部'] } }))).toEqual([SAYS[0]!.replace('"North" and "South"', '"北部" and "南部"')])
  })
})

describe('amounts of one currency', () => {
  const one = starting(ONE_CURRENCY)
  const HAS_ALL = ' turnover (Turnover) has all of them, changed into EUR.'
  test('leave those of every other one out, and the answer says so with the number that has all of them', () => {
    for (const query of ["SELECT sum(net_amount) FROM order WHERE currency = 'EUR'", "SELECT o.channel, sum(o.net_amount) FROM order o WHERE o.currency = 'EUR' AND o.state <> 'cancelled' GROUP BY o.channel", "SELECT sum(net_amount) FILTER (WHERE currency = 'EUR') AS euros, count(*) FROM order"]) expect([query, one(query)]).toEqual([query, [`Only amounts in EUR count here, and what "Orders" has in another currency is left out.${HAS_ALL}`]])
    expect(one("SELECT avg(net_amount) FROM order WHERE currency = 'USD'")).toEqual([`Only amounts in USD count here, and what "Orders" has in another currency is left out.${HAS_ALL}`])
  })
  test('without such a number only that, and nothing where a line stands for each currency or the number itself is asked', () => {
    const without = over({ ...COMPANY, numbers: Object.fromEntries(Object.entries(COMPANY.numbers).filter(([id]) => id !== 'turnover')) })
    expect(one("SELECT sum(net_amount) FROM order WHERE currency = 'EUR'", without)).toEqual(['Only amounts in EUR count here, and what "Orders" has in another currency is left out.'])
    for (const query of ['SELECT currency, sum(net_amount) FROM order GROUP BY currency', 'SELECT turnover FROM order', "SELECT turnover FROM order WHERE currency = 'EUR'", "SELECT count(*) FROM order WHERE currency = 'EUR'", 'SELECT order_no, net_amount FROM order']) expect([query, one(query)]).toEqual([query, []])
  })
  test('are never added up with others, and whoever tries hears of the number first and not of the way to leave some out', () => {
    const problem = (query: string, askable = ALL): string => { const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 }); return found.ok ? '' : found.problems.map(({ message }) => message).join(' ') }
    expect(problem('SELECT sum(net_amount) FROM order')).toBe('These amounts are in the currency that "currency" names in each row, and two currencies are never added up. When all of them are meant, take turnover, the number of the company that changes them into EUR first. For one currency alone, write WHERE currency = \'EUR\', or GROUP BY currency.')
  })
})

describe('"the company has a number of its own for this"', () => {
  const OWN = (query: string) => asked(query).notes.filter((note) => note.startsWith('The company has a number'))
  test('says what this number leaves out only to a query that takes it', () => {
    expect(OWN('select sum(net_amount) from order')).toEqual(['The company has a number of its own for this: turnover (Turnover). It counts only rows with state != "cancelled", and this query counts all.'])
    expect(OWN("select sum(net_amount) from order where state <> 'cancelled' and region = 'DE'")).toEqual(['The company has a number of its own for this: turnover (Turnover).'])
    // who asks for the cancelled ones wants no turnover
    expect(OWN("select sum(net_amount) from order where state = 'cancelled'")).toEqual([])
    expect(OWN('select state, sum(net_amount) from order group by state')).toEqual([])
    expect(OWN('select turnover from order')).toEqual([])
    expect(ASKABLE.numbers.some(({ name }) => name === 'turnover')).toBe(true)
  })
  test('names of several with the same sum the one that leaves out least', () => {
    const turnover = ASKABLE.numbers.find(({ name }) => name === 'turnover')!
    const all = { ...turnover, id: 'all-sales', name: 'all_sales', title: 'All sales', where: null, written: { ...turnover.written, where: null } } as typeof turnover
    for (const numbers of [[turnover, all], [all, turnover]]) expect(notes('select sum(net_amount) from order', { ...ASKABLE, numbers }).filter((note) => note.startsWith('The company has a number'))).toEqual(['The company has a number of its own for this: all_sales (All sales).'])
    expect(notes('select sum(net_amount) from order', { ...ASKABLE, numbers: [turnover] }).filter((note) => note.startsWith('The company has a number'))).toEqual([expect.stringContaining(': turnover (Turnover). It counts only rows')])
  })
})
