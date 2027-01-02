/** A model asks about tables that lie in three systems (#2459): one answer, every gate of the gateway for each of them, and a record of who was asked what. On two real databases and a file. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, rowsFor } from '@nexgile/agent-spec/asked'
import { type ActionResult, type RunScope, type ToolCall, type ToolConnector, WAKE_WITHIN_MS } from '../../contracts/index.ts'
import { QUERIES } from '../../ontology-checks/__tests__/asked-world.ts'
import { answerOf, type AnswerTable } from '../../own-tables/answer.ts'
import { openConnections } from '../../store/testing/index.ts'
import { FIGURE_TABLES, FIGURES_TODAY, type FigureTable } from '../../testing/figures.ts'
import { type AskedWorld, askedWorld, ROLES } from './asked-world.ts'

let w: AskedWorld
beforeAll(async () => { w = await askedWorld(1_200, { isAcross: true }) }, 120_000)
afterAll(() => w?.drop(), 60_000)

const ACROSS = { things: [], connections: ['warehouse', 'crm', 'files'] }
/** The answer that somebody works out by hand for this person. */
function byHand(person: string, query: string): Array<Array<string | null>> | null {
  const { objects } = w.package
  const roles = ROLES[person]!
  const found = checkQuestion(query, askableOf(w.package, [...FIGURE_TABLES], FIGURES_TODAY, roles, ACROSS), { today: FIGURES_TODAY, limit: 1000 })
  if (!found.ok) return null
  return answerOf(found.question, (id): AnswerTable => ({ fields: objects[id]!.fields, rows: w.rows[id as FigureTable], zone: objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(objects[id]!, roles)!.where }), { today: FIGURES_TODAY, person: { id: person, email: `${person}@acme.test` } })
}
/** What goes to a connector from now on, in the order of its connections. */
function spied(): ToolCall[] {
  const calls: ToolCall[] = []
  const all = Object.assign(Object.create(w.connector) as ToolConnector, { read: (call: ToolCall, signal?: AbortSignal) => { calls.push(call); return w.connector.read(call, signal) } })
  w.parts.connectors = { of: async () => all }
  w.restart()
  return calls
}
const sorted = (lines: unknown): unknown => (Array.isArray(lines) ? lines.map((line) => JSON.stringify(line)).sort() : lines)

const BY_SEGMENT = 'select c.segment, turnover from order o join customer c on o.customer = c.customer_no group by c.segment'
const LATE = "select c.name, count(*) from complaint k join order o on k.about_no = o.order_no join customer c on o.customer = c.customer_no where k.about = 'order' and k.reason = 'late' group by c.name order by 2 desc, 1"

/** As long as `work` lasts, the first orders are from a customer whom the other system does not have. */
const without = async (many: number, work: () => Promise<void>) => {
  const [table, numbers] = [w.place('order'), w.rows.order.slice(0, many).map(({ order_no }) => `'${order_no}'`).join(', ')]
  const [name, number] = ['customer', 'order_no'].map((field) => columnOf('order', field)) as [string, string]
  await w.shop.unsafe(`create table kept_orders as select ${number} as n, ${name} as c from ${table} where ${number} in (${numbers}); update ${table} set ${name} = 'C-9999' where ${number} in (${numbers})`)
  try { await work() } finally { await w.shop.unsafe(`update ${table} set ${name} = k.c from kept_orders k where ${number} = k.n; drop table kept_orders`) }
}
const columnOf = (object: FigureTable, field: string): string => (w.package.objects[object]!.fields[field] as { column?: string }).column ?? field
const partnersIn = async (scope: RunScope) => (await w.together(scope)).flatMap((one) => (one.v === 3 ? one.partners : []))
const notesOf = (result: ActionResult): string => ((result as { notes?: string[] }).notes ?? []).join(' ')

/** So many questions of the figures, and some that only make sense over several systems. */
const MORE = [
  LATE, BY_SEGMENT,
  'select c.name, count(*), sum(o.net_amount) from order o left join customer c on o.customer = c.customer_no group by c.name',
  "select c.name, sum(i.amount) from customer c left join invoice i on i.customer = c.customer_no and i.paid_day is null group by c.name order by 2 desc nulls last, 1 limit 10",
  "select name from customer c where exists (select 1 from order o where o.customer = c.customer_no and o.state = 'cancelled') order by 1",
  "select order_no from order where order_no in (select about_no from complaint where about = 'order' and reason = 'broken') order by 1 desc limit 20",
  'select count(*) from complaint', 'select c.city, count(distinct o.order_no) from order o join customer c on o.customer = c.customer_no where c.city is not null group by c.city order by 2 desc, 1',
]
test('each question has the answer that it has over one database, for each person', async () => {
  const across = askableOf(w.package, [...FIGURE_TABLES], FIGURES_TODAY, ROLES.olivia!, ACROSS)
  let [answered, several] = [0, 0]
  for (const person of ['olivia', 'mia', 'eddie']) {
    for (const query of [...QUERIES, ...MORE]) {
      const wanted = byHand(person, query)
      const { result, scope } = await w.ask(person, query)
      const got = result.kind === 'done' ? (result.output as { rows: unknown[] }).rows : [result.kind, (result as { code: string }).code]
      const checked = checkQuestion(query, across, { today: FIGURES_TODAY, limit: 1000 })
      // an order that the query does not say is none
      const isOrdered = checked.ok && checked.question.order.length > 0
      const told = (lines: unknown) => (isOrdered ? lines : sorted(lines))
      expect([person, query, told(got)]).toEqual([person, query, told(wanted === null ? ['refused', 'bad_query'] : wanted.slice(0, checked.ok ? checked.question.limit : 0))])
      if (wanted) answered++
      const together = await w.together(scope)
      if (together.length > 0) several++
      if (together.length > 0) expect([query, together.length, (await w.asked(scope)).length]).toEqual([query, 1, together[0]!.sources.filter(({ times }) => times > 0).length])
    }
  }
  // for Mia and Eddie some have no answer at all
  expect(answered).toBeGreaterThan(200)
  expect(several).toBeGreaterThan(20)
}, 300_000)

