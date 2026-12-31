/**
 * The real program of a hosted Runtime is killed (`kill -9`, and its PostgreSQL with it) at a random moment (RDY-7): while people work, while it takes another size, while a copy begins beside it and while a new
 * version is tried and put in its place. Now and then its volume is lost too, and it comes back from the copies. Every refund that a person entered is booked once, and none is lost but what was entered
 * in the last moments before a volume was lost.
 *
 * For the numbers of the issue: `TEST_COPIES_KILLS=50 bun test ./<this file>`. `TEST_COPIES_SEED` has the moments of another run.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { REFUND_BY_HAND } from '../../../../../../../../packages/agent-runtime/src/releases/testing/refund-by-hand.ts'
import { ADA, type AtRuntime, copiesSteps, type Refunds, refundsWorld } from '../../__tests__/real-hosted-world.ts'

const KILLS = Number(process.env.TEST_COPIES_KILLS ?? 5)
const SEED = Number(process.env.TEST_COPIES_SEED ?? 2133)
/** What goes on when it is killed, in turn. The fifth takes the volume away. */
const ROUNDS = ['size', 'beside', 'update', 'work', 'lost'] as const
/** Entered before each kill, and while it is away. */
const EACH = 4

let all: Refunds
let ada: AtRuntime
beforeAll(async () => {
  all = await refundsWorld({ hasCopies: true, invoices: { round: KILLS * EACH, late: KILLS } })
  ada = all.ada
}, 120_000)
afterAll(() => all?.close(), 60_000)

const { change, copies, restoreIs, signedInNow, until } = copiesSteps(() => all.world, () => all.id)

/** The same numbers in each run of the test (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** As a program of the customer does it: it asks with the same key until it gets an answer. */
async function enter(invoiceId: string): Promise<string> {
  for (;;) {
    const { status, text } = await ada.browser.go(`${all.address}/api/v1/areas/service/workflows/${REFUND_BY_HAND.name}/runs`, {
      method: 'POST', headers: { accept: 'application/json', origin: all.address, 'content-type': 'application/json', 'idempotency-key': invoiceId },
      body: JSON.stringify({ input: { invoiceId, customerId: 'cus-1', amount: '1.00' } }),
    }).catch(() => ({ status: 0, text: '' }))
    if (status === 200 || status === 201 || status === 202) return (JSON.parse(text) as { runId: string }).runId
    if (status >= 400 && status < 500 && status !== 429) throw new Error(`${invoiceId}: ${status} ${text.slice(0, 200)}`)
    await Bun.sleep(200)
  }
}

test(`${KILLS} kills at a random moment: every refund is booked once, and none is lost`, async () => {
  const { address, allDone, booked, everyInvoice, id, signIn, statesOf, world: { c, config, call, folder, machines, ok } } = all
  const { owner, admin } = c.members.A
  const next = numbers(SEED)
  const runs: string[] = []
  const late: Array<{ invoice: string; run: string }> = []
  const lostMs: number[] = []
  const ends: string[] = []
  await until('a whole copy', async () => (await copies()).whole !== null)

  const works = () => until('it works again', async () => (await ok('GET', '')).state === 'ready' && (await ada.browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })).status === 200)
  for (let round = 0; round < KILLS; round++) {
    const what = ROUNDS[round % ROUNDS.length]!
    await signedInNow()
    const first = Array.from({ length: EACH }, (_, n) => `round-${round * EACH + n}`)
    runs.push(...(await Promise.all(first.slice(0, 2).map(enter))))
    let isOver: () => Promise<unknown> = works
    let wait = 2_000
    if (what === 'size') {
      const now = await ok('GET', '')
      await ok('POST', '/size', { was: now.edits, size: now.size === 'small' ? 'medium' : 'small' })
      wait = 9_000
    } else if (what === 'beside') {
      const at = new Date()
      await until('it is copied', async () => (await copies()).copiedUntil! > at.toISOString())
      const { restore } = await change('POST', '/restores', { hostedId: id, to: { at: at.toISOString() }, reason: 'To look at it.' }, owner)
      await change('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin)
      wait = 8_000
      isOver = async () => {
        expect(await restoreIs(['ready'])).toMatchObject({ id: restore!.id })
        await change('POST', `/restores/${restore!.id}/drop`, {}, owner)
        await until('nothing is beside it', async () => (await machines.list()).length === 1)
      }
    } else if (what === 'update') {
      const to = `1.8.${3 + round}`
      Object.assign(config, { image: `made-up:${to}`, version: to })
      const { update } = await until('it is announced', async () => {
        const now = await copies()
        return now.update?.to === to && now
      })
      await change('POST', `/updates/${update!.id}/now`, {}, owner)
      wait = 20_000
      isOver = () => until('the update is over', async () => {
        const now = await copies()
        return now.update === null && now.lastUpdate?.to === to && ends.push(`${round} ${now.lastUpdate.state}`)
      }, 180_000)
    } else if (what === 'lost') {
      // what was entered until here is copied, and after it goes on at a random moment
      await allDone(runs, 90_000, ada)
      const at = new Date().toISOString()
      await until('it is copied', async () => (await copies()).copiedUntil! > at)
      const invoice = `late-${round}`
      late.push({ invoice, run: await enter(invoice) })
    }

    // the jobs of the service go on, and people too
    const kill = Bun.sleep(next() * wait).then(async () => {
      if (what !== 'lost') return machines.kill((await machines.list()).map(({ spaceId }) => spaceId)[Math.floor(next() * (await machines.list()).length)]!)
      const brokenAt = Date.now()
      machines.kill(id)
      await rm(join(folder, (await machines.list())[0]!.spaceId, 'pg'), { recursive: true, force: true })
      return brokenAt
    })
    if (what === 'lost') {
      const brokenAt = Number(await kill)
      const { restore } = await until('it came back', async () => {
        const now = await copies()
        return now.restore?.kind === 'lost' && now.restore.state === 'done' && Date.parse(now.restore.askedAt) >= brokenAt - 1_000 && now
      })
      lostMs.push(Math.max(0, brokenAt - Date.parse(restore!.moment!)))
      ada = await signIn(ADA)
      await works()
      // nothing leaves before a person has compared
      await until('the area can be opened', async () => (await ada.here('GET', '/recovery')).otherRuns === 'no')
      await ada.here('POST', '/recovery/open', { reason: 'Compared with the finance system.' })
      runs.push(...(await Promise.all(first.slice(2).map(enter))))
    } else {
      const more = Promise.all(first.slice(2).map(enter))
      await Promise.all([kill, isOver()])
      await works()
      runs.push(...(await more))
    }
    console.log(`${round + 1} ${what}`)
  }

  await allDone(runs, 180_000, ada)
  expect(booked('round')).toEqual(everyInvoice('round'))
  // a refund of the last moments: booked at most once, and booked when its run is still there
  const there = await Promise.all(late.map(async ({ run }) => (await statesOf([run], ada).catch(() => ['gone']))[0]))
  const once = new Set(booked('late'))
  expect(booked('late')).toHaveLength(once.size)
  for (const [n, { invoice }] of late.entries()) if (there[n] === 'done') expect([invoice, once.has(invoice)]).toEqual([invoice, true])
  console.log(`${KILLS} kills; updates: ${ends.join(', ')}; lost before a volume broke, in ms: ${lostMs.join(', ')}; runs of the last moments: ${there.join(', ')}`)
  for (const ms of lostMs) expect(ms).toBeLessThan(5 * 60_000)
  expect((await machines.list()).length).toBe(1)
  expect((await call('GET', '')).body.hosted.problem).toBeNull()
}, KILLS * 90_000 + 240_000)
