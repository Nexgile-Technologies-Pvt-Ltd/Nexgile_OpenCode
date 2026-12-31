/** MCH-12 (#2337): the relay signs in to a PostgreSQL, here a made-up one that speaks the beginning of the protocol. apps/platform-api/src/relay/__tests__/systems.integration.ts does it with a real one. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { connect as connectTls } from 'node:tls'
import { certificateFor, newAuthority } from '../../../infra/dev/authority.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { checkSystem } from '../src/systems/check.ts'
import type { System } from '../src/systems/config.ts'
import { message } from '../src/systems/postgres.ts'
import { Reader, write } from '../src/systems/reader.ts'
import { SecuredStream } from '../src/systems/secured.ts'
import { type Lines, linesOf, systemsOf } from './lines.ts'

const PASSWORD = 'inner-secret'
const company = newAuthority('Acme company')
const folder = mkdtempSync(join(tmpdir(), 'nexgile-systems-pg-'))
const int32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeInt32BE(n)
  return b
}
const startOf = (options: Record<string, string>, version = 196_608) => {
  const body = Buffer.concat([int32(version), ...Object.entries(options).flatMap(([n, v]) => [Buffer.from(`${n}\0${v}\0`)]), Buffer.from([0])])
  return Buffer.concat([int32(body.length + 4), body])
}
const SSL = Buffer.concat([int32(8), int32(80_877_103)])

/** How the made-up database behaves, and what it saw. */
let mode: { tls: boolean; auth: 'scram' | 'md5' | 'clear' | 'none' | 'liar' | 'gss'; refuse?: [string, string]; injects?: boolean } = { tls: true, auth: 'scram' }
let seen: { options: Record<string, string>; encrypted: boolean; version: number }[] = []
let cancelled: Buffer[] = []
let server: Server
let port = 0
let lines: Lines
let systems: System[]

async function database(socket: Socket): Promise<void> {
  const leaf = certificateFor(company, ['localhost'])
  let stream: Duplex = socket
  let reader = new Reader(stream)
  let head = (await reader.exactly(8))!
  let encrypted = false
  if (head.readInt32BE(4) === 80_877_103) {
    await write(stream, mode.injects ? 'SX' : mode.tls ? 'S' : 'N')
    if (mode.tls) {
      stream = new SecuredStream(reader.release(), { cert: leaf.cert, key: leaf.key }, [])
      stream.on('error', () => undefined)
      reader = new Reader(stream)
      encrypted = true
    }
    head = (await reader.exactly(8))!
  }
  if (!head) return
  const rest = (await reader.exactly(head.readInt32BE(0) - 8))!
  if (head.readInt32BE(4) === 80_877_102) {
    cancelled.push(rest)
    return void stream.end()
  }
  const words = rest.toString().split('\0')
  const options: Record<string, string> = {}
  for (let i = 0; words[i]; i += 2) options[words[i]!] = words[i + 1]!
  seen.push({ options, encrypted, version: head.readInt32BE(4) })
  const auth = (kind: number, ...more: Uint8Array[]) => write(stream, message('R', int32(kind), ...more))
  const answered = async () => {
    const h = (await reader.exactly(5))!
    return (await reader.exactly(h.readInt32BE(1) - 4))!
  }
  const fail = (code: string, text: string) => write(stream, message('E', Buffer.from(`SFATAL\0C${code}\0M${text}\0\0`))).then(() => stream.end())
  if (mode.refuse) return void (await fail(...mode.refuse))
  if (mode.auth === 'gss') await auth(7)
  if (mode.auth === 'clear') {
    await auth(3)
    if ((await answered()).toString() !== `${PASSWORD}\0`) return void (await fail('28P01', 'password authentication failed for user "reader"'))
  } else if (mode.auth === 'md5') {
    const salt = randomBytes(4)
    await auth(5, salt)
    const md5 = (v: string | Buffer) => createHash('md5').update(v).digest('hex')
    if ((await answered()).toString() !== `md5${md5(Buffer.concat([Buffer.from(md5(`${PASSWORD}${options.user}`)), salt]))}\0`) return void (await fail('28P01', 'password authentication failed for user "reader"'))
  } else if (mode.auth === 'scram' || mode.auth === 'liar') {
    await auth(10, Buffer.from('SCRAM-SHA-256-PLUS\0SCRAM-SHA-256\0\0'))
    const first = (await answered()).toString('latin1')
    const bare = first.slice(first.indexOf('n=,r='))
    const salt = randomBytes(16)
    const challenge = `r=${bare.slice(5)}${randomBytes(9).toString('base64')},s=${salt.toString('base64')},i=4096`
    await auth(11, Buffer.from(challenge))
    const final = (await answered()).toString()
    const without = final.slice(0, final.indexOf(',p='))
    const salted = pbkdf2Sync(PASSWORD, salt, 4096, 32, 'sha256')
    const hmac = (key: Buffer, v: string) => createHmac('sha256', key).update(v).digest()
    const stored = createHash('sha256').update(hmac(salted, 'Client Key')).digest()
    const over = `${bare},${challenge},${without}`
    const signature = hmac(stored, over)
    const key = Buffer.from(Buffer.from(final.slice(final.indexOf(',p=') + 3), 'base64').map((b, i) => b ^ signature[i]!))
    if (!createHash('sha256').update(key).digest().equals(stored)) return void (await fail('28P01', 'password authentication failed for user "reader"'))
    if (mode.auth === 'scram') await auth(12, Buffer.from(`v=${hmac(hmac(salted, 'Server Key'), over).toString('base64')}`))
  }
  await auth(0)
  await write(stream, message('Z', Buffer.from('I')))
  // a query comes back as it went
  for (let part = await reader.some(); part; part = await reader.some()) await write(stream, part)
  stream.end()
}