test('the record says what each system was asked and how it was put together, and no key, no value of a row and no row', async () => {
  const { result, scope } = await w.ask('olivia', LATE)
  expect(await w.typesOf(scope)).toEqual(['action.asked', 'database.asked', 'database.asked', 'database.asked', 'database.put_together', 'action.done'])
  const asked = await w.asked(scope)
  expect(asked.map(({ part, connection, system, tables, person }) => [part, connection, system, tables, person])).toEqual([['p0', 'files', 'tables', ['complaint'], 'olivia'], ['p1', 'warehouse', 'postgresql', ['order'], 'olivia'], ['p2', 'crm', 'postgresql', ['customer'], 'olivia']])
  const [told] = await w.together(scope)
  const { rows } = (result as unknown as { output: { rows: string[][] } }).output
  expect(told).toMatchObject({ things: [], rows: rows.length, code: null, together: { memoryBytes: expect.any(Number) }, sources: [{ id: 'p0', title: 'Complaints', times: 1, keys: null }, { id: 'p1', title: 'Orders', times: 1 }, { id: 'p2', title: 'Customers', times: 1 }] })
  expect(told!.sources.every((one) => one.rows > 0 && one.bytes > 0 && one.ms >= 0)).toBeTrue()
  const text = JSON.stringify([asked, told])
  expect(w.rows.customer.filter(({ name, customer_no }) => text.includes(JSON.stringify(name)) || text.includes(String(customer_no)))).toEqual([])
  expect(text).not.toMatch(/O-\d{6}/)
  // the answer says that a part came from a file, and how fresh it is
  expect((result as { notes?: string[] }).notes?.join(' ')).toContain('came as a file with the agent')
})

test('the record says on which entries of the map the answer rests, and from when each of them counted there (#2471)', async () => {
  const before = w.package
  const at = '2026-12-12T09:41:00.000Z'
  w.package = { ...before, objects: { ...before.objects, customer: { ...before.objects['customer']!, company_map: at } as never }, numbers: { ...before.numbers, turnover: { ...before.numbers['turnover']!, company_map: at } as never } }
  w.restart()
  try {
    const { result, scope } = await w.ask('olivia', BY_SEGMENT)
    expect(result.kind).toBe('done')
    const [told] = (await w.together(scope)).flatMap((one) => (one.v === 1 ? [] : [one]))
    expect(told!.map).toEqual(expect.arrayContaining([{ entry: 'object/order', title: 'Orders', from: null }, { entry: 'object/customer', title: 'Customers', from: at }, { entry: 'number/turnover', title: before.numbers['turnover']!.title, from: at }]))
    // nothing of the map that the question did not use
    expect(told!.map.filter(({ entry }) => entry.startsWith('object/')).map(({ entry }) => entry).sort()).toEqual(['object/customer', 'object/order'])
  } finally {
    w.package = before
    w.restart()
  }
})

test('a word that says when the business year begins is one of them, when a question asks for such a year (#2215)', async () => {
  const before = w.package
  const at = '2026-12-12T09:41:00.000Z'
  w.package = { ...before, words: { ...before.words, year: { id: 'year', title: 'Fiscal year', description: 'The twelve months by which we count.', business_year: { begins_in: 4 }, company_map: at, state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } as never } }
  w.restart()
  try {
    const restsOn = async (query: string) => {
      const { result, scope } = await w.ask('olivia', query)
      expect([query, result.kind]).toEqual([query, 'done'])
      return (await w.together(scope)).flatMap((one) => (one.v === 1 ? [] : one.map)).filter(({ entry }) => entry.startsWith('word/'))
    }
    const during = (words: string) => BY_SEGMENT.replace(/( group by)/i, ` where during(o.order_day, '${words}')$1`)
    expect(await restsOn(during('last business year'))).toEqual([{ entry: 'word/year', title: 'Fiscal year', from: at }])
    expect(await restsOn(during('last year'))).toEqual([])
  } finally {
    w.package = before
    w.restart()
  }
})

test('so is the word that says which days are working days, when a question counts them from one system to another (#2215)', async () => {
  const before = w.package
  const at = '2026-12-12T09:41:00.000Z'
  w.package = { ...before, words: { ...before.words, day: { id: 'day', title: 'Working day', description: 'The days on which our warehouse sends parcels.', working_days: { days_off: ['2026-12-24'] }, company_map: at, state: 'approved', source: { kind: 'person', ref: 'The head of logistics' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } } } } as never
  w.restart()
  try {
    const restsOn = async (query: string) => {
      const { result, scope } = await w.ask('olivia', query)
      expect([query, result.kind]).toEqual([query, 'done'])
      return (await w.together(scope)).flatMap((one) => (one.v === 1 ? [] : one.map)).filter(({ entry }) => entry.startsWith('word/'))
    }
    const counted = (name: string) => BY_SEGMENT.replace(/select /i, `select avg(${name}(o.order_day, o.shipped_day)), `)
    expect(await restsOn(counted('working_days_between'))).toEqual([{ entry: 'word/day', title: 'Working day', from: at }])
    expect(await restsOn(counted('days_between'))).toEqual([])
    // how much there is of something per working day, where the program that joins the two systems counts them
    expect(await restsOn(BY_SEGMENT.replace('turnover', 'turnover / working_days() as per_day').replace('group by', "where during(o.order_day, '2026') group by"))).toEqual([{ entry: 'word/day', title: 'Working day', from: at }])
  } finally {
    w.package = before
    w.restart()
  }
})

