/**
 * 200 runs that fail at a random place, are tried again by themselves until they go well, and act in a finance system that counts it (STP-5, #2173):
 * whatever fails, and however a try begins, nothing is done twice or left out.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs, startLedgerly } from './repairs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(400_000)

const SEED = Number(process.env.TRIES_SEED ?? Date.now() % 1_000_000)
let state = SEED
/** The same numbers for the same seed. */
const random = () => ((state = (state * 48_271 + 11) % 2_147_483_647) / 2_147_483_647)
const oneOf = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!

let t: TestInstallation
let books: Ledgerly
let program: Program
let otto: TestCaller
beforeAll(async () => {
  books = startLedgerly()
  t = await createInstallation((text) => withFeatures('runs', 'flows', 'memory', 'settings', 'schedules')(forBookings(books.origin)(text)))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator', 'finance-lead'] })
  await sponsorRepairs(program, otto.id)
})
afterAll(async () => {
  await t?.drop()
  await books?.stop()
})

const COUNT = 100
let counted = 0
/** Where it fails: at a read, inside a list, at an action, or in the run inside after the refund. */
const PLACES = ['read', 'look', 'aside', 'refund', 'inner'] as const

for (const safe of ['from_failed_step', 'from_start'] as const) {
  test(`${COUNT} runs that are tried again ${safe}, or only when nothing was changed yet`, async () => {
    await activeRepairs(program, { safeAgain: safe })
    const cases = Array.from({ length: COUNT }, (_, at) => {
      const id = `${safe}-${at}`
      const place = oneOf(PLACES)
      return { id, others: [`${id}-a`, `${id}-b`], place, at: place === 'look' || place === 'aside' ? `${id}-${oneOf(['a', 'b'])}` : id, begins: random() < 0.25 ? 'unchanged' : safe, left: place === 'aside' || place === 'refund' ? 1 + Math.floor(random() * 3) : 4 + Math.floor(random() * 7) }
    })
    const broken = new Map(cases.map((one) => [`${one.place} ${one.at}`, one]))
    books.isAway = ({ method, path, invoiceId }) => {
      const isInvoice = !path.endsWith('/refunds') && !path.endsWith('/aside')
      const names = method === 'GET' ? (isInvoice ? [`read ${invoiceId}`, `look ${invoiceId}`, ...(books.refunds.has(invoiceId) ? [`inner ${invoiceId}`] : [])] : []) : [`${path.endsWith('/refunds') ? 'refund' : 'aside'} ${invoiceId}`]
      const one = names.map((name) => broken.get(name)).find((found) => found !== undefined && found.left > 0)
      if (!one) return method === 'GET' || random() < 0.95 ? null : 'after'
      one.left--
      return method === 'GET' ? 'before' : 'refused'
    }
    const runs = await Promise.all(cases.map(async ({ id, others, begins }) => {
      const { status, body } = await call(program, otto, 'POST', '/api/v1/areas/finance/workflows/repair/runs', { input: { invoiceId: id, amount: '1.00', others, asks: false }, tryAgain: { times: 10, pause: '10s', errors: ['any'], begins } })
      expect(status).toBe(201)
      return body.runId as string
    }))
    // nobody waits for the pauses. Whatever has changed something already and may not begin again by itself is repeated by a person
    let byHand = 0
    const open = async () => {
      await t.owner`update run_series set next_at = now() where state = 'waits' and next_at > now()`
      const asks = (await t.owner`select s.id, s.run_id as last, t.step from run_series s join run_tries t on t.area_id = s.area_id and t.series_id = s.id and t.number = s.number where s.state in ('asks', 'over')`) as Array<{ id: string; last: string; step: string }>
      await Promise.all(asks.map(async ({ last, step }) => {
        byHand++
        const { status, body } = await call(program, otto, 'POST', `/api/v1/areas/finance/runs/${last}/repeat`, { step, reason: 'It answers again' })
        expect([status, body.error]).toEqual([200, undefined])
      }))
      return (await t.owner`select count(*)::int as n from run_series where state <> 'done'`)[0].n as number
    }
    await until('every one is done', async () => (await open()) === 0, 380_000)

    // each stands in the books once, whoever asked for it more often asked with the same key
    const asked = Map.groupBy(books.asked.filter(({ invoiceId }) => invoiceId.startsWith(`${safe}-`)), ({ what, invoiceId }) => `${what} ${invoiceId}`)
    expect([...asked.keys()].toSorted()).toEqual(cases.flatMap(({ id, others }) => [`refund ${id}`, ...others.map((other) => `aside ${other}`)]).toSorted())
    expect([...asked].filter(([, requests]) => new Set(requests.map(({ key }) => key)).size !== 1)).toEqual([])
    const tries = (await t.owner`select s.run_id, s.number, t.number as one, t.failed_as from run_series s join run_tries t on t.area_id = s.area_id and t.series_id = s.id where s.id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb)))`) as Array<{ number: number; one: number; failed_as: string | null }>
    // every one failed at least once, and each try but the last one failed
    expect(tries.filter(({ one }) => one === 1)).toHaveLength(COUNT)
    expect(tries.filter(({ one, failed_as: as }) => one === 1 && as === null)).toEqual([])
    expect(tries.filter(({ one, number, failed_as: as }) => (one === number) !== (as === null))).toEqual([])
    // and each letter is counted once
    counted += COUNT
    expect((await call(program, otto, 'GET', '/api/v1/areas/finance/kept?workflow=repair')).body.values).toMatchObject([{ name: 'letters', value: counted }])
    console.log(`seed ${SEED}, ${safe}: ${tries.length - COUNT} tries, ${byHand} of them by hand`)
  })
}
