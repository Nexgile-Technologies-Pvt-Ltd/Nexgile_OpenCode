/**
 * Both interfaces beside each other (BLD-11): each call of the gRPC interface and the route behind it get the same things and say the same, field by field; both say no to the same people with the same words;
 * and a refund that a person approves leaves the same record. A call that nobody has written down here is an error.
 */
import { madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { status } from '@grpc/grpc-js'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from '../../__tests__/callers.ts'
import { EventReader } from '../../__tests__/event-reader.ts'
import { HELPER, helpdeskIn, HelpdeskWorld, type Says } from '../../__tests__/helpdesk.ts'
import { ALL_ON } from '../../__tests__/all-parts.ts'
import { askQuestion } from '../../__tests__/inbox-things.ts'
import { activate } from '../../__tests__/orders.ts'
import { WORKFLOWS } from '../../__tests__/programs-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../__tests__/test-program.ts'
import { until } from '../../__tests__/test-runs.ts'
import { TokenService } from '../../__tests__/token-service.ts'
import { CALLS } from '../calls.ts'
import { STATUS } from '../errors.ts'
import type { HttpErrorCode } from '../../http/errors.ts'
import { type Company, company, freePorts, grpcPart, type Json, TestClient } from './grpc-world.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'

const world = new HelpdeskWorld()
let c: Company
let service: TokenService
let t: TestInstallation
let program: Program
let client: TestClient
let shop: TestCaller
/** The same person in a browser, and with a token of the sign-in service. */
interface Both { browser: TestCaller; token: TestCaller }
let mia: Both
let lena: Both

const both = async (name: string, ...roles: string[]): Promise<Both> => {
  const browser = await addPerson(program, name, { finance: roles })
  return { browser, token: { id: browser.id, headers: { authorization: `Bearer ${await service.personToken(browser.id)}` } } }
}
beforeAll(async () => {
  ;[c, service] = await Promise.all([company(), TokenService.start()])
  const ports = await freePorts()
  t = await createInstallation((sound) => `${withFeatures('programs', 'files', 'chat', 'knowledge')(service.settings(world.settings(sound).replace(/^ {4}features: .*\n/gm, '')))}${grpcPart(ports, c, { programs: ['{ area: finance, key: Portal, client: shop }', '{ area: sales, key: Portal, client: shop }'] })}`)
  program = await t.start({ fetch: undefined, search: { models: madeUpModels(madeUpVectorModel()) } })
  await activate(program, { ...WORKFLOWS, ...workflow({ id: 'claims', more: '    paper: { type: string, format: file }\n' }) })
  await helpdeskIn(program, { change: { 'agents/refunds.yaml': ['amount: "0.20"', 'amount: "1.00"'] } })
  shop = await addKey(program, 'finance', 'operator')
  for (const area of ['finance', 'sales']) await addKey(program, area, 'operator', { name: 'Portal' })
  ;[mia, lena] = [await both('Mia', 'employee'), await both('Lena', 'finance-lead', 'operator', 'employee')]
  client = new TestClient(ports.port, { ca: c.ca })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  for (const id of ['rules', 'prices']) {
    await rest(ada, 'POST', '/knowledge-bases', { id, title: `The ${id}`, owner: 'finance-lead', editors: ['finance-lead'], searchers: ['operator', 'employee'], agents: ['*'], labels: ['service'] })
    await rest(lena.browser, 'PUT', `/knowledge-bases/${id}/documents?name=${id}&file=${id}.md`, new Blob([`# ${id}\n\nThe refund for a lamp is 80 euros („${id}“).`], { type: 'application/octet-stream' }))
  }
})
afterAll(async () => {
  client?.close()
  const wrong = t?.lines.filter(({ event }) => event === 'grpc_failed')
  await t?.drop()
  await Promise.all([service?.stop(), world.stop(), c?.remove()])
  expect(wrong).toEqual([])
})

async function rest(who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Json> {
  const { status: is, body: said } = await call(program, who, method, `${AREA}${path}`, body, headers)
  if (is >= 300) throw new Error(`${method} ${path} answers ${is}: ${JSON.stringify(said)}`)
  // an answer without words is an empty message
  return (said === '' ? {} : said) as Json
}
let count = 0
const order = (): string => `B-${++count}`
const startOne = async (name = 'returns', more: Json = {}): Promise<string> => (await rest(shop, 'POST', `/workflows/${name}/runs`, { input: { order: order(), ...more } })).runId as string
const isOver = (run: string) => until('it is over', async () => ['done', 'failed', 'canceled'].includes((await rest(shop, 'GET', `/runs/${run}`)).state))

/** One message holds a file for every call, with the base that it belongs to. Over REST only the page of one file says that. */
const NO_BASE = { base: null }
/** Two things that were done one after the other have other numbers and times. Everything else is the same. */
const alike = (value: unknown): unknown => {
  const seen = new Map<string, string>()
  const text = JSON.stringify(value, (_, one: unknown) => (typeof one === 'object' && one !== null && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => seen.get(id) ?? (seen.set(id, `id-${seen.size + 1}`), seen.get(id)!))
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, 'a time').replace(/\bB-\d+\b/g, 'an order').replace(/\bINV-[78]\b/g, 'an invoice').replace(/Left before this: \d+/g, 'Left before this: some').replace(/"(ms|firstPieceMs|firstWordMs|sentMs)":[\d.]+/g, '"$1":0').replace(/"(digest|inputDigest|receipt)":"[^"]+"/g, '"$1":"a digest"')
  return empty(JSON.parse(text))
}
/** In a message of gRPC, a list without anything in it and no list are the same: https://protobuf.dev/programming-guides/field_presence/ */
const empty = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(empty)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, empty(one)] as const).filter(([, one]) => typeof one !== 'object' || one === null || Object.keys(one).length > 0))
}

