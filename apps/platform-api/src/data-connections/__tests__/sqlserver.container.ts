/** WIS-4 (#2366): a real SQL Server in a container, asked over the platform: `bun run test:databases sqlserver`. */
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openSqlServerShop } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/sqlserver-world.ts'
import { type MadeUpAzure, startAzure } from '../../../../../packages/agent-runtime/src/testing/azure-identity.ts'
import { makeCertificates } from '../../../../../packages/agent-runtime/src/testing/databases.ts'
import { startSqlServer } from '../../../../../packages/agent-runtime/src/testing/sqlserver.ts'
import { openTdsDoor, type TdsDoor } from '../../../../../packages/agent-runtime/src/testing/tds-door.ts'
import { bodyOf, goesTheWay, systemTests } from './systems-tests.ts'

let sql: Awaited<ReturnType<typeof openSqlServerShop>>
const q = (name: string) => `[${name}]`
const t = (table: string) => table.split('.').map(q).join('.')
systemTests('sqlserver', async () => {
  const machine = await startSqlServer()
  const shop = sql = await openSqlServerShop(machine)
  return {
    shop: {
      ...shop, q, t, types: { text: 'nvarchar(100)', int: 'int', amount: 'decimal(38, 2)' } as never,
      makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table, _right, who = shop.reader) => shop.run(`grant select on ${t(table)} to ${who}`),
      login: async (name) => { const { user } = await shop.login(name); return { connect: { settings: { ...shop.settings, user }, password: shop.secret }, who: user } },
    },
    close: () => machine.stop(),
  }
}, (world) => {
  // the same server behind a door that looks at the token of Microsoft Entra, as Azure SQL does
  const tenant = 'acme.test'
  let [folder, azure, door] = ['', null as MadeUpAzure | null, null as TdsDoor | null]
  /** The sign-in is only called on an encrypted connection, and the made-up one has none: this is the end of that line. */
  let signIn = ''
  let calls: { mockRestore(): void } | undefined
  const file = (name: string) => readFileSync(join(folder, name), 'utf8')
  beforeAll(async () => {
    ;[folder, azure] = await Promise.all([makeCertificates(), startAzure({ tenant, audiences: ['https://database.windows.net'], roles: ['database'], takesKeys: false }, () => new Date())])
    door = await openTdsDoor({ server: { host: sql.settings.host, port: sql.settings.port! }, certificate: { cert: file('server.pem'), key: file('server.key') }, azure })
    const from = azure.service.url
    signIn = from.replace('http://127.0.0.1', 'https://localhost')
    const { fetch } = globalThis
    calls = spyOn(globalThis, 'fetch').mockImplementation(((to: string | URL | Request, init?: RequestInit) =>
      fetch(to instanceof Request ? to : String(to).startsWith(`${signIn}/`) ? String(to).replace(signIn, from) : to, init)) as typeof fetch)
  }, 60_000)
  afterAll(async () => {
    calls?.mockRestore()
    await door?.close()
    await azure?.close()
    if (folder) rmSync(folder, { recursive: true, force: true })
  })
  /** An application of the company with an account of the database that may read the orders. */
  async function application() {
    const clientId = crypto.randomUUID()
    const { user } = await sql.login(`e_${randomBytes(3).toString('hex')}`)
    await sql.run(`grant select on ${t('sales.orders')} to ${user}`)
    door!.accounts.set(clientId, { user, password: sql.secret })
    const settings = { system: 'sqlserver', host: 'localhost', port: door!.port, database: sql.settings.database, ca: file('ca.pem'), tenant, client_id: clientId, sign_in_url: signIn }
    return { who: { clientId, name: 'nexgile-chats', tenant, roles: ['database'] }, body: (sign_in: string, password: string) => ({ ...bodyOf({ settings: { ...settings, sign_in }, password }, 'x'), name: world().body().name }) }
  }

  test('a name with letters that the database has only in a wide text is found, however somebody writes it', async () => {
    const { x, body } = world()
    await sql.run("create table sales.towns (id int primary key, name nvarchar(50) not null, region nvarchar(50) not null)")
    await sql.run("insert into sales.towns values (1, N'Łódź', N'Śląsk'), (2, N'??d?', N'x'), (3, N'東京', N'x'), (4, N'O''Hara', N'x')")
    await sql.run(`grant select on sales.towns to ${sql.reader}`)
    const { id } = await x.connected(body(), { seen: { schemas: ['sales'], tables: [] } })
    const given = async (statement: string) => (await x.ask(id, statement)).answer?.rows
    for (const text of ["N'Łódź'", "'Łódź'"]) expect(await given(`select id, ${text} as said from sales.towns where name = ${text} and region in (N'Śląsk', 'x')`)).toEqual([['1', 'Łódź']])
    expect(await given("select id from sales.towns where name in (N'東京', N'O''Hara') order by id")).toEqual([['3'], ['4']])
  }, 60_000)

  test('the database decides whose the rows are, by the address that it hears with each question', async () => {
    const { x, body } = world()
    const [eddie, adam] = [x.P.editor.email, x.P.admin.email]
    await sql.run('create schema law')
    await sql.run('create table sales.cases (id int primary key, owner nvarchar(200) not null)')
    await sql.run(`insert into sales.cases select n, case when n % 3 = 0 then N'${eddie}' when n % 3 = 1 then N'${adam}' else N'someone@acme.test' end from (select top (90) row_number() over (order by (select null)) as n from sys.all_objects) n`)
    await sql.run("create function law.mine(@owner nvarchar(200)) returns table with schemabinding as return select 1 as is_mine where @owner = cast(session_context(N'nexgile.person') as nvarchar(200))")
    await sql.run('create security policy law.cases add filter predicate law.mine(owner) on sales.cases with (state = on)')
    await sql.run(`grant select on sales.cases to ${sql.reader}; grant view definition on object::law.cases to ${sql.reader}`)
    const all = { schema: 'sales', sees: 'all' as const, column: null, is: null, field: null }
    const place = body()
    const { person_setting: _, ...settings } = place.settings
    const { id } = await x.connected({ ...place, settings }, { seen: { schemas: ['sales'], tables: [] }, rows: { by: 'database', tables: [{ ...all, name: 'cases', sees: 'own' }, { ...all, name: 'orders' }, { ...all, name: 'customers', sees: 'own' }] } })
    const given = async (who: typeof x.P.editor) => { const { state, answer } = await x.ask(id, 'select owner, count(*) as n from sales.cases group by owner', who); return [state, answer?.rows.map(([owner, n]) => [owner, Number(n)])] }
    // one after the other and at the same moment, on the connections that are kept open
    for (let round = 0; round < 5; round++) {
      expect(await Promise.all([given(x.P.editor), given(x.P.admin), given(x.P.owner), given(x.P.editor)])).toEqual([['ok', [[eddie, 30]]], ['ok', [[adam, 30]]], ['ok', []], ['ok', [[eddie, 30]]]])
    }
    expect(await x.ask(id, "select session_context(N'nexgile.person') as person from sales.cases")).toMatchObject({ state: 'refused', answer: null })
    // nobody has made a rule for the customers in the database
    expect(await x.ask(id, 'select id from sales.customers')).toMatchObject({ state: 'failed', answer: null })
  }, 60_000)

  test('as an application of Microsoft Entra, with a secret and with a certificate whose key is locked', async () => {
    const [one, other] = [await application(), await application()]
    const secret = `Client-${randomBytes(9).toString('hex')}`
    azure!.clients.push({ ...one.who, secret }, { ...other.who, certificate: file('client.pem') })
    const open = await goesTheWay(world(), one.body('oauth', secret))
    expect(open.proof!.steps.find(({ name }) => name === 'certificate')).toMatchObject({ state: 'yes' })
    const lock = `Key${randomBytes(9).toString('hex')}`
    const made = Bun.spawnSync(['openssl', 'pkcs8', '-topk8', '-v2', 'aes-256-cbc', '-in', join(folder, 'client.key'), '-passout', 'env:LOCK'], { env: { ...process.env, LOCK: lock } })
    await goesTheWay(world(), other.body('certificate', JSON.stringify({ certificate: `${file('client.pem')}\n${made.stdout.toString()}`, certificate_password: lock })))
  }, 60_000)
})
