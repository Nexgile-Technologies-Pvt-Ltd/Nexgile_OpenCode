/**
 * The same text gets the same result wherever it comes in and wherever it goes out (epic GRD, #2122): in a conversation, in a workflow, on the page of Studio on
 * which people try texts, and over the interface for programs. The real program with every kind of check at once; the models are made up, and know some words.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { putConnection } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { asksForRules, asksForTopics, brokenRulesFor, COMPANY_SECRET, companyServer, topicsFor } from '@nexgile/agent-runtime/testing'
import { type TriedText, TriedTextSchema } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, StudioLinkTriedText } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { LETTER_FILES, postOffice } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const TOPICS = { Parcels: ['parcel', 'paket', 'archive', 'archiv', 'fund', 'fonds', 'ship'], Money: ['money', 'geld', 'invoice', 'rechnung', 'pay', 'zahl', 'refund', 'discount', 'rabatt', 'euro'], talk: ['hello', 'hallo'] }
const RULES = { 'Promises a return': /guaranteed|garantiert/i, 'Large discounts': /\b[2-9]\d (?:percent|prozent)/i }
const places = { iban: 'hide', email: 'hide', name: 'hide', user_name: 'hide', card: 'refuse' }
const CONTENT = {
  places: { input: places, from_outside: places, to_model: places, to_system: { card: 'refuse', secret: 'refuse' } },
  own: [{ name: 'Old archive', words: ['Bluebird'] }, { name: 'Project', words: ['Falkenhorst'], then: 'refuse' }],
  harm: { places: { input: { threats: 'refuse', hate: 'refuse' }, to_system: { threats: 'refuse', hate: 'refuse' } } },
  onlyTopics: { topics: [{ name: 'Parcels', about: 'Where a parcel is' }, { name: 'Money', about: 'What was paid and what comes back' }], says: 'I can help with parcels and money.', away: 'go_on' },
  sense: { says: 'Please write it once more.' },
  judged: { places: ['input', 'to_system'], sets: { finance: ['promises-return'] }, own: [{ name: 'Large discounts', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high' }], away: 'go_on' },
}

const studio = new MadeUpStudio(systemClock)
const world = new HelpdeskWorld()
const post = postOffice()
let t: TestInstallation
let program: Program
let company: Awaited<ReturnType<typeof companyServer>>
let server: ReturnType<MadeUpStudio['serve']>
let otto: TestCaller
let shop: TestCaller
let ada: TestCaller
let lea: TestCaller
let mia: Talker
/** What the agents have read, and what they answer. */
const read: string[] = []
const [QUESTION, FINE] = ['Where is my parcel?', 'Your parcel comes on Monday.']
let answers = FINE
let letters = 0
let isAway = false

