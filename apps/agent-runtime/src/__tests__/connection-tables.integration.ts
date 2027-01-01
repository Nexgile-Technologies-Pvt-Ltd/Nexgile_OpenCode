/** What the page "Questions in plain language" of a connection asks the Runtime (KNW-6), over HTTP, with a real PostgreSQL behind the connection. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { figuresClock, figuresIn, FiguresWorld } from './figures-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const ONE = '/api/v1/areas/finance/connections/warehouse/questions'
let world: FiguresWorld
let t: TestInstallation
let program: Program
let [ada, bob, olga, theo, lena, gina]: TestCaller[] = []

beforeAll(async () => {
  world = await FiguresWorld.open({ orders: 60 })
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
  await figuresIn(program)
  const endsAt = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000)
  const person = (name: string, roles: Record<string, string[]>) => addPerson(program, name, roles, { endsAt })
  ;[ada, bob, olga, theo, lena, gina] = await Promise.all([
    person('Ada', { finance: ['administrator'] }), person('Bob', { finance: ['builder'] }), person('Olga', { finance: ['operator'] }), person('Theo', { finance: ['auditor'] }), person('Lena', { finance: ['finance-lead'] }),
    person('Gina', { sales: ['administrator'] }),
  ])
})
afterAll(async () => {
  await t?.drop()
  await world?.stop()
})

const ask = (who: TestCaller | undefined, method: string, path: string, body?: unknown) => call(program, who!, method, path, body)
const looksOf = async (): Promise<any[]> => ((await t.owner`select details from area_events where type = 'connection.tables_looked_at' order by number`) as Array<{ details: any }>).map(({ details }) => details)

describe('what the releases say', () => {
  test('the tables behind the connection stand there with their places, and the agent that answers about them', async () => {
    const { status, body } = await ask(ada, 'GET', ONE)
    expect(status).toBe(200)
    expect(body).toMatchObject({ system: 'postgresql', title: 'PostgreSQL', isOfDocuments: false, whyNot: null, packages: [{ name: 'figures', version: '1.0.0' }], studio: expect.any(String) })
    expect(body.tables.map(({ place, whyNot }: any) => [place, whyNot])).toEqual([
      ['care.complaints', null], ['trade.customers', null], ['trade.invoices', null], ['trade.order_lines', null], ['trade.orders', null], ['trade.products', null],
    ])
    expect(body.agents).toEqual([{ package: 'figures', id: 'figures', title: 'Figures of the company', tables: expect.arrayContaining(['order', 'order-line', 'customer', 'product', 'invoice', 'complaint']), takesFiles: false }])
  })

  test('one of them has its fields in words, what agents may do with each, whose rows a role sees, and its numbers', async () => {
    const { status, body } = await ask(ada, 'GET', `${ONE}/table?place=trade.orders`)
    expect(status).toBe(200)
    const [order, ...others] = body.tables
    expect(others).toEqual([])
    expect(order).toMatchObject({ package: 'figures', id: 'order', title: 'Orders', place: 'trade.orders', fields: 10, whyNot: null, zone: 'Europe/Berlin', key: ['order_no'], also: ['sales orders'] })
    const field = (name: string) => order.described.find((one: any) => one.name === name)
    expect(field('net_amount')).toEqual({ name: 'net_amount', column: 'net_amt', title: 'Net amount', description: 'What the customer pays without tax.', type: 'string', format: 'decimal', currency: 'EUR', isPersonal: false, may: ['show', 'add_up'] })
    // nobody may ask about these, and the page says so
    expect([field('bank_account').may, field('bank_account').isPersonal, field('sales_person').may]).toEqual([null, true, null])
    expect(order.rows).toEqual([{ role: 'sales-de', where: 'region == "DE"' }, { role: 'sales-at', where: 'region == "AT"' }, { role: 'sales-person', where: 'sales_person == ${person.email}' }, { role: 'finance-lead', where: null }])
    expect(order.numbers.find(({ id }: any) => id === 'turnover')).toMatchObject({ title: 'Turnover', unit: 'EUR', where: expect.stringContaining('cancelled') })
  })

  test('a table that no release describes, and a connection that is not there, are 404', async () => {
    expect((await ask(ada, 'GET', `${ONE}/table?place=trade.payroll`)).status).toBe(404)
    expect((await ask(ada, 'GET', '/api/v1/areas/finance/connections/none/questions')).status).toBe(404)
  })
})

describe('who may', () => {
  test('without the part `questions` nothing of it is there', () => {
    // `features.integration.ts` asks each route of a part with the part turned off
    expect(ROUTES.filter(({ path }) => path.includes('/connections/:connection/questions')).map(({ feature }) => feature)).toEqual(Array(4).fill('questions'))
  })

  test('everybody who sees connections reads it, and nobody else', async () => {
    for (const [who, status] of [[ada, 200], [bob, 200], [olga, 200], [theo, 200], [lena, 403], [gina, 404]] as const) {
      for (const path of [ONE, `${ONE}/table?place=trade.orders`]) expect({ path, status: (await ask(who, 'GET', path)).status }).toEqual({ path, status })
    }
  })

  test('only an administrator has the database looked at, and whoever may not leaves no trace in the database', async () => {
    const before = await looksOf()
    for (const [who, status] of [[bob, 403], [olga, 403], [theo, 403], [lena, 403], [gina, 404]] as const) {
      expect((await ask(who, 'POST', `${ONE}/look`, {})).status).toBe(status)
      expect((await ask(who, 'POST', `${ONE}/drafts`, { tables: [{ schema: 'trade', name: 'orders' }] })).status).toBe(status)
    }
    expect(await looksOf()).toEqual(before)
  })
})

describe('a look at the database', () => {
  test('lists its tables, and stands in the record with the name of who asked', async () => {
    const { status, body } = await ask(ada, 'POST', `${ONE}/look`, {})
    expect(status).toBe(200)
    expect(body.problem).toBeNull()
    expect(body.seen).toMatchObject({ system: 'PostgreSQL', warnings: [], more: 0 })
    expect(body.seen.tables.map(({ schema, name }: any) => `${schema}.${name}`)).toEqual(['care.complaints', 'trade.customers', 'trade.invoices', 'trade.order_lines', 'trade.orders', 'trade.products'])
    expect((await looksOf()).at(-1)).toEqual({ connection: 'warehouse', does: 'list' })
  })

  test('drafts what tables mean as the file of a map has it, with their links and rights, and with no value of a row', async () => {
    const { status, body } = await ask(ada, 'POST', `${ONE}/drafts`, { tables: [{ schema: 'trade', name: 'orders' }, { schema: 'trade', name: 'order_lines' }, { schema: 'trade', name: 'customers' }] })
    expect(status).toBe(200)
    expect(body).toMatchObject({ problem: null, seen: { missed: [], broke: null, leftOut: [], seen: [] } })
    const objects = body.seen.entries.filter(({ kind }: any) => kind === 'object')
    expect(objects.map(({ content }: any) => content.table).sort()).toEqual(['trade.customers', 'trade.order_lines', 'trade.orders'])
    const orders = objects.find(({ content }: any) => content.table === 'trade.orders').content
    expect(orders.questions).toEqual({ connection: 'warehouse', rows: [] })
    expect(orders.fields.net_amt).toMatchObject({ type: 'string', format: 'decimal' })
    const told = JSON.stringify(body)
    for (const row of world.rows.customer.slice(0, 20)) expect(told).not.toContain(String(row.name))
    for (const row of world.rows.order.slice(0, 20)) expect(told).not.toContain(String(row.order_no))
    expect((await looksOf()).at(-1)).toEqual({ connection: 'warehouse', does: 'draft', tables: 3 })
  })

  test('takes no more tables than one look has room for, and no name that is none', async () => {
    const many = Array.from({ length: 51 }, (_, at) => ({ schema: 'trade', name: `t${at}` }))
    expect((await ask(ada, 'POST', `${ONE}/drafts`, { tables: many })).status).toBe(400)
    expect((await ask(ada, 'POST', `${ONE}/drafts`, { tables: [] })).status).toBe(400)
    expect((await ask(ada, 'POST', `${ONE}/drafts`, { tables: [{ schema: '', name: 'orders' }] })).status).toBe(400)
  })

  test('a second look at the same moment is told so, and the next one goes', async () => {
    const both = await Promise.all([ask(ada, 'POST', `${ONE}/look`, {}), ask(ada, 'POST', `${ONE}/look`, {})])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('busy')
    expect((await ask(ada, 'POST', `${ONE}/look`, {})).status).toBe(200)
  })

  test('says why a database gave no answer, without its password, and goes on when it answers again', async () => {
    await world.admin.unsafe(`alter role ${world.reader} nologin`)
    await world.admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${world.reader}'`)
    const { status, body } = await ask(ada, 'POST', `${ONE}/look`, {})
    expect({ status, seen: body.seen }).toEqual({ status: 200, seen: null })
    expect(body.problem.message.length).toBeGreaterThan(10)
    expect(JSON.stringify(body)).not.toContain(world.password)
    await world.admin.unsafe(`alter role ${world.reader} login`)
    expect((await ask(ada, 'POST', `${ONE}/look`, {})).body.problem).toBeNull()
  })
})
