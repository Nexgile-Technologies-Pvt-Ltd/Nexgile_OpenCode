/** What an administrator can choose for a new access key: the functions of the action workers, and the agents of other kits with their workflows. */
import { activateRelease, putConnection, putIdentity } from '@nexgile/agent-runtime/store'
import { LAST_DAY } from '@nexgile/agent-runtime/store/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { KeyChoices } from '../agents/for-keys.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { FILES, shopWorkflow } from './worker-shop.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund-clerk')
const CLERK = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))

let t: TestInstallation
let program: Program
let admin: TestCaller
const choices = async (area = 'finance'): Promise<KeyChoices & { clients: boolean; memory: unknown }> => {
  const { status, body } = await call(program, admin, 'GET', `/api/v1/areas/${area}/access-keys/choices`)
  expect(status).toBe(200)
  return body as KeyChoices & { clients: boolean; memory: unknown }
}
const connection = (name: string, kind: string, settings = {}, area = 'finance'): Promise<void> =>
  program.runtime.store.inArea(area, (tx) => putConnection(tx, { name, kind, settings, by: 'test', at: new Date() }))
const activeIn = async (files: Map<string, Uint8Array>, area = 'finance'): Promise<void> => {
  const releaseId = await installedRelease(program, { files }, area)
  await program.runtime.store.inArea(area, (tx) => activateRelease(tx, { releaseId, instead: null, by: 'test', reason: 'For a test', at: new Date() }))
}
/** An administrator lets one of the package `orders` use a connection of the area in the place of `shop`. */
const mayUse = (kind: 'agent' | 'workflow', id: string, behind: string, name = 'orders'): Promise<boolean> =>
  program.runtime.store.inArea('finance', (tx) => putIdentity(tx, { kind, package: name, id, sponsor: admin.id, until: LAST_DAY, connections: { shop: behind }, by: 'test', at: new Date() }))

/** A release with an agent is active only where its role has a model. Nothing here asks it. */
const WITH_MODEL = `models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "https://models.example.com/v1", key: none }
  areas:
    sales: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`

beforeAll(async () => {
  t = await createInstallation((text) => text + WITH_MODEL)
  program = await t.start({ parts: () => [], connectionsIn: 'database' })
  admin = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
}, 30_000)
afterAll(() => t?.drop())

const BOOKS = [{ package: 'orders', title: 'Book a refund' }]
const OF_SHOP = [
  { name: 'bookRefund', usedBy: BOOKS, secrets: [] },
  { name: 'computeTax', usedBy: [{ package: 'orders', title: 'Compute the tax' }], secrets: [] },
  { name: 'getOrder', usedBy: [{ package: 'orders', title: 'Read an order' }], secrets: [] },
  { name: 'getRefund', usedBy: [{ package: 'orders', title: 'Read the refund of an order' }], secrets: [] },
]

test('an area without workers and without packages offers nothing', async () => {
  await connection('ledgerly', 'http', {}, 'sales')
  expect(await choices('sales')).toEqual({ workers: [], agents: [], clients: false, memory: null })
})

test('a worker is offered what the active packages call through its connection, and what the settings name for it', async () => {
  await connection('ledgerly', 'http')
  await connection('shop', 'worker', { functions: { getOrder: { secrets: ['shop-key'] }, sendLetter: { secrets: ['post-key', 'shop-key'] } } })
  await connection('prices', 'worker')
  const nothingYet = await choices()
  expect(nothingYet.workers).toEqual([
    { connection: 'prices', functions: [] },
    { connection: 'shop', functions: [{ name: 'getOrder', usedBy: [], secrets: ['shop-key'] }, { name: 'sendLetter', usedBy: [], secrets: ['post-key', 'shop-key'] }] },
  ])
  // two workflows with the same step: named once
  const files = packageOf({ ...shopWorkflow('returns', ['read', 'code', 'agent', 'action'], '{ tax: "${steps.tax.output.tax}" }'), ...shopWorkflow('taxes', ['read', 'code'], '{ tax: "${steps.tax.output.tax}" }'), ...FILES })
  // a release that nobody has activated says nothing yet
  await installedRelease(program, { files })
  expect((await choices()).workers).toEqual(nothingYet.workers)
  await activeIn(files)
  const { workers } = await choices()
  expect(workers).toEqual([
    { connection: 'prices', functions: [] },
    { connection: 'shop', functions: [...OF_SHOP.map((one) => (one.name === 'getOrder' ? { ...one, secrets: ['shop-key'] } : one)), { name: 'sendLetter', usedBy: [], secrets: ['post-key', 'shop-key'] }] },
  ])
  expect(JSON.stringify(workers)).not.toContain('ledgerly')
})

