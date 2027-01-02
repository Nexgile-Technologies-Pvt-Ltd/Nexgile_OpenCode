/** Who has said no to what agents do with them, over the routes: who may what, what is refused, what a program of the company tells, and what nobody can read there. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/api/v1/areas/finance/said-no'
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let ada: TestCaller
let crm: TestCaller
beforeAll(async () => {
  t = await createInstallation(withFeatures('organization_rules'))
  program = await t.start()
  max = await addPerson(program, 'Max Bauer', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea Roth', { finance: ['auditor'] })
  ada = await addPerson(program, 'Ada Okoro', { finance: ['administrator', 'builder', 'approver', 'viewer'], sales: ['operator'] })
  crm = await addKey(program, 'finance', 'operator')
}, 60_000)
afterAll(() => t.drop())

const email = (is: string) => ({ what: 'write', marks: [{ kind: 'email', is }] })
const add = (body: object, who = max, path = PATH) => call(program, who, 'POST', path, body)
const list = async (query = '', who = max, path = PATH) => (await call(program, who, 'GET', `${path}${query}`)).body

describe('who may what', () => {
  test('operators and programs note it, auditors read, only a person takes it back, and nobody else sees it', async () => {
    const { status, body: { number } } = await add(email('rosa@beispiel.test'))
    expect(status).toBe(201)
    const reader = await addKey(program, 'finance', 'auditor')
    for (const who of [max, lea, crm, reader]) expect((await call(program, who, 'GET', PATH)).status).toBe(200)
    expect((await call(program, ada, 'GET', PATH)).status).toBe(403)
    for (const who of [lea, ada, reader]) expect([(await add(email('eva@beispiel.test'), who)).status, (await call(program, who, 'POST', `${PATH}/${number}/end`, {})).status]).toEqual([403, 403])
    expect((await call(program, crm, 'POST', `${PATH}/${number}/end`, {})).status).toBe(403)
    expect((await call(program, max, 'POST', `${PATH}/${number}/end`, {})).status).toBe(204)
    expect((await call(program, max, 'POST', `${PATH}/${number}/end`, {})).body.error).toMatchObject({ code: 'conflict', reason: 'over' })
    expect((await call(program, max, 'POST', `${PATH}/4711/end`, {})).status).toBe(404)
  })

  test('what one area knows is nowhere in another one', async () => {
    await add(email('only.finance@beispiel.test'))
    const there = PATH.replace('finance', 'sales')
    expect(await list('?search=only.finance@beispiel.test', ada, there)).toEqual({ list: [], next: null, counts: { open: 0, over: 0 } })
    expect((await add(email('only.finance@beispiel.test'), ada, there)).body).toEqual({ number: 1, isNew: true })
  })
})

test('a program tells every night all that it knows: there is one entry, and no answer says who it is', async () => {
  const body = { what: 'use', marks: [{ kind: 'email', is: 'Otto.Meier@northwind.test' }, { kind: 'phone', is: '+49 (0)170 123 45 67' }, { kind: 'number', is: 'K-4711' }] }
  const first = (await add(body, crm)).body
  expect(first.isNew).toBe(true)
  expect((await add({ ...body, marks: body.marks.slice(1) }, crm)).body).toEqual({ number: first.number, isNew: false })
  for (const search of ['otto.meier@northwind.test', '0170 1234567', '+491701234567', 'k4711', ' K 4711 ']) {
    const found = await list(`?search=${encodeURIComponent(search)}`)
    expect(found.list.map(({ number }: { number: number }) => number), search).toEqual([first.number])
    expect(JSON.stringify(found)).not.toMatch(/northwind|170|4711/)
  }
  expect((await list(`?search=${encodeURIComponent('otto.meier')}`)).list).toEqual([])
  const [row] = (await list('?search=K-4711')).list
  expect(row).toMatchObject({ what: 'use', marks: ['email', 'phone', 'number'], request: null, notedBy: { id: expect.stringMatching(/^key:/), name: null }, endedAt: null })
})

test('what it does not take, and at which entry', async () => {
  const wrong = async (body: object) => (await add(body)).body.error
  const number = { kind: 'number', is: 'K-4712' }
  expect(await wrong({ what: 'write', marks: [number, { kind: 'phone', is: '0170 1234567' }] })).toMatchObject({ code: 'bad_request', reason: 'no_country', fields: [{ field: 'marks.1.is' }] })
  expect(await wrong({ what: 'write', marks: [{ kind: 'email', is: 'rosa' }] })).toMatchObject({ reason: 'not_one', fields: [{ field: 'marks.0.is' }] })
  expect(await wrong({ what: 'write', marks: [{ kind: 'number', is: '12' }] })).toMatchObject({ reason: 'too_short' })
  expect(await wrong({ what: 'write', marks: [number], request: 99 })).toMatchObject({ reason: 'no_request', fields: [{ field: 'request' }] })
  for (const body of [{ what: 'write', marks: [] }, { what: 'all', marks: [number] }, { what: 'write', marks: Array.from({ length: 11 }, () => number) }, { what: 'write', marks: [{ ...number, name: 'Rosa' }] }]) expect((await wrong(body)).code).toBe('bad_request')
  expect((await list('?search=K-4712')).list).toEqual([])
})

test('beside the request of a person it is found by the number of the request, and pages of fifty follow each other', async () => {
  const form = { key: crypto.randomUUID(), what: 'no_automation', laws: ['gdpr'], came: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }), by: 'email', name: 'Rosa Beispiel', contact: null, texts: [] }
  const { body: { number: request } } = await call(program, max, 'POST', '/api/v1/areas/finance/person-requests', form)
  const mark = (is: string) => ({ marks: [{ kind: 'number', is }] })
  const { body: { number } } = await add({ what: 'decide', request, ...mark('K-5000') })
  // the same without a request is there already, and the same with it is not two
  expect((await add({ what: 'decide', ...mark('K-5000') })).body).toEqual({ number, isNew: false })
  expect((await add({ what: 'decide', request, ...mark('K-5000') })).body).toEqual({ number, isNew: false })
  expect((await list(`?request=${request}`)).list).toMatchObject([{ number, what: 'decide', request, notedBy: { name: 'Max Bauer' } }])
  for (let n = 0; n < 55; n++) expect((await add({ what: 'decide', ...mark(`K-60${String(n).padStart(2, '0')}`) }, crm)).status).toBe(201)
  const first = await list('?what=decide')
  const second = await list(`?what=decide&after=${first.next}`)
  expect([first.list.length, second.list.length, second.next]).toEqual([50, 6, null])
  expect(first.list.at(-1).number).toBe(first.next)
  expect(second.list.at(-1).number).toBe(number)
})

test('the record of the area has each of them without a word about who it is', async () => {
  const rows = (await t.owner`select type, details::text as details from area_events where area_id = 'finance' and type like 'no.%'`) as Array<{ type: string; details: string }>
  expect(new Set(rows.map(({ type }) => type))).toEqual(new Set(['no.said', 'no.ended']))
  expect(JSON.stringify(rows)).not.toMatch(/beispiel|northwind|K-|170/)
})
