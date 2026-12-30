/**
 * Work in a hosted Runtime while its machine goes away (RDY-6), with the real program: it is killed at random places of 50 runs, and it gets another size while 50 runs are open. The finance system
 * outside counts what was booked: nothing twice, and nothing lost.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { REFUND_BY_HAND, refundByHand } from '../../../../../../../packages/agent-runtime/src/releases/testing/refund-by-hand.ts'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { Browser } from '../../__tests__/real-world.ts'
import { ORDER } from './hosted-world.ts'
import { ADA, BO, type RealHostedWorld, realHostedWorld } from './real-hosted-world.ts'

const RUNS = 50
const encoder = new TextEncoder()
let world: RealHostedWorld
let business: FakeBusiness
let books: ReturnType<FakeBusiness['openWorld']>
let id: string
let ada: AtRuntime
let bo: AtRuntime

/** Somebody of the customer, signed in to their Runtime. */
class AtRuntime {
  constructor(readonly browser: Browser, private readonly address: string) {}
  async call<T = any>(method: string, rest: string, body?: unknown): Promise<T> {
    const isFile = body instanceof Uint8Array
    const { status, text } = await this.browser.go(`${this.address}/api/v1${rest}`, {
      method, headers: { accept: 'application/json', origin: this.address, ...(body !== undefined && { 'content-type': isFile ? 'application/gzip' : 'application/json' }) },
      ...(body !== undefined && { body: isFile ? body : JSON.stringify(body) }),
    })
    if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
    return JSON.parse(text)
  }
  here = <T = any>(method: string, rest: string, body?: unknown): Promise<T> => this.call(method, `/areas/service${rest}`, body)
}

const seed = Number(process.env.HOSTED_SEED ?? Math.floor(Math.random() * 1e9))
let at = seed
const random = (below: number): number => {
  at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff
  return Math.floor((at / 0x80000000) * below)
}