test('when an administrator put another connection behind the name of the package, the functions stand there', async () => {
  await connection('shop', 'worker')
  await connection('shop-eu', 'worker')
  await mayUse('workflow', 'returns', 'shop-eu')
  const of = async (name: string) => (await choices()).workers.find((one) => one.connection === name)!.functions
  expect([await of('shop'), await of('shop-eu')]).toEqual([[], OF_SHOP])
  // some of the package work with the one, and some with the other
  await mayUse('agent', 'clerk', 'shop')
  expect([await of('shop'), await of('shop-eu')]).toEqual([OF_SHOP, OF_SHOP])
  // a system that is no worker has no functions for a key
  await mayUse('agent', 'clerk', 'ledgerly')
  expect([await of('shop'), await of('shop-eu')]).toEqual([[], OF_SHOP])
  // what somebody said for another package counts there alone
  await mayUse('agent', 'clerk', 'prices', 'taxes')
  expect([await of('prices'), await of('shop-eu')]).toEqual([[], OF_SHOP])
})

test('what only an older release has is not offered, also while one of its runs goes on', async () => {
  await connection('shop', 'worker', {}, 'sales')
  await activate(program, { ...shopWorkflow('returns', ['read', 'code', 'agent'], '{ tax: "${steps.tax.output.tax}" }'), ...FILES }, 'sales')
  const namesOf = async () => {
    const { workers, agents } = await choices('sales')
    return [workers.map(({ functions }) => functions.map(({ name }) => name)), agents.map(({ agent }) => agent)]
  }
  expect(await namesOf()).toEqual([[['bookRefund', 'computeTax', 'getOrder', 'getRefund']], ['clerk']])
  const run = await program.runtime.starts.start({ areaId: 'sales', workflow: 'returns', input: { order: 'A-1' }, by: { kind: 'person', id: admin.id } })
  expect(run).toMatchObject({ kind: 'started', isNew: true })
  // the agent is still in the package, and no workflow has it any more
  await activate(program, { ...shopWorkflow('returns', ['read'], '{ amount: "${steps.order.output.amount}" }'), ...FILES }, 'sales')
  expect((await program.runtime.releases.inUse('sales')).length).toBe(2)
  expect(await namesOf()).toEqual([[['bookRefund', 'getOrder', 'getRefund']], []])
})

test('the agents of the active packages, each with the workflows in which it works', async () => {
  await activeIn(CLERK)
  expect((await choices()).agents).toEqual([
    { package: 'orders', packageTitle: 'Orders', agent: 'clerk', title: 'Writes the reason', workflows: [{ id: 'returns', title: 'Take back an order' }], forPerson: [] },
    { package: 'refund-clerk', packageTitle: expect.any(String), agent: 'refund-clerk', title: expect.any(String), workflows: [{ id: 'refunds-by-clerk', title: expect.any(String) }], forPerson: [] },
  ])
  // the Runtime takes a key for what it has offered. That such a key opens the door is a test of the Console (keys.e2e.ts)
  const { package: name, agent, workflows } = (await choices()).agents[1]!
  const made = await call(program, admin, 'POST', '/api/v1/areas/finance/access-keys', { name: 'The clerk', role: 'agent', agent: { package: name, agent, workflow: workflows[0]!.id }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  expect(made.status).toBe(201)
})

test('the tools of an agent that need a person are named, and the door does not give them (#1607)', async () => {
  const files = new Map(CLERK)
  const path = 'ontology/actions/book-refund.yaml'
  const text = new TextDecoder().decode(files.get(path))
  const forEach = text.replace(/for: agent/, 'for: person')
  expect(forEach).not.toBe(text)
  files.set(path, new TextEncoder().encode(forEach))
  await activeIn(files, 'sales')
  const clerk = (await choices('sales')).agents.find(({ agent }) => agent === 'refund-clerk')!
  expect(clerk.forPerson).toEqual([{ kind: 'action', id: 'book-refund', title: expect.any(String) }])
})
