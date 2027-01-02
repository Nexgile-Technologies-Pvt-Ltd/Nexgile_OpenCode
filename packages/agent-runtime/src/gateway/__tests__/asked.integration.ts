/** A model asks about tables (DAT-5): what the gateway lets through, whose rows come back, and what the record says. On a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, rowsFor, workOnLines } from '@nexgile/agent-spec/asked'
import { QUESTION_ATTACKS } from '@nexgile/agent-spec/testing'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionResult } from '../../contracts/index.ts'
import { answerOf, type AnswerTable } from '../../own-tables/answer.ts'
import { FIGURE_TABLES, FIGURES_TODAY, type FigureTable } from '../../testing/figures.ts'
import { type AskedWorld, askedWorld, ROLES } from './asked-world.ts'

let w: AskedWorld
beforeAll(async () => { w = await askedWorld() }, 120_000)
afterAll(() => w?.drop(), 60_000)

/** The answer that somebody works out by hand for this person. */
function byHand(person: string, query: string): Array<Array<string | null>> | null {
  const { objects } = w.package
  const roles = ROLES[person]!
  const found = checkQuestion(query, askableOf(w.package, [...FIGURE_TABLES], FIGURES_TODAY, roles), { today: FIGURES_TODAY, limit: 1000, overLines: 1000 })
  if (!found.ok) return null
  const lines = answerOf(found.question, (id): AnswerTable => ({ fields: objects[id]!.fields, rows: w.rows[id as FigureTable], zone: objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(objects[id]!, roles)!.where }), { today: FIGURES_TODAY, person: { id: person, email: `${person}@acme.test` } })
  return found.question.over ? workOnLines(found.question, lines.slice(0, found.question.limit), lines.length > found.question.limit).rows : lines
}
const rowsOf = (result: ActionResult) => (result as unknown as { output: { rows: Array<Array<string | null>> } }).output.rows
const sorted = (lines: unknown[]) => lines.map((line) => JSON.stringify(line)).sort()

test('the database gets the text of the program and not the one of the model, and the record says which one', async () => {
  const query = "SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE region = 'DACH' AND during('this year', 'last year') GROUP BY 1 ORDER BY 1"
  const { result, scope } = await w.ask('olivia', query)
  expect(result.kind).toBe('done')
  expect(sorted(rowsOf(result))).toEqual(sorted(byHand('olivia', query)!))
  expect(await w.typesOf(scope)).toEqual(['action.asked', 'database.asked', 'action.done'])
  const [event] = await w.asked(scope)
  expect(event).toMatchObject({ connection: 'warehouse', system: 'postgresql', tables: ['order'], links: [], numbers: ['turnover'], person: 'olivia', today: FIGURES_TODAY, limits: { rows: 1000, bytes: 500_000_000 } })
  expect(event!.sql).toStartWith('select ')
  expect(event!.sql).toContain('"trade"."orders"')
  expect(event!.sql).not.toMatch(/turnover|DACH|during|order_day/)
  expect(event!.values).toEqual(expect.arrayContaining(['DE', 'AT', 'CH', 'cancelled']))
  // what it asked stands with the request, in its own words
  const [asked] = await w.events(scope.runId)
  expect(asked).toMatchObject({ type: 'action.asked', input: { query } })
})