/** What a person has decided through a program says so, and that is all that is another thing than in the browser: `channel` and `answeredIn`, so often. */
function besidesTheProgram(value: unknown, times: number): unknown {
  let found = 0
  const text = JSON.stringify(value).replaceAll(/"(channel|answeredIn)":"grpc:Portal"/g, (_, name: string) => (found++, `"${name}":null`))
  expect(found).toBe(times)
  return JSON.parse(text)
}

type Compared = [grpc: unknown, rest: unknown]
/** What each call answers, and what its route does to the same. */
const BESIDE: Record<string, () => Promise<Compared>> = {
  'Runs.Start': async () => {
    const more = { input: { order: 'B-0' }, case: undefined }
    return [await client.good('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: order() } }, { who: shop }), await rest(shop, 'POST', '/workflows/returns/runs', { ...more, input: { order: order() } })]
  },
  'Runs.Get': async () => {
    const run = await startOne('tells', { note: 'Ü „so“ 😀 \u200f' })
    await isOver(run)
    return [await client.good('Runs.Get', { area: 'finance', run }, { who: shop }), await rest(shop, 'GET', `/runs/${run}`)]
  },
  'Runs.Wait': async () => {
    const run = await startOne()
    const waited = await client.good('Runs.Wait', { area: 'finance', run }, { who: shop })
    return [waited, await rest(shop, 'GET', `/runs/${run}`)]
  },
  'Runs.List': async () => [await client.good('Runs.List', { area: 'finance', limit: 3, workflow: 'returns' }, { who: shop }), await rest(shop, 'GET', '/runs?limit=3&workflow=returns')],
  'Runs.Follow': async () => {
    const run = await startOne('tells', { note: 'x' })
    await isOver(run)
    const reader = new EventReader(() => program, shop, `${AREA}/runs/${run}/events`)
    await reader.stay()
    const { all } = await client.call('Runs.Follow', { area: 'finance', run }, { who: shop })
    return [all.filter(({ type }) => type !== 'alive'), reader.events.map(({ type, data }) => ({ ...data, type }))]
  },
  'Runs.FollowArea': async () => {
    const { last } = await rest(shop, 'GET', '/events')
    const reader = new EventReader(() => program, shop, `${AREA}/events?after=${last}`)
    void reader.stay()
    const run = await startOne()
    await until('its end is there', () => reader.events.some(({ type, data }) => type === 'run.done' && data.run === run))
    reader.close()
    const { all } = await client.call('Runs.FollowArea', { area: 'finance', after: last }, { who: shop, onEach: ({ type, run: of }) => !(type === 'run.done' && of === run) })
    return [all.filter(({ type }) => type !== 'alive'), reader.events.map(({ id, type, data }) => ({ ...data, type, place: id }))]
  },
  'Runs.Stop': async () => {
    const [one, other] = [await startOne('asks'), await startOne('asks')]
    const words = { form: 'end', reason: 'Nobody wants it any more' }
    return [await client.good('Runs.Stop', { area: 'finance', run: one, ...words }, { who: shop }), await rest(shop, 'POST', '/stops', { covers: 'run', id: other, ...words })]
  },
  'Runs.GiveFile': async () => {
    const bytes = Buffer.from('%PDF-1.7\nmade up\n%%EOF\n')
    return [await client.good('Runs.GiveFile', { area: 'finance', name: 'Beleg „ä“.pdf', size: bytes.length, data: bytes }, { who: shop }), { ...(await rest(shop, 'POST', `/files?${new URLSearchParams({ name: 'Beleg „ä“.pdf' })}`, new Blob([bytes], { type: 'application/octet-stream' }))), ...NO_BASE }]
  },
  'Runs.GetFile': async () => {
    const { id } = await rest(shop, 'POST', '/files?name=a.pdf', new Blob([Buffer.from('%PDF-1.7\nx\n%%EOF\n')], { type: 'application/octet-stream' }))
    return [await client.good('Runs.GetFile', { area: 'finance', file: id }, { who: shop }), await rest(shop, 'GET', `/files/${id}`)]
  },
  'Runs.Files': async () => {
    const { id } = await rest(shop, 'POST', '/files?name=a.pdf', new Blob([Buffer.from('%PDF-1.7\ny\n%%EOF\n')], { type: 'application/octet-stream' }))
    const run = await startOne('claims', { paper: id })
    await isOver(run)
    const { files, ...more } = await rest(shop, 'GET', `/runs/${run}/files`)
    return [await client.good('Runs.Files', { area: 'finance', run }, { who: shop }), { ...more, files: files.map((one: object) => ({ ...one, ...NO_BASE })) }]
  },
  'Runs.TakeFile': async () => {
    const { id } = await rest(shop, 'POST', '/files?name=a.pdf', new Blob([Buffer.from(`%PDF-1.7\n${'z'.repeat(700_000)}\n%%EOF\n`)], { type: 'application/octet-stream' }))
    const { all } = await client.call('Runs.TakeFile', { area: 'finance', file: id }, { who: shop })
    const there = await fetch(`${program.url}${AREA}/files/${id}/content`, { headers: shop.headers })
    return [Buffer.concat(all.map(({ data }) => data as Buffer)).toString('base64'), Buffer.from(await there.arrayBuffer()).toString('base64')]
  },
  'Decisions.List': async () => {
    const run = await startOne('asks')
    await questionOf(run)
    return [await client.good('Decisions.List', { area: 'finance', kind: 'question' }, { who: lena.token }), await rest(lena.browser, 'GET', '/inbox?kind=question')]
  },
  'Decisions.GetQuestion': async () => {
    const question = await questionOf(await startOne('asks'))
    return [await client.good('Decisions.GetQuestion', { area: 'finance', question }, { who: lena.token }), await rest(lena.browser, 'GET', `/questions/${question}`)]
  },
  'Decisions.Answer': async () => {
    const [one, other] = [await questionOf(await startOne('asks')), await questionOf(await startOne('asks'))]
    const answer = { note: 'Kaputt „x“ 😀' }
    return [await client.good('Decisions.Answer', { area: 'finance', question: one, answer }, { who: lena.token }), await rest(lena.browser, 'POST', `/questions/${other}/answer`, { answer })]
  },
  'Decisions.GiveFile': async () => {
    const question = await askQuestion(program, { role: 'finance-lead' })
    const bytes = Buffer.from('%PDF-1.7\nletter\n%%EOF\n')
    const about = { field: 'letter', name: 'letter „ä“.pdf', type: 'application/pdf' }
    return [await client.good('Decisions.GiveFile', { area: 'finance', question, ...about }, { who: lena.token }, [{ data: bytes.subarray(0, 9) }, { data: bytes.subarray(9) }]),
      await rest(lena.browser, 'POST', `/questions/${question}/files?${new URLSearchParams(about)}`, new Blob([bytes], { type: 'application/octet-stream' }))]
  },
  'Decisions.GetApproval': async () => {
    const { approval } = await asksForRefund('INV-1')
    return [await client.good('Decisions.GetApproval', { area: 'finance', approval }, { who: lena.token }), await rest(lena.browser, 'GET', `/approvals/${approval}`)]
  },
  'Decisions.Decide': async () => {
    const [one, other] = [await asksForRefund('INV-1'), await asksForRefund('INV-1')]
    const decision = { answer: 'no', reason: 'It was paid back already' }
    return [await client.good('Decisions.Decide', { area: 'finance', approval: one.approval, ...decision }, { who: lena.token }), await rest(lena.browser, 'POST', `/approvals/${other.approval}/decide`, decision)]
  },
  'Conversations.Talk': async () => {
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'INV-1 is paid [source 1]. „Ü“ 😀')
    const { all } = await client.call('Conversations.Talk', { area: 'finance', ...HELPER, text: 'Is INV-1 paid?' }, { who: mia.token })
    const said = await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text: 'Is INV-1 paid?' })
    const reader = new EventReader(() => program, mia.browser, `${AREA}/conversations/${said.conversation}/events`)
    void reader.stay()
    await until('it has answered', () => reader.events.some(({ type }) => type === 'turn.ended'))
    reader.close()
    // the pieces of a text are as long as they come
    const whole = (parts: Json[]): Json[] => {
      const texts = parts.filter(({ type }) => type === 'text')
      return [...parts.filter(({ type }) => type !== 'text' && type !== 'alive' && type !== 'conversation'), { ...texts[0], number: 0, text: texts.map(({ text }) => text).join('') }].map((one) => ({ ...one, number: 0 }))
    }
    expect(all[0]).toMatchObject({ type: 'conversation', turn: 1, isNew: true, conversation: expect.any(String), run: expect.any(String) })
    return [whole(all), whole(reader.events.map(({ type, data }) => ({ ...data, type })))]
  },
  'Conversations.Get': async () => {
    const { conversation } = await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text: 'Good morning' })
    await until('it has answered', async () => (await rest(mia.browser, 'GET', `/conversations/${conversation}`)).answering !== true)
    await Bun.sleep(300)
    return [await client.good('Conversations.Get', { area: 'finance', conversation }, { who: mia.token }), await rest(mia.browser, 'GET', `/conversations/${conversation}`)]
  },
  'Conversations.Stop': async () => {
    world.script = () => ({ pieces: ['One ', 'two ', 'three ', () => Bun.sleep(3_000), 'four'] })
    const begun = async () => (await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text: 'Count' })) as { conversation: string; turn: number }
    const [one, other] = [await begun(), await begun()]
    await Bun.sleep(300)
    return [await client.good('Conversations.Stop', { area: 'finance', ...one, run: undefined, isNew: undefined }, { who: mia.token }), await rest(mia.browser, 'POST', `/conversations/${other.conversation}/stop`, { turn: other.turn })]
  },
  'Conversations.End': async () => {
    world.script = () => 'Good morning.'
    const begun = async () => (await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text: 'Good morning' })).conversation as string
    const [one, other] = [await begun(), await begun()]
    await Bun.sleep(500)
    return [await client.good('Conversations.End', { area: 'finance', conversation: one }, { who: mia.token }), await rest(mia.browser, 'POST', `/conversations/${other}/end`, {})]
  },
  'Knowledge.List': async () => [await client.good('Knowledge.List', { area: 'finance' }, { who: shop }), await rest(shop, 'GET', '/knowledge-bases')],
  'Knowledge.Search': async () => [await client.good('Knowledge.Search', { area: 'finance', base: 'rules', question: 'How much for a lamp?' }, { who: shop }), await rest(shop, 'POST', '/knowledge-bases/rules/search', { question: 'How much for a lamp?' })],
  'Knowledge.SearchGroup': async () => {
    const asked = { in: { bases: ['rules', 'prices'] }, question: 'How much for a lamp?' }
    return [await client.good('Knowledge.SearchGroup', { area: 'finance', ...asked }, { who: shop }), await rest(shop, 'POST', '/knowledge-groups/search', asked)]
  },
}
const questionOf = async (run: string, who = lena): Promise<string> => {
  let id = ''
  await until('somebody is asked', async () => (id = (await rest(who.browser, 'GET', '/inbox')).entries.find((one: Json) => one.run === run)?.id ?? '') !== '')
  return id
}
/** The agent of the help desk wants to pay an invoice back, and that waits for a person. */
async function asksForRefund(invoice: string): Promise<{ approval: string; conversation: string }> {
  world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: invoice } } : answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: invoice, amount: '20.00' } } : 'It is done.')
  const { conversation, run } = await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text: `Please pay ${invoice} back.` })
  return { approval: await questionOf(run as string), conversation: conversation as string }
}