beforeAll(async () => {
  server = createServer((socket) => void database(socket.on('error', () => undefined)).catch(() => socket.destroy()))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as { port: number }).port
  process.env.SYSTEMS_TEST_WRONG = 'wrong'
  systems = systemsOf(
    { ref: 'orders-db', address: `postgres://localhost:${port}`, names: ['db.acme.internal'], signIn: { user: 'reader', password: PASSWORD } },
    { ref: 'any-db', address: `postgres://127.0.0.1:${port}`, names: ['any.acme.internal'], signIn: { user: 'reader', password: PASSWORD }, encryption: 'any' },
    { ref: 'plain-db', address: `tcp://plain.acme.internal:${port}` },
  )
  lines = linesOf(systems, { hosts: [`localhost:${port}`, `127.0.0.1:${port}`].map((h) => hostEntryOf(h)!), ca: [company.certificate] }, folder)
})
afterAll(() => {
  lines.stop()
  server.close()
  rmSync(folder, { recursive: true, force: true })
})
afterEach(() => {
  mode = { tls: true, auth: 'scram' }
  seen = []
  cancelled = []
})

/** What a program gets until there is `enough`. */
async function answersTo(program: Duplex, bytes: Uint8Array, enough: (text: string) => boolean): Promise<string> {
  let got = ''
  program.on('data', (part: Buffer) => (got += part.toString('latin1')))
  program.write(bytes)
  const until = Date.now() + 3000
  while (!enough(got) && !program.destroyed && !program.readableEnded && Date.now() < until) await Bun.sleep(5)
  return got
}
const isReady = (text: string) => text.includes('Z\0\0\0\x05I')
const hasError = (text: string) => /E[^]*\0\0$/.test(text)
const OK = 'R\0\0\0\x08\0\0\0\0'

test.each(['scram', 'md5', 'clear', 'none'] as const)('the program is let in without a password, and the relay signs in (%s)', async (auth) => {
  mode = { tls: true, auth }
  const line = await lines.open('orders-db', 'db.acme.internal')
  const got = await answersTo(line.program, startOf({ user: 'eddie', database: 'orders', application_name: 'tests' }), isReady)
  expect(got).toStartWith(OK)
  expect(seen).toEqual([{ options: { user: 'reader', database: 'orders', application_name: 'tests' }, encrypted: true, version: 196_608 }])
  line.program.write('Qxyz')
  const more = await answersTo(line.program, Buffer.alloc(0), (t) => t.includes('Qxyz'))
  expect(more).toContain('Qxyz')
  line.program.end()
  await line.over
  expect(lines.log.at(-1)).toMatchObject({ event: 'system.used', fields: { system: 'orders-db', failed: null } })
})

test('the program may ask for encryption, and sees a certificate for the name it used', async () => {
  const line = await lines.open('orders-db', 'db.acme.internal')
  await new Promise<void>((resolve) => {
    line.program.once('data', (part: Buffer) => {
      expect(part.toString()).toBe('S')
      resolve()
    })
    line.program.write(SSL)
  })
  line.program.removeAllListeners('data')
  const secured = connectTls({ socket: line.program as never, servername: 'db.acme.internal', ca: lines.authority.certificate })
  await new Promise<void>((resolve, reject) => secured.once('secureConnect', resolve).once('error', reject))
  expect(await answersTo(secured, startOf({ user: 'eddie' }), isReady)).toStartWith(OK)
  // without a database PostgreSQL takes the one named as the user: the program's own
  expect(seen[0]!.options).toEqual({ user: 'reader', database: 'eddie' })
  secured.destroy()
  await line.over
})

test('what came before the encryption does not count, on neither side', async () => {
  const line = await lines.open('orders-db', 'db.acme.internal')
  const got = await answersTo(line.program, Buffer.concat([SSL, startOf({ user: 'eddie' })]), () => false)
  expect(got).toBe('')
  await line.over
  expect(seen).toEqual([])
  mode = { tls: true, auth: 'scram', injects: true }
  const second = await lines.open('orders-db', 'db.acme.internal')
  expect(await answersTo(second.program, startOf({ user: 'eddie' }), hasError)).toContain('db.acme.internal does not answer as a PostgreSQL.')
  await second.over
})

