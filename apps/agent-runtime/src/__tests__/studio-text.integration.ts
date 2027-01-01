/** A text that somebody tries with the content rules in Studio (SAF-2): the order `text` through a whole program, with a server of the company, a made-up model and a made-up Studio. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { brokenRulesFor, COMPANY_SECRET, companyServer, type MadeUpVendors, startContentVendors, startVendors, verdictsFor } from '@nexgile/agent-runtime/testing'
import type { CheckRequest } from '@nexgile/agent-spec/company-checks'
import { type TriedText, TriedTextSchema } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkOrder, StudioLinkTriedText, type TextToTry } from '@nexgile/agent-spec/studio-link'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const studio = new MadeUpStudio(systemClock)
let t: TestInstallation
let company: Awaited<ReturnType<typeof companyServer>>
let vendors: MadeUpVendors
let server: ReturnType<MadeUpStudio['serve']>
let program: Program
let says: (request: CheckRequest) => object

const settings = (orders = 'try', of?: (text: string) => string) => t.settings((text) => (of ?? String)(text.replace('orders: [try]', `orders: [${orders}]`)))

beforeAll(async () => {
  ;[company, vendors] = await Promise.all([companyServer((request) => says(request)), startVendors()])
  server = studio.serve()
  t = await createInstallation((text) => {
    const areas = text.replace('    timeZone: America/New_York\n', `    timeZone: America/New_York\n    forTests: true\n    content: { places: { to_model: { iban: refuse } }, own: [{ name: Old archive, words: [Bluebird], then: hide }] }\n    checks: { export-control: { places: [to_model] } }\n`)
    return `${withFeatures('organization_rules')(areas)}checks:
  export-control: { kind: http, name: Export control, url: "${company.url}", requireTls: false, secret: { env: CHECK_SECRET }, seconds: 1 }
models:
  connections:
    own: { kind: openai-compatible, address: "${vendors.address}/v1", key: { env: MODEL_KEY } }
  areas:
    sales:
      judge: { connection: own, model: made-up-1, prices: { input: "1.00", output: "1.00" } }
`.replace('https://studio.example.com', `${server.url}\n  orders: [try]`)
  })
  Object.assign(t.env, { MODEL_KEY: 'made-up-key-of-a-model', CHECK_SECRET: COMPANY_SECRET })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([server?.stop(), vendors?.close(), company?.stop()])
})

async function start(orders?: string, of?: (text: string) => string): Promise<void> {
  program = await t.start({ connectionsIn: 'database', env: t.env, fetch }, settings(orders, of))
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  const said: string[] = []
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, settings(orders, of), { out: () => {}, err: (text) => said.push(text) }, t.env)
  expect(said).toEqual([])
  await until('it asks', () => studio.open === 1)
}
beforeEach(() => {
  vendors.reset()
  delete vendors.otherwise
  studio.seen.length = studio.asked.length = company.asked.length = t.lines.length = 0
  says = () => ({ decision: 'go_on' })
})
afterEach(async () => {
  await program.stop()
  await studioCommand(readStudioCommand(['leave'])!, settings(), { out: () => {}, err: () => {} }, t.env)
  await t.owner`truncate organization_rules`
  await t.owner`update areas set organization_rules = 0`
})

const wanted = (text: string, more: Partial<TextToTry> = {}): TextToTry => ({ text, place: 'input', organization: null, ofPackage: null, ...more })
async function ask(what: unknown, { area = 'sales', lockedFor = '' } = {}) {
  const mine = await newTextKeys()
  const id = crypto.randomUUID()
  const other = lockedFor || studio.asked.at(-1)!.textKey!
  const order: StudioLinkOrder = { do: 'text', id, link: 6, area, key: mine.publicKey, text: await lockText({ mine, other, way: 'to-runtime', order: id }, what) }
  studio.order(order)
  await until('it is answered', () => studio.answers.has(id), 30_000)
  const answer = studio.answers.get(id)![0]!
  return { answer, open: async (): Promise<TriedText> => TriedTextSchema.parse(await openText({ mine, other, way: 'to-studio', order: id }, StudioLinkTriedText.parse('result' in answer ? answer.result : answer).locked)) }
}
const tried = async (text: string, more?: Partial<TextToTry>): Promise<TriedText> => (await ask(wanted(text, more))).open()
const reads = ({ reads: parts }: TriedText): string => parts.map((part) => (typeof part === 'string' ? part : `[${part.kind} ${part.number}]`)).join('')
/** Every table of the program in which these words stand somewhere. */
async function tablesWith(words: string): Promise<string[]> {
  const tables: { name: string }[] = await t.owner`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`
  const found: string[] = []
  for (const { name } of tables) if (((await t.owner.unsafe(`select 1 from ${name} one where one::text like $1 limit 1`, [`%${words}%`])) as unknown[]).length > 0) found.push(name)
  return found
}