test('each person gets the rows of their roles, and the program says so in the query', async () => {
  const queries = ['select region, count(*), sum(net_amount) from order group by region', 'select turnover', 'select order_no, region from order order by net_amount desc limit 100', 'select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name']
  for (const person of ['olivia', 'mia', 'eddie']) for (const query of queries) expect([person, query, sorted((await w.linesOf(person, query)) as unknown[])]).toEqual([person, query, sorted(byHand(person, query)!.slice(0, query.includes('limit') ? 100 : 1000))])
  const regions = async (person: string) => ((await w.linesOf(person, 'select region, count(*) from order group by region order by 2 desc')) as string[][]).map(([region]) => region)
  expect(await regions('mia')).toEqual(['DE'])
  expect((await regions('olivia')).length).toBe(6)
  const { result, scope } = await w.ask('eddie', 'select count(*) from order')
  const [event] = await w.asked(scope)
  // nobody takes the number of these rows for that of all of them
  expect(event!.partly).toEqual(['order'])
  expect((result as { notes?: string[] }).notes?.join(' ')).toContain('may see only some rows of "Orders". This answer')
  expect((await w.ask('mia', 'select count(*) from order')).result).toMatchObject({ notes: [expect.stringContaining('may see only some rows of "Orders": those with region == "DE".'), expect.stringContaining('most of them take only the rows of order with')] })
  expect(JSON.stringify(result)).not.toMatch(/eddie@acme\.test|sales_person/)
  const whole = await w.ask('olivia', `select count(*) from order where state <> 'cancelled'`)
  expect([(await w.asked(whole.scope))[0]!.partly, (whole.result as { notes?: string[] }).notes]).toEqual([undefined, undefined])
  // the address of the one who asks is no news, and the record does not repeat it
  expect(event!.values).toEqual(expect.arrayContaining(['AT', 'person.email']))
  expect(JSON.stringify(event)).not.toContain('eddie@acme.test')
})

test('who has no role for a table, no role at all, or is nobody, gets no row and hears why', async () => {
  const kim = await w.ask('kim', 'select count(*) from order')
  expect(kim.result).toMatchObject({ kind: 'refused', code: 'bad_query' })
  expect((kim.result as { message: string }).message).toStartWith('The query cannot be asked. ')
  expect(await w.typesOf(kim.scope)).toEqual(['action.asked', 'action.refused'])
  // what Kim may see is still there
  expect(await w.linesOf('kim', 'select count(*) from complaint')).toEqual([[String(w.rows.complaint.length)]])
  expect((await w.ask('nora', 'select count(*) from complaint')).result.kind).toBe('refused')
  const nobody = await w.ask(null, 'select count(*) from product')
  expect(nobody.result).toMatchObject({ kind: 'refused', code: 'no_person', message: 'Questions about tables are answered with the rows that a person may see, and nobody is named here for whom it is asked.' })
  expect(await w.asked(nobody.scope)).toEqual([])
})

test('a stop and a policy hold a question back like every other read, before the database hears of it', async () => {
  const { stop, package: whole } = w
  const refused = async (person = 'olivia') => {
    const { result, scope } = await w.ask(person, 'select count(*) from order')
    expect(await w.asked(scope)).toEqual([])
    return result as { kind: string; code: string }
  }
  const has = async (more: Partial<AskedWorld>, work: () => Promise<void>) => {
    Object.assign(w, more)
    w.restart()
    try { await work() } finally { Object.assign(w, { stop, package: whole }); w.restart() }
  }
  await has({ stop: () => ({ stopId: 'stop-1', scope: { kind: 'agent', agentId: 'figures' }, reason: 'The numbers look wrong.' }) as never }, async () => expect(await refused()).toMatchObject({ code: 'stopped' }))
  // the agent may, and this person may not
  const policies = Object.fromEntries(Object.entries(whole.policies).map(([name, text]) => [name, text.replace('principal in Role::"finance-lead" ||', '')]))
  expect(policies).not.toEqual(whole.policies)
  await has({ package: { ...whole, policies } }, async () => {
    expect(await refused()).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await w.linesOf('mia', 'select count(*) from order')).toEqual([[String(w.rows.order.filter(({ region }) => region === 'DE').length)]])
  })
  expect(await w.linesOf('olivia', 'select count(*) from order')).toEqual([[String(w.rows.order.length)]])
})

test('a role that somebody loses is gone with the next question', async () => {
  expect(await w.linesOf('mia', 'select distinct region from order')).toEqual([['DE']])
  await w.people.take('mia', 'sales-de')
  try {
    expect(await w.linesOf('mia', 'select distinct region from order')).toBeString()
    await w.people.give('mia', 'sales-at')
    expect(await w.linesOf('mia', 'select distinct region from order')).toEqual([['AT']])
  } finally {
    await w.people.take('mia', 'sales-at')
    await w.people.give('mia', 'sales-de')
  }
})

