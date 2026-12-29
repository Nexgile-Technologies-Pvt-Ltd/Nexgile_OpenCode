/** A loop that calls a flow of another package a hundred times (FLW-5), with the real store, record and engine, and a program that ends in the middle. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { fixtureWith, flow } from '../../interpreter/__tests__/made-up.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { MemoryGateway } from '../../testing/index.ts'

const CHECK = `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }
steps:
  - { id: look, title: Look, kind: read, read: get-customer, with: { customerId: "\${input.customerId}" } }
  - { id: note, title: Note, kind: action, action: write-note, with: { customerId: "\${input.customerId}", note: "seen" }, on_failure: stop }
output: { name: "\${steps.look.output.name}" }
deadline: 5d
`
const EACH = `- id: all
  title: All
  kind: each
  items: \${input.list}
  at_once: 5
  max: 100
  steps:
    - { id: check, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: check, expects: { input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }, output: { type: object, properties: { name: { type: string } }, required: [name] }, changes: true }, with: { customerId: "\${item}" } }
  output: { of: "\${steps.check.output.name}" }`
const LIST = [...Array(100).keys()].map((n) => `C-${n}`)

let world: RunsWorld
beforeAll(async () => {
  world = await RunsWorld.open()
})
afterAll(() => world?.drop())

test('100 calls in a loop, with two stops of the program in the middle: each is done once, and the answers stand in the order of the list', async () => {
  const written: string[] = []
  const reached = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  world.outside.gateway = new MemoryGateway({
    reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: `Name of ${customerId}`, note: 'none' }) } },
    actions: { 'write-note': { key: ['customerId'], run: ({ customerId }) => {
      written.push(String(customerId))
      if (written.length === 20) reached[0]!.resolve()
      if (written.length === 70) reached[1]!.resolve()
      return {}
    } } },
  })
  const release = await world.install(fixtureWith('credit-check', { 'agent-package.yaml': (text) => `${text}\n`, 'workflows/check.yaml': CHECK }))
  const run = await world.start(flow(EACH, 'output: { all: "${steps.all.output}" }'), { list: LIST })
  for (const { promise } of reached) {
    await promise
    await world.restart()
  }
  expect(await world.over(run, 90_000)).toMatchObject({ result: 'done', output: { all: LIST.map((id) => ({ of: `Name of ${id}` })) } })
  expect([...new Set(written)].sort()).toEqual([...LIST].sort())
  expect(written).toHaveLength(100)
  const [{ runs, releases }] = (await world.sql`select count(*)::int as runs, array_agg(distinct release_id) as releases from runs where area_id = 'finance' and parent_run_id = ${run}`) as [{ runs: number; releases: string[] }]
  expect({ runs, releases }).toEqual({ runs: 100, releases: [release] })
  // the release was chosen once for all of them
  expect((await world.events(run, 'run.started'))[0]).toMatchObject({ uses: [{ package: 'credit-check', version: '3.2.0' }] })
}, 120_000)
