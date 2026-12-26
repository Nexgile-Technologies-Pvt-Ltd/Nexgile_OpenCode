/** Many runs whose answers are large and come at the same moment (#1650): through HTTP, with the real gateway and the real connector. */
import { refundFiles } from '@nexgile/agent-runtime/releases/testing'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** A workflow that reads a list of invoices for each customer that it is given. */
function files(): Map<string, Uint8Array> {
  const files = refundFiles()
  const texts = {
    'ontology/reads/all-invoices.yaml': `id: all-invoices
title: List all invoices of a customer
connection: ledgerly
call: { method: GET, path: /all }
input: { type: object, properties: { customerId: { type: string, maxLength: 80 } }, required: [customerId] }
output:
  type: object
  properties: { items: { type: array, items: { type: object, properties: { id: { type: string }, total: { type: string }, description: { type: string } }, required: [id, total] } } }
  required: [items]
state: approved
source: { kind: service, ref: ledgerly, place: GET /all }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`,
    'policies/large.cedar': 'permit (principal == Workflow::"large", action == Action::"all-invoices", resource);\n',
    'workflows/large.yaml': `id: large
title: Large
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
deadline: 2d
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { customers: { type: array, maxItems: 9, items: { type: string } } }, required: [customers] }
steps:
  - { id: all, title: All, kind: each, items: "\${input.customers}", at_once: 2, max: 9, steps: [{ id: one, title: One, kind: read, read: all-invoices, with: { customerId: "\${item}" } }] }
`,
  }
  for (const [path, text] of Object.entries(texts)) files.set(path, new TextEncoder().encode(text))
  return files
}

/** So many answers are held back until all of them can come at the same moment. */
let together = 0
let held: Array<() => void> = []
/** How often it was asked for each customer. */
const asked = new Map<string, number>()
const system = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const customer = new URL(request.url).searchParams.get('customerId')!
    asked.set(customer, (asked.get(customer) ?? 0) + 1)
    if (held.length < together) {
      await new Promise<void>((resolve) => {
        held.push(resolve)
        if (held.length === together) for (const go of held) go()
      })
    }
    const lines = customer.startsWith('small') ? 10 : 15_000
    return Response.json({ items: Array.from({ length: lines }, (_, index) => ({ id: `inv-${customer}-${index}`, total: `${index}.50`, description: `Paid by card, sent to Main Street ${index}` })) })
  },
})
let t: TestInstallation
let program: Program
let otto: TestCaller
beforeAll(async () => {
  t = await createInstallation(forBookings(system.url.origin))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator', 'auditor'] })
  const releaseId = await installedRelease(program, { files: files() })
  expect((await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })).kind).not.toBe('refused')
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.runtime.identities.put('finance', { kind: 'workflow', package: 'refund', id: 'large', sponsor: otto.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await system.stop(true)
})

const at = (path: string) => `/api/v1/areas/finance/${path}`
async function begin(customers: string[]): Promise<string> {
  const { status, body } = await call(program, otto, 'POST', at('workflows/large/runs'), { input: { customers } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
async function ends(runId: string): Promise<any> {
  await until(`${runId} is over`, async () => (await call(program, otto, 'GET', at(`runs/${runId}`))).body.endedAt !== null, 50_000)
  return (await call(program, otto, 'GET', at(`runs/${runId}`))).body
}

test('ten large answers at the same moment: those without room are asked for once more, and nobody sees a failure', async () => {
  together = 10
  const lists = Array.from({ length: 5 }, (_, run) => [`large-${run}-a`, `large-${run}-b`])
  const runs = await Promise.all(lists.map(begin))
  for (const runId of runs) {
    expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
    const { events } = (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body
    const steps = events.filter(({ event }: any) => event.type === 'step.finished' && event.step.startsWith('one'))
    expect(steps.map(({ event }: any) => [event.result, event.problem ?? null])).toEqual([['done', null], ['done', null]])
    // both lists are kept whole: nothing was cut to make room
    const kept = (await t.owner`select output_size::int as size from run_steps where run_id = ${runId} and output_size > 1000000`) as Array<{ size: number }>
    expect(kept.length).toBeGreaterThanOrEqual(2)
  }
  const times = [...asked.values()].reduce((sum, one) => sum + one, 0)
  // three had room at once
  expect(times).toBeGreaterThan(10)
  expect(Math.max(...asked.values())).toBe(2)
  const tried = (await t.owner`select max(failures)::int as failures, max(attempt)::int as attempts from agent_engine.steps`) as Array<{ failures: number; attempts: number }>
  expect(tried).toEqual([{ failures: 0, attempts: 2 }])
  // the Console is not built in every checkout
  expect(t.lines.filter(({ level, event }) => level !== 'info' && !['no_copies_of_the_record', 'no_console'].includes(event))).toEqual([])
})

test('small answers at the same moment are asked for once', async () => {
  asked.clear()
  held = []
  together = 10
  const runs = await Promise.all(Array.from({ length: 5 }, (_, run) => begin([`small-${run}-a`, `small-${run}-b`])))
  for (const runId of runs) expect(await ends(runId)).toMatchObject({ state: 'done', error: null })
  expect([...asked.values()]).toEqual(Array.from({ length: 10 }, () => 1))
})
