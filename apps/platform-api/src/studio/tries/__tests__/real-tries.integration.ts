/**
 * STU-10 with the real program of `apps/agent-runtime`: a person in Studio tries a draft, answers what it asks, and goes on from a step with
 * another input. The Runtime speaks with platform-api over a real port, and its runs go through the real engine and gateway to a made-up
 * finance system. Run by `bun run test:platform studio/tries/__tests__/real` with TEST_DATABASE_URL.
 *
 * With `NEXGILE_TRY_REAL_MODELS`, the path of a file as for `packages/agent-runtime/security/real-models.ts`, the refund example is tried with
 * the first two models of this file side by side as well. That needs the keys that the file names, and costs less than one cent.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TryResult, TrySaid, TryStep } from '@nexgile/agent-spec/studio-link'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { StudioRuntimeList, StudioRuntimeMade, StudioTryLook, type StudioNewTry, type StudioTry } from '@nexgile/platform-client'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import { createInstallation, type TestInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { newInvoice, refundsOf } from '../../../../../agent-runtime/src/__tests__/undo-things.ts'
import { readStudioCommand, studioCommand } from '../../../../../agent-runtime/src/studio-command.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const EXAMPLE = join(import.meta.dir, '../../../../../../packages/agent-runtime/examples/refund')
const WORKFLOW = `id: short
title: A refund
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR } }
  required: [invoiceId, amount]
steps:
  - { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: pause, title: Two days, kind: wait, for: 2d }
  - { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: other }, on_failure: stop }
output: { refund: "\${steps.book.output.id}" }
deadline: 10d
`
const files = [
  ...[...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => ({ path: file.replaceAll('\\', '/'), content: readFileSync(join(EXAMPLE, file), 'utf8') })),
  { path: 'workflows/short.yaml', content: WORKFLOW },
  { path: 'policies/short.cedar', content: 'permit (principal == Workflow::"short", action in [Action::"get-invoice", Action::"book-refund"], resource);\n' },
]

const REAL = process.env.NEXGILE_TRY_REAL_MODELS ? (Bun.YAML.parse(readFileSync(process.env.NEXGILE_TRY_REAL_MODELS, 'utf8')) as { connections: Record<string, unknown>; models: Array<{ model: string }> }) : { connections: {}, models: [] }
/** By the role in the area `real-models`. */
const REAL_ROLES = REAL.models.slice(0, 2).map((model, at) => [`real-${at + 1}`, model] as const)
const MODEL = '{ connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } }'

let w: OrgsWorld
let c: TwoOrgContext
let server: ReturnType<typeof Bun.serve>
let business: FakeBusiness
let vendors: MadeUpVendors
let t: TestInstallation
let runtimeId = ''
let projectId = ''
const paths: string[] = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu10real')
  w.clock.now = Date.now()
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    fetch(request) {
      const { pathname, search } = new URL(request.url)
      paths.push(pathname)
      return w.fetch(`http://api.test${pathname}${search}`, { method: request.method, headers: request.headers, signal: request.signal, ...(request.method !== 'GET' && { body: request.body }) })
    },
  })
  business = await startFakeBusiness({ port: 0 })
  vendors = await startVendors()
  const ledgerly = (more = '') => `{ ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${more} } }`
  const area = (id: string, connections: string) => `  ${id}:\n    name: ${id}\n    timeZone: Europe/Berlin\n    forTests: true\n    roles: { administrator: { people: [owner@acme.test] }, finance-lead: { people: [lead@acme.test] }, finance-head: { people: [head@acme.test] } }\n    connections: ${connections}\n`
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `http://127.0.0.1:${server.port}\n  orders: [releases, try]`)}
${area('try-out', ledgerly(', test: true'))}${area('real-systems', ledgerly())}${area('real-models', ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`))}models:
  exchangeRates: { EUR: "1.10" }
  connections: ${JSON.stringify({ ...REAL.connections, 'made-up': { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: 'none' } })}
  areas: { try-out: { main: ${MODEL} }, real-systems: { main: ${MODEL} }, real-models: ${JSON.stringify(Object.fromEntries(REAL_ROLES))} }
`)
  await t.start({ env: { ...process.env, ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } })
  const { runtime, pairing } = StudioRuntimeMade.parse((await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`, { name: 'Nordstern' })).body)
  runtimeId = runtime.id
  expect(await studioCommand(readStudioCommand(['pair', '--code', pairing.code])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('Studio knows its areas', async () => StudioRuntimeList.parse((await w.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`)).body).runtimes[0]!.areas.length > 0)
  const made = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/projects`, { title: 'Refunds', files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  projectId = made.body.id
}, 120_000)
beforeEach(() => {
  w.clock.now = Math.max(w.clock.now, Date.now())
})
afterAll(async () => {
  await t?.drop()
  await w?.deps.studioLink.close()
  await server?.stop(true)
  await business?.stop()
  await vendors?.close()
  await w?.close()
}, 60_000)

const tries = (rest = '') => `/api/v1/orgs/${c.orgA.id}/studio/projects/${projectId}/tries${rest}`
async function start(over: Partial<StudioNewTry>): Promise<string> {
  const res = await w.call(c.members.A.editor, 'POST', tries(), { runtimeId, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'short' }, models: [null], ...over })
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return (res.body.tries as StudioTry[])[0]!.id
}
/** Looks as the page does: only for what is new, and keeps the newest of each step. */
function page(id: string) {
  const steps = new Map<number, TryStep>()
  let after = 0
  const look = async () => {
    // nobody may look more than 20 times a second
    await Bun.sleep(100)
    w.clock.now = Math.max(w.clock.now, Date.now())
    const seen = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${id}?after=${after}`))).body)
    after = seen.at
    for (const { place, step } of seen.steps) steps.set(place, step as unknown as TryStep)
    return seen
  }
  return {
    look,
    steps: () => [...steps].sort(([a], [b]) => a - b).map(([, step]) => step),
    step: (key: string) => [...steps.values()].find((step) => step.key === key),
    async until(what: string, holds: () => boolean) {
      await until(what, async () => {
        const seen = await look()
        if (!holds() && seen.try.endedAt) throw new Error(`It ended before this: ${what}. ${JSON.stringify([seen.result, seen.failure])}`)
        return holds()
      })
    },
    async end(): Promise<{ result: TryResult | null; look: StudioTryLook }> {
      let last: StudioTryLook
      await until('it ends', async () => (last = await look()).try.endedAt !== null && !last.more, 30_000)
      return { result: last!.result as TryResult | null, look: last! }
    },
  }
}
const say = async (id: string, what: TrySaid) => expect((await w.call(c.members.A.editor, 'POST', tries(`/${id}/say`), { what })).status).toBe(201)

