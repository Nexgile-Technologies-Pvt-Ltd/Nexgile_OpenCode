/** Somebody who works in several areas hears in one of them that something waits for them in another (#2215). The number of each area is the one that its inbox says. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { giveRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion, openRun, unknownResult } from './inbox-things.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const AREAS = ['finance', 'sales', 'plant-2', 'plant-10', 'own-check'] as const
let t: TestInstallation
let program: Program
const at = Date.UTC(2027, 7, 2, 9)
beforeAll(async () => {
  t = await createInstallation()
  const settings = t.settings()
  program = await t.start({ parts: () => [], clock: { now: () => new Date(at), waitUntil: () => Promise.resolve() } }, { ...settings, areas: AREAS.map((id) => ({ ...settings.areas[0]!, id, name: id })) })
}, 60_000)
afterAll(() => t?.drop())

const waiting = async (who: TestCaller): Promise<Record<string, number>> => {
  const { status, body } = await call(program, who, 'GET', '/api/v1/me/waiting')
  expect(status).toBe(200)
  return Object.fromEntries(body.areas.map(({ id, waiting: n }: { id: string; waiting: number }) => [id, n]))
}
const decide = (who: TestCaller, area: string, id: string, answer: 'yes' | 'no') => call(program, who, 'POST', `/api/v1/areas/${area}/approvals/${id}/decide`, { answer, reason: 'As agreed.' })

test('each area in which something waits is named with its number, and no other one', async () => {
  const mia = await addPerson(program, 'Mia', { finance: ['approver'], sales: ['approver', 'builder'], 'plant-2': ['auditor'], 'plant-10': ['approver'] })
  expect(await waiting(mia)).toEqual({})
  const [first] = [await askApproval(program, { area: 'sales' }), await askQuestion(program, { area: 'sales' }), await askQuestion(program, { area: 'plant-10' })]
  // for another role, and in an area in which they have none
  await askApproval(program, { area: 'plant-2' })
  await askApproval(program, { area: 'finance', role: 'somebody-else' })
  await askApproval(program, { area: 'own-check' })
  expect(await waiting(mia)).toEqual({ sales: 2, 'plant-10': 1 })
  expect((await decide(mia, 'sales', first, 'no')).body.outcome).toBe('taken')
  expect(await waiting(mia)).toEqual({ sales: 1, 'plant-10': 1 })
})

test('asked by their address, and what somebody else has to decide is not theirs', async () => {
  const mia = await addPerson(program, 'Mia', { finance: ['lead-1'], sales: ['lead-1'], 'plant-2': ['lead-1'] })
  const two = await askApproval(program, { area: 'finance', role: 'lead-1', twoPeople: true })
  await askApproval(program, { area: 'sales', role: 'lead-1', excluded: [mia.id] })
  await askQuestion(program, { area: 'plant-2', people: { role: `person:${mia.id}@ACME.test`, standInRole: null, deadline: new Date(at + 3_600_000).toISOString(), end: new Date(at + 7_200_000).toISOString() } })
  expect(await waiting(mia)).toEqual({ finance: 1, 'plant-2': 1 })
  expect((await decide(mia, 'finance', two, 'yes')).body.outcome).toBe('taken')
  expect(await waiting(mia)).toEqual({ 'plant-2': 1 })
  // the day of a role is over, and with it every name that they had in the area
  await program.runtime.store.inArea('plant-2', (tx) => giveRole(tx, { personId: mia.id, role: 'lead-1', by: 'test', at: new Date(at), untilDay: '2027-08-01' }))
  expect(await waiting(mia)).toEqual({})
})

test('a result that nobody knows is for an operator, and not for an auditor', async () => {
  await unknownResult(program, { area: 'plant-2' })
  await unknownResult(program, { area: 'plant-2', loud: true })
  const roles = (role: string) => ({ 'plant-2': [role], sales: [role] })
  expect(await waiting(await addPerson(program, 'Olga', roles('operator')))).toEqual({ 'plant-2': 2 })
  expect(await waiting(await addPerson(program, 'Aud', roles('auditor')))).toEqual({})
})

test('the number is the one that the inbox of each area says, for a person with any roles', async () => {
  const roles = ['approver', 'operator', 'auditor', 'lead-1', 'lead-2']
  for (const [n, area] of AREAS.entries()) for (const role of roles.slice(n % 3)) {
    await askApproval(program, { area, role, standIn: roles[n]!, twoPeople: n % 2 === 0 })
    await askQuestion(program, { area, role, standIn: n % 2 === 0 ? null : 'lead-2' })
  }
  for (let seed = 1; seed <= 31; seed += 3) {
    const mine = Object.fromEntries(AREAS.map((area, n) => [area, roles.filter((_, bit) => ((seed * (n + 3)) >> bit) & 1)]).filter(([, some]) => some!.length > 0)) as Record<string, string[]>
    const who = await addPerson(program, `P${seed}`, mine)
    const said: Record<string, number> = {}
    for (const area of Object.keys(mine)) {
      const { yours, unknown } = (await call(program, who, 'GET', `/api/v1/areas/${area}/inbox/count`)).body
      const all = Math.min(100, yours + (mine[area]!.includes('operator') ? unknown : 0))
      if (all > 0) said[area] = all
    }
    expect([mine, await waiting(who)]).toEqual([mine, said])
  }
})

test('above 100 it says 100, and a program has nothing that waits for it', async () => {
  const run = await openRun(program, { area: 'sales' })
  for (let n = 0; n < 103; n++) await askQuestion(program, { area: 'sales', role: 'many-1', run, requestKey: `ask-${n}` })
  const mia = await addPerson(program, 'Mia', { sales: ['many-1'], finance: ['many-1'] })
  expect(await waiting(mia)).toEqual({ sales: 100 })
  expect((await call(program, await addKey(program, 'sales', 'operator'), 'GET', '/api/v1/me/waiting')).status).toBe(403)
  expect(await waiting(await addPerson(program, 'Nobody'))).toEqual({})
})