test('a question that cannot be planned over several systems is refused, and the record says that somebody wanted to know it', async () => {
  const before = w.package
  const HEAD = { state: 'approved', source: { kind: 'person', ref: 'The head of sales' }, owner: 'role:sales-head', valid: { from: '2026-01-01', until: null } }
  const { customer } = before.objects
  const { customer_no, city } = customer!.fields
  const account = { ...customer!, id: 'account', title: 'Accounts', questions: { ...customer!.questions!, connection: 'warehouse' }, fields: { customer_no: customer_no!, branch: city! } }
  w.package = {
    ...before, objects: { ...before.objects, account: account as never },
    things: { client: { id: 'client', title: 'Client', ...HEAD, in: { crm: { object: 'customer', key: 'customer_no' }, warehouse: { object: 'account', key: 'customer_no' } } } } as never,
    reads: { ...before.reads, 'ask-figures': { ...before.reads['ask-figures']!, call: { ...before.reads['ask-figures']!.call, things: ['client'] } as never } },
  }
  w.restart()
  try {
    const calls = spied()
    const { result, scope } = await w.ask('olivia', "select o.order_no, c.segment from order o left join client c on c.customer_no = o.customer and (c.segment = 'trade' or c.branch = 'Kiel')")
    expect(result).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('A condition behind ON compares what two sources say about "Client"') })
    expect([calls, await w.asked(scope)]).toEqual([[], []])
    expect(await w.together(scope)).toMatchObject([{ sources: [], things: ['client'], rows: null, together: null, code: 'bad_query', map: [{ entry: 'thing/client', title: 'Client', from: null }, { entry: 'object/order' }, { entry: 'link/order-customer' }] }])
    // one that nobody can read is no question over several of them
    const wrong = await w.ask('olivia', 'select c.nothing from customer c')
    expect([wrong.result.kind, await w.together(wrong.scope)]).toEqual(['refused', []])
  } finally {
    w.package = before
    w.restart()
  }
})

test('a part that only needs the rows of some keys gets them, and the record says how many and not which', async () => {
  const query = "select o.order_no, c.name from order o join customer c on o.customer = c.customer_no where o.order_no in ('O-000001', 'O-000002', 'O-000003') order by 1"
  const calls = spied()
  const { result, scope } = await w.ask('olivia', query)
  expect((result as unknown as { output: { rows: unknown } }).output.rows).toEqual(byHand('olivia', query)!)
  const buyers = new Set(w.rows.order.slice(0, 3).map(({ customer }) => customer))
  // the orders are found by their own key, so they come first, and then no customer but theirs
  expect(calls.map(({ connection, operation }) => [connection, (operation as unknown as { part: { among: { keys: string[] } | null } }).part.among?.keys.length ?? null])).toEqual([['warehouse', null], ['crm', buyers.size]])
  expect((await w.together(scope))[0]!.sources).toMatchObject([{ id: 'p0', rows: 3, keys: null }, { id: 'p1', rows: buyers.size, keys: { count: buyers.size, from: 'p0' } }])
  expect(JSON.stringify([await w.asked(scope), await w.together(scope)])).not.toMatch(/C-\d{4}/)
})