describe('what a call answers is what its route answers, field by field', () => {
  test('every call is here', () => expect(Object.keys(BESIDE).sort()).toEqual(CALLS.map((one) => `${one.service}.${one.name}`).sort()))
  for (const [name, compare] of Object.entries(BESIDE)) test(name, async () => {
    const [over, there] = await compare()
    // with "budgets" the route says that a run waits for none. In a message, that is the same as nothing said about it
    if (name === 'Runs.Get' || name === 'Runs.Wait') expect(there).toMatchObject(ALL_ON ? { budget: null } : {})
    if ((there as Json).budget === null) delete (there as Json).budget
    expect(alike(besidesTheProgram(over, ['Decisions.Answer', 'Decisions.Decide'].includes(name) ? 1 : 0))).toEqual(alike(there))
  })
})

/** Who calls, over REST and over gRPC. */
const callers = async (): Promise<Record<string, [rest: TestCaller, grpc: TestCaller]>> => {
  const same = (one: TestCaller): [TestCaller, TestCaller] => [one, one]
  const nobodyHere = await both('Bo')
  return {
    'without a sign-in': same(NOBODY), 'with a key that is wrong': same({ id: '', headers: { authorization: 'Bearer nxr_wrong' } }),
    'a key that has ended': same(await addKey(program, 'finance', 'operator', { endsAt: new Date(Date.now() - 1_000) })),
    'a key of another area': same(await addKey(program, 'sales', 'administrator')),
    'a key that only reads': same(await addKey(program, 'finance', 'auditor')), 'an operator': same(shop), 'a builder': same(await addKey(program, 'finance', 'builder')),
    'an employee': [mia.browser, mia.token], 'a finance lead': [lena.browser, lena.token], 'a person without a role': [nobodyHere.browser, nobodyHere.token],
  }
}
/** To things that are not there: whoever may not even ask hears that first. */
const NONE = '01a2ca0a-a0eb-7310-82d2-d3ca60752453'
const TO_NOTHING: Record<string, { rest: [method: string, path: string, body?: unknown]; grpc: Json }> = {
  'Runs.Start': { rest: ['POST', '/workflows/nothing/runs', { input: {} }], grpc: { workflow: 'nothing', input: {} } },
  'Runs.Get': { rest: ['GET', `/runs/${NONE}`], grpc: { run: NONE } },
  'Runs.Wait': { rest: ['GET', `/runs/${NONE}`], grpc: { run: NONE } },
  'Runs.List': { rest: ['GET', '/runs?limit=1'], grpc: { limit: 1 } },
  'Runs.Follow': { rest: ['GET', `/runs/${NONE}/events`], grpc: { run: NONE } },
  'Runs.FollowArea': { rest: ['GET', '/events?after=nothing'], grpc: { after: 'nothing' } },
  'Runs.Stop': { rest: ['POST', '/stops', { covers: 'run', id: NONE, form: 'end', reason: 'x' }], grpc: { run: NONE, form: 'end', reason: 'x' } },
  'Runs.GiveFile': { rest: ['POST', '/files?name=a.pdf&size=0', new Blob([], { type: 'application/octet-stream' })], grpc: { name: 'a.pdf', size: 0 } },
  'Runs.GetFile': { rest: ['GET', `/files/file-${NONE}`], grpc: { file: `file-${NONE}` } },
  'Runs.Files': { rest: ['GET', `/runs/${NONE}/files`], grpc: { run: NONE } },
  'Runs.TakeFile': { rest: ['GET', `/files/file-${NONE}/content`], grpc: { file: `file-${NONE}` } },
  'Decisions.List': { rest: ['GET', '/inbox'], grpc: {} },
  'Decisions.GetQuestion': { rest: ['GET', `/questions/${NONE}`], grpc: { question: NONE } },
  'Decisions.Answer': { rest: ['POST', `/questions/${NONE}/answer`, { answer: {} }], grpc: { question: NONE, answer: {} } },
  'Decisions.GiveFile': { rest: ['POST', `/questions/${NONE}/files?field=a&name=a.pdf`, new Blob(['x'], { type: 'application/octet-stream' })], grpc: { question: NONE, field: 'a', name: 'a.pdf', data: Buffer.from('x') } },
  'Decisions.GetApproval': { rest: ['GET', `/approvals/${NONE}`], grpc: { approval: NONE } },
  'Decisions.Decide': { rest: ['POST', `/approvals/${NONE}/decide`, { answer: 'yes' }], grpc: { approval: NONE, answer: 'yes' } },
  'Conversations.Talk': { rest: ['POST', '/conversations', { package: 'nothing', agent: 'nobody', text: 'x' }], grpc: { package: 'nothing', agent: 'nobody', text: 'x' } },
  'Conversations.Get': { rest: ['GET', `/conversations/${NONE}`], grpc: { conversation: NONE } },
  'Conversations.Stop': { rest: ['POST', `/conversations/${NONE}/stop`, { turn: 1 }], grpc: { conversation: NONE, turn: 1 } },
  'Conversations.End': { rest: ['POST', `/conversations/${NONE}/end`, {}], grpc: { conversation: NONE } },
  'Knowledge.List': { rest: ['GET', '/knowledge-bases'], grpc: {} },
  'Knowledge.Search': { rest: ['POST', '/knowledge-bases/nothing/search', { question: 'x' }], grpc: { base: 'nothing', question: 'x' } },
  'Knowledge.SearchGroup': { rest: ['POST', '/knowledge-groups/search', { in: { bases: ['nothing'] }, question: 'x' }], grpc: { in: { bases: ['nothing'] }, question: 'x' } },
}