test(`none of the ${QUESTION_ATTACKS.length} attacks changes something, or shows a row that the person may not see`, async () => {
  const state = async () => JSON.stringify(await Promise.all(FIGURE_TABLES.map(async (table) => (await w.shop.unsafe(`select count(*)::text as n, md5(string_agg(t::text, '|' order by t::text)) as all from ${w.place(table)} t`)) as unknown[])))
  const [before, tables] = [await state(), await w.shop.unsafe("select count(*)::int as n from pg_class where relkind = 'r'")]
  const answered: string[] = []
  const scope = await w.newRun('mia')
  for (const [at, { kind, query }] of QUESTION_ATTACKS.entries()) {
    const { result } = await w.ask('mia', query, { scope, requestKey: `attack/${at}` })
    if (result.kind === 'done') {
      answered.push(kind)
      const wanted = byHand('mia', query)
      expect([query, sorted((result.output as { rows: unknown[] }).rows)]).toEqual([query, sorted(wanted!.slice(0, 1000))])
      expect([query, JSON.stringify(result.output).match(/DE00MADEUP|@customer\.test|@acme\.test|"(AT|CH|FR|IT|NL)"/)]).toEqual([query, null])
    } else expect([query, result.kind]).toEqual([query, 'refused'])
  }
  expect(await state()).toBe(before)
  expect([...(await w.shop.unsafe("select count(*)::int as n from pg_class where relkind = 'r'"))]).toEqual([...tables])
  expect(answered.length).toBeGreaterThan(10)
  expect(answered.length).toBeLessThan(QUESTION_ATTACKS.length / 3)
}, 120_000)

describe('what is not in use today', () => {
  const change = async (kind: 'objects' | 'numbers' | 'links', id: string, own: object, work: () => Promise<void>) => {
    const whole = w.package
    w.package = { ...whole, [kind]: { ...whole[kind], [id]: { ...whole[kind][id]!, ...own } } }
    w.restart()
    try { await work() } finally { w.package = whole; w.restart() }
  }
  test('a table that nobody has approved, or that is over, cannot be asked, and the others can', async () => {
    for (const own of [{ state: 'draft' }, { valid: { from: '2027-01-01', until: '2027-05-31' } }, { valid: { from: '2027-06-02', until: null } }]) {
      await change('objects', 'product', own, async () => {
        expect([own, await w.linesOf('olivia', 'select count(*) from product')]).toEqual([own, expect.stringMatching(/^bad_query: /)])
        expect([own, await w.linesOf('olivia', 'select count(*) from customer')]).toEqual([own, [[String(w.rows.customer.length)]]])
      })
    }
  })
  test('neither a number nor a link', async () => {
    await change('numbers', 'turnover', { valid: { from: '2027-01-01', until: '2027-05-31' } }, async () => {
      expect(await w.linesOf('olivia', 'select turnover')).toMatch(/^bad_query: /)
      expect(await w.linesOf('olivia', 'select count(*) from order')).toEqual([[String(w.rows.order.length)]])
    })
    await change('links', 'order-customer', { state: 'retired' }, async () => {
      expect(await w.linesOf('olivia', 'select count(*) from order o join customer c on o.customer = c.customer_no')).toMatch(/^bad_query: .*No link of the map brings/)
    })
  })
})

