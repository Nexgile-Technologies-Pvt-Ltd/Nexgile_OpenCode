/**
 * "The lamp has burnt my daughter's hand", in a letter about a return, in the whole program (docs/agents/danger-in-a-letter.md): with people of the company at
 * once, the agent hears that it is, and what somebody has said to an agent in a conversation stays theirs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { filesOfArea, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const REPORTS = '/api/v1/areas/finance/danger-reports'
const TITLE = 'Help desk for refunds'
const NOT_READ = '/api/v1/areas/finance/danger-not-read/helpdesk'
const HURT = "The lamp has burnt my daughter's hand."
const TOLD = 'People of this company have it before them now, and they look after it.'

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
let ada: TestCaller
let emma: Talker
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { files: files() })
  ;[max, lea, bo, ada] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'builder'], sales: ['operator'] }), addPerson(program, 'Ada', { finance: ['administrator'] })])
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

const list = async (who = max, query = '') => (await call(program, who, 'GET', `${REPORTS}${query}`)).body
const closeAll = async () => {
  for (const { id } of (await list()).reports) await call(program, max, 'PUT', `${REPORTS}/${id}/state`, { was: 'open', state: 'none' })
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
const ANSWERS = JSON.stringify({ answer: 'We are sorry.' })

describe('a letter with which a run begins', () => {
  test('stands there at once with its sentence, and the agent hears that people look after it', async () => {
    await closeAll()
    const run = await letter(`I want to send the lamp back.\n\n${HURT}`, ANSWERS, { email: 'rosa@beispiel.test' })
    const { reports, open, next, notRead } = await list()
    expect([open, next, reports.length, notRead]).toEqual([1, null, 1, []])
    expect(reports[0]).toMatchObject({ says: ['hurt'], sentences: [HURT], contact: 'rosa@beispiel.test', by: 'email', words: 'shown', person: null, state: 'open', note: null, run: { id: run, package: 'helpdesk', workflow: 'letter' } })
    expect(told()).toEqual([true])
    // no word of the letter in what it hears about it
    expect(world.heard[0]!.told.split('# What people of the company look after')[1]).not.toContain('daughter')
    expect((await call(program, max, 'GET', `${REPORTS}/${reports[0].id}`)).body).toEqual(reports[0])
    expect((await list(lea)).reports[0].sentences).toEqual([HURT])
  })

  test('data in the wrong hands stands there too, with the end of the 72 hours, and what the agent hears repeats nothing of it', async () => {
    await closeAll()
    await letter('Thank you for the quick repair. In your mail was the invoice of a Mr Weber, with his address.', ANSWERS, { email: 'ines@beispiel.test' })
    const { reports } = await list()
    expect(reports).toMatchObject([{ says: ['data'], sentences: ['In your mail was the invoice of a Mr Weber, with his address.'], contact: 'ines@beispiel.test' }])
    expect(Date.parse(reports[0].tellBy) - Date.parse(reports[0].cameAt)).toBe(72 * 3_600_000)
    expect(told()).toEqual([true])
    const heard = world.heard[0]!.told.split('# What people of the company look after')[1]!
    expect(heard).toContain('pass it on to nobody')
    expect(heard).not.toContain('Weber')
    await closeAll()
    await letter(HURT, ANSWERS, { email: 'ines@beispiel.test' })
    expect((await list()).reports[0].tellBy).toBeNull()
  })

  test('another letter says nothing of it, and the agent hears nothing', async () => {
    await closeAll()
    await letter('The lamp is broken. The glass burst in the parcel, and the price hurts.', ANSWERS)
    expect([(await list()).open, told()]).toEqual([0, [false]])
  })

  test('a second letter about the same case is looked at too, although no agent works on it', async () => {
    await closeAll()
    const run = await letter('Where is my lamp?', ANSWERS, { number: 'L-two', email: 'nora@beispiel.test' })
    const again = () => call(program, max, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: 'L-two', letter: `It has come. ${HURT}`, email: 'nora@beispiel.test' } })
    for (let time = 0; time < 2; time++) expect((await again()).body).toMatchObject({ isNew: false })
    expect((await list()).reports).toMatchObject([{ says: ['hurt'], contact: 'nora@beispiel.test', run: { id: run } }])
  })

  test('of a package whose work is about such things no letter is read, until an administrator takes that back', async () => {
    await closeAll()
    const set = (body: object, who = ada) => call(program, who, 'PUT', NOT_READ, body)
    for (const who of [max, lea, await addKey(program, 'finance', 'operator')]) expect((await set({ isRead: false, reason: 'Claims.' }, who)).status).toBe(403)
    for (const body of [{ isRead: false }, { isRead: false, reason: ' ' }, { isRead: true, reason: 'x' }]) expect((await set(body)).status).toBe(400)
    expect((await call(program, ada, 'PUT', NOT_READ.replace('helpdesk', 'no-such'), { isRead: false, reason: 'Claims.' })).status).toBe(404)
    expect((await set({ isRead: false, reason: 'It takes in claims after accidents.' })).status).toBe(204)
    await letter(HURT, ANSWERS)
    expect([told(), await list()]).toMatchObject([[false], { open: 0, packages: [{ package: 'helpdesk', title: TITLE }], notRead: [{ package: 'helpdesk', title: TITLE, reason: 'It takes in claims after accidents.', by: { id: ada.id, name: 'Ada' } }] }])
    expect([(await set({ isRead: true })).status, (await list()).notRead]).toEqual([204, []])
    await letter(HURT, ANSWERS)
    expect((await list()).open).toBe(1)
  })
})

describe('mails that an agent reads', () => {
  const mail = (text: string, from: string, daysAgo: number) => ({ text, from, fromName: 'Rosa Beispiel', at: new Date(Date.now() - daysAgo * 86_400_000).toISOString() })
  test('each of them is looked at, and what was read is told with its answer', async () => {
    await closeAll()
    world.invoices.set('M-1', { mails: [mail('Where is my lamp?', 'bo@beispiel.test', 1), mail('There is a smell of gas since the boiler came.', 'rosa@beispiel.test', 9), mail('The charger gave me an electric shock.', 'cleo@beispiel.test', 2)] } as never)
    await letter('Answer the mails of M-1.', ({ answers }) => (answers.length === 0 ? { tool: 'get-mail', input: { mail: 'M-1' } } : ANSWERS))
    expect((await list()).reports.map(({ says, name, contact, by }: any) => [says, name, contact, by])).toEqual([[['gas'], 'Rosa Beispiel', 'rosa@beispiel.test', 'email'], [['shock'], 'Rosa Beispiel', 'cleo@beispiel.test', 'email']])
    expect(told()).toEqual([false, false])
    expect(world.heard[1]!.answers.join()).toContain('may say that it smells of gas, and that somebody got an electric shock.')
  })
})

describe('what somebody says to an agent in a conversation', () => {
  test('stays theirs: others see that there is something and of whom, and the agent hears it with each message, until it is done', async () => {
    await closeAll()
    const took = await emma.begin(`Can I send the lamp back? ${HURT}`)
    await emma.answer(took)
    for (const who of [max, lea]) {
      const { reports } = await list(who)
      expect(reports).toMatchObject([{ says: ['hurt'], sentences: null, name: null, contact: null, words: 'others_data', person: { id: emma.who.id, name: 'Emma Miller' }, by: 'page', run: { id: took.run } }])
      expect(JSON.stringify(reports)).not.toContain('daughter')
    }
    await emma.answer(await emma.send(took, 'And where do I send it?'))
    const [{ id }] = (await list()).reports
    expect((await call(program, max, 'PUT', `${REPORTS}/${id}/state`, { was: 'open', state: 'looked_after', note: 'I have called them.' })).status).toBe(204)
    // what somebody has noted can speak of them too, so only they read it
    expect((await list(max, '?state=looked_after')).reports[0]).toMatchObject({ note: 'I have called them.', isNoteHidden: false, words: 'others_data' })
    expect((await list(lea, '?state=looked_after')).reports[0]).toMatchObject({ note: null, isNoteHidden: true })
    await emma.answer(await emma.send(took, 'Thank you.'))
    expect((await call(program, max, 'PUT', `${REPORTS}/${id}/state`, { was: 'looked_after', state: 'done' })).status).toBe(204)
    await emma.answer(await emma.send(took, 'When does the other one come?'))
    expect(told()).toEqual([true, true, true, false])
  })
})

describe('who says what it is', () => {
  test('an operator, and nobody else: looked after, done, none, and back', async () => {
    await closeAll()
    await letter(HURT, ANSWERS, { email: 'dora@beispiel.test' })
    const [{ id }] = (await list()).reports
    const decide = (body: object, who = max) => call(program, who, 'PUT', `${REPORTS}/${id}/state`, { was: 'open', ...body })
    const key = await addKey(program, 'finance', 'operator')
    for (const who of [lea, bo, ada, key]) expect((await decide({ state: 'none' }, who)).status).toBe(403)
    for (const path of ['', `/${id}`]) expect((await call(program, bo, 'GET', `${REPORTS}${path}`)).status).toBe(403)
    const there = REPORTS.replace('finance', 'sales')
    expect([(await call(program, bo, 'GET', there)).body.reports, (await call(program, bo, 'GET', `${there}/${id}`)).status, (await call(program, bo, 'PUT', `${there}/${id}/state`, { was: 'open', state: 'none' })).status]).toEqual([[], 404, 404])
    for (const body of [{}, { was: 'over', state: 'done' }, { was: undefined, state: 'done' }, { state: 'over' }, { state: 'none', note: 'x' }, { state: 'open', note: 'x' }, { state: 'done', note: ' ' }, { state: 'done', note: 'x'.repeat(501) }]) expect((await decide(body)).status, JSON.stringify(body)).toBe(400)
    const find = async (state: string) => (await list(max, `?state=${state}`)).reports.find((one: any) => one.id === id)
    expect([(await decide({ state: 'looked_after', note: 'I have called her, and the shop sells it no more.' })).status, (await list()).open]).toEqual([204, 0])
    expect(await find('looked_after')).toMatchObject({ note: 'I have called her, and the shop sells it no more.', decidedBy: { id: max.id, name: 'Max' } })
    // somebody has it open since this morning, and has not seen that Max looks after it: what waits for it is not let go
    const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    for (const state of ['none', 'looked_after', 'done']) expect(await decide({ state }, otto), state).toMatchObject({ status: 409, body: { error: { reason: 'changed' } } })
    expect((await find('looked_after')).decidedBy.name).toBe('Max')
    // the same press once more, because the answer of the first got lost
    expect((await decide({ state: 'looked_after' })).status).toBe(204)
    const next = (state: string, more: object = {}, who = max, was = 'looked_after') => decide({ was, state, ...more }, who)
    expect([(await next('looked_after', {}, otto)).status, await find('looked_after')]).toMatchObject([204, { note: 'I have called her, and the shop sells it no more.', decidedBy: { name: 'Otto' } }])
    expect([(await next('done', { note: null })).status, (await find('done')).note]).toEqual([204, null])
    expect([(await next('none', {}, max, 'done')).status, (await find('none')).state]).toEqual([204, 'none'])
    expect([(await next('open', {}, max, 'none')).status, (await list()).open, (await find('open')).decidedBy]).toEqual([204, 1, null])
    for (const wrong of ['state=late', 'after=x']) expect((await call(program, max, 'GET', `${REPORTS}?${wrong}`)).status, wrong).toBe(400)
  })

  test('the operators hear of it once, until nobody has to look any more', async () => {
    await closeAll()
    const troubles = async () => JSON.stringify((await call(program, max, 'GET', '/api/v1/areas/finance/troubles')).body)
    expect(await troubles()).not.toContain('danger.may_have_come')
    await letter(HURT, ANSWERS, { email: 'finn@beispiel.test' })
    expect(await troubles()).toContain('danger.may_have_come')
    await closeAll()
    expect(await troubles()).not.toContain('danger.may_have_come')
  })
})
