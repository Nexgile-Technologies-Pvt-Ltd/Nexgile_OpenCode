import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { askableOf, checkQuestion, rowsFor } from '../index.ts'
import { COUNTED_MORE } from '../usual.ts'
import { asked, ASKABLE, FIGURES, read, refused, said, TABLES, TODAY } from './world.ts'

const where = (text: string, today = TODAY) => read(asked(`select count(*) from order where ${text}`, ASKABLE, today).where)
const columns = (text: string) => asked(text).columns.map(({ title, kind, unit, how }) => [title, kind, unit, how])
const formulas = (text: string) => asked(text).columns.map(({ from }) => ('formula' in from ? read(from.formula) : `key ${from.key}`))

test('a column that groups brings what people call each of its values, and no word for several of them', () => {
  const of = (query: string, map = ASKABLE) => asked(query, map).columns.map(({ words }) => words)
  expect(of('select region, count(*) from order group by region')).toEqual([{ DE: 'Germany', AT: 'Austria', CH: 'Switzerland', FR: 'France', IT: 'Italy', NL: 'the Netherlands' }, undefined])
  expect(of('select state, count(*) from order group by state')).toEqual([undefined, undefined])
  const { order } = FIGURES.objects
  const value_words = [{ word: 'Austria', values: ['AT'] }, { word: 'The Alps', values: ['AT'] }, { word: 'Nobody', values: ['__proto__'] }]
  const own = askableOf({ ...FIGURES, objects: { ...FIGURES.objects, order: { ...order!, fields: { ...order!.fields, region: { ...order!.fields.region!, value_words } } } } } as typeof FIGURES, TABLES, TODAY)
  const [words] = of('select region, count(*) from order group by region', own)
  expect(Object.entries(words!).sort()).toEqual([['AT', 'Austria'], ['__proto__', 'Nobody']])
})

