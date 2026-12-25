/**
 * What was decided by approved documents, and what another agent says after it (#1489), in whole workflows of the real program: the first is
 * done, and the second waits for a person. The document system and the till are made up, and the model follows a script.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { FoundDocument, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { putApprovedPage, putConnection } from '@nexgile/agent-runtime/store'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const END = `state: approved
source: { kind: service, ref: shop }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const INPUT = 'input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }'
const DAYS = 'output: { type: object, properties: { days: { type: integer } }, required: [days] }'
const workflow = (id: string, steps: string, more = '') => `id: ${id}
title: Take an order back
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: ${id}-by-hand, kind: manual }]
${INPUT}
steps:
${steps}${more}deadline: 1d
`
const DECIDE = '  - { id: decide, title: Decide, kind: agent, agent: clerk, with: { order: "${input.order}" } }\n'
/** The next agent hears of it and says something else. Then both are written down, each under a name of its own. */
const THEN = `  - { id: write, title: Write to the customer, kind: agent, agent: writer, with: { order: "\${input.order}", days: "\${steps.decide.output.days}" } }
  - { id: decided, title: What was decided, kind: action, action: set-days, with: { name: "\${input.order} decided", days: "\${steps.decide.output.days}" }, on_failure: stop }
  - { id: written, title: What was written, kind: action, action: set-days, with: { name: "\${input.order} written", days: "\${steps.write.output.days}" }, on_failure: stop }
`
const agent = (id: string, tools: string, input = INPUT) => `id: ${id}
title: Knows how many days a customer has
role: You work in a shop.
instructions: Say how many days the customer has.
model: main
mode: read
tools: [${tools}]
${input}
${DAYS}
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`
const action = (id: string, effect: string, undo: string) => `id: ${id}
title: Change a deadline
object: deadline
connection: till
call: { method: PUT, path: "/deadlines/{name}", body: { days: "\${input.days}" } }
input: { type: object, properties: { name: { type: string, maxLength: 200 }, days: { type: integer } }, required: [name, days] }
key: ["\${input.name}"]
key_sent_as: none
check: { read: get-days, expect: "\${output.days} == \${input.days}" }
effect: ${effect}
undo: ${undo}
limit: { max: none, reason: It moves no money. }
approval: { when: never, reason: "A deadline can be set again." }
${END}`
const files: Record<string, string> = {
  'workflows/returns.yaml': workflow('returns', DECIDE + THEN),
  'workflows/with-a-run-inside.yaml': workflow('with-a-run-inside', `  - { id: decide, title: Let it be decided, kind: workflow, workflow: only-decides, with: { order: "\${input.order}" } }\n${THEN}`),
  'workflows/only-decides.yaml': workflow('only-decides', DECIDE, 'output: { days: "${steps.decide.output.days}" }\n'),
  'agents/clerk.yaml': agent('clerk', 'read:find-rules'),
  'agents/writer.yaml': agent('writer', '', 'input: { type: object, properties: { order: { type: string, maxLength: 100 }, days: { type: integer } }, required: [order, days] }'),
  'models.yaml': 'models:\n  main: { description: Decides. }\n',
  'connections.yaml': 'connections:\n  handbook: { kind: sharepoint, title: Handbook, access: itself }\n  till: { kind: http, title: Till, access: itself }\n',
  'ontology/objects/deadline.yaml': `id: deadline
title: Deadline
description: Until when an order can come back.
key: [name]
fields:
  name: { type: string, title: Name }
  days: { type: integer, title: Days }
${END}`,
  'ontology/reads/find-rules.yaml': `id: find-rules
title: What the handbook says
connection: handbook
use: decide
call: { search: "\${input.question}", limit: 5 }
input: { type: object, properties: { question: { type: string, maxLength: 500 } }, required: [question] }
output:
  type: array
  maxItems: 5
  items: { type: object, properties: { title: { type: string }, text: { type: string } }, required: [title, text] }
${END}`,
  'ontology/reads/get-days.yaml': `id: get-days
title: Look at a deadline
object: deadline
connection: till
call: { method: GET, path: "/deadlines/{name}" }
input: { type: object, properties: { name: { type: string, maxLength: 200 } }, required: [name] }
output: { type: object, properties: { name: { type: string }, days: { type: integer } }, required: [name, days] }
${END}`,
  'ontology/actions/set-days.yaml': action('set-days', 'reversible', 'forget-days'),
  // the workflow has two of the other one, so each can be taken back
  'ontology/actions/forget-days.yaml': action('forget-days', 'final', 'null'),
  'policies/shop.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody asks\nworkflow: returns\ninput: { order: A-1 }\nmust: true\nexpect: { actions: [{ action: set-days, times: 1 }] }\n',
}

