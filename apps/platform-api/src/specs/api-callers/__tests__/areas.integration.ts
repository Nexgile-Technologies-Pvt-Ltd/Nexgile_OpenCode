/**
 * IMP-4 for people from outside (docs/specs/areas.md, docs/specs/guests.md): somebody with a role on a part of a project, and a
 * guest. They read a contract that is theirs, and are told nothing of who calls its API: the callers are of the whole project.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ApiCallers, ContractComparisonResult, SpecApprovals } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { areaWorld, type AreaWorld } from '../../areas/__tests__/world.ts'
import { shopApi } from './world.ts'

setDefaultTimeout(60_000)

const CALLER = 'Partner Portal'
let s: AreaWorld
let gina: Person
let specId: string
let before: string
let id: string
const make = async (spec: string, text: string) => {
  const res = await s.w.call(s.P.lead, 'POST', s.org(`/specs/${spec}/contracts`), { name: 'orders.openapi.yaml', text })
  expect(res.status).toBe(201)
  return (res.body as { id: string }).id
}
const plan = { version: '3.0', due: '2030-01-01', told: [CALLER], changeIds: [] }

beforeAll(async () => {
  s = await areaWorld()
  // the API that Shipping describes: a spec of it had the design approved, and the next one takes a field away
  before = s.both.specId
  specId = s.shipping.specId
  const first = await make(before, shopApi())
  id = await make(specId, shopApi({ without: ['total'] }))
  expect((await s.w.call(s.P.lead, 'POST', s.org(`/contracts/${first}/callers/by-hand`), { name: CALLER, contact: 'partners@shop.test', routes: ['GET /orders/{orderId}'] })).status).toBe(201)
  gina = await s.w.signIn(`gina-${crypto.randomUUID().slice(0, 8)}@client.test`)
  // everything of Shipping, and the spec to approve beside it
  const invited = await s.w.call(s.P.lead, 'POST', s.of('/guests'), { email: gina.email, role: 'commenter', documentIds: [s.features.shipping], withArea: true })
  const { acceptUrl } = invited.body as { acceptUrl: string }
  expect((await s.w.call(gina, 'POST', '/api/v1/guest-invitations/accept', { token: new URL(acceptUrl).hash.replace('#token=', '') })).status).toBe(200)
  expect((await s.w.call(s.P.lead, 'POST', s.of('/guests'), { email: gina.email, role: 'approver', specId })).status).toBe(201)
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

test('they read the contract, and every route about its callers and changes is not found for them', async () => {
  expect(ApiCallers.parse((await s.w.call(s.P.lead, 'GET', s.org(`/contracts/${id}/callers`))).body).byHand.map((c) => c.name)).toEqual([CALLER])
  expect((await s.w.call(s.P.sue, 'GET', s.org(`/documents/${id}`))).status).toBe(200)
  for (const who of [s.P.sue, s.P.vic, gina]) {
    const tried = [
      await s.w.call(who, 'GET', s.org(`/contracts/${id}/compare?base=last`)),
      await s.w.call(who, 'GET', s.org(`/contracts/${id}/callers`)),
      await s.w.call(who, 'GET', s.org(`/specs/${specId}/impact/apis`)),
      await s.w.call(who, 'POST', s.org(`/contracts/${id}/callers/look`), {}),
      await s.w.call(who, 'POST', s.org(`/contracts/${id}/callers/by-hand`), { name: 'Mine', contact: 'x', routes: [] }),
      await s.w.call(who, 'PUT', s.org(`/contracts/${id}/plan`), plan),
      await s.w.call(who, 'DELETE', s.org(`/contracts/${id}/plan`)),
    ]
    expect(tried.map((r) => r.status)).toEqual(Array(7).fill(404))
    expect(tried.map((r) => r.text).join('\n')).not.toContain(CALLER)
  }
})

test('a guest who approves is held to the plan too, and is told which contract has none, not who calls its API', async () => {
  const { lead, owner } = s.P
  const approve = async (spec: string, phase: 'requirements' | 'design') => {
    const { phases } = SpecApprovals.parse((await s.w.call(owner, 'GET', s.org(`/specs/${spec}/approvals`))).body)
    const at = phases.find((p) => p.phase === phase)!
    expect((await s.w.call(owner, 'POST', s.org(`/specs/${spec}/phases/${phase}/approve`), { revision: at.revision, contracts: at.contracts?.map((c) => ({ documentId: c.documentId, revision: c.revision })) })).status).toBe(200)
  }
  for (const phase of ['requirements', 'design'] as const) await approve(before, phase)
  await approve(specId, 'requirements')
  expect((await s.w.call(lead, 'PATCH', s.org(`/specs/${specId}/approval-policy`), { requireBreakingChangePlans: true })).status).toBe(200)

  const designId = s.shipping.docs.design!
  const asGuest = () => s.w.call(gina, 'POST', s.org(`/guest/documents/${designId}/approve`), { revision: 1, contracts: [{ documentId: id, revision: 1 }] })
  const refused = await asGuest()
  expect([refused.status, (refused.body as { error: { details: unknown } }).error.details]).toEqual([409, { reason: 'breaking_change_plan_missing', contracts: [{ documentId: id, name: 'orders.openapi.yaml', state: 'missing' }] }])
  expect(refused.text).not.toContain(CALLER)

  const { changes } = ContractComparisonResult.parse((await s.w.call(lead, 'GET', s.org(`/contracts/${id}/compare?base=last`))).body)
  expect((await s.w.call(lead, 'PUT', s.org(`/contracts/${id}/plan`), { ...plan, changeIds: changes.filter((c) => c.breaking).map((c) => c.id) })).status).toBe(200)
  const approved = await asGuest()
  expect([approved.status, approved.text.includes(CALLER)]).toEqual([200, false])
})
