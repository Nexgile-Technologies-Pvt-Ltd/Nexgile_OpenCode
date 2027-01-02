/** Queries about numbers that are made of several sources: what is read out of them, and what is refused, with the reason. What comes out of them is tested in `agent-ontology/src/numbers`. */
import { describe, expect, test } from 'bun:test'
import { company, link, number, object } from '../../meanings/across/__tests__/company.ts'
import { type ChosenRows, columnsIn, type MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, exampleOf, factsOf, OWN_DAY, rulesFor, shapeOf, tellNamed, tellTables } from '../index.ts'

const CONNECTIONS = ['crm', 'erp', 'support', 'warehouse']
const askable = (map: MapForNumbers = company(), { roles = ['sales'], ids = Object.keys(map.objects), connections = CONNECTIONS }: { roles?: string[]; ids?: string[]; connections?: string[] } = {}): Askable =>
  askableOf({ ...map, examples: {} }, ids, () => true, roles, { things: Object.keys(map.things), connections })
const TODAY = { today: '2026-12-31', limit: 500 }
const check = (query: string, over = askable()) => checkQuestion(query, over, TODAY)
function asked(query: string, over = askable()): CheckedQuestion & { across: NonNullable<CheckedQuestion['across']> } {
  const found = check(query, over)
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join('\n'))
  if (!found.question.across) throw new Error('This is an ordinary question.')
  return { ...found.question, across: found.question.across }
}
const refused = (query: string, over = askable()): string => {
  const found = check(query, over)
  if (found.ok) throw new Error(`Nobody refused it: ${query}`)
  return found.problems.map(({ code, message }) => `${code}: ${message}`).join('\n')
}
/** What is wanted of each number, in short. */
const wanted = (query: string, over = askable()) => asked(query, over).across.asked.map(({ number: { id }, wanted: { splits, day, days, where } }) => ({
  id, ...(splits.length > 0 && { by: splits.map((one) => `${one.object}.${one.field}${one.by ? `:${one.by}` : ''}`) }), ...(day && { day }), ...(days && { days: days.map(({ from, to }) => `${from}/${to}`) }), ...(where && { where: [...where.ways].map(([part, ways]) => `${part}:${[...ways.keys()]}`) }),
}))

