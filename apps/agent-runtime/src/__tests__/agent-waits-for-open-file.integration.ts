/**
 * An agent of a workflow changes something that a colleague has open (docs/agents/gateway.md#when-somebody-has-it-open), in the whole program: the run says
 * what it waits for, since when and until when, and does it once when they have closed it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const END = `state: approved
source: { kind: service, ref: prices }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const FILES: Record<string, string> = {
  'workflows/prices.yaml': `id: prices
title: Set a price
time_zone: Europe/Berlin
case: { key: "\${input.lamp}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { lamp: { type: string, maxLength: 40 } }, required: [lamp] }
steps:
  - { id: set, title: Set it, kind: agent, agent: clerk, with: { lamp: "\${input.lamp}" }, on_failure: stop }
deadline: 1d
`,
  'agents/clerk.yaml': `id: clerk
title: Sets prices
role: You look after the price list.
instructions: Set the price of the lamp to 49.
model: main
mode: act
tools: [action:set-price]
input: { type: object, properties: { lamp: { type: string, maxLength: 40 } }, required: [lamp] }
output: { type: object, properties: { did: { type: string, maxLength: 200 } }, required: [did] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
`,
  'models.yaml': 'models:\n  main: { description: Writes. }\n',
  'connections.yaml': 'connections:\n  list: { kind: http, title: Price list, access: itself }\n',
  'ontology/objects/price.yaml': `id: price\ntitle: Price\ndescription: What a lamp costs.\nkey: [lamp]\nfields: { lamp: { type: string, title: Lamp }, euros: { type: integer, title: Euros } }\n${END}`,
  'ontology/reads/get-price.yaml': `id: get-price
title: Look at a price
object: price
connection: list
call: { method: GET, path: "/prices/{lamp}" }
input: { type: object, properties: { lamp: { type: string, maxLength: 40 } }, required: [lamp] }
output: { type: object, properties: { lamp: { type: string }, euros: { type: integer } }, required: [lamp, euros] }
${END}`,
  'ontology/actions/set-price.yaml': `id: set-price
title: Set a price
object: price
connection: list
call: { method: PUT, path: "/prices/{lamp}", body: { euros: "\${input.euros}" } }
input: { type: object, properties: { lamp: { type: string, maxLength: 40 }, euros: { type: integer } }, required: [lamp, euros] }
key: ["\${input.lamp}", "\${input.euros}"]
key_sent_as: none
check: { read: get-price, expect: "\${output.euros} == \${input.euros}" }
effect: final
undo: null
limit: { max: none, reason: It moves no money. }
approval: { when: never, reason: A price can be set again. }
${END}`,
  'policies/prices.cedar': 'permit (principal, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A price is set\nworkflow: prices\ninput: { lamp: L-1 }\nmust: true\nexpect: { actions: [{ action: set-price, times: 1 }] }\n',
}

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let otto: TestCaller
/** What the price list has, and how often it is asked to change it. */
const prices = new Map<string, number>()
let asked = 0
let isOpen = true

const done = (output: Extract<ToolOutcome, { kind: 'done' }>['output']): ToolOutcome => ({ kind: 'done', output, at: new Date().toISOString(), version: null, more: false, notes: [] })
const list: ToolConnector = {
  kind: 'http',
  read: async ({ input: { lamp } }) => (prices.has(String(lamp)) ? done({ lamp: lamp!, euros: prices.get(String(lamp))! }) : { kind: 'refused', code: 'not_found', message: 'There is no such lamp.' }),
  write: async ({ input: { lamp, euros } }) => {
    asked++
    if (isOpen) return { kind: 'refused', code: 'in_use', message: 'The price list is open at Mia Ott.' }
    prices.set(String(lamp), Number(euros))
    return done({})
  },
}

beforeAll(async () => {
  model = startScriptedModel()
  model.script = ({ input, answers }) => (answers.length === 0 ? { tool: 'set-price', input: { lamp: input.lamp!, euros: 49 } } : { says: { did: 'The price is set.' } })
  t = await createInstallation((text) => `${text}models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`)
  program = await t.start({ connectionsIn: 'database' })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'list' ? list : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'list', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, FILES)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'prices'], ['agent', 'clerk']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: otto.id, until: last, connections: { list: 'list' } }, { kind: 'person', id: 'mia' })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

test('the run of an agent says that it waits for what a colleague has open, and the agent goes on when they have closed it', async () => {
  const { status, body } = await call(program, otto, 'POST', `${AREA}/workflows/prices/runs`, { input: { lamp: 'L-9' } })
  expect([status, body.error]).toEqual([201, undefined])
  const look = async () => (await call(program, otto, 'GET', `${AREA}/runs/${body.runId}`)).body
  let run: any
  await until('the run says what it waits for', async () => (run = await look()).waitsFor.length > 0, 20_000)
  expect([asked, prices.size]).toEqual([1, 0])
  expect(run.waitsFor).toEqual([expect.objectContaining({ about: 'time', key: 'in_use', name: null, role: null, people: [] })])
  const { since, until: again } = run.waitsFor[0]
  expect(Date.parse(again) - Date.parse(since)).toBeWithin(4_000, 11_000)

  isOpen = false
  await until('the run is over', async () => ['done', 'failed'].includes((run = await look()).state), 30_000)
  expect([run.state, run.waitsFor, asked, prices.get('L-9')]).toEqual(['done', [], 2, 49])
}, 60_000)
