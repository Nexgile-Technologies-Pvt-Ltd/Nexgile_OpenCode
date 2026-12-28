/** The secret of before that goes on beside a new one (CNX-1, #2009), with every way to sign in, against a system that checks each request strictly. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync, type KeyObject, randomInt } from 'node:crypto'
import { mayOverlap } from '@nexgile/agent-connectors/secrets'
import { newRsaKeyPair, selfSignedClient } from '../../../../../../../infra/dev/certificates.ts'
import { DEV_LEDGERLY, startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness, type World, type YardlyState } from '../../../../../../../infra/dev/fake-business.ts'
import type { ToolOutcome } from '../../../../contracts/index.ts'
import type { Fetch } from '../../../../http/index.ts'
import type { OldSecret } from '../../../../secrets/index.ts'
import { OLD_FIRST_MS } from '../../../which-first.ts'
import { callOf, connected, SIGN_INS } from '../../__tests__/world.ts'
import type { HttpSettings } from '../../index.ts'
import { MOVE, READ, WAYS } from './ways.ts'

setDefaultTimeout(30_000)
let business: FakeBusiness
/** How far the clock is ahead, for the system and for the Runtime. */
let ahead = 0
const now = () => new Date(Date.now() + ahead)
/** The path of each request that has left. */
let sent: string[]
const counting: Fetch = (address, init) => {
  sent.push(new URL(String(address)).pathname)
  return fetch(address, init)
}
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0, now })
})
afterAll(async () => business.stop())
beforeEach(() => {
  ahead = 0
  sent = []
})

const nameOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
/** One that goes on beside a new one, and how often it was needed. */
function oldOf(value: string): OldSecret & { uses: number } {
  const old = { value, uses: 0, used: () => void old.uses++ }
  return old
}

// ── Yardly ────────────────────────────────────────────────────────────────────────────────────────────────────────

const { ca, client, signing } = yardlyKeys()
const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }) as string
/** The same kind of thing, which Yardly has never seen. */
function strangerTo(secret: string): string {
  const inJson = (text: string) => JSON.stringify(text).slice(1, -1)
  if (secret.includes('BEGIN CERTIFICATE')) {
    const other = selfSignedClient()
    return (['certificate', 'key'] as const).reduce((text, name) => text.replaceAll(client[name], other[name]).replaceAll(inJson(client[name]), inJson(other[name])), secret)
  }
  return secret
    .replaceAll(signing.rsa.pem, pem(newRsaKeyPair().privateKey))
    .replaceAll(signing.ec.pem, pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey))
    .replaceAll(YARDLY_SIGN_INS.aws.accessKeyId, `MADEUPYARDLYKEY${randomInt(10_000, 99_999)}`)
    .replaceAll(YARDLY_SIGN_INS.signedBody.key, `another-key-${randomInt(10_000, 99_999)}`)
}
const freight = () => business.openWorld({ yardly: { deliveries: [{ number: 'D-1' }] } })
const movesOf = (world: World) => (world.state().yardly as YardlyState).moves.map(({ messageId }) => messageId)
const move = (key: string) => callOf(MOVE, { number: 'D-1', day: '2027-04-01' }, { key })
const read = () => callOf(READ, { number: 'D-1' })

const OVERLAPPING = Object.entries(WAYS).filter(([, way]) => mayOverlap('http', way.settings({ url: 'https://yardly.example' })))
test('the ways that let the one before go on are those with a key, a token or a certificate, and none with a password', () => {
  expect(Object.keys(WAYS).filter((name) => !OVERLAPPING.some(([one]) => one === name))).toEqual(['a digest in the message', 'a password in the message', 'a certificate and a password'])
})

