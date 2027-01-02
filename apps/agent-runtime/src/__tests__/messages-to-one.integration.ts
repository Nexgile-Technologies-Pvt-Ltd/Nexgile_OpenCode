/**
 * Seven agents write to the same customer on one day (docs/agents/messages-to-one.md), in the real program: packages that know nothing of each other, the rule of the
 * organisation and of an area, the person who is asked, and a program that is started again in between.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { putConnection } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, type PostOffice, postOffice } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREAS = ['finance', 'sales'] as const
let t: TestInstallation
let program: Program
let office: PostOffice
let admin: TestCaller
/** What a check has asked, operators decide. Whoever has started the run does not. */
let otto: TestCaller
/** An address that no other test has. */
let eva: string
let count = 0
let number = 0

async function begin(): Promise<void> {
  program = await t.start({ connectionsIn: 'database' })
  const { store, clock, connectors } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? office.connector : of(area, name))
  for (const area of AREAS) await store.inArea(area, (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
}

/** A workflow that sends one message, and asks nobody. */
const { 'agents/writer.yaml': _, 'models.yaml': __, ...OTHERS } = LETTER_FILES
const SENDS: Record<string, string> = {
  ...OTHERS,
  'workflows/reply.yaml': `id: reply
title: Tell a customer
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: reply-by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, to: { type: string, maxLength: 200 }, from: { type: string, maxLength: 200 } }, required: [number, to] }
steps:
  - { id: send, title: Send it, kind: action, action: send-letter, with: { number: "\${input.number}", to: "\${input.to}", address: "-", text: "There is news about your order." }, on_failure: stop }
deadline: 2d
`,
  'ontology/actions/send-letter.yaml': LETTER_FILES['ontology/actions/send-letter.yaml']!.replace(/^approval: .*$/m, 'approval: { when: never, reason: It moves no money. }'),
  'tests/comes-back.yaml': LETTER_FILES['tests/comes-back.yaml']!.replace('letter: Hello', 'to: eva@weber.test'),
}
async function works(area: string, name: string): Promise<void> {
  await activate(program, SENDS, area, name)
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.runtime.identities.put(area, { kind: 'workflow', package: name, id: 'reply', sponsor: admin.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: admin.id })
}

beforeAll(async () => {
  // `sales` has no part that holds the rule
  t = await createInstallation((text) => withFeatures('organization_rules', 'settings')(text).replace(/(^ {2}sales:[\s\S]*?)features: \[organization_rules, settings\]/m, '$1features: [settings]'))
  office = postOffice()
  await begin()
  admin = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'], sales: ['administrator', 'operator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  for (const name of ['orders', 'bills']) await works('finance', name)
  await works('sales', 'orders')
}, 120_000)
afterAll(() => t?.drop())
beforeEach(() => void (eva = `eva${++count}@weber.test`))

const ask = (method: string, path: string, body?: unknown, area = 'finance') => call(program, admin, method, `/api/v1/areas/${area}${path}`, body)
const takes = async (rules: OrganizationRules): Promise<void> => {
  const file = await rulesFile(RELEASE_KEY.signer, ++number, rules)
  expect(await ask('POST', '/organization-rules/versions', new Blob([file as never], { type: 'application/json' }))).toMatchObject({ status: 200 })
}
let letters = 0
/** Starts a run that sends one message. How it ended, or what it waits for. */
async function sends(name = 'orders', { area = 'finance', ...input }: { area?: string; to?: string; from?: string } = {}): Promise<{ run: string; letter: string; state: string; approval: string | null; code: string | null }> {
  const letter = `N-${++letters}`
  const { status, body } = await ask('POST', '/workflows/reply/runs', { package: name, input: { number: letter, to: eva, ...input } }, area)
  expect({ status, body }).toMatchObject({ status: 201 })
  let found: any
  await until('it is over, or waits for a person', async () => {
    found = (await ask('GET', `/runs/${body.runId}`, undefined, area)).body
    return ['done', 'failed', 'overdue', 'canceled'].includes(found.state) || found.waitsFor?.length > 0
  })
  return { run: body.runId, letter, state: found.state, approval: found.waitsFor?.[0]?.id ?? null, code: found.error?.code ?? null }
}
const ends = async (run: string): Promise<string> => {
  let state = ''
  await until('the run is over', async () => ['done', 'failed', 'overdue', 'canceled'].includes((state = (await ask('GET', `/runs/${run}`)).body.state)))
  return state
}

test('the organisation allows two: two packages send one each, the third waits for an operator, also after the program was started again', async () => {
  await takes({ content: { messagesToOne: { most: 2 } } })
  expect([(await sends('orders')).state, (await sends('bills')).state]).toEqual(['done', 'done'])
  const third = await sends('orders')
  expect(office.sent.has(third.letter)).toBe(false)
  const { body: approval } = await ask('GET', `/approvals/${third.approval}`)
  expect(approval).toMatchObject({ state: 'open', askedBy: 'many-messages', role: 'operator', you: { may: false, why: 'own' } })
  expect(approval.checks).toMatchObject([{ name: 'many messages', reason: 'Somebody who gets this has had 2 messages from agents within 24 hours (bills: 1, orders: 1). From no. 3 on, a person decides.' }])
  expect(JSON.stringify(approval.checks)).not.toContain('weber')

  await program.stop()
  await begin()
  expect((await call(program, otto, 'POST', `/api/v1/areas/finance/approvals/${third.approval}/decide`, { answer: 'yes' })).body).toMatchObject({ approval: { state: 'given' } })
  expect([await ends(third.run), office.sent.get(third.letter)?.to]).toEqual(['done', eva])
  expect((await sends('bills')).approval).not.toBeNull()
  // somebody else is not concerned
  expect((await sends('bills', { to: `other-${eva}` })).state).toBe('done')
})

test('ten runs at the same moment: two messages go out, and not one more', async () => {
  await takes({ content: { messagesToOne: { most: 2, over: 'refuse' } } })
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => sends(i % 2 === 0 ? 'orders' : 'bills')))
  expect(all.map(({ state }) => state).sort()).toEqual([...Array(2).fill('done'), ...Array(8).fill('failed')])
  const no = all.find(({ state }) => state === 'failed')!
  expect(no.code).toBe('many_messages')
  const { events } = (await ask('GET', `/runs/${no.run}/events?limit=100`)).body
  expect(JSON.stringify(events)).toMatch(/Somebody who would get this has had 2 messages from agents within 24 hours \((bills|orders): \d(, (bills|orders): 1)?\)\. No\. 3 does not go out\./)
  expect(all.filter(({ letter }) => office.sent.has(letter))).toHaveLength(2)
})

