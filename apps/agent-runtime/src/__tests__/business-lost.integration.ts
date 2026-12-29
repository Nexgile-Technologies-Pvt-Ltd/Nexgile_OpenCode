/**
 * The systems of CNX-9 (#2017) with the real program, when no answer comes back: each system does what it is asked, and closes the line without a word. Two
 * programs make invoices, refunds, absences, folders and envelopes this way, and each of them is there once, and its run knows it. `CALLS=500` makes as many as the issue
 * asks for, in some three minutes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { BUSINESS, BUSINESS_FILES, BUSINESS_NAMES, businessSystems, ordersFor, wrongOf } from './business-files.ts'
import { ProgramsWithSystems } from './programs-with-systems.ts'

setDefaultTimeout(600_000)

const CALLS = Number(process.env.CALLS ?? 80)
/** So many for each system, and so many of them at once. */
const [EACH, AT_ONCE] = [Math.ceil(CALLS / BUSINESS_NAMES.length), 10]

let apps: FakeApps
let programs: ProgramsWithSystems

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  programs = await ProgramsWithSystems.open({ url: apps.url, cut: { before: 0, after: 0 }, isBusy: () => false, close: async () => {} }, await businessSystems(apps), { ...workflow(), ...BUSINESS_FILES })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await apps?.stop()
})

test(`${EACH} calls to each of ${BUSINESS_NAMES.length} systems do their work, and their answers are lost: each thing is there once, and no run is left in doubt`, async () => {
  await Promise.all([programs.start(), programs.start()])
  const began = Date.now()
  for (let done = 0; done < EACH; done += AT_ONCE) {
    const orders = await ordersFor(apps, 'l', Math.min(AT_ONCE, EACH - done), done)
    for (const name of BUSINESS_NAMES) apps.fault({ fault: 'lost_answer', service: name as never, times: orders.length / BUSINESS_NAMES.length, ...BUSINESS[name]!.call })
    await Promise.all(orders.map(({ name, input }) => programs.order(name, input)))
    expect(wrongOf(apps, orders, await programs.whenOver(orders.map(({ input }) => input.title)))).toEqual([])
    // so many answers were lost
    expect(apps.waitingFaults()).toEqual([])
  }
  expect(await programs.unknown()).toEqual([])
  console.log(`${EACH * BUSINESS_NAMES.length} answers were lost, in ${Math.round((Date.now() - began) / 1000)} seconds`)
})