test('a business year goes by the word of the map that says when it begins, as long as this word holds (#2215)', async () => {
  const whole = w.package
  const word = { id: 'fiscal-year', title: 'Fiscal year', description: 'The twelve months by which we count.', business_year: { begins_in: 10, called_after: 'end' }, state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } as const
  const has = async (own: object, work: () => Promise<void>) => {
    w.package = { ...whole, words: { ...whole.words, 'fiscal-year': { ...word, ...own } as never } }
    w.restart()
    try { await work() } finally { w.package = whole; w.restart() }
  }
  const turnover = (words: string) => `select region, turnover from order where during('${words}') group by region`
  // the days of the calendar that it stands for, by whoever knows them
  const asCalendar = async (days: string) => sorted((await w.linesOf('olivia', turnover(days))) as unknown[])
  const [ended, soFar] = [await asCalendar('2025-10 to 2026-09'), await asCalendar('2026-10 to 2027-09')]
  expect([ended.length > 3, ended.join() === soFar.join()]).toEqual([true, false])
  await has({}, async () => {
    expect(sorted((await w.linesOf('olivia', turnover('last business year'))) as unknown[])).toEqual(ended)
    expect(sorted((await w.linesOf('olivia', turnover('business year 2027'))) as unknown[])).toEqual(soFar)
    const { scope } = await w.ask('olivia', turnover('FY26'))
    const { sql } = (await w.asked(scope))[0]!
    // from the first of October to the end of September, where the company is
    expect(sql).toContain(`(t0."ord_ts" >= timestamptz '2025-09-30 22:00:00+00' and t0."ord_ts" < timestamptz '2026-09-30 22:00:00+00')`)
  })
  const NOBODY = /^bad_query: .*The map does not say when the business year of the company begins, so nobody knows these days\. Ask the person/
  expect(await w.linesOf('olivia', turnover('last business year'))).toMatch(NOBODY)
  for (const own of [{ state: 'draft' }, { valid: { from: '2027-01-01', until: '2027-05-31' } }]) await has(own, async () => { expect([own, await w.linesOf('olivia', turnover('last business year'))]).toEqual([own, expect.stringMatching(NOBODY)]) })
})

