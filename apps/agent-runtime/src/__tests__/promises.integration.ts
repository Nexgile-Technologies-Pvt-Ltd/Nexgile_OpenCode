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
const HEADING = '# What is wanted by a day'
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
  'ontology/actions/answer-asked.yaml': action('answer-asked', 'Send the answer after a yes').replace(/^approval: .*$/m, 'approval: { when: always, by: role:finance-head, deadline: 400h, stand_in: role:finance-lead }'),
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
    from: { type: string, maxLength: 200 }
  required: [number, letter, plans]
steps:
  - { id: write, title: Write the answer, kind: agent, agent: clerk, with: { letter: "\${input.letter}" } }
  - { id: plan, title: Plan the call, when: "\${input.plans}", kind: action, action: plan-call, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: send, title: Send it, kind: action, action: answer-letter, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: written, title: Written, kind: end, result: written }
`,
}
/** The same letter, and its answer waits for a yes. */
MORE['workflows/asked.yaml'] = MORE['workflows/letter.yaml']!.replace('id: letter\n', 'id: asked\n').replace('action: answer-letter', 'action: answer-asked').replace('deadline: 1d', 'deadline: 20d')
const files = (): Map<string, Uint8Array> => {
  const all = filesOfArea()
  const encode = new TextEncoder()
  for (const [path, text] of Object.entries(MORE)) all.set(path, encode.encode(text))
  const cedar = 'policies/helpdesk.cedar'
  const may = ['letter', 'asked'].map((id) => `permit (principal == Workflow::"${id}", action in [Action::"answer-letter", Action::"answer-asked", Action::"plan-call", Action::"cancel-call"], resource);\n`)
  return all.set(cedar, encode.encode(`${new TextDecoder().decode(all.get(cedar))}\n${may.join('')}`))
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
  ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'builder', 'finance-head'], sales: ['operator'] })])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['letter', 'asked']) {
    const given = await identities.put('finance', { kind: 'workflow', package: 'helpdesk', id, sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
    if (given.kind === 'refused') throw new Error(given.message)
  }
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
const isOver = async (run: string) => ['done', 'failed'].includes((await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.state)
const decide = (id: string, state: string, who = max) => call(program, who, 'PUT', `${PROMISES}/${id}/state`, { state })
let number = 0
/** Begins the workflow with a letter, the agent answers with this text, and it is sent. */
async function letter(answer: string, { plans = false, says = () => JSON.stringify({ answer }) as Says }: { plans?: boolean; says?: typeof world.script } = {}): Promise<string> {
  world.script = says
  const { status, body } = await call(program, max, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: `L-${++number}`, letter: 'Where is my lamp?', plans } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  await until('the run is over', () => isOver(run))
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
    await until('the run is over', () => isOver(took.run))
    expect(world.heard[0]!.told).not.toContain(HEADING)
    for (const who of [max, lea]) {
      const [one] = await get(took.run, 'nobody', who)
      expect(one).toMatchObject({ what: 'answer', sentence: null, words: 'others_data', person: { id: emma.who.id, name: 'Emma Miller' }, action: null, due: day(0) })
      expect(JSON.stringify(one)).not.toContain('colleague')
    }
    const next = await emma.send(took, 'Nobody has called me.')
    await emma.answer(next)
    await until('the run is over', () => isOver(next.run))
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

describe('a day that a letter sets', () => {
  /** A letter comes in, and its answer waits for a yes of Bo. */
  async function comes(text: string, from: string): Promise<string> {
    world.script = () => JSON.stringify({ answer: 'The new lamp is on its way.' })
    const { status, body } = await call(program, max, 'POST', '/api/v1/areas/finance/workflows/asked/runs', { input: { number: `L-${++number}`, letter: text, plans: false, from } })
    if (status >= 300) throw new Error(JSON.stringify(body))
    const run = body.runId ?? body.run ?? body.id
    await until('it waits for a yes', async () => (await asked(run)) !== undefined)
    return run
  }
  const asked = async (run: string) => (await call(program, bo, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.run === run)
  const theirs = (run: string, which = 'nobody') => get(run, `${which}&of=them`)
  const english = (more: number) => new Date(`${day(more)}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })

  test('stands above the yes and in front of what has more time, and is over with the letter', async () => {
    const calm = await comes('Where is my lamp?', 'ben@example.test')
    const run = await comes(`The lamp is broken. If we do not hear from you by ${english(3)}, we hand it to our lawyer.`, 'anna@example.test')
    expect(world.heard.at(-1)!.told).toContain(`${HEADING}\n\nThe person whose matter you work on has set a day`)
    expect(world.heard.at(-1)!.told).toContain(`they want an answer by ${day(3)}, and that is in 3 days. They say what happens otherwise.`)
    const wanted = { what: 'answer', day: day(3), isOver: false, inTalk: false, isLast: true }
    const { entries } = (await call(program, bo, 'GET', '/api/v1/areas/finance/inbox')).body
    const mine = entries.filter((one: any) => [calm, run].includes(one.run))
    expect(mine.map((one: any) => [one.run, one.wanted])).toEqual([[run, wanted], [calm, null]])
    // page after page it is the same order
    const first = (await call(program, bo, 'GET', `/api/v1/areas/finance/inbox?limit=${entries.findIndex((one: any) => one.run === run) + 1}`)).body
    expect((await call(program, bo, 'GET', `/api/v1/areas/finance/inbox?after=${encodeURIComponent(first.next)}`)).body.entries.map((one: any) => one.run)).toContain(calm)
    expect((await call(program, bo, 'GET', `/api/v1/areas/finance/approvals/${mine[0].id}`)).body.wanted).toEqual({ ...wanted, file: null })
    expect(await theirs(run)).toMatchObject([{ isWanted: true, what: 'answer', due: day(3), isLast: true, waitsFor: 'approval', inTalk: false, openRun: run, sentence: `If we do not hear from you by ${english(3)}, we hand it to our lawyer.`, action: null }])
    expect((await get(run, 'nobody&of=us'))).toEqual([])

    expect((await call(program, bo, 'POST', `/api/v1/areas/finance/approvals/${mine[0].id}/decide`, { answer: 'yes' })).body.outcome).toBe('taken')
    await until('the run is over', () => isOver(run))
    expect([await theirs(run), (await theirs(run, 'held')).map(({ done }: any) => done.action)]).toEqual([[], ['answer-asked']])
  })

  test('a run that ends without an answer leaves it to the people, who say that it is done, or no deadline', async () => {
    const run = await comes(`Please answer by ${english(4)}.`, 'carl@example.test')
    const { id } = await asked(run)
    await call(program, bo, 'POST', `/api/v1/areas/finance/approvals/${id}/decide`, { answer: 'no', reason: 'We do not write that' })
    await until('the run is over', () => isOver(run))
    const [one] = await theirs(run)
    expect(one).toMatchObject({ waitsFor: null, openRun: null, isLast: false })
    expect((await call(program, bo, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body.wanted).toBeNull()
    expect([(await decide(one.id, 'kept')).status, await theirs(run), (await theirs(run, 'over')).map(({ state }: any) => state)]).toEqual([204, [], ['kept']])
  })

  test('in a conversation with its answer, and the words stay with the person who talks', async () => {
    world.script = () => 'I cannot do that. Ask the office.'
    const took = await emma.begin(`I need the money back by ${english(5)}, please. Otherwise I ask my lawyer.`)
    await emma.answer(took)
    await until('the run is over', () => isOver(took.run))
    expect(await theirs(took.run)).toMatchObject([{ what: 'money', sentence: null, words: 'others_data', person: { name: 'Emma Miller' }, inTalk: true, isLast: true }])
    const next = await emma.send(took, `Then please send me the papers by ${english(5)}.`)
    await emma.answer(next)
    expect(await theirs(next.run)).toEqual([])
  })
})