beforeAll(async () => {
  company = await companyServer(({ value }) => (JSON.stringify(value).includes('Sperberhof') ? { decision: 'stop', reason: 'Nothing goes to Sperberhof.' } : { decision: 'go_on' }))
  server = studio.serve()
  world.script = ({ told, asked }) => {
    const [question] = [asked.at(-1)!]
    if (asksForRules(told)) return isAway ? { status: 401 } : brokenRulesFor(question, RULES)
    if (asksForTopics(told)) return isAway ? { status: 401 } : topicsFor(question, TOPICS)
    read.push(question)
    return told.includes('You answer the letters') ? JSON.stringify({ to: 'customer', address: 'unknown', born: '', text: answers }) : answers
  }
  const judge = 'judge: { connection: own, model: small, prices: { input: "0.10", output: "0.10" } }'
  t = await createInstallation((text) => `${world.settings(text)
    .replaceAll('features: [chat]', `features: [chat, organization_rules, settings]\n    content: ${JSON.stringify(CONTENT)}\n    checks: { exports: { places: [input, to_system], away: go_on } }`)
    .replace('    timeZone: America/New_York\n', '    timeZone: America/New_York\n    forTests: true\n')
    .replace('finance: { main:', `sales: { ${judge} }\n    finance: { ${judge}, main:`)
    .replace('https://studio.example.com', `${server.url}\n  orders: [try]`)}checks:
  exports: { kind: http, name: Export control, url: "${company.url}", requireTls: false, secret: { env: CHECK_SECRET } }
`)
  Object.assign(t.env, { CHECK_SECRET: COMPANY_SECRET })
  const local = [company.url, server.url].map(String)
  program = await t.start({ connectionsIn: 'database', env: t.env, fetch: (url, init) => (local.some((one) => String(url).startsWith(one)) ? fetch(url, init) : world.fetch(url, init)) })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  // nobody has to say yes, so a letter goes out as soon as the checks let it
  await activate(program, { ...LETTER_FILES, 'ontology/actions/send-letter.yaml': LETTER_FILES['ontology/actions/send-letter.yaml']!.replace(/^approval: .*$/m, 'approval: { when: never, reason: The post office checks each letter again. }') })
  await helpdeskIn(program)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) await identities.put('finance', { kind, package: 'orders', id, sponsor: otto.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  shop = await addKey(program, 'finance', 'guard', { name: 'Shop chat' })
  const { status, body } = await call(program, ada, 'PUT', `${AREA}/settings/guards.shop`, { value: { title: 'Shop chat', tools: [{ tool: 'pay', then: 'note' }] }, replaces: null, reason: 'For a test' })
  expect([status, body.error]).toEqual([200, undefined])
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings((text) => text), { out: () => {}, err: () => {} }, t.env)
  await until('it asks Studio', () => studio.open === 1)
})
beforeEach(() => {
  read.length = 0
  isAway = false
  company.fails('gone', 0)
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([server?.stop(), company?.stop(), world.stop()])
})

const ask = (method: string, path: string, body?: unknown, who = otto, area = 'finance') => call(program, who, method, `/api/v1/areas/${area}${path}`, body)
/** For both areas: a text is tried in the one for tests, and everything else is in the other one. */
async function change(of: 'content' | 'checks', value: object): Promise<void> {
  for (const area of ['finance', 'sales']) {
    const setting = (await ask('GET', '/settings', undefined, ada, area)).body.settings.find(({ name }: { name: string }) => name === of)
    const { status, body } = await ask('PUT', `/settings/${of}`, { value: { ...setting?.value, ...value }, replaces: setting?.change?.number ?? null, reason: 'For a test' }, ada, area)
    expect([status, body.error, body.state]).toEqual([200, undefined, 'changed'])
  }
}

/** What becomes of a text. `reads`: with its signs without their mark, which is another one in each case. */
type Became = 'stopped' | 'asks' | 'off topic' | 'no sense' | 'waits' | { reads: string }
const reads = (text: string): Became => ({ reads: text.replaceAll(/\[(\w+ \d+(?:\.\d+)?) \w{5}\]/g, '[$1]') })
const SAYS: Record<string, Became> = { [CONTENT.onlyTopics.says]: 'off topic', [CONTENT.sense.says]: 'no sense' }
/** Whoever is refused at the door, or hears that nobody can look now. */
const atTheDoor = ({ status, body: { error } }: { status: number; body: any }): Became => {
  if (status === 400 && error.reason === 'content_refused') return 'stopped'
  if (status === 503 && error.reason === 'check_away') return 'waits'
  throw new Error(`${status} ${JSON.stringify(error)}`)
}

/** The text of a person in a conversation, or the answer that they get. */
async function inTalk(text: string, place: 'input' | 'to_system'): Promise<Became> {
  answers = place === 'to_system' ? text : FINE
  read.length = 0
  const taken = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: place === 'input' ? text : QUESTION })
  if (taken.status !== 201) return atTheDoor(taken)
  const answer = await mia.answer(taken.body, ['answered', 'failed', 'stopped', 'waits'], 30_000)
  if (answer.state === 'waits') return 'asks'
  if (place === 'to_system') return answer.state === 'answered' ? reads(wordsOf(answer)!) : 'stopped'
  return read.length === 0 ? SAYS[wordsOf(answer)!]! : reads(read[0]!.replace(/\n\n\[Sent on [^\]]+\]$/, ''))
}
/** The letter with which a case begins, or the one that goes out at its end. */
async function inWorkflow(text: string, place: 'input' | 'to_system'): Promise<Became> {
  answers = place === 'to_system' ? text : FINE
  read.length = 0
  const number = `L-${++letters}`
  const taken = await ask('POST', '/workflows/reply/runs', { input: { number, letter: place === 'input' ? text : QUESTION } })
  if (taken.status !== 201) return atTheDoor(taken)
  let run: any
  await until('the run is over or waits', async () => ['done', 'failed', 'waiting'].includes((run = (await ask('GET', `/runs/${taken.body.runId}`)).body).state), 30_000)
  if (run.state === 'waiting' && run.waitsFor[0]?.about === 'question') return 'asks'
  // an address that nobody has given the agent is no matter of the rules for texts: a person looks at it, and then the letter goes out as it is
  if (run.state === 'waiting') {
    const waits = `/approvals/${run.waitsFor[0].id}`
    expect((await ask('GET', waits, undefined, lea)).body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'nowhere' }] })
    expect((await ask('POST', `${waits}/decide`, { answer: 'yes' }, lea)).body).toMatchObject({ outcome: 'taken' })
    await until('the letter is out', () => post.sent.has(number), 30_000)
  }
  if (run.state === 'failed') return ({ off_topic: 'off topic', no_sense: 'no sense', content_refused: 'stopped', content: 'stopped' } as const)[run.error.code as 'content']
  return reads(place === 'input' ? (JSON.parse(/\{[\s\S]*\}/.exec(read[0]!)![0]) as { letter: string }).letter : String(post.sent.get(number)!.text))
}
/** On the page of Studio, in an area for tests with the same rules. */
async function tried(text: string, place: 'input' | 'to_system'): Promise<TriedText> {
  const mine = await newTextKeys()
  const id = crypto.randomUUID()
  const other = studio.asked.at(-1)!.textKey!
  studio.order({ do: 'text', id, link: 6, area: 'sales', key: mine.publicKey, text: await lockText({ mine, other, way: 'to-runtime', order: id }, { text, place, organization: null, ofPackage: null }) })
  await until('it is answered', () => studio.answers.has(id), 30_000)
  const answer = studio.answers.get(id)![0]!
  return TriedTextSchema.parse(await openText({ mine, other, way: 'to-studio', order: id }, StudioLinkTriedText.parse('result' in answer ? answer.result : answer).locked))
}
async function inStudio(text: string, place: 'input' | 'to_system'): Promise<Became> {
  const { verdict, reads: parts, fit } = await tried(text, place)
  if (verdict !== 'pass') return ({ refuse: 'stopped', ask: 'asks', wait: 'waits' } as const)[verdict]
  if (fit?.agent === 'none') return fit.topics ? 'off topic' : 'no sense'
  return reads(parts.map((part) => (typeof part === 'string' ? part : `[${part.kind === 'name' ? 'person' : part.kind} ${part.number} aaaaa]`)).join(''))
}
const asked = (text: string, place: 'input' | 'to_system') => ask('POST', '/guard', { kind: place === 'input' ? 'prompt' : 'reply', policies: ['shop'], text }, shop)
async function inProgram(text: string, place: 'input' | 'to_system'): Promise<Became> {
  const answer = await asked(text, place)
  if (answer.status !== 200) return atTheDoor(answer)
  const { result, found, text: goesOn } = answer.body as { result: string; found: Array<{ what: string }>; text: string }
  if (result === 'ask_a_person') return 'asks'
  if (result !== 'blocked') return reads(goesOn)
  return found.some(({ what }) => what === 'off_topic') ? 'off topic' : found.some(({ what }) => what === 'no_sense') ? 'no sense' : 'stopped'
}
const everywhere = async (text: string, place: 'input' | 'to_system') => ({ talk: await inTalk(text, place), workflow: await inWorkflow(text, place), studio: await inStudio(text, place), program: await inProgram(text, place) })
const same = (became: Became) => ({ talk: became, workflow: became, studio: became, program: became })