const RULES: FoundDocument = { page: 'file/rules', title: 'Rules', address: 'https://acme.test/rules', version: '1.0', changedAt: '2026-12-01T08:00:00.000Z', why: null, parts: [{ place: 'Returns', text: 'A lantern comes back within 14 days.' }] }
/** What stands in the till, by its name. */
const deadlines = new Map<string, number>()
const done = (output: Extract<ToolOutcome, { kind: 'done' }>['output'], more: Partial<Extract<ToolOutcome, { kind: 'done' }>> = {}): ToolOutcome => ({ kind: 'done', output, at: new Date().toISOString(), version: null, more: false, notes: [], ...more })
const systems: Record<string, ToolConnector> = {
  handbook: {
    kind: 'sharepoint',
    read: async () => done([{ title: RULES.title, text: RULES.parts[0]!.text }], { documents: [RULES] }),
    write: () => Promise.reject(new Error('Nobody writes a document.')),
    document: async () => ({ kind: 'done', at: new Date().toISOString(), document: RULES, notes: [] }),
  },
  till: {
    kind: 'http',
    read: async ({ input: { name } }) => (deadlines.has(String(name)) ? done({ name: name!, days: deadlines.get(String(name))! }) : { kind: 'refused', code: 'not_found', message: 'There is no such deadline.' }),
    write: async ({ input: { name, days } }) => {
      deadlines.set(String(name), Number(days))
      return done({})
    },
  },
}

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let otto: TestCaller
let lead: TestCaller
beforeAll(async () => {
  model = startScriptedModel()
  model.script = ({ system, tools, answers }) => {
    if (tools.includes('find-rules')) return answers.length === 0 ? { tool: 'find-rules', input: { question: 'lantern' } } : { says: { days: 14 } }
    // it is asked what the rules say, or it writes to the customer
    return system.includes('"quote"') ? { says: { days: { value: 14, quote: 'within 14 days' } } } : { says: { days: 30 } }
  }
  t = await createInstallation((text) => `${text}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => systems[name] ?? of(area, name)
  await store.inArea('finance', async (tx) => {
    for (const [name, kind] of [['handbook', 'sharepoint'], ['till', 'http']] as const) await putConnection(tx, { name, kind, settings: {}, by: 'test', at: clock.now() })
    const { page, version, title, address } = RULES
    await putApprovedPage(tx, { connection: 'handbook', page, version, title, address, owner: 'finance-lead', from: '2026-01-01', until: '2035-12-31', holdsFor: {}, note: null, approvedBy: 'mia', approvedAt: clock.now() })
  })
  await activate(program, files)
  otto = await addPerson(program, 'Otto', { finance: ['operator', 'auditor'] })
  // who starts a run does not decide in it
  lead = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'returns'], ['workflow', 'with-a-run-inside'], ['workflow', 'only-decides'], ['agent', 'clerk'], ['agent', 'writer']] as const) {
    await identities.put('finance', { kind, package: 'orders', id, sponsor: lead.id, until, connections: { handbook: 'handbook', till: 'till' } }, { kind: 'person', id: 'mia' })
  }
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)

test.each(['returns', 'with-a-run-inside'])('%s: what was decided is done, and what the next agent says waits for a person, who sees the read once', async (id) => {
  const started = await ask('POST', `/workflows/${id}/runs`, { input: { order: id } })
  expect([started.status, started.body.error]).toEqual([201, undefined])
  const run = started.body.runId
  const look = async () => (await ask('GET', `/runs/${run}`)).body
  let waits: Array<{ id: string }> = []
  await until('the run waits for a person', async () => (waits = (await look()).waitsFor ?? []).length > 0, 10_000).catch(async (err: Error) => {
    throw new Error(`${err.message}: ${JSON.stringify((await ask('GET', `/runs/${run}/events?limit=500`)).body.events?.slice(-3))}`)
  })
  expect([...deadlines].filter(([name]) => name.startsWith(id))).toEqual([[`${id} decided`, 14]])
  const { body } = await ask('GET', `/approvals/${waits[0]!.id}`, undefined, lead)
  expect(body).toMatchObject({ action: 'set-days', input: { name: `${id} written`, days: 30 }, askedBy: 'documents-check', hasOpenDocuments: true })
  expect(body.seen).toHaveLength(1)
  expect((await ask('POST', `/approvals/${waits[0]!.id}/decide`, { answer: 'yes' }, lead)).body).toMatchObject({ outcome: 'taken' })
  await until('the run is over', async () => (await look()).state === 'done')
  expect(deadlines.get(`${id} written`)).toBe(30)
})
