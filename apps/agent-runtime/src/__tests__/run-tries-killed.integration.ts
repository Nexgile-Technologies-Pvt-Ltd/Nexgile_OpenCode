/**
 * Runs that failed and are tried again (STP-5, #2173) with the real program as processes of its own: two of them work at the same runs and fall fifty times at
 * any place, and their database goes away while tries wait. Each try begins once, and in the books nothing stands twice or is left out.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { FallingPrograms, runsOf, untilSame } from './falling-programs.ts'
import { killAll } from './own-process.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs, startLedgerly } from './repairs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(400_000)

let t: TestInstallation
let books: Ledgerly
let line: Proxy
let otto: TestCaller
let text = ''
beforeAll(async () => {
  books = startLedgerly()
  t = await createInstallation((own) => (text = withFeatures('runs', 'flows', 'memory', 'settings', 'schedules')(forBookings(books.origin)(own)).replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  const program = await t.start({ fetch: undefined })
  otto = await addPerson(program, 'Otto', { finance: ['operator', 'finance-lead'] })
  await sponsorRepairs(program, otto.id)
  // what a program was asked for when it fell shows in a moment, and nobody waits five minutes for it
  await activeRepairs(program, { safeAgain: 'from_failed_step', late: '3s' })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await books?.stop()
})

/** Of each run the refund or a part that is put aside is refused at first, once to three times. */
function breaks(ids: readonly string[]): Array<{ invoiceId: string; amount: string; others: string[]; asks: boolean }> {
  const left = new Map(ids.map((id, at) => [at % 3 === 0 ? `aside ${id}-b` : `refund ${id}`, 1 + (at % 3)]))
  books.slowMs = 25
  books.isAway = ({ method, path, invoiceId }) => {
    if (method === 'GET') return null
    const name = `${path.endsWith('/refunds') ? 'refund' : 'aside'} ${invoiceId}`
    const times = left.get(name) ?? 0
    if (times > 0) left.set(name, times - 1)
    // now and then it is done, and the answer is lost
    return times > 0 ? 'refused' : Math.random() < 0.05 ? 'after' : null
  }
  return ids.map((invoiceId) => ({ invoiceId, amount: '1.00', others: [`${invoiceId}-a`, `${invoiceId}-b`], asks: false }))
}
const begin = (falling: FallingPrograms, input: { invoiceId: string }): Promise<void> =>
  falling.again(input.invoiceId, (url) => call({ url } as Program, otto, 'POST', '/api/v1/areas/finance/workflows/repair/runs', { input, tryAgain: { times: 10, pause: '10s', errors: ['any'] } }, { 'idempotency-key': input.invoiceId }))
const states = async (prefix: string) => Object.fromEntries((await t.owner`
  select s.state, count(*)::int as n from run_series s join runs r on r.area_id = s.area_id and r.id = s.id join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${prefix}%`} group by s.state`).map(({ state, n }: any) => [state, n]))
/** The same, and where the runs stand that are not over, so that a test which waits in vain shows it. */
async function standing(prefix: string): Promise<Record<string, unknown>> {
  const all = await states(prefix)
  if (Object.keys(all).every((state) => state === 'done')) return all
  return { ...all, open: (await runsOf(t, 'repair', prefix)).filter(([, state]) => !state.startsWith('done') && !state.startsWith('failed')) }
}
/** Nobody waits for the pauses. */
const hurry = async (isOver: () => boolean) => {
  for (; !isOver(); await Bun.sleep(300)) await t.owner`update run_series set next_at = now() where state = 'waits' and next_at > now()`
}

async function expectOnce(ids: readonly string[]): Promise<void> {
  const asked = Map.groupBy(books.asked.filter(({ invoiceId }) => ids.some((id) => invoiceId === id || invoiceId.startsWith(`${id}-`))), ({ what, invoiceId }) => `${what} ${invoiceId}`)
  expect([...asked.keys()].toSorted()).toEqual(ids.flatMap((id) => [`refund ${id}`, `aside ${id}-a`, `aside ${id}-b`]).toSorted())
  expect([...asked].filter(([, requests]) => new Set(requests.map(({ key }) => key)).size !== 1)).toEqual([])
  // Each try has one run, each run one try, and there are as many as failed and one more. A program that falls with the "no" of the books in its hand
  // has written nothing down: the next one asks once more in the same run, and that one goes well at once. Most of them failed all the same
  const series = (await t.owner`
    select c.key, s.number, (select count(*)::int from run_tries t where t.area_id = s.area_id and t.series_id = s.id) as tries, (select count(*)::int from runs o where o.area_id = c.area_id and o.case_id = c.id and o.parent_run_id is null) as runs,
      (select count(*)::int from run_tries t where t.area_id = s.area_id and t.series_id = s.id and t.failed_as is not null) as failed
    from run_series s join runs r on r.area_id = s.area_id and r.id = s.id join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`) as Array<Record<'number' | 'tries' | 'runs' | 'failed', number>>
  expect(series).toHaveLength(ids.length)
  expect(series.filter(({ number, tries, runs, failed }) => number !== tries || tries !== runs || failed !== number - 1)).toEqual([])
  expect(series.filter(({ failed }) => failed > 0).length).toBeGreaterThan(ids.length * 0.7)
}

test('programs that fall fifty times try each of 60 failed runs again until it goes well, and book everything once', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const ids = Array.from({ length: 60 }, (_, at) => `F${String(at).padStart(2, '0')}`)
  const inputs = breaks(ids)
  let isOver = false
  const hurries = hurry(() => isOver)
  // some of them begin while others are tried again. Each program lives long enough to begin a try, and falls in the middle of it
  const falls = await falling.while(inputs.map(async (input, at) => (await Bun.sleep(at * 800), begin(falling, input))), 50, () => 500 + Math.random() * 4500)
  console.log(`after ${falls} falls: ${JSON.stringify(await states('F'))}`)
  // the last two stay, and take over what those that fell have left
  await untilSame('the tries', () => standing('F'), { done: 60 }, 200_000)
  isOver = true
  await hurries
  expect(falls).toBeGreaterThanOrEqual(50)
  await expectOnce(ids)
  killAll()
}, 480_000)

test('the database is away for 30 seconds while tries wait: each of them begins once when it is back', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  await Promise.all([falling.start(), falling.start()])
  const ids = Array.from({ length: 20 }, (_, at) => `D${String(at).padStart(2, '0')}`)
  await Promise.all(breaks(ids).map((input) => begin(falling, input)))
  await untilSame('some tries wait', async () => ((await states('D')).waits ?? 0) > 5, true)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  let isOver = false
  const hurries = hurry(() => isOver)
  await untilSame('the tries', () => standing('D'), { done: 20 }, 200_000)
  isOver = true
  await hurries
  await expectOnce(ids)
  killAll()
}, 300_000)