// First of all, because the people who answer for a try are made with the first one: two at once had made one of them fail
test('two models side by side as the very first tries of a Runtime: both begin', async () => {
  const invoiceId = await newInvoice(business)
  const res = await w.call(c.members.A.editor, 'POST', tries(), { runtimeId, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'short' }, models: [null, 'main'], input: { invoiceId, amount: '20.00' } })
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  await Promise.all((res.body.tries as StudioTry[]).map(async ({ id }) => {
    const p = page(id)
    await p.until('it waits for two days', () => p.step('pause')?.state === 'waiting')
    expect((await w.call(c.members.A.editor, 'POST', tries(`/${id}/stop`))).body.state).toBe('stopped')
  }))
  expect(refundsOf(business, invoiceId)).toEqual([])
})

test('from the click to the end: the first step within five seconds, "go on now", a yes, and the action is done in the test system alone', async () => {
  const invoiceId = await newInvoice(business)
  const began = performance.now()
  const id = await start({ input: { invoiceId, amount: '900.00' } })
  const p = page(id)
  await p.until('the first step is there', () => p.steps().length > 0)
  expect(performance.now() - began).toBeLessThan(5_000)

  await p.until('it waits for two days', () => p.step('pause')?.state === 'waiting')
  expect(p.step('look')).toMatchObject({ state: 'done', output: { value: { total: '1500.00' } } })
  await say(id, { do: 'go_on', step: 'pause' })
  await p.until('it asks', () => (p.step('book')?.asks.length ?? 0) > 0)
  expect(refundsOf(business, invoiceId)).toEqual([])
  const [ask] = p.step('book')!.asks
  expect(ask).toMatchObject({ state: 'open', role: 'finance-lead', about: { kind: 'approval', input: { value: { invoiceId, amount: '900.00' } } } })
  await say(id, { do: 'decide', ask: 'another', answer: 'yes', reason: null })
  await say(id, { do: 'decide', ask: ask!.id, answer: 'yes', reason: null })
  const { result, look } = await p.end()
  expect(look.try.state).toBe('done')
  expect(result).toMatchObject({ state: 'done', problem: null })
  expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  expect(p.steps().map(({ key, state }) => [key, state])).toEqual([['look', 'done'], ['pause', 'done'], ['book', 'done']])
  expect(look.said.map(({ problem, heardAt }) => [problem, heardAt !== null])).toEqual([[null, true], ['This try has not asked that.', true], [null, true]])

  // the same from the action, with a smaller amount for another invoice: what was before it is taken over, and nobody has to say yes
  const other = await newInvoice(business)
  const next = page(await start({ from: { tryId: id, step: 'book', input: { invoiceId: other, amount: '20.00', reason: 'other' } } }))
  expect((await next.end()).result).toMatchObject({ state: 'done' })
  expect(next.steps().map(({ key, state }) => [key, state])).toEqual([['look', 'taken_over'], ['pause', 'taken_over'], ['book', 'done']])
  expect([refundsOf(business, invoiceId), refundsOf(business, other)]).toEqual([['booked'], ['booked']])
})

