/**
 * One package calls another one (FLW-5, #2066) in the real program, as processes of their own: two of them are killed at moments that nobody chose
 * while offers are written, people of the other team answer, and a new release of the called package becomes active. No call is lost, none
 * happens twice, everybody keeps the release that they began with, and the money is counted once. `KILLS=50` kills them as often as the plan asks.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { ENQUIRY, installOffice, officesIn, OfficesWorld, usualWords } from './two-packages.ts'

setDefaultTimeout(600_000)

const KILLS = Number(process.env.KILLS ?? 8)
/** So many offers are at work at a time, and every third of them is so large that a person of the other team decides. */
const WRITERS = 5
const SHARE_OF_LARGE = 3
/** The note about a customer says the sum. With two sums for one customer, a run can read the note of another one after its own, and then it looks for five minutes. */
const SMALL = { customerId: 'C-1', total: '1200.00' }
const LARGE = { customerId: 'C-2', total: '9000.00' }

const world = new OfficesWorld()
const running = new Set<OwnProcess>()
let settings = ''
let t: TestInstallation
let bob: TestCaller
let fiona: TestCaller
let ada: TestCaller
let newer = ''

beforeAll(async () => {
  const budgets = '{ checks: { for: package, package: credit-check, per: month, money: "1000", atEnd: warn }, sales: { for: package, package: new-offer, per: month, money: "1000", atEnd: warn }, everybody: { for: area, per: month, money: "1000", atEnd: warn } }'
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('    features: [flows, chat, usage]\n', `    features: [flows, chat, usage, budgets]\n    budgets: ${budgets}\n`)))
  const program = await t.start({ fetch: undefined })
  await officesIn(program)
  newer = await installOffice(program, 'credit-check', '3.4.0', { change: { 'agent-package.yaml': ['title: Credit check', 'title: Credit check of all shops'] } })
  bob = await addPerson(program, 'Bob', { finance: ['builder', 'operator'] })
  fiona = await addPerson(program, 'Fiona', { finance: ['finance-lead', 'operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  await program.stop()
  // an answer takes a moment, so that a program can die while somebody writes
  world.model.script = async (heard) => {
    await Bun.sleep(20 + Math.random() * 120)
    return usualWords(heard)
  }
}, 90_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, settings)
  running.add(program)
  return program
}
/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
const isOver = ({ state }: { state: string }): boolean => ['done', 'failed', 'cancelled', 'rejected'].includes(state)