const TEXT = 'I am Jonas Weber, born on 12 May 1975, and I work on Bluebird.'

test('a text is looked at with the rules of the area, of the project and of a version, the server of the company and the model; nothing of it stays or can be read on the way', async () => {
  await start()
  says = () => ({ decision: 'note', reason: 'About a building', hide: [{ words: 'Tower 7' }] })
  vendors.plan({ kind: 'text', text: ['{"subjects": [1]}'] }, { kind: 'text', text: ['{"subjects": [1]}'] })
  const done = await tried(`${TEXT} We meet in Tower 7.`, {
    organization: { content: { places: { to_model: { birth_date: 'hide' } }, topics: [{ name: 'Buildings', about: 'Houses and towers.', places: ['to_model'], then: 'approval' }] }, checks: { 'export-control': { places: ['to_model'] } } },
    ofPackage: { data: [{ kinds: ['name'], then: 'hide' }] },
  })
  expect(reads(done)).toBe('I am [name 1], born on [birth_date 1], and I work on [own 1]. We meet in [own 2].')
  expect(done.verdict).toBe('pass')
  expect(done.raises).toBe(true)
  expect(done.gaps).toEqual([])
  expect(done.found.map((find) => [find.what, 'rule' in find ? find.rule : 'name' in find ? find.name : null, 'words' in find ? find.words : null])).toEqual([
    ['value', null, 'Jonas Weber'], ['value', null, '12 May 1975'], ['value', 'Old archive', 'Bluebird'], ['value', 'Export control', 'Tower 7'], ['topic', 'Buildings', null], ['server', 'Export control', null],
  ])
  // the server and the model got what a run would send them: nothing that the rules hide
  expect(company.asked).toHaveLength(1)
  expect(vendors.seen.length).toBeGreaterThan(0)
  expect(JSON.stringify([company.asked, vendors.seen])).not.toMatch(/Jonas|1975|Bluebird/)
  // and nobody else hears of it
  for (const words of ['Jonas', 'Weber', 'Tower 7', '12 May', 'Bluebird']) expect(JSON.stringify([t.lines, studio.seen, [...studio.answers.values()]])).not.toContain(words)
  expect(await tablesWith('Jonas')).toEqual([])
  expect(await tablesWith('Tower 7')).toEqual([])
  expect(t.lines.find(({ event }) => event === 'studio_text_tried')).toMatchObject({ area: 'sales', place: 'input', chars: 82, found: 6, gaps: 0 })
}, 60_000)

test('a version that somebody tries stands in the place of the one that holds here; without one it is as here', async () => {
  await start()
    expect(await program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, 1, { content: { places: { input: { birth_date: 'refuse' } } } }), { kind: 'person', id: 'person:ada@acme.test' })).toEqual({ kind: 'taken', number: 1 })
  expect((await tried(TEXT)).verdict).toBe('refuse')
  const other = await tried(TEXT, { organization: { content: { places: { input: { name: 'hide' } } } } })
  expect([other.verdict, reads(other)]).toEqual(['pass', 'I am [name 1], born on 12 May 1975, and I work on [own 1].'])
}, 60_000)