describe('a query about a number over several sources', () => {
  test('is split by the columns of things, also without a table and by its title', () => {
    expect(wanted('SELECT claims_per_thousand')).toEqual([{ id: 'claims-per-thousand' }])
    for (const query of [
      'SELECT c.region, claims_per_thousand FROM customer c GROUP BY c.region', 'SELECT region, claims_per_thousand() FROM customer GROUP BY 1', 'SELECT region, measure(claims_per_thousand) FROM customer',
      'SELECT region, "claims for each 1,000 orders" FROM customer GROUP BY region', 'SELECT region r, claims_per_thousand FROM order JOIN customer GROUP BY r',
    ]) expect([query, wanted(query)]).toEqual([query, [{ id: 'claims-per-thousand', by: ['account.region'] }]])
    // the country counts in the ERP, as the map says
    expect(wanted('SELECT country, turnover FROM customer GROUP BY country')).toEqual([{ id: 'turnover', by: ['buyer.country'] }])
    const { columns, keys, isGrouped, tables, used, order } = asked('SELECT c.region, claims_per_thousand AS rate, turnover, orders FROM customer c GROUP BY c.region')
    expect(columns).toMatchObject([
      { title: 'region', kind: 'text', from: { key: 0 } }, { title: 'rate', isOwnTitle: true, kind: 'number', how: null, number: 'claims-per-thousand' },
      { title: 'Turnover', kind: 'number', unit: 'EUR', how: 'sum', number: 'turnover' }, { title: 'Orders', kind: 'whole', how: 'count', number: 'orders' },
    ])
    expect([keys, isGrouped, tables.map(({ id }) => id), used.numbers, order]).toEqual([[{ kind: 'field', field: 't0.region' }], true, ['customer'], ['claims-per-thousand', 'turnover', 'orders'], [{ by: { key: 0 }, isDescending: false }]])
  })

  test('is split by the days of the week, and by what comes again every year, each number by its own day', () => {
    for (const [query, day, title] of [
      ['SELECT weekday(), claims_per_thousand GROUP BY 1', 'weekday', 'Weekday'], ['SELECT weekday(ordered_on), orders, turnover FROM order GROUP BY 1', 'weekday', 'Weekday'], ["SELECT to_char(ordered_on, 'Day'), orders FROM order GROUP BY 1", 'weekday', 'Weekday'],
      ['SELECT month(), claims_per_thousand GROUP BY month()', 'month_of_year', 'Month'], ['SELECT extract(month FROM ordered_on), orders FROM order GROUP BY 1', 'month_of_year', 'Month'], ['SELECT quarter(), orders GROUP BY 1', 'quarter_of_year', 'Quarter'], ['SELECT day(), orders GROUP BY 1', 'day_of_month', 'Day'],
      // the month of a month, as small models write it
      ["SELECT month(date_trunc('month')), orders GROUP BY 1", 'month_of_year', 'Month'], ["SELECT month(date_trunc('month', ordered_on)), orders FROM order GROUP BY 1", 'month_of_year', 'Month'], ["SELECT extract(quarter FROM date_trunc('month', ordered_on)), orders FROM order GROUP BY 1", 'quarter_of_year', 'Quarter'],
      ["SELECT to_char(date_trunc('month', ordered_on), 'Month'), orders FROM order GROUP BY 1", 'month_of_year', 'Month'], ["SELECT to_char(date_trunc('month'), 'YYYY-MM'), orders FROM order GROUP BY 1", 'month', 'Month'], ["SELECT monthname(date_trunc('day', ordered_on)), orders FROM order GROUP BY 1", 'month_of_year', 'Month'],
    ] as const) {
      const { columns, keys } = asked(query)
      expect([query, wanted(query).every((one) => one.day === day), columns[0], keys]).toMatchObject([query, true, { title, kind: day, isPersonal: false }, [{ kind: 'part', part: day, field: OWN_DAY }]])
    }
  })
  test('an amount whose currency stands in another table needs this table in the query', () => {
    const over = askable()
    const alone = refused('SELECT sum(net_amount) FROM order_line', over)
    expect(alone).toStartWith('wrong_currency: These amounts are in the currency that "order.currency" names, and "order" does not stand in this query.')
    const by = check('SELECT o.currency, sum(l.net_amount) FROM order_line l JOIN order o ON l.order_no = o.order_no GROUP BY o.currency', over)
    expect(by.ok && by.question.columns.map(({ title, unit }) => [title, unit])).toEqual([['currency', null], ['net_amount', null]])
    const one = check("SELECT sum(l.net_amount) FROM order_line l JOIN order o ON l.order_no = o.order_no WHERE o.currency = 'USD'", over)
    expect(one.ok && one.question.columns.map(({ unit }) => unit)).toEqual(['USD'])
    const turned = check('SELECT o.currency, sum(l.net_amount) FROM order o JOIN order_line l ON l.order_no = o.order_no GROUP BY o.currency', over)
    expect(turned.ok && turned.question.columns.map(({ unit }) => unit)).toEqual([null, null])
    expect(refused('SELECT o.channel, sum(l.net_amount) FROM order_line l JOIN order o ON l.order_no = o.order_no GROUP BY o.channel', over)).toStartWith('wrong_currency:')
    expect(refused("SELECT sum(l.net_amount) FROM order_line l JOIN order o ON l.order_no = o.order_no WHERE o.currency IN ('USD', 'EUR')", over)).toStartWith('wrong_currency:')
  })
  test('the order to which a line leads in two ways says no currency, because nobody knows which one is meant', () => {
    const map = company()
    map.links['line-instead'] = link('line-instead', 'order-line', 'product_no', 'order', 'order_no')
    expect(refused("SELECT sum(l.net_amount) FROM order_line l JOIN order o ON l.product_no = o.order_no WHERE o.currency = 'USD'", askable(map))).toStartWith('wrong_currency:')
  })
  test('brings what people call each value of the column that splits it', () => {
    const map = company()
    const { account } = map.objects
    const field = { ...account!.fields.region!, value_words: [{ word: 'The north', values: ['North'] }, { word: 'Everywhere', values: ['North', 'South'] }] } as typeof account.fields.region
    const question = checkQuestion('SELECT region, turnover FROM customer GROUP BY region', askable({ ...map, objects: { ...map.objects, account: { ...account!, fields: { ...account!.fields, region: field } } } }), TODAY)
    expect(question.ok && question.question.columns.map(({ words }) => words)).toEqual([{ North: 'The north' }, undefined])
  })

  test('has months by the own day of each sum, and days in words', () => {
    expect(wanted("SELECT date_trunc('month'), claims_per_thousand FROM customer WHERE during('last quarter', 'last quarter, a year before') GROUP BY 1")).toEqual([{ id: 'claims-per-thousand', day: 'month', days: ['2026-07-01/2026-09-30', '2025-07-01/2025-09-30'] }])
    // of a single sum the column with its day is that day
    for (const query of ["SELECT date_trunc('month', o.ordered_on), turnover FROM order o WHERE during(o.ordered_on, '2026') GROUP BY 1", "SELECT date_trunc('month'), turnover FROM order WHERE during('2026') GROUP BY 1"]) {
      expect(wanted(query)).toEqual([{ id: 'turnover', day: 'month', days: ['2026-01-01/2026-12-31'] }])
    }
    // another day is a column like every other one
    expect(wanted('SELECT year(c.since), turnover FROM customer c WHERE during(c.since, \'2020 to 2022\') GROUP BY 1')).toEqual([{ id: 'turnover', by: ['account.since:year'], where: ['p0:account'] }])
    const question = asked("SELECT date_trunc('month'), c.region, orders FROM customer c WHERE during('this year') GROUP BY 1, 2")
    expect(question.keys).toEqual([{ kind: 'part', part: 'month', field: OWN_DAY }, { kind: 'field', field: 't0.region' }])
    // the splits come first and the day last, wherever the query names them
    expect([question.across.places, question.used.periods]).toEqual([[1, 0], [{ words: 'this year', field: OWN_DAY, from: '2026-01-01', to: '2026-12-31' }]])
  })

  test('a line with nothing of it has 0, however a query writes that', () => {
    const made = (having: string) => JSON.stringify(asked(`SELECT region, orders FROM customer GROUP BY region HAVING ${having}`).having, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))
    const then = "orders FILTER (WHERE during('2026-12'))"
    expect([made(`${then} IS NULL`), made(`${then} IS NULL OR ${then} = 0`), made('turnover IS NOT NULL')]).toEqual([made(`${then} = 0`), made(`${then} = 0 OR ${then} = 0`), made('NOT turnover = 0')])
  })

  test('asks the same number for other rows beside each other', () => {
    expect(wanted("SELECT orders FILTER (WHERE during('2026')) AS now, orders() FILTER (WHERE during('2025')) AS before, 100 * now / before AS share, now - before FROM order WHERE channel = 'web'")).toEqual([
      { id: 'orders', days: ['2026-01-01/2026-12-31'], where: ['p0:order'] }, { id: 'orders', days: ['2025-01-01/2025-12-31'], where: ['p0:order'] },
    ])
    expect(wanted("SELECT orders FILTER (WHERE during('2026-Q1')) FROM order WHERE during('2026')")).toEqual([{ id: 'orders', days: ['2026-01-01/2026-03-31'] }])
    expect(wanted('SELECT 100 * orders FILTER (WHERE channel = \'web\') / orders FROM order')).toEqual([{ id: 'orders', where: ['p0:order'] }, { id: 'orders' }])
    // it is asked once, however often it stands there
    expect(wanted('SELECT channel, orders, orders + 1, round(orders / 7, 2) FROM order GROUP BY channel HAVING orders > 3 ORDER BY orders DESC')).toHaveLength(1)
  })

  test('is added up over the lines of an answer only when it is a single sum, and two times are compared by its own day', () => {
    const facts = (query: string, lines: string[][]) => factsOf(asked(query), lines, false)
    expect(facts('SELECT region, turnover, claims_per_thousand FROM customer GROUP BY region', [['East', '100.00', '2'], ['North', '250.50', '4'], ['South', '50.00', '9']])).toEqual([
      'The query chooses no time: "Turnover" and "Claims for each 1,000 orders" count all days that there are, and not one year, quarter or month.',
      'Turnover of all 3 lines together: 400.50 EUR.', 'Turnover is highest for North (250.50 EUR, which is 62.5 % of all) and lowest for South (50.00 EUR).',
    ])
    expect(facts("SELECT date_trunc('quarter'), orders FROM order WHERE during('2025-Q1', '2026-Q1') GROUP BY 1", [['2025-Q1', '40'], ['2026-Q1', '50']]).join(' ')).toContain('10 more, which is 25 %')
  })

  test('chooses the rows of every sum, each along its own way', () => {
    expect(wanted("SELECT claims_per_thousand FROM customer c WHERE c.region = 'North' AND (c.country = 'DE' OR NOT c.is_test)")).toEqual([{ id: 'claims-per-thousand', where: ['p0:account,buyer', 'p1:account,buyer'] }])
    const { across, where } = asked("SELECT turnover FROM customer c JOIN order o ON o.buyer_no = c.account_no AND o.channel = 'web' WHERE c.region = 'North'")
    expect(JSON.stringify(across.asked[0]!.wanted.where!.expr)).toContain('["order","channel"]')
    expect(JSON.stringify(where)).toContain('t1.channel')
    expect(across.objects).toEqual(['account', 'buyer', 'order', 'rate'])
  })

  test('takes a number of a single table like the others', () => {
    const map = company()
    map.numbers['kilos'] = number('kilos', { title: 'Kilos', object: 'order', formula: 'sum(weight)', day: 'ordered_on', unit: 'kg' })
    expect(wanted('SELECT region, kilos, claims FROM customer GROUP BY region', askable(map))).toEqual([{ id: 'kilos', by: ['account.region'] }, { id: 'claims', by: ['account.region'] }])
    // alone it is an ordinary question to one source, as before
    const found = check('SELECT channel, kilos FROM order GROUP BY channel', askable(map))
    expect(found.ok && found.question).not.toHaveProperty('across')
    expect(found.ok && found.question.used.numbers).toEqual(['kilos'])
  })

  describe('numbers of single tables', () => {
    const map = company()
    map.numbers = { // none of them is over a thing
      kilos: number('kilos', { title: 'Kilos', object: 'order', formula: 'sum(weight)', day: 'ordered_on', unit: 'kg' }),
      letters: number('letters', { title: 'Letters', object: 'letter', formula: 'count()', day: 'written_at', unit: 'letters' }),
    }
    const over = askable(map)
    test('stand beside each other when they are of several tables, and each brings its own rows', () => {
      expect(wanted('SELECT region, kilos, letters FROM customer GROUP BY region', over)).toEqual([{ id: 'kilos', by: ['account.region'] }, { id: 'letters', by: ['account.region'] }])
      expect(wanted("SELECT date_trunc('month'), kilos / letters AS each WHERE during('2026') GROUP BY 1", over)).toEqual([{ id: 'kilos', day: 'month', days: ['2026-01-01/2026-12-31'] }, { id: 'letters', day: 'month', days: ['2026-01-01/2026-12-31'] }])
      // one alone that is not in FROM, which was refused before
      expect(wanted('SELECT region, kilos FROM customer GROUP BY region', over)).toEqual([{ id: 'kilos', by: ['account.region'] }])
      expect(rulesFor(over)).toContain('Numbers of the company may stand beside each other')
      map.numbers = { kilos: map.numbers['kilos']! }
      expect(rulesFor(askable(map))).not.toContain('beside each other, also when')
    })
    test('are an ordinary query whenever they were one', () => {
      for (const query of ['SELECT letters', 'SELECT channel, kilos FROM order GROUP BY channel', 'SELECT c.region, kilos FROM customer c JOIN order o ON o.buyer_no = c.account_no GROUP BY c.region']) {
        const found = check(query, over)
        expect([query, found.ok && found.question.across]).toEqual([query, undefined])
      }
      // and a package for one database knows nothing of this
      const { overThings: _, ...alone } = over
      expect(refused('SELECT kilos, letters FROM order', alone)).toContain('"letters" is worked out from letter, which is not in this query.')
    })
    test('whose table is not in the query hear of what is wrong, and not of this table: it is not missing', () => {
      const says = (query: string): string => refused(query, over)
      for (const [query, real] of [
        ['SELECT regin, kilos FROM customer GROUP BY regin', 'Did you mean region?'],
        ["SELECT kilos FROM customer WHERE EXISTS (SELECT 1 FROM letter l WHERE l.reason = 'late')", 'bring'],
        ["SELECT region, letters FROM customer WHERE regoin = 'North' GROUP BY region", 'Did you mean region?'],
      ] as const) expect([query, says(query).includes(real), says(query).includes('is worked out from')]).toEqual([query, true, false])
    })
    test('with EXISTS behind them hear of what is wrong in it, and not that it may not stand there', () => {
      const said = refused("SELECT channel, letters FILTER (WHERE EXISTS (SELECT 1 FROM order o WHERE o.order_no = letter.order_ref AND o.chanel = 'web')) / letters AS share FROM letter GROUP BY reason", over)
      expect([said.includes('"chanel"'), said.includes('stand in WHERE')]).toEqual([true, false])
    })
    test('that count the rows of a table are named to whoever counts them beside another number', () => {
      expect(refused('SELECT region, kilos, letters, count(*) FROM customer c JOIN letter l ON l.client_ref = c.account_no GROUP BY region', over)).toContain('The rows of letter are counted by letters: write that in place of count(*).')
      expect(refused('SELECT channel, orders, count(*) FROM order GROUP BY channel')).toContain('The rows of order are counted by orders: write that in place of count(*).')
      // nobody has a number for these
      expect(refused('SELECT region, orders, count(*) FROM customer GROUP BY region')).not.toContain('are counted by')
      // that is a number of the company, and it takes the condition in its FILTER
      expect(asked('SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM order o WHERE o.order_no = claim.order_ref)) FROM claim').used.numbers).toEqual(['claims'])
    })
    test('say what is wrong', () => {
      expect(refused('SELECT regin, kilos, letters FROM customer GROUP BY regin', over)).toContain('Did you mean region?')
      expect(refused('SELECT kilos, letters, sum(pieces) FROM order_line', over)).toContain('"sum" goes through the rows of a table')
      // one number: the query lacks its table, and that is what it hears
      expect(refused('SELECT kilos, sum(pieces) FROM order_line', over)).toContain('"kilos" is worked out from order, which is not in this query. It does not stand beside a count or a sum of your own over other tables. Ask for numbers of the company alone')
      // each order has one customer, so there the join counts nothing twice
      expect(refused('SELECT kilos, count(*) FROM customer', over)).toEndWith('"kilos" is worked out from order, which is not in this query. Take it into FROM or JOIN.')
      const { objects } = map
      const closed = askable({ ...map, objects: { ...objects, letter: { ...objects['letter']!, questions: { ...objects['letter']!.questions!, rows: [{ who: 'role:finance', all: true }] } } }, numbers: { ...over.overThings!.map.numbers } })
      expect(refused('SELECT kilos, letters FROM order', closed)).toBe('no_rows: The person who asks may see no row of "Letters". Say so, and do not look for another way.')
    })
  })

  test('has one shape for the same question with other values', () => {
    const shape = (query: string): string => shapeOf(asked(query))
    expect(shape("SELECT orders FILTER (WHERE channel = 'web') FROM order")).toBe(shape("SELECT orders FILTER (WHERE channel = 'shop') FROM order"))
    expect(shape("SELECT orders FILTER (WHERE channel = 'web') FROM order")).not.toBe(shape("SELECT orders FILTER (WHERE currency = 'EUR') FROM order"))
    expect(shape("SELECT turnover FROM order WHERE during('2026')")).toBe(shape("SELECT turnover FROM order WHERE during('last month')"))
    expect(shape('SELECT turnover FROM order')).not.toBe(shape('SELECT orders FROM order'))
  })
})

