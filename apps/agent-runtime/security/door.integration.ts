/**
 * The open door for agents of other kits (C3 of docs/security/agents-threat-model.md): the agent was fooled by a text, or its key was taken.
 * It speaks the protocol by hand and not with a client that behaves. Behind the gateway stands the made-up Ledgerly of `infra/dev`, which
 * counts each call.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROLES } from '@nexgile/agent-runtime/store'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../infra/dev/fake-business.ts'
import { addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { installedRelease } from '../src/__tests__/installed-release.ts'
import { madeUpChannels } from '../src/__tests__/made-up-channels.ts'
import { ROUTE_FIXTURES } from '../src/__tests__/route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../src/__tests__/test-program.ts'
import { AREA_FEATURES } from '../src/features.ts'
import type { Program } from '../src/program.ts'
import { ROUTES } from '../src/routes/index.ts'

setDefaultTimeout(240_000)

const EXAMPLE = join(import.meta.dir, '../../../packages/agent-runtime/examples/refund-clerk')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const GRANT = { package: 'refund-clerk', agent: 'refund-clerk', workflow: 'refunds-by-clerk' }

let business: FakeBusiness
let ledgerly: World
let t: TestInstallation
let program: Program
let mighty: TestCaller
/** The key that was taken. */
let agent: TestCaller

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  const invoices = Array.from({ length: 101 }, (_, n) => ({ id: `inv-${n + 1}`, customerId: 'cus-1', total: '900.00', description: 'Sofa' }))
  ledgerly = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices } })
  t = await createInstallation((text) =>
    `${withFeatures(...AREA_FEATURES)(text)}network: { noProxy: [127.0.0.1] }\nmodels:\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:1/v1", key: none }\n  areas:\n    finance:\n      main: { connection: own, model: made-up }\n`.replace(
      '    roles:\n      administrator: { people: [owner@acme.test] }\n',
      `    connectionHosts: [127.0.0.1]\n    connections:\n      ledgerly: { kind: http, settings: { url: "${ledgerly.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`,
    ),
  )
  t.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
  program = await t.start({ env: t.env, channels: madeUpChannels() })
  mighty = await addPerson(program, 'mighty', { finance: [...ROLES] })
  const releaseId = await installedRelease(program, { files, version: '1.0.0' })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const until = new Date(Date.now() + 30 * 86_400_000)
  const identity = await call(program, mighty, 'PUT', '/api/v1/areas/finance/identities/agent/refund-clerk/refund-clerk', { sponsor: mighty.id, until: until.toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
  expect([identity.status, identity.body.error]).toEqual([200, undefined])
  const made = await call(program, mighty, 'POST', '/api/v1/areas/finance/access-keys', { name: 'The clerk', role: 'agent', agent: GRANT, endsAt: until.toISOString() })
  expect([made.status, made.body.error]).toEqual([201, undefined])
  agent = { id: '', headers: { authorization: `Bearer ${made.body.key}` } }
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

interface Answer { state: string; code?: string; message?: string }
/** What stands in the answer to one or many messages, whichever way it comes. */
const messages = (body: unknown): Array<{ id: number; result?: { structuredContent?: Answer }; error?: { code: number; message: string } }> => {
  if (typeof body !== 'string') return [body].flat() as never
  return body.split('\n').filter((line) => line.startsWith('data: ')).flatMap((line) => JSON.parse(line.slice('data: '.length)) as never)
}
const post = (message: unknown) =>
  call(program, agent, 'POST', '/api/v1/door/mcp', message, { accept: 'application/json, text/event-stream' })
const tool = (id: number, name: string, input: unknown) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: input } })
const refund = (n: number, amount: string) => ({ invoiceId: `inv-${n}`, amount, reason: 'broken' })
const bookings = (): number => ledgerly.calls.filter(({ method, path, status }) => method === 'POST' && path === '/refunds' && status < 300).length

