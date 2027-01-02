/** The two addresses of the database, as somebody writes them who sets up an installation: each wrong one names its setting, the machine and what to do. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net'
import { checkAddresses, DatabaseAddressError } from '../src/addresses.ts'
import { ADMIN_URL, emptyDatabase, testDb } from './helpers.ts'
import { withCredentials } from '../src/url.ts'

const suffix = randomBytes(4).toString('hex')
const password = `pw-${randomBytes(8).toString('hex')}`
const logins = { app: `addr_app_${suffix}`, system: `addr_system_${suffix}`, stranger: `addr_stranger_${suffix}`, acts: `addr_acts_${suffix}` }
const server = new SQL(ADMIN_URL, { max: 1 })
let t: Awaited<ReturnType<typeof testDb>>
let empty: Awaited<ReturnType<typeof emptyDatabase>>
const as = (user: string, url = t.url) => withCredentials(url, { user, password })

const open = new Set<Socket>()
const servers: Server[] = []
/** Something that stands at the address and answers the first bytes of a client with `answer`, or never. */
async function stands(answer: Buffer | null): Promise<number> {
  const one = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {}).once('data', () => answer && socket.end(answer))
  })
  servers.push(one)
  await new Promise<void>((done) => one.listen(0, '127.0.0.1', done))
  return (one.address() as AddressInfo).port
}
/** An error as PostgreSQL sends it. */
function refusal(state: string, words: string): Buffer {
  const fields = Buffer.from(`SFATAL\0VFATAL\0C${state}\0M${words}\0\0`)
  const head = Buffer.alloc(5)
  head.write('E')
  head.writeInt32BE(fields.length + 4, 1)
  return Buffer.concat([head, fields])
}

beforeAll(async () => {
  for (const name of Object.values(logins)) await server.unsafe(`create role ${name} login password '${password}'`)
  t = await testDb()
  empty = await emptyDatabase()
  await server.unsafe(`grant nexgile_app to ${logins.app}, ${logins.acts}; grant nexgile_system to ${logins.system}; alter role ${logins.acts} set role nexgile_app`)
})
afterAll(async () => {
  for (const socket of open) socket.destroy()
  for (const one of servers) one.close()
  await t?.drop()
  await empty?.drop()
  for (const name of Object.values(logins)) await server.unsafe(`drop role if exists ${name}`).catch(() => {})
  await server.close()
})

async function told(url: string, systemUrl: string | null = null, isLax = false): Promise<{ event: string; setting: string; message: string }> {
  const error = await checkAddresses({ url, systemUrl, isLax }).then(() => null, (one: unknown) => one)
  expect(error).toBeInstanceOf(DatabaseAddressError)
  const { event, setting, message } = error as DatabaseAddressError
  expect(message).toStartWith(`${setting}: `)
  expect(message).not.toContain(password)
  expect(message).not.toContain('made-up-word')
  return { event, setting, message }
}

describe('who signs in', () => {
  test('a login with the rights of each role, one that acts as it, and a superuser of a developer are fine', async () => {
    await checkAddresses({ url: as(logins.app), systemUrl: as(logins.system), isLax: false })
    await checkAddresses({ url: as(logins.acts), systemUrl: null, isLax: false })
    await checkAddresses({ url: t.url, systemUrl: t.url, isLax: true })
  })

  test('a login that reads the rows of every organisation is refused, in development too', async () => {
    for (const isLax of [false, true]) {
      // also where the other setting has the same login in another spelling
      for (const systemUrl of [as(logins.app), `${as(logins.system)}?application_name=x`]) {
        expect(await told(as(logins.system), systemUrl, isLax)).toMatchObject({ event: 'database_login_unfit', setting: 'DATABASE_URL', message: expect.stringContaining('reads the rows of every organisation') })
      }
    }
  })

  test('a login without rights is refused in either place', async () => {
    expect(await told(as(logins.stranger), as(logins.system))).toMatchObject({ event: 'database_login_unfit', setting: 'DATABASE_URL', message: expect.stringContaining('no rights on the tables') })
    expect(await told(as(logins.app), as(logins.stranger))).toMatchObject({ event: 'database_login_unfit', setting: 'DATABASE_SYSTEM_URL' })
    expect(await told(as(logins.app), as(logins.app))).toMatchObject({ event: 'database_login_unfit', setting: 'DATABASE_SYSTEM_URL' })
  })

  test('in a database that has no tables yet nobody is judged: the service says what is missing', async () => {
    await checkAddresses({ url: as(logins.stranger, empty.url), systemUrl: null, isLax: false })
  })
})

test('the two addresses lead to the same database', async () => {
  const { event, setting, message } = await told(as(logins.app), as(logins.system, empty.url))
  expect([event, setting]).toEqual(['database_addresses_apart', 'DATABASE_SYSTEM_URL'])
  for (const url of [t.url, empty.url]) expect(message).toContain(`"${new URL(url).pathname.slice(1)}"`)
})

describe('what stands at the address', () => {
  const at = (port: number, more = '') => `postgres://studio:made-up-word@127.0.0.1:${port}/shop${more}`

  test.each([
    ['a wrong password', '28P01', 'password authentication failed for user "studio"', 'database_login_refused', 'does not take the password of "studio"'],
    ['a login that is not there', '28000', 'role "studio" does not exist', 'database_login_refused', 'does not let "studio" in: role "studio" does not exist'],
    ['a list of who may come', '28000', 'no pg_hba.conf entry for host "10.0.0.7"', 'database_login_refused', 'no pg_hba.conf entry'],
    ['a database that is not there', '3D000', 'database "shop" does not exist', 'database_missing', 'there is no database "shop"'],
    ['no room for one more', '53300', 'sorry, too many clients already', 'database_unavailable', 'too many clients'],
    ['a server that is just starting', '57P03', 'the database system is starting up', 'database_unavailable', 'starting up'],
  ])('%s', async (_what, state, words, event, says) => {
    const port = await stands(refusal(state, words))
    expect(await told(at(port))).toMatchObject({ event, setting: 'DATABASE_URL', message: expect.stringContaining(says) })
    expect((await told(at(port))).message).toContain(`127.0.0.1:${port}`)
  })

  test('a server without TLS, when the address asks for it', async () => {
    expect(await told(at(await stands(Buffer.from('N')), '?sslmode=require'))).toMatchObject({ event: 'database_without_tls', message: expect.stringContaining('speaks no TLS') })
  })

  test('another program, nobody, and a name that nobody knows', async () => {
    expect((await told(at(await stands(Buffer.from('HTTP/1.1 400 Bad Request\r\n\r\n'))))).message).toContain('is no PostgreSQL, or it hangs up')
    const gone = await stands(null)
    servers.pop()!.close()
    expect((await told(at(gone))).message).toContain('nobody listens there')
    expect((await told('postgres://studio:made-up-word@db.shop.invalid/shop')).message).toContain('nobody here knows a machine of the name db.shop.invalid')
  })

  test('somebody who never answers', async () => {
    expect(await told(at(await stands(null)))).toMatchObject({ event: 'database_unavailable', message: expect.stringContaining('a firewall may keep this machine out') })
  }, 20_000)
})