describe('names that a table has in several languages', () => {
  const map = company()
  const text = (...agents_may: string[]) => ({ type: 'string', agents_may })
  const over = askable({
    ...map,
    objects: { ...map.objects, 'group-name': object('group-name', 'erp', ['group', 'language'], { group: text('show', 'group', 'join'), language: { ...text('show', 'group'), enum: ['D', 'E'] }, name: text('show', 'group') }) },
    links: { ...map.links, 'article-name': link('article-name', 'article', 'group', 'group-name', 'group', 'both') },
    numbers: { ...map.numbers, pieces: number('pieces', { title: 'Pieces', thing: 'product', formula: 'sum(order_line.pieces)' }) },
  })
  const FROM = 'FROM product p JOIN group_name g ON g."group" = p."group"'
  test('split a number when the question takes one language, in WHERE, behind ON or behind the number', () => {
    for (const query of [
      `SELECT g.name, pieces ${FROM} WHERE g.language = 'E' GROUP BY g.name`, `SELECT g.name, pieces ${FROM} AND g.language = 'E' GROUP BY g.name`, `SELECT g.name, pieces FILTER (WHERE g.language = 'E') ${FROM} GROUP BY g.name`,
    ]) expect([query, wanted(query, over).map(({ by }) => by)]).toEqual([query, [['group-name.name']]])
  })
  test('and do not when it takes several, or nobody knows how many', () => {
    for (const [where, one] of [
      ['', 'pieces'], ["WHERE g.language = 'E' OR g.name = 'Lamps'", 'pieces'], ["WHERE g.language <> 'D'", 'pieces'], ["WHERE g.language IN ('D', 'E')", 'pieces'], ["WHERE g.name = 'Lamps'", 'pieces'], ['', "pieces FILTER (WHERE g.language = 'E'), pieces"],
    ] as const) expect([where, one, refused(`SELECT g.name, ${one} ${FROM} ${where} GROUP BY g.name`, over)]).toEqual([where, one, expect.stringContaining('can have several of "Group names"')])
  })
})

