/** The routes about approved documents (KDL-5): what a request has to say, what each refusal looks like, and what others are told. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { approvalOf, approvedPage, document, documents, HANDBOOK, nameIn, sourceAnswer } from './approved-page.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import type { Program } from '../program.ts'

setDefaultTimeout(60_000)
const PAGES = '/api/v1/areas/finance/pages'

let t: TestInstallation
let program: Program
let lead: TestCaller
let other: TestCaller
let auditor: TestCaller
let admin: TestCaller
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ connectionsIn: 'database', fetch: quietSignInService })
  lead = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  other = await addPerson(program, 'Omar', { finance: ['sales-lead'] })
  auditor = await addPerson(program, 'Aud', { finance: ['auditor'] })
  admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
})
afterAll(() => t?.drop())

const ask = (person: TestCaller, method: string, path: string, body?: unknown) => call(program, person, method, `${PAGES}${path}`, body)
const errorOf = ({ status, body }: { status: number; body: unknown }) => {
  const { code, reason, fields } = (body as { error: { code: string; reason?: string; fields?: Array<{ field: string }> } }).error
  return [status, reason ?? fields?.map(({ field }) => field).join(',') ?? code]
}
const listed = async (person: TestCaller) => (await ask(person, 'GET', '')).body as { pages: Array<Record<string, unknown>>; connections: string[]; owners: string[] }

test('from finding to approving to withdrawing', async () => {
  const name = await document(program, { title: 'Delivery', text: 'In two days.' })
  const found = await ask(lead, 'POST', '/find', { connection: HANDBOOK, question: 'deliv' })
  expect([found.status, found.body]).toEqual([200, { documents: [{ page: name.page, title: 'Delivery', address: expect.any(String), version: '1.0', changedAt: '2026-12-01T08:00:00.000Z', isDraft: false, approved: null }] }])
  const read = await ask(lead, 'GET', `/text?${nameIn(name)}`)
  expect([read.status, read.body]).toMatchObject([200, { connection: HANDBOOK, version: '1.0', parts: [{ place: 'Returns', text: 'In two days.' }] }])
  expect((await ask(lead, 'PUT', '', approvalOf(name))).status).toBe(204)
  const { pages, connections, owners } = await listed(lead)
  expect([connections, owners]).toEqual([[HANDBOOK], ['finance-lead']])
  expect(pages.find(({ page }) => page === name.page)).toMatchObject({ title: 'Delivery', state: 'used', approvedBy: { name: 'Lea' }, holdsFor: { country: ['DE'] }, note: null, mayApprove: true, mayWithdraw: true })
  expect((await ask(lead, 'DELETE', `?${nameIn(name)}`)).status).toBe(204)
  expect(errorOf(await ask(lead, 'DELETE', `?${nameIn(name)}`))).toEqual([404, 'not_there'])
})

describe('what is refused', () => {
  test('each with a word for the page', async () => {
    const name = await document(program)
    expect(errorOf(await ask(other, 'PUT', '', approvalOf(name)))).toEqual([403, 'not_owner'])
    expect(errorOf(await ask(admin, 'PUT', '', approvalOf(name)))).toEqual([403, 'not_owner'])
    expect(errorOf(await ask(admin, 'POST', '/find', { connection: HANDBOOK, question: 'returns' }))).toEqual([403, 'not_owner'])
    expect(errorOf(await ask(lead, 'PUT', '', { ...approvalOf(name), version: '0.9' }))).toEqual([409, 'changed'])
    expect(errorOf(await ask(lead, 'PUT', '', { ...approvalOf(name), page: 'file/none' }))).toEqual([404, 'not_there'])
    expect(errorOf(await ask(lead, 'POST', '/find', { connection: 'none', question: 'x' }))).toEqual([404, 'no_connection'])
    documents.set(name.page, { ...documents.get(name.page)!, why: 'draft' })
    expect(errorOf(await ask(lead, 'PUT', '', approvalOf(name)))).toEqual([409, 'not_usable'])
    documents.set(name.page, { ...documents.get(name.page)!, why: null, version: 'unknown' })
    expect(errorOf(await ask(lead, 'PUT', '', { ...approvalOf(name), version: 'unknown' }))).toEqual([409, 'not_usable'])
    expect((await listed(lead)).pages.some(({ page }) => page === name.page)).toBe(false)
  })

  test('a stop of the connection holds here too, and withdrawing goes on', async () => {
    const name = await approvedPage(program)
    const operator = await addPerson(program, 'Otto', { finance: ['operator'] })
    const set = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id: HANDBOOK, form: 'pause', reason: 'For a test' })
    expect(set.status).toBe(201)
    expect(errorOf(await ask(lead, 'GET', `/text?${nameIn(name)}`))).toEqual([409, 'stopped'])
    expect((await ask(lead, 'DELETE', `?${nameIn(name)}`)).status).toBe(204)
    const { stop } = set.body as { stop: { stopId: string } }
    expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${stop.stopId}`, { reason: 'Over' })).status).toBe(204)
  })

  test('a request that says too little or too much', async () => {
    const good = approvalOf(await document(program))
    const wrong: Array<[Record<string, unknown>, string]> = [
      [{ until: '2025-12-31' }, 'until'], [{ from: '31.12.2026' }, 'from'], [{ until: '2027-02-30' }, 'until'], [{ owner: 'role:finance-lead' }, 'owner'], [{ holdsFor: { 'a b': ['x'] } }, 'holdsFor.a b'],
      [{ holdsFor: { country: [] } }, 'holdsFor.country'], [{ holdsFor: { country: ['  '] } }, 'holdsFor.country.0'], [{ holdsFor: { country: 'DE' } }, 'holdsFor.country'], [{ note: 'a\0b' }, 'note'], [{ page: '' }, 'page'],
      [{ holdsFor: Object.fromEntries(Array.from({ length: 11 }, (_, at) => [`f${at}`, ['x']])) }, 'holdsFor'],
    ]
    for (const [more, field] of wrong) expect([field, ...errorOf(await ask(lead, 'PUT', '', { ...good, ...more }))]).toEqual([field, 400, field])
    expect((await ask(lead, 'PUT', '', { ...good, title: 'Mine' })).status).toBe(400)
    expect((await ask(lead, 'PUT', '', { ...good, holdsFor: { country: ['DE', 'DE', ' AT '] } })).status).toBe(204)
    expect((await listed(lead)).pages.find(({ page }) => page === good.page)).toMatchObject({ holdsFor: { country: ['DE', 'AT'] } })
  })

  test('a key is no person: it approves nothing and reads no document', async () => {
    const key = await addKey(program, 'finance', 'administrator')
    expect((await ask(key, 'GET', '')).status).toBe(403)
    expect((await ask(key, 'PUT', '', approvalOf(await document(program)))).status).toBe(403)
  })
})

test('who sees which pages and answers', async () => {
  const mine = await approvedPage(program, { owner: 'finance-lead' })
  const theirs = await approvedPage(program, { owner: 'sales-lead' })
  const pagesOf = async (person: TestCaller) => (await listed(person)).pages.map(({ page }) => page).filter((page) => page === mine.page || page === theirs.page)
  expect([await pagesOf(lead), await pagesOf(other)]).toEqual([[mine.page], [theirs.page]])
  expect(new Set(await pagesOf(auditor))).toEqual(new Set([mine.page, theirs.page]))
  expect(errorOf(await ask(lead, 'DELETE', `?${nameIn(theirs)}`))).toEqual([404, 'not_there'])
  expect(errorOf(await ask(auditor, 'DELETE', `?${nameIn(theirs)}`))).toEqual([403, 'not_owner'])
  expect((await ask(admin, 'DELETE', `?${nameIn(theirs)}`)).status).toBe(204)

  const run = await recordedRun(program)
  await sourceAnswer(program, run)
  const answers = async (person: TestCaller) => ((await ask(person, 'GET', '/answers')).body as { answers: Array<Record<string, unknown>> }).answers
  expect(await answers(other)).toEqual([])
  const [one] = await answers(lead)
  expect(one).toMatchObject({ package: 'returns', agent: 'clerk', field: 'days', values: 'shown', right: 1, note: 'It is newer.', run, said: [{ title: 'Old', quote: 'within 30 days' }, { title: 'New' }], draft: { path: 'ontology/rules/days.yaml', text: expect.stringContaining('state: draft') } })
  expect(await answers(auditor)).toEqual([one!])
  // whoever else sees every page reads what somebody has said, and not the words of documents that they perhaps may not open
  const words = ({ title, address, owner }: { title: string; address: string; owner: string }) => ({ title, address, owner, quote: null })
  const builder = await addPerson(program, 'Bea', { finance: ['builder'] })
  const operator = await addPerson(program, 'Otto', { finance: ['operator'] })
  for (const person of [builder, operator, admin]) expect(await answers(person)).toEqual([{ ...one!, values: 'other_person', said: (one!.said as Array<Parameters<typeof words>[0]>).map(words), draft: null }])
  // an owner who builds packages too has both
  expect(await answers(await addPerson(program, 'Ben', { finance: ['builder', 'finance-lead'] }))).toEqual([one!])
  // two rules of the business map have no words that anybody may not read: they stand in the package
  await t.owner`update source_answers set said = (select jsonb_agg(one || '{"address": null}') from jsonb_array_elements(said) one)`
  expect(await answers(builder)).toMatchObject([{ values: 'shown', said: [{ quote: 'within 30 days', address: null }, {}], draft: { path: 'ontology/rules/days.yaml' } }])
})
