/**
 * Whoever starts something in an area for tests hears through which connections it can change something in a system that nobody has called one for tests
 * (docs/agents/runtime.md, "An area for tests says so"): on the form of a start, and at a schedule.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

/** The settings of both areas name the system of the example, and only `finance` is there for tests. */
const withSystem = (test: string) => (text: string): string =>
  text
    .replace(/^( {4})timeZone: /gm, `$1features: [schedules, settings, connections]\n$1connections:\n$1  ledgerly: { kind: http, settings: { url: 'https://bank.acme.test', sign_in: none }${test} }\n$1  ledgerly-south: { kind: http, settings: { url: 'https://south.acme.test', sign_in: none }, test: true }\n$1timeZone: `)
    .replace('    features: [', '    forTests: true\n    features: [')
    .concat('models:\n  connections: { made-up: { kind: openai-compatible, address: "http://127.0.0.1:1", key: none } }\n  exchangeRates: { EUR: "1.10" }\n  areas:\n', ...['finance', 'sales'].map((area) => `    ${area}: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } } }\n`))
const OWN = 'refund_refund__k3f9a2xy'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t?.drop())

const active = async (program: Program, areaId: string): Promise<void> => {
  const result = await program.runtime.releases.activate({ areaId, releaseId: await installedRelease(program, {}, areaId), actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
}

test('the form and the schedule name the system, until somebody has marked it, and in an area for real work nothing is said', async () => {
  const first = await t.start({}, t.settings(withSystem('')))
  const ada = await addPerson(first, 'Ada', { finance: ['administrator', 'operator'], sales: ['administrator', 'operator'] })
  for (const area of ['finance', 'sales']) await active(first, area)
  const ask = async (program: Program, method: string, path: string, body?: unknown) => (await call(program, ada, method, `/api/v1/areas/${path}`, body)).body
  const form = async (program: Program, area: string) => (await ask(program, 'GET', `${area}/starts/refund.refund.by-hand/form`)).realSystems
  expect([await form(first, 'finance'), await form(first, 'sales')]).toEqual([['ledgerly'], []])

  for (const area of ['finance', 'sales']) expect(await ask(first, 'PUT', `${area}/settings/schedules.${OWN}`, { value: { title: 'Each night', at: ['0 2 * * *'], timeZone: 'Europe/Berlin', input: { invoiceId: { value: 'INV-1' }, letter: { value: 'Money back' } }, case: 'each_time' }, replaces: null, reason: 'We try it' })).not.toHaveProperty('error')
  const scheduled = async (program: Program, area: string) => {
    const { schedules } = await ask(program, 'GET', `${area}/schedules`)
    expect((await ask(program, 'GET', `${area}/schedules/${schedules[0].id}`)).schedule.realSystems).toEqual(schedules[0].realSystems)
    return schedules[0].realSystems
  }
  expect([await scheduled(first, 'finance'), await scheduled(first, 'sales')]).toEqual([['ledgerly'], []])

  // one behind which the area has two: while the real one can be chosen, the form says it, and no longer once the setting leads only to the other
  let last: number | null = null
  const choose = async (choices: object): Promise<void> => {
    const body = await ask(first, 'PUT', 'finance/settings/connectionChoices.refund_ledgerly', { value: { usual: 'south', choices }, replaces: last, reason: 'We try it' })
    expect(body).not.toHaveProperty('error')
    last = JSON.parse(/"number":(\d+)/.exec(JSON.stringify(body))![1]!) as number
  }
  const south = { title: 'South', connection: 'ledgerly-south' }
  await choose({ south, north: { title: 'North', connection: 'ledgerly' } })
  expect(await form(first, 'finance')).toEqual(['ledgerly'])
  await choose({ south })
  expect(await form(first, 'finance')).toEqual([])
  await first.stop()

  const second = await t.start({}, t.settings(withSystem(', test: true')))
  expect([await form(second, 'finance'), await scheduled(second, 'finance')]).toEqual([[], []])
})