describe('only the rows to which others belong', () => {
  const LATE = "SELECT 1 FROM letter l WHERE l.client_ref = c.account_no AND l.reason = 'late'"
  const chosen = (query: string, over = askable()) => asked(query, over).across.asked.map(({ number: { id }, wanted: { chosen: all = [] } }) => ({ id, chosen: all.map(({ at, ways, choice: { isNot, tables, where } }) => ({
    at, isNot, ways: [...ways.keys()], tables: tables.map(({ id: table, on }) => [table, ...on!.pairs.map((pair) => pair.join(' = '))]), where: where === null ? null : columnsIn(where),
  })) }))

  test('the turnover with customers who have a claim: the sum has its own way to the customer, and the letters bring theirs', () => {
    const [one] = chosen(`SELECT turnover FROM customer c WHERE during('2026') AND EXISTS (${LATE})`)
    expect(one).toEqual({ id: 'turnover', chosen: [{ at: { object: 'account', over: 'customer' }, isNot: false, ways: ['p0'], tables: [['letter', 't1.client_ref = account_no']], where: ['t1.reason'] }] })
    const { across, used, chosen: written } = asked(`SELECT region, turnover, claims FROM customer c WHERE NOT EXISTS (${LATE} AND during(l.written_at, '2025')) GROUP BY region`)
    // every table that it takes is looked at for the rights of whoever asks, also those that only choose
    expect(across.objects).toEqual(['account', 'buyer', 'letter', 'order', 'rate'])
    expect(across.asked.map(({ wanted: { chosen: all } }) => all!.map(({ choice }) => choice.isNot))).toEqual([[true], [true]])
    expect([used.links.toSorted(), used.periods, written!.map(({ tables }) => tables.map(({ id }) => id))]).toEqual([['letter-customer', 'order-buyer'], [expect.objectContaining({ from: '2025-01-01' })], [['letter']]])
  })
  test('IN says the same, a table that is a thing is named as one, and the key of a thing keeps its rule', () => {
    const [{ chosen: [exists] }, { chosen: [isIn] }] = [chosen(`SELECT turnover FROM customer c WHERE EXISTS (${LATE})`)[0]!, chosen("SELECT turnover FROM customer c WHERE c.account_no IN (SELECT l.client_ref FROM letter l WHERE l.reason = 'late')")[0]!]
    expect(isIn).toEqual(exists!)
    expect(chosen('SELECT turnover FROM order o WHERE EXISTS (SELECT 1 FROM claim q WHERE q.order_ref = o.order_no)')[0]!.chosen).toEqual([{ at: { object: 'order' }, isNot: false, ways: ['p0'], tables: [['thing/claim', 't1.order_ref = order_no']], where: null }])
    const map = company()
    const { customer } = map.things
    const over = askable({ ...map, things: { ...map.things, customer: { ...customer!, in: { ...customer!.in, crm: { ...customer!.in.crm!, strip: 'C-', zeros: 'none' } } } } } as MapForNumbers)
    const [{ choice: { tables: [first] } }] = asked(`SELECT turnover FROM customer c WHERE EXISTS (${LATE})`, over).across.asked[0]!.wanted.chosen as [ChosenRows]
    expect(first!.on!.keys).toEqual({ own: { fields: ['client_ref'], rule: {} }, other: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } } })
  })
  test('the way to them still says over which link it goes and what may be missing there, so their partners are counted as those of any other rows', () => {
    const { chosen: written, across } = asked(`SELECT turnover FROM customer c WHERE EXISTS (${LATE})`)
    const { finds, link, missing } = across.asked[0]!.wanted.chosen![0]!.choice.tables[0]!.on!
    expect({ finds, link, missing }).toEqual({ finds: 'other', link: 'letter-customer', missing: undefined })
    expect({ finds, link, missing }).toEqual((({ finds, link, missing }) => ({ finds, link, missing }))(written![0]!.tables[0]!.on!))
  })
  test('behind one number alone, and each of them is asked once', () => {
    const query = `SELECT region, 100 * turnover FILTER (WHERE EXISTS (${LATE})) / turnover AS share FROM customer c GROUP BY region ORDER BY share DESC`
    expect(chosen(query).map(({ id, chosen: all }) => [id, all.length])).toEqual([['turnover', 1], ['turnover', 0]])
    expect(chosen(`SELECT turnover FILTER (WHERE EXISTS (${LATE})) AS a, turnover FILTER (WHERE EXISTS (${LATE})) AS b FROM customer c`)).toHaveLength(1)
    expect(chosen(`SELECT turnover FILTER (WHERE EXISTS (${LATE})) AS a, turnover FILTER (WHERE NOT EXISTS (${LATE})) AS b FROM customer c`)).toHaveLength(2)
  })
  test('whoever may not ask the source of those rows gets no number', () => {
    const map = company()
    const over = askable({ ...map, objects: { ...map.objects, letter: { ...map.objects.letter!, questions: { ...map.objects.letter!.questions!, rows: [{ who: 'role:nobody', all: true }] } } } } as MapForNumbers)
    expect(refused(`SELECT turnover FROM customer c WHERE EXISTS (${LATE})`, over)).toContain('no_rows')
  })
})

test('a table that nobody asks anything of, and that no link brings together with the one for the split, is told to be left out', () => {
  const BY_GROUP = 'product p ON 1 = 1 GROUP BY p."group"'
  const TOLD = / Nothing is asked of (.+) here, and a number of the company brings its own tables along: write FROM (.+) without (it|them)\.$/m
  const told = (query: string) => { const said = refused(query); return [said.includes('No link of the map brings'), TOLD.exec(said)?.slice(1) ?? null] }
  expect(told(`SELECT p."group", turnover FROM letter JOIN ${BY_GROUP}`)).toEqual([true, ['letter', 'product p', 'it']])
  expect(told(`SELECT p."group", o.turnover AS t FROM order o JOIN ${BY_GROUP} HAVING t > 5 ORDER BY t`)).toEqual([true, ['o', 'product p', 'it']])
  expect(told('SELECT product."group", turnover FROM product JOIN letter l ON 1 = 1 JOIN claim ON claim.order_ref = l.order_ref GROUP BY 1')).toEqual([true, ['l, claim', 'product', 'them']])
  expect(refused('SELECT product."group", turnover FROM letter GROUP BY 1')).toBe('unknown_table: "product" is no table of this query. It has letter. Nothing is asked of letter here, and a number of the company brings its own tables along: write FROM product without it.')
  expect(refused('SELECT product."group", letter.reason, turnover FROM letter GROUP BY 1, 2').split('\n')[0]).toBe('unknown_table: "product" is no table of this query. It has letter. Bring product in with JOIN.')
  expect(refused('SELECT products."group", turnover FROM letter GROUP BY 1')).toBe('unknown_table: "products" is no table of this query. It has letter.')
  expect(refused('SELECT rate.kind, turnover GROUP BY 1')).toBe('unknown_table: "rate" is no table of this query. It has order. A number of the company brings its own tables along: write FROM rate.')
  expect(refused('SELECT products."group", turnover GROUP BY 1')).toBe('unknown_table: "products" is no table of this query. It has order.')
  // several are asked for something, or it is not sure that one is not
  for (const query of [`SELECT l.reason, p."group", turnover FROM letter l JOIN ${BY_GROUP}, l.reason`, `SELECT p."group", turnover FROM letter l JOIN product p ON 1 = 1 WHERE l.reason = 'late' GROUP BY 1`, `SELECT p."group", turnover FROM letter l JOIN ${BY_GROUP} ORDER BY l.reason`,
    ...["l.reason IN ('late')", 'l.reason IS NULL', "l.reason LIKE 'la%'"].map((rule) => `SELECT p."group", turnover FROM letter l JOIN product p ON 1 = 1 WHERE ${rule} GROUP BY 1`), `SELECT p."group", turnover FILTER (WHERE l.reason = 'late') FROM letter l JOIN ${BY_GROUP}`,
    `SELECT p."group", turnover FROM letter l JOIN ${BY_GROUP}, reason`, 'SELECT p."group", turnover FROM letter l JOIN product p ON 1 = 1 WHERE EXISTS (SELECT 1 FROM customer c WHERE c.account_no = l.client_ref) GROUP BY 1', 'SELECT turnover FROM letter l JOIN product p ON 1 = 1', `SELECT p."group", orders, l.turnover FROM letter l JOIN ${BY_GROUP}`, `SELECT p."group", orders, x.turnover FROM order o JOIN ${BY_GROUP}`,
    `SELECT p."group", turnover FROM order o JOIN ${BY_GROUP} HAVING o.turnover > max(o.weight)`, 'SELECT p."group", o.turnover FROM letter l JOIN product p ON 1 = 1 JOIN order o ON o.order_no = l.order_ref GROUP BY 1']) expect([query, ...told(query)]).toEqual([query, true, null])
})