describe('both say no to the same people, with the same code and the same words', () => {
  let all: Awaited<ReturnType<typeof callers>>
  beforeAll(async () => void (all = await callers()))
  test('every call is here', () => expect(Object.keys(TO_NOTHING).sort()).toEqual(CALLS.map((one) => `${one.service}.${one.name}`).sort()))
  for (const [name, { rest: [method, path, body], grpc: request }] of Object.entries(TO_NOTHING)) test(name, async () => {
    // over gRPC there can be a sentence more, for whoever writes the settings
    const said: Record<string, [grpc: unknown, rest: unknown]> = {}
    for (const area of ['finance', 'nowhere']) for (const [who, [restCaller, grpcCaller]] of Object.entries(all)) {
      const there = await call(program, restCaller, method, `/api/v1/areas/${area}${path}`, body)
      const { code, words, trailers } = await client.call(name, { area, ...request }, { who: grpcCaller, ms: 3_000, onEach: () => false })
      const error = there.body?.error as { code: HttpErrorCode; message: string; reason?: string } | undefined
      said[`${who}, ${area}`] = [
        code === status.OK || code === status.CANCELLED ? 'good' : [status[code], trailers['nexgile-code'], trailers['nexgile-reason'] ?? null, error && words.startsWith(error.message) ? error.message : words],
        error ? [status[STATUS[error.code]], error.code, error.reason ?? null, error.message] : 'good',
      ]
    }
    expect(Object.fromEntries(Object.entries(said).map(([who, [over]]) => [who, over]))).toEqual(Object.fromEntries(Object.entries(said).map(([who, [, there]]) => [who, there])))
  })
})