test.each<[string, typeof mode, string]>([
  ['a database that cannot encrypt', { tls: false, auth: 'scram' }, 'cannot encrypt the connection'],
  ['one that refuses the user', { tls: true, auth: 'none', refuse: ['28P01', 'password authentication failed for user "reader"'] }, "db.acme.internal refused the user of the relay's file."],
  ['one whose rules keep the user out of this database', { tls: true, auth: 'none', refuse: ['28000', 'no pg_hba.conf entry for host "10.1.2.3", user "reader", database "x"'] }, "db.acme.internal does not let the user of the relay's file into this database."],
  ['one that does not have the database', { tls: true, auth: 'none', refuse: ['3D000', 'database "x" does not exist'] }, 'db.acme.internal: database "x" does not exist'],
  ['one that asks for a way to sign in that is not known', { tls: true, auth: 'gss' }, 'asks to sign in in a way that the relay does not know'],
  ['one that does not prove that it knows the user', { tls: true, auth: 'liar' }, 'could not prove that it knows the user'],
])('%s: the program reads why', async (_, how, words) => {
  mode = how
  const line = await lines.open('orders-db', 'db.acme.internal')
  const got = await answersTo(line.program, startOf({ user: 'eddie', database: 'x' }), hasError)
  expect(got).toStartWith('E')
  expect(got).toContain('SFATAL')
  expect(got).toContain(words)
  expect(got).not.toContain('"reader"')
  expect(got).not.toContain(PASSWORD)
  await line.over
  expect(lines.log.at(-1)!.fields.failed).toBeString()
})

test('with "any" the way may be open, and a password never goes over it in clear', async () => {
  mode = { tls: false, auth: 'scram' }
  const line = await lines.open('any-db', 'any.acme.internal')
  expect(await answersTo(line.program, startOf({ user: 'eddie', database: 'x' }), isReady)).toStartWith(OK)
  expect(seen[0]!.encrypted).toBe(false)
  line.program.destroy()
  for (const auth of ['clear', 'md5'] as const) {
    mode = { tls: false, auth }
    const next = await lines.open('any-db', 'any.acme.internal')
    expect(await answersTo(next.program, startOf({ user: 'eddie', database: 'x' }), hasError)).toContain('asks for the password over a connection that is not encrypted')
    await next.over
  }
})

test('a wish to stop a query goes to the database, and what is no PostgreSQL goes nowhere', async () => {
  const line = await lines.open('orders-db', 'db.acme.internal')
  line.program.write(Buffer.concat([int32(16), int32(80_877_102), int32(7), int32(9)]))
  await line.over
  expect(cancelled.map((c) => c.toString('hex'))).toEqual(['0000000700000009'])
  for (const wrong of ['GET / HTTP/1.1\r\nHost: x\r\n\r\n', '\0\0\0\x04\0\0\0\0', '\x7f\xff\xff\xff\0\x03\0\0', '\0\0\0\x08\0\x02\0\0']) {
    const other = await lines.open('orders-db', 'db.acme.internal')
    other.program.resume()
    other.program.write(Buffer.from(wrong, 'latin1'))
    await other.over
  }
  expect(seen).toEqual([])
})

test('the relay says of each system whether it can be used', async () => {
  const connect = { hosts: [hostEntryOf(`localhost:${port}`)!, hostEntryOf(`127.0.0.1:${port}`)!], ca: [company.certificate] }
  const [orders, any, plain] = systems as [System, System, System]
  expect(await checkSystem(orders, connect)).toBeNull()
  expect(await checkSystem(any, connect)).toBeNull()
  expect(await checkSystem(plain, connect)).toBe('host_not_listed')
  expect(await checkSystem(orders, { hosts: connect.hosts })).toBe('certificate_unknown')
  expect(await checkSystem({ ...orders, signIn: { user: 'reader', password: { env: 'SYSTEMS_TEST_WRONG' } } }, connect)).toBe('credential_refused')
  expect(await checkSystem({ ...orders, signIn: { user: 'reader', password: { env: 'SYSTEMS_TEST_MISSING' } } }, connect)).toBe('credential_refused')
  // the check asks for the database "postgres", which says nothing of the ones that programs open
  for (const refuse of [['3D000', 'database "postgres" does not exist'], ['28000', 'no pg_hba.conf entry for host "10.1.2.3", user "reader", database "postgres"']] as [string, string][]) {
    mode = { tls: true, auth: 'none', refuse }
    expect(await checkSystem(orders, connect)).toBeNull()
  }
  mode = { tls: false, auth: 'scram' }
  expect(await checkSystem(orders, connect)).toBe('certificate_unknown')
})
