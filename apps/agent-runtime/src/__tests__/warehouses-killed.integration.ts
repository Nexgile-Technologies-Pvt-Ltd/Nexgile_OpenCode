/**
 * Reads of the four warehouses (DAT-2, #2004) in the real program, as a process of its own that is killed while they are asked: each run is done
 * once afterwards, with the right rows, and no question is left over there.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { isOver } from '../../../../infra/dev/fake-warehouses/core.ts'
import { ORDERS, startWarehouses, SYSTEM_NAMES, type Warehouses } from '../../../../infra/dev/fake-warehouses/world.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)

const AREA = '/api/v1/areas/finance'
/** The task asks for 50 runs, so for `KILLS=10`, which takes three minutes. */
const KILLS = Number(process.env.KILLS ?? 3)
const RUNS_OF_A_KILL = 5
const isApproved = 'state: approved\nsource: { kind: database, ref: snowflake, place: shop.orders }\nowner: role:sales-lead\nvalid: { from: 2026-12-01, until: null }\n'
const texts: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: open-orders\nversion: "1.0.0"\ntitle: Open orders\ndescription: Lists open orders from four warehouses.\nowner: role:sales-lead\n',
  'connections.yaml': `connections:\n${SYSTEM_NAMES.map((name) => `  ${name}: { kind: sql, title: The orders, access: itself }\n`).join('')}`,
  'policies/orders.cedar': `permit (\n  principal == Workflow::"list-open-orders",\n  action in [${SYSTEM_NAMES.map((name) => `Action::"orders-of-${name}"`).join(', ')}],\n  resource\n);\n`,
  'ontology/objects/order.yaml': `id: order\ntitle: Order\nkey: [orderNo]\nfields:\n  orderNo: { title: Number, type: string }\n  country: { title: Country, type: string }\n${isApproved}`,
  ...Object.fromEntries(SYSTEM_NAMES.map((name) => [
    `ontology/reads/orders-of-${name}.yaml`,
    `id: orders-of-${name}\ntitle: Read the open orders of a country\nconnection: ${name}\ncall:\n  table: shop.orders\n  columns: { orderNo: order_no }\n  where:\n    - { column: country, is: equals, value: "\${input.country}" }\n    - { column: is_open, is: equals, value: true }\n  order: [{ column: order_no, direction: up }]\n  limit: 50\ninput:\n  type: object\n  properties: { country: { type: string } }\n  required: [country]\noutput:\n  type: array\n  items: { type: object, properties: { orderNo: { type: string } }, required: [orderNo] }\n${isApproved.replace('snowflake', name)}`,
  ])),
  'workflows/list-open-orders.yaml': `id: list-open-orders\ntitle: List the open orders\ntime_zone: Europe/Berlin\ncase: { key: "\${input.request}" }\ntriggers: [{ id: by-hand, kind: manual }]\ndeadline: 1h\ninput:\n  type: object\n  properties:\n    request: { type: string, minLength: 1, maxLength: 40, title: Request }\n    country: { type: string, minLength: 2, maxLength: 2, title: Country }\n  required: [request, country]\nsteps:\n${SYSTEM_NAMES.map((name) => `  - { id: ${name}, title: Read the orders, kind: read, read: orders-of-${name}, after: [], with: { country: "\${input.country}" } }\n`).join('')}  - { id: done, title: Done, kind: end, result: listed, after: [${SYSTEM_NAMES.join(', ')}] }\noutput:\n${SYSTEM_NAMES.map((name) => `  ${name}: \${steps.${name}.output}\n`).join('')}`,
  'tests/germany.yaml': `id: germany\ntitle: The orders of Germany\nworkflow: list-open-orders\ninput: { request: R-1, country: DE }\nexpect: { result: listed }\n`,
}
const rowsOf = (country: string) => ORDERS.filter((order) => order.country === country && order.is_open).map(({ order_no }) => ({ orderNo: order_no }))

let settings = ''
let warehouses: Warehouses
let issuer: Bun.Server<undefined>
let t: TestInstallation
let operator: TestCaller