describe('what holds a question back holds it back for each of its systems', () => {
  const nothingAsked = async (work: () => Promise<{ result: ActionResult; scope: RunScope }>): Promise<ActionResult> => {
    const calls = spied()
    const { result, scope } = await work()
    expect([calls, await w.asked(scope), await w.together(scope)]).toEqual([[], [], []])
    return result
  }
  const has = async (more: Partial<AskedWorld>, work: () => Promise<void>) => {
    const before = { stop: w.stop, package: w.package }
    Object.assign(w, more)
    w.restart()
    try { await work() } finally { Object.assign(w, before); w.restart() }
  }

  test('a stop of any one of them', async () => {
    for (const connection of ['warehouse', 'crm', 'files']) {
      await has({ stop: (asked) => (asked.connection === connection ? ({ stopId: 'stop-1', scope: { kind: 'connection', connection }, reason: 'The numbers look wrong.' } as never) : null) }, async () => {
        expect([connection, await nothingAsked(() => w.ask('olivia', LATE))]).toMatchObject([connection, { kind: 'refused', code: 'stopped' }])
      })
    }
  })

  test('the access of the agent to any one of them', async () => {
    const { store } = w.people.t
    for (const lacks of ['warehouse', 'crm']) {
      const { connections } = w.package.connections!
      await openConnections(store, 'finance', { ...w.package, connections: { ...w.package.connections!, connections: Object.fromEntries(Object.entries(connections).filter(([name]) => name !== lacks)) } })
      try {
        expect(await nothingAsked(() => w.ask('olivia', LATE))).toMatchObject({ kind: 'refused', code: 'no_access', message: `You may not use the system "${lacks}" in this area, and this question needs it.` })
      } finally { await openConnections(store, 'finance', w.package) }
    }
    expect((await w.ask('olivia', LATE)).result.kind).toBe('done')
  })

  test('the account of the person in any one of them, and each gets the account of that person', async () => {
    const people = { ready: new Set<string>(), asked: [] as string[], look: (_: string, connection: string, person: string) => Promise.resolve(people.ready.has(`${connection} ${person}`) ? ('ready' as const) : ('missing' as const)), ask: ({ connection }: { connection: string }) => { people.asked.push(connection); return Promise.resolve({ kind: 'needs_access' as const, questionId: `q-${connection}` }) } }
    const whole = structuredClone(w.package)
    whole.connections!.connections.crm!.access = 'person'
    Object.assign(whole.reads['ask-figures']!.call, { person: 'row_rules' })
    const customers = w.place('customer')
    await has({ package: whole }, async () => {
      w.parts.personAccess = people as never
      w.restart()
      try {
        expect(await nothingAsked(() => w.ask('olivia', LATE))).toEqual({ kind: 'needs_access', questionId: 'q-crm' })
        people.ready.add('crm olivia')
        // that system gives nobody a row as long as it does not know whose they are
        expect((await w.ask('olivia', LATE)).result).toMatchObject({ kind: 'refused', code: 'no_row_rules', message: expect.stringContaining('"Customers" in the connection "crm": ') })
        await w.crm.unsafe(`alter table ${customers} enable row level security; create policy own on ${customers} using (current_setting('nexgile.person', true) = 'olivia' and cust_id like '%1')`)
        const calls = spied()
        const { result, scope } = await w.ask('olivia', LATE)
        // somebody with an account of their own sees what it sees, so nobody says that a customer is missing (#2461)
        expect((await partnersIn(scope)).map(({ partner, level, why, without: none }) => [partner.object, level, why, none])).toEqual([['customer', 'not_counted', 'rights', null], ['order', 'none', null, 0]])
        const own = new Set(w.rows.customer.filter(({ customer_no }) => String(customer_no).endsWith('1')).map(({ name }) => name))
        expect((result as unknown as { output: { rows: string[][] } }).output.rows).toEqual((byHand('olivia', LATE) as string[][]).filter(([name]) => own.has(name!)))
        // nobody else's account, and none for a system that has its own
        expect(calls.map(({ connection, forPerson, operation }) => [connection, forPerson, operation.person])).toEqual([["warehouse", null, undefined], ["crm", "olivia", "row_rules"]] as never)
        expect(await nothingAsked(() => w.ask('mia', 'select c.name, count(*) from order o join customer c on o.customer = c.customer_no group by c.name'))).toMatchObject({ kind: 'needs_access' })
      } finally {
        delete w.parts.personAccess
        await w.crm.unsafe(`drop policy if exists own on ${customers}; alter table ${customers} disable row level security`)
      }
    })
  })

  test('the account of the person, and nothing about them in the call: the map says which rows count, and what the database rules itself holds beside it', async () => {
    const whole = structuredClone(w.package)
    whole.connections!.connections.crm!.access = 'person'
    const customers = w.place('customer')
    await has({ package: whole }, async () => {
      w.parts.personAccess = { look: () => Promise.resolve('ready') } as never
      w.restart()
      const linesOf = async () => ((await w.ask('olivia', LATE)).result as unknown as { output: { rows: string[][] } }).output.rows
      try {
        const calls = spied()
        expect(await linesOf()).toEqual(byHand('olivia', LATE) as string[][])
        expect(calls.map(({ connection, forPerson, operation }) => [connection, forPerson, operation.person])).toEqual([['warehouse', null, undefined], ['crm', 'olivia', undefined]] as never)
        await w.crm.unsafe(`alter table ${customers} enable row level security; create policy own on ${customers} using (current_setting('nexgile.person', true) = 'olivia' and cust_id like '%1')`)
        const own = new Set(w.rows.customer.filter(({ customer_no }) => String(customer_no).endsWith('1')).map(({ name }) => name))
        expect(await linesOf()).toEqual((byHand('olivia', LATE) as string[][]).filter(([name]) => own.has(name!)))
      } finally {
        delete w.parts.personAccess
        await w.crm.unsafe(`drop policy if exists own on ${customers}; alter table ${customers} disable row level security`)
      }
    })
  })

  test('the settings of any one of them, and a class that does not go there, also when that comes between our look and the question', async () => {
    const { connectors } = w.parts
    try {
      for (const connection of ['warehouse', 'crm']) {
        for (const isLate of [false, true]) {
          for (const why of ['settings', 'class'] as const) {
            const calls: ToolCall[] = []
            const all = Object.assign(Object.create(w.connector) as ToolConnector, { read: (call: ToolCall, signal?: AbortSignal) => { calls.push(call); return w.connector.read(call, signal) } })
            let looks = 0
            const isClosed = (what: typeof why, account: string): boolean => why === what && account === connection && looks++ >= (isLate ? 1 : 0)
            w.parts.connectors = { of: async (_, account) => (isClosed('settings', account) ? null : all) }
            w.parts.whyNotTo = async (_, __, account) => (isClosed('class', account) ? 'Nothing of this class goes there.' : null)
            w.restart()
            const { result, scope } = await w.ask('olivia', LATE)
            const [kind, code] = { settings: [['refused', 'unavailable'], ['failed', 'no_connection']], class: [['refused', 'not_for_class'], ['failed', 'no_access']] }[why][isLate ? 1 : 0]!
            expect([connection, isLate, why, result]).toMatchObject([connection, isLate, why, { kind, code, message: expect.stringContaining(why === 'settings' ? `The connection "${connection}" is not set up in this area.` : 'Nothing of this class goes there.') }])
            expect([calls, await w.asked(scope)]).toEqual([[], []])
            // who had begun with it says in the record that no source was asked
            const told = await w.together(scope)
            expect(told.map((one) => [one.code, one.rows, one.together, one.sources.filter(({ times }) => times > 0)])).toEqual(isLate ? [[code, null, null, []]] : [])
          }
        }
      }
    } finally {
      w.parts.connectors = connectors
      delete w.parts.whyNotTo
      w.restart()
    }
  })

  test('a policy, a person without a role, and nobody', async () => {
    const policies = Object.fromEntries(Object.entries(w.package.policies).map(([name, text]) => [name, text.replace('principal in Role::"finance-lead" ||', '')]))
    await has({ package: { ...w.package, policies } }, async () => expect(await nothingAsked(() => w.ask('olivia', LATE))).toMatchObject({ kind: 'refused', code: 'not_allowed' }))
    expect((await nothingAsked(() => w.ask('nora', LATE))).kind).toBe('refused')
    expect(await nothingAsked(() => w.ask(null, LATE))).toMatchObject({ kind: 'refused', code: 'no_person' })
  })
})

