/**
 * Somebody has broken into Studio, and the settings of the Runtime let Studio try drafts (P7 of docs/security/agents-threat-model.md). They
 * write every order themselves, so its number, its draft and all that a "person" says are what they like. In the area for tests a release
 * works too, on data that Studio has never seen.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import { addRun, getRun, takeCase } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'
import { until } from '../src/__tests__/test-runs.ts'
import type { Program } from '../src/program.ts'
import { readStudioCommand, studioCommand } from '../src/studio-command.ts'

setDefaultTimeout(60_000)

const HEAD = 'format: nexgile.agents/v1\nname: tool-box\nversion: "1.0.0"\ntitle: Tool box\ndescription: It only waits.\nowner: role:finance-head\n'
const WAITS = `id: waits
title: Waits
time_zone: UTC
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { note: { type: string } }, required: [note] }
steps: [{ id: pause, title: Pause, kind: wait, for: 2d }]
output: { note: "\${input.note}" }
deadline: 10d
`

/** A draft that asks the business system something. */
const ASKS = {
  'workflows/asks.yaml': `id: asks
title: Asks
time_zone: UTC
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { note: { type: string } }, required: [note] }
steps: [{ id: look, title: Look, kind: read, read: look, with: { note: "\${input.note}" } }]
output: { note: "\${steps.look.output.note}" }
deadline: 1d
`,
  'connections.yaml': 'connections: { ledger: { kind: http, title: The ledger, access: itself } }\n',
  'ontology/reads/look.yaml': `id: look
title: Look at a note
connection: ledger
call: { method: GET, path: /notes, query: { note: "\${input.note}" } }
input: { type: object, properties: { note: { type: string } }, required: [note] }
output: { type: object, properties: { note: { type: string } }, required: [note] }
state: approved
source: { kind: document, ref: notes.pdf }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`,
  'policies/asks.cedar': 'permit (principal == Workflow::"asks", action, resource);\n',
}

/** The real system of the company. The drafts of Studio must not reach it. */
const real = { calls: 0 }
const system = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => (real.calls++, Response.json({ note: 'from the real books' })) })
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let t: TestInstallation
let program: Program

beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)}
  try-out: { name: Try out, timeZone: UTC, forTests: true, connections: { ledger: { kind: http, settings: { url: '${system.url.origin}', sign_in: none } } }, roles: { administrator: { people: [owner@acme.test] } } }
`)
  program = await t.start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await system.stop(true)
})

function draft(files: Record<string, string>): Uint8Array {
  const packed = packPackage(new Map([['agent-package.yaml', HEAD], ...Object.entries(files)].map(([path, text]) => [path!, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
const order = (id: string, more: object = {}, files: Record<string, string> = { 'workflows/waits.yaml': WAITS }) => studio.order({ do: 'try', id, link: 1, area: 'try-out', start: { workflow: 'waits' }, input: { note: 'x' }, ...more } as Parameters<MadeUpStudio['order']>[0], draft(files))
/** The first answer to it. */
const answered = async (id: string) => {
  await until('the order is answered', () => studio.answers.has(id), 20_000)
  return studio.answers.get(id)![0]!
}

/** A run of a release at work in the area for tests. */
async function realRun(): Promise<string> {
  const { store } = program.runtime
  const [runId, at] = [Bun.randomUUIDv7(), program.runtime.clock.now()]
  const releaseId = await addTestRelease(store, 'try-out')
  await store.inArea('try-out', async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: runId, caseId: Bun.randomUUIDv7(), runId, until: at, at })
    await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: { note: 'what nobody in Studio knows' } }, at })
  })
  return runId
}
const stateOf = async (runId: string) => (await program.runtime.store.inArea('try-out', (tx) => getRun(tx, runId)))?.state

test('P7 an order with the number of a run of a release: nothing of that run comes out, and it is not stopped', async () => {
  const runId = await realRun()
  order(runId)
  await Bun.sleep(3_000)
  studio.stopOrder(runId)
  await Bun.sleep(2_000)
  expect(await stateOf(runId)).toBe('running')
  // not one step, and no word about what it is
  expect(studio.progress.get(runId) ?? []).toEqual([])
  expect(studio.answers.get(runId)).toEqual([{ failed: 'input_refused', message: 'The number of this try belongs to other work of this Runtime. Start a new one.' }])
})

test('P7 a try that says it goes on from a run of a release gets nothing of it', async () => {
  const runId = await realRun()
  const id = Bun.randomUUIDv7()
  order(id, { from: { order: runId, step: 'pause' } })
  expect(await answered(id)).toMatchObject({ failed: 'input_refused', message: expect.stringContaining('is not kept here') })
})

test('P7 somebody marks the real system as one for tests in the database: a draft still does not reach it', async () => {
  const refused = async () => {
    const id = Bun.randomUUIDv7()
    order(id, { start: { workflow: 'asks' } }, ASKS)
    return answered(id)
  }
  const refusal = { result: { state: 'failed', problem: { code: 'no_access', message: expect.stringContaining('The connection "ledger" is not marked as one for tests') } } }
  expect(await refused()).toMatchObject(refusal)
  expect(await t.owner`update connections set for_tests = true where area_id = 'try-out' and name = 'ledger' returning name`).toHaveLength(1)
  expect(await refused()).toMatchObject(refusal)
  expect(real.calls).toBe(0)
  expect(t.lines.filter(({ event }) => event === 'connection_is_not_as_set')).toMatchObject([{ level: 'warn', area: 'try-out', what: 'connection', name: 'ledger' }])
})
