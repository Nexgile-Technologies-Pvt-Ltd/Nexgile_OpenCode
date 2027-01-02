/**
 * Facts out of documents in the whole program (KBS-9, #2002): kinds are approved, a model reads the documents, a person looks at what it found and joins
 * two names, and people and a package ask over several documents. Behind the switch `knowledge_facts`: with it off, nothing of all this is there.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { AreaFeature } from '../features.ts'
import { type Asked, dataIn, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { factsModel } from './facts-model.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`
const KINDS = {
  kinds: [{ id: 'part', title: 'Part' }, { id: 'unit', title: 'Unit' }, { id: 'order', title: 'Order' }, { id: 'supplier', title: 'Supplier' }],
  links: [
    { id: 'built_into', title: 'is built into', back: 'contains', from: 'part', to: 'unit' }, { id: 'waited_for', title: 'is waited for by', back: 'waits for', from: 'unit', to: 'order' },
    { id: 'delivers', title: 'delivers', back: 'is delivered by', from: 'supplier', to: 'part' },
  ],
}

let t: TestInstallation
let program: Program | null = null
let model: ScriptedModelServer
/** What the model heard in each call, beside its instructions. */
const heard: string[] = []
/** Olga owns the bases and starts runs, Eddie brings documents and searches, Sven only searches, Ada is the administrator, Nora works in another area, and `bot` is a program. */
let people: Record<'olga' | 'eddie' | 'sven' | 'ada' | 'nora' | 'bot', TestCaller>

/** Reads documents and writes paths (`facts-model.ts`), and is the agent of the package too. */
function careful(asked: Asked): ScriptAnswer {
  const { system, asked: [text = ''], answers } = asked
  heard.push(text)
  const said = factsModel(system, text)
  if (said !== null) return { says: said }
  if (answers.length === 0) return { tool: 'ask-plant', input: { question: String(asked.input.question) } }
  const rows = answers[0]!.includes('<data-') ? (dataIn(answers[0]!) as unknown as Array<{ answer: string | null; title: string }>) : []
  const orders = rows.flatMap(({ answer }) => (answer === null ? [] : [answer]))
  return { says: { answer: orders.length === 0 ? 'I do not know.' : `${orders.join(', ')} after ${rows.map(({ title }) => title).join(', ')}.`, orders } }
}

