/**
 * The password of before that goes on beside a new one (CNX-1, #2009), against a real PostgreSQL behind a door that asks for the password itself:
 * most servers of tests let everybody in. What a real MySQL does with two passwords at once is in `mysql.container.ts`.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import net from 'node:net'
import type { ToolOutcome } from '../../../contracts/index.ts'
import type { OldSecret } from '../../../secrets/index.ts'
import { OLD_FIRST_MS } from '../../which-first.ts'
import { createSqlConnector, type SqlConnection, type SqlConnector } from '../index.ts'
import { BY_ID, callOf, openShop, SECRET, type Shop } from './world.ts'

/** Each password that somebody has shown at the door, and whether it was taken. */
let shown: Array<[password: string, isTaken: boolean]>
let taken: string[]

/** https://www.postgresql.org/docs/16/protocol-message-formats.html: AuthenticationCleartextPassword, PasswordMessage and ErrorResponse. */
function openDoor(to: { host: string; port: number }): net.Server {
  return net.createServer((client) => {
    client.on('error', () => client.destroy())
    let start: Buffer | null = null
    const listen = (data: Buffer): void => {
      if (start === null) {
        start = data
        client.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3]))
        return
      }
      const password = data.subarray(5, data.length - 1).toString('utf8')
      const isTaken = taken.includes(password)
      shown.push([password, isTaken])
      if (!isTaken) {
        const fields = Buffer.from('SFATAL\0VFATAL\0C28P01\0Mpassword authentication failed\0\0', 'latin1')
        const length = Buffer.alloc(4)
        length.writeInt32BE(fields.length + 4)
        client.end(Buffer.concat([Buffer.from('E'), length, fields]))
        return
      }
      client.off('data', listen)
      const server = net.connect(to.port, to.host, () => {
        server.write(start!)
        client.pipe(server).pipe(client)
      })
      server.on('error', () => client.destroy())
      client.on('close', () => server.destroy())
    }
    client.on('data', listen)
  })
}

let shop: Shop
let door: net.Server
let connection: SqlConnection
let connector: SqlConnector
let ahead: number
const oldOf = (value: string): OldSecret & { uses: number } => ({ value, uses: 0, used() { this.uses++ } })
const read = async (): Promise<string> => {
  const outcome: ToolOutcome = await connector.read(callOf(BY_ID, { id: 'r-1' }))
  for (const secret of [connection.password, connection.old?.value]) if (secret) expect(JSON.stringify(outcome)).not.toContain(secret)
  return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
}
const open = (password: string, old: OldSecret | null) => {
  connection.password = password
  connection.old = old
}

beforeAll(async () => {
  shop = await openShop()
  door = openDoor({ host: shop.settings.host, port: shop.settings.port! })
  await new Promise<void>((resolve) => door.listen(0, '127.0.0.1', resolve))
})
afterAll(async () => {
  connector?.close()
  door?.close()
  await shop?.close()
})
beforeEach(() => {
  connector?.close()
  ;[shown, taken, ahead] = [[], [SECRET], 0]
  connection = { settings: { ...shop.settings, host: '127.0.0.1', port: (door.address() as net.AddressInfo).port }, password: SECRET, old: null }
  connector = createSqlConnector({ connectionOf: () => Promise.resolve({ ...connection }), now: () => new Date(Date.now() + ahead) })
})

test('the new one works: the old one is never shown', async () => {
  const old = oldOf('of last year')
  open(SECRET, old)
  expect([await read(), await read(), shown, old.uses]).toEqual(['done', 'done', [[SECRET, true]], 0])
})

test('the database does not know the new one yet: the old one opens it, and then goes first for a while', async () => {
  const old = oldOf(SECRET)
  open('of tomorrow', old)
  expect([await read(), shown, old.uses]).toEqual(['done', [['of tomorrow', false], [SECRET, true]], 1])
  // another line to the same database, for reads that come at the same time
  expect(new Set(await Promise.all(Array.from({ length: 4 }, read)))).toEqual(new Set(['done']))
  expect(shown.filter(([password]) => password === 'of tomorrow')).toHaveLength(1)
  // the database learns the new one, and forgets the old one while that one goes first. The server behind the door too, in case it asks for a password
  await shop.admin.query(`alter role ${shop.reader} password 'of tomorrow'`)
  taken = ['of tomorrow']
  ahead = OLD_FIRST_MS - 60_000
  shown = []
  connector.close()
  connector = createSqlConnector({ connectionOf: () => Promise.resolve({ ...connection }), now: () => new Date(Date.now() + ahead) })
  expect([await read(), shown]).toEqual(['done', [['of tomorrow', true]]])
  await shop.admin.query(`alter role ${shop.reader} password '${SECRET}'`)
})

test('it knows none of the two, or there is no old one: each is shown once, and nobody reads them', async () => {
  open('one', oldOf('two'))
  expect([await read(), shown]).toEqual(['refused no_login', [['one', false], ['two', false]]])
  shown = []
  open('three', null)
  expect([await read(), shown]).toEqual(['refused no_login', [['three', false]]])
})

test('another failure than a refused password never brings the old one out', async () => {
  const old = oldOf(SECRET)
  open(SECRET, old)
  connection.settings = { ...connection.settings, database: 'nothing_here' }
  // PostgreSQL says so after the password, and with the same words for the person: the sign-in did not work
  expect(await read()).toBe('refused no_login')
  connection.settings = { ...connection.settings, port: 1 }
  shown = []
  expect([await read(), shown]).toEqual(['not_sent not_reachable', []])
})
