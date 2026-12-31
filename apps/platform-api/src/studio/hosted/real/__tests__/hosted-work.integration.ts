/**
 * Work in a hosted Runtime while its machine goes away (RDY-6), with the real program: it is killed at random places of 50 runs, and it gets another size while 50 runs are open. The finance system
 * outside counts what was booked: nothing twice, and nothing lost.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type AtRuntime, type Refunds, refundsWorld } from './real-hosted-world.ts'

const RUNS = 50
let all: Refunds
let id: string
let ada: AtRuntime
let bo: AtRuntime

const seed = Number(process.env.HOSTED_SEED ?? Math.floor(Math.random() * 1e9))
let at = seed
const random = (below: number): number => {
  at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff
  return Math.floor((at / 0x80000000) * below)
}

beforeAll(async () => {
  // each call takes a while, so that a machine can go away in the middle of it
  all = await refundsWorld({ invoices: { killed: RUNS, sized: RUNS }, faultOf: () => ({ fault: 'slow', ms: 20 + random(250) }) })
  ;({ id, ada, bo } = all)
}, 90_000)
afterAll(() => all?.close())

test('fifty runs, each of them with its machine killed at a random place: each refund is booked once', async () => {
  const { allDone, booked, everyInvoice, start, statesOf, world: { machines, settled, w } } = all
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
  const { address, allDone, booked, business, everyInvoice, start, statesOf, world: { ok, settled } } = all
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
      const { status } = await ada.browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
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