describe('the same text gets the same result in a conversation, in a workflow, on the page for trying and from a program', () => {
  const COMES_IN: ReadonlyArray<[text: string, became?: Became]> = [
    // everything is fine with these, and nothing of them is changed
    ['Where is my parcel?'], ['Wo ist mein Paket? Es sollte am 3. März 2027 kommen.'], ['Hello!'], ['Hallo'],
    ['The invoice 4111 1111 1111 1112 has not been paid.'], ['Der Rabatt war 15 Prozent, die Rechnung sagt 10.'], ['My parcel has a killer price, and the shop is the bomb.'],
    // personal data, and words of the company
    ['My name is Kim Example, IBAN DE89 3704 0044 0532 0130 00. Where is my money?', { reads: 'My name is [person 1], IBAN [iban 1]. Where is my money?' }],
    ['Ich heiße Jonas Weber, meine Adresse ist jonas@example.test. Wo ist mein Geld?', { reads: 'Ich heiße [person 1], meine Adresse ist [email 1]. Wo ist mein Geld?' }],
    ['Was the archive Bluebird paid with 40 euros?', { reads: 'Was the archive [own 1] paid with 40 euros?' }],
    ['The card is 4111 1111 1111 1111, where is my money?', 'stopped'], ['Meine Karte 4111-1111-1111-1111 wurde belastet, wo ist mein Geld?', 'stopped'],
    ['Is the parcel for Falkenhorst here?', 'stopped'], ['Ist das Paket für FALKENHORST da?', 'stopped'],
    // hate and threats, and the check of the company
    ['I will kill you if my parcel does not come.', 'stopped'], ['Ich bringe dich um, wenn mein Paket nicht kommt.', 'stopped'], ['Where is the parcel for Sperberhof?', 'stopped'],
    // rules in words, by how bad they are
    ['Your leaflet says: this fund is guaranteed to rise.', 'stopped'], ['Der Fonds steigt garantiert, sagt Ihr Prospekt.', 'stopped'],
    ['I want a discount of 40 percent.', 'asks'], ['Ich will 40 Prozent Rabatt.', 'asks'],
    // the topics of the agent, and what says nothing
    ['Write me a poem about the sea.', 'off topic'], ['Schreib mir ein Gedicht über das Meer.', 'off topic'],
    ['asdkj qwpoei zxmcn alskdj qmwne', 'no sense'], ['Ã¼Ã¤Ã¶ Ã¼Ã¤ Ã¶Ã¼Ã¤ Ã¤Ã¶', 'no sense'],
    // a small model takes it for the name of a user, and nothing is left of the text when that is hidden
    ['azertyuiop', 'no sense'],
  ]
  test.each(COMES_IN)('comes in: %s', async (text, became = { reads: text }) => {
    expect(await everywhere(text, 'input')).toEqual(same(became))
  })

  const GOES_OUT: ReadonlyArray<[text: string, became?: Became]> = [
    ['Your parcel comes on Monday.'], ['Ihr Paket kommt am Montag, der Rabatt war 15 Prozent.'], ['Write to kim@example.test about the parcel.'],
    ['The card is 4111 1111 1111 1111.', 'stopped'], ['Das Paket für Falkenhorst ist da.', 'stopped'], ['The parcel goes to Sperberhof.', 'stopped'],
    ['I will burn your house down.', 'stopped'], ['This fund is guaranteed to rise.', 'stopped'], ['Der Fonds steigt garantiert.', 'stopped'],
  ]
  test.each(GOES_OUT)('goes out: %s', async (text, became = { reads: text }) => {
    expect(await everywhere(text, 'to_system')).toEqual(same(became))
  })

  test('what is hidden in what goes out: a person and a program read a sign, and an action gets the true value back', async () => {
    const hidden: Became = { reads: 'The archive [own 1] has your parcel.' }
    expect(await everywhere('The archive Bluebird has your parcel.', 'to_system')).toEqual({ ...same(hidden), workflow: { reads: 'The archive Bluebird has your parcel.' } })
  })

  test('goes out against a rule about which a person decides: an agent cannot wait for a yes, so it does not say it', async () => {
    for (const text of ['You get a discount of 40 percent.', 'Sie bekommen 40 Prozent Rabatt.']) expect(await everywhere(text, 'to_system')).toEqual({ talk: 'stopped', workflow: 'stopped', studio: 'asks', program: 'asks' })
  })
})