describe('refused, with the reason', () => {
  const REFUSED: Readonly<Record<string, [query: string, says: string]>> = {
    'a split that counts an order once for each of its lines': ['SELECT p."group", turnover FROM product p GROUP BY 1', 'counted_twice: "Turnover" cannot be split by "group". One row of "Orders" can have several of "Order lines", so it would count once for each of them.'],
'rows that are chosen in OR': ["SELECT turnover FROM customer c WHERE c.region = 'North' OR EXISTS (SELECT 1 FROM letter l WHERE l.client_ref = c.account_no)", 'never inside of OR'],
    'rows that are chosen without a link of the map': ['SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM letter l WHERE l.reason = c.region)', 'No link of the map brings l together with c'],
    'two columns that both name an order, and no link between them': ['SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM letter l JOIN order_line p ON l.order_ref = p.order_no WHERE l.client_ref = c.account_no)', 'Both lead to order. Bring it in between: JOIN order ON order.order_no = l.order_ref, and then order.order_no = p.order_no in place of l.order_ref = p.order_no.'],
    'the same where the order is there already': ['SELECT count(*) FROM letter l JOIN order o ON o.order_no = l.order_ref JOIN order_line p ON l.order_ref = p.order_no', 'Both lead to order. Write o.order_no = l.order_ref and o.order_no = p.order_no in place of l.order_ref = p.order_no.'],
    'rows that are chosen by a thing to which the number does not lead': ['SELECT claims FROM product p WHERE EXISTS (SELECT 1 FROM order_line l WHERE l.product_no = p.product_no)', 'The rows of "Claims" cannot be chosen by "Products".'],
    'a condition to which one of the sums does not lead': ["SELECT claims_per_thousand FROM order_line l WHERE l.product_no = 'A'", 'counted_twice: The rows of "Claims" cannot be chosen by "product_no".'],
    'a table that says nothing': ['SELECT turnover FROM customer JOIN claim', 'unknown_link: "Claims" takes no part in "Turnover".'],
    'the day of one of the sums for all of them': ["SELECT date_trunc('month', o.ordered_on), claims_per_thousand FROM order o GROUP BY 1", 'two_meanings: "ordered_on" is the day of "Orders", and "Claims" has another one. Write date_trunc(\'month\') without a column'],
    'a condition over the day of one of the sums': ["SELECT claims_per_thousand FROM order o WHERE o.ordered_on >= '2026-01-01'", 'Write during(\'last month\') without a column'],
    'two spans of time in one line': ["SELECT date_trunc('year'), date_trunc('month'), orders GROUP BY 1, 2", 'One line stands for one span of time here.'],
    'a part of a day that nobody has': ['SELECT hour(), orders GROUP BY 1', 'or for a part of a day such as date_trunc(\'month\')'],
    'times that exclude each other': ["SELECT orders FROM order WHERE during('2025') AND during('2026')", 'never_equal: No day lies in all of these times.'],
    'days inside of OR': ["SELECT orders FROM order WHERE during('2025') OR channel = 'web'", "For a number at two times give each of them its own FILTER: turnover FILTER (WHERE during('2026-12')) AS now"],
    'a sum of its own beside it': ['SELECT sum(shipping), orders FROM order', 'not_allowed: "sum" goes through the rows of a table, and "Orders" has brought its own rows'],
    'a column beside it that has another value in each row': ['SELECT account_no FROM customer GROUP BY account_no HAVING turnover > credit', 'or the largest or smallest value of a field. Write max(credit): where a line stands for one of them, this is its own value.'],
    'the highest value of a text beside it': ['SELECT account_no FROM customer GROUP BY account_no HAVING claims > max(region)', 'and max(…) or min(…) of a field that holds a number. Ask for another sum in a query of its own.'],
    'the highest value of something worked out': ['SELECT max(shipping + weight), orders FROM order', '"max" goes through the rows of a table'],
    'the highest value of a number of the company': ['SELECT max(turnover), orders FROM order', '"max" goes through the rows of a table'],
    'the highest value of a column that is not there': ['SELECT max(fame), orders FROM order', 'There is no column "fame" in order.'],
    'the highest amount where there are several currencies': ['SELECT max(net_amount), orders FROM order', 'wrong_currency: "net_amount" holds amounts in several currencies, and the largest number among them need not be the largest amount.'],
    'a time of the highest value of a column': ["SELECT account_no FROM customer WHERE during('2026') GROUP BY account_no HAVING turnover > max(credit)", '"max(customer.credit)" has no day, so there are no months of it, and no time chooses its rows.'],
    'a sum of a number': ['SELECT avg(claims_per_thousand) FROM customer', '"avg" goes through the rows of a table'],
    'a column beside it that is in no group': ['SELECT region, country, orders FROM customer GROUP BY region', 'Put it into GROUP BY, or take it out.'],
    'a column that may not be a group': ['SELECT order_no, orders FROM order GROUP BY order_no', 'Nothing may be grouped by "order_no"'],
    'a column that nobody may ask': ['SELECT note, orders FROM customer GROUP BY note', 'No question may touch "note"'],
    'a group of its own': ["SELECT CASE WHEN region = 'North' THEN 'a' ELSE 'b' END, orders FROM customer GROUP BY 1", 'Groups of your own are not possible'],
    'a 0 in place of nothing': ['SELECT coalesce(claims_per_thousand, 0) FROM customer', 'What cannot be worked out stays empty, and is not 0.'],
    'amounts of two kinds': ['SELECT turnover * turnover FROM order', 'Two amounts of money are never multiplied.'],
    'a number among the conditions of the rows': ['SELECT orders FROM order WHERE orders > 5', 'It is worked out for each line of GROUP BY, as in GROUP BY name HAVING orders > 1000. A condition over it stands in HAVING.'],
    'a number of a time among the conditions of the rows': ["SELECT c.region FROM customer c WHERE NOT EXISTS (SELECT 1 FROM order o WHERE o.buyer_no = c.buyer_no AND orders FILTER (WHERE during('2026')) > 0)", 'NOT EXISTS (SELECT 1 FROM … WHERE …), with the table of these rows and with their own day in during(…).'],
    'a share of nothing': ['SELECT region, orders FROM customer GROUP BY region HAVING claims_per_thousand IS NULL', 'HAVING needs a comparison'],
    'DISTINCT': ['SELECT DISTINCT region, orders FROM customer', 'SELECT DISTINCT and the numbers of the company do not go together.'],
    'a number that nobody knows': ['SELECT measure(margin), orders FROM order', 'The company has no number of this name.'],
    'names that stand for each other': ['SELECT orders + b AS a, orders + a AS b FROM order', 'is made of itself here'],
    'a star': ['SELECT *, orders FROM order', 'Name the numbers and the columns that you need'],
    'too many sums at once': [`SELECT ${Array.from({ length: 13 }, (_, at) => `claims_per_thousand FILTER (WHERE during('${2001 + at}')) AS y${at}`).join(', ')}`, 'too_large: These numbers are made of 26 sums together'],
  }
  for (const [name, [query, says]] of Object.entries(REFUSED)) test(name, () => { expect(refused(query)).toContain(says) })

  test('months where nobody has said by which day a row counts', () => {
    const map = company()
    map.numbers['customers'] = number('customers', { title: 'Customers', thing: 'customer' })
    for (const query of ["SELECT date_trunc('month'), customers GROUP BY 1", "SELECT customers, orders FROM customer WHERE during('2026')"]) expect(refused(query, askable(map))).toContain('Nobody has said on which day a row of "Customers" counts')
  })

  test('a time of one number leaves the others alone that have no day, and those can have one that the query names', () => {
    const map = company()
    map.numbers['complaints'] = number('complaints', { title: 'Complaints', object: 'letter', formula: 'count()' })
    const over = askable(map)
    const december = '2026-12-01/2026-12-31'
    expect(wanted("SELECT region, turnover FILTER (WHERE during('2026-12')) AS december, complaints FROM customer GROUP BY region", over)).toEqual([{ id: 'turnover', by: ['account.region'], days: [december] }, { id: 'complaints', by: ['account.region'] }])
    // also by the name of its day, which is no day of the other one
    expect(wanted("SELECT c.region, turnover FILTER (WHERE during(o.ordered_on, '2026-12')) AS december, complaints FROM customer c JOIN order o GROUP BY c.region", over)).toEqual([{ id: 'turnover', by: ['account.region'], days: [december] }, { id: 'complaints', by: ['account.region'] }])
    expect(wanted("SELECT c.region, turnover FILTER (WHERE during('2026-12')) AS december, complaints FILTER (WHERE during(l.written_at, '2026-12')) AS letters FROM customer c JOIN letter l GROUP BY c.region", over)).toEqual([
      { id: 'turnover', by: ['account.region'], days: [december] }, { id: 'complaints', by: ['account.region'], where: ['p0:letter'] },
    ])
    // for all of them it is needed by each
    const says = `not_allowed: Nobody has said on which day a row of "Complaints" counts, so there are no months of it. Write "day" into its file. Here, name the day that is meant: complaints FILTER (WHERE during(letter.written_at, 'last month')), with letter in FROM or JOIN. Without a time it counts all rows: complaints.`
    for (const query of ["SELECT region, turnover, complaints FROM customer WHERE during('2026-12') GROUP BY region", "SELECT region, turnover, complaints FILTER (WHERE during('2026-12')) AS december FROM customer GROUP BY region", "SELECT date_trunc('month'), complaints, turnover GROUP BY 1"]) expect([query, refused(query, over)]).toEqual([query, says])
  })

  test('a name that is a column and a number', () => {
    const map = company()
    map.numbers['weight'] = number('weight', { title: 'Weight of all parcels', thing: 'order', formula: 'sum(weight)' })
    expect(refused('SELECT weight FROM order', askable(map))).toContain('"weight" is a column and a number of the company. Write weight() for the number')
    expect(wanted('SELECT weight() FROM order', askable(map))).toEqual([{ id: 'weight' }])
    // beside GROUP BY a column that is in no group would have another value in each row of it
    const split = wanted('SELECT c.region, weight() FROM order o JOIN customer c GROUP BY c.region', askable(map))
    expect(split).toEqual([expect.objectContaining({ id: 'weight' })])
    expect(wanted('SELECT c.region, weight FROM order o JOIN customer c GROUP BY c.region', askable(map))).toEqual(split)
  })
})

