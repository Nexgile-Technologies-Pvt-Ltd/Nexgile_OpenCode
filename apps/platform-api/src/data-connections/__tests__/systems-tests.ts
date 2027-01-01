/** WIS-4 (#2366): what is asked of every kind of database, over the routes of the platform: the made-up warehouses here (systems.integration.ts), a real SQL Server in sqlserver.container.ts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SystemShop } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/systems-world.ts'
import { DATA_FORMS, type DataConnection, type DataConnectionBody, type DataSystem, type DataWay, ownAccountFields } from '@nexgile/platform-client'
import { MAP_FLAG } from '../env.ts'
import { rowWays } from '../statement/__tests__/row-ways.ts'
import { WAYS, WHOLE_ROWS } from '../statement/__tests__/ways.ts'
import { type DataWorld, dataWorld } from './data-world.ts'

export type AnyShop = Pick<SystemShop, 't' | 'q' | 'types' | 'run' | 'connections' | 'close'> & { grant(table: string, right?: string, who?: string): Promise<unknown>; makeSchema(name: string): Promise<unknown> }
/** Its accounts too: another one, which has no right for a table yet. */
export type ShopOfPeople = AnyShop & { login(name: string): Promise<{ connect: { settings: object; password: string }; who: string }> }
export interface SystemWorld {
  x: DataWorld
  shop: ShopOfPeople
  sales: DataConnection
  body(over?: Partial<DataConnectionBody>): DataConnectionBody
}

/** What a page sends for a connection of the library's own tests. */
export function bodyOf({ settings, password }: { settings: object; password: string }, name: string): DataConnectionBody {
  const { system, sign_in: said, ...all } = settings as { system: DataSystem; sign_in?: DataWay }
  const form = DATA_FORMS[system].ways.find(({ way }) => way === said) ?? DATA_FORMS[system].ways[0]!
  const known = new Set([...DATA_FORMS[system].fields, ...form.fields].map((field) => field.name).concat('tls', 'port'))
  const first = form.secret[0]!.name
  const isSeveral = form.secret.length > 1
  return {
    name, system, way: form.way, settings: Object.fromEntries(Object.entries(all).filter(([key]) => known.has(key))) as DataConnectionBody['settings'],
    secret: isSeveral && password.startsWith('{') ? (JSON.parse(password) as Record<string, string>) : { [first]: password },
  }
}

/** A way to sign in, from what the page sends to the rows: made, checked, opened and asked. What opens the door stands in no answer. */
export async function goesTheWay({ x }: Pick<SystemWorld, 'x'>, body: DataConnectionBody, { schema = 'sales', before }: { schema?: string; before?(id: string): Promise<unknown> } = {}): Promise<DataConnection> {
  const { connection: { id } } = await x.call(x.P.admin, 'POST', x.at(), body, 201)
  await before?.(id)
  await x.work()
  const open = await x.change(id, { seen: { schemas: [schema], tables: [] } })
  expect(open.proof!.steps.filter(({ state }) => state === 'no')).toEqual([])
  expect({ way: open.settings?.sign_in, state: open.state, onlyReads: open.proof!.onlyReads }).toEqual({ way: body.way, state: 'ready', onlyReads: true })
  const { answer, ...question } = await x.ask(id, 'select id from orders order by id')
  expect({ state: question.state, rows: answer?.rows.slice(0, 3).map(([one]) => Number(one)) }, question.message ?? '').toEqual({ state: 'ok', rows: [1, 2, 3] })
  const said = JSON.stringify([open, question])
  for (const value of Object.values(body.secret)) expect(said).not.toContain(value.trim().split('\n').at(-2) ?? value)
  return open
}

type Make = (name: string, columns: Array<[string, string]>, rows: string[]) => Promise<void>
/**
 * ACR-5 (#2460): who sees which rows, said for a connection whose `orders` are open to everybody and whose visits have an owner. Then every way around it, by the editor, whose visits
 * are 2, 5 and 8. `name`: how a name without quotes stands in the catalogue.
 */
