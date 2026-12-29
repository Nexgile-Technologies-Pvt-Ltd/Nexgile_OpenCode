/**
 * All that can do a piece of work a second time by accident, at once and with the real program (epic FLW, #1974): events that come twice and with a wrong
 * signature begin the runs, an operator holds the area again and again, the system of finance refuses for a while, two people repeat each run from a step by
 * chance at the same moment, and two programs fall all the time. In the books each refund stands once, and each letter is counted once.
 *
 * RUNS=1000 bun test ./src/__tests__/flows-killed.integration.ts   as many as the epic asks for
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { ADDRESSES } from './event-address-things.ts'
import { FallingPrograms, names } from './falling-programs.ts'
import { killAll } from './own-process.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs, startLedgerly } from './repairs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const RUNS = Number(process.env.RUNS ?? 40)
setDefaultTimeout(180_000 + RUNS * 2000)

const OWN = 'repairs.repair._epic1974'
const SECRET = 'a-made-up-secret-of-the-made-up-shop'
const AREA = '/api/v1/areas/finance'
const SEED = Number(process.env.SEED ?? 1974)
let state = SEED
const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
const oneOf = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!

let t: TestInstallation
let books: Ledgerly
let otto: TestCaller
let olga: TestCaller
let text = ''
beforeAll(async () => {
  books = startLedgerly()
  const input = '{ invoiceId: { from: body.id }, amount: { from: body.amount }, others: { from: body.others }, asks: { value: false } }'
  const address = `    eventAddresses:\n      repairs_repair__epic1974: { title: Shop, sign: { form: hmac, header: x-shop-signature }, event: body.type, id: headers.x-shop-id, input: ${input} }\n`
  t = await createInstallation((own) => (text = withFeatures('runs', 'flows', 'memory', 'event_addresses')(forBookings(books.origin)(own)).replace(/^( {2}finance:\n)/m, `$1${address}`)))
  const program = await t.start()
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'administrator'] })
  await sponsorRepairs(program, otto.id)
  await activeRepairs(program)
  expect((await call(program, olga, 'POST', `${ADDRESSES}/${OWN}/secret`, { value: SECRET })).status).toBe(201)
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await books?.stop()
})

const send = (id: string, secret = SECRET) => async (url: string): Promise<{ status: number; body: unknown }> => {
  const body = JSON.stringify({ type: 'letter.came', id, amount: '1.00', others: [`${id}-a`] })
  const headers = { 'content-type': 'application/json', 'x-shop-id': id, 'x-shop-signature': createHmac('sha256', secret).update(body).digest('hex') }
  const response = await fetch(`${url}/api/v1/events/finance.${OWN}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) })
  return { status: response.status, body: await response.json() }
}
interface RunOfCase { id: string; key: string; state: string; before: string | null }
/** The runs of the letters, the first one of each case first. */
const runsNow = async (): Promise<RunOfCase[]> =>
  (await t.owner`select r.id, c.key, r.state, r.repeats_run_id as before from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = 'repair' order by r.id`) as RunOfCase[]
const STEPS = { done: ['read', 'sum', 'every', 'look/1', 'aside/1', 'book', 'count', 'inner', 'note'], failed: ['read', 'sum', 'every', 'aside/1', 'book'] }