test('with the part off, a question over one of the systems is answered, and one over several is refused with the name of the part', async () => {
  const may = w.parts.mayAskAcross!
  w.parts.mayAskAcross = undefined
  w.restart()
  try {
    const calls = spied()
    const { result, scope } = await w.ask('olivia', BY_SEGMENT)
    expect(result).toMatchObject({ kind: 'refused', code: 'several_sources', message: expect.stringContaining('presses "Turn on" beside "Questions across sources"') })
    expect([calls, await w.asked(scope), await w.together(scope)]).toEqual([[], [], []])
    // also one that is not the connection of the read. The file of the package is asked where the package is, and by no connection of the area
    for (const [query, asked] of [['select count(*) from order', ['warehouse']], ['select count(*) from customer', ['crm']], ['select count(*) from complaint', []]] as const) {
      const one = await w.ask('olivia', query)
      expect([query, (one.result as unknown as { output: { rows: unknown } }).output.rows, calls.splice(0).map((call) => call.connection)]).toEqual([query, byHand('olivia', query)!, [...asked]])
    }
  } finally {
    w.parts.mayAskAcross = may
    w.restart()
  }
})

describe('a number that is made of several systems (#2462)', () => {
  const HEAD = { state: 'approved', source: { kind: 'person', ref: 'The head of sales' }, owner: 'role:sales-head', valid: { from: '2026-01-01', until: null } } as const
  const number = (id: string, title: string, more: object) => ({ [id]: { id, title, ...HEAD, ...more } })
  const withNumbers = (): AskedWorld['package'] => ({
    ...w.package,
    things: {
      sale: { id: 'sale', title: 'Sale', ...HEAD, in: { shop: { object: 'order', key: 'order_no' } } }, buyer: { id: 'buyer', title: 'Buyer', ...HEAD, in: { crm: { object: 'customer', key: 'customer_no' } } },
    } as unknown as AskedWorld['package']['things'],
    reads: { ...w.package.reads, 'ask-figures': { ...w.package.reads['ask-figures']!, call: { ...w.package.reads['ask-figures']!.call, things: ['sale', 'buyer'] } as never } },
    numbers: {
      ...w.package.numbers, ...number('complaints', 'Number of complaints', { object: 'complaint', formula: 'count()' }), ...number('placed', 'Orders placed', { object: 'order', formula: 'count()', day: 'order_day' }),
      ...number('invoiced', 'Invoiced', { object: 'invoice', formula: 'sum(amount)', where: 'currency == "EUR"', unit: 'EUR' }),
      ...number('complaints-per-1000', 'Complaints for each 1,000 orders', { thing: 'sale', formula: '1000 * complaints / placed' }), ...number('invoiced-share', 'Share of the turnover that is invoiced', { thing: 'buyer', formula: 'invoiced / turnover' }),
    } as AskedWorld['package']['numbers'],
  })
  const has = async (work: () => Promise<void>) => {
    const before = w.package
    w.package = withNumbers()
    w.restart()
    try { await work() } finally { w.package = before; w.restart() }
  }
  const sum = (rows: readonly Record<string, unknown>[], field: string): number => rows.reduce((all, row) => all + Number(row[field]), 0)

  test('is what somebody works out by hand, in one line of the record with a part for each system', () => has(async () => {
    const { order, complaint, invoice, customer } = w.rows
    const sold = order.filter(({ state }) => state !== 'cancelled')
    const { result, scope } = await w.ask('olivia', 'select complaints_per_1000, placed')
    const [[per, placed]] = (result as unknown as { output: { rows: [[string, string]] } }).output.rows
    expect([Number(per).toFixed(3), Number(placed)]).toEqual([((1_000 * complaint.length) / order.length).toFixed(3), order.length])
    expect(await w.together(scope)).toMatchObject([{ rows: 1, code: null, sources: [{ id: 'p0' }, { id: 'p1' }] }])
    // the file of the package is no database, and each of the others has written down its statement
    expect((await w.asked(scope)).map(({ part }) => part).sort()).toEqual(['p0', 'p1'])
    const lines = (await w.linesOf('olivia', 'select b.segment, invoiced_share, turnover from buyer b group by 1')) as string[][]
    const own = (segment: string) => new Set(customer.filter((one) => one.segment === segment).map(({ customer_no }) => customer_no))
    for (const [segment, share, turnover] of lines) {
      const [all, given] = [sum(sold.filter((one) => own(segment!).has(one.customer!)), 'net_amount'), sum(invoice.filter((one) => one.currency === 'EUR' && own(segment!).has(one.customer!)), 'amount')]
      expect([segment, Math.abs(Number(share) - given / all) < 0.0001, Number(turnover).toFixed(2)]).toEqual([segment, true, all.toFixed(2)])
    }
    expect(lines.length).toBeGreaterThan(1)
  }))

  test('has no answer for somebody who may not ask one of them, and nothing is asked', () => has(async () => {
    for (const person of ['mia', 'kim', 'nora']) {
      const calls = spied()
      const { result, scope } = await w.ask(person, 'select complaints_per_1000')
      expect([person, result.kind, calls, await w.asked(scope), await w.together(scope)]).toEqual([person, 'refused', [], [], []])
      expect((result as { message: string }).message).not.toMatch(/warehouse|crm|files/)
    }
  }))

  test('of all complaints and of some orders alone says that the two are not about the same (#2461)', () => has(async () => {
    w.package = structuredClone(w.package)
    w.package.objects['complaint']!.questions!.rows!.push({ who: 'role:sales-de', all: true })
    w.restart()
    const told = async (person: string, query: string) => { const { result } = await w.ask(person, query); expect([query, result.kind]).toEqual([query, 'done']); return notesOf(result).includes('So they are not about the same') }
    expect(notesOf((await w.ask('mia', 'select complaints_per_1000')).result)).toContain('"Number of complaints" counts all rows, and "Orders placed" only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong. Say this right beside the number.')
    expect([await told('mia', 'select complaints_per_1000'), await told('mia', 'select placed from order'), await told('olivia', 'select complaints_per_1000')]).toEqual([true, false, false])
  }))

  test('by the names of one system says so, when a link leads to them from another one with names of its own (#2515)', () => has(async () => {
    w.package = structuredClone(w.package)
    const { city } = w.package.objects['customer']!.fields, { region } = w.package.objects['order']!.fields
    Object.assign(city!, { enum: ['Lyon', 'Graz'], agents_may: ['show', 'group', 'join'] })
    Object.assign(region!, { agents_may: ['show', 'group', 'join'] })
    w.package.links['order-city'] = { ...w.package.links['order-customer']!, id: 'order-city', from: { object: 'order', fields: ['region'] }, to: { object: 'customer', fields: ['city'] } }
    w.restart()
    const told = async (query: string) => { const { result } = await w.ask('olivia', query); expect([query, result.kind]).toEqual([query, 'done']); return notesOf(result) }
    expect(await told('select region, count(*) from order group by region')).toContain('has names of its own for the same ones, such as "Lyon" and "Graz".')
    expect(await told('select state, count(*) from order group by state')).not.toContain('names of its own')
  }))

  test('is refused with the name of the part when it is off', () => has(async () => {
    const may = w.parts.mayAskAcross!
    w.parts.mayAskAcross = undefined
    w.restart()
    try {
      const calls = spied()
      expect((await w.ask('olivia', 'select complaints_per_1000')).result).toMatchObject({ kind: 'refused', code: 'several_sources' })
      expect(calls).toEqual([])
      // one of a single system is asked there
      expect(await w.linesOf('olivia', 'select complaints from complaint')).toEqual([[String(w.rows.complaint.length)]])
    } finally { w.parts.mayAskAcross = may; w.restart() }
  }))

  test('has its rows without a partner in a line of their own, and they are said once for all of its sums (#2461)', () => has(() => without(300, async () => {
    const { result, scope } = await w.ask('olivia', 'select b.segment, turnover, placed from buyer b group by 1')
    const { rows } = (result as unknown as { output: { rows: Array<Array<string | null>> } }).output
    const lost = w.rows.order.slice(0, 300).filter(({ state }) => state !== 'cancelled')
    const line = rows.find(([segment]) => segment === null)!
    expect([Number(line[1]).toFixed(2), line[2]]).toEqual([sum(lost, 'net_amount').toFixed(2), '300'])
    // one sum is over 1,200 orders, the other one over those that nobody has cancelled
    expect((await w.together(scope))[0]!.sources.filter(({ tables }) => tables.includes('order'))).toHaveLength(2)
    expect(await partnersIn(scope)).toMatchObject([{ kind: 'empty', of: { object: 'order' }, level: 'beside' }])
    expect(notesOf(result).split('have no "Customers"')).toHaveLength(2)
  })))

  test('has no answer at all when one system does not answer', () => has(async () => {
    const { crm } = w.connections
    w.connections.crm = { ...crm!, settings: { ...crm!.settings, port: 1 } as never }
    try {
      const { result } = await w.ask('olivia', 'select b.segment, invoiced_share from buyer b group by 1')
      expect(result).toMatchObject({ kind: 'failed', message: expect.stringContaining('in the connection "crm": ') })
      expect(result).not.toHaveProperty('output')
    } finally { w.connections.crm = crm! }
  }))
})