describe('the largest and the smallest value of a field beside a number', () => {
  test('hold it against what a row says of itself, each found in its own source', () => {
    const query = 'SELECT account_no, turnover, max(credit) FROM customer GROUP BY account_no HAVING turnover > max(customer.credit)'
    const { columns, used, notes, tables } = asked(query)
    expect(wanted(query)).toEqual([{ id: 'turnover', by: ['account.account_no'] }, { id: 'max(customer.credit)', by: ['account.account_no'] }])
    expect(columns).toMatchObject([{ title: 'account_no' }, { title: 'Turnover', number: 'turnover' }, { title: 'max(credit)', kind: 'number', unit: 'EUR', how: 'max', number: null }])
    // nobody has written it down as a number of the company, so the answer names it nowhere as one
    expect([used.numbers, tables.map(({ id }) => id)]).toEqual([['turnover'], ['customer']])
    // whoever reads the lines sees nothing of the conditions that the number has of its own
    expect(notes).toEqual(['What is found here is decided by "Turnover", which counts only the rows with state != "cancelled". When the question means others too, work it out yourself: sum(net_amount) of the rows that are meant, with GROUP BY, and max(credit) in HAVING, in one query without turnover.'])
    expect(asked('SELECT account_no, turnover AS much FROM customer GROUP BY account_no HAVING 2 * much > max(credit) AND claims > 3').notes).toEqual(notes)
    // without conditions it counts what its name says, and beside each other they decide nothing
    for (const one of ['SELECT account_no FROM customer GROUP BY account_no HAVING claims > max(credit)', 'SELECT account_no, turnover, max(credit) FROM customer GROUP BY account_no', 'SELECT account_no FROM customer GROUP BY account_no HAVING turnover > 1000']) expect([one, asked(one).notes]).toEqual([one, []])
  })
  test('also with a name, rows of their own, and as a part of a sum', () => {
    expect(asked('SELECT channel, max(weight) - min(weight) AS between, orders FROM order GROUP BY channel').columns).toMatchObject([{ title: 'channel' }, { title: 'between', isOwnTitle: true, number: null }, { number: 'orders' }])
    expect(wanted("SELECT region, orders, max(stars) FILTER (WHERE reason = 'late') AS best FROM customer JOIN claim GROUP BY region")).toEqual([{ id: 'orders', by: ['account.region'] }, { id: 'max(claim.stars)', by: ['account.region'], where: ['p0:letter'] }])
    // a time behind the number leaves the field alone
    expect(wanted("SELECT account_no FROM customer GROUP BY account_no HAVING turnover FILTER (WHERE during('2026')) > max(credit)")).toEqual([{ id: 'turnover', by: ['account.account_no'], days: ['2026-01-01/2026-12-31'] }, { id: 'max(customer.credit)', by: ['account.account_no'] }])
  })
  test('where only the lines are counted, a line may stand for what may be shown and not grouped, here too', () => {
    const map = company()
    const account = map.objects['account']!
    map.objects['account'] = { ...account, fields: { ...account.fields, account_no: { ...account.fields['account_no']!, agents_may: ['show', 'join'] }, region: { ...account.fields['region']!, agents_may: ['join'] } } } as typeof account
    const of = (query: string, isCounted: boolean): string[] => { const found = checkQuestion(query, askable(map), { ...TODAY, isCounted }); return found.ok ? [] : found.problems.map(({ message }) => message.split('.')[0]!) }
    const query = 'SELECT account_no FROM customer GROUP BY account_no HAVING turnover > max(credit)'
    expect([of(query, true), of(query, false)]).toEqual([[], ['Nothing may be grouped by "account_no"']])
    expect(of('SELECT region FROM customer GROUP BY region HAVING turnover > max(credit)', true)).toEqual(['Nothing may be grouped by "region"'])
  })
  test('a day that may be shown puts the rows together by its year, and not by itself', () => {
    const of = (query: string, rights: Record<string, unknown>): string[] => {
      const map = company()
      const account = map.objects['account']!
      map.objects['account'] = { ...account, fields: { ...account.fields, since: { type: 'string', format: 'date', ...rights } } } as typeof account
      const found = checkQuestion(query, askable(map), TODAY)
      return found.ok ? [] : found.problems.map(({ message }) => message.split('.')[0]!)
    }
    expect(of('SELECT year(since), turnover FROM customer GROUP BY 1', { agents_may: ['show'] })).toEqual([])
    for (const [query, rights] of [['SELECT since, turnover FROM customer GROUP BY 1', { agents_may: ['show'] }], ['SELECT year(since), turnover FROM customer GROUP BY 1', { agents_may: ['show'], personal: true }], ['SELECT year(since), turnover FROM customer GROUP BY 1', { agents_may: ['join'] }]] as const)
      expect([query, of(query, rights)]).toEqual([query, ['Nothing may be grouped by "since"']])
  })
  test('need the rights that they need alone, and a source that may be asked', () => {
    const over = (more: (map: ReturnType<typeof company>) => void) => { const map = company(); more(map); return askable(map) }
    const may = (rights: unknown) => over((map) => { const buyer = map.objects['buyer']!; map.objects['buyer'] = { ...buyer, fields: { ...buyer.fields, credit: { ...buyer.fields['credit'], agents_may: rights } } } as typeof buyer })
    const query = 'SELECT account_no FROM customer GROUP BY account_no HAVING claims > max(credit)'
    for (const rights of [['show'], ['add_up'], ['group']]) expect([rights, wanted(query, may(rights)).length]).toEqual([rights, 2])
    expect(refused(query, may(['join']))).toContain('"credit"')
    expect(refused(query, may('never'))).toContain('No question may touch "credit"')
    const rows = (who: string, where?: string) => over((map) => { map.objects['buyer'] = { ...map.objects['buyer']!, questions: { ...map.objects['buyer']!.questions!, rows: [{ who, ...(where === undefined ? { all: true } : { where }) }] } } })
    expect(refused(query, rows('role:finance'))).toContain('There is no column "credit" in customer.')
    expect(refused('SELECT country FROM buyer GROUP BY country HAVING claims > max(credit)', rows('role:finance'))).toContain('no_rows: ')
    // and whoever sees a part of its rows hears so
    expect(asked(query, rows('role:sales', 'country == "DE"')).used.partly).toEqual(['buyer'])
  })
})

