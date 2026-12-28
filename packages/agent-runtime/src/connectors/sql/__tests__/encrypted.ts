/** What a connection does with certificates, on every system: whom it trusts, and how an account shows its own one instead of a password. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { createServer as createTlsServer } from 'node:tls'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { makeCertificates, type TestDatabase } from '../../../testing/databases.ts'
import type { SystemName } from '../settings.ts'
import type { SystemShop } from './systems-world.ts'

type Place = Pick<TestDatabase, 'host' | 'port' | 'certificates'>
/** How an account shows its certificate. A warehouse knows no such way. */
const WAYS: Partial<Record<SystemName, 'wallet' | 'certificate'>> = { oracle: 'wallet', mysql: 'certificate', mariadb: 'certificate' }

/**
 * Another address of the same server. The Oracle for tests and the made-up warehouses have no TLS, so there the door is what decrypts. `isAsked`:
 * the client asks in the open whether the server can encrypt, as PostgreSQL has it, and begins after the answer "S".
 */
async function openDoor(server: Place, host: string, folder: string | null, { asksForOne = false, isAsked = false } = {}): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>()
  const pass = (near: Socket, to: { host: string; port: number } = server) => {
    const far = connect({ host: to.host, port: to.port, noDelay: true })
    for (const one of [near, far]) {
      sockets.add(one)
      one.on('error', () => { near.destroy(); far.destroy() })
      one.on('close', () => { sockets.delete(one); near.destroy(); far.destroy() })
    }
    near.pipe(far)
    far.pipe(near)
  }
  const file = (name: string) => readFileSync(join(folder!, name), 'utf8')
  const portOf = (door: Server) => (door.address() as { port: number }).port
  const door: Server = folder === null ? createServer((near) => pass(near)) : createTlsServer({ cert: file('server.pem'), key: file('server.key'), ca: file('ca.pem'), requestCert: asksForOne, rejectUnauthorized: asksForOne }, (near) => pass(near))
  const front = isAsked ? createServer((near) => near.once('data', (asked: Uint8Array) => {
    if (Buffer.compare(asked, SSL_REQUEST) !== 0) return void near.destroy()
    near.write('S')
    pass(near, { host, port: portOf(door) })
  })) : null
  for (const one of [door, front]) if (one) await new Promise<void>((resolve) => one.listen(0, host, resolve))
  return {
    port: portOf(front ?? door),
    close: async () => {
      for (const one of sockets) one.destroy()
      for (const one of [front, door]) if (one) await new Promise((resolve) => one.close(resolve))
    },
  }
}

/** https://www.postgresql.org/docs/current/protocol-message-formats.html, "SSLRequest" */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47])