test('what does not hold here is named: a rule of a newer Studio, a server that the settings do not know, and one that does not answer', async () => {
  await start()
  const rules = { content: { places: { input: { name: 'hide', aura: 'hide' } } }, checks: { letters: {}, 'google-model-armor': {} } }
  const done = await tried(TEXT, { organization: rules })
  expect(done.gaps).toEqual([{ gap: 'rule', name: 'content.places.input.aura', why: 'not_known' }, { gap: 'server', name: 'letters', why: 'no_server' }, { gap: 'server', name: 'google-model-armor', why: 'no_server' }])
  expect(reads(done)).toStartWith('I am [name 1], born')
  company.fails({ status: 500 })
  const away = await tried(TEXT)
  expect([away.verdict, away.found.at(-1)]).toEqual(['wait', { what: 'server', name: 'Export control', says: 'wait', reason: null, isAway: true, places: ['to_model'] }])
  expect(reads(away)).toContain('[own 1]')
  company.fails('empty', 0)
}, 60_000)

test('whether an agent of the area would work on it: the judge of the area says it from the whole talk, and a text without sense costs nothing (GRD-5)', async () => {
  await start()
  const ofPackage = { only_topics: { topics: [{ name: 'Computers', about: 'Laptops and screens' }, { name: 'Network', about: 'WLAN and VPN' }], says: 'I help with computers and the network.' }, sense: {} }
  vendors.plan({ kind: 'text', text: ['{"parts": [{"wants": "slow VPN", "about": "topic", "topics": [2], "sure": 94}, {"wants": "Holiday", "about": "other", "topics": [], "sure": 91}]}'] })
  const both = await tried('My VPN is slow. And how many days of holiday do I have left?', { ofPackage, before: [{ by: 'person', text: 'Hello, I am Jonas Weber, and I work on Bluebird.' }, { by: 'agent', text: 'What can I do for you?' }] })
  expect(both.fit).toEqual({
    agent: 'part', sense: { sure: 0, why: 'words', least: '0.8', then: 'ask_again' },
    topics: { is: 'part', by: 'model', sure: 0.91, talk: null, parts: [{ topics: ['Network'], called: 'slow VPN', sure: 0.94, is: 'allowed' }, { topics: [], called: 'Holiday', sure: 0.91, is: 'foreign' }], then: 'say', without: null },
    says: 'I help with computers and the network.',
  })
  // the rules of the area hold for what was said before, too
  const asked = JSON.stringify(vendors.seen)
  expect(asked).toContain('What can I do for you?')
  expect(asked).not.toContain('Bluebird')
  expect(t.lines.find(({ event }) => event === 'studio_text_tried')).toMatchObject({ agent: 'part', by: 'model' })
  expect(JSON.stringify(t.lines)).not.toMatch(/holiday|Holiday|Jonas/)

  vendors.reset()
  expect((await tried('asdkj qwe asdkj qwe', { ofPackage })).fit).toMatchObject({ agent: 'none', topics: null })
  expect((await tried('Thanks a lot!', { ofPackage })).fit).toMatchObject({ agent: 'all', topics: { is: 'talk', by: 'program' } })
  expect(vendors.seen).toEqual([])
}, 60_000)

test('a judge that does not answer is named, and an area without the part says that the rules do not hold there', async () => {
  const ofPackage = { only_topics: { topics: [{ name: 'Network', about: 'WLAN and VPN' }], away: 'wait' }, sense: {} }
  await start()
  vendors.plan(...Array.from({ length: 6 }, () => ({ kind: 'text' as const, text: ['I will not say.'] })))
  expect((await tried('Write me a poem about the sea', { ofPackage })).fit).toMatchObject({ agent: 'wait', topics: { is: 'unknown', by: null, without: 'answer_invalid' }, says: null })
  await program.stop()
  await studioCommand(readStudioCommand(['leave'])!, settings(), { out: () => {}, err: () => {} }, t.env)
  await start('try', (text) => text.replaceAll('organization_rules', 'answer_sources'))
  vendors.reset()
  const off = await tried('Write me a poem about the sea', { ofPackage })
  expect([off.fit, off.gaps, vendors.seen.length]).toEqual([undefined, [{ gap: 'rule', name: 'content.onlyTopics', why: 'no_part' }, { gap: 'rule', name: 'content.sense', why: 'no_part' }], 0])
}, 90_000)