beforeAll(async () => {
  model = startScriptedModel()
  model.script = careful
  t = await createInstallation((text) => `${text}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

/** One program at a time: the library of the engine allows one in a process. */
async function startWith(...features: AreaFeature[]): Promise<Program> {
  await program?.stop()
  const settings = t.settings()
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features })) })
  people ??= {
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head', 'clerk', 'employee'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors', 'clerk'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
    ada: await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator', 'finance-head'] }), bot: await addKey(program, 'finance', 'builder'),
  }
  return program
}
type Who = keyof typeof people
const as = (who: Who, method: string, path: string, body?: unknown) => call(program!, people[who], method, path, body)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body?.error]).toEqual([status, undefined])
  return body
}
const reasonOf = ({ status, body }: Awaited<ReturnType<typeof call>>) => [status, body?.error?.reason ?? body?.error?.code ?? null]

let count = 0
/** With these documents, each a text or one that only these roles may read. */
async function newBase(texts: Record<string, string | { text: string; readers: string[] }>, id = `plant-${++count}`, more: object = {}): Promise<string> {
  await good(as('ada', 'POST', BASES, { id, title: 'The plant', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], ...more }), 201)
  await change(id, texts)
  return id
}
async function change(id: string, texts: Record<string, string | { text: string; readers: string[] }>): Promise<void> {
  const { version } = await good(as('eddie', 'POST', `${BASES}/${id}/changes`, { put: Object.entries(texts).map(([name, given]) => ({ name, ...(typeof given === 'string' ? { text: given } : given) })) }), 201)
  expect(version).toBeGreaterThan(0)
}
const facts = (id: string, path = '') => `${BASES}/${id}/facts${path}`
const setKinds = (id: string, more: object = {}, who: Who = 'olga') => as(who, 'PUT', facts(id, '/kinds'), { ...KINDS, trusted: [], kindsVersion: 0, ...more })
async function read(id: string, more: object = {}): Promise<any> {
  const { number } = await good(as('eddie', 'POST', facts(id, '/readings'), { mostUsd: 5, ...more }), 201)
  let reading: any
  await until('the documents are read', async () => (reading = (await good(as('eddie', 'GET', facts(id)))).readings.find((one: any) => one.number === number)).state !== 'open')
  return reading
}
const ask = (id: string, question: string, who: Who = 'sven', more: object = {}) => good(as(who, 'POST', facts(id, '/questions'), { question, ...more }))

const PARTS = '# Page 4\n\nPart P-20 is built into unit U-1. Part P-30 is built into unit U-2.'
const ORDERS = '# June\n\nUnit U-1 is waited for by order 4711. Unit U-2 is waited for by order 4712.'
const DELIVERIES = '# Deliveries\n\nSupplier Nordwerk delivers part P-20.\n\n# From abroad\n\nSupplier Nordwerk GmbH delivers part P-30.'

describe('with the switch on', () => {
  beforeAll(() => startWith('knowledge', 'knowledge_facts').then(() => {}))

  test('documents become facts, a person looks at them and joins two names, and a question goes over three of them', async () => {
    const id = await newBase({ parts: PARTS, orders: ORDERS, deliveries: DELIVERIES })
    expect(await good(as('eddie', 'GET', facts(id)))).toMatchObject({ kindsVersion: 0, kinds: [], counts: { approved: 0, draft: 0, pairs: 0 }, toRead: [{ source: null, documents: 3 }], hasModel: true, limits: { links: 6, answers: 200, ms: 2_000 } })
    expect(reasonOf(await as('eddie', 'POST', facts(id, '/readings'), { mostUsd: 5 }))).toEqual([409, 'no_kinds'])
    expect(await good(setKinds(id))).toMatchObject({ kindsVersion: 1, changed: { by: { name: 'Olga' } }, trusted: [], trustedBy: null })
    expect(await read(id)).toMatchObject({ state: 'done', documents: 3, documentsRead: 3, found: 6, approved: 0, dropped: 0, by: { name: 'Eddie' }, why: null })
    // nobody has approved them, so nobody hears of them
    expect(await ask(id, 'Which orders wait because of P-20?')).toMatchObject({ cannot: 'no_name', facts: [] })

    const { documents } = await good(as('eddie', 'GET', facts(id, '/waiting')))
    expect(documents.map(({ name, count: waits }: any) => [name, waits]).sort()).toEqual([['deliveries', 2], ['orders', 2], ['parts', 2]])
    for (const { document } of documents) {
      const waiting = await good(as('eddie', 'GET', facts(id, `/documents/${document}`)))
      expect(waiting.facts.every((fact: any) => fact.words.includes(fact.from.name) && fact.state === 'draft' && fact.decided === null)).toBe(true)
      expect(await good(as('eddie', 'POST', facts(id, '/decisions'), { facts: waiting.facts.map((fact: any) => fact.id), was: 'draft', is: 'approved' }))).toEqual({ changed: 2 })
    }
    // a press too many is taken back: they wait again, as nobody's decision
    const { facts: [taken] } = await good(as('eddie', 'GET', facts(id, `/documents/${documents[0].document}?state=approved`)))
    expect(await good(as('eddie', 'POST', facts(id, '/decisions'), { facts: [taken.id], was: 'approved', is: 'draft' }))).toEqual({ changed: 1 })
    expect((await good(as('eddie', 'GET', facts(id, `/documents/${documents[0].document}`)))).facts).toMatchObject([{ id: taken.id, state: 'draft', decided: null }])
    expect((await as('eddie', 'POST', facts(id, '/decisions'), { facts: [taken.id], was: 'draft', is: 'draft' })).status).toBe(400)
    expect(await good(as('eddie', 'POST', facts(id, '/decisions'), { facts: [taken.id], was: 'draft', is: 'approved' }))).toEqual({ changed: 1 })
    const orders = await ask(id, 'Which orders wait because of P-20?')
    expect(orders).toMatchObject({
      cannot: null, version: 1, count: 1, more: false, answers: [{ thing: { kind: 'order', name: '4711' } }],
      path: { start: { kind: 'part', name: 'P-20' }, end: null, steps: [{ link: { id: 'built_into' }, isBack: false }, { link: { id: 'waited_for' }, isBack: false }] },
      facts: [{ step: 1, words: 'Part P-20 is built into unit U-1.', place: 'Page 4', document: { name: 'parts', version: 1 }, decided: { by: { name: 'Eddie' }, byRule: false } }, { step: 2, place: 'June', document: { name: 'orders' } }],
    })
    // each fact opens the document at that place
    expect((await good(as('sven', 'GET', `${BASES}/${id}/document?name=${orders.facts[0].document.name}&version=1`))).texts).toMatchObject([{ place: 'Page 4', text: expect.stringContaining('Part P-20 is built into unit U-1.') }])

    const two = await ask(id, 'Which orders wait for something of Nordwerk?')
    expect(two).toMatchObject({ count: 1, isUndecided: true })
    const { pairs, count: open } = await good(as('sven', 'GET', facts(id, '/pairs')))
    expect([open, pairs[0].why, [pairs[0].one.name, pairs[0].two.name].sort()]).toEqual([1, 'spelling', ['Nordwerk', 'Nordwerk GmbH']])
    const names = { one: pairs[0].one.id, two: pairs[0].two.id }
    await good(as('eddie', 'POST', facts(id, '/pairs/decisions'), { ...names, was: 'open', is: 'same' }), 204)
    expect(await ask(id, 'Which orders wait for something of Nordwerk?')).toMatchObject({ count: 2, isUndecided: false })
    // whoever comes second is told, and it can be undone
    expect(reasonOf(await as('olga', 'POST', facts(id, '/pairs/decisions'), { ...names, was: 'open', is: 'two' }))).toEqual([409, 'changed'])
    await good(as('eddie', 'POST', facts(id, '/pairs/decisions'), { ...names, was: 'same', is: 'open' }), 204)
    expect(await ask(id, 'Which orders wait for something of Nordwerk?')).toMatchObject({ count: 1, isUndecided: true })

    // the picture around one thing, and the list
    const { things } = await good(as('sven', 'GET', facts(id, '/things?search=p-20')))
    expect(things).toMatchObject([{ kind: 'part', name: 'P-20', also: [] }])
    expect(await good(as('sven', 'GET', facts(id, `/things/${things[0].id}`)))).toMatchObject({ thing: { name: 'P-20' }, drafts: 0, counts: expect.arrayContaining([{ link: 'built_into', isBack: false, count: 1 }, { link: 'delivers', isBack: true, count: 1 }]) })
    const first = await good(as('sven', 'GET', facts(id, '/things?limit=2')))
    expect([first.things.length, typeof first.next]).toEqual([2, 'string'])
    const second = await good(as('sven', 'GET', facts(id, `/things?limit=100&after=${first.next}`)))
    expect(new Set([...first.things, ...second.things].map(({ id: thing }: any) => thing)).size).toBe(first.things.length + second.things.length)

    // the record says who did what, with numbers and without a name out of a document
    const record = (await t.owner`select type, details from area_events where type like 'base.facts%' or type like 'base.things%' order by at`) as Array<{ type: string }>
    expect(new Set(record.map(({ type }) => type))).toEqual(new Set(['base.facts_kinds', 'base.facts_reading', 'base.facts_read', 'base.facts_approved', 'base.facts_undone', 'base.things_joined', 'base.things_undone']))
    for (const word of ['P-20', '4711', 'Nordwerk']) expect(withoutIds([record, t.lines])).not.toContain(word)
  })

  test('Sven asks and changes nothing, a program approves nothing, and another area finds nothing', async () => {
    const id = await newBase({ parts: PARTS, orders: ORDERS })
    await good(setKinds(id))
    await read(id)
    const { documents: [{ document }] } = await good(as('sven', 'GET', facts(id, '/waiting')))
    const { facts: [fact] } = await good(as('sven', 'GET', facts(id, `/documents/${document}`)))
    const decision = { facts: [fact.id], was: 'draft', is: 'approved' }
    expect((await good(as('sven', 'GET', facts(id)))).may).toEqual({ ask: true, decide: false, read: false, set: false, trust: false })
    expect((await good(as('eddie', 'GET', facts(id)))).may).toEqual({ ask: true, decide: true, read: true, set: false, trust: false })
    expect((await good(as('olga', 'GET', facts(id)))).may).toEqual({ ask: true, decide: true, read: true, set: true, trust: true })
    const changes: Array<[string, string, object]> = [['PUT', '/kinds', { ...KINDS, trusted: [], kindsVersion: 1 }], ['POST', '/readings', { mostUsd: 1 }], ['POST', '/readings/1', { do: 'stop' }], ['POST', '/decisions', decision], ['POST', '/pairs/decisions', { one: '1', two: '2', was: 'open', is: 'same' }]]
    for (const [method, path, body] of changes) {
      expect([path, (await as('sven', method, facts(id, path), body)).status]).toEqual([path, 403])
      expect([path, (await as('nora', method, facts(id, path), body)).status]).toEqual([path, 404])
    }
    for (const path of ['', '/waiting', `/documents/${document}`, '/things', `/things/${fact.from.id}`, '/pairs']) expect([path, (await as('nora', 'GET', facts(id, path))).status]).toEqual([path, 404])
    // whoever may change nothing in the settings of a base sets no kinds, and a program is no person
    expect((await as('eddie', 'PUT', facts(id, '/kinds'), { ...KINDS, trusted: [], kindsVersion: 1 })).status).toBe(403)
    expect((await as('bot', 'POST', facts(id, '/decisions'), decision)).status).toBe(403)
    expect((await as('bot', 'PUT', facts(id, '/kinds'), { ...KINDS, trusted: ['hand'], kindsVersion: 1 })).status).toBe(403)
    expect((await good(as('olga', 'GET', facts(id)))).counts).toMatchObject({ approved: 0, draft: 4 })
  })

  test('two people change the same thing: the second one is told. What nobody can read is refused with the place where it stands', async () => {
    const id = await newBase({ parts: PARTS })
    await good(setKinds(id))
    expect(reasonOf(await setKinds(id, { links: KINDS.links.slice(1) }, 'ada'))).toEqual([409, 'changed'])
    // what is so already is no change, and nobody is told that somebody was faster
    await good(setKinds(id, {}, 'ada'))
    expect((await good(as('ada', 'GET', facts(id)))).kindsVersion).toBe(1)
    const bad = await setKinds(id, { kindsVersion: 1, links: [{ id: 'built_into', title: 'is built into', from: 'part', to: 'engine' }] })
    expect([bad.status, JSON.stringify(bad.body)]).toEqual([400, expect.stringContaining('There is no kind \\"engine\\"')])
    for (const body of [{}, { question: '' }, { question: 'x'.repeat(5_000) }, { question: 'Which?', limit: 201 }, { question: 'Which?', base: 'another' }]) expect({ body, status: (await as('sven', 'POST', facts(id, '/questions'), body)).status }).toEqual({ body, status: 400 })
    for (const path of ['/things?after=nothing', '/things/abc', '/waiting?limit=1000', '/documents/none']) expect([path, (await as('sven', 'GET', facts(id, path))).status]).toEqual([path, 400])
    expect((await as('sven', 'GET', facts(id, '/things/999999'))).status).toBe(404)
    // two presses at the same time begin one reading
    const both = await Promise.all([1, 2].map(() => as('eddie', 'POST', facts(id, '/readings'), { mostUsd: 1 })))
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
  })

  test('a rule for a trusted source approves by itself, and says whose rule it was', async () => {
    const id = await newBase({ parts: PARTS, orders: ORDERS })
    await good(setKinds(id, { trusted: ['hand'] }))
    expect(await read(id)).toMatchObject({ found: 4, approved: 4 })
    const { facts: found } = await ask(id, 'Which orders wait because of P-20?')
    expect(found.map(({ decided }: any) => [decided.byRule, decided.by.name])).toEqual([[true, 'Olga'], [true, 'Olga']])
  })

  test('the whole graph: the picture, its lists, what to look at, the way between two things and the file have the same facts, and each person their own', async () => {
    const id = await newBase({ parts: PARTS, orders: ORDERS, deliveries: DELIVERIES, secret: { text: '# Secret\n\nPart P-99 is built into unit U-1.', readers: ['role:editors'] } })
    await good(setKinds(id, { trusted: ['hand'] }))
    await read(id)
    const whole = (path = '', who: Who = 'eddie') => good(as(who, 'GET', facts(id, `/whole${path}`)))
    const picture = await whole()
    expect(picture).toMatchObject({ version: 1, facts: 7, things: 9, isPart: false, isCrowded: false, at: [], left: { lines: 0, facts: 0 } })
    expect(picture.circles.map(({ place, things, facts: of, what, isOpen }: any) => [place, things, of, what, isOpen])).toEqual([['order', 2, 2, 'kind', false], ['part', 3, 5, 'kind', false], ['supplier', 2, 2, 'kind', false], ['unit', 2, 5, 'kind', false]])
    expect(picture.lines).toEqual([{ from: 'part', to: 'unit', link: 'built_into', facts: 3 }, { from: 'supplier', to: 'part', link: 'delivers', facts: 2 }, { from: 'unit', to: 'order', link: 'waited_for', facts: 2 }])
    // Sven may not read the secret, and nothing says that there is something
    const his = await whole('?open=part,unit', 'sven')
    expect([his.facts, his.things, JSON.stringify(his).includes('P-99')]).toEqual([6, 8, false])
    expect((await whole('?open=part')).circles.filter(({ inside }: any) => inside === 'part').map(({ thing }: any) => thing.name).sort()).toEqual(['P-20', 'P-30', 'P-99'])
    // every number leads to its list
    expect(await whole('/facts?link=built_into&from=part&to=unit')).toMatchObject({ count: 3, next: null, facts: [{ words: expect.stringContaining('is built into'), sure: 96, decided: { byRule: true, by: { name: 'Olga' } }, contradicts: false }, {}, {}] })
    expect(await whole('/things?of=part&sort=name')).toMatchObject({ count: 3, things: [{ name: 'P-20', facts: 2 }, { name: 'P-30', facts: 2 }, { name: 'P-99', facts: 1 }] })
    const page = await whole('/things?limit=4')
    expect((await whole(`/things?limit=200&after=${page.next}`)).things).toHaveLength(5)
    const day = new Date().toISOString().slice(0, 4)
    for (const [query, count] of [['kind=supplier', 2], ['document=orders', 2], ['sure=97', 0], ['sure=70', 7], ['confirmed=person', 0], ['confirmed=rule', 7], ['confirmed=no', 0], [`since=${day}-01-01`, 7], [`until=${Number(day) - 1}-12-31`, 0], ['kind=supplier,order&link=delivers', 2]] as const) {
      expect([query, (await whole(`?${query}`)).facts, (await whole(`/facts?${query}`)).count]).toEqual([query, count, count])
    }
    // from one thing to another, against the direction of a fact too
    const [{ id: start }] = (await whole('/things?search=nordwerk gmbh')).things
    const [{ id: end }] = (await whole('/things?search=4712')).things
    const way = await whole(`/way?start=${start}&end=${end}`)
    expect([way.start.name, way.steps.map(({ to, isBack, fact }: any) => [fact.link, isBack, to.name]), way.end.name]).toEqual(['Nordwerk GmbH', [['delivers', false, 'P-30'], ['built_into', false, 'U-2'], ['waited_for', false, '4712']], '4712'])
    expect(await whole(`/way?start=${start}&end=${end}&link=delivers`)).toMatchObject({ steps: null, end: null })
    expect((await whole(`?thing=${end}`)).at).toEqual([{ thing: end, place: `order.t${end}` }])
    const looks = await whole('/looks')
    expect(looks).toMatchObject({ pairs: 1, contradictions: { count: 0 }, alone: { count: 0 }, single: [], isPart: false })
    await good(as('eddie', 'POST', facts(id, '/decisions'), { facts: (await whole('/facts?document=orders')).facts.map((fact: any) => fact.id), was: 'approved', is: 'refused' }))
    expect(await whole('/looks')).toMatchObject({ alone: { count: 2, first: [{ thing: { kind: 'order', name: '4711' }, why: 'refused', fact: { words: expect.stringContaining('4711'), document: { name: 'orders' } } }, { thing: { name: '4712' } }] } })
    // each leads to the list of its document, where somebody decides about it
    const [{ fact: refused, document }] = (await whole('/looks')).alone.first
    expect((await good(as('eddie', 'GET', facts(id, `/documents/${document}?state=refused`)))).facts.map((fact: any) => fact.id)).toContain(refused.id)

    const file = async (who: Who, format: string) => {
      const { status, headers, body } = await as(who, 'GET', facts(id, `/whole/file?format=${format}`))
      return { status, type: headers.get('content-type'), name: headers.get('content-disposition'), body }
    }
    const json = await file('sven', 'json')
    expect([json.status, json.type, json.name]).toEqual([200, 'application/json', expect.stringContaining(`filename="facts-${id}-v1.json"`)])
    expect(json.body).toMatchObject({ format: 'nexgile.facts/v1', count: 4, notAsked: [] })
    expect([json.body.facts.length, JSON.stringify(json.body).includes('P-99')]).toEqual([4, false])
    const graphml = await file('eddie', 'graphml')
    expect([graphml.type, graphml.body.match(/<edge /g)?.length, graphml.body.includes('P-99')]).toEqual(['application/graphml+xml; charset=utf-8', 5, true])
    const record = (await t.owner`select actor_id as who, details::text as details from area_events where type = 'base.facts_saved' and details->>'base' = ${id} order by number`) as Array<{ details: string }>
    expect(record.map(({ details }) => JSON.parse(details))).toEqual([{ base: id, version: 1, facts: 4, format: 'json' }, { base: id, version: 1, facts: 5, format: 'graphml' }])

    // what is no question, whoever asks for another area, and a program with the rights of its key
    for (const path of ['?kind=No', '?open=part..t1', '?open=part.x', '?thing=abc', '?sure=101', '?since=2026-13-01', '?confirmed=maybe', '/things?after=x', '/things?limit=1000', '/facts?from=A', '/way?start=1', '/file?format=exe']) expect([path, (await as('eddie', 'GET', facts(id, `/whole${path}`))).status]).toEqual([path, 400])
    for (const path of ['', '/things', '/facts', '/looks', '/way?start=1&end=2', '/file']) expect([path, (await as('nora', 'GET', facts(id, `/whole${path}`))).status, (await as('bot', 'GET', facts(id, `/whole${path}`))).status]).toEqual([path, 404, 403])
  })

  test('a workflow answers over two documents, for the person who asks, and its record opens both', async () => {
    const id = await newBase({ parts: PARTS, orders: ORDERS, secret: { text: 'Unit U-1 is waited for by order 9999.', readers: ['role:finance-lead'] } }, 'plant-documents')
    await good(setKinds(id, { trusted: ['hand'] }))
    await read(id)
    const { release } = await good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: exampleFiles('waiting-orders') })), 201)
    await good(as('olga', 'POST', `${AREA}/releases/${release.id}/activate`, { reason: 'It is tested' }))
    heard.length = 0
    const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/part-question/runs`, { input: { question: 'Which orders wait because of part P-20?' }, inMyName: true }), 201)
    let run: any
    await until('the run is over', async () => (run = (await as('olga', 'GET', `${AREA}/runs/${runId}`)).body).endedAt !== null && run.isSettled)
    expect(run).toMatchObject({ state: 'done' })
    const { events } = await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))
    const done = events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
    expect(events.at(-1).event).toMatchObject({ type: 'run.finished', output: { orders: ['4711'], answer: '4711 after parts, orders.' } })
    expect(done.documents).toMatchObject([{ page: `knowledge/${id}/parts`, version: '1' }, { page: `knowledge/${id}/orders`, version: '1' }])
    expect(withoutIds(events)).not.toContain('9999')
    // what the model that writes the path hears: the name out of the question, and nothing of a document
    expect(heard.filter((text) => text.includes('4711')).every((text) => !text.includes('Things whose names'))).toBe(true)
  })
})

