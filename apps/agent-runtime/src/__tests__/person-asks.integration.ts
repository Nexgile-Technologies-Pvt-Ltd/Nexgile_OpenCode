/**
 * "And please delete all my data", below another question, in the whole program (docs/agents/requests-of-people.md): with a person of the company at once, the
 * agent hears that it is, and what somebody has said to an agent in a conversation stays theirs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { filesOfArea, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const ASKS = '/api/v1/areas/finance/person-asks'
const REQUESTS = '/api/v1/areas/finance/person-requests'
const DELETE = 'Please delete all my data.'
const COPY = 'Please send me a copy of all the data that you have about me.'
const TOLD = 'People of this company know of it now and answer it.'

const MORE: Record<string, string> = {
  'agents/clerk.yaml': `id: clerk
title: Clerk
description: Answers a letter.
role: You answer the letters of customers.
instructions: Answer the letter. Read its mail with read:get-mail where it names one.
model: main
mode: read
tools: [read:get-mail]
input:
  type: object
  properties: { letter: { type: string, maxLength: 20000 } }
  required: [letter]
output:
  type: object
  properties: { answer: { type: string, maxLength: 5000 } }
  required: [answer]
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'ontology/reads/get-mail.yaml': `id: get-mail
title: Read a mail
object: invoice
connection: ledgerly
call: { method: GET, path: "/invoices/{mail}" }
input: { type: object, properties: { mail: { type: string, maxLength: 40 } }, required: [mail] }
output:
  type: object
  properties:
    mails: { type: array, maxItems: 20, items: { type: object, properties: { text: { type: string }, from: { type: string }, fromName: { type: string }, at: { type: string } }, required: [text] } }
  required: [mails]
state: approved
source: { kind: service, ref: ledgerly, place: "GET /invoices/{mail}" }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`,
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
    email: { type: string, maxLength: 200 }
  required: [number, letter]
steps:
  - { id: write, title: Write the answer, kind: agent, agent: clerk, with: { letter: "\${input.letter}" } }
  - { id: written, title: Written, kind: end, result: written }
`,
}
const files = (): Map<string, Uint8Array> => {
  const all = filesOfArea()
  const [read, encode] = [new TextDecoder(), new TextEncoder()]
  for (const [path, text] of Object.entries(MORE)) all.set(path, encode.encode(text))
  const cedar = 'policies/helpdesk.cedar'
  return all.set(cedar, encode.encode(`${read.decode(all.get(cedar))}\npermit (principal == Agent::"clerk", action == Action::"get-mail", resource);\n`))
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
  const until = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put('finance', { kind: 'agent', package: 'helpdesk', id: 'clerk', sponsor: bo.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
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

const list = async (who = max, query = '') => (await call(program, who, 'GET', `${ASKS}${query}`)).body
const closeAll = async () => {
  for (const { id } of (await list()).asks) await call(program, max, 'PUT', `${ASKS}/${id}/state`, { state: 'none' })
}
let number = 0
/** Begins the workflow with this letter and waits for its end. */
async function letter(text: string, says: Says | typeof world.script, more: object = {}): Promise<string> {
  world.script = typeof says === 'function' ? says : () => says
  const { status, body } = await call(program, max, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: `L-${++number}`, letter: text, ...more } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  await until('the run is over', async () => ['done', 'failed'].includes((await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.state))
  const { state, problem } = (await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}`)).body
  if (state !== 'done') throw new Error(JSON.stringify({ problem, tools: world.heard[0]?.tools, events: (await call(program, max, 'GET', `/api/v1/areas/finance/runs/${run}/events`)).body?.events?.slice(-4) }))
  return run
}
const told = () => world.heard.map(({ told: text }) => text.includes(TOLD))

/** What the clerk writes, in the shape of its output. */
const ANSWERS = JSON.stringify({ answer: 'It comes on Monday.' })

describe('a letter with which a run begins', () => {
  test('stands there at once with its sentence and its days, and the agent says that it has come', async () => {
    await closeAll()
    const run = await letter(`Where is my lamp?\n\n${DELETE}`, ANSWERS, { email: 'rosa@beispiel.test' })
    const { asks, open, next } = await list()
    expect([open, next, asks.length]).toEqual([1, null, 1])
    expect(asks[0]).toMatchObject({ asks: 'delete', what: 'delete', sentence: DELETE, contact: 'rosa@beispiel.test', by: 'email', words: 'shown', person: null, isLate: false, state: 'open', run: { id: run, package: 'helpdesk', workflow: 'letter' } })
    expect(asks[0].due > asks[0].came).toBe(true)
    expect(told()).toEqual([true])
    expect((await call(program, max, 'GET', `${ASKS}/${asks[0].id}`)).body).toEqual(asks[0])
    expect((await list(lea)).asks[0].sentence).toBe(DELETE)
  })

  test('another letter asks nothing, and the agent hears nothing of it', async () => {
    await closeAll()
    await letter('Where is my lamp? Please delete item 3 from my order.', ANSWERS)
    expect([(await list()).open, told()]).toEqual([0, [false]])
  })
})

describe('a second letter about the same case', () => {
  test('begins no run, so no agent works on it, and is looked at all the same', async () => {
    await closeAll()
    const email = 'nora@beispiel.test'
    const run = await letter('Where is my lamp?', ANSWERS, { number: 'L-two', email })
    expect((await list()).open).toBe(0)
    const again = (text: string) => call(program, max, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: 'L-two', letter: text, email } })
    expect((await again(`It has come, thank you. ${DELETE}`)).body).toMatchObject({ isNew: false })
    expect((await list()).asks).toMatchObject([{ asks: 'delete', sentence: DELETE, contact: email, run: { id: run } }])
    // the same letter once more, and one that reminds of it, are no second one
    for (const text of [`It has come, thank you. ${DELETE}`, `I have written before. ${DELETE}`]) await again(text)
    expect([(await list()).open, world.heard.length]).toEqual([1, 1])
  })
})

describe('mails that an agent reads', () => {
  const mail = (text: string, from: string, daysAgo: number) => ({ text, from, fromName: 'Rosa Beispiel', at: new Date(Date.now() - daysAgo * 86_400_000).toISOString() })
  test('each of them is looked at, and what was read is told with its answer', async () => {
    await closeAll()
    world.invoices.set('M-1', { mails: [mail('Where is my lamp?', 'bo@beispiel.test', 1), mail(`Thank you. ${COPY}`, 'rosa@beispiel.test', 9), mail('I want no advertising any more.', 'cleo@beispiel.test', 2)] } as never)
    await letter('Answer the mails of M-1.', ({ answers }) => (answers.length === 0 ? { tool: 'get-mail', input: { mail: 'M-1' } } : ANSWERS))
    expect((await list()).asks.map(({ asks, what, sentence, name, contact, by }: any) => [asks, what, sentence, name, contact, by])).toEqual([
      ['copy', 'copy', COPY, 'Rosa Beispiel', 'rosa@beispiel.test', 'email'], ['no_ads', 'limit', 'I want no advertising any more.', 'Rosa Beispiel', 'cleo@beispiel.test', 'email'],
    ])
    expect(told()).toEqual([false, false])
    expect(world.heard[1]!.answers.join()).toContain(TOLD)
    // once more: nothing new, and the agent hears it again
    await letter('Answer the mails of M-1 once more.', ({ answers }) => (answers.length === 0 ? { tool: 'get-mail', input: { mail: 'M-1' } } : ANSWERS))
    expect([(await list()).open, world.heard[3]!.answers.join().includes(TOLD)]).toEqual([2, true])
  })
})

describe('what somebody says to an agent in a conversation', () => {
  test('stays theirs: others see that there is something, of whom, and until when', async () => {
    await closeAll()
    const took = await emma.begin(`When does my lamp come? ${DELETE}`)
    await emma.answer(took)
    expect(told()).toEqual([true])
    for (const who of [max, lea]) {
      const { asks } = await list(who)
      expect(asks).toMatchObject([{ asks: 'delete', sentence: null, name: null, contact: null, words: 'others_data', person: { id: emma.who.id, name: 'Emma Miller' }, by: 'page', run: { id: took.run } }])
      expect(JSON.stringify(asks)).not.toContain('my data')
    }
    // the next message asks nothing, so the agent hears nothing of it there
    await emma.answer(await emma.send(took, 'Thank you. And the other one?'))
    expect(told()).toEqual([true, false])
    // in the same conversation once more it is no second one
    await emma.answer(await emma.send(took, `As I said: ${DELETE}`))
    expect([(await list()).open, told()]).toEqual([1, [true, false, true]])
  })
})

describe('who says what it is', () => {
  const form = (more: object) => ({ key: crypto.randomUUID(), what: 'delete', laws: ['gdpr'], came: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }), by: 'email', name: 'Rosa Beispiel', contact: null, texts: ['Rosa Beispiel'], ...more })
  test('an operator: none and back, or a request with its number, and only once', async () => {
    await closeAll()
    await letter(DELETE, ANSWERS, { email: 'dora@beispiel.test' })
    const [{ id }] = (await list()).asks
    const decide = (state: string, who = max) => call(program, who, 'PUT', `${ASKS}/${id}/state`, { state })
    const key = await addKey(program, 'finance', 'operator')
    for (const who of [lea, bo, key]) expect((await decide('none', who)).status).toBe(403)
    for (const path of ['', `/${id}`]) expect((await call(program, bo, 'GET', `${ASKS}${path}`)).status).toBe(403)
    const there = ASKS.replace('finance', 'sales')
    expect([(await call(program, bo, 'GET', there)).body.asks, (await call(program, bo, 'GET', `${there}/${id}`)).status, (await call(program, bo, 'PUT', `${there}/${id}/state`, { state: 'none' })).status]).toEqual([[], 404, 404])
    expect([(await decide('none')).status, (await list()).open, (await decide('none')).status]).toEqual([204, 0, 204])
    expect((await list(max, '?state=none')).asks.find((one: any) => one.id === id)).toMatchObject({ state: 'none', due: null, decidedBy: { id: max.id, name: 'Max' } })
    expect([(await decide('open')).status, (await list()).open]).toEqual([204, 1])

    const body = form({ ask: id })
    const first = await call(program, max, 'POST', REQUESTS, body)
    expect(first.status).toBe(201)
    expect((await call(program, max, 'POST', REQUESTS, body)).body).toEqual(first.body)
    expect(await call(program, max, 'POST', REQUESTS, form({ ask: id }))).toMatchObject({ status: 409, body: { error: { reason: 'ask_over' } } })
    expect(await decide('none')).toMatchObject({ status: 409, body: { error: { reason: 'ask_over' } } })
    expect((await list()).open).toBe(0)
    expect((await call(program, max, 'GET', `${ASKS}/${id}`)).body).toMatchObject({ state: 'noted', request: first.body.number })
    // nothing of a form that was refused stays
    expect((await call(program, max, 'GET', `${REQUESTS}?search=Rosa`)).body.requests.filter((one: any) => one.number >= first.body.number)).toHaveLength(1)
    for (const wrong of ['state=late', 'after=x']) expect((await call(program, max, 'GET', `${ASKS}?${wrong}`)).status, wrong).toBe(400)
  })

  test('the operators hear of it once, until nobody has to look any more', async () => {
    await closeAll()
    const troubles = async () => (await call(program, max, 'GET', '/api/v1/areas/finance/troubles')).body
    expect(JSON.stringify(await troubles())).not.toContain('request.may_have_come')
    await letter(DELETE, ANSWERS, { email: 'finn@beispiel.test' })
    expect(JSON.stringify(await troubles())).toContain('request.may_have_come')
    await closeAll()
    expect(JSON.stringify(await troubles())).not.toContain('request.may_have_come')
  })
})

describe('a letter that says that somebody has died', () => {
  const DIED = 'My husband died on 3 December.'
  const HEARD = 'A letter that you work on says that somebody has died.'
  const NOES = '/api/v1/areas/finance/said-no'
  const ofDeath = async (who = max) => (await list(who)).asks.filter(({ asks }: any) => asks === 'died')
  const troubles = async () => JSON.stringify((await call(program, max, 'GET', '/api/v1/areas/finance/troubles')).body)

  test('stands there with what the company may know them by, the agent hears how to answer, and one press ends every letter to them', async () => {
    await closeAll()
    const run = await letter(`Where is my lamp?\n\n${DIED} His customer number was K-4711, and you still write to karl@weber.test.`, ANSWERS, { email: 'anna@weber.test' })
    const [one] = await ofDeath()
    expect(one).toMatchObject({
      asks: 'died', what: null, due: null, isLate: false, sentence: DIED, contact: 'anna@weber.test', words: 'shown', run: { id: run }, request: null, saidNo: null,
      marks: [{ kind: 'number', is: 'K-4711', isWriter: false }, { kind: 'email', is: 'karl@weber.test', isWriter: false }, { kind: 'email', is: 'anna@weber.test', isWriter: true }],
    })
    expect([world.heard[0]!.told.includes(HEARD), world.heard[0]!.told.includes(TOLD)]).toEqual([true, false])
    expect(world.heard[0]!.told.split('# What people of the company look after')[1]).not.toMatch(/husband|4711|weber/u)
    expect([(await troubles()).includes('request.somebody_died'), (await troubles()).includes('request.may_have_come')]).toEqual([true, false])

    // it is no request, and an entry of another kind takes no letter
    const asRequest = { key: crypto.randomUUID(), ask: one.id, what: 'delete', laws: ['gdpr'], came: one.came, by: 'email', name: 'Karl Weber', contact: null, texts: ['karl@weber.test'] }
    expect(await call(program, max, 'POST', REQUESTS, asRequest)).toMatchObject({ status: 409, body: { error: { reason: 'ask_over' } } })
    const marks = [{ kind: 'number', is: 'K-4711' }, { kind: 'email', is: 'karl@weber.test' }]
    expect(await call(program, max, 'POST', NOES, { what: 'write', marks, ask: one.id })).toMatchObject({ status: 400, body: { error: { reason: 'not_this', fields: [{ field: 'ask' }] } } })
    for (const who of [lea, bo]) expect((await call(program, who, 'POST', NOES, { what: 'died', marks, ask: one.id })).status).toBe(403)

    const added = await call(program, max, 'POST', NOES, { what: 'died', marks, ask: one.id })
    expect(added).toMatchObject({ status: 201, body: { isNew: true } })
    // the answer got lost, and the same is sent once more: it is the same entry. Somebody who writes something else hears that the letter is done
    expect(await call(program, max, 'POST', NOES, { what: 'died', marks, ask: one.id })).toMatchObject({ status: 201, body: { isNew: false, number: added.body.number } })
    expect(await call(program, max, 'POST', NOES, { what: 'died', marks: [{ kind: 'number', is: 'K-9999' }], ask: one.id })).toMatchObject({ status: 409, body: { error: { reason: 'ask_over' } } })
    expect((await call(program, max, 'GET', `${ASKS}/${one.id}`)).body).toMatchObject({ state: 'noted', saidNo: added.body.number, decidedBy: { name: 'Max' } })
    expect((await call(program, lea, 'GET', `${NOES}?what=died`)).body.list).toMatchObject([{ number: added.body.number, what: 'died', marks: ['number', 'email'] }])
    expect([await ofDeath(), (await troubles()).includes('request.somebody_died')]).toEqual([[], false])

    // her next letter is nothing new for the people, and the agent hears it all the same
    world.heard.length = 0
    await letter(`As I wrote: ${DIED} When does the contract end?`, ANSWERS, { email: 'anna@weber.test' })
    expect([await ofDeath(), world.heard[0]!.told.includes(HEARD)]).toEqual([[], true])
  })

  test('there can be nothing to do, and that can be taken back', async () => {
    await closeAll()
    await letter('Mein Vater ist am 3. Dezember verstorben. Bitte beenden Sie seinen Vertrag.', ANSWERS, { email: 'tom@weber.test' })
    const [{ id, sentence }] = await ofDeath()
    expect(sentence).toBe('Mein Vater ist am 3. Dezember verstorben.')
    expect([(await call(program, max, 'PUT', `${ASKS}/${id}/state`, { state: 'none' })).status, await ofDeath()]).toEqual([204, []])
    expect([(await call(program, max, 'PUT', `${ASKS}/${id}/state`, { state: 'open' })).status, (await ofDeath()).length]).toEqual([204, 1])
  })

  test('what a colleague tells an agent is no letter: they know it, and nothing waits', async () => {
    await closeAll()
    await emma.answer(await emma.begin(`${DIED} Can I take leave next week?`))
    expect([await ofDeath(), world.heard[0]!.told.includes(HEARD)]).toEqual([[], false])
  })
})