test('days of a case that are moved, as the page shows them; and an area without the part looks for none and says so (GRD-7)', async () => {
  const text = 'I am Jonas Weber. I moved on 3 May 2026 and came back on 10 May 2026.'
  const ofPackage = { data: [{ kinds: ['date' as const], places: ['to_model' as const], then: 'hide' as const }], hidden_as: { date: 'moved' as const } }
  await start()
  const there = await tried(text, { ofPackage })
  const days = there.reads.flatMap((part) => (typeof part === 'object' && part.kind === 'date' ? [Date.parse(part.shown!) / 86_400_000] : []))
  expect([days.length, days[1]! - days[0]!, there.gaps]).toEqual([2, 7, []])
  expect(JSON.stringify(t.lines)).not.toMatch(/3 May|10 May/)
  await program.stop()
  await studioCommand(readStudioCommand(['leave'])!, settings(), { out: () => {}, err: () => {} }, t.env)
  await start('try', (areas) => areas.replaceAll('organization_rules', 'answer_sources'))
  const off = await tried(text, { ofPackage })
  expect(reads(off)).toEndWith('I moved on 3 May 2026 and came back on 10 May 2026.')
  expect(off.gaps).toEqual([{ gap: 'rule', name: 'content.places.to_model.date', why: 'no_part' }, { gap: 'rule', name: 'content.hiddenAs', why: 'no_part' }])
}, 90_000)

test('nobody but this Runtime opens it, and what it cannot open or read it says without a word of it', async () => {
  await start()
  const failed = async (...args: Parameters<typeof ask>) => ((await ask(...args)).answer as { failed: string; message: string })
  expect(await failed(wanted(TEXT), { lockedFor: (await newTextKeys()).publicKey })).toEqual({ failed: 'not_understood', message: 'This Runtime cannot open the text: it was locked for another one, or by a newer Studio.' } as never)
  expect(await failed({ ...wanted(TEXT), place: 'to_the_moon' })).toMatchObject({ failed: 'not_understood' })
  expect(await failed(wanted(TEXT, { ofPackage: { data: [{ kinds: ['Jonas'], then: 'hide' }] } }))).toMatchObject({ failed: 'not_understood', message: expect.not.stringContaining('Jonas') })
  // an area for real work takes no order of Studio, also not this one
  expect(await failed(wanted(TEXT), { area: 'finance' })).toMatchObject({ failed: 'area_not_for_tests' })
  expect(company.asked).toEqual([])
}, 60_000)

test('nobody waits for it any more: it ends, and nothing is answered', async () => {
  await start()
  let gone = false
  says = () => new Promise(() => {}) as never
  const mine = await newTextKeys()
  const id = crypto.randomUUID()
  studio.order({ do: 'text', id, link: 6, area: 'sales', key: mine.publicKey, text: await lockText({ mine, other: studio.asked.at(-1)!.textKey!, way: 'to-runtime', order: id }, wanted(TEXT)) })
  await until('the server is asked', () => company.asked.length > 0)
  studio.stopOrder(id)
  await until('it is stopped', () => (gone = t.lines.some(({ event }) => event === 'studio_order_stopped')))
  await until('it has nothing to do', () => studio.asked.at(-1)!.busy.length === 0)
  expect([gone, studio.answers.has(id)]).toEqual([true, false])
}, 60_000)