test('an answer that somebody pinned in Studio: the real Runtime does not ask the system for it, does everything after it, and says so', async () => {
  const invoiceId = await newInvoice(business)
  const id = await start({ input: { invoiceId, amount: '20.00' } })
  const p = page(id)
  await p.until('it waits for two days', () => p.step('pause')?.state === 'waiting')
  await say(id, { do: 'go_on', step: 'pause' })
  await p.end()
  const pins = `/api/v1/orgs/${c.orgA.id}/studio/projects/${projectId}/try-pins`
  const made = await w.call(c.members.A.editor, 'POST', pins, { tryId: id, step: 'look', for: 'me' })
  expect([made.status, made.status === 201 ? '' : made.text]).toEqual([201, ''])

  // an invoice that the finance system does not have: whoever asked for it would be refused
  const next = page(await start({ input: { invoiceId: 'R-NOT-THERE', amount: '20.00' }, pins: [made.body.id] }))
  await next.until('it waits for two days', () => next.step('pause')?.state === 'waiting')
  expect(next.step('look')).toMatchObject({ state: 'pinned', output: { value: { id: invoiceId, total: '1500.00' } }, costUsd: '0' })
  expect((await next.look()).try.pins).toBe(1)
  expect(business.calls.filter(({ path }) => path.includes('R-NOT-THERE'))).toEqual([])
  await say((await next.look()).try.id, { do: 'go_on', step: 'pause' })
  // the action is no answer that anybody can pin: it asks the system, which does not know this invoice
  expect((await next.end()).result).toMatchObject({ state: 'failed', problem: { step: 'book' } })
  expect((await w.call(c.members.A.editor, 'POST', pins, { tryId: id, step: 'book', for: 'me' })).body.error.details.reason).toBe('not_pinnable')
})

test.skipIf(REAL_ROLES.length < 2)('two real models read the same letter side by side: each books the refund in a system of its own after a yes, and the page has its cost', async () => {
  const res = await w.call(c.members.A.editor, 'POST', tries(), {
    runtimeId, area: 'real-models', version: 1, start: { kind: 'workflow', id: 'refund' }, models: REAL_ROLES.map(([role]) => role),
    input: { letterId: 'letter-1', customerId: 'cus-1004', letter: 'The display units (invoice inv-1012) arrived broken. We want all of our money for it back.' },
  })
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  const made = res.body.tries as StudioTry[]
  expect(made.map(({ model }) => model)).toEqual(REAL_ROLES.map(([role]) => role))
  await Promise.all(made.map(async ({ id }, at) => {
    const p = page(id)
    await p.until('it asks for a yes', () => (p.step('book')?.asks.length ?? 0) > 0)
    await say(id, { do: 'decide', ask: p.step('book')!.asks[0]!.id, answer: 'yes', reason: null })
    const { result, look } = await p.end()
    const read = p.step('read-letter')!
    console.log(REAL_ROLES[at]![1].model, JSON.stringify({ state: look.try.state, costUsd: look.try.costUsd, read: read.output, models: read.models, steps: p.steps().map(({ key, state }) => `${key} ${state}`), result }))
    expect(result).toMatchObject({ state: 'done', problem: null })
    expect(read.models[0]).toMatchObject({ role: REAL_ROLES[at]![0], failure: null })
    expect(Number(look.try.costUsd)).toBeGreaterThan(0)
  }))
}, 180_000)

test('a request that somebody changed to name an area whose systems are not for tests: the Runtime refuses the step, and nothing arrives there', async () => {
  const invoiceId = await newInvoice(business)
  const before = business.calls.length
  const p = page(await start({ area: 'real-systems', input: { invoiceId, amount: '20.00' } }))
  expect((await p.end()).result).toMatchObject({ state: 'failed', problem: { code: 'no_access', step: 'look' } })
  expect(business.calls.length).toBe(before)
  // an area for real work is refused here already, and by the Runtime when Studio is wrong about it (apps/agent-runtime, tries.integration.ts)
  const refused = await w.call(c.members.A.editor, 'POST', tries(), { runtimeId, area: 'finance', version: 1, start: { kind: 'workflow', id: 'short' }, models: [null], input: { invoiceId, amount: '20.00' } })
  expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'area_not_for_tests'])
  expect(business.calls.length).toBe(before)
})

test('somebody stops it: the run in the Runtime ends, and the action is never done', async () => {
  const invoiceId = await newInvoice(business)
  const id = await start({ input: { invoiceId, amount: '20.00' } })
  const p = page(id)
  await p.until('it waits', () => p.step('pause')?.state === 'waiting')
  expect((await w.call(c.members.A.editor, 'POST', tries(`/${id}/stop`))).body.state).toBe('stopped')
  await until('the run is over', async () => (await t.owner`select state from runs where id = ${id}`)[0]?.state === 'canceled')
  expect(refundsOf(business, invoiceId)).toEqual([])
})