describe('a number that looks back from a day', () => {
  const over = (more: Partial<Parameters<typeof number>[1]> = {}) => {
    const map = company()
    map.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)', where: 'state != "cancelled"', day: 'ordered_on', looks_back: '90 days', ...more })
    map.numbers['turnover-each'] = number('turnover-each', { title: 'Turnover for each active buyer', thing: 'customer', formula: 'turnover / active_buyers' })
    return askable(map)
  }
  const notes = (query: string, one = over()): string[] => asked(query, one).notes

  test('counts the days that end with the last one that is asked for, whatever somebody writes for them', () => {
    const days = '"Active buyers" looks back 90 days. It counts 2026-10-03 to 2026-12-31 here.'
    for (const when of ["during('2026-12-31')", "during('2026-10-03 to 2026-12-31')", "during('2026')", "during('this month')"]) expect([when, notes(`SELECT active_buyers FROM order WHERE ${when}`)]).toEqual([when, [days]])
    // whoever names no day asks how many there are now, and a year that is not over yet ends today
    expect(notes('SELECT active_buyers FROM order')).toEqual([days])
    expect(asked("SELECT turnover_each WHERE during('2026-12')", over()).notes).toEqual([days])
    expect(notes("SELECT active_buyers FILTER (WHERE during('2026-12-31')) AS now, active_buyers FILTER (WHERE during('2025-12-31')) AS before FROM order")).toEqual([days, '"Active buyers" looks back 90 days. It counts 2025-10-03 to 2025-12-31 here.'])
  })
  test('has months, which are as many questions', () => {
    expect(notes("SELECT date_trunc('month'), active_buyers WHERE during('this year') GROUP BY 1")).toEqual(['"Active buyers" looks back 90 days from the last day of each line.'])
    expect(refused("SELECT date_trunc('month'), active_buyers WHERE during('2025', '2026') GROUP BY 1", over())).toContain('one answer has 12 of them at most. Ask for a shorter time, or for longer spans.')
    expect(refused("SELECT date_trunc('day'), active_buyers WHERE during('2026') GROUP BY 1", over())).toContain('so each day is a question of its own')
    expect(refused("SELECT date_trunc('month'), active_buyers GROUP BY 1", over())).toContain("here nobody says for which months. Add them: WHERE during('this year').")
    expect(refused("SELECT date_trunc('month'), active_buyers, active_buyers FILTER (WHERE channel = 'web') AS web, orders FROM order WHERE during('2026') GROUP BY 1", over())).toContain('too_large: These numbers are made of 25 sums together')
  })
  test('is refused for two times in one line, and with a condition over its own days', () => {
    expect(refused("SELECT active_buyers FROM order WHERE during('2026-12-31', '2025-12-31')", over())).toContain("so several times are several numbers. Write GROUP BY date_trunc('day'), which gives a line for each of them")
    expect(refused("SELECT active_buyers FROM order WHERE ordered_on >= '2026-10-03'", over())).toContain('So name only that day, such as during(\'2026-12-31\') for the last one of 2026, and take the condition about "ordered_on" out.')
    expect(refused("SELECT active_buyers FILTER (WHERE ordered_on = '2026-12-31') AS now FROM order", over())).toContain('take the condition about "ordered_on" out.')
    // another day than its own chooses rows like any other column
    expect(asked("SELECT active_buyers FROM order WHERE sent_on <= '2026-12-31'", over()).notes).toHaveLength(1)
  })
  test('has no day of the week', () => {
    for (const [query, says] of [['SELECT weekday(), active_buyers GROUP BY 1', 'day of the week'], ['SELECT month(ordered_on), active_buyers FROM order GROUP BY 1', 'month of every year'], ['SELECT day(), active_buyers GROUP BY 1', 'day of every year'], ['SELECT quarter(), orders, active_buyers GROUP BY 1', 'quarter of every year']] as const) {
      expect([query, refused(query, over())]).toEqual([query, `not_allowed: "Active buyers" counts over the 90 days up to the day that is asked for, so nothing of it belongs to one ${says}. Ask for it with date_trunc('month').`])
    }
  })
  test('is told with the day that it wants, and with its months', () => {
    const { text } = tellTables(over(), ['How many active buyers are there?'])
    expect(text).toContain("It counts over the 90 days up to the day that you ask for, by itself. So name that day alone, during('2026-12-31') for the end of 2026, and none when somebody asks how many there are now.")
    expect(tellTables(askable(), ['orders']).text).not.toContain('It counts over the')
  })
})

describe('whoever may not ask every source', () => {
  const closed = (id: string) => { const map = company(); map.objects[id] = { ...map.objects[id]!, questions: { ...map.objects[id]!.questions!, rows: [{ who: 'role:finance', all: true }] } }; return map }

  test('gets no number of which a part is missing, and hears of it without the name of the source', () => {
    const over = askable(closed('letter'))
    expect(over.overThings!.numbers.map(({ id, number: made }) => [id, made !== null])).toEqual([['orders', true], ['claims', false], ['claims-per-thousand', false], ['turnover', true]])
    const said = refused('SELECT claims_per_thousand', over)
    expect(said).toBe('no_rows: "Claims for each 1,000 orders" is made of several sources, and the person who asks may not ask all of them. So there is no number for them: a part of it would look like the whole. Say so, and do not look for another way.')
    // the same for a table of rates
    expect(refused('SELECT turnover', askable(closed('rate')))).toContain('no_rows: "Turnover"')
    expect(wanted('SELECT orders', askable(closed('rate')))).toEqual([{ id: 'orders' }])
  })

  test('gets no split that leads over a closed table', () => {
    // from a line to the channel of its order
    const map = closed('order')
    map.numbers['sold'] = number('sold', { title: 'Sold', thing: 'product', formula: 'sum(order_line.pieces)' })
    expect(wanted('SELECT sold', askable(map))).toEqual([{ id: 'sold' }])
    expect(refused('SELECT region, sold FROM customer GROUP BY region', askable(map))).toContain('no_rows: "Sold" leads to "region" over a source that the person who asks may not ask.')
  })

  test('gets no number that only passes a closed table on its way, and its tables name that one too', () => {
    // from a line over its order and the buyer of the ERP to the region of the CRM
    const north = (map: ReturnType<typeof company>) => { map.numbers['sold-north'] = number('sold-north', { title: 'Sold in the North', thing: 'product', formula: 'sum(order_line.pieces)', where: 'customer.region == "North"' }); return askable(map) }
    expect(asked('SELECT sold_north', north(company())).across.objects).toEqual(['account', 'buyer', 'order', 'order-line'])
    for (const id of ['order', 'buyer', 'account', 'order-line']) expect([id, refused('SELECT sold_north', north(closed(id)))]).toEqual([id, expect.stringContaining('no_rows: "Sold in the North" is made of several sources')])
  })

  test('hears that they see only some rows, of each table that is asked', () => {
    const map = company()
    map.objects['account'] = { ...map.objects['account']!, questions: { ...map.objects['account']!.questions!, rows: [{ who: 'role:sales', where: 'country == "DE"' }] } }
    const { notes, used } = asked('SELECT region, orders FROM customer GROUP BY region', askable(map))
    expect([notes, used.partly]).toEqual([['The person who asks may see only some rows of "Accounts": those with country == "DE". This answer is about those rows alone. Say so in a few words, so that nobody takes it for all of "Accounts".'], ['account']])
    expect(asked('SELECT orders FROM order', askable(map)).used.partly).toEqual([])
  })

  test('has only numbers whose tables this question can ask', () => {
    const ids = (over: Askable) => over.overThings!.numbers.map(({ id }) => id)
    expect(ids(askable(company(), { connections: ['crm', 'erp'] }))).toEqual(['orders', 'turnover'])
    expect(ids(askable(company(), { ids: [], connections: ['support', 'crm'] }))).toEqual(['claims'])
    const map = company()
    delete (map.numbers as Record<string, unknown>)['orders']
    expect(ids(askable(map))).toEqual(['claims', 'turnover'])
  })
})