test(`${RUNS} runs with events that come twice, stops, a system that refuses, repeats and programs that fall: nothing is done twice, and nothing is lost`, async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const ids = names('L-', RUNS)
  const did = { events: 0, wrong: 0, stops: 0, repeats: 0, told: 0 }
  let isSent = false
  // the system of finance refuses the refund of each fifth letter, until its run has failed and somebody has repaired what was wrong
  books.refuses = new Set(ids.filter((_, at) => at % 5 === 2))
  let isOver = false

  const sending = async () => {
    const rest = [...ids]
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let id = rest.shift(); id !== undefined; id = rest.shift()) {
        if (rest.length % 5 === 0) {
          await falling.again(`${id} with a wrong signature`, async (url) => {
            const answer = await send(id!, 'not-the-secret-of-this-shop-at-all')(url)
            return answer.status >= 400 && answer.status < 500 ? { ...answer, status: 200 } : { ...answer, status: 500 }
          })
          did.wrong++
        }
        // twice at the same moment, or once more after the answer
        await Promise.all([falling.again(id, send(id)), ...(rest.length % 2 === 0 ? [falling.again(id, send(id))] : [])])
        if (rest.length % 2 === 1) await falling.again(id, send(id))
        did.events += 2
      }
    }))
    isSent = true
  }
  /** An operator holds everything for a moment, again and again. */
  const holding = async () => {
    while (!isOver) {
      await Bun.sleep(300 + random() * (1500 + RUNS * 10))
      if (random() < 0.4) continue
      await falling.again('a stop', (url) => call({ url } as Program, otto, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at something.' }))
      did.stops++
      await Bun.sleep(200 + random() * 600)
      // a request whose answer was lost was asked again, so there can be two
      for (const { id } of (await t.owner`select id from stops where ended_at is null`) as Array<{ id: string }>) {
        await falling.again('the end of a stop', async (url) => {
          const answer = await call({ url } as Program, otto, 'DELETE', `${AREA}/stops/${id}`, { reason: 'All is well.' })
          return answer.status === 404 || answer.status === 409 ? { ...answer, status: 200 } : answer
        })
      }
    }
  }
  /** Each run that is over is repeated once from a step by chance, by two people at the same moment, and a failed one until it is done. */
  const repeating = async () => {
    for (; ; await Bun.sleep(100)) {
      const runs = await runsNow()
      const last = [...Map.groupBy(runs, ({ key }) => key).values()].map((all) => ({ ...all.at(-1)!, count: all.length }))
      if (isSent && last.length === RUNS && last.every((run) => run.state === 'done' && run.count > 1)) break
      const next = last.filter((run) => run.state === 'failed' || (run.state === 'done' && run.count === 1)).slice(0, 8)
      await Promise.all(next.map(async ({ id, key: letter, state: end }) => {
        books.refuses.delete(letter)
        const step = oneOf(end === 'done' ? STEPS.done : STEPS.failed)
        const answers = await Promise.all([otto, olga].map(async (who) => {
          const key = crypto.randomUUID()
          let status = 0
          await falling.again(`${id} from ${step}`, async (url) => {
            const answer = await call({ url } as Program, who, 'POST', `${AREA}/runs/${id}/repeat`, { step, reason: 'It answers again' }, { 'idempotency-key': key })
            status = answer.status
            // the other one was faster and is still at it. When that repeat is over already, this is another one
            return answer.status === 409 ? { ...answer, status: 200 } : answer
          })
          return status
        }))
        const begun = answers.filter((status) => status < 300).length
        did.repeats += begun
        did.told += answers.length - begun
      }))
    }
    isOver = true
  }

  /** Two programs, each of which falls at any place. One of three lives is long enough to take over what another one has left: it has to see it stand still for ten seconds. */
  let falls = 0
  const fall = async () => {
    for (let program = await falling.start(); ; program = await falling.start()) {
      for (const end = Date.now() + (random() < 0.65 ? 200 + random() * 3000 : 11_000 + random() * (4000 + RUNS * 30)); Date.now() < end && !isOver; ) await Bun.sleep(50)
      if (isOver) return
      await falling.end(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  }
  await Promise.all([sending(), holding(), repeating(), fall(), fall()])
  const runs = await runsNow()
  console.log(`seed ${SEED}: ${runs.length} runs of ${RUNS} letters, ${JSON.stringify(did)}, ${falls} falls, ${books.asked.length} requests to change something, ${runs.filter((run) => run.state === 'failed').length} runs had failed`)

  // one first run for each letter, however often its event came
  const first = runs.filter(({ before }) => before === null)
  expect(first.map(({ key }) => key).toSorted()).toEqual(ids)
  expect(runs.length - first.length).toBe(did.repeats)
  // the last run of each is done, and the books have each refund and each part once: whoever asked more often asked with the same key
  const asked = Map.groupBy(books.asked, ({ what, invoiceId }) => `${what} ${invoiceId}`)
  expect([...asked.keys()].toSorted()).toEqual(ids.flatMap((id) => [`refund ${id}`, `aside ${id}-a`]).toSorted())
  expect([...asked].filter(([, requests]) => new Set(requests.map(({ key }) => key)).size !== 1)).toEqual([])
  expect([[...books.refunds.keys()].toSorted(), [...books.aside.keys()].toSorted()]).toEqual([ids, ids.map((id) => `${id}-a`)])
  // each letter is counted once
  await falling.again('the letters', async (url) => {
    const answer = await call({ url } as Program, otto, 'GET', `${AREA}/kept?workflow=repair`)
    if (answer.status === 200) expect(answer.body.values).toMatchObject([{ name: 'letters', value: RUNS }])
    return answer
  })
  // a wrong signature has begun nothing, and there was enough of everything
  expect([did.wrong > 0, did.stops > 0, did.repeats >= RUNS, did.told > 0, runs.some((run) => run.state === 'failed'), falls > 1]).toEqual([true, true, true, true, true, true])
})