test('a refund that a person approves goes the same way over both, and leaves the same record in the run and in the area', async () => {
  const eventsOfArea = async (): Promise<Json[]> => (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).map(({ type, actor, details }) => ({ type, actor, details }))
  const records: Json[] = []
  // one for each: what was paid back already is not paid back again, whoever asks for it
  const INVOICES = { rest: 'INV-7', grpc: 'INV-8' }
  for (const invoiceId of Object.values(INVOICES)) world.invoices.set(invoiceId, { ...world.invoices.get('INV-1')!, invoiceId })
  for (const way of ['rest', 'grpc'] as const) {
    world.refunds.length = 0
    const invoiceId = INVOICES[way]
    const before = (await eventsOfArea()).length
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId } } : answers.length === 1 ? { tool: 'book-refund', input: { invoiceId, amount: '20.00' } } : 'It is booked.')
    const text = `Please pay ${invoiceId} back.`
    let run = ''
    if (way === 'rest') {
      run = (await rest(mia.browser, 'POST', '/conversations', { ...HELPER, text })).run as string
      const approval = await questionOf(run, mia)
      expect(world.refunds).toEqual([])
      await rest(mia.browser, 'POST', `/approvals/${approval}/decide`, { answer: 'yes', reason: 'It is broken' })
      await isOver(run)
    } else {
      const talk = client.call('Conversations.Talk', { area: 'finance', ...HELPER, text }, { who: mia.token, onEach: (part) => void (run ||= (part.run as string | undefined) ?? '') })
      await until('it has begun', () => run !== '')
      const approval = await questionOf(run, mia)
      expect(world.refunds).toEqual([])
      await client.good('Decisions.Decide', { area: 'finance', approval, answer: 'yes', reason: 'It is broken' }, { who: mia.token })
      const { code, all } = await talk
      expect([code, all.at(-1)]).toEqual([status.OK, expect.objectContaining({ type: 'turn.ended', state: 'answered' })])
      expect((await client.good('Runs.Wait', { area: 'finance', run }, { who: shop })).state).toBe('done')
    }
    expect(world.refunds).toMatchObject([{ invoiceId, amount: '20.00' }])
    const { events } = await rest(shop, 'GET', `/runs/${run}/events`)
    records.push({ events, area: (await eventsOfArea()).slice(0, (await eventsOfArea()).length - before) })
  }
  expect(alike(besidesTheProgram(records[1], 1))).toEqual(alike(records[0]))
})