export function encryptionTests(system: SystemName, theServer: () => Place, theShop: () => SystemShop, attempt: (settings: JsonObject, password?: string) => Promise<ToolOutcome>): void {
  let [folder, other] = ['', '']
  let doors: Record<'right' | 'elsewhere' | 'asking', { port: number; close(): Promise<void> }>
  const file = (name: string, from = folder) => readFileSync(join(from, name), 'utf8')
  const way = WAYS[system]
  const encryptsItself = way === 'certificate'
  const codeOf = async (settings: JsonObject, password?: string) => {
    const outcome = await attempt(settings, password)
    const said = JSON.stringify(outcome)
    for (const secret of [theShop().secret, 'PRIVATE KEY', ...(password === undefined ? [] : [password])]) expect(said).not.toContain(secret)
    return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
  }
  const right = () => ({ host: 'localhost', port: doors.right.port, tls: 'verify', ca: file('ca.pem') })
  beforeAll(async () => {
    const server = theServer()
    if (server.certificates === null && encryptsItself) throw new Error('The address of the server for tests needs "?ca=" with the certificate of its authority.')
    ;[folder, other] = await Promise.all([server.certificates ?? makeCertificates(), makeCertificates()])
    const own = encryptsItself ? null : folder
    const isAsked = system === 'redshift'
    const [near, elsewhere, asking] = await Promise.all([openDoor(server, '127.0.0.1', own, { isAsked }), openDoor(server, '127.0.0.2', own, { isAsked }), openDoor(server, '127.0.0.1', own, { asksForOne: true, isAsked })])
    doors = { right: near, elsewhere, asking }
  }, 30_000)
  afterAll(async () => {
    for (const door of Object.values(doors ?? {})) await door.close()
    if (theServer()?.certificates !== folder) rmSync(folder, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  }, 30_000)

  test('a server whose authority stands in the settings is trusted, also when nobody wrote that it has to be', async () => {
    expect(await codeOf(right())).toBe('done')
    const { tls: _, ...unsaid } = right()
    // the connections of the world above are for a server on the same machine and say "off"
    expect(await codeOf({ ...unsaid, tls: undefined as never })).toBe('done')
  })

  test('one of an authority that nobody knows, one of another authority, and one for another machine are not', async () => {
    const { ca: _, ...nobody } = right()
    expect(await codeOf(nobody)).toBe('not_sent not_trusted')
    expect(await codeOf({ ...right(), ca: file('ca.pem', other) })).toBe('not_sent not_trusted')
    expect(await codeOf({ ...right(), host: '127.0.0.2', port: doors.elsewhere.port })).toBe('not_sent not_trusted')
    // the names in the certificate are asked for the address too
    expect(await codeOf({ ...right(), host: '127.0.0.1' })).toBe('done')
  }, 20_000)

  test('nothing is sent in the open to a server that does not encrypt', async () => {
    const heard: Buffer[] = []
    const shop = theShop()
    // MySQL greets first, and says there whether it can encrypt. This one is a server that cannot
    const plain = createServer((socket) => {
      socket.on('error', () => {})
      socket.on('data', (data) => { heard.push(Buffer.from(data as Uint8Array)); if (!encryptsItself) socket.end() })
      if (encryptsItself) socket.write(greetingWithoutTls())
    })
    await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve))
    try {
      expect(await codeOf({ ...right(), port: (plain.address() as { port: number }).port })).toMatch(/^not_sent (not_encrypted|not_reachable|connection_lost|sign_in_not_possible)$/)
      expect(Buffer.concat(heard).includes(shop.reader)).toBe(false)
    } finally {
      plain.close()
    }
  }, 20_000)

  if (way === undefined) return

  test('an account shows its certificate, with or without a password beside it, and the key can have a password of its own', async () => {
    const shop = theShop()
    const { user, who: account } = await shop.login('shows')
    if (encryptsItself) await shop.run(`alter user ${account} require x509`)
    await shop.grant('shop.orders', 'select', account)
    const pem = `${file('client.pem')}\n${file('client.key')}`
    const settings = { ...right(), user, port: doors.asking.port }
    const locked = `Key${randomBytes(6).toString('hex')}`
    const made = Bun.spawnSync(['openssl', 'pkcs8', '-topk8', '-v2', 'aes-256-cbc', '-in', join(folder, 'client.key'), '-passout', 'env:LOCKED'], { env: { ...process.env, LOCKED: locked } })
    expect(made.success).toBe(true)
    const lockedPem = `${file('client.pem')}\n${made.stdout.toString()}`
    const signIn = (parts: JsonObject) => codeOf({ ...settings, sign_in: way }, JSON.stringify({ password: shop.secret, ...parts }))

    expect(await codeOf(settings)).toBe('refused no_login')
    expect(await signIn({ [way]: pem })).toBe('done')
    expect(await signIn({ [way]: lockedPem, [`${way}_password`]: locked })).toBe('done')
    expect(await signIn({ [way]: lockedPem, [`${way}_password`]: 'another' })).toBe('not_sent bad_connection')
    expect(await signIn({ [way]: lockedPem })).toBe('not_sent bad_connection')
    expect(await signIn({ [way]: `${file('client.pem')}\n${file('client.key', other)}` })).toBe('not_sent bad_connection')
    expect(await signIn({ [way]: pem, password: shop.wrongSecret })).toBe('refused no_login')
    if (encryptsItself) {
      await shop.run(`alter user ${account} identified by ''`)
      expect(await codeOf({ ...settings, sign_in: way }, JSON.stringify({ [way]: pem }))).toBe('done')
    }
    // a certificate of an authority that the server does not know
    expect(await signIn({ [way]: `${file('client.pem', other)}\n${file('client.key', other)}` })).toBe('refused no_login')
  }, 30_000)

  test('a secret without its parts is told by the names of the parts, before anything is sent', async () => {
    for (const secret of ['only-a-password', '{}', JSON.stringify({ [way]: 'no certificate' }), JSON.stringify({ [way]: file('client.pem') }), '[1]']) {
      const outcome = await attempt({ ...right(), sign_in: way }, secret)
      expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_connection', message: expect.stringContaining(`"${way}"`) })
      if (secret.length > 3) expect(JSON.stringify(outcome)).not.toContain(secret)
    }
  })
}

/** The first packet of a MySQL 8 that has no certificate: protocol 10, a name, a number, 20 bytes of chance, and what it can do. */
function greetingWithoutTls(): Buffer {
  const [chance, can] = [randomBytes(20).map((byte) => (byte % 94) + 33), 0x80a2_0a08 & ~0x0800]
  const low = Buffer.alloc(2)
  low.writeUInt16LE(can & 0xffff)
  const high = Buffer.alloc(2)
  high.writeUInt16LE((can >>> 16) & 0xffff)
  const body = Buffer.concat([Buffer.from([10]), Buffer.from('8.4.0\0'), Buffer.from([1, 0, 0, 0]), chance.subarray(0, 8), Buffer.from([0]), low, Buffer.from([45, 2, 0]), high, Buffer.from([21]), Buffer.alloc(10), chance.subarray(8), Buffer.from('\0caching_sha2_password\0')])
  return Buffer.concat([Buffer.from([body.length & 0xff, body.length >> 8, 0, 0]), body])
}