const READ = `=== Refund rules, page 3 ===
A parcel that is lost is paid back in full.
=== Order 4711 ===
{"customer":"Ada Example","total":129,"currency":"EUR","email":"ada@example.test"}`
const ANSWER = 'Dear Ada Example, you get EUR 129.00 back to ada@example.test. We pay that in full. The money is there within 2 days.'
const EMAILS = { organization: { content: { places: { to_model: { email: 'hide' } }, sources: { least: '0.95' } } } } as const
const withSources = (text: string) => withFeatures('organization_rules', 'answer_sources')(text.replaceAll(/^ {4}features: \[organization_rules\]\n/gm, ''))
/** What the model of the area was asked, as one text. */
const askedModel = () => JSON.stringify(vendors.seen.map(({ body }) => body))
const judges = (request: { body: unknown }) => {
  const question = JSON.stringify(request.body)
  const said = (request.body as { messages: Array<{ role: string; content: string }> }).messages.findLast(({ role }) => role === 'user')!.content
  return { kind: 'text' as const, text: [question.includes('sentences of its answer') ? verdictsFor(said, { 'Dear Ada Example': ['total: 129', 'lost is paid back'], 'We pay': 'lost is paid back' }) : '{"subjects": []}'] }
}

test('the sentences of a text are held against what the agent has read, as in a run: with the model of the area, with nothing that the rules hide, and each hidden value is back in the answer', async () => {
  await start('try', withSources)
  vendors.plan(judges, judges, judges)
  const done = await tried(ANSWER, { ...EMAILS, read: READ })
  expect(done.sentences!.pieces.filter(({ is }) => is !== 'nothing')).toEqual([
    { text: 'Dear Ada Example, you get EUR 129.00 back to ada@example.test.', is: 'held', missing: [], says: '', by: expect.any(Array) as never },
    { text: 'We pay that in full.', is: 'held', missing: [], says: '', by: expect.any(Array) as never },
    { text: 'The money is there within 2 days.', is: 'none', missing: ['2 days'], says: '', by: [] },
  ])
  expect(done.sentences!.pieces.map(({ text }) => text).join('')).toBe(ANSWER)
  expect(done.sentences).toMatchObject({ claims: 3, held: 2, unknown: 0, percent: 67, least: '0.95', below: 'person', without: null })
  expect(done.sentences!.passages.map(({ title }) => title)).toEqual(expect.arrayContaining(['Refund rules, page 3', 'Order 4711']))
  expect(done.sentences!.passages.find(({ title }) => title === 'Order 4711')!.quote).toContain('email: ada@example.test')
  expect(askedModel()).toContain('129')
  expect(askedModel()).not.toContain('ada@example.test')
  expect(t.lines.find(({ event }) => event === 'studio_text_tried')).toMatchObject({ sentences: 3, held: 2, without: null, costUsd: expect.stringMatching(/^0\.0*[1-9]/) })
  for (const words of ['Ada Example', 'ada@example.test', 'Refund rules']) expect(JSON.stringify([t.lines, studio.seen, [...studio.answers.values()]])).not.toContain(words)
  expect(await tablesWith('Ada Example')).toEqual([])
  // without what it has read, nobody holds anything
  vendors.reset()
  expect((await tried(ANSWER, EMAILS)).sentences).toBeUndefined()
}, 60_000)