beforeAll(async () => {
  issuer = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ issuer: `${issuer.url.origin}/issuer`, authorization_endpoint: `${issuer.url.origin}/issuer/authorize`, token_endpoint: `${issuer.url.origin}/issuer/token`, jwks_uri: `${issuer.url.origin}/issuer/keys` }) })
  warehouses = await startWarehouses({ url: process.env.TEST_DATABASE_URL! })
  const connections = SYSTEM_NAMES.map((name) => `      ${name}: { kind: sql, settings: ${JSON.stringify(warehouses[name].reads.settings)}, secret: { env: SECRET_OF_${name.toUpperCase()} } }\n`).join('')
  t = await createInstallation((text) =>
    (settings = withFeatures('connections')(`${text}network: { noProxy: [127.0.0.1] }\n`)
      .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connectionHosts: [127.0.0.1]\n    connections:\n${connections}    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  for (const name of SYSTEM_NAMES) t.env[`SECRET_OF_${name.toUpperCase()}`] = Object.values(warehouses[name].reads.secret)[0]!
  const program = await t.start({ env: t.env, fetch: undefined })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  const administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const release = await installedRelease(program, { files: new Map(Object.entries(texts).map(([path, text]) => [path, new TextEncoder().encode(text)])), version: '1.0.0' })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const did = [
    await callProgram(program, operator, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'It is tested' }),
    await callProgram(program, administrator, 'PUT', `${AREA}/identities/workflow/open-orders/list-open-orders`, { sponsor: operator.id, until, connections: Object.fromEntries(SYSTEM_NAMES.map((name) => [name, name])) }),
  ]
  expect(did.map(({ status, body }) => [status, body.error])).toEqual([[200, undefined], [200, undefined]])
  await program.stop()
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await issuer?.stop(true)
  await warehouses?.close()
})

const call = ({ url }: Pick<OwnProcess, 'url'>, method: string, path: string, body?: unknown) => callProgram({ url } as Program, operator, method, `${AREA}/${path}`, body)
const asked = () => SYSTEM_NAMES.flatMap((name) => warehouses[name].questions().map((question) => ({ name, ...question })))

test(`${KILLS} killed programs in the middle of ${KILLS * RUNS_OF_A_KILL} runs: each run is done once with the right rows, and no question goes on over there`, async () => {
  const runs = new Map<string, string>()
  /** In how many of them a warehouse was asked in the moment of the kill. */
  let cutWhileAsked = 0
  let program = await startProcess(t, settings)
  for (let kill = 0; kill < KILLS; kill++) {
    // asleep for another while each time, so that the kill meets the reads at another place
    for (const name of SYSTEM_NAMES) warehouses[name].sleep(100 + kill * 130)
    const country = ['DE', 'AT', 'CH', 'FR'][kill % 4]!
    const mine = await Promise.all(Array.from({ length: RUNS_OF_A_KILL }, async (_, at) => {
      const { status, body } = await call(program, 'POST', 'workflows/list-open-orders/runs', { input: { request: `R-${kill}-${at}`, country } })
      expect([status, body.error]).toEqual([201, undefined])
      return body.runId as string
    }))
    for (const run of mine) runs.set(run, country)
    // a machine with other work needs a while until the first question is there
    const isOfMine = ({ label }: { label: unknown }) => mine.some((run) => JSON.stringify(label).includes(run))
    await until('the warehouses are asked', async () => asked().some(isOfMine), 60_000)
    await Bun.sleep(40 + kill * 60)
    const open = asked().filter((question) => !isOver(question)).map(({ label }) => JSON.stringify(label))
    cutWhileAsked += mine.filter((run) => open.some((label) => label.includes(run))).length
    await killProcess(program)
    program = await startProcess(t, settings)
    await until('all runs are over', async () => (await Promise.all(mine.map(async (run) => (await call(program, 'GET', `runs/${run}`)).body.state))).every((state) => state === 'done'), 60_000)
  }
  expect(runs.size).toBe(KILLS * RUNS_OF_A_KILL)
  // else nothing was tried
  expect(cutWhileAsked).toBeGreaterThan(KILLS)
  let askedAgain = 0
  for (const [run, country] of runs) {
    const { body: { events } } = await call(program, 'GET', `runs/${run}/events`)
    const all = (events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
    const count = (type: string, step?: string) => all.filter((event) => event.type === type && (step === undefined || (event.step ?? event.requestKey) === step)).length
    expect([run, count('run.finished')]).toEqual([run, 1])
    for (const name of SYSTEM_NAMES) {
      expect([run, name, count('action.done', name), count('step.finished', name)]).toEqual([run, name, 1, 1])
      expect(all.find((event) => event.type === 'action.done' && event.requestKey === name)!.output).toEqual(rowsOf(country))
      const selects = asked().filter((question) => question.name === name && JSON.stringify(question.label).includes(run) && /^select "?.?order_no/i.test(question.text)).length
      expect(selects).toBeLessThanOrEqual(2)
      if (selects === 2) askedAgain++
    }
  }
  console.log(`${KILLS} kills, ${runs.size} runs, ${cutWhileAsked} of them cut while a warehouse was asked, ${askedAgain} reads asked a second time`)
  expect(asked().filter((question) => !isOver(question))).toEqual([])
  await killProcess(program)
})