describe.each(OVERLAPPING)('%s', (_, way) => {
  /** A certificate that is not taken breaks the line, which can have other reasons too. */
  const NO = way.tls ? /^(refused|not_sent|not_known) (sign_in_needed|sign_in_not_possible|connection_lost)$/ : /^(refused|not_sent) sign_in_needed$/
  function open(world: World, secret: string, old: OldSecret | null) {
    const url = way.tls ? world.urls.yardly.replace(business.url, business.tlsUrl!) : world.urls.yardly
    const it = connected({ url, ...(way.tls && { ca }), ...way.settings({ url }) } as never, secret, { now, fetch: counting })
    it.connection.old = old
    return it
  }

  test('the new one goes first, and nobody hears of the old one', async () => {
    const world = freight()
    const old = oldOf(strangerTo(way.secret))
    const { connector } = open(world, way.secret, old)
    expect([nameOf(await connector.read(read())), nameOf(await connector.write(move('k-1')))]).toEqual(['done', 'done'])
    expect([movesOf(world), old.uses]).toEqual([['k-1'], 0])
    world.close()
  })

  test('the system does not know the new one yet: the old one works, a write happens once, and then the old one goes first for a while', async () => {
    const world = freight()
    const old = oldOf(way.secret)
    const { connector } = open(world, strangerTo(way.secret), old)
    expect(nameOf(await connector.write(move('k-1')))).toBe('done')
    expect([movesOf(world), old.uses]).toEqual([['k-1'], 1])
    // the calls after it are not refused once each
    const before = sent.length
    expect([nameOf(await connector.write(move('k-2'))), nameOf(await connector.read(read()))]).toEqual(['done', 'done'])
    const each = sent.slice(before)
    expect([movesOf(world), old.uses]).toEqual([['k-1', 'k-2'], 1])
    ahead = OLD_FIRST_MS + 1000
    const later = sent.length
    expect([nameOf(await connector.write(move('k-3'))), old.uses, movesOf(world).length]).toEqual(['done', 2, 3])
    // the new one was tried again, which is at least one request more
    expect(sent.length - later).toBeGreaterThan(each.length / 2)
    world.close()
  })

  test('many at the same moment with a new one that is not known yet: each happens once', async () => {
    const world = freight()
    const { connector, connection } = open(world, strangerTo(way.secret), oldOf(way.secret))
    connection.settings = { ...connection.settings, at_once: 10 }
    const outcomes = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? connector.read(read()) : connector.write(move(`k-${i}`)))))
    expect(new Set(outcomes.map(nameOf))).toEqual(new Set(['done']))
    expect([movesOf(world).length, new Set(movesOf(world)).size]).toEqual([10, 10])
    world.close()
  })

  test('the system knows none of the two: nothing happens, and nobody reads one of them', async () => {
    const world = freight()
    const [first, second] = [strangerTo(way.secret), strangerTo(way.secret)]
    const { connector } = open(world, first, oldOf(second))
    for (const outcome of [await connector.write(move('k-1')), await connector.read(read())]) {
      expect(nameOf(outcome)).toMatch(NO)
      for (const hidden of [first, second]) expect(JSON.stringify(outcome)).not.toContain(JSON.stringify(hidden).slice(1, -1))
    }
    expect(movesOf(world)).toEqual([])
    world.close()
  })

  test('the old one goes first and the system throws it away: the new one is there in the same call', async () => {
    const world = freight()
    const old = oldOf(way.secret)
    const { connector, connection } = open(world, strangerTo(way.secret), old)
    expect(nameOf(await connector.read(read()))).toBe('done')
    // an administrator turns them round, so that the one that goes first for now is another pair
    Object.assign(connection, { secret: way.secret, old: oldOf(strangerTo(way.secret)) })
    expect([nameOf(await connector.write(move('k-1'))), movesOf(world)]).toEqual(['done', ['k-1']])
    // without an old one there is nothing to fall back to
    Object.assign(connection, { secret: strangerTo(way.secret), old: null })
    expect(nameOf(await connector.write(move('k-2')))).toMatch(NO)
    expect(movesOf(world)).toEqual(['k-1'])
    world.close()
  })
})

// ── Ledgerly: a key in a header, a client of OAuth ────────────────────────────────────────────────────────────────

const LEDGER_READ = { method: 'GET', path: '/invoices/{id}' }
const books = () => business.openWorld({ ledgerly: { customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }] } })

describe.each(Object.entries({ header: SIGN_INS.header, oauth: SIGN_INS.oauth }))('Ledgerly with %s', (name, { sign_in, secret }) => {
  function open(world: World, given: string, old: OldSecret | null) {
    const it = connected({ url: world.urls.ledgerly, sign_in: sign_in(world.urls.ledgerly) as HttpSettings['sign_in'] }, given, { now, fetch: counting })
    it.connection.old = old
    return it
  }
  const getInvoice = (id: string) => callOf(LEDGER_READ, { id })

  test('the old one works until the system takes the new one', async () => {
    const world = books()
    const old = oldOf(secret)
    const { connector } = open(world, 'made-up-new', old)
    const each = []
    for (let i = 0; i < 3; i++) {
      const before = sent.length
      each.push([nameOf(await connector.read(getInvoice('i-1'))), sent.length - before, old.uses])
    }
    // OAuth: two questions for a token, and then the call. After that the token holds
    expect(each).toEqual([['done', name === 'oauth' ? 3 : 2, 1], ['done', 1, 1], ['done', 1, 1]])
    world.close()
  })

  test('a call that the system refuses for another reason is not sent twice', async () => {
    const world = books()
    const old = oldOf('made-up-old')
    const { connector } = open(world, secret, old)
    expect(nameOf(await connector.read(getInvoice('nobody')))).toMatch(/not_found$/)
    expect([sent.filter((path) => path.endsWith('/invoices/nobody')).length, old.uses]).toEqual([1, 0])
    world.close()
  })
})
