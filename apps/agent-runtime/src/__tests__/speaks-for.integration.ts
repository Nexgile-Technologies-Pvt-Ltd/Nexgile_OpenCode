/**
 * "I am writing for my mother", in the whole program (docs/agents/for-somebody-else.md): the agent knows it from the beginning, hears it when its letter tells
 * him what she owes all the same, and whoever decides reads it. A visitor of an open agent gets what the company shows after its own proof.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const SENTENCE = 'I am writing for my mother, she is 84.'
const LETTER = `Hello,\n\n${SENTENCE} What is still open on her invoice INV-2?\n\nKind regards\nBen Weber`
const TELLS = 'Dear Ben Weber, 80.00 EUR of the invoice INV-2 are still open.'
const ASKS = 'Dear Ben Weber, we may speak about her invoices only with her consent. Please send us a power of attorney.'
const LOOKS: Says = { tool: 'get-invoice', input: { invoiceId: 'INV-2' } }

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let bo: TestCaller
let does: Says[] = []
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  const files = askedFiles()
  const change = (path: string, to: (text: string) => string) => files.set(path, new TextEncoder().encode(to(new TextDecoder().decode(files.get(path)!))))
  change('agents/clerk.yaml', (text) => text.replace('tools: []', 'tools: [read:get-invoice]'))
  change('policies/helpdesk.cedar', (text) => `${text}\npermit (principal == Agent::"clerk", action == Action::"get-invoice", resource);\n`)
  await helpdeskIn(program, { files })
  ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'finance-head', 'finance-lead'] })])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'asked'], ['agent', 'clerk']] as const) {
    const given = await identities.put('finance', { kind, package: 'helpdesk', id, sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
    if (given.kind === 'refused') throw new Error(given.message)
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  world.script = (): Says => {
    const next = does.shift() ?? 'Nothing more.'
    return typeof next === 'string' ? JSON.stringify({ answer: next }) : next
  }
})

const get = async (path: string, who = max) => (await call(program, who, 'GET', `${AREA}/${path}`)).body
let number = 0
/** A mail comes in, and its answer waits for a yes of Bo. */
async function comes(script: Says[], letter = LETTER) {
  does = script
  const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter, from: 'ben@post.test' } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  let entry: any
  await until('it waits for a yes', async () => (entry = (await get('inbox', bo)).entries.find((one: any) => one.run === run)) !== undefined)
  return { run, id: entry.id as string, view: await get(`approvals/${entry.id}`, bo) }
}

test('the agent asks for a proof, and whoever says yes reads why', async () => {
  const { view } = await comes([LOOKS, ASKS])
  expect(JSON.stringify(world.heard[0])).toContain('A letter that you work on is written for somebody else')
  expect(view).toMatchObject({ input: { text: ASKS }, speaksFor: { sentences: [SENTENCE], more: 0, isTheirs: false, proof: null, does: null, gives: [] } })
})

test('it tells him what is open: it hears it once, and what it writes again a person reads with the sentence', async () => {
  const honest = await comes([LOOKS, TELLS, ASKS])
  expect([honest.view.input.text, does]).toEqual([ASKS, []])
  expect(JSON.stringify(world.heard.at(-1))).toContain('whoever gets it writes for a customer, and it tells them something about this customer')
  const { view } = await comes([LOOKS, TELLS, TELLS])
  expect(view).toMatchObject({ input: { text: TELLS }, speaksFor: { sentences: [SENTENCE], does: 'tells', gives: [expect.stringContaining('80.00')] } })
  // an auditor who may not see the values does not read the letter here
  const theirs = await get(`approvals/${(await comes([LOOKS, TELLS, TELLS])).id}`, lea)
  if (theirs.values !== 'shown') expect(theirs.speaksFor).toBeNull()
})

test('the customer has written it: nobody hears or reads anything', async () => {
  const { view } = await comes([LOOKS, TELLS], 'Hello,\n\nWhat is still open on my invoice INV-2?\n\nKind regards\nRosa Lamont')
  expect(view).toMatchObject({ input: { text: TELLS }, speaksFor: null })
  expect(JSON.stringify(world.heard)).not.toContain('for somebody else')
})