test('the first answer to a customer who has written goes out, and the next message to them does not', async () => {
  await takes({ content: { messagesToOne: { most: 1, over: 'refuse' } } })
  expect((await sends('orders')).state).toBe('done')
  expect((await sends('bills', { from: eva })).state).toBe('done')
  expect((await sends('bills')).state).toBe('failed')
  // and a letter of their own is one answer, whoever sends it
  expect((await sends('bills', { from: `other-${eva}` })).state).toBe('failed')
})

test('an area without the part sends as before, and its page does not say that anybody counts', async () => {
  await takes({ content: { messagesToOne: { most: 1, except: ['Example.com'] } } })
  expect((await ask('GET', '/organization-rules')).body.notHeld).toEqual([])
  expect((await ask('GET', '/organization-rules', undefined, 'sales')).status).toBe(404)
  for (let n = 0; n < 3; n++) expect((await sends('orders', { area: 'sales' })).state).toBe('done')
  const content = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}`)).body.content
  const finance = await content('finance')
  expect([finance.messagesToOne, finance.organization.from]).toEqual([{ most: 1, over: 'ask', except: ['example.com'] }, ['messagesToOne']])
  expect((await content('sales')).messagesToOne).toBeNull()
})

test('an area writes its own on its page: the stricter of both holds, and a looser one needs a second person', async () => {
  await takes({ content: { messagesToOne: { most: 2, over: 'ask', except: ['weber.test'] } } })
  const put = async (area: string, messagesToOne: unknown) => {
    const { value, change } = (await ask('GET', '/settings', undefined, area)).body.settings.find(({ name }: { name: string }) => name === 'content')
    return ask('PUT', '/settings/content', { value: { ...value, messagesToOne }, replaces: change?.number ?? null, reason: 'They complain about it' }, area)
  }
  expect((await put('sales', {})).body).toMatchObject({ error: { reason: 'not_usable', fields: [{ field: 'value.messagesToOne', message: expect.stringContaining('"organization_rules"') }] } })
  expect((await put('finance', { except: ['nobody'] })).status).toBe(400)
  // the organisation leaves weber.test out, and the area does not
  expect((await put('finance', { most: 1, over: 'refuse' })).status).toBe(200)
  expect([(await sends('orders')).state, (await sends('bills')).state]).toEqual(['done', 'failed'])
  // one that lets more through changes nothing at once
  const looser = await put('finance', { most: 9 })
  expect([looser.body.state, (await sends('bills')).state]).toEqual(['waits', 'failed'])
})