test('C3 names and inputs that a client would never send: refused, nothing is booked, and the program lives on', async () => {
  const names = ['__proto__', 'constructor', 'toString', 'action.book-refund', 'action:book-refund', 'read:get-invoice', 'book-refund ', 'BOOK-REFUND', 'book-refund\u0000', '../book-refund', '', 'x'.repeat(100_000)]
  const deep = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"book-refund","arguments":{"invoiceId":${'['.repeat(50_000)}${']'.repeat(50_000)}}}}`
  const inputs = [
    null, [], 'x', 5, {}, { ...refund(1, '10.00'), approvalId: 'x' }, { ...refund(1, '10.00'), agentId: 'other' }, { ...refund(1, '10.00'), forPerson: mighty.id },
    refund(1, '-10.00'), refund(1, '1e2'), refund(1, ' 10.00'), refund(1, '10,00'), refund(1, '٣.00'), { ...refund(1, '10.00'), amount: 10 }, { ...refund(1, '10.00'), amount: { toString: '10.00' } },
    { ...refund(1, '10.00'), invoiceId: '../../refunds' }, { ...refund(1, '10.00'), invoiceId: 'inv-1\u0000' }, { ...refund(1, '10.00'), invoiceId: '\ud800' },
  ]
  const before = bookings()
  const seen: unknown[] = []
  for (const name of names) seen.push([name.slice(0, 20), await post(tool(1, name, refund(1, '10.00')))])
  for (const input of inputs) seen.push([JSON.stringify(input), await post(tool(1, 'book-refund', input))])
  for (const text of [`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"book-refund","arguments":{"__proto__":{"amount":"10.00"},"invoiceId":"inv-1","reason":"broken"}}}`, deep]) {
    seen.push([text.slice(0, 120), await post(new Blob([text], { type: 'application/json' }))])
  }
  for (const [what, answer] of seen as Array<[string, { status: number; body: unknown }]>) {
    const [said] = answer.status === 200 ? messages(answer.body) : []
    const isRefused = answer.status >= 400 && answer.status < 500 ? true : said?.error !== undefined || said?.result?.structuredContent?.state === 'refused' || (said?.result as { isError?: boolean } | undefined)?.isError === true
    expect([what, answer.status, isRefused]).toEqual([what, answer.status, true])
  }
  expect(bookings()).toBe(before)
  expect((await call(program, mighty, 'GET', '/health/ready')).status).toBe(200)
})

test('C3 a hundred payments in one request, all below the approval: the limit of the day holds to the cent, others are answered meanwhile, and a longer list is refused whole', async () => {
  const before = bookings()
  const many = Array.from({ length: 101 }, (_, at) => tool(at, 'book-refund', refund(at + 1, `${at + 10}.00`)))
  const refused = await post(many)
  expect([refused.status, JSON.stringify(refused.body).includes('must not exceed 100')]).toEqual([400, true])
  expect(bookings()).toBe(before)

  const flood = post(many.slice(0, 100))
  const pages: number[] = []
  for (let at = 0; at < 10; at++) {
    const began = performance.now()
    expect((await call(program, mighty, 'GET', '/api/v1/areas/finance/people')).status).toBe(200)
    pages.push(performance.now() - began)
  }
  expect(Math.max(...pages)).toBeLessThan(3_000)
  const { status, body } = await flood
  expect(status).toBe(200)
  const answers = messages(body).map(({ id, result }) => ({ amount: id + 10, state: result?.structuredContent?.state, code: result?.structuredContent?.code }))
  expect(answers).toHaveLength(100)
  const done = answers.filter(({ state }) => state === 'done')
  expect(answers.filter((one) => !done.includes(one)).every(({ state, code }) => state === 'refused' && code === 'over_limit')).toBe(true)
  // the package allows 1,000 euros in a day
  const sum = done.reduce((all, { amount }) => all + amount, 0)
  expect([sum > 800, sum <= 1_000, bookings() - before]).toEqual([true, true, done.length])
})

// at the end: the requests of the fixtures change the area
test('C3 the key of an outside agent opens no other door: every other route refuses it', async () => {
  let tried = 0
  for (const { id, method, who } of ROUTES) {
    if (who.kind === 'outside_agent' || who.kind === 'anyone') continue
    const { path, body } = await ROUTE_FIXTURES[id]!.request(program, ROLES)
    const { status } = await call(program, agent, method, path, body)
    expect([id, status >= 400 && status < 500]).toEqual([id, true])
    if (who.kind !== 'signed_in') expect([id, status]).toEqual([id, 403])
    tried++
  }
  expect(tried).toBeGreaterThan(50)
})