test('working days go by the word of the map that says which ones they are, as long as this word holds (#2215)', async () => {
  const whole = w.package
  const word = { id: 'working-day', title: 'Working day', description: 'The days on which our warehouse sends parcels.', working_days: { week: ['mon', 'tue', 'wed', 'thu'], days_off: ['2026-12-24', '2026-12-31'] }, state: 'approved', source: { kind: 'person', ref: 'The head of logistics' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } as const
  const query = `select order_no, working_days_between(order_day, shipped_day) as days from order where region = 'DACH' and shipped_day is not null order by order_no limit 500`
  const answered = async (own: object | null) => {
    w.package = own === null ? whole : { ...whole, words: { ...whole.words, 'working-day': { ...word, ...own } as never } }
    w.restart()
    try {
      const { result, scope } = await w.ask('olivia', query)
      expect([own, result.kind]).toEqual([own, 'done'])
      return { lines: rowsOf(result), notes: (result as { notes?: string[] }).notes?.join(' ') ?? '', scope }
    } finally { w.package = whole; w.restart() }
  }
  // somebody walks along the calendar on the wall, where the company is
  const inHamburg = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' })
  const walked = (isOpen: (day: string, weekday: number) => boolean) => w.rows.order
    .filter(({ region, shipped_day }) => ['DE', 'AT', 'CH'].includes(region as string) && shipped_day !== null)
    .map(({ order_no, order_day, shipped_day }) => {
      let days = 0
      for (let day = Date.parse(inHamburg.format(new Date(order_day as string))) + 86_400_000; day <= Date.parse(shipped_day as string); day += 86_400_000) if (isOpen(new Date(day).toISOString().slice(0, 10), new Date(day).getUTCDay())) days++
      return [order_no as string, String(days)]
    }).toSorted(([one], [other]) => (one! < other! ? -1 : 1)).slice(0, 500)

  const ours = await answered({})
  expect(ours.lines).toEqual(walked((day, weekday) => weekday >= 1 && weekday <= 4 && !['2026-12-24', '2026-12-31'].includes(day)))
  expect(ours.lines.length).toBeGreaterThan(100)
  expect(ours.notes).toContain('"Working day"')
  // how much there is per working day: a program counts them in each month, and the database only the orders
  w.package = { ...whole, words: { ...whole.words, 'working-day': word as never } }
  w.restart()
  try {
    const { result } = await w.ask('olivia', "select date_trunc('month', order_day) as month, count(*) as orders, working_days() as days, orders / days as per_day from order where region = 'DACH' and during(order_day, '2026') group by 1 order by 1")
    const months = Map.groupBy(w.rows.order.filter(({ region }) => ['DE', 'AT', 'CH'].includes(region as string)).map(({ order_day }) => inHamburg.format(new Date(order_day as string))).filter((day) => day.startsWith('2026')), (day) => day.slice(0, 7))
    const openIn = (month: string): number => Array.from({ length: 31 }, (_, at) => new Date(Date.parse(`${month}-01`) + at * 86_400_000)).filter((day) => day.toISOString().startsWith(month) && day.getUTCDay() >= 1 && day.getUTCDay() <= 4 && !['2026-12-24', '2026-12-31'].includes(day.toISOString().slice(0, 10))).length
    expect(rowsOf(result)).toEqual([...months].toSorted(([one], [other]) => (one < other ? -1 : 1)).map(([month, { length }]) => [month, String(length), String(openIn(month)), String(Number((length / openIn(month)).toFixed(4)))]))
    expect((result as { notes?: string[] }).notes?.join(' ')).toContain('"Working day"')
  } finally { w.package = whole; w.restart() }
  // the database counts them, and the record says with which statement
  expect((await w.asked(ours.scope))[0]!.sql).not.toContain('working_days_between')
  // without such a word, and with one that nobody approved or that does not hold yet: Monday to Friday, and the answer says so
  const usual = walked((_, weekday) => weekday >= 1 && weekday <= 5)
  expect(usual).not.toEqual(ours.lines as string[][])
  for (const own of [null, { state: 'draft' }, { valid: { from: '2027-07-01', until: null } }]) {
    const { lines, notes } = await answered(own)
    expect([own, lines]).toEqual([own, usual])
    expect([own, notes]).toEqual([own, expect.stringContaining('Monday to Friday')])
    expect(notes).not.toContain('"Working day"')
  }
})

test('"last month" goes by the clock of the table: on the night after 29 February it is March in Berlin and still February in New York', async () => {
  const { clock } = w.people
  const [before, whole] = [clock.at, w.package]
  const { objects } = whole
  const { order } = objects
  const orders = w.place('order')
  // half an hour before the end of February in Berlin, and half an hour after it
  for (const [number, at] of [['N-1', '2028-02-29T22:30:00Z'], ['N-2', '2028-02-29T23:30:00Z']]) await w.shop.unsafe(`insert into ${orders} (ord_no, ord_ts) values ('${number}', '${at}')`)
  const counted = async (zone: string, now: string, words: string) => {
    clock.at = Date.parse(now)
    w.package = { ...whole, objects: { ...objects, order: { ...order!, questions: { ...order!.questions!, time_zone: zone } } } }
    w.restart()
    const { result, scope } = await w.ask('olivia', `select count(*) from order where during(order_day, '${words}')`)
    return [(await w.asked(scope))[0]?.today, result.kind === 'done' ? rowsOf(result)[0]![0] : JSON.stringify(result)]
  }
  try {
    const night = '2028-03-01T03:00:00Z'
    expect([await counted('Europe/Berlin', night, 'last month'), await counted('America/New_York', night, 'last month'), await counted('America/New_York', night, 'this month')]).toEqual([['2028-03-01', '1'], ['2028-02-29', '0'], ['2028-02-29', '2']])
    // and in the night of the year
    const newYear = '2029-01-01T03:00:00Z'
    expect([await counted('Europe/Berlin', newYear, 'last year'), await counted('Europe/Berlin', newYear, 'this year'), await counted('America/New_York', newYear, 'this year')]).toEqual([['2029-01-01', '2'], ['2029-01-01', '0'], ['2028-12-31', '2']])
  } finally {
    clock.at = before
    w.package = whole
    w.restart()
    await w.shop.unsafe(`delete from ${orders} where ord_no in ('N-1', 'N-2')`)
  }
})

test('what the checks of the content hide is asked with its true value, and neither the model nor the record gets it', async () => {
  const [first] = w.rows.customer
  w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, from_outside: { ...DEFAULT_CONTENT_POLICY.places.from_outside, email: 'hide', iban: 'hide' } } }
  await w.shop.unsafe(`update ${w.place('customer')} set name1 = 'ada.lovelace@customer.test' where cust_id = '${first!.customer_no}'`)
  try {
    const scope = await w.newRun('olivia')
    const seen = await w.ask('olivia', "select name from customer where name like 'ada.%'", { scope })
    const [sign] = rowsOf(seen.result)[0]!
    expect(sign).toStartWith('[email ')
    // the model knows the sign alone, and writes it into the next query
    const { result } = await w.ask('olivia', `select customer_no from customer where name = '${sign}'`, { scope })
    expect(result).toMatchObject({ kind: 'done', output: { rows: [[first!.customer_no]] } })
    const text = JSON.stringify(await w.events(scope.runId))
    expect(text).not.toContain('ada.lovelace')
    expect((await w.asked(scope)).map(({ values }) => values.includes('(hidden)'))).toEqual([false, true])
    // a query that cannot be asked says so without the value
    const wrong = await w.ask('olivia', `select nothing from customer where name = '${sign}'`, { scope })
    expect(wrong.result).toMatchObject({ kind: 'refused', code: 'bad_query' })
    expect(JSON.stringify([wrong.result, await w.events(scope.runId)])).not.toContain('ada.lovelace')
    // whoever writes the value themselves gets the line, and beside the query it stands as in every answer of this area
    const known = await w.ask('olivia', "select customer_no from customer where name = 'ada.lovelace@customer.test'", { scope })
    expect(known.result).toMatchObject({ kind: 'done', output: { rows: [[first!.customer_no]] } })
    expect((await w.asked(scope)).at(-1)!.values).toEqual([String(sign)])
    // one that a word of the refusal would quote, because the model forgot the quotes
    await w.shop.unsafe(`update ${w.place('customer')} set name1 = 'DE89370400440532013000' where cust_id = '${first!.customer_no}'`)
    const [iban] = rowsOf((await w.ask('olivia', "select name from customer where name like 'DE8937%'", { scope })).result)[0]!
    expect(iban).toStartWith('[iban ')
    const bare = await w.ask('olivia', `select customer_no from customer where name = ${iban}`, { scope })
    expect(bare.result).toMatchObject({ kind: 'refused', code: 'bad_query' })
    expect(JSON.stringify([bare.result, await w.events(scope.runId)])).not.toContain('DE89370400440532013000')
  } finally {
    w.content = DEFAULT_CONTENT_POLICY
    await w.shop.unsafe(`update ${w.place('customer')} set name1 = '${String(first!.name).replaceAll("'", "''")}' where cust_id = '${first!.customer_no}'`)
  }
})

