/** Somebody is on holiday, or ill, and a role that ends on a day, through HTTP (#2215). What the inbox does with it is tested in `packages/agent-runtime/src/people`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { dayAfter } from '@nexgile/agent-runtime/ledger'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion } from './inbox-things.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let admin: TestCaller
let at = Date.UTC(2027, 7, 2, 9)
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [], clock: { now: () => new Date(at), waitUntil: () => Promise.resolve() } })
  admin = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
}, 30_000)
afterAll(() => t?.drop())

const AREA = '/api/v1/areas/finance'
const ask = (who: TestCaller, method: string, path: string, body?: unknown) => call(program, who, method, path, body)
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(at)
const inDays = (days: number) => dayAfter(today(), days)
const newRole = () => `lead-${crypto.randomUUID().slice(0, 8)}`
const absenceOf = async (who: TestCaller, area = 'finance') => (await ask(who, 'GET', '/api/v1/me')).body.areas.find(({ id }: { id: string }) => id === area)?.absence
const events = async (person: string, type: RegExp) => (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 })))
  .filter((one) => type.test(one.type) && (one.details as { person?: string }).person === person).map(({ type, actor, details }) => ({ type, by: actor.kind === 'person' ? actor.id : actor.kind, details }))

describe('I am away', () => {
  test('until a day, from a day on, and back again: in every area in which somebody has a role, and nobody reads it in the record', async () => {
    const mia = await addPerson(program, 'Mia', { finance: ['approver'], sales: ['approver'] })
    expect(await absenceOf(mia)).toBeUndefined()
    expect(await ask(mia, 'PUT', '/api/v1/me/absence', { lastDay: inDays(11) })).toMatchObject({ status: 200, body: { areas: ['finance', 'sales'] } })
    for (const area of ['finance', 'sales']) expect(await absenceOf(mia, area)).toEqual({ firstDay: today(), lastDay: inDays(11), isNow: true, saidBy: 'self' })
    expect((await ask(mia, 'PUT', '/api/v1/me/absence', { firstDay: inDays(3), lastDay: inDays(11) })).status).toBe(200)
    expect(await absenceOf(mia)).toEqual({ firstDay: inDays(3), lastDay: inDays(11), isNow: false, saidBy: 'self' })
    for (let i = 0; i < 2; i++) expect((await ask(mia, 'DELETE', '/api/v1/me/absence')).status).toBe(204)
    expect(await absenceOf(mia)).toBeUndefined()
    expect(await events(mia.id, /^person\./)).toEqual([])
  })

  test('days that make no sense are refused with a word for it, and nothing changes', async () => {
    const mia = await addPerson(program, 'Mia', { finance: ['approver'] })
    await ask(mia, 'PUT', '/api/v1/me/absence', { lastDay: inDays(2) })
    const wrong: Array<[object, string | undefined]> = [
      [{ lastDay: inDays(-2) }, 'day_over'], [{ firstDay: inDays(5), lastDay: inDays(4) }, 'days_reversed'], [{ lastDay: inDays(500) }, 'too_far'],
      [{}, undefined], [{ lastDay: '2027-02-30' }, undefined], [{ lastDay: 'tomorrow' }, undefined], [{ lastDay: inDays(3), why: 'I am ill.' }, undefined], [{ lastDay: null }, undefined],
    ]
    for (const [body, reason] of wrong) {
      const { status, body: answer } = await ask(mia, 'PUT', '/api/v1/me/absence', body)
      expect([body, status, answer.error.reason]).toEqual([body, 400, reason as string])
    }
    expect(await absenceOf(mia)).toMatchObject({ lastDay: inDays(2) })
    // today is a day too, and the last one of 400
    for (const lastDay of [today(), inDays(400)]) expect((await ask(mia, 'PUT', '/api/v1/me/absence', { lastDay })).status).toBe(200)
  })

  test('a program is never away, and nor is somebody without a role', async () => {
    const key = await addKey(program, 'finance', 'operator')
    for (const method of ['PUT', 'DELETE']) expect((await ask(key, method, '/api/v1/me/absence', method === 'PUT' ? { lastDay: inDays(2) } : undefined)).status).toBe(403)
    const nobody = await addPerson(program, 'Nobody')
    expect(await ask(nobody, 'PUT', '/api/v1/me/absence', { lastDay: inDays(2) })).toMatchObject({ status: 200, body: { areas: [] } })
  })
})

describe('an administrator says it', () => {
  const path = (person: TestCaller, area = 'finance') => `/api/v1/areas/${area}/people/${person.id}/absence`

  test('for their area alone, with a line in the record that names no day; the person reads that somebody else said it, and ends it', async () => {
    const mia = await addPerson(program, 'Mia', { finance: ['approver'], sales: ['approver'] })
    expect((await ask(admin, 'PUT', path(mia), { lastDay: inDays(4) })).status).toBe(204)
    expect([await absenceOf(mia), await absenceOf(mia, 'sales')]).toEqual([{ firstDay: today(), lastDay: inDays(4), isNow: true, saidBy: 'administrator' }, undefined])
    const listed = async () => (await ask(admin, 'GET', `${AREA}/people?search=${mia.id}`)).body.people[0].absence
    expect(await listed()).toEqual({ firstDay: today(), lastDay: inDays(4), isNow: true, saidBy: 'administrator' })
    expect(await events(mia.id, /^person\./)).toEqual([{ type: 'person.away', by: admin.id, details: { person: mia.id } }])
    expect((await ask(mia, 'DELETE', '/api/v1/me/absence')).status).toBe(204)
    expect(await listed()).toBeNull()
    expect((await ask(admin, 'DELETE', path(mia))).status).toBe(404)
    await ask(mia, 'PUT', '/api/v1/me/absence', { lastDay: inDays(4) })
    expect((await ask(admin, 'DELETE', path(mia))).status).toBe(204)
    expect([await absenceOf(mia), await absenceOf(mia, 'sales')]).toEqual([undefined, expect.objectContaining({ saidBy: 'self' })])
    expect((await events(mia.id, /^person\./)).map(({ type }) => type)).toEqual(['person.here_again', 'person.away'])
  })

  test('nobody else says it, and nobody says it of somebody without a role here', async () => {
    const [mia, olga, eva] = [await addPerson(program, 'Mia', { finance: ['approver'] }), await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Eva', { sales: ['administrator'] })]
    for (const [who, status] of [[mia, 403], [olga, 403], [eva, 404]] as const) expect((await ask(who, 'PUT', path(mia), { lastDay: inDays(4) })).status).toBe(status)
    for (const who of [eva, { ...mia, id: 'nobody' }]) expect((await ask(admin, 'PUT', path(who), { lastDay: inDays(4) })).status).toBe(404)
    expect((await ask(admin, 'PUT', path(mia), { lastDay: inDays(-1) })).body.error.reason).toBe('day_over')
    expect(await absenceOf(mia)).toBeUndefined()
  })

  test('whoever has left is not away any more', async () => {
    const mia = await addPerson(program, 'Mia', { finance: ['approver'] })
    await ask(admin, 'PUT', path(mia), { lastDay: inDays(4) })
    expect((await ask(admin, 'DELETE', `${AREA}/people/${mia.id}`)).status).toBe(204)
    expect(await t.owner`select 1 from absences where person_id = ${mia.id}`).toHaveLength(0)
  })
})

test('the stand-in reads the approval and the question at once, and why they have it', async () => {
  const [role, head] = [newRole(), newRole()]
  const [mia, dora] = [await addPerson(program, 'Mia', { finance: ['approver', role] }), await addPerson(program, 'Dora', { finance: ['approver', head] })]
  await ask(mia, 'PUT', '/api/v1/me/absence', { lastDay: inDays(4) })
  const id = await askApproval(program, { role, standIn: head })
  const question = await askQuestion(program, { role })
  const now = new Date(at).toISOString()
  expect((await ask(dora, 'GET', `${AREA}/approvals/${id}`)).body).toMatchObject({ values: 'shown', passedOn: true, handedOverBy: null, standInAskedAt: now, you: { may: true, asStandIn: true } })
  expect((await ask(dora, 'GET', `${AREA}/inbox`)).body.entries).toMatchObject([{ id, standInAsked: true }])
  // without somebody who stands in it stays with those who are asked
  expect((await ask(mia, 'GET', `${AREA}/questions/${question}`)).body).toMatchObject({ passedOn: false, standInAskedAt: null, you: { may: true } })
  expect((await ask(dora, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken', approval: { state: 'given' } })
})

describe('a role until a day', () => {
  const change = (person: TestCaller, body: object, who = admin) => ask(who, 'POST', `${AREA}/people/${person.id}/roles`, { reason: 'Stands in over the holidays.', ...body })
  const rolesOf = async (person: TestCaller) => (await ask(person, 'GET', '/api/v1/me')).body.areas.flatMap(({ roles }: { roles: string[] }) => roles)

  test('is there until its last day is over, at every request, and the list and its history say so', async () => {
    const bo = await addPerson(program, 'Bo')
    expect((await change(bo, { role: 'auditor', do: 'give', untilDay: inDays(1) })).status).toBe(200)
    const listed = async () => (await ask(admin, 'GET', `${AREA}/people?search=${bo.id}`)).body.people[0].roles.map(({ role, untilDay }: { role: string; untilDay: string }) => [role, untilDay])
    expect([await listed(), await rolesOf(bo)]).toEqual([[['auditor', inDays(1)]], ['auditor']])
    expect((await change(bo, { role: 'auditor', do: 'give', untilDay: inDays(2) })).status).toBe(200)
    expect(await listed()).toEqual([['auditor', inDays(2)]])
    expect((await events(bo.id, /^role\./)).map(({ details }) => details)).toMatchObject([{ untilDay: inDays(2), isOtherEnd: true }, { untilDay: inDays(1) }])
    const times = async () => (await ask(admin, 'GET', `${AREA}/role-times?person=${bo.id}`)).body.times
    expect(await times()).toMatchObject([{ role: 'auditor', until: null, untilDay: inDays(2), end: null }])
    expect((await change(bo, { role: 'auditor', do: 'give', untilDay: today() })).status).toBe(200)
    const morning = at
    // whoever does nothing for hours is signed out
    for (const hour of [13, 17, 21]) at = Date.UTC(2027, 7, 2, hour), await rolesOf(bo)
    at = Date.UTC(2027, 7, 2, 21, 59, 59)
    expect(await rolesOf(bo)).toEqual(['auditor'])
    at += 1000
    // no clockwork runs in this program: the role counts no more all the same
    expect([today(), await rolesOf(bo), (await ask(bo, 'GET', `${AREA}/people`)).status]).toEqual(['2027-08-03', [], 404])
    at = morning
  })

  test('a day that is over, a day for a role that is taken, and the last administrator who stays', async () => {
    const bo = await addPerson(program, 'Bo')
    expect(await change(bo, { role: 'auditor', do: 'give', untilDay: inDays(-1) })).toMatchObject({ status: 400, body: { error: { reason: 'day_over' } } })
    expect((await change(bo, { role: 'auditor', do: 'give', untilDay: '2027-13-01' })).status).toBe(400)
    expect((await change(bo, { role: 'auditor', do: 'give', untilDay: today() })).status).toBe(200)
    expect((await change(bo, { role: 'auditor', do: 'take', untilDay: inDays(3) })).status).toBe(400)
    expect((await change(bo, { role: 'administrator', do: 'give', untilDay: inDays(3) })).status).toBe(200)
    await ask(admin, 'PUT', `${AREA}/people/${admin.id}/roles/administrator`)
    const last = { status: 409, body: { error: { reason: 'last_administrator' } } }
    expect(await change(admin, { role: 'administrator', do: 'give', untilDay: inDays(3) })).toMatchObject(last)
    // the address without a day gives it until somebody takes it
    expect((await ask(admin, 'PUT', `${AREA}/people/${bo.id}/roles/administrator`)).status).toBe(204)
    expect((await change(admin, { role: 'administrator', do: 'give', untilDay: inDays(3) })).status).toBe(200)
    await ask(admin, 'PUT', `${AREA}/people/${admin.id}/roles/administrator`)
    expect((await change(bo, { role: 'administrator', do: 'take' })).status).toBe(200)
  })
})