describe('what the query says beside the map', () => {
  test('a field that two systems have, and nobody has decided which one counts', () => {
    const map = company()
    map.things['customer'] = { ...map.things['customer']!, leads: undefined }
    expect(asked('SELECT country, orders FROM customer GROUP BY country', askable(map)).notes).toEqual(['"country" of Customers stands in "crm" and "erp", and nobody has decided which of them counts. This answer has the value of "crm". Say so.'])
  })

  test('another way from a claim to its customer than the one of the map', () => {
    const over = 'FROM claim JOIN order ON claim.order_ref = order.order_no JOIN customer ON order.buyer_no = customer.account_no GROUP BY region'
    expect(asked(`SELECT region, claims ${over}`).notes).toEqual(['"Claims" finds its "region" over "letter-customer", as the map says, and not over "letter-order" and "order-buyer", as the query is written.'])
    expect(asked('SELECT region, claims FROM claim JOIN customer GROUP BY region').notes).toEqual([])
  })

  test('two objects with the same field have the table in front', () => {
    const map = company()
    map.objects['shop'] = object('shop', 'erp', ['region'], { region: { type: 'string', agents_may: ['show', 'group', 'join'] } })
    map.links['target-shop'] = { ...map.links['order-buyer']!, id: 'target-shop', from: { object: 'target', fields: ['region'] }, to: { object: 'shop', fields: ['region'] } }
    map.numbers['planned'] = number('planned', { title: 'Planned', object: 'target', formula: 'sum(euros)', day: 'month' })
    expect(refused('SELECT region, planned, orders FROM target JOIN shop GROUP BY region', askable(map))).toContain('"region" can be target.region or shop.region')
  })
})

describe('what a model is told', () => {
  const lines = (over: Askable, words = 'claims for each order'): string[] => tellTables(over, [words]).text.split('\n')
  test('the number stands under its thing, with its formula and what splits it', () => {
    const all = lines(askable())
    const at = all.indexOf('## customer: Customers')
    expect(all.slice(at, all.indexOf('', at)).slice(-2)).toEqual([
      'Numbers of the company that are made of several systems:',
      '- claims_per_thousand: Claims for each 1,000 orders. It is 1000 * claims / orders. Split by the columns of order and customer, and by months and days.',
    ])
    // what most of them have in common is said once
    expect(all).toContain('Numbers of the company that are made of several systems. Split by the columns of order and customer, and by months and days.')
    expect(all).toContain('- turnover (in EUR): Turnover. It is sum(net_amount) of the rows with state != "cancelled".')
  })

  test('a number of a thing that no question can name, because nobody may join by its key, stands below the tables', () => {
    const map = company()
    map.things!['purchase'] = { ...map.things!['customer']!, id: 'purchase', title: 'Purchase', leading: 'erp', in: { erp: { object: 'target', key: 'month' } } } as never
    map.objects['target']!.fields['month'] = { ...map.objects['target']!.fields['month']!, agents_may: ['show', 'group'] }
    map.numbers['planned'] = number('planned', { title: 'Planned', thing: 'purchase', formula: 'sum(target.euros)' })
    const over = askable(map)
    expect([over.tables.some(({ id }) => id === 'purchase'), over.overThings!.numbers.find(({ id }) => id === 'planned')?.table]).toEqual([false, null])
    expect(lines(over, 'What is planned?').some((line) => line.startsWith('- planned'))).toBe(true)
  })

  test('each number that it reads of is one that it can ask, split by what stands there', () => {
    const over = askable()
    for (const { name, table } of over.overThings!.numbers) {
      const text = tellNamed(over, [table!]).text
      expect(text).toContain(`- ${name}`)
      for (const split of ['order.channel', 'customer.region', 'customer.country']) expect(check(`SELECT ${split}, ${name} FROM order JOIN customer GROUP BY 1`, over)).toMatchObject({ ok: true })
    }
  })

  test('rules about them only where there is one that somebody may ask', () => {
    expect(rulesFor(askable())).toContain('Numbers of the company may stand beside each other')
    const none = company()
    for (const id of Object.keys(none.objects)) none.objects[id] = { ...none.objects[id]!, questions: { ...none.objects[id]!.questions!, rows: [{ who: 'role:finance', all: true }] } }
    expect(rulesFor(askable(none))).not.toContain('made of several systems')
    // what stands in the rules is a query that the program takes
    const map = company()
    map.numbers['claims-per-order'] = number('claims-per-order', { title: 'Claims for each order', thing: 'customer', formula: 'claims / orders' })
    for (const query of ['SELECT region, claims_per_order, turnover FROM customer GROUP BY region', "SELECT turnover FILTER (WHERE during('this year')) AS now, turnover FILTER (WHERE during('last year')) AS before, 100 * (now - before) / before AS growth"]) {
      expect(wanted(query, askable(map)).length).toBe(2)
    }
    const text = rulesFor(askable(map)).replace(/\s+/g, ' ')
    for (const part of ['SELECT region, claims_per_order, turnover FROM customer GROUP BY region', "turnover FILTER (WHERE during('this year')) AS now, turnover FILTER (WHERE during('last year')) AS before, 100 * (now - before) / before AS growth"]) expect(text).toContain(part)
  })

  test('a number that the person may not have, so that it says so and looks for no other way', () => {
    const map = company()
    map.objects['letter'] = { ...map.objects['letter']!, questions: { ...map.objects['letter']!.questions!, rows: [{ who: 'role:finance', all: true }] } }
    const text = tellTables(askable(map), ['claims']).text
    expect(text).toContain('so that there is none for them: claims_per_thousand (Claims for each 1,000 orders). Say so when they ask for one')
    expect(text).not.toContain('1000 * claims')
  })

  test('one of a thing that cannot be asked here still stands there', () => {
    const over = askable()
    const none: Askable = { ...over, overThings: { ...over.overThings!, numbers: over.overThings!.numbers.map((one) => ({ ...one, table: null })) } }
    expect(tellTables(none, ['claims']).text).toContain('- claims: Claims. It is count().')
  })

  test('a word that is a number of several systems and a column, so that the person is asked back', () => {
    const map = company()
    map.numbers['shipping-all'] = number('shipping-all', { title: 'Shipping', thing: 'order', formula: 'sum(shipping)', unit: 'EUR' })
    expect(tellTables(askable(map), ['How much shipping was it?']).text).toContain('- "shipping": the number shipping_all (Shipping) or the column order.shipping (shipping)')
  })

  test('an example with such a number, and the example that a question follows', () => {
    const map = company()
    const examples = { 'by-region': { id: 'by-region', title: 'Claims by region', question: 'Where do most claims come from?', query: "SELECT region, claims_per_thousand FROM customer WHERE during('last month') GROUP BY region ORDER BY claims_per_thousand DESC" } }
    const over: Askable = { ...askable(map), examples: Object.values(examples).map((one) => ({ ...one, also: [] })) }
    expect(tellTables(over, ['Where do the most claims come from?']).examples).toEqual(['by-region'])
    const follows = (query: string) => exampleOf(over, asked(query, over), TODAY)
    expect(follows("SELECT region, claims_per_thousand FROM customer WHERE during('2025') GROUP BY region ORDER BY claims_per_thousand DESC")).toBe('by-region')
    expect(follows('SELECT region, claims_per_thousand FROM customer GROUP BY region ORDER BY claims_per_thousand DESC')).toBeNull()
  })
})