describe('what may be asked', () => {
  test('is approved and valid on this day, and has "questions"', () => {
    expect(ASKABLE.tables.map(({ name }) => name)).toEqual(['order', 'order_line', 'customer', 'product', 'invoice', 'complaint'])
    expect(ASKABLE.links.length).toBe(6)
    expect(ASKABLE.numbers.map(({ name, unit, day }) => [name, unit, day]).sort()).toEqual([['average_order', 'EUR', 'order_day'], ['days_to_answer', 'days', 'closed'], ['new_customers', 'customers', 'since'], ['orders_on_time', '%', 'shipped_day'], ['pieces_sold', 'pieces', null], ['turnover', 'EUR', 'order_day']])
    const { order } = FIGURES.objects
    const names = (change: object) => askableOf({ ...FIGURES, objects: { ...FIGURES.objects, order: { ...order!, ...change } } }, TABLES, TODAY)
    for (const change of [{ state: 'draft' }, { valid: { from: '2027-07-01', until: null } }, { valid: { from: '2026-01-01', until: '2027-05-31' } }, { questions: undefined }, { table: undefined }]) {
      const { tables, links, numbers } = names(change)
      expect([change, tables.length, links.length, numbers.map(({ name }) => name).includes('turnover')]).toEqual([change, 5, 3, false])
    }
    expect(askableOf(FIGURES, ['order', 'order', 'nothing', 'constructor', '__proto__'], TODAY).tables.length).toBe(1)
    const draft = askableOf({ ...FIGURES, numbers: { turnover: { ...FIGURES.numbers.turnover!, state: 'draft' } }, links: {} }, TABLES, TODAY)
    expect([draft.numbers, draft.links]).toEqual([[], []])
    // a formula that nobody can work out is no number
    expect(askableOf({ ...FIGURES, numbers: { turnover: { ...FIGURES.numbers.turnover!, formula: 'sum(net)' } } }, TABLES, TODAY).numbers).toEqual([])
  })

  test('whoever knows more than the day says which entries are in use', () => {
    const own = askableOf(FIGURES, TABLES, (part, id) => `${part}/${id}` !== 'numbers/turnover' && part !== 'links' && id !== 'invoice')
    expect([own.links, own.tables.some(({ id }) => id === 'invoice'), own.numbers.some(({ id }) => id === 'turnover')]).toEqual([[], false, false])
    expect([own.tables.some(({ id }) => id === 'order'), own.numbers.length > 0]).toEqual([true, true])
  })

  test('today is the day by the clock of the first table, or by that of the company', () => {
    const zones: Array<string | null> = []
    const today = (zone: string | null) => { zones.push(zone); return zone === 'Asia/Tokyo' ? '2027-01-01' : '2026-12-31' }
    const { order } = FIGURES.objects
    const world = (time_zone?: string) => askableOf({ ...FIGURES, objects: { ...FIGURES.objects, order: { ...order!, questions: { ...order!.questions!, time_zone } } } } as typeof FIGURES, TABLES, TODAY)
    const asked = (time_zone?: string) => {
      const found = checkQuestion("select count(*) from order where during(order_day, 'last month')", world(time_zone), { today, limit: 10 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      return [found.question.today, found.question.used.periods.map(({ from, to }) => [from, to])]
    }
    expect(asked('Asia/Tokyo')).toEqual(['2027-01-01', [['2026-12-01', '2026-12-31']]])
    expect(asked()).toEqual(['2026-12-31', [['2026-11-01', '2026-11-30']]])
    expect([...new Set(zones)]).toEqual(['Asia/Tokyo', null])
  })

  test('the rows of a person are those of all their roles together, and of none when no role is named', () => {
    const { order, invoice } = FIGURES.objects
    expect(read(rowsFor(order!, ['sales-de'])!.where)).toBe('(region == "DE")')
    expect(read(rowsFor(order!, ['sales-de', 'sales-person', 'other'])!.where)).toBe('((region == "DE") or (sales_person == person.email))')
    expect(rowsFor(order!, ['sales-de', 'finance-lead'])).toEqual({ where: null })
    expect([rowsFor(order!, []), rowsFor(order!, ['Sales-DE']), rowsFor(invoice!, ['sales-de'])]).toEqual([null, null, null])
    const broken = { ...order!, questions: { ...order!.questions!, rows: [{ who: 'role:sales-de', where: 'region == ' }, { who: 'role:x', where: 'county == "DE"' }] } }
    expect([rowsFor(broken, ['sales-de']), rowsFor(broken, ['x', 'sales-de'])]).toEqual([null, null])
  })

  test('of whom only some rows are for the person, that is said, with the rule, and of nothing else', () => {
    const asks = (roles: string[], query: string, objects = FIGURES.objects) => {
      const found = checkQuestion(query, askableOf({ ...FIGURES, objects }, TABLES, TODAY, roles), { today: TODAY, limit: 100 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      return { partly: found.question.used.partly, notes: found.question.notes }
    }
    const all = "select count(*) from order where state <> 'cancelled'"
    expect(asks(['sales-de'], all)).toEqual({
      partly: ['order'], notes: ['The person who asks may see only some rows of "Orders": those with region == "DE". This answer is about those rows alone. Say so in a few words, so that nobody takes it for all of "Orders".'],
    })
    expect(asks(['sales-de', 'sales-at'], 'select count(*) from order').notes[0]).toContain('those with (region == "DE") or (region == "AT"). This')
    for (const roles of [['finance-lead'], ['sales-de', 'finance-lead']]) expect(asks(roles, all)).toEqual({ partly: [], notes: [] })
    // a table with all of its rows beside it, and the same table twice
    expect(asks(['sales-de'], 'select count(*) from order o join customer c on o.customer = c.customer_no').partly).toEqual(['order'])
    // agents never hear of such a column, and nobody reads a rule as long as a page
    const { order } = FIGURES.objects
    const told = (rows: string, fields = order!.fields) => asks(['sales-de'], 'select count(*) from order', { ...FIGURES.objects, order: { ...order!, fields, questions: { ...order!.questions!, rows: [{ who: 'role:sales-de', where: rows }] } } }).notes
    const closed = { ...order!.fields, region: { ...order!.fields.region!, agents_may: [] } }
    for (const [note] of [asks(['sales-de', 'sales-person'], 'select count(*) from order').notes, told('region == "DE"', closed), told(Array.from({ length: 40 }, (_, at) => `region == "R${at}"`).join(' or '))]) {
      expect(note).toStartWith('The person who asks may see only some rows of "Orders". This answer is about those rows alone.')
      expect(note).not.toMatch(/region|sales_person/)
    }
  })

  test('a table without a row for the person is refused, wherever it stands', () => {
    const own = askableOf(FIGURES, TABLES, TODAY, ['sales-de'])
    for (const query of ['select count(*) from invoice', 'select pieces_sold', 'select c.name, count(*) from customer c join invoice i on i.customer = c.customer_no group by c.name', 'select o.region from order o left join complaint k on k.about_no = o.order_no']) expect(said(query, own)[0]).toMatch(/^no_rows: The person who asks may see no row of "(invoice|order_line|complaint)"\. Say so/)
    expect(said('select turnover', own)).toEqual([])
  })
})

describe('names', () => {
  test('of tables, columns and numbers, also in the words of people and with any capitals', () => {
    for (const query of ['select region from order', 'select region from Orders', 'select region from "sales orders"', 'select Country from sales_orders', 'select o.market from ORDER o', 'select order.region from order', 'select orders.region from order', 'select "Region" from order']) {
      const question = asked(query)
      expect([query, question.tables.map(({ id }) => id), question.keys]).toEqual([query, ['order'], [{ kind: 'field', field: 't0.region' }]])
    }
    for (const query of ['select turnover', 'select sales', 'select revenue from order', 'select measure(turnover) from order', 'select turnover() from order', 'select "Turnover" from order']) expect([query, asked(query).used.numbers]).toEqual([query, ['turnover']])
  })

  test('that nobody knows are said with the nearest one and with those that there are', () => {
    expect(said('select region from ordr')).toEqual(['unknown_table: There is no table "ordr". Did you mean order? The tables are order, order_line, customer, product, invoice, complaint.'])
    expect(said('select regoin from order')).toEqual(['unknown_field: There is no column "regoin" in order. Did you mean region? order has order_no, order_day, customer, region, net_amount, state, promised_day, shipped_day.'])
    expect(said('select segment from order')[0]).toStartWith('unknown_field: There is no column "segment" in order. There is customer.segment. Write it with its table, such as customer.segment, everywhere in the query. The tables between are brought along. order has ')
    expect(said('select x.region from order o')).toEqual(['unknown_table: "x" is no table of this query. It has o.'])
    // the name that the database has for a column is no name here
    expect(said('select ctry_cd from order')[0]).toStartWith('unknown_field: There is no column "ctry_cd" in order.')
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) for (const query of [`select ${name} from order`, `select region from ${name}`, `select ${name}() from order`, `select ${name}.region from order`]) expect([query, refused(query).length]).toEqual([query, 1])
  })

  test('that can be two things are a question back', () => {
    expect(said('select name from order_line l join product p on l.product = p.product_no join order o on l.order_no = o.order_no join customer c on o.customer = c.customer_no')[0]).toBe('two_meanings: "name" can be p.name or c.name. Write the table in front of it.')
    expect(said('select region from order join order on true')[0]).toStartWith('two_meanings: Two tables are called "order" here.')
  })

  test('a number of the company inside of a sum or a condition is named as one, so that the next query has it alone', () => {
    const words = (name: string) => `not_allowed: "${name}" is a number of the company and no column: it is worked out over the rows already. Write it alone, as in SELECT ${name} FROM order, and never inside of sum() or another function. It is worked out for each line of GROUP BY, as in GROUP BY name HAVING ${name} > 1000. A condition over it stands in HAVING.`
    expect(said('select avg(turnover) from order')).toEqual([words('turnover')])
    expect(said('select region from order where turnover > 100')).toEqual([words('turnover')])
    expect(said('select region, turnover from order group by region having turnover > 100')).toEqual([])
    // of a column that is in no table nothing else is said than before
    expect(said('select sum(turnovr) from order')[0]).toStartWith('unknown_field: There is no column "turnovr" in order.')
  })

  test('a number of the company where the day should stand is told to be left out, because it has one', () => {
    const own = (written: string) => `not_allowed: "turnover" is a number of the company and no day. It goes by a day of its own: write during(${written}), and leave its name out.`
    expect(said("select region, turnover from order where during(turnover, '2026') group by region")).toEqual([own("'2026'")])
    expect(said("select region, o.turnover from order o where during(o.turnover, 'it''s') group by region")[0]).toBe(own("'it''s'"))
    expect(said('select turnover from order where during(turnover)')[0]).toBe(own("'last month'"))
    const noDay = { ...ASKABLE, numbers: ASKABLE.numbers.map((one) => ({ ...one, ...(one.id === 'turnover' && { day: null }) })) }
    expect(said("select turnover from order where during(turnover, '2026')", noDay)[0]).toStartWith('not_allowed: "turnover" is a number of the company and no day. Say which column holds the day: during(order.')
    // one that belongs to another table is nothing of this one, and a column stays a column
    expect(said("select count(*) from order o join customer c on c.customer_no = o.customer where during(c.turnover, '2026')")[0]).toStartWith('unknown_field: There is no column "turnover" in c.')
    expect(said("select turnover from order where during(order_day, '2026')")).toEqual([])
    const sameName = { ...ASKABLE, numbers: ASKABLE.numbers.map((one) => ({ ...one, ...(one.id === 'turnover' && { name: 'order_day' }) })) }
    expect(said("select count(*) from order where during(order_day, '2026')", sameName)).toEqual([])
    expect(said('select count(*) from order o where o.turnover > 5')[0]).toStartWith('not_allowed: "turnover" is a number of the company and no column')
  })

  test('where only the lines are counted, a line may stand for what may be shown and not grouped', () => {
    const query = "select customer_no from customer where city = 'Bonn' group by customer_no"
    const of = (text: string, isCounted: boolean) => { const found = checkQuestion(text, ASKABLE, { today: TODAY, limit: 10, isCounted }); return found.ok ? [] : found.problems.map(({ message }) => message.split('.')[0]!) }
    expect([of(query, true), of(query, false)]).toEqual([[], ['Nothing may be grouped by "customer_no"']])
    // what nobody may touch stays closed, and what may only join two tables: a line for each of them would show them all
    expect(of('select count(*) from order group by bank_account', true)).toEqual(['No question may touch "bank_account", in no form'])
    const closed = { ...ASKABLE, tables: ASKABLE.tables.map((one) => (one.id === 'customer' ? { ...one, fields: { ...one.fields, customer_no: { ...one.fields['customer_no']!, agents_may: ['join' as const] } } } : one)) }
    const found = checkQuestion(query, closed, { today: TODAY, limit: 10, isCounted: true })
    expect(found.ok).toBe(false)
  })

  test('all mistakes of a query are said at once, and at most five', () => {
    expect(said("select regoin, sum(region) from order where state = 'closed' and order_day > 'soon'").map((one) => one.split(':')[0])).toEqual(['never_equal', 'bad_date', 'unknown_field', 'wrong_type'])
    expect(refused(`select ${['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => `${name}_x`).join(', ')} from order`).length).toBe(5)
  })
})

describe('what agents may do with a column', () => {
  test('nothing touches one that is "never", in no form', () => {
    for (const query of ['select bank_account from order', 'select "Bank account" b from order', 'select count(*) from order where bank_account is null', 'select region from order order by bank_account', 'select count(distinct bank_account) from order', 'select contact from customer', "select region from order where lower(sales_person) = 'x'", 'select o.region from order o join customer c on o.sales_person = c.contact']) expect([query, said(query)[0]?.slice(0, 32)]).toEqual([query, 'not_allowed: No question may tou'])
  })

  test('a price has an average, and no sum', () => {
    const [product, line] = [FIGURES.objects.product!, FIGURES.objects['order-line'] ?? FIGURES.objects.order_line!]
    const rated = (agents_may: unknown, more: object = {}) => askableOf({ ...FIGURES, objects: { ...FIGURES.objects, product: { ...product, fields: { ...product.fields, rating: { type: 'integer', title: 'Rating', column: 'rating', agents_may, ...more } } } } } as typeof FIGURES, TABLES, TODAY)
    const ofRating = (how: string, may: unknown) => said(`select product.group, ${how}(rating) from product group by product.group`, rated(may))
    for (const may of [['show'], ['add_up'], ['show', 'add_up'], ['show', 'group']]) expect([may, ofRating('avg', may)]).toEqual([may, []])
    // whoever may not see the single values does not see their average, and no sentence offers it
    expect(ofRating('avg', ['group'])).toEqual(['not_allowed: "rating" may not be added up: a sum of it means nothing. It may only group the rows.'])
    expect(ofRating('sum', ['group'])).toEqual(['not_allowed: "rating" may not be added up: a sum of it means nothing. It may only group the rows.'])
    expect(ofRating('sum', ['show', 'group'])).toEqual(['not_allowed: "rating" may not be added up: a sum of it means nothing. It may only be shown and group the rows. It has an average: avg(rating).'])
    expect(ofRating('avg', 'never')[0]).toStartWith('not_allowed:')
    expect(ofRating('avg', undefined)[0]).toStartWith('not_allowed:')
    // the number of a line, or one that leads to another table, is no amount
    const numbered = askableOf({ ...FIGURES, objects: { ...FIGURES.objects, [line.id]: { ...line, fields: { ...line.fields, line_no: { ...line.fields.line_no!, type: 'integer', agents_may: ['show'] } } } } } as typeof FIGURES, TABLES, TODAY)
    expect(said('select avg(line_no) from order_line', numbered)).toEqual(['not_allowed: There is no average of "line_no": it only says which row that is.'])
    const order = FIGURES.objects.order!
    const leading = (...agents_may: string[]) => askableOf({ ...FIGURES, objects: { ...FIGURES.objects, order: { ...order, fields: { ...order.fields, customer: { type: 'integer', column: 'cust', agents_may } } } } } as unknown as typeof FIGURES, TABLES, TODAY)
    expect(said('select avg(customer) from order', leading('show', 'join'))).toEqual(['not_allowed: There is no average of "customer": it only says which row that is.'])
    expect(said('select sum(customer) from order', leading('show', 'join'))[0]).toEndWith('It may only be shown and join two tables.')
    expect(said('select avg(customer) from order', leading('show', 'join', 'add_up'))).toEqual([])
    // an average in two currencies is none, and neither is that of a price that stands there once for each of its lines
    expect(said('select avg(list_price) from product')).toEqual([])
    expect(said('select avg(rating) from product', rated(['show'], { type: 'string', format: 'decimal', currency_field: 'group' }))[0]).toStartWith('wrong_currency:')
    expect(said('select avg(product.list_price) from order_line join product on order_line.product = product.product_no')[0]).toStartWith('counted_twice:')
  })

  test('it is shown, grouped, added up and joined only when its table says so', () => {
    expect(said('select product_no, count(*) from product group by product_no')).toEqual(['not_allowed: Nothing may be grouped by "product_no". It may only be shown and join two tables. Group by another column of it: product.name, product.group.'])
    expect(said('select o.customer, turnover from order o group by o.customer')).toEqual([
      'not_allowed: Nothing may be grouped by "customer". It may only be shown and join two tables. Write JOIN customer ON o.customer = customer.customer_no, and group by customer.name, customer.segment, customer.city, customer.since, customer.blocked.',
    ])
    // what the message says can be written
    expect(said('select customer.name, turnover from order o join customer on o.customer = customer.customer_no group by customer.name')).toEqual([])
    expect(said('select sum(list_price) from product')).toEqual(['not_allowed: "list_price" may not be added up: a sum of it means nothing. It may only be shown. It has an average: avg(list_price).'])
    // a limit or a price beside what is added up: the same in all rows of a group
    expect(said('select list_price, count(*) from product group by list_price')[0]).toBe('not_allowed: Nothing may be grouped by "list_price". It may only be shown. Leave it out of GROUP BY. When all rows of a group have the same one, write max(product.list_price), also in HAVING.')
    expect(said('select min(list_price), max(list_price), count(distinct product_no) from product')).toEqual([])
    // whoever may see each day may see how many there are in a month, and not when it is the day of a person
    const sinceWith = (rights: Record<string, unknown>) => askableOf({ ...FIGURES, objects: { ...FIGURES.objects, customer: { ...FIGURES.objects.customer!, fields: { ...FIGURES.objects.customer!.fields, since: { type: 'string' as const, format: 'date' as const, ...rights } } } } } as typeof FIGURES, TABLES, TODAY)
    const byQuarter = "select date_trunc('quarter', since) as q, count(*) from customer group by 1"
    expect([said(byQuarter, sinceWith({ agents_may: ['show'] })), said('select weekday(since), count(*) from customer group by 1', sinceWith({ agents_may: ['show'] }))]).toEqual([[], []])
    expect(said('select since, count(*) from customer group by since', sinceWith({ agents_may: ['show'] }))).toEqual(['not_allowed: Nothing may be grouped by "since". It may only be shown. A line for each month of it is possible: GROUP BY date_trunc(\'month\', customer.since), also day, week, quarter and year.'])
    expect(said(byQuarter, sinceWith({ agents_may: ['show'], personal: true }))).toEqual(['not_allowed: Nothing may be grouped by "since". It may only be shown.'])
    expect(said(byQuarter, sinceWith({ agents_may: ['join'] }))[0]).toStartWith('not_allowed: Nothing may be grouped by "since".')
    const quiet = { ...FIGURES, objects: { ...FIGURES.objects, customer: { ...FIGURES.objects.customer!, fields: { ...FIGURES.objects.customer!.fields, customer_no: { type: 'string' as const, column: 'cust_id', agents_may: ['show' as const] }, city: { type: 'string' as const, column: 'ort01' } } } } }
    const own = askableOf(quiet, TABLES, TODAY)
    expect(said('select o.region from order o join customer c on o.customer = c.customer_no', own)[0]).toBe('not_allowed: Tables may not be brought together by c.customer_no: its table does not say "join" for it.')
    // nobody has said anything about it, so it is never used
    expect(said('select city from customer', own)[0]).toStartWith('not_allowed:')
  })

  test('* stands for nothing but the rows of count', () => {
    for (const query of ['select * from order', 'select o.* from order o', 'select region, * from order', 'select sum(*) from order', 'select count(distinct *) from order']) expect([query, refused(query).length > 0]).toEqual([query, true])
    expect(formulas('select count(*), count(1) from order')).toEqual(['count()', 'count()'])
  })
})

describe('from one time to another one', () => {
  test('in the ways in which each database writes it', () => {
    for (const [query, wanted] of [
      ['avg(minutes_between(opened, closed))', 'average(minutes_between(t0.opened, t0.closed))'], ['avg(hours_between(opened, closed))', 'average((minutes_between(t0.opened, t0.closed) / 60))'],
      ["sum(datediff('minute', opened, closed))", 'sum(minutes_between(t0.opened, t0.closed))'], ['sum(datediff(mi, opened, closed))', 'sum(minutes_between(t0.opened, t0.closed))'], ['sum(timestampdiff(minute, opened, closed))', 'sum(minutes_between(t0.opened, t0.closed))'],
      ['sum(date_diff(closed, opened, minute))', 'sum(minutes_between(t0.opened, t0.closed))'],
    ] as const) expect([query, formulas(`select ${query} from complaint`)]).toEqual([query, [wanted]])
  })
  test('needs two columns with a time', () => {
    expect(said("select avg(hours_between(opened, '2026-01-01')) from complaint")[0]).toContain('a column with a time has to stand here')
    expect(said('select avg(hours_between(order_day, shipped_day)) from order')[0]).toContain('"shipped_day" holds no time')
    expect(said("select avg(datediff('hour', opened, closed)) from complaint")[0]).toContain('hours_between(first_time, last_time)')
    expect(said('select avg(minutes_between(opened, closed, 3)) from complaint')[0]).toContain('Write minutes_between(first_time, last_time).')
  })
})

describe('conditions', () => {
  test('are trees of the language of the map', () => {
    for (const [text, wanted] of [
      ["region = 'DE'", '(t0.region == "DE")'], ["region != 'DE'", '(t0.region != "DE")'], ["region in ('DE', 'AT')", '((t0.region == "DE") or (t0.region == "AT"))'], ["region not in ('DE')", 'not (t0.region == "DE")'], ["'DE' = region", '(t0.region == "DE")'], ['100 < net_amount', '(t0.net_amount > 100)'],
      ['net_amount between 1 and 2.5', '((t0.net_amount >= 1) and (t0.net_amount <= 2.5))'], ['net_amount * 1.19 > 100', '((t0.net_amount * 1.19) > 100)'], ["net_amount > '100.50'", '(t0.net_amount > 100.50)'], ['shipped_day is null', 'is_missing(t0.shipped_day)'], ["region = ''", 'is_missing(t0.region)'],
      ['shipped_day <= promised_day', '(t0.shipped_day <= t0.promised_day)'], ['shipped_day - order_day > 3', '(days_between(t0.order_day, t0.shipped_day) > 3)'], ["datediff(day, order_day, shipped_day) > 3", '(days_between(t0.order_day, t0.shipped_day) > 3)'], ["datediff(shipped_day, order_day) > 3", '(days_between(t0.order_day, t0.shipped_day) > 3)'],
      ["days_between(order_day, '2026-12-31') > 30", '(days_between(t0.order_day, 2026-12-31) > 30)'], ["days_between('2026-12-01', shipped_day) > 3", '(days_between(2026-12-01, t0.shipped_day) > 3)'],
      ['net_amount / nullif(net_amount, 0) = 1', '((t0.net_amount / t0.net_amount) == 1)'], ['1 = 1', 'true'], ["'a' = 'b'", 'false'], ['not (true and false)', 'not (true and false)'],
    ] as const) expect([text, where(text)]).toEqual([text, wanted])
  })

  test('take the words of people for the values that they stand for, and refuse a value that a column never has', () => {
    expect(where("region = 'DACH'")).toBe('one_of(t0.region, "DE", "AT", "CH")')
    expect(where("region <> 'dach'")).toBe('not one_of(t0.region, "DE", "AT", "CH")')
    expect([where("region = 'de'"), where("region = 'Germany'"), where("region = 'XX'")]).toEqual(['(t0.region == "DE")', '(t0.region == "DE")', '(t0.region == "XX")'])
    expect(where("state = 'Open'")).toBe('(t0.state == "open")')
    expect(said("select count(*) from order where state = 'closed'")).toEqual(['never_equal: "state" never has this value. It has open, shipped, cancelled.'])
    expect(said("select count(*) from customer where segment = 'vip'")).toEqual(['never_equal: "segment" never has this value. It has key, trade, web, and people also say key accounts.'])
  })

  test('look for parts of a text without a look at its capitals', () => {
    const name = (text: string) => read(asked(`select count(*) from customer where ${text}`).where)
    expect([name("name like 'Al%'"), name("name like '%GmbH%'"), name("name not like '%a%'"), name("name ilike 'alder tools'"), name("lower(name) = 'alder tools'"), name("contains(name, '100%')"), name("name like '%'")]).toEqual(['begins_word(t0.name, "Al")', 'holds_word(t0.name, "GmbH")', 'not holds_word(t0.name, "a")', 'same_word(t0.name, "alder tools")', 'same_word(t0.name, "alder tools")', 'holds_word(t0.name, "100%")', 'not is_missing(t0.name)'])
    expect(said("select name from customer where name like '%tools'")).toEqual(["bad_pattern: An end cannot be asked for alone. Write '%tools%' for a part."])
    expect(said("select name from customer where name like 'a_b'")[0]).toStartWith('bad_pattern: LIKE knows a beginning')
    expect(said("select name from customer where since like '2026%'")).toEqual(['wrong_type: Only a text has a beginning and parts.'])
  })

  test('a column and what stands beside it are of one kind', () => {
    for (const text of ['region > \'A\'', 'net_amount = \'a lot\'', 'order_day = 5', 'region = order_day', 'net_amount = order_day', 'region = null', "order_day = 'last month'", "order_day = '2026-02-30'", "order_day > '2026-01-01 14:30'", 'net_amount', 'count(*) > 5', 'net_amount * net_amount > 5', 'region + 1 = 2']) expect([text, refused(`select count(*) from order where ${text}`).length]).toEqual([text, 1])
  })

  test('days in the words of people begin and end as the calendar says', () => {
    expect(where("during(order_day, 'last month')")).toBe('((t0.order_day >= 2027-05-01) and (t0.order_day <= 2027-05-31))')
    expect(where("during(order_day, 'last month')", '2027-01-01')).toBe('((t0.order_day >= 2026-12-01) and (t0.order_day <= 2026-12-31))')
    expect(where("during(order_day, 'today')")).toBe('(t0.order_day == 2027-06-01)')
    expect(where("during(order_day, '2026-01', '2025-01')")).toBe('(((t0.order_day >= 2026-01-01) and (t0.order_day <= 2026-01-31)) or ((t0.order_day >= 2025-01-01) and (t0.order_day <= 2025-01-31)))')
    expect(where('year(order_day) = 2026')).toBe('((t0.order_day >= 2026-01-01) and (t0.order_day <= 2026-12-31))')
    expect(where("date_trunc('month', order_day) = '2026-02-01'")).toBe('((t0.order_day >= 2026-02-01) and (t0.order_day <= 2026-02-28))')
    expect(where("date_trunc('quarter', order_day) > '2026-01-01'")).toBe('(t0.order_day > 2026-03-31)')
    expect(where("order_day >= date_trunc('month', current_date) - interval '1 month' and order_day < date_trunc('month', now())")).toBe('((t0.order_day >= 2027-05-01) and (t0.order_day < 2027-06-01))')
    for (const day of ["current_date - 7", "dateadd(day, -7, getdate())", "date_sub(curdate(), interval 7 day)", "date_add(current_date, interval '-7' day)", "date '2027-05-25'", 'date(2027, 5, 25)', "current_date - interval '1 week'", "today() - 7"]) expect([day, where(`order_day >= ${day}`)]).toEqual([day, '(t0.order_day >= 2027-05-25)'])
    // the words of days stand where a day stands, when they are one day
    for (const day of ["'today'", "during('today')", "during('2027-06-01')", "date('today')"]) expect([day, where(`order_day >= ${day}`)]).toEqual([day, '(t0.order_day >= 2027-06-01)'])
    expect(where("order_day < 'yesterday'")).toBe('(t0.order_day < 2027-05-31)')
    expect(said("select count(*) from order where order_day >= during('this month')")).toEqual(["bad_date: These are no day, or several of them. Write the one that is meant: today(), or '2027-06-01'."])
    expect(said('select count(*) from order where order_day >= today')[0]).toContain('There is no column "today" in order. The day of today is today().')
    expect(said("select count(*) from order where during(order_day, 'Q3')")[0]).toStartWith('bad_date: Nobody knows which days "Q3" are. There are \'today\'')
    expect(said("select count(*) from order where date_trunc('month', order_day) = '2026-02-05'")).toEqual(['wrong_type: The first day of a month has to stand beside this.'])
    // yes and no are compared as people write them
    for (const [yes, no] of [['true', 'false'], ["'yes'", "'No'"], ['1', '0'], ["'TRUE'", "'false'"]]) expect([read(asked(`select count(*) from customer where blocked = ${yes}`).where), read(asked(`select count(*) from customer where blocked = ${no}`).where)]).toEqual(['t0.blocked', 'not t0.blocked'])
    for (const odd of ["'perhaps'", '2', "''"]) expect(said(`select count(*) from customer where blocked = ${odd}`)).toEqual(['wrong_type: This column says yes or no. Compare it with TRUE or FALSE.'])
    // without a column it is the day of the number that is asked for
    expect(read(asked("select turnover where during('yesterday')").where)).toBe('((t0.order_day == 2027-05-31) and (t0.state != "cancelled"))')
    // and where rows are counted without one, the day by which all numbers of that table go. When they have several, or there are two tables, nobody knows which one is meant
    const days = new Set(ASKABLE.numbers.flatMap(({ table, day }) => (table === 'order' ? [day] : [])))
    expect(days.size).toBeGreaterThan(1)
    expect(said("select count(*) from order o where during('yesterday')")).toEqual([`wrong_arguments: Say which column holds the day: ${[...days].filter((day) => day !== null).map((day) => `during(o.${day}, 'yesterday')`).join(' or ')}.`])
    const oneDay = { ...ASKABLE, numbers: ASKABLE.numbers.filter(({ table, day }) => table !== 'order' || day === 'order_day') }
    expect(read(asked("select count(*) from order where during('yesterday')", oneDay).where)).toBe('(t0.order_day == 2027-05-31)')
    expect(said("select count(*) from order o join customer c on c.customer_no = o.customer where during('yesterday')", oneDay)[0]).toStartWith("wrong_arguments: Say which column holds the day: during(o.order_day, 'yesterday')")
    expect(said("select count(*) from product where during('it''s')", { ...ASKABLE, numbers: [] })).toEqual(["wrong_arguments: Say which column holds the day: during(order_day, 'it''s')."])
    expect(asked("select turnover where during('last month')").used.periods).toEqual([{ words: 'last month', field: 't0.order_day', from: '2027-05-01', to: '2027-05-31' }])
  })
})

describe('numbers', () => {
  test('with the name of a column are a question back, wherever the name stands, and never the end of the check', () => {
    const map = { ...FIGURES, numbers: { ...FIGURES.numbers, net_amount: { ...FIGURES.numbers.turnover!, id: 'net_amount', title: 'Net' } } } as typeof FIGURES
    const own = askableOf(map, TABLES, TODAY)
    const SAYS = '"net_amount" is a column and a number of the company. Write net_amount() for the number, or the table in front of the column.'
    for (const query of ['select net_amount from order', 'select distinct net_amount from order', 'select net_amount + 1 from order', 'select region from order order by net_amount']) {
      const checked = checkQuestion(query, own, { today: TODAY, limit: 5 })
      expect([query, checked.ok ? [] : checked.problems.map(({ message }) => message)]).toEqual([query, [SAYS]])
    }
    for (const query of ['select net_amount() from order', 'select order.net_amount from order', 'select sum(net_amount) from order', 'select count(*) from order where net_amount > 5']) expect([query, checkQuestion(query, own, { today: TODAY, limit: 5 }).ok]).toEqual([query, true])
  })
  test('with the name of a column are the number where the column cannot stand, and the column where the number cannot', () => {
    const map = { ...FIGURES, numbers: { ...FIGURES.numbers, net_amount: { ...FIGURES.numbers.turnover!, id: 'net_amount', title: 'Net' }, region: { ...FIGURES.numbers.turnover!, id: 'region', title: 'By region' } } } as typeof FIGURES
    const own = askableOf(map, TABLES, TODAY)
    const plain = (query: string): unknown => { const checked = checkQuestion(query, own, { today: TODAY, limit: 5 }); return checked.ok ? JSON.parse(JSON.stringify(checked.question, (key, value: unknown) => (key === 'from' || key === 'to' || key === 'question' ? undefined : value))) : checked.problems }
    for (const [query, same] of [
      // in no group: a column would have another value in each row of it
      ['select region, net_amount from order group by region', 'select region, net_amount() from order group by region'],
      ['select region, count(*) from order group by region order by net_amount', 'select region, count(*) from order group by region order by net_amount()'],
      ['select region, count(*) from order group by region having net_amount > 5', 'select region, count(*) from order group by region having net_amount() > 5'],
      ['select region, net_amount / count(*) as each from order group by region', 'select region, net_amount() / count(*) as each from order group by region'],
      // in a group, and in a function over rows
      ['select region, count(*) from order group by region', 'select order.region, count(*) from order group by order.region'],
      ['select region, count(*) from order group by 1 order by region', 'select order.region, count(*) from order group by 1 order by order.region'],
      ["select region, avg(net_amount) from order where during(order_day, '2026') group by region", "select region, avg(order.net_amount) from order where during(order_day, '2026') group by region"],
      // behind AS stands something else, and ORDER BY means this
      ['select region, count(*) as net_amount from order group by region order by net_amount', 'select region, count(*) as net_amount from order group by region order by 2'],
    ] as const) { expect([query, plain(query)]).toEqual([query, plain(same)]); expect([query, Array.isArray(plain(query))]).toEqual([query, false]) }
    expect((plain('select region, net_amount from order group by region') as { used: { numbers: string[] } }).used.numbers).toEqual(['net_amount'])
    expect((plain('select region, count(*) from order group by region') as { used: { numbers: string[] } }).used.numbers).toEqual([])
  })
  test('of the company bring their formula and their condition with them', () => {
    const question = asked("select region, turnover from order where region <> 'DE' group by region")
    // it holds for the whole query, so it stands beside the condition of the rows
    expect(read(question.where)).toBe('((t0.region != "DE") and (t0.state != "cancelled"))')
    expect(question.columns.map(({ from }) => ('formula' in from ? read(from.formula) : from.key))).toEqual([0, 'sum(t0.net_amount)'])
    // beside another one it stands inside of its own function
    expect(formulas('select turnover, count(*) from order')).toEqual(['sum(t0.net_amount, (t0.state != "cancelled"))', 'count()'])
    expect(read(asked('select turnover, count(*) from order').where)).toBe('-')
    expect(formulas('select orders_on_time, turnover from order')).toEqual(['((100 * count(((t0.state == "shipped") and (t0.shipped_day <= t0.promised_day)))) / count((t0.state == "shipped")))', 'sum(t0.net_amount, (t0.state != "cancelled"))'])
    expect(columns('select turnover, orders_on_time from order')).toEqual([['Turnover', 'number', 'EUR', 'sum'], ['Orders on time', 'number', '%', null]])
  })

  test('are added up, counted and averaged with FILTER and CASE', () => {
    expect(formulas("select sum(net_amount) filter (where state = 'open'), sum(case when state = 'open' then net_amount else 0 end), sum(case when state = 'open' then net_amount end), count(*) filter (where state = 'open'), sum(case when state = 'open' then 1 else 0 end), count(case when state = 'open' then 1 end), countif(state = 'open') from order")).toEqual([
      ...Array.from({ length: 3 }, () => 'sum(t0.net_amount, (t0.state == "open"))'), ...Array.from({ length: 4 }, () => 'count((t0.state == "open"))'),
    ])
    expect(formulas('select count(shipped_day), count(distinct customer), avg(net_amount), sum(net_amount) / count(*) from order')).toEqual(['count(not is_missing(t0.shipped_day))', 'count_different(t0.customer)', 'average(t0.net_amount)', '(sum(t0.net_amount) / count())'])
    expect(columns('select sum(net_amount), avg(net_amount) as a, count(*), round(avg(net_amount), 0), max(order_day), sum(net_amount) / count(*) from order').map(([title, kind, unit, how]) => [title, kind, unit, how])).toEqual([['Net amount', 'number', 'EUR', 'sum'], ['a', 'number', 'EUR', 'average'], ['Orders', 'whole', null, 'count'], ['Net amount', 'number', 'EUR', 'average'], ['Order day', 'day', null, 'max'], [expect.any(String), 'number', 'EUR', null]])
    expect(asked('select round(avg(net_amount), 1) from order').columns[0]!.digits).toBe(1)
  })

  test('a share of everything is no share: nothing is divided by itself, and by another part of the rows it is', () => {
    const part = (region: string): string => `turnover filter (where region = '${region}')`
    for (const same of ['count(*) / count(*)', '100.0 * turnover / nullif(turnover, 0)', `100 * ${part('DE')} / ${part('DE')}`, '(2 * count(*)) * 50 / COUNT( * )']) expect(said(`select ${same} as x from order`)[0]).toStartWith('not_allowed: The same is divided by itself here')
    for (const other of [`100 * ${part('DE')} / turnover`, `100 * ${part('DE')} / ${part('AT')}`, 'turnover * 100 / 100', 'turnover / count(*)', `100 * (turnover - ${part('DE')}) / ${part('DE')}`]) expect([other, said(`select ${other} as x from order`)]).toEqual([other, []])
  })
  test('two currencies are never added up, and one is when the question names it', () => {
    expect(said('select c.name, sum(i.amount) from customer c join invoice i on i.customer = c.customer_no group by c.name')[0]).toContain("Write WHERE i.currency = 'EUR', or GROUP BY i.currency.")
    expect(said('select sum(amount) from invoice')[0]).toStartWith('wrong_currency: These amounts are in the currency that "currency" names in each row')
    expect(columns("select sum(amount) from invoice where currency = 'CHF'")).toEqual([['Invoice amount', 'number', 'CHF', 'sum']])
    // nobody may add the lines of this one up
    expect(columns('select currency, sum(amount) from invoice group by currency')[1]).toEqual(['Invoice amount', 'number', null, null])
    expect(said("select sum(amount) from invoice where currency in ('CHF', 'EUR')")[0]).toStartWith('wrong_currency:')
    expect(said("select sum(amount) from invoice where currency = 'CHF' or paid_day is null")[0]).toStartWith('wrong_currency:')
    expect(said('select count(*) from invoice where amount > 100')[0]).toStartWith('wrong_currency:')
  })

  test('one that the model wrote and that is a number of the company is said in a note', () => {
    expect(asked("select sum(net_amount) from order where state <> 'cancelled'").notes.join(' ')).toMatch(/turnover/i)
  })
})

describe('the first and the last day of many rows, in HAVING', () => {
  const first = (having: string, where = "state <> 'cancelled'") => `select region from order where ${where} group by region having ${having}`
  const having = (query: string): unknown => JSON.parse(JSON.stringify(asked(query).having, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value)))
  test('is compared with a day, in each way that SQL has for it', () => {
    // 2026-01-01 is so many days after the Monday from which they are counted
    expect(having(first("min(order_day) >= '2026-01-01'"))).toEqual({
      kind: 'compare', op: '>=', left: { kind: 'call', name: 'min', args: [{ kind: 'call', name: 'days_between', args: [{ kind: 'literal', type: 'date', value: '1900-01-01' }, { kind: 'reference', reference: { root: 'row', path: ['t0.order_day'] } }] }] },
      right: { kind: 'literal', type: 'whole', value: '46021' },
    })
    expect(Date.parse('1900-01-01') + 46_021 * 86_400_000).toBe(Date.parse('2026-01-01'))
    const between = having(first("min(order_day) between '2026-01-01' and '2026-12-31'"))
    for (const same of ["min(order_day) >= '2026-01-01' and min(order_day) <= '2026-12-31'", "during(min(order_day), '2026')"]) expect([same, having(first(same))]).toEqual([same, between])
    for (const good of ["'2026-01-01' <= min(order_day)", "max(order_day) < today() - 90", 'min(order_day) <> max(order_day)', "count(*) > 2 and not max(order_day) >= '2026-06-01'"]) expect([good, said(first(good))]).toEqual([good, []])
    expect(said("select region, min(order_day) as first from order group by region having first >= '2026-01-01'")).toEqual([])
  })
  test('a sum and a count of nothing are 0, and what has no value is nothing else', () => {
    for (const of of ['sum(net_amount)', 'count(*)', "sum(net_amount) FILTER (WHERE state = 'open')"]) expect([of, having(first(`${of} is null`)), having(first(`${of} is not null`))]).toEqual([of, having(first(`${of} = 0`)), having(first(`not ${of} = 0`))])
    for (const wrong of ['avg(net_amount) is null', 'max(order_day) is null', 'sum(net_amount) / count(*) is null', 'region is null']) expect([wrong, said(first(wrong))]).toEqual([wrong, [expect.stringContaining('HAVING needs a comparison')]])
  })
  test('and with nothing else', () => {
    for (const wrong of ['min(order_day) > 3', 'max(order_day) = count(*)']) expect([wrong, said(first(wrong))]).toEqual([wrong, ["not_allowed: A day is compared with a day here: HAVING min(order_day) >= '2026-01-01'."]])
    expect(said(first("count(*) > '2026-01-01'"))).toEqual(['wrong_type: A sum, a count or a number has to stand here.'])
    expect(said(first("during(count(*), '2026')"))).toHaveLength(1)
  })
  test('of rows of which WHERE has taken these days already says nothing: each group has it', () => {
    const empty = (having: string, where: string) => said(first(having, where)).map((one) => one.slice(0, 62))
    const says = (what: string) => [`not_allowed: ${what} looks only at the rows that WHERE leaves, and`.slice(0, 62)]
    for (const where of ["during(order_day, '2026')", "order_day >= '2026-01-01'", "order_day > '2025-12-31'", "order_day = '2026-03-01'", "state = 'open' and during(order_day, '2026-Q3')"]) {
      for (const having of ["min(order_day) >= '2026-01-01'", "min(order_day) > '2025-12-31'", "during(min(order_day), '2026')"]) expect([where, having, empty(having, where)]).toEqual([where, having, says('min(order_day)')])
    }
    expect(empty("max(order_day) <= '2026-12-31'", "order_day < '2027-01-01'")).toEqual(says('max(order_day)'))
    // the first one since 2024 can well be of 2026, the last one is another question, and so is another column
    for (const [having, where] of [["min(order_day) >= '2026-01-01'", "order_day >= '2024-01-01'"], ["min(order_day) >= '2026-02-01'", "during(order_day, '2026')"], ["max(order_day) >= '2026-01-01'", "during(order_day, '2026')"], ["min(order_day) <= '2026-01-31'", "during(order_day, '2026')"], ["min(order_day) >= '2026-01-01'", "order_day <= '2026-12-31'"]] as const) expect([having, where, empty(having, where)]).toEqual([having, where, []])
  })
  test('EXISTS has another place', () => {
    for (const having of ["min(order_day) >= '2026-01-01' and exists (select 1 from complaint k where k.about_no = order.order_no)", 'not exists (select 1 from complaint k where k.about_no = order.order_no)']) {
      const found = checkQuestion(first(having), { ...ASKABLE, isAcross: true }, { today: TODAY, limit: 10 })
      expect([having, found.ok || found.problems.map(({ message }) => message)]).toEqual([having, ['EXISTS and IN (SELECT …) choose rows, so they stand in WHERE, before GROUP BY. HAVING compares sums and counts.']])
    }
  })
})

describe('what is counted without a number of the company', () => {
  const notes = (query: string): string[] => asked(query).notes
  const note = "Counted without a number of the company: most of them take only the rows of order with state != 'cancelled', and this question says nothing about that."

  test('says what most numbers of these rows leave out, when the question does not speak of it', () => {
    for (const open of ['select count(*) from order', 'select region, sum(net_amount) from order group by region', "select count(*) from order o where o.region = 'DE' and during(order_day, '2026')", "select count(*) from order where region = 'state'"]) expect([open, notes(open).includes(note)]).toEqual([open, true])
    // whatever it says of it is meant so, and a number of the company has its own conditions
    for (const closed of ["select count(*) from order where state <> 'cancelled'", 'select state, count(*) from order group by state', "select count(*) filter (where o.state = 'open') from order o", 'select turnover from order', 'select turnover, count(*) from order', 'select order_no, region from order limit 5', 'select count(*) from product']) expect([closed, notes(closed).filter((one) => one.startsWith(COUNTED_MORE))]).toEqual([closed, []])
  })
})

describe('what most numbers of other tables say of these rows', () => {
  const [one] = ASKABLE.numbers.filter(({ table }) => table === 'order')
  const of = (...wheres: Array<string | null>) => ({ ...ASKABLE, numbers: wheres.map((where, at) => ({ ...one!, id: `made-${at}`, name: `made_${at}`, written: { ...one!.written, where } })) })
  const notes = (query: string, map = of(...Array(3).fill('state != "cancelled" and customer.city != "Testhausen"'))) => asked(query, map).notes.filter((note) => note.startsWith(COUNTED_MORE))
  const note = `${COUNTED_MORE}: most of them take only the rows of customer with city != 'Testhausen', and this question says nothing about that.`

  test('is said to whoever counts these rows, however the question names them', () => {
    expect(notes('select count(*) from customer')).toEqual([note])
    const late = 'from complaint k join order o on k.about_no = o.order_no join customer c on c.customer_no = o.customer'
    for (const open of [`select count(distinct c.customer_no) ${late}`, `select c.segment, count(*) ${late} group by c.segment having count(*) > 1`]) expect([open, notes(open)]).toEqual([open, [note]])
    // the orders leave them out as well, and once is enough
    for (const open of ['select count(distinct c.customer_no)', 'select count(*)']) expect(notes(`${open} from order o join customer c on c.customer_no = o.customer where o.state = 'open'`)).toEqual([note.replace('of customer with city', 'of order with customer.city')])
    for (const closed of [
      "select count(*) from customer where city = 'Hamburg'", 'select customer.city, count(*) from order join customer where state = \'open\' group by customer.city having count(*) > 1',
      // a complaint is counted here, and its customer only splits it
      `select c.segment, count(*) ${late} group by c.segment`,
    ]) expect([closed, notes(closed)]).toEqual([closed, []])
  })
  test('takes three of them, most of those that say anything of these rows, and no column that nobody may ask for', () => {
    const where = 'customer.city != "Testhausen"'
    expect(notes('select count(*) from customer', of(where, where))).toEqual([])
    expect(notes('select count(*) from customer', of(where, where, where, null, null, null, null, 'state != "cancelled"'))).toEqual([note])
    expect(notes('select count(*) from customer', of(where, where, where, ...Array(4).fill('customer.city == "Bonn"')))).toEqual([note.replace("city != 'Testhausen'", "city = 'Bonn'")])
    expect(notes('select count(*) from customer', of(...Array(3).fill('customer.nowhere != "x"')))).toEqual([])
    expect(notes('select count(*) from customer', of(...Array(3).fill('customer.city != state')))).toEqual([])
  })
})

describe('what stands in a question is never left out without a word', () => {
  test('FILTER and DISTINCT behind a function that goes through one row are refused', () => {
    for (const query of ["select turnover from order group by date_trunc('quarter', order_day) filter (where region = 'DE')", "select turnover from order where during('2026') filter (where region = 'DE')", "select round(turnover, 1) filter (where region = 'DE') from order", "select coalesce(turnover, 0) filter (where region = 'DE') from order", "select count(*) from order where lower(region) filter (where state = 'x') = 'de'"]) expect(said(query)[0]).toStartWith('not_allowed: FILTER stands behind a sum, a count or a number of the company, and not behind')
    for (const query of ["select date_trunc(distinct 'month', order_day), count(*) from order group by 1", 'select round(distinct turnover) from order']) expect(said(query)[0]).toStartWith('not_allowed: DISTINCT goes with count')
    for (const query of ["select turnover filter (where region = 'DE') from order", "select turnover() filter (where region = 'DE') from order", "select measure(turnover) filter (where region = 'DE') from order", "select count(distinct customer) filter (where region = 'DE') from order"]) expect([query, said(query)]).toEqual([query, []])
  })
})

describe('tables together', () => {
  test('only along a link of the map, with ON or without', () => {
    const pairs = (text: string) => asked(text).tables.map(({ on }) => on?.pairs ?? null)
    for (const on of ['', ' on o.customer = c.customer_no', ' on c.customer_no = o.customer']) expect(pairs(`select count(*) from order o join customer c${on}`)).toEqual([null, [['t1.customer_no', 't0.customer']]])
    expect(said('select count(*) from order o join customer c on o.region = c.city')[0]).toBe('unknown_link: No link of the map brings c together with o in this way. Known is c.customer_no = o.customer.')
    expect(said('select count(*) from invoice i join order o')[0]).toStartWith('unknown_link: No link of the map brings o together with i in this way. order has a link to')
    expect(said("select count(*) from order o join customer c on o.customer = c.customer_no or 1 = 1").length).toBe(1)
  })

  test('a column with its table in front brings that table along, where one link leads there and nothing counts twice', () => {
    const tables = (text: string) => asked(text).tables.map(({ id, isOptional }) => `${id}${isOptional ? ' or nothing' : ''}`)
    for (const text of ["select count(*) from order where customer.city = 'Bonn'", "select count(*) from order where not (customer.city in ('Bonn', 'Kiel') or customer.city is null)", 'select customer.city, count(*) from order group by customer.city', "select sum(net_amount) filter (where customer.city like 'B%') from order", "select sum(case when customer.city = 'Bonn' then 1 else 0 end) from order"])
      expect([text, tables(text)]).toEqual([text, ['order', 'customer or nothing']])
    // the same as with a LEFT JOIN that somebody wrote
    const of = ({ where, tables: all }: ReturnType<typeof asked>) => [read(where), all.map(({ as, id, on }) => [as, id, on?.pairs])]
    expect(of(asked("select count(*) from order where customer.city = 'Bonn'"))).toEqual(of(asked("select count(*) from order left join customer where customer.city = 'Bonn'")))
    // a name alone stays one of the tables that the query names, though the other one has it too
    const { city } = ASKABLE.tables.find(({ id }) => id === 'customer')!.fields
    const both = { ...ASKABLE, tables: ASKABLE.tables.map((table) => (table.id === 'order' ? { ...table, fields: { ...table.fields, city: city! } } : table)) }
    expect(read(asked("select count(*) from order where city = 'Bonn' and customer.city = 'Kiel'", both).where)).toBe('((t0.city == "Bonn") and (t1.city == "Kiel"))')
    // several rows behind one, a table that is there under another name, and one that nothing leads to
    expect(said("select count(*) from customer where order.region = 'DE'")[0]).toBe('unknown_table: "order" is no table of this query. It has customer. Bring order in with JOIN.')
    expect(tables('select count(*) from order o join customer c where customer.city is null')).toEqual(['order', 'customer'])
    expect(said("select count(*) from product where customer.city = 'Bonn'")[0]).toStartWith('unknown_table: "customer" is no table of this query.')
    expect(said("select count(*) from order where nobody.city = 'Bonn'")[0]).toBe('unknown_table: "nobody" is no table of this query. It has order.')
    // two ways lead there
    const [link] = ASKABLE.links.filter(({ from, to }) => from.table === 'order' && to.table === 'customer')
    expect(said("select count(*) from order where customer.city = 'Bonn'", { ...ASKABLE, links: [...ASKABLE.links, { ...link!, id: 'sent-to' }] })[0]).toStartWith('unknown_table: "customer" is no table of this query.')
  })

  test('a link that holds for some rows alone brings its condition with it', () => {
    const [, order] = asked('select o.region, count(*) from complaint k join order o on k.about_no = o.order_no group by o.region').tables
    expect(read(order!.on!.only)).toBe('(t0.about == "order")')
  })

  test('rows that stand there several times are never added up twice', () => {
    expect(said('select sum(o.net_amount) from order_line l join order o on l.order_no = o.order_no')[0]).toStartWith('counted_twice: One row of o stands here in several lines')
    expect(said('select turnover, pieces_sold from order_line l join order o on l.order_no = o.order_no')[0]).toStartWith('counted_twice:')
    expect(said('select sum(o.net_amount), count(k.complaint_no) from order o left join complaint k on k.about_no = o.order_no')[0]).toStartWith('counted_twice:')
    // a price beside the pieces of a line belongs to that line, and one that is added to them does not
    expect(said('select sum(l.pieces * o.net_amount), avg(100 * o.net_amount / l.pieces), sum(l.pieces * (o.net_amount + o.net_amount)) from order_line l join order o on l.order_no = o.order_no')).toEqual([])
    for (const value of ['2 * o.net_amount', 'l.pieces * o.net_amount + o.net_amount', '100 * o.net_amount / 7', 'o.net_amount * (2 + 1)']) expect(said(`select sum(${value}) from order_line l join order o on l.order_no = o.order_no`)[0]).toStartWith('counted_twice: One row of o')
    expect(said('select count(distinct o.order_no), sum(l.pieces) from order_line l join order o on l.order_no = o.order_no')).toEqual([])
    expect(said('select c.segment, sum(o.net_amount) from order o join customer c on o.customer = c.customer_no group by c.segment')).toEqual([])
  })

  test('a table of names in several languages brings one row, once one language is chosen', () => {
    const { product } = FIGURES.objects
    const approved = { state: 'approved', owner: product!.owner, source: product!.source, valid: product!.valid }
    const key = { object: 'product-name', fields: ['product_no'] }
    const world = (more: object = {}) => askableOf({
      ...FIGURES,
      objects: { ...FIGURES.objects, 'product-name': { ...approved, title: 'Names of products', description: 'One for each language.', table: 'product_names', key: ['product_no', 'language'], fields: {
        product_no: { type: 'string', agents_may: ['show', 'join'] }, language: { type: 'string', enum: ['D', 'E'], agents_may: ['show', 'group'] }, name: { type: 'string', agents_may: ['show', 'group'] },
      }, questions: product!.questions } },
      links: { ...FIGURES.links, 'product-name-product': { ...approved, title: 'is the name of', from: key, to: { object: 'product', fields: ['product_no'] }, many: 'from', ...more } },
    } as unknown as typeof FIGURES, [...TABLES, 'product-name'], TODAY)
    const pieces = (join: string, where = '') => said(`select n.name, sum(l.pieces) from order_line l join product p on l.product = p.product_no ${join}${where} group by 1`, world())
    const join = 'join product_name n on n.product_no = p.product_no'
    for (const [on, where] of [[" and n.language = 'E'", ''], ['', " where n.language = 'E'"], [" and n.language = 'E'", " where l.pieces > 1"]]) expect(pieces(join + on, where)).toEqual([])
    expect(pieces(`left ${join} and n.language = 'E'`)).toEqual([])
    for (const on of ['', " and n.language <> 'E'", " and n.language in ('D', 'E')", " and (n.language = 'E' or n.name = 'Lamp')", " and n.name = 'Lamp'"]) expect(pieces(join + on)[0]).toMatch(/^counted_twice: One row of l .* n has a row for each language\. Take one of them with n\.language = 'D'\.$/)
    // the condition of another LEFT JOIN says nothing about the names: its lines stay without a partner
    expect(said(`select n.name, sum(l.pieces) from order_line l join product p on l.product = p.product_no ${join} left join order o on l.order_no = o.order_no and n.language = 'E' group by 1`, world())[0]).toStartWith('counted_twice:')
    expect(said(`select n.name, sum(l.pieces) from order_line l join product p on l.product = p.product_no ${join} join order o on l.order_no = o.order_no and n.language = 'E' group by 1`, world())).toEqual([])
  })

  test('the days between an order and one of its lines belong to that line', () => {
    expect(said('select avg(days_between(o.order_day, k.closed)) from complaint k join order o on k.about_no = o.order_no')).toEqual([])
    expect(said('select avg(hours_between(o.order_day, k.closed)) from complaint k join order o on k.about_no = o.order_no')).toEqual([])
    expect(said('select avg(days_between(o.order_day, today())) from complaint k join order o on k.about_no = o.order_no')[0]).toStartWith('counted_twice:')
    expect(said('select avg(days_between(o.order_day, k.closed) + o.net_amount) from complaint k join order o on k.about_no = o.order_no')[0]).toStartWith('counted_twice:')
  })
})

test('a column that is held against itself says nothing about any row, and is refused with what to write', () => {
  const ask = (where: string): string[] => said(`select count(*) from order where ${where}`)
  for (const wrong of ['order_day = order_day', 'net_amount >= order.net_amount', 'days_between(order_day, order_day) <= 14']) expect([wrong, ask(wrong)]).toEqual([wrong, [expect.stringContaining('is held against itself, which says nothing about any row. Write the other column that is meant.')]])
  for (const right of ['days_between(order_day, today()) <= 14', 'net_amount > 5', "order_day = '2026-12-31'"]) expect([right, ask(right)]).toEqual([right, []])
})

describe('groups and order', () => {
  test('every column without a function is grouped by, by its name, its place or itself', () => {
    const question = asked("select date_trunc('month', order_day) as month, region, turnover from order group by month, 2 order by 3 desc, month limit 5")
    expect(question.keys).toEqual([{ kind: 'part', part: 'month', field: 't0.order_day' }, { kind: 'field', field: 't0.region' }])
    expect(question.order.map(({ by, isDescending }) => ['key' in by ? by.key : read(by.formula), isDescending])).toEqual([['sum(t0.net_amount)', true], [0, false]])
    expect(question.limit).toBe(5)
    expect(said('select region, state, count(*) from order group by region')[0]).toMatch(/GROUP BY/)
    expect(said('select region from order group by 4')[0]).toMatch(/4/)
    expect(said('select region, net_amount from order having count(*) > 1').length).toBeGreaterThan(0)
  })

  test('the limit of the read is never passed', () => {
    expect([asked('select region from order', ASKABLE, TODAY, 100).limit, asked('select region from order limit 7', ASKABLE, TODAY, 100).limit, asked('select region from order limit 5000', ASKABLE, TODAY, 100).limit]).toEqual([100, 7, 100])
  })

  test('a day of the week is a number from Monday on, whatever the database of somebody begins with', () => {
    const where = (text: string) => { const found = checkQuestion(`select count(*) from order where ${text}`, ASKABLE, { today: TODAY, limit: 100 }); return found.ok ? 'asked' : found.problems.map(({ message }) => message).join('\n') }
    for (const text of ['weekday(order_day) = 1', 'weekday(order_day) >= 6', 'weekday(order_day) in (6, 7)', 'extract(isodow from order_day) = 7', 'month(order_day) = 12', 'day(order_day) = 31', 'quarter(order_day) between 1 and 4', 'year(order_day) = 2026']) expect([text, where(text)]).toEqual([text, 'asked'])
    for (const text of ['weekday(order_day) = 0', 'weekday(order_day) in (0, 6)', 'weekday(order_day) < 0', 'weekday(order_day) between 0 and 4', "weekday(order_day) = 'Monday'"]) expect([text, where(text)]).toEqual([text, 'weekday(…) counts from Monday, which is 1, to Sunday, which is 7. Write one of these numbers beside it.'])
    for (const text of ['month(order_day) = 0', 'month(order_day) = 13']) expect([text, where(text)]).toEqual([text, 'This counts from 1 to 12. Write one of these numbers beside it.'])
    // in PostgreSQL 0 is Sunday, in MySQL 1 is, and in Snowflake it is a setting
    for (const text of ['extract(dow from order_day) = 1', 'dayofweek(order_day) in (1, 7)']) expect([text, where(text)]).toEqual([text, expect.stringContaining('begins with another day in each database. weekday(…) counts from Monday, which is 1, to Sunday, which is 7: write weekday(order_day)')])
    expect(where("dayname(order_day) = 'Monday'")).toBe('Write a number in place of the name. weekday(…) counts from Monday, which is 1, to Sunday, which is 7.')
  })
  test('parts of a day', () => {
    const keys = (text: string) => asked(`select ${text}, count(*) from order group by 1`).keys
    for (const [text, part] of [["to_char(order_day, 'YYYY-MM')", 'month'], ["date_format(order_day, '%Y-%m')", 'month'], ['year(order_day)', 'year'], ['extract(month from order_day)', 'month_of_year'], ['weekday(order_day)', 'weekday'], ['date(order_day)', 'day'], ["date_trunc('week', order_day)", 'week'], ['order_day', 'day'], ['quarter(order_day)', 'quarter_of_year'],
      ["to_char(order_day, 'FMDay')", 'weekday'], ['dayname(order_day)', 'weekday'], ['extract(dow from order_day)', 'weekday'], ["date_format(order_day, '%a')", 'weekday'], ['monthname(order_day)', 'month_of_year'], ["to_char(order_day, 'Month')", 'month_of_year'], ["to_char(order_day, 'MM')", 'month_of_year']] as const) expect([text, keys(text)]).toEqual([text, [{ kind: 'part', part, field: 't0.order_day' }]])
  })
})

test('nothing of the query stands in what comes out but values, titles and names of the map', () => {
  const question = asked("select o.region as r, turnover from \"sales orders\" as o join clients c where c.name = 'zz1' group by o.market")
  const texts: string[] = []
  JSON.stringify(question, (key, value: unknown) => { if (typeof value === 'string' && key !== 'value' && key !== 'title' && key !== 'today') texts.push(value); return key === 'words' || key === 'allDays' ? undefined : value })
  expect(question.allDays).toEqual(['Turnover'])
  // what people call the values of a column comes out of the map too
  expect(question.columns[0]!.words).toEqual(Object.fromEntries(FIGURES.objects.order!.fields.region!.value_words!.toReversed().flatMap(({ word, values }) => (values.length === 1 ? [[values[0], word]] : []))))
  for (const one of texts) expect(one).toMatch(/^(t\d(\.[a-z_]+)?|[a-z-]+|==|!=|>=|<=|and|EUR)$/)
})

test('the example "sales" and an area without tables', () => {
  const sales = askableOf(fixture('sales'), ['order', 'customer', 'product'], TODAY)
  expect(said('select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name', sales)[0]).toBe('not_allowed: Nothing may be grouped by "name". It may only be shown.')
  expect(said('select region from order', askableOf(FIGURES, [], TODAY))[0]).toStartWith('unknown_table: There is no table "order".')
})
