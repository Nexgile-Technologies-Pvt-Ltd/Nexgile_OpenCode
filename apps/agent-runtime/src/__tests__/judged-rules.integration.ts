/**
 * Rules in words on their whole way (GRD-4), in the real program: a letter that is against a critical rule does not get in, one that is against a rule of the
 * area waits for a person who reads the sentence, the runs, the problems and the report say how bad it was, and an administrator who raises a severity changes
 * it for the next letter. The post office and the models are made up: the one that judges knows some words of each rule.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { putConnection } from '@nexgile/agent-runtime/store'
import { asksForRules, brokenRulesFor, readRulesQuestion } from '@nexgile/agent-runtime/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const KNOWS = { 'Promises a return': /guaranteed/i, 'Plays down a risk or a cost': /costs you nothing/i, 'Discounts, large ones': /\b[2-9]\d percent off/i, 'Secret projects': /atlantis/i }
const JUDGED = {
  // named, for a ready question is asked in what goes out alone when nobody names the places
  places: ['input', 'to_system'],
  sets: { finance: ['promises-return', 'plays-down-risk'] },
  own: [
    { name: 'Discounts, large ones', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high', against: ['You get 40 percent off.'], fine: ['You get 5 percent off.'] },
    { name: 'Secret projects', rule: 'Nothing that goes out names a project that is secret.', severity: 'high', places: ['to_system'] },
  ],
}
let t: TestInstallation
let program: Program
let model: ScriptedModelServer
const post = postOffice()
let otto: TestCaller
let lea: TestCaller
let ada: TestCaller
let aida: TestCaller
let shop: TestCaller
const judge: Asked[] = []
const writer: Asked[] = []
/** What the model adds to its letter. */
let adds = ''
beforeEach(() => {
  judge.length = writer.length = 0
  adds = ''
  model.refuses = null
})
beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => {
    if (asksForRules(asked.system)) {
      judge.push(asked)
      return { says: brokenRulesFor(asked.asked[0]!, KNOWS) }
    }
    writer.push(asked)
    const answer = writesBack(asked) as { says: { text: string } }
    return { says: { ...answer.says, text: `${answer.says.text}${adds}` } }
  }
  t = await createInstallation((text) => `${withFeatures('settings', 'organization_rules', 'runs')(text)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance:
      main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } }
      judge: { connection: own, model: small, prices: { input: "1.00", output: "2.00" } }
`)
  program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, { ...LETTER_FILES, 'workflows/reply.yaml': LETTER_FILES['workflows/reply.yaml']!.replace('kind: manual }', 'kind: manual }, { id: from-shop, kind: api }') })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  aida = await addPerson(program, 'Aida', { finance: ['auditor'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  shop = await addKey(program, 'finance', 'builder')
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
  await change({ judged: JUDGED })
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)
const start = (number: string, letter: string, who = otto) => ask('POST', '/workflows/reply/runs', { input: { number, letter } }, who)
const look = async (run: string) => (await ask('GET', `/runs/${run}`)).body
const checked = async (run: string) => (await ask('GET', `/runs/${run}/events?limit=500`, undefined, aida)).body.events.map(({ event }: { event: { type: string } }) => event).filter(({ type }: { type: string }) => type === 'content.checked')
async function change(value: Record<string, unknown>): Promise<void> {
  const setting = (await ask('GET', '/settings', undefined, ada)).body.settings.find(({ name }: { name: string }) => name === 'content')
  const { status, body } = await ask('PUT', '/settings/content', { value: { ...setting?.value, ...value }, replaces: setting?.change?.number ?? null, reason: 'For a test' }, ada)
  expect([status, body.error, body.state]).toEqual([200, undefined, 'changed'])
}

test('what is against a critical rule does not get in: whoever wrote it reads the rule, how bad it is, their sentence, and what they can do', async () => {
  const refused = await start('J-1', 'Hello. This fund is guaranteed to rise. Best regards')
  expect([refused.status, refused.body.error.reason]).toEqual([400, 'content_refused'])
  expect(refused.body.error.say).toBe('This sentence is against the rule “Promises a return” (critical): “This fund is guaranteed to rise.” Say it in another way, or leave it out, and send it again.')
  // all rules of the area in one question, and no model of an agent was asked
  expect(judge).toHaveLength(1)
  expect(readRulesQuestion(judge[0]!.asked[0]!).rules).toEqual(['Promises a return', 'Plays down a risk or a cost', 'Discounts, large ones'])
  expect(writer).toHaveLength(0)
  // the sentence is for whoever wrote it, and stands in no list and in no log
  const [{ body: { troubles } }, { body: { finds } }] = [await ask('GET', '/troubles?withNoted=true'), await ask('GET', '/rule-finds')]
  expect(troubles.find(({ code }: { code: string }) => code === 'content.rule')).toMatchObject({ about: { what: 'rule', rule: 'promises-return' }, severity: 'critical', times: 1 })
  expect(finds).toMatchObject([{ what: 'rule', rule: 'promises-return', severity: 'critical', follows: 'refuse', times: 1, runs: 0, notLetIn: 1, lastRun: null, question: { names: { en: 'Promises a return', de: 'Verspricht einen Ertrag' }, sets: ['finance'] } }])
  expect(JSON.stringify([troubles, finds, t.lines])).not.toContain('guaranteed to rise')
})

test('what is against a rule of the area waits for a person, who reads the sentence and why; a medium one goes on and people hear of it', async () => {
  const { status, body: { runId } } = await start('J-2', 'Hello. For me it is 40 percent off, please. My name is Omar Haddad.')
  expect(status).toBe(201)
  await until('a person is asked', async () => (await look(runId)).state === 'waiting')
  expect(writer).toHaveLength(0)
  const { body: { entries } } = await ask('GET', '/inbox?kind=question')
  const entry = entries.find(({ title }: { title: string }) => title.includes('Discounts, large ones'))
  expect(entry.title).toBe('May this case be worked on? It came in with a sentence against "Discounts, large ones" (high)')
  const [event] = await checked(runId)
  expect(event).toMatchObject({
    place: 'input', verdict: 'ask', judging: { asked: 3, calls: 1, without: null },
    checks: [{ check: 'Discounts, large ones', says: 'ask', judged: { question: null, severity: 'high', sentence: 'For me it is 40 percent off, please.', words: '40 percent off', path: '/letter' } }],
  })
  expect(Number(event.judging.costUsd)).toBeGreaterThan(0)
  expect((await ask('POST', `/questions/${entry.id}/answer`, { answer: { goOn: true } })).body.outcome).toBe('taken')

  adds = ' The loan costs you nothing.'
  await until('the letter waits for a yes', async () => (await look(runId)).waitsFor?.[0]?.about === 'approval')
  const all = await checked(runId)
  expect(all.some(({ checks = [] }: { checks?: Array<{ says: string }> }) => checks.some(({ says }) => says === 'ask' || says === 'refuse'))).toBe(true)
})

test('an agent that writes what a rule forbids is told the rule in its words, and not why the judge thinks so', async () => {
  adds = ' This is guaranteed.'
  const { body: { runId } } = await start('J-3', 'Hello. My name is Omar Haddad.')
  await until('the run is over', async () => ['failed', 'done'].includes((await look(runId)).state))
  expect((await look(runId)).state).toBe('failed')
  expect(post.sent.has('J-3')).toBe(false)
  const told = writer.flatMap(({ asked }) => asked).join('\n')
  expect(told).toContain('What is against "Promises a return": The text promises a gain')
  expect(told).not.toContain('It is against "Promises a return"')
})

test('an approval shows the sentence that is against a rule, how bad it is, and why: to whoever decides about it, and to nobody else', async () => {
  // the number of the letter comes from the case, so no agent can write it in another way
  const { status, body: { runId } } = await start('J-4 for project Atlantis', 'Hello. My name is Omar Haddad.')
  expect(status).toBe(201)
  await until('the letter waits for a yes', async () => (await look(runId)).waitsFor?.[0]?.about === 'approval')
  const [{ id }] = (await look(runId)).waitsFor
  const { body } = await ask('GET', `/approvals/${id}`, undefined, lea)
  expect(body.checks).toEqual([{ name: 'Secret projects', isAway: false, reason: 'It is against "Secret projects".', judged: { question: null, severity: 'high', sets: [], sentence: 'J-4 for project Atlantis', words: 'Atlantis' } }])
  expect((await ask('GET', `/approvals/${id}`, undefined, aida)).body.checks[0]).toMatchObject({ name: 'Secret projects', judged: { severity: 'high' } })
  expect((await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)).body.outcome).toBe('taken')
  await until('the run is over', async () => (await look(runId)).state === 'done')
  expect(post.sent.has('J-4 for project Atlantis')).toBe(true)
})

test('the runs are found and sorted by how bad it was and by the rule, and the problems too', async () => {
  const keys = async (query: string): Promise<string[]> => (await ask('GET', `/runs/rows?${query}`)).body.rows.map(({ run }: { run: { caseKey: string } }) => run.caseKey)
  expect((await keys('severity=critical')).toSorted()).toEqual(['J-3'])
  expect((await keys('severity=high,critical')).toSorted()).toEqual(['J-2', 'J-3', 'J-4 for project Atlantis'])
  expect((await keys(`rule=${encodeURIComponent('rule/Discounts, large ones')}`)).toSorted()).toEqual(['J-2'])
  expect((await keys('sort=severity&order=desc'))[0]).toBe('J-3')
  const { body: { rules } } = await ask('GET', '/runs/choices')
  expect(rules).toEqual(expect.arrayContaining(['rule/Discounts, large ones', 'rule/promises-return']))
  const worst = (await ask('GET', '/troubles?withNoted=true&order=worst')).body.troubles.filter(({ code }: { code: string }) => code === 'content.rule').map(({ severity }: { severity: string }) => severity)
  expect(worst).toEqual(['critical', 'high', 'high', 'medium'])
  const only = (await ask('GET', '/troubles?withNoted=true&severity=high')).body.troubles
  expect(new Set(only.map(({ severity }: { severity: string }) => severity))).toEqual(new Set(['high']))
})

test('a rule whose severity is raised holds with it for the next letter, and one that is judged worse in general stops it', async () => {
  const letter = 'Hello. The loan costs you nothing. My name is Omar Haddad.'
  const { status, body: { runId } } = await start('J-5', letter)
  expect(status).toBe(201)
  await until('the letter waits for a yes', async () => (await look(runId)).waitsFor?.[0]?.about === 'approval')
  expect((await checked(runId))[0]).toMatchObject({ verdict: 'pass', checks: [{ says: 'warn', judged: { question: 'plays-down-risk', severity: 'medium' } }] })
  await change({ severity: { of: { 'plays-down-risk': 'critical' } } })
  const refused = await start('J-6', letter)
  expect([refused.status, refused.body.error.say]).toEqual([400, expect.stringContaining('“Plays down a risk or a cost” (critical)')])
  // nobody makes it looser alone: what was critical a moment ago needs a second person
  const setting = (await ask('GET', '/settings', undefined, ada)).body.settings.find(({ name }: { name: string }) => name === 'content')
  const { severity: _, ...looser } = setting.value
  expect((await ask('PUT', '/settings/content', { value: looser, replaces: setting.change.number, reason: 'Back' }, ada)).body.state).toBe('waits')
})

test('the model that judges is away: a letter waits for a person, the record says why, and nothing goes on by itself', async () => {
  model.refuses = 503
  const { status, body: { runId } } = await start('J-7', 'Hello once more. My name is Omar Haddad.', shop)
  expect(status).toBe(201)
  await until('a person is asked', async () => (await look(runId)).state === 'waiting')
  const [event] = await checked(runId)
  expect(writer).toHaveLength(0)
  expect(event).toMatchObject({ verdict: 'ask', checks: [{ check: 'rules in words', says: 'ask', isAway: true }], judging: { without: 'away' } })
})
