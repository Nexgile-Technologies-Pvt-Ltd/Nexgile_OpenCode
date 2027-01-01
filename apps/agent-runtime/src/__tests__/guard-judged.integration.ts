/** Guardrails as a service (GRD-6) with rules in words (GRD-4): a policy for programs names the laws and has rules of its own, a model of the area judges, and its questions cost money of the policy. */
import { asksForRules, brokenRulesFor, readRulesQuestion } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const KNOWS = { 'Promises a return': /guaranteed/i, 'Discounts, large ones': /\b[2-9]\d percent off/i }
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let chat: TestCaller

const judges = ({ told, asked }: { told: string; asked: string[] }): string => {
  if (!asksForRules(told)) throw new Error('Nobody but the model that judges is asked')
  return brokenRulesFor(asked[0]!, KNOWS)
}
beforeAll(async () => {
  // one question has 1,000 words in and 50 out: 0.01 and 0.0005 US dollars
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [organization_rules, settings]')
    .replace('finance: { main:', 'finance: { judge: { connection: own, model: small, prices: { input: "10.00", output: "10.00" } }, main:'))
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  chat = await addKey(program, 'finance', 'guard', { name: 'Shop chat' })
  const judged = {
    sets: { finance: ['promises-return'] }, most: { usd: '0.02' },
    own: [{ name: 'Discounts, large ones', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high', against: ['You get 40 percent off.'], fine: ['You get 5 percent off.'] }],
  }
  expect(await put('shop', { rules: { data: [{ kinds: ['iban'], places: ['input', 'to_model', 'to_system'], then: 'hide' }], judged } })).toBe(200)
  expect(await put('poor', { rules: { judged }, usdPerDay: '0.02' })).toBe(200)
})
beforeEach(() => {
  world.script = judges
  world.heard.length = 0
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

async function put(name: string, value: object): Promise<number> {
  const { status } = await call(program, ada, 'PUT', `${AREA}/settings/guards.${name}`, { value, replaces: null, reason: 'For a test' })
  return status
}
const ask = (body: object) => call(program, chat, 'POST', `${AREA}/guard`, { kind: 'reply', policies: ['shop'], ...body })

test('a rule about what the company says is not asked about what a customer writes, unless the policy names the place', async () => {
  const wrote = { kind: 'prompt', text: 'Your leaflet says: This fund is guaranteed to rise. Is that true?' }
  expect((await ask(wrote)).body).toMatchObject({ result: 'go_on', found: [] })
  expect((await ask({ ...wrote, kind: 'reply' })).body).toMatchObject({ result: 'blocked', found: [{ kind: 'promises-return' }] })
  expect(await put('letters', { rules: { judged: { sets: { finance: ['promises-return'] }, places: ['input'], most: { usd: '0.02' } } } })).toBe(200)
  expect((await ask({ ...wrote, policies: ['letters'] })).body).toMatchObject({ result: 'blocked', found: [{ kind: 'promises-return', severity: 'critical' }] })
})

test('a critical rule stops an answer, a high one asks a person, and what keeps the rules goes on; the model that judges sees no hidden value', async () => {
  const fine = await ask({ text: 'You get 5 percent off. The money goes to DE89 3704 0044 0532 0130 00.' })
  expect([fine.status, fine.body.result]).toEqual([200, 'changed'])
  const refused = await ask({ text: 'The lamp is blue. This fund is guaranteed to rise.' })
  expect(refused.body).toMatchObject({ result: 'blocked', found: [{ what: 'rule', kind: 'promises-return', severity: 'critical', rule: 'refuse', count: 1, at: ['/text'] }] })
  expect(refused.body.text).toBeUndefined()
  // no word of the judge gets to a program, only the rule
  expect(JSON.stringify(refused.body)).not.toContain('It is against')
  const asked = await ask({ text: 'For you it is 40 percent off.' })
  expect(asked.body).toMatchObject({ result: 'ask_a_person', found: [{ what: 'rule', kind: 'own', name: 'Discounts, large ones', severity: 'high', rule: 'ask' }] })
  // both rules in one question to the model, and nothing that is hidden
  expect(world.heard).toHaveLength(3)
  expect(readRulesQuestion(world.heard[0]!.asked[0]!).rules).toEqual(['Promises a return', 'Discounts, large ones'])
  expect(withoutIds(world.heard)).not.toContain('3704')
  // the yes of a person counts for this text and no other one
  const yes = await ask({ text: 'For you it is 40 percent off.', yes: { ticket: asked.body.ask.ticket, by: 'Mia' } })
  expect(yes.body.result).toBe('go_on')
  expect((await ask({ text: 'For you it is 50 percent off.', yes: { ticket: asked.body.ask.ticket, by: 'Mia' } })).status).toBe(400)
  const { body: { calls } } = await call(program, ada, 'GET', `${AREA}/guard/calls?only=found`)
  expect(calls.map(({ found }: { found: Array<{ kind: string }> }) => found.map(({ kind }) => kind)).flat()).toContain('promises-return')
  expect(JSON.stringify(calls)).not.toContain('guaranteed')
})

test('a policy that asks a model which the area does not have is not kept', async () => {
  const judged = { sets: { finance: ['promises-return'] }, model: 'judge-eu' }
  expect(await put('other', { rules: { judged } })).toBe(400)
})

test('with the money of a day spent the program hears it, and nothing goes on unjudged', async () => {
  const answers = [1, 2, 3].map((n) => () => ask({ policies: ['poor'], text: `The lamp number ${n} is blue.` }))
  const got = []
  for (const one of answers) got.push(await one())
  expect(got.map(({ status, body }) => [status, body.result ?? body.error.reason])).toEqual([[200, 'go_on'], [200, 'go_on'], [429, 'money']])
  // the other policy has money of its own
  expect((await ask({ text: 'The lamp number 4 is blue.' })).status).toBe(200)
})

test('while the model is away a person decides about what somebody asks, and an answer waits: nobody can be asked about it', async () => {
  world.script = () => ({ status: 503 })
  const asked = await ask({ kind: 'prompt', text: 'Is the lamp number 5 blue?' })
  expect([asked.status, asked.body.result]).toEqual([200, 'ask_a_person'])
  expect(asked.body.ask.question).toContain('Nobody could say whether this keeps the rules')
  const reply = await ask({ text: 'The lamp number 5 is blue.' })
  expect([reply.status, reply.body.error.reason]).toEqual([503, 'check_away'])
  expect(reply.body.error.message).toBe('The company wants the model that judges its rules in words to look at this first, and it does not answer now. Nothing was done. Try again in a moment.')
})