test(`two programs are killed ${KILLS} times while offers are written: each of them has asked the other package once for each of its questions`, async () => {
  let kills = 0
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      // now and then one lives long enough to take over what a dead one has left, which happens after ten seconds
      await Bun.sleep(Math.random() < 0.15 ? 11_000 : 300 + Math.random() * 4_500)
      if (kills >= KILLS) return
      kills++
      running.delete(program)
      await killProcess(program)
    }
  })
  const offers: Array<{ id: string; enquiryId: string; customerId: string; total: string; isAfterChange: boolean }> = []
  let written = 0
  let isChanged = false
  const writing = Array.from({ length: WRITERS }, async () => {
    // the last one of each writer begins with the new release
    for (let mine = 0, isAfterChange = false; mine < 3 || kills < KILLS || !isAfterChange; mine++) {
      isAfterChange = isChanged
      const n = offers.length + 1
      const offer = { id: '', enquiryId: `E-${n}`, isAfterChange, ...(n % SHARE_OF_LARGE === 0 ? LARGE : SMALL) }
      offers.push(offer)
      offer.id = (await ask(bob, 'POST', '/workflows/new-offer/runs', { input: { ...ENQUIRY, customerId: offer.customerId, enquiryId: offer.enquiryId, total: offer.total } })).runId
      for (const last = Date.now() + 180_000; !isOver(await ask(bob, 'GET', `/runs/${offer.id}`)); await Bun.sleep(200)) if (Date.now() > last) throw new Error(`${offer.enquiryId} does not end: ${JSON.stringify(await ask(bob, 'GET', `/runs/${offer.id}`))}`)
      written++
    }
  })
  // Fiona answers what waits for her, with the same answer when she hears nothing
  let isDone = false
  const answering = (async () => {
    while (!isDone) {
      const waiting = (await t.owner`select id from questions where state = 'open'`) as Array<{ id: string }>
      for (const { id } of waiting) {
        await ask(fiona, 'POST', `/questions/${id}/answer`, { answer: { may: 'yes' } }).catch((error: Error) => {
          // the answer arrived before the program died, and the request that says it again comes with its key
          if (!error.message.includes('409')) throw error
        })
      }
      await Bun.sleep(200)
    }
  })()
  const changing = (async () => {
    // some have begun with the release of before, and others begin with the new one
    await until('half of the kills are over, and an offer is written', () => kills >= KILLS / 2 && written > 0, 300_000)
    await ask(ada, 'POST', `/releases/${newer}/activate`, { reason: 'The new title' })
    isChanged = true
  })()
  await Promise.all([...writing, ...loops, changing])
  isDone = true
  await answering
  expect(kills).toBe(KILLS)

  type Run = { id: string; package: string; workflow: string; state: string; parent: string | null; step: string | null; release: string; error: unknown }
  const all = (await t.owner`select id, package, workflow, state, parent_run_id as parent, parent_step as step, release_id as release, error from runs where area_id = 'finance' order by id`) as Run[]
  expect(all.filter(({ state }) => state !== 'done')).toEqual([])
  const versions = new Map(((await t.owner`select id, version from releases`) as Array<{ id: string; version: string }>).map(({ id, version }) => [id, version]))
  const used = new Map(((await t.owner`select run_id, release_id from run_releases where package = 'credit-check'`) as Array<{ run_id: string; release_id: string }>).map((one) => [one.run_id, one.release_id]))
  const versionsUsed = new Set<string>()
  for (const { id, isAfterChange } of offers) {
    const asked = all.filter(({ parent }) => parent === id)
    // one flow and one agent of the other package, each once, and both of the release that this offer began with
    expect(asked.map(({ package: of, workflow, step }) => [of, workflow, step]).toSorted()).toEqual([['credit-check', 'ask:credit-expert', 'write/credit-check.credit-expert/1'], ['credit-check', 'check-customer', 'check-customer']])
    expect(new Set(asked.map(({ release }) => release))).toEqual(new Set([used.get(id)!]))
    const version = versions.get(used.get(id)!)!
    if (isAfterChange) expect(version).toBe('3.4.0')
    versionsUsed.add(version)
  }
  expect(all).toHaveLength(offers.length * 3)
  expect([...versionsUsed].toSorted()).toEqual(['3.2.0', '3.4.0'])

  // each offer stands in the books once, and so does each note about the customer
  const large = offers.filter(({ total }) => total === LARGE.total).length
  const booked = Map.groupBy(world.offices.shared.booked, (one) => one)
  expect(Object.fromEntries([...booked].map(([what, times]) => [what, times.length]))).toEqual({ ...Object.fromEntries(offers.map(({ enquiryId }) => [`PUT offer ${enquiryId}`, 1])), 'PUT note C-1': offers.length - large, 'PUT note C-2': large })
  const questions = (await t.owner`select state, count(*)::int as n from questions group by 1`) as Array<{ state: string; n: number }>
  expect(questions).toEqual([{ state: 'answered', n: large }])

  // the record, the cost page and the budgets name the same sums, and the area counts each call once
  await until('all of the record is counted', async () => (await ask(ada, 'GET', '/usage')).isComplete, 60_000)
  const sums = (await t.owner`
    select r.package, sum((e.details ->> 'costUsd')::numeric)::text as usd from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id where e.area_id = 'finance' and e.type = 'model.called' group by 1`) as Array<{ package: string; usd: string }>
  const paid = Object.fromEntries(sums.map(({ package: of, usd }) => [of, Number(usd)])) as Record<'credit-check' | 'new-offer', number>
  const both = paid['credit-check'] + paid['new-offer']
  const { total, lines } = await ask(ada, 'GET', '/usage?by=package')
  expect(Number(total.costUsd)).toBeCloseTo(both, 9)
  for (const of of ['credit-check', 'new-offer'] as const) expect([of, Number(lines.find((line: any) => line.package === of)?.costUsd)]).toEqual([of, expect.closeTo(paid[of], 9)])
  await until('nothing is set aside any more', async () => (await ask(ada, 'GET', '/budgets')).budgets.every(({ all: { held } }: any) => Number(held) === 0), 60_000)
  const { budgets } = await ask(ada, 'GET', '/budgets')
  const usedOf = (id: string): number => Number(budgets.find((one: any) => one.id === id).all.used)
  // the budget of the package that calls holds above both
  expect([usedOf('checks'), usedOf('sales'), usedOf('everybody')]).toEqual([expect.closeTo(paid['credit-check'], 9), expect.closeTo(both, 9), expect.closeTo(both, 9)])
  console.log(`${kills} programs killed, ${offers.length} offers, ${all.length} runs, ${questions[0]!.n} answers of a person`)
})