beforeAll(async () => {
  // each call takes a while, so that a machine can go away in the middle of it
  business = await startFakeBusiness({ port: 0, faultOf: () => ({ fault: 'slow', ms: 20 + random(250) }) })
  const invoices = ['killed', 'sized'].flatMap((why) => Array.from({ length: RUNS }, (_, n) => ({ id: `${why}-${n}`, customerId: 'cus-1', total: '600.00', description: 'Made up' })))
  books = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices } })
  const system = `business.test:${business.port}`
  world = await realHostedWorld({ reaches: [system] })
  const { app, c, call, comesIn, ok, people, settled, until, w } = world
  const key = await testKey('Key of 2027')
  await w.t.admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at) values (${Bun.randomUUIDv7()}, ${c.orgA.id}, ${key.trust.name}, ${key.trust.public_key as string}, ${'a'.repeat(64)}, now())`

  const hosted = await ok('POST', '', ORDER)
  id = hosted.id
  await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })
  await until(id, ({ state }) => state === 'ready')
  await ok('POST', '/addresses', { address: system, note: 'The made-up finance system' })
  const { edits, text } = (await call('GET', '/settings')).body
  const set = await call('PUT', '/settings', {
    was: edits, secrets: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk },
    text: `${text}      finance-lead: { people: [${BO}] }
      finance-head: { people: [${BO}] }
    connections:
      ledgerly: { kind: http, settings: { url: "http://${system}${new URL(books.urls.ledgerly).pathname}", tls: off, sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }
`,
  })
  if (set.status !== 200) throw new Error(set.text)
  await settled(id)
  ;[ada, bo] = [ADA, BO].map(() => new AtRuntime(new Browser(app, '', c.members.A.owner), hosted.address)) as [AtRuntime, AtRuntime]
  await comesIn(ada.browser, hosted.address, ADA)
  await comesIn(bo.browser, hosted.address, BO)

  const { release } = await ada.here('POST', '/releases', await testRelease(key, { files: new Map([...refundByHand()].map(([path, content]) => [path, encoder.encode(content)])) }))
  await ada.here('POST', `/releases/${release.id}/activate`, { reason: 'The first one.', instead: null })
  const { id: sponsor } = await ada.call('GET', '/me')
  await ada.here('PUT', `/identities/workflow/${REFUND_BY_HAND.name}/${REFUND_BY_HAND.name}`, { sponsor, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' }, seen: null })
}, 90_000)
afterAll(async () => {
  await world?.close()
  await business?.stop()
})

const start = async (invoiceId: string, amount: string): Promise<string> => (await ada.here('POST', `/workflows/${REFUND_BY_HAND.name}/runs`, { input: { invoiceId, customerId: 'cus-1', amount } })).runId
const statesOf = (runs: readonly string[]): Promise<string[]> => Promise.all(runs.map(async (run) => (await ada.here('GET', `/runs/${run}`)).state as string))
const booked = (why: string): string[] => (books.state() as { ledgerly: { refunds: Array<{ invoiceId: string }> } }).ledgerly.refunds.map(({ invoiceId }) => invoiceId).filter((one) => one.startsWith(why)).sort()
const everyInvoice = (why: string): string[] => Array.from({ length: RUNS }, (_, n) => `${why}-${n}`).sort()
async function allDone(runs: readonly string[], most: number): Promise<void> {
  const until = performance.now() + most
  let states = await statesOf(runs)
  while (states.some((state) => state !== 'done') && performance.now() < until) {
    await Bun.sleep(500)
    states = await statesOf(runs)
  }
  expect(Object.groupBy(states, (state) => state)).toEqual({ done: runs.map(() => 'done') })
}

test('fifty runs, each of them with its machine killed at a random place: each refund is booked once', async () => {
  const { machines, settled, w } = world
  const runs: string[] = []
  let [hit, kills] = [0, 0]
  while (runs.length < RUNS) {
    const now = await Promise.all(Array.from({ length: Math.min(5, RUNS - runs.length) }, (_, n) => start(`killed-${runs.length + n}`, '10.00')))
    runs.push(...now)
    await Bun.sleep(random(700))
    hit += (await statesOf(now)).filter((state) => state !== 'done').length
    // the whole program at once, as when the machine under it is gone
    expect(machines.kill(id)).toBe(true)
    kills++
    await w.t.admin`update studio_hosted set next_at = now() where id = ${id}`
    await settled(id)
  }
  await allDone(runs, 120_000)
  expect(booked('killed')).toEqual(everyInvoice('killed'))
  console.log(`HOSTED_SEED=${seed}: ${kills} kills hit ${hit} of ${RUNS} runs`)
  expect(hit).toBeGreaterThan(RUNS / 2)
}, 300_000)

test('another size while fifty runs are open: the pause is under a minute, nobody is refused, and no run is lost', async () => {
  const { ok, settled } = world
  // five wait for a person, and the system of the others is away
  const large = await Promise.all(Array.from({ length: 5 }, (_, n) => start(`sized-${n}`, '500.01')))
  while ((await statesOf(large)).some((state) => state !== 'waiting')) await Bun.sleep(200)
  await business.pause()
  const small = await Promise.all(Array.from({ length: RUNS - large.length }, (_, n) => start(`sized-${large.length + n}`, '10.00')))
  const open = (await statesOf([...large, ...small])).filter((state) => !['done', 'failed'].includes(state)).length
  expect(open).toBe(RUNS)

  let isOver = false
  const answers: Array<{ status: number; ms: number }> = []
  const asking = Array.from({ length: 4 }, async () => {
    while (!isOver) {
      const began = performance.now()
      const { status } = await ada.browser.go(`${(await ok('GET', '')).address}/api/v1/me`, { headers: { accept: 'application/json' } })
      answers.push({ status, ms: performance.now() - began })
    }
  })
  await ok('POST', '/size', { was: (await ok('GET', '')).edits, size: 'medium' })
  await settled(id)
  isOver = true
  await Promise.all(asking)
  const pause = Math.round(Math.max(...answers.map(({ ms }) => ms)))
  console.log(`${open} open runs, the longest wait of a person was ${pause} ms`)
  expect([...new Set(answers.map(({ status }) => status))]).toEqual([200])
  expect(pause).toBeLessThan(60_000)

  await business.resume()
  const { entries } = await bo.here('GET', '/inbox')
  expect(entries).toHaveLength(large.length)
  for (const { id: approval } of entries) await bo.here('POST', `/approvals/${approval}/decide`, { answer: 'yes' })
  await allDone([...large, ...small], 120_000)
  expect(booked('sized')).toEqual(everyInvoice('sized'))
}, 300_000)