describe('rows that have no partner in another system (#2461)', () => {
  const BY_CUSTOMER = 'select c.name, count(*), sum(o.net_amount) from order o left join customer c on o.customer = c.customer_no group by c.name'
  const ORDERS = '"Orders" in the connection "warehouse"'
  const CUSTOMERS = '"Customers" in the connection "crm"'
  const changed = async (change: (pkg: AskedWorld['package']) => void, work: () => Promise<void>) => {
    const before = w.package
    w.package = structuredClone(before)
    change(w.package)
    w.restart()
    try { await work() } finally { w.package = before; w.restart() }
  }

  test('a few are said in the notes, more than 2 % beside the number, and above 20 % there is no number', async () => {
    const orders = w.rows.order.length
    const all = (await w.linesOf('olivia', BY_SEGMENT)) as string[][]
    for (const [many, level] of [[1, 'below'], [24, 'below'], [25, 'beside'], [240, 'beside'], [241, 'no_number']] as const) {
      await without(many, async () => {
        const { result, scope } = await w.ask('olivia', 'select c.segment, count(*) from order o join customer c on o.customer = c.customer_no group by c.segment')
        const share = (100 * many) / orders
        expect([many, await partnersIn(scope)]).toEqual([many, [{
          kind: 'lost', of: { connection: 'warehouse', object: 'order', title: 'Orders' }, partner: { connection: 'crm', object: 'customer', title: 'Customers' }, link: 'order-customer', rows: orders, without: many, keys: 1, share, level, why: null,
        }]])
        if (level === 'no_number') {
          expect(result).toMatchObject({ kind: 'refused', code: 'no_partner', message: expect.stringContaining(`Only 959 of 1,200 rows of ${ORDERS} have a ${CUSTOMERS}. 20.1 % would be missing, and the map allows 20 % at most`) })
          expect(await w.together(scope)).toMatchObject([{ v: 3, rows: null, together: null, code: 'no_partner' }])
          expect((await w.typesOf(scope)).at(-1)).toBe('action.refused')
          return
        }
        expect(result.kind).toBe('done')
        expect((result as unknown as { output: { rows: string[][] } }).output.rows.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(orders - many)
        expect(notesOf(result)).toContain(many === 1 ? `1 of 1,200 rows of ${ORDERS} (< 0.1 %) has no ${CUSTOMERS}, so it is not in this answer.` : `${many} of 1,200 rows of ${ORDERS} (${share.toFixed(share === 2 || share === 20 ? 0 : 1)} %) have no ${CUSTOMERS}, so they are not in this answer. They ask for 1 that is not there.`)
        expect(notesOf(result).includes('Say this right beside the number.')).toBe(level === 'beside')
      })
    }
    // and nothing is said when everything has its partner
    const { result, scope } = await w.ask('olivia', BY_SEGMENT)
    expect([(result as unknown as { output: { rows: string[][] } }).output.rows.length, notesOf(result), (await partnersIn(scope)).map(({ level, without: none }) => [level, none])]).toEqual([all.length, '', [['none', 0]]])
  }, 120_000)

  test('what is there with an empty place gives a number, however many they are, and so does a list', () => without(400, async () => {
    const { result, scope } = await w.ask('olivia', BY_CUSTOMER)
    expect([result.kind, await partnersIn(scope)]).toMatchObject(['done', [{ kind: 'empty', without: 400, level: 'beside' }]])
    expect(notesOf(result)).toContain(`400 of 1,200 rows of ${ORDERS} (33 %) have no ${CUSTOMERS}, so what comes from there is empty for them.`)
    const list = await w.ask('olivia', 'select o.order_no, c.name from order o join customer c on o.customer = c.customer_no order by 1 limit 5')
    expect([list.result.kind, await partnersIn(list.scope)]).toMatchObject(['done', [{ kind: 'lost', without: 400, level: 'beside' }]])
  }))

  test('the map says for a link how many may be missing', () => without(300, async () => {
    const withBorders = (missing: object) => (pkg: AskedWorld['package']) => { Object.assign(pkg.links!['order-customer']!, { missing }) }
    await changed(withBorders({ beside: 30, no_number: 50 }), async () => {
      const { result, scope } = await w.ask('olivia', BY_SEGMENT)
      expect([result.kind, (await partnersIn(scope))[0]!.level]).toEqual(['done', 'below'])
    })
    await changed(withBorders({ no_number: 5 }), async () => expect((await w.ask('olivia', BY_SEGMENT)).result).toMatchObject({ kind: 'refused', code: 'no_partner', message: expect.stringContaining('the map allows 5 % at most') }))
  }))

  test('a key without a value has no partner, and is none that somebody asks for', async () => {
    const [table, name, number] = [w.place('order'), columnOf('order', 'customer'), columnOf('order', 'order_no')]
    await w.shop.unsafe(`alter table ${table} alter column ${name} drop not null`)
    await without(30, async () => {
      await w.shop.unsafe(`update ${table} set ${name} = null where ${number} in (${w.rows.order.slice(0, 10).map(({ order_no }) => `'${order_no}'`).join(', ')})`)
      const { result, scope } = await w.ask('olivia', BY_SEGMENT)
      expect([result.kind, (await partnersIn(scope)).map(({ keys }) => keys)]).toEqual(['done', [1]])
      expect(notesOf(result)).toContain('They ask for 1 that is not there.')
    })
  })

  test('nobody is told that a row is missing where they may see only some of them, and the answer stays', async () => {
    const query = "select count(*) from complaint k join order o on k.about_no = o.order_no where k.about = 'order'"
    await changed((pkg) => pkg.objects['complaint']!.questions!.rows!.push({ who: 'role:sales-de', all: true }), async () => {
      const { result, scope } = await w.ask('mia', query)
      expect([result.kind, await partnersIn(scope)]).toMatchObject(['done', [{ of: { object: 'complaint' }, partner: { object: 'order' }, rows: null, without: null, keys: null, share: null, level: 'not_counted', why: 'rights' }]])
      expect(notesOf(result)).toContain(`Nobody counted how many rows of "Complaints" in the connection "files" have no ${ORDERS}, because the person who asks may see only some rows there.`)
      expect(JSON.stringify(await w.together(scope))).not.toContain('"share":0')
    })
  })

  test('what is asked only to count them has a name of its own in the record, and when its source says no, the answer stays', async () => {
    const query = "select count(*) from order o join customer c on o.customer = c.customer_no where c.segment = 'trade'"
    const wanted = byHand('olivia', query)!
    await without(30, async () => {
      const { scope } = await w.ask('olivia', query)
      const [told] = await w.together(scope)
      expect(told!.sources.map(({ id }) => id)).toEqual(['p0', 'p1', 'x2', 'x3'])
      expect((await w.asked(scope)).map(({ part }) => part).sort()).toEqual(['p0', 'p1', 'x2', 'x3'])
      expect(await partnersIn(scope)).toMatchObject([{ rows: w.rows.order.length, without: 30 }])
    })
    const own = Object.assign(Object.create(w.connector) as ToolConnector, {
      read: (call: ToolCall, signal?: AbortSignal) => ((call.operation as unknown as { asks: { where: unknown } }).asks.where === null && call.connection === 'crm' ? Promise.resolve({ kind: 'failed', code: 'not_reachable', message: 'Away.' }) : w.connector.read(call, signal)),
    })
    w.parts.connectors = { of: async () => own }
    w.restart()
    try {
      const { result, scope } = await w.ask('olivia', query)
      expect((result as unknown as { output: { rows: unknown } }).output.rows).toEqual(wanted)
      expect(await partnersIn(scope)).toMatchObject([{ level: 'not_counted', why: 'failed' }])
      expect(notesOf(result)).toContain('because a source gave no answer to it in time.')
    } finally {
      w.parts.connectors = { of: async () => w.connector }
      w.restart()
    }
  })
})

describe('when a system does not answer, nobody gets half an answer', () => {
  test('a system that is away is named, and the others stop', async () => {
    const { crm } = w.connections
    w.connections.crm = { ...crm!, settings: { ...crm!.settings, port: 1 } as never }
    try {
      const { result, scope } = await w.ask('olivia', LATE)
      expect(result).toMatchObject({ kind: 'failed', message: expect.stringContaining('"Customers" in the connection "crm": ') })
      expect((await w.typesOf(scope)).at(-1)).toBe('action.failed')
      expect(result).not.toHaveProperty('output')
    } finally { w.connections.crm = crm! }
  })

  test('one that takes too long is told to stop, and the record says how far it came', async () => {
    const lock = await w.crm.reserve()
    try {
      await lock.unsafe(`begin; lock table ${w.place('customer')} in access exclusive mode`)
      const { result, scope } = await w.ask('olivia', LATE)
      expect(result).toMatchObject({ kind: 'failed', code: 'timeout', message: expect.stringMatching(/^"Customers" in the connection "crm": .* It gets smaller with /) })
      expect(await w.together(scope)).toMatchObject([{ rows: null, together: null, code: 'timeout' }])
      expect([...(await w.crm.unsafe("select count(*)::int as n from pg_stat_activity where state = 'active' and usename like 'asked_reader_%'"))]).toEqual([{ n: 0 }])
    } finally {
      await lock.unsafe('rollback')
      lock.release()
    }
  }, 60_000)

  test('a question that takes too long as a whole ends, also when none of its systems has taken too long', async () => {
    const lock = await w.crm.reserve()
    // a database that sleeps gets its time to wake up on top, and this one is awake
    w.parts.acrossWithinMs = 700 - WAKE_WITHIN_MS
    w.restart()
    try {
      await lock.unsafe(`begin; lock table ${w.place('customer')} in access exclusive mode`)
      const began = performance.now()
      const { result, scope } = await w.ask('olivia', LATE)
      expect(result).toMatchObject({ kind: 'failed', code: 'timeout', message: expect.stringContaining('The question took too long.') })
      expect(performance.now() - began).toBeLessThan(3_000)
      expect(await w.together(scope)).toMatchObject([{ rows: null, together: null, code: 'timeout' }])
      const active = async () => (await w.crm.unsafe("select count(*)::int as n from pg_stat_activity where state = 'active' and usename like 'asked_reader_%'") as unknown as [{ n: number }])[0].n
      for (let at = 0; at < 40 && (await active()) > 0; at++) await Bun.sleep(50)
      expect(await active()).toBe(0)
    } finally {
      delete w.parts.acrossWithinMs
      w.restart()
      await lock.unsafe('rollback')
      lock.release()
    }
  }, 60_000)

  test('a question that somebody ends leaves no query behind', async () => {
    const lock = await w.crm.reserve()
    try {
      await lock.unsafe(`begin; lock table ${w.place('customer')} in access exclusive mode`)
      const scope = await w.newRun('olivia')
      const stop = new AbortController()
      const asked = w.gateway.act({ scope, requestKey: 'ask/ended', tool: { kind: 'read', id: 'ask-figures' }, input: { query: LATE }, agentId: 'figures', forPerson: 'olivia', observationIds: [] }, stop.signal).catch((error: unknown) => error)
      const active = async (and = '') => (await w.crm.unsafe(`select count(*)::int as n from pg_stat_activity where state = 'active' and usename like 'asked_reader_%'${and}`) as unknown as [{ n: number }])[0].n
      // a look at how large the table is comes before and is over at once
      const waiting = () => active(" and wait_event_type = 'Lock'")
      for (let at = 0; at < 100 && (await waiting()) === 0; at++) await Bun.sleep(50)
      expect(await waiting()).toBe(1)
      stop.abort()
      await asked
      for (let at = 0; at < 100 && (await active()) > 0; at++) await Bun.sleep(50)
      expect(await active()).toBe(0)
    } finally {
      await lock.unsafe('rollback')
      lock.release()
    }
  }, 60_000)
})