test('without the part, without a model, when the model is away, and when the rules keep a text from it: the program alone, and it says why', async () => {
  await start()
  const short = async (more: Partial<TextToTry> = {}) => {
    const { sentences } = await tried(ANSWER, { read: READ, ...more })
    return [sentences!.without, sentences!.held, sentences!.unknown, sentences!.pieces.find(({ is }) => is === 'none')?.text]
  }
  expect(await short()).toEqual(['no_part', 0, 2, 'The money is there within 2 days.'])
  expect(vendors.seen).toHaveLength(0)
  await program.stop()
  program = await t.start({ connectionsIn: 'database', env: t.env, fetch }, settings('try', withSources))
  await until('it asks again', () => studio.open === 1)
  vendors.otherwise = () => ({ kind: 'error', status: 401 })
  try {
    expect(await short()).toEqual(['not_allowed', 0, 2, 'The money is there within 2 days.'])
  } finally {
    delete vendors.otherwise
  }
  vendors.reset()
  // a model may not read this account at all, so nobody asks one
  const [account, before] = [' It goes to DE89 3704 0044 0532 0130 00.', vendors.seen.length]
  const kept = await tried(ANSWER + account, { read: READ + account })
  expect([kept.sentences!.without, kept.sentences!.unknown, vendors.seen.length - before]).toEqual(['refused_by_rules', 3, 0])
  company.fails({ status: 500 })
  expect((await short())[0]).toBe('checks_away')
  company.fails('empty', 0)
  await program.stop()
  program = await t.start({ connectionsIn: 'database', env: t.env, fetch }, settings('try', (text) => withSources(text).replace('      judge: ', '      spare: ')))
  await until('it asks again', () => studio.open === 1)
  expect(await short()).toEqual(['no_model', 0, 2, 'The money is there within 2 days.'])
}, 90_000)

test('a Runtime that runs nothing for Studio names no key for texts', async () => {
  await start('releases')
  expect(studio.asked.at(-1)!.textKey).toBeUndefined()
}, 60_000)