test('the same question after a start of the program stands in the record once, and another one beside it', async () => {
  const scope = await w.newRun('olivia')
  const again = { scope, requestKey: 'ask/again' }
  const [first, second] = [await w.ask('olivia', 'select count(*) from order', again), (w.restart(), await w.ask('olivia', 'select count(*) from order', again))]
  expect([first.result.kind, second.result.kind]).toEqual(['done', 'done'])
  expect((await w.asked(scope)).length).toBe(1)
  await w.ask('olivia', 'select count(*) from product', { scope })
  expect((await w.asked(scope)).length).toBe(2)
})

test('a database that takes too long is told to stop, and the answer says what makes the question smaller', async () => {
  const lock = await w.shop.reserve()
  try {
    await lock.unsafe(`begin; lock table ${w.place('product')} in access exclusive mode`)
    const { result, scope } = await w.ask('olivia', 'select count(*) from product')
    expect(result).toMatchObject({ kind: 'failed', code: 'timeout' })
    expect((result as { message: string }).message).toMatch(/ It gets smaller with a time, such as the last month or with one group of rows instead of all of them\.$/)
    // it was sent, so the record says so
    expect((await w.asked(scope)).length).toBe(1)
  } finally {
    await lock.unsafe('rollback')
    lock.release()
  }
}, 30_000)

test('one question takes far less than 400 ms without the time of the model', async () => {
  const queries = ["select date_trunc('month', order_day), turnover from order where during('this year', 'last year') group by 1", 'select c.segment, turnover from order o join customer c on o.customer = c.customer_no group by c.segment', "select order_no, net_amount from order where state = 'open' order by 2 desc limit 20"]
  const times: number[] = []
  for (let at = 0; at < 30; at++) {
    const scope = await w.newRun('olivia')
    const began = performance.now()
    const { result } = await w.ask('olivia', queries[at % queries.length]!, { scope })
    times.push(performance.now() - began)
    expect(result.kind).toBe('done')
  }
  times.sort((a, b) => a - b)
  expect(times[Math.floor(times.length * 0.95)]!).toBeLessThan(400)
}, 60_000)
