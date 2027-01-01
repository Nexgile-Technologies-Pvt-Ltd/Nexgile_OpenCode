/**
 * A shop in which a person gives a letter with an answer, an agent reads it, and what it says is done: whole workflows of the real program. The
 * letter comes over HTTP as the Console sends it. The till is made up, and the model follows a script.
 */
import { expect } from 'bun:test'
import type { ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type Asked, dataIn, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import type { Off } from './all-parts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

export const AREA = '/api/v1/areas/finance'
const END = `state: approved
source: { kind: service, ref: shop }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const workflow = (id: string, agent: string) => `id: ${id}
title: Take an order back
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: ${id}-by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: letter, title: The letter, kind: ask, to: role:finance-lead, question: Which letter came?, form: [{ id: letter, label: The letter, kind: file }], deadline: 1d }
  - { id: read, title: Read it, kind: agent, agent: ${agent}, with: { letter: "\${steps.letter.output.letter}" } }
  - { id: write, title: Write it down, kind: action, action: set-days, with: { name: "\${input.order}", days: "\${steps.read.output.days}" }, on_failure: stop }
deadline: 2d
`
const agent = (id: string, more: string) => `id: ${id}
title: Reads the letter
role: You work in a shop.
instructions: Say how many days the letter speaks of, and 0 when it speaks of none.
model: main
mode: read
${more}input: { type: object, properties: { letter: { type: string, format: file } }, required: [letter] }
output: { type: object, properties: { days: { type: integer } }, required: [days] }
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
  'workflows/returns.yaml': workflow('returns', 'reader'),
  'workflows/with-a-helper.yaml': workflow('with-a-helper', 'lead'),
  'agents/reader.yaml': agent('reader', 'tools: []\n'),
  'agents/lead.yaml': agent('lead', 'tools: []\nteam: { helpers: [{ agent: reader }] }\n'),
  'models.yaml': 'models:\n  main: { description: Reads. }\n',
  'connections.yaml': 'connections:\n  till: { kind: http, title: Till, access: itself }\n',
  'ontology/objects/deadline.yaml': `id: deadline
title: Deadline
description: Until when an order can come back.
key: [name]
fields:
  name: { type: string, title: Name }
  days: { type: integer, title: Days }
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
  'ontology/actions/forget-days.yaml': action('forget-days', 'final', 'null'),
  'policies/shop.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody asks\nworkflow: returns\ninput: { order: A-1 }\nmust: true\nexpect: { actions: [{ action: set-days, times: 1 }] }\n',
}

const deadlines = new Map<string, number>()
const done = (output: Extract<ToolOutcome, { kind: 'done' }>['output']): ToolOutcome => ({ kind: 'done', output, at: new Date().toISOString(), version: null, more: false, notes: [] })
const till: ToolConnector = {
  kind: 'http',
  read: async ({ input: { name } }) => (deadlines.has(String(name)) ? done({ name: name!, days: deadlines.get(String(name))! }) : { kind: 'refused', code: 'not_found', message: 'There is no such deadline.' }),
  write: async ({ input: { name, days } }) => {
    deadlines.set(String(name), Number(days))
    return done({})
  },
}

export interface LetterShop {
  t: TestInstallation
  program: Program
  /** Those that the program has. A test can change them. */
  settings: Settings
  model: ScriptedModelServer
  /** All that a model was asked. */
  heard: Asked[]
  /** Until how many days an order can come back, as the till has it. */
  deadlines: Map<string, number>
  /** Works here, and starts the workflows. */
  otto: TestCaller
  /** Is asked for the letter. */
  lea: TestCaller
  ask(method: string, path: string, body?: unknown, who?: TestCaller): ReturnType<typeof call>
  /** Somebody starts the workflow, and Lea answers its question with this letter. */
  withLetter(id: string, order: string, name: string, bytes: Uint8Array): Promise<{ run: string; file: string; look: () => Promise<any>; waits: () => Promise<Array<{ id: string }>> }>
  close(): Promise<void>
}

/** `ofModel`: what the settings say of the model beside its price. `ofField`: what the form says of the letter beside its kind. `inSettings`: changes the rest of them. `company`: a server of it that the program asks, and what stands in the environment for it. */
export async function openLetterShop({ ofModel = '', ofField = '', inSettings = (text) => text, company, env, options = {}, off }: { ofModel?: string; ofField?: string; inSettings?: (text: string) => string; company?: { url: string; env: Record<string, string> }; env?: Record<string, string>; options?: Parameters<TestInstallation['start']>[0]; off?: Off } = {}): Promise<LetterShop> {
  const model = startScriptedModel()
  const heard: Asked[] = []
  model.script = (asked) => {
    heard.push(asked)
    const { tools, input, answers } = asked
    if (tools.includes('reader') && answers.length === 0) return { tool: 'reader', input: { letter: input.letter! } }
    // the lead has the letter in front of it too, and this one says only what its helper has read
    if (tools.includes('reader')) return { says: { days: dataIn(answers[0]!).days! } }
    return { says: { days: Number(/within (\d+) days/.exec(asked.asked[0]!)?.[1] ?? 0) } }
  }
  const t = await createInstallation((text) => `${inSettings(text)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" }${ofModel} } }
`, undefined, { off })
  Object.assign(t.env, company?.env, env)
  const settings = t.settings()
  const program = await t.start({ ...options, ...(env && { env: t.env }), connectionsIn: 'database', fetch: (url, init) => ([model.url, company?.url].some((one) => one !== undefined && String(url).startsWith(one)) ? fetch(url, init) : quietSignInService(url, init)) }, settings)
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'till' ? till : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'till', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, { ...files, 'workflows/returns.yaml': files['workflows/returns.yaml']!.replace('kind: file }', `kind: file${ofField} }`) })
  const otto = await addPerson(program, 'Otto', { finance: ['operator', 'auditor'] })
  const lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'returns'], ['workflow', 'with-a-helper'], ['agent', 'reader'], ['agent', 'lead']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { till: 'till' } }, { kind: 'person', id: 'mia' })
  const ask: LetterShop['ask'] = (method, path, body, who = otto) => call(program, who, method, `${AREA}${path}`, body)
  return {
    t, program, settings, model, heard, deadlines, otto, lea, ask,
    async withLetter(id, order, name, bytes) {
      const { body: { runId: run } } = await ask('POST', `/workflows/${id}/runs`, { input: { order } })
      const look = async () => (await ask('GET', `/runs/${run}`)).body
      const waits = async () => ((await look()).waitsFor ?? []) as Array<{ id: string }>
      await until('the run asks for the letter', async () => (await waits()).length > 0, 10_000)
      const [{ id: question }] = (await waits()) as [{ id: string }]
      const added = await ask('POST', `/questions/${question}/files?${new URLSearchParams({ field: 'letter', name })}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), lea)
      expect((await ask('POST', `/questions/${question}/answer`, { answer: { letter: added.body.file.id } }, lea)).body.outcome).toBe('taken')
      return { run, file: added.body.file.id as string, look, waits }
    },
    async close() {
      await t.drop()
      await model.stop()
    },
  }
}
