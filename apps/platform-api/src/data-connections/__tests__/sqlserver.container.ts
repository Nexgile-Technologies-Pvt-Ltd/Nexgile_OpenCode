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
      makeSchema: (name) => shop.run(`create schema ${name}`), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`),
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
