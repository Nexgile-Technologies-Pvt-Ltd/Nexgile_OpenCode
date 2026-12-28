/** Headers of the request that starts a run, for the systems that the run calls (CNX-11). */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { deletePersonalData } from '../../record/index.ts'
import { addRun } from '../../store/index.ts'
import type { StartResult } from '../index.ts'
import { headersOfStart, LONGEST_PASSED_ON } from '../passed-on.ts'
import { BY_SHOP, StartsWorld, type TestArea, workflow } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  area.passesOn = ['X-Acme-Tenant', 'x-request-language']
})

const reasonOf = (result: StartResult): string => (result.kind === 'refused' ? result.reason : `started ${result.isNew ? 'a new run' : 'nothing new'}`)
const headers = (tenant: string, more: Record<string, string> = {}) => new Headers({ 'X-ACME-Tenant': tenant, authorization: 'Bearer made-up', cookie: 'a=b', ...more })

test('only what the area names is taken, whatever else the request has', () => {
  expect(headersOfStart(['X-Acme-Tenant', 'x-acme-tenant', 'x-request-language'], headers('north'))).toEqual({ passOn: { 'x-acme-tenant': 'north' } })
  expect(headersOfStart([], headers('north'))).toEqual({ passOn: {} })
  expect(headersOfStart(['x-acme-tenant'], undefined)).toEqual({ passOn: {} })
  expect(headersOfStart(['x-acme-tenant'], new Map([['x-acme-tenant', '']]))).toEqual({ passOn: {} })
})

test('a line break, a sign that no header holds and a long value are refused, and the value is not repeated', () => {
  for (const value of ['north\r\nauthorization: Bearer stolen', 'north\nx: y', 'north\rx', 'north\u0000', 'nörth', ' north', 'north ', 'no\trth', 'north\u2028x', 'x'.repeat(LONGEST_PASSED_ON + 1)]) {
    const found = headersOfStart(['x-acme-tenant'], new Map([['x-acme-tenant', value]]))
    expect([value, 'wrong' in found && found.wrong.name]).toEqual([value, 'x-acme-tenant'])
    expect(JSON.stringify(found)).not.toMatch(/stolen|n.rth|xxx/)
  }
  expect(headersOfStart(['x-acme-tenant'], new Map([['x-acme-tenant', 'x'.repeat(LONGEST_PASSED_ON)]]))).toHaveProperty('passOn')
})

test('a run keeps them, the engine gets them, also from another program, and the runs inside have them too', async () => {
  await area.activate()
  const runId = await area.started({ order: 'A-1' }, { headers: headers('north') })
  await area.program.keeper.idle()
  expect(area.program.given[0]).toMatchObject({ passOn: { 'x-acme-tenant': 'north' } })
  const run = await area.run(runId)
  expect(run.passOn).toEqual({ 'x-acme-tenant': 'north' })

  await world.sql`update starts set given_at = null where run_id = ${runId}`
  const other = area.newProgram()
  await area.pass(6000, other)
  expect(other.given).toEqual(area.program.given)

  await area.inArea((tx) => addRun(tx, { id: `${runId}/inner`, caseId: run.caseId, releaseId: run.releaseId, package: run.package, workflow: run.workflow, parentRunId: runId, state: 'queued', startedBy: { kind: 'workflow', id: 'returns' }, input: { inline: {} }, at: area.clock.now() }))
  expect((await area.run(`${runId}/inner`)).passOn).toEqual({ 'x-acme-tenant': 'north' })
  // whoever brings none has none, and nothing of it is written
  const plain = await area.run(await area.started({ order: 'A-2' }, { headers: new Headers({ authorization: 'Bearer made-up' }) }))
  expect(plain.passOn).toBeNull()
  expect(JSON.stringify((await world.sql`select passed_on from runs where area_id = ${area.id}`) as unknown)).not.toContain('made-up')
})

test('a wrong one starts nothing, and the operators hear of it without its value', async () => {
  await area.activate()
  expect(reasonOf(await area.start({ order: 'A-1' }, { headers: new Map([['x-acme-tenant', 'north\r\nx-role: admin']]) }))).toBe('header_wrong')
  expect(await area.runs()).toBe(0)
  const [trouble] = await area.troubles()
  expect(trouble).toMatchObject({ code: 'start.refused', about: { reason: 'header_wrong' }, message: expect.stringContaining('x-acme-tenant') })
  expect(String(trouble?.message)).not.toContain('admin')
})

test('what the area hides goes nowhere in a header', async () => {
  await area.activate()
  const result = await area.start({ order: 'A-1' }, { headers: headers('4111 1111 1111 1111') })
  expect(reasonOf(result)).toBe('header_wrong')
  expect([await area.runs(), JSON.stringify(result).includes('4111')]).toEqual([0, false])
  expect((await world.sql`select 1 from hidden_values where area_id = ${area.id}`) as unknown[]).toHaveLength(0)
  area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'refuse' } } }
  expect(reasonOf(await area.start({ order: 'A-1' }, { headers: headers('ada@acme.test') }))).toBe('header_wrong')
})

test('the same request again gives the same run, and one for another tenant is another request', async () => {
  await area.activate()
  const again = (tenant: string) => area.start({ order: 'A-1' }, { idempotencyKey: 'key-1', headers: headers(tenant) })
  expect(reasonOf(await again('north'))).toBe('started a new run')
  expect(reasonOf(await again('north'))).toBe('started nothing new')
  expect(reasonOf(await again('south'))).toBe('other_input')
  // a header that nobody passes on is no part of the request
  expect(reasonOf(await area.start({ order: 'A-1' }, { idempotencyKey: 'key-1', headers: headers('north', { 'x-trace': '2' }) }))).toBe('started nothing new')
  area.passesOn = []
  expect(reasonOf(await area.start({ order: 'A-2' }, { idempotencyKey: 'key-2', headers: headers('north') }))).toBe('started a new run')
  expect(reasonOf(await area.start({ order: 'A-2' }, { idempotencyKey: 'key-2' }))).toBe('started nothing new')
})

test('of an event they come with an access key alone: a signature says nothing about them', async () => {
  await area.activate(workflow({ triggers: `${BY_SHOP}\n  - { id: partner, kind: event, proof: access_key }` }))
  await area.addKey('key-of-olga', 'olga')
  const partner = await area.event({ ...area.signed({ order: 'A-1' }), trigger: 'orders.returns.partner', headers: headers('north'), proof: { kind: 'access_key', keyId: 'key-of-olga', eventId: null } })
  const shop = await area.event({ ...area.signed({ order: 'A-2' }), headers: headers('north') })
  const passed = async (result: typeof shop) => (result.kind === 'started' ? (await area.run(result.runId)).passOn : result)
  expect([await passed(partner), await passed(shop)]).toEqual([{ 'x-acme-tenant': 'north' }, null])
})

test('they go with the personal data of the case', async () => {
  await area.activate()
  const runId = await area.started({ order: 'A-1' }, { headers: headers('Ada Example') })
  await area.end(runId)
  const { caseId } = await area.run(runId)
  await deletePersonalData({ store: world.t.store, clock: area.clock, keys: { current: 'k', keys: new Map([['k', new Uint8Array(32)]]) } }, area.id, caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'Request 1' })
  expect((await area.run(runId)).passOn).toBeNull()
})