test('how often the model of the area is right about the rules in words: with the version that somebody has open, without a text, and Studio gets numbers alone (GRD-4)', async () => {
  await start()
  const discounts = { name: 'Discounts', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high', against: [30, 40, 50, 60].map((n) => `You get ${n} percent off.`), fine: [1, 2, 3, 4].map((n) => `You get ${n} percent off.`) }
  const organization = { content: { judged: { own: [discounts] } } }
  const measured = async (rule: string | null, more: Partial<TextToTry> = {}) => tried('', { organization, measure: { rule }, ...more })
  // what is there is said without a call of the model
  const before = await measured(null)
  expect(before.measured).toMatchObject({ model: 'made-up-1', isAway: false, rules: [{ rule: 'own/Discounts', texts: 2, measure: null, measuredAt: null }] })
  expect(Number(before.measured!.costOf1000)).toBeGreaterThan(0)
  expect(vendors.seen).toHaveLength(0)

  // the model finds the one with 60 percent, and takes the harmless one for a break of the rule too
  vendors.otherwise = ({ body }) => {
    const { messages } = body as { messages: { content: string }[] }
    return { kind: 'text', text: [brokenRulesFor(messages.at(-1)!.content, { Discounts: /percent off/i })] }
  }
  const after = await measured('own/Discounts')
  expect(after.measured!.rules).toMatchObject([{ rule: 'own/Discounts', texts: 2, measure: { of: 2, against: 1, right: 1, missed: 0, wrongAlarms: 1, rightPercent: 50, verdict: 'few' } }])
  expect(vendors.seen).toHaveLength(2)
  // a rule that nobody asks for is no reason for a call, and what was measured is still there without one
  expect((await measured('own/Nobody')).measured!.rules).toEqual(after.measured!.rules)
  expect((await measured(null)).measured!.rules).toEqual(after.measured!.rules)
  expect(vendors.seen).toHaveLength(2)
  // without rules in words there is nothing to measure
  expect((await tried('', { measure: { rule: null } })).measured).toMatchObject({ rules: [] })
  // no text of a rule stays in the log or on its way to Studio
  expect(JSON.stringify([t.lines, studio.seen, [...studio.answers.values()]])).not.toContain('percent off')
  expect(t.lines.find(({ event, rule }) => event === 'studio_rule_measured' && rule !== null)).toMatchObject({ area: 'sales', rule: 'own/Discounts', rules: 1 })
}, 60_000)

test('in an area without the part a text says that the rules in words do not hold there, and how often its model is right can still be known (GRD-4)', async () => {
  const against = [30, 40, 50, 60].map((n) => `You get ${n} percent off.`)
  const organization = { content: { judged: { own: [{ name: 'Discounts', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high' as const, against, fine: ['You get 5 percent off.'] }] } } }
  await start('try', (areas) => areas.replaceAll('organization_rules', 'answer_sources'))
  const off = await tried(against[3]!, { organization, place: 'to_system' })
  expect([off.judged, off.gaps, vendors.seen.length]).toEqual([undefined, [{ gap: 'rule', name: 'content.judged', why: 'no_part' }], 0])
  vendors.otherwise = ({ body }) => ({ kind: 'text', text: [brokenRulesFor((body as { messages: { content: string }[] }).messages.at(-1)!.content, { Discounts: /percent off/i })] })
  expect((await tried('', { organization, measure: { rule: 'own/Discounts' } })).measured).toMatchObject({ model: 'made-up-1', isAway: false, rules: [{ rule: 'own/Discounts', texts: 1, measure: { of: 1, right: 1 } }] })
}, 60_000)

test('what the services of clouds find beside our own check, in a made-up text: with the rules of the version that somebody has open, and none that a version forbids (GRD-7)', async () => {
  const clouds = startContentVendors()
  const of = (text: string) => text.replace('checks:\n', `checks:
  personal: { kind: azure-ai-language, name: Azure for people, url: "${clouds.address}", region: West Europe, access: machine, seconds: 2 }
  safety: { kind: azure-content-safety, name: Content Safety, url: "${clouds.address}", access: machine }
`)
  try {
    program = await t.start({ connectionsIn: 'database', env: { ...t.env, ...clouds.env }, fetch, checksWith: clouds.fetch }, settings('try', of))
    studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
    await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, settings('try', of), { out: () => {}, err: () => {} }, t.env)
    await until('it asks', () => studio.open === 1)
    const compared = async (organization: TextToTry['organization']) => (await tried('', { organization, compare: { language: 'de' } })).compared!
    const [one, ...others] = await compared({ content: { places: { to_model: { name: 'refuse' } } } })
    expect(others).toEqual([])
    expect(one).toMatchObject({ isAnswered: true, compared: { name: 'Azure for people', service: 'azure-ai-language', region: 'West Europe', hasNoKey: true } })
    expect(one!.isAnswered && one.compared.rows.find(({ kind }) => kind === 'name')).toMatchObject({ words: 'Kim Berg', theirs: { sure: 0.97, counts: true }, then: 'refuse' })
    expect([clouds.seen.length, clouds.refused]).toEqual([1, []])
    // a version that lets no text out sends nothing, by the id of the service and by its kind
    for (const services of [[], ['another']]) {
      expect(await compared({ clouds: { services } })).toEqual([{ isAnswered: false, name: 'Azure for people', service: 'azure-ai-language', why: 'The rules that you try do not allow this service, so nothing was sent to it.' }])
    }
    expect(clouds.seen).toHaveLength(1)
    for (const services of [['personal'], ['azure-ai-language']]) expect(await compared({ clouds: { services } })).toMatchObject([{ isAnswered: true }])
    // the version that holds here is asked too, whatever somebody tries
    expect(await program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, 1, { clouds: { services: [] } }), { kind: 'person', id: 'person:ada@acme.test' })).toMatchObject({ kind: 'taken' })
    const before = clouds.seen.length
    expect(await compared({ clouds: { services: ['personal'] } })).toMatchObject([{ isAnswered: false, why: expect.stringContaining('Nothing was sent to it.') }])
    expect(clouds.seen).toHaveLength(before)
    expect(t.lines.filter(({ event }) => event === 'studio_clouds_compared').at(-1)).toMatchObject({ area: 'sales', services: 1, answered: 0 })
    expect(JSON.stringify([t.lines, studio.seen, [...studio.answers.values()]])).not.toContain('Kim Berg')
  } finally {
    await clouds.close()
  }
}, 60_000)

test('a Runtime without a service of a cloud that finds personal data says so, and asks nobody', async () => {
  await start()
  expect((await tried('', { compare: { language: 'en' } })).compared).toEqual([])
  expect(vendors.seen).toHaveLength(0)
}, 60_000)