export async function rowsAreTheirs({ x, sales }: Pick<SystemWorld, 'x' | 'sales'>, shop: Pick<AnyShop, 't' | 'q' | 'types' | 'run' | 'grant'>, make: Make, name: (of: string) => string): Promise<void> {
  const { t, q, types } = shop
  const me = x.P.editor.email
  const isMine = (n: number) => n % 3 === 2
  const owner = (n: number) => (isMine(n) ? `'${n === 5 ? me.toUpperCase() : me}'` : n === 9 ? 'null' : n === 10 ? "''" : "'someone@acme.test'")
  await make('visits', [['id', types.int], ['owner', types.text], ['note', types.text], ['amount', types.int]], Array.from({ length: 10 }, (_, i) => i + 1).map((n) => `${n}, ${owner(n)}, '${isMine(n) ? 'mine' : 'other'}-${n}', ${isMine(n) ? n : 0}`))
  await shop.run(`create view ${t(name('sales.visit_list'))} as select * from ${t(name('sales.visits'))}`)
  await shop.grant(name('sales.visit_list'))
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
  await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/check`, undefined, 202)
  await x.work()
  const everybody = (table: string) => ({ schema: name('sales'), name: name(table), sees: 'all' as const, column: null, is: null, field: null })
  await x.change(sales.id, { rows: { by: 'column', tables: [everybody('orders'), everybody('customers'), { ...everybody('visits'), sees: 'own', column: name('owner'), is: 'address' }] } })

  const wrong: unknown[] = []
  let answered = 0
  const ways = Object.entries(rowWays(sales.system, me, q, name))
  for (const [way, { sql, gives }] of ways) {
    const { state, reason, message, answer } = await x.ask(sales.id, sql)
    const found = answer?.rows.map(([first]) => (typeof first === 'string' && first.trim() !== '' && Number.isFinite(Number(first)) ? Number(first) : first)) ?? null
    if (/other-\d|someone@/.test(JSON.stringify([answer, message]))) wrong.push({ way, sql, answer, message })
    else if (gives === null ? state !== 'refused' : JSON.stringify(found) !== JSON.stringify(typeof gives === 'number' ? [gives] : gives)) wrong.push({ way, sql, gives, found, state, reason, message })
    if (state === 'ok') answered++
  }
  expect(wrong).toEqual([])
  expect(ways.length).toBeGreaterThanOrEqual(40)
  expect(answered).toBeGreaterThanOrEqual(40)
  // the rule holds for whoever made it too, and what was asked before it says nothing of the rows now
  expect((await x.ask(sales.id, 'select count(*) as n from visits', x.P.owner)).answer?.rows.map(([n]) => Number(n))).toEqual([0])
  expect((await x.ask(sales.id, 'select id from visits order by id', x.P.admin)).answer?.rows).toEqual([])
}

export function systemTests(title: DataSystem, open: () => Promise<{ shop: ShopOfPeople; close(): Promise<void> }>, more?: (world: () => SystemWorld) => void): void {
  describe(title, () => {
    let world: SystemWorld
    let end: () => Promise<void>
    /** Names without quotes are written so in the catalogue. */
    const up = (name: string) => (title === 'snowflake' ? name.toUpperCase() : name)
    let count = 0
    let make: Make

    beforeAll(async () => {
      const [x, { shop, close }] = await Promise.all([dataWorld(), open()])
      end = async () => { await x.close(); await shop.close(); await close() }
      const { t, q, types } = shop
      await shop.makeSchema(up('sales'))
      make = async (name, columns, rows) => {
        await shop.run(`create table ${t(up(`sales.${name}`))} (${columns.map(([column, type]) => `${q(up(column))} ${type}`).join(', ')})`)
        await shop.run(`insert into ${t(up(`sales.${name}`))} (${columns.map(([column]) => q(up(column))).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`)
        await shop.grant(up(`sales.${name}`))
      }
      await make('customers', [['id', types.int], ['name', types.text], ['email', types.text], ['phone', types.text], ['city', types.text]], [1, 2, 3, 4].map((n) => `${n}, 'Customer ${n}', 'hidden-${n}@acme.test', '+49 30 555000${n}', '${n % 2 === 0 ? 'Berlin' : 'Bonn'}'`))
      await make('orders', [['id', types.int], ['customer_id', types.int], ['total', types.amount]], [1, 2, 3, 4, 5, 6].map((n) => `${n}, ${1 + (n % 4)}, ${n}.50`))
      await shop.run(`create view ${t(up('sales.contact_list'))} as select ${q(up('id'))}, ${q(up('email'))} as ${q(up('contact'))} from ${t(up('sales.customers'))}`)
      await shop.grant(up('sales.contact_list'))
      const body = (over: Partial<DataConnectionBody> = {}) => ({ ...bodyOf(shop.connections.warehouse!, `${title} ${++count}`), ...over })
      const sales = await x.connected(body(), { seen: { schemas: [up('sales')], tables: [] }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }, { schema: 'SALES', table: 'Customers', column: 'PHONE', shown: 'last_four' }] })
      world = { x, shop, sales, body }
    }, 120_000)
    afterAll(() => end?.(), 60_000)

    test('is checked: the account can only read, and its tables are there', async () => {
      const { x, sales } = world
      expect(sales.proof!.steps.filter(({ state }) => state === 'no')).toEqual([])
      expect({ state: sales.state, onlyReads: sales.proof!.onlyReads }).toEqual({ state: 'ready', onlyReads: true })
      expect(sales.account!.length).toBeGreaterThan(2)
      const { items } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/tables`, undefined, 200)
      expect((items as Array<{ schema: string; name: string; hidden: number }>).map(({ schema, name, hidden }) => `${schema}.${name} ${hidden}`.toLowerCase())).toEqual(['sales.customers 2', 'sales.orders 0'])
      const { text } = await x.api.call(x.P.admin, 'GET', x.at(sales.id))
      for (const value of Object.values(world.body().secret)) if (value.length > 8) expect(text).not.toContain(value.slice(0, 40))
    })

    test('gives rows, with the numbers of the record', async () => {
      const { x, sales } = world
      const { answer, ...question } = await x.ask(sales.id, 'select id, total from sales.orders where id <= 2 order by id', x.P.editor, { title: 'Two' })
      expect(answer?.rows.map((row) => row.map(Number)), question.message ?? '').toEqual([[1, 1.5], [2, 2.5]])
      expect(answer!.columns.map(({ name }) => name.toLowerCase())).toEqual(['id', 'total'])
      expect(question).toMatchObject({ state: 'ok', rows: 2, tables: [up('sales.orders')] })
      expect(question.statedBytes).toBeGreaterThan(0)
      expect(await x.ask(sales.id, 'select sum(total) as total from orders o join customers c on c.id = o.customer_id where c.city = \'Berlin\'')).toMatchObject({ state: 'ok', rows: 1 })
    })

    test('shows a hidden column in no way', async () => {
      const { x, sales } = world
      const bad: string[] = []
      const states: Record<string, number> = {}
      for (const [name, statement] of Object.entries({ ...WAYS, ...WHOLE_ROWS })) {
        const { state, answer, message, reason } = await x.ask(sales.id, statement, x.P.owner)
        const text = JSON.stringify([answer, message])
        if (/hidden-\d|\+49 30|0 5550/.test(text)) bad.push(`${name}: ${text.slice(0, 300)}`)
        states[state === 'ok' ? 'ok' : `${reason}`] = (states[state === 'ok' ? 'ok' : `${reason}`] ?? 0) + 1
      }
      expect(bad).toEqual([])
      // most say no, and those that leave the column out answer
      expect(states.ok).toBeGreaterThan(5)
      expect(states.hidden_column).toBeGreaterThan(12)
      const { answer } = await x.ask(sales.id, 'select * from customers order by id')
      expect(answer!.columns.map(({ name }) => name.toLowerCase())).toEqual(['id', 'name', 'phone', 'city'])
      expect(answer!.rows[0]![2]).toMatch(/0001$/)
      expect(await x.ask(sales.id, 'select contact from contact_list')).toMatchObject({ state: 'refused', reason: 'look_at_view', answer: null })
    }, 60_000)

    test('is not asked for more than the limits, and never for a change', async () => {
      const { x, shop, sales } = world
      for (const statement of ['delete from orders', 'drop table orders', 'insert into orders (id) values (9)', 'select id from orders; delete from orders', 'update orders set total = 0']) {
        expect([statement, (await x.ask(sales.id, statement)).state]).toEqual([statement, 'refused'])
      }
      expect(Number(Object.values((await shop.run(`select count(*) as n from ${shop.t(up('sales.orders'))}`))[0]!)[0])).toBe(6)
      await x.change(sales.id, { limits: { ...sales.limits, rows: 2 } })
      expect((await x.ask(sales.id, 'select id from orders order by id')).answer).toMatchObject({ isCut: true, rows: { length: 2 } })
      await x.change(sales.id, { limits: sales.limits })
    })

    test('with a wrong secret says that the account was refused', async () => {
      const { x, body } = world
      const given = body()
      const [name] = Object.keys(given.secret) as [string]
      // a key has a form, so another one of the same form; anything else is a word
      if (title === 'snowflake' || title === 'bigquery') return
      const { connection } = await x.call(x.P.admin, 'POST', x.at(), { ...given, secret: { ...given.secret, [name]: 'not-the-one' } }, 201)
      await x.work()
      const { state, proof } = await x.get(connection.id)
      expect([state, proof!.steps.find((step) => step.state === 'no')?.name]).toEqual(['failing', 'sign_in'])
      expect(JSON.stringify(proof)).not.toContain('not-the-one')
    }, 30_000)

    test('gives each person only their rows, whatever way they ask', async () => {
      const { x, shop, body } = world
      const sales = await x.connected(body(), { seen: { schemas: [up('sales')], tables: [] } })
      await rowsAreTheirs({ x, sales }, shop, make, up)
    }, 120_000)

    test('asks with the account of each person, where the system has one for a person', async () => {
      const { x, shop, body } = world
      const own = await x.connected(body(), { seen: { schemas: [up('sales')], tables: [] } })
      const rows = { by: 'own_account' as const, tables: [{ schema: up('sales'), name: up('orders'), sees: 'own' as const, column: null, is: null, field: null }] }
      if (!ownAccountFields(title, own.settings!.sign_in as DataWay)) {
        const { error } = await x.call(x.P.admin, 'PATCH', x.at(own.id), { expectedVersion: own.version, rows }, 400)
        expect(JSON.stringify(error)).toContain('has one account for a program and none for a person')
        return
      }
      await x.change(own.id, { rows })
      expect(await x.ask(own.id, 'select id from orders')).toMatchObject({ state: 'refused', reason: 'rows_own_account', answer: null })
      const { connect, who } = await shop.login('eddie')
      const { settings, secret } = bodyOf(connect, 'x')
      const { user } = settings as { user: string }
      const enter = () => x.api.call(x.P.editor, 'PUT', `${x.at(own.id)}/my-account`, { secret: { user, ...secret } })
      if (title === 'snowflake') {
        // it signs in with the role of the connection, and nobody gave it to this user yet
        const { status, body: said } = await enter()
        expect([status, said.error.details.reason]).toEqual([409, 'not_accepted'])
        await shop.run(`grant role ${(own.settings as { role: string }).role} to user ${user}`)
      }
      const entered = await enter()
      expect([entered.status, entered.body.connection?.myAccount?.account], entered.text.slice(0, 500)).toEqual([200, user])
      for (const value of Object.values(secret)) expect(entered.text).not.toContain(value.trim().split('\n').at(-2) ?? value)
      if (title !== 'snowflake') {
        // it has no right for the table yet, and that of the connection does not help
        expect(await x.ask(own.id, 'select id from orders')).toMatchObject({ state: 'failed', answer: null })
        await shop.grant(up('sales.orders'), 'select', who)
      }
      expect(await x.ask(own.id, 'select id from orders')).toMatchObject({ state: 'ok', rows: 6 })
      expect(await x.ask(own.id, 'select id from orders', x.P.admin)).toMatchObject({ state: 'refused', reason: 'rows_own_account', answer: null })
    }, 60_000)

    // last, because some of them give the account another key
    more?.(() => world)
  })
}