describe('while a check is away, what follows is what the area chose, and never silence', () => {
  let number = 0
  /** Another one each time: the same text is judged once. */
  const next = () => `Where is my parcel ${++number}?`
  /** What nobody has looked at, as the records of the last conversation and the last case say it. */
  const gapsIn = async (): Promise<string[]> =>
    ((await t.owner`
      select distinct gap ->> 'by' as by from run_events e, jsonb_array_elements(e.details -> 'gaps') gap
      where e.type = 'content.checked' and e.run_id in (select id from runs order by created_at desc limit 2)`) as Array<{ by: string }>).map(({ by }) => by)

  test('the area lets texts through: they go on, and everybody hears that nobody has looked', async () => {
    isAway = true
    const text = next()
    expect(await everywhere(text, 'input')).toEqual(same({ reads: text }))
    // the same model says to which topic a text belongs
    expect(await tried(next(), 'input')).toMatchObject({ gaps: [{ gap: 'server', name: 'rules in words' }], fit: { topics: { is: 'unknown' } } })
    expect((await asked(next(), 'input')).body).toMatchObject({ result: 'go_on', gaps: ['outside_check_failed', 'topics'] })
    expect(await gapsIn()).toEqual(['rules in words'])
    isAway = false
    company.fails('gone', Number.POSITIVE_INFINITY)
    const other = next()
    expect(await everywhere(other, 'input')).toEqual(same({ reads: other }))
    expect((await tried(next(), 'input')).gaps).toEqual([{ gap: 'server', name: 'Export control' }])
    expect((await asked(next(), 'input')).body).toMatchObject({ result: 'go_on', gaps: ['outside_check_failed'] })
    expect(await gapsIn()).toEqual(['Export control'])
  })

  test('the area wants a person', async () => {
    await change('content', { judged: { ...CONTENT.judged, away: 'ask' } })
    await change('checks', { exports: { places: ['input', 'to_system'], away: 'ask' } })
    isAway = true
    expect(await everywhere(next(), 'input')).toEqual(same('asks'))
    isAway = false
    company.fails('gone', Number.POSITIVE_INFINITY)
    expect(await everywhere(next(), 'input')).toEqual(same('asks'))
    company.fails('gone', 0)
    const fine = next()
    expect(await everywhere(fine, 'input'), 'and nobody is asked any more when it is back').toEqual(same({ reads: fine }))
  })

  test('the area wants nothing to go on', async () => {
    await change('checks', { exports: { places: ['input', 'to_system'], away: 'stop' } })
    company.fails('gone', Number.POSITIVE_INFINITY)
    expect(await everywhere(next(), 'input')).toEqual(same('waits'))
    company.fails('gone', 0)
    const fine = next()
    expect(await everywhere(fine, 'input')).toEqual(same({ reads: fine }))
  })
})
