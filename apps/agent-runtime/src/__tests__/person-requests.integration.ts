/** What people ask about their own data (GRD-2), over the routes and with the program that looks and deletes: who may what, what is refused, and the whole way of a request. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/api/v1/areas/finance/person-requests'
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let ada: TestCaller
beforeAll(async () => {
  t = await createInstallation(withFeatures('organization_rules'))
  program = await t.start()
  max = await addPerson(program, 'Max Bauer', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea Roth', { finance: ['auditor'] })
  ada = await addPerson(program, 'Ada Okoro', { finance: ['administrator', 'builder', 'approver', 'viewer'], sales: ['operator'] })
}, 60_000)
afterAll(() => t.drop())

const today = (days = 0): string => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
const form = (more: object = {}) => ({ key: crypto.randomUUID(), what: 'delete', laws: ['ccpa'], came: today(), by: 'email', name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', texts: ['Rosa Beispiel'], ...more })
const add = async (more: object = {}, who = max) => await call(program, who, 'POST', PATH, form(more))
const get = async (number: number, who = max) => (await call(program, who, 'GET', `${PATH}/${number}`)).body
const until = async <T>(look: () => Promise<T | null | false>): Promise<T> => {
  for (let tries = 0; tries < 200; tries++) {
    const found = await look()
    if (found) return found
    await Bun.sleep(50)
  }
  throw new Error('This never came.')
}
const looked = (number: number) => until(async () => {
  const request = await get(number)
  return request.work === null && request.places.looked.every(({ state }: { state: string }) => state === 'looked') && request
})

describe('who may what', () => {
  test('operators note and decide, auditors read, and nobody else sees that there is a request', async () => {
    const { status, body: { number } } = await add()
    expect(status).toBe(201)
    const key = await addKey(program, 'finance', 'auditor')
    for (const who of [max, lea, key]) expect([(await call(program, who, 'GET', PATH)).status, (await call(program, who, 'GET', `${PATH}/${number}`)).status, (await call(program, who, 'GET', `${PATH}/${number}/finds`)).status]).toEqual([200, 200, 200])
    expect([(await get(number)).mayChange, (await get(number, lea)).mayChange]).toEqual([true, false])
    const changes: Array<[method: string, path: string, body?: object]> = [
      ['POST', '', form()], ['POST', `/${number}/proof`, { version: 1, how: 'paper' }], ['POST', `/${number}/look`, { version: 1, texts: null }], ['POST', `/${number}/decisions`, { version: 1, place: 'cases', ids: null, as: 'delete' }],
      ['PUT', `/${number}/places`, { version: 1, place: 'studio', state: 'done' }], ['POST', `/${number}/longer`, { version: 1 }], ['POST', `/${number}/answer`, { version: 1, answer: 'refused', why: 'other', words: null }], ['GET', `/${number}/copy`],
    ]
    for (const [method, path, body] of changes) for (const who of [lea, ada, key]) expect((await call(program, who, method, `${PATH}${path}`, body)).status, `${method} ${path}`).toBe(403)
    for (const path of ['', `/${number}`, `/${number}/finds`]) expect((await call(program, ada, 'GET', `${PATH}${path}`)).status, path).toBe(403)
    expect((await get(number)).version).toBe(1)
  })

  test('a request of one area is nowhere in another one', async () => {
    const { body: { number } } = await add()
    const there = PATH.replace('finance', 'sales')
    expect((await call(program, ada, 'GET', there)).body).toMatchObject({ requests: [], counts: { open: 0, late: 0, over: 0 }, laws: [] })
    for (const [method, path, body] of [['GET', ''], ['GET', '/finds'], ['GET', '/copy'], ['POST', '/proof', { version: 1, how: 'paper' }], ['POST', '/longer', { version: 1 }]] as const) {
      expect((await call(program, ada, method, `${there}/${number}${path}`, body)).status, path).toBe(404)
    }
  })

  test('without the part "organization_rules" none of it is there', async () => {
    const off = await t.start({ parts: () => [] }, t.settings((text) => text.replace(/^ +features: .*\n/gm, ''), ['organization_rules']))
    expect([(await call(off, max, 'GET', PATH)).status, (await call(off, max, 'POST', PATH, form())).status]).toEqual([404, 404])
  }, 60_000)
})

describe('what is refused', () => {
  test('a form with something wrong names its field, and nothing is noted', async () => {
    const before = (await call(program, max, 'GET', PATH)).body.counts.open
    const wrong: Array<[more: object, field: string]> = [
      [{ came: today(1) }, 'came'], [{ came: '2027-02-30' }, 'came'], [{ came: '2019-01-01' }, 'came'], [{ what: 'forget' }, 'what'], [{ laws: ['hipaa', 'x'] }, 'laws.1'], [{ name: ' ' }, 'name'], [{ texts: [] }, 'texts'], [{ texts: ['Jo'] }, 'texts'],
      [{ texts: Array.from({ length: 11 }, (_, n) => `Rosa ${n}`) }, 'texts'], [{ texts: ['Rosa\u0000Beispiel'] }, 'texts.0'], [{ contact: 'x'.repeat(301) }, 'contact'], [{ key: '1' }, 'key'], [{ by: 'fax' }, 'by'],
    ]
    for (const [more, field] of wrong) {
      const { status, body } = await add(more)
      expect([status, body.error?.fields?.[0]?.field], JSON.stringify(more).slice(0, 80)).toEqual([400, field])
    }
    expect((await call(program, max, 'GET', PATH)).body.counts.open).toBe(before)
    for (const number of ['0', '-1', '1.5', 'x', '99999999999']) expect((await call(program, max, 'GET', `${PATH}/${number}`)).status, number).toBe(400)
    expect((await call(program, max, 'GET', `${PATH}/999999`)).status).toBe(404)
    for (const query of ['after=x', 'state=late', 'what=x']) expect((await call(program, max, 'GET', `${PATH}?${query}`)).status, query).toBe(400)
  })

  test('the same form twice is one request, and a page that is not of now changes nothing', async () => {
    const same = form()
    const [one, two] = await Promise.all([call(program, max, 'POST', PATH, same), call(program, max, 'POST', PATH, same)])
    expect(one.body).toEqual(two.body)
    const { number } = one.body
    expect((await call(program, max, 'POST', `${PATH}/${number}/longer`, { version: 1 })).status).toBe(204)
    const old = await call(program, max, 'POST', `${PATH}/${number}/answer`, { version: 1, answer: 'refused', why: 'other', words: null })
    expect([old.status, old.body.error.reason]).toEqual([409, 'changed'])
    const again = await call(program, max, 'POST', `${PATH}/${number}/longer`, { version: 2 })
    expect([again.status, again.body.error.reason]).toEqual([409, 'not_longer'])
    const copy = await call(program, max, 'GET', `${PATH}/${number}/copy`)
    expect([copy.status, copy.body.error.reason]).toEqual([409, 'not_proven'])
    const why = await call(program, max, 'POST', `${PATH}/${number}/answer`, { version: 2, answer: 'refused', why: null, words: null })
    expect([why.status, why.body.error.fields[0].field]).toEqual([400, 'why'])
  })
})

test('the days before somebody notes it: of each law, of none, and of two', async () => {
  const days = async (query: string) => (await call(program, lea, 'GET', `/api/v1/areas/finance/person-request-days?${query}`)).body
  expect(await days('what=delete&laws=ccpa&came=2027-01-04')).toMatchObject({ due: '2027-02-18', heard: '2027-01-19', latest: '2027-04-04', needsProof: true, dues: [{ law: 'ccpa' }] })
  expect(await days('what=delete&laws=gdpr,ccpa&came=2027-01-04')).toMatchObject({ due: '2027-02-04', dues: [{ law: 'gdpr' }, { law: 'ccpa' }] })
  expect(await days('what=no_sale&laws=ccpa&came=2027-01-04')).toMatchObject({ latest: null, needsProof: false })
  expect((await days('what=delete&came=2027-01-04')).dues).toEqual([{ law: null, place: null, due: '2027-02-03', more: '2028-01-04' }])
  expect((await call(program, lea, 'GET', '/api/v1/areas/finance/person-request-days?what=delete&laws=x&came=2027-01-04')).status).toBe(400)
})

test('the whole way: noted, proven, looked for by the program, copied, deleted, answered, and in the evidence without a name', async () => {
  const key = 'Rosa Beispiel 4711'
  await recordedRun(program, { caseKey: key })
  const { body: { number } } = await add({ texts: [key], laws: ['gdpr', 'ccpa'] })
  expect((await call(program, max, 'POST', `${PATH}/${number}/proof`, { version: 1, how: 'known_contact' })).status).toBe(204)
  const found = await looked(number)
  expect(found.places.looked.find(({ place }: { place: string }) => place === 'cases')).toMatchObject({ found: { found: 1 } })
  const { body: { finds } } = await call(program, lea, 'GET', `${PATH}/${number}/finds?place=cases`)
  expect(finds).toMatchObject([{ state: 'found', what: { kind: 'case', name: key } }])
  const copy = await fetch(`${program.url}${PATH}/${number}/copy`, { headers: max.headers })
  expect([copy.status, copy.headers.get('content-disposition')]).toEqual([200, `attachment; filename="request-finance-${number}.jsonl"`])
  const lines = (await copy.text()).trim().split('\n').map((line) => JSON.parse(line))
  expect([lines[0].kind, lines.at(-1)]).toEqual(['request', { kind: 'end', things: 1, notYours: 0 }])
  // "done" is not true yet
  const early = await call(program, max, 'POST', `${PATH}/${number}/answer`, { version: found.version, answer: 'done', why: null, words: null })
  expect([early.status, early.body.error.reason]).toEqual([409, 'undecided'])
  expect((await call(program, max, 'POST', `${PATH}/${number}/decisions`, { version: found.version, place: 'cases', ids: null, as: 'delete' })).body).toEqual({ decided: 1, left: 0 })
  const gone = await until(async () => {
    const now = await get(number)
    return now.work === null && now.places.looked[0].found.gone === 1 && now
  })
  for (const { place } of gone.places.byHand) expect((await call(program, max, 'PUT', `${PATH}/${number}/places`, { version: (await get(number)).version, place, state: 'nothing' })).status).toBe(204)
  const answered = await call(program, max, 'POST', `${PATH}/${number}/answer`, { version: (await get(number)).version, answer: 'done', why: null, words: 'Everything is deleted.' })
  expect([answered.status, answered.body]).toEqual([200, { isOver: true }])
  expect(await get(number)).toMatchObject({ state: 'over', who: null, done: today(), answered: today(), words: 'Everything is deleted.' })
  const over = (await call(program, lea, 'GET', `${PATH}?state=over`)).body
  expect(over.requests.map((one: { number: number }) => one.number)).toContain(number)

  const archive = async (language: string) => {
    const answer = await fetch(`${program.url}/api/v1/areas/finance/evidence/files?from=${today()}&to=${today()}&language=${language}`, { headers: lea.headers })
    return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await answer.arrayBuffer()))).map(([name, its]) => [name, new TextDecoder().decode(its)])) as Record<string, string>
  }
  const files = await archive('en')
  expect(files['requests.csv']).toContain('Number,Kind,Laws,Came,Came by,Due,Due before it was put off,Answered,Answer,Why not all of it,Done\r\n')
  expect(files['requests.csv']).toMatch(new RegExp(`\\r\\n${number},Delete,"ccpa, gdpr",${today()},Email,[-0-9]+,,${today()},Done,,${today()}\\r\\n`))
  expect(JSON.stringify(files)).not.toContain('Rosa')
  expect((await archive('de'))['requests.csv']).toContain(',Erledigt,')
}, 60_000)
