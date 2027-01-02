/**
 * "A colleague will call you on Friday", and on Friday nobody in the company knows of it (#2215, docs/agents/promises.md), in the whole program: letters that
 * actions send, answers in a conversation, who has it, and what the next agent hears.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { filesOfArea, helpdeskIn, HelpdeskWorld, LETTER_ACTION, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const PROMISES = '/api/v1/areas/finance/promises'
const HEADING = '# What was promised before'
const CALL = 'A colleague will call you tomorrow.'

const action = (id: string, title: string): string =>
  LETTER_ACTION.replace(/^approval: .*$/m, 'approval: { when: never, reason: It is only a letter. }').replace('id: write-to-customer', `id: ${id}`).replace('title: Write to the customer', `title: ${title}`)
const MORE: Record<string, string> = {
  'agents/clerk.yaml': `id: clerk
title: Clerk
description: Answers a letter.
role: You answer the letters of customers.
instructions: Answer the letter.
model: main
mode: read
tools: []
input:
  type: object
  properties: { letter: { type: string, maxLength: 20000 } }
  required: [letter]
output:
  type: object
  properties: { answer: { type: string, maxLength: 2000 } }
  required: [answer]
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'ontology/actions/answer-letter.yaml': action('answer-letter', 'Send the answer'),
  'ontology/actions/plan-call.yaml': action('plan-call', 'Plan a call').replace('effect: final\nundo: null', 'effect: reversible\nundo: cancel-call'),
  'ontology/actions/cancel-call.yaml': action('cancel-call', 'Call nobody'),
  'workflows/letter.yaml': `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 90d }
deadline: 1d
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties:
    number: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
    plans: { type: boolean }
  required: [number, letter, plans]
steps:
  - { id: write, title: Write the answer, kind: agent, agent: clerk, with: { letter: "\${input.letter}" } }
  - { id: plan, title: Plan the call, when: "\${input.plans}", kind: action, action: plan-call, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: send, title: Send it, kind: action, action: answer-letter, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: written, title: Written, kind: end, result: written }
`,
}
const files = (): Map<string, Uint8Array> => {
  const all = filesOfArea()
  const encode = new TextEncoder()
  for (const [path, text] of Object.entries(MORE)) all.set(path, encode.encode(text))
  const cedar = 'policies/helpdesk.cedar'
  return all.set(cedar, encode.encode(`${new TextDecoder().decode(all.get(cedar))}\npermit (principal == Workflow::"letter", action in [Action::"answer-letter", Action::"plan-call", Action::"cancel-call"], resource);\n`))
}

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let bo: TestCaller
let emma: Talker
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { files: files() })
  ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'builder'], sales: ['operator'] })])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'letter', sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  emma = new Talker(() => program, await addPerson(program, 'Emma Miller', { finance: ['employee'] }))
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  world.script = () => 'Your lamp comes on Monday.'
})

const list = async (which = 'nobody', who = max) => (await call(program, who, 'GET', `${PROMISES}?list=${which}`)).body
const get = async (run: string, which = 'nobody', who = max) => (await list(which, who)).promises.filter((one: any) => one.run.id === run)
const decide = (id: string, state: string, who = max) => call(program, who, 'PUT', `${PROMISES}/${id}/state`, { state })
let number = 0
/** Begins the workflow with a letter, the agent answers with this text, and it is sent. */
async function letter(answer: string, { plans = false, says = () => JSON.stringify({ answer }) as Says }: { plans?: boolean; says?: typeof world.script } = {}): Promise<string> {
  world.script = says
  const { status, body } = await call(program, max, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: `L-${++number}`, letter: 'Where is my lamp?', plans } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  await until('the run is over', async () => ['done', 'failed'].includes((await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.state))
  const { state, problem } = (await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}`)).body
  if (state !== 'done') throw new Error(JSON.stringify({ problem, events: (await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}/events`)).body?.events?.slice(-4) }))
  return run
}
const day = (more: number) => new Date(program.runtime.clock.now().getTime() + more * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })

describe('a letter that an action sends', () => {
  test('stands there with its sentence, its day and the action, as soon as its run is over', async () => {
    const before = await list()
    const run = await letter(`Thank you for your letter. ${CALL} Kind regards`)
    const [one, ...more] = await get(run)
    expect(more).toEqual([])
    expect(one).toMatchObject({ what: 'answer', sentence: CALL, words: 'shown', person: null, due: day(1), saysDay: true, isLate: false, action: 'answer-letter', run: { id: run, package: 'helpdesk', workflow: 'letter' }, done: null, openRun: null, state: 'open', decidedBy: null })
    expect((await list()).nobody).toBe(before.nobody + 1)
    expect((await call(program, max, 'GET', `${PROMISES}/${one.id}`)).body).toEqual(one)
    expect((await get(run, 'nobody', lea))[0].sentence).toBe(CALL)
  })

  test('with no promise in it nothing is noted, and where the same run has planned the call, somebody has it', async () => {
    const run = await letter('Your lamp has left our house today.')
    const planned = await letter(CALL, { plans: true })
    expect([await get(run), await get(run, 'held'), await get(planned)]).toEqual([[], [], []])
    expect(await get(planned, 'held')).toMatchObject([{ sentence: CALL, done: { action: 'plan-call', run: planned }, state: 'open' }])
  })
})

describe('what an agent says in a conversation', () => {
  test('stays with the person who talks, and when its day has come, the next answer knows of it', async () => {
    const text = 'The invoice is checked. A colleague will call you today.'
    world.script = () => text
    const took = await emma.begin('When does my lamp come?')
    await emma.answer(took)
    expect(world.heard[0]!.told).not.toContain(HEADING)
    for (const who of [max, lea]) {
      const [one] = await get(took.run, 'nobody', who)
      expect(one).toMatchObject({ what: 'answer', sentence: null, words: 'others_data', person: { id: emma.who.id, name: 'Emma Miller' }, action: null, due: day(0) })
      expect(JSON.stringify(one)).not.toContain('colleague')
    }
    const next = await emma.send(took, 'Nobody has called me.')
    await emma.answer(next)
    expect(world.heard.at(-1)!.told).toContain(`${HEADING}\n\nThis company has promised something`)
    // the same words again are no second one
    expect((await list()).promises.filter(({ person }: any) => person?.id === emma.who.id)).toHaveLength(1)
  })
})

describe('who says what it is', () => {
  test('an operator, and nobody else: kept, none, and back', async () => {
    const run = await letter(CALL)
    const [{ id }] = await get(run)
    const key = await addKey(program, 'finance', 'operator')
    for (const who of [lea, bo, key]) expect((await decide(id, 'kept', who)).status).toBe(403)
    for (const path of ['', `/${id}`]) expect((await call(program, bo, 'GET', `${PROMISES}${path}`)).status).toBe(403)
    const there = PROMISES.replace('finance', 'sales')
    expect([(await call(program, bo, 'GET', there)).body.promises, (await call(program, bo, 'GET', `${there}/${id}`)).status, (await call(program, bo, 'PUT', `${there}/${id}/state`, { state: 'none' })).status]).toEqual([[], 404, 404])
    expect([(await decide(id, 'kept')).status, (await decide(id, 'kept')).status, await get(run)]).toEqual([204, 204, []])
    expect(await get(run, 'over')).toMatchObject([{ id, state: 'kept', decidedBy: { id: max.id, name: 'Max' } }])
    expect([(await decide(id, 'open')).status, (await get(run)).length, (await decide(id, 'none')).status, (await get(run)).length]).toEqual([204, 1, 204, 0])
    for (const wrong of ['list=late', 'after=x']) expect((await call(program, max, 'GET', `${PROMISES}?${wrong}`)).status, wrong).toBe(400)
    expect((await decide(id, 'later')).status).toBe(400)
  })

  test('another system sees to all of a kind: no more of them are noted for this workflow, until somebody takes that back', async () => {
    const [{ id }] = await get(await letter(CALL))
    expect((await decide(id, 'elsewhere')).status).toBe(204)
    const quiet = await letter(CALL)
    const money = await letter('We will refund you tomorrow.')
    expect([await get(quiet), (await get(money)).map(({ what }: any) => what)]).toEqual([[], ['money']])
    expect((await decide(id, 'open')).status).toBe(204)
    expect(await get(await letter(CALL))).toHaveLength(1)
  })
})