describe('with the switch off', () => {
  test('there is no address, the base works as before, and a package that asks facts says what it lacks. On again, everything is there', async () => {
    await startWith('knowledge', 'knowledge_facts')
    const id = await newBase({ parts: PARTS, orders: ORDERS })
    await good(setKinds(id, { trusted: ['hand'] }))
    await read(id)
    await startWith('knowledge')
    for (const path of ['', '/things', '/pairs', '/waiting', '/whole', '/whole/things', '/whole/facts', '/whole/looks', '/whole/way?start=1&end=2', '/whole/file']) expect([path, (await as('olga', 'GET', facts(id, path))).status]).toEqual([path, 404])
    expect((await as('olga', 'POST', facts(id, '/questions'), { question: 'Which orders wait because of P-20?' })).status).toBe(404)
    expect((await good(as('sven', 'GET', `${BASES}/${id}`))).id).toBe(id)
    await change(id, { orders: `${ORDERS} Unit U-3 is waited for by order 4713.` })
    const { release, missingFeatures } = await good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: exampleFiles('waiting-orders') })), 201)
    expect(missingFeatures).toEqual(['knowledge_facts'])
    expect(reasonOf(await as('olga', 'POST', `${AREA}/releases/${release.id}/activate`, { reason: 'It is tested' }))).toEqual([409, 'missing_features'])
    // without the bases there are no facts either
    await startWith('knowledge_facts')
    expect((await as('olga', 'GET', facts(id))).status).toBe(404)
    await startWith('knowledge', 'knowledge_facts')
    await until('the new version is compared', async () => !(await good(as('olga', 'GET', facts(id)))).isComparing)
    expect(await ask(id, 'Which orders wait because of P-20?')).toMatchObject({ version: 2, count: 1 })
    expect((await good(as('olga', 'GET', facts(id)))).toRead).toMatchObject([{ documents: 1 }])
  })
})
