/** The designs of the organisation for emails in a Runtime, on a real PostgreSQL (STP-3, #2171): what comes in, what an area says, and what an email gets. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { Signer, TrustedKey } from '@nexgile/agent-spec/release'
import { newRulesKey } from '../../organization-rules/testing/index.ts'
import { type AreaActor, listAreaEvents, putPerson } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { designFile, designNews, FRONT, GREEN, mailDesigns, RED } from '../testing/index.ts'

let t: TestStore
let sql: SQL
let signer: Signer
let trusted: TrustedKey
let now = new Date('2027-01-05T09:00:00Z')
const ADA = { kind: 'person', id: 'ada' } satisfies AreaActor
const why = { reason: 'Suppliers know this look.', actor: ADA }

beforeAll(async () => {
  t = await createTestStore({ connections: 8 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: null, name: 'Ada', at: new Date() }))
  ;({ signer, trusted } = await newRulesKey('Northwind'))
})
beforeEach(async () => {
  now = new Date('2027-01-05T09:00:00Z')
  await sql`truncate mail_designs, mail_design_choices, mail_fronts`
  await sql`delete from area_events where type like 'mail_%'`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

const world = (more: Partial<Parameters<typeof mailDesigns>[0]> = {}) => mailDesigns({ store: t.store, clock: { now: () => now }, trusted: [trusted], ...more })
const file = (id: string, number: number, ...more: Parameters<typeof designFile> extends [unknown, unknown, unknown, ...infer R] ? R : never) => designFile(signer, id, number, ...more)
/** The oldest first. */
const events = async (area = 'finance') => (await t.store.inArea(area, (tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type }) => type.startsWith('mail_')).toReversed().map(({ type, details, actor }) => [type, details, actor])

describe('a design that somebody brings as a file', () => {
  test('is here once, a newer one takes its place, and an older one does not', async () => {
    const { designs } = world()
    expect(await designs.take('finance', await file('suppliers', 3), ADA)).toEqual({ kind: 'taken', name: 'suppliers', number: 3 })
    expect(await designs.take('sales', await file('suppliers', 3), ADA)).toEqual({ kind: 'there_already', name: 'suppliers', number: 3 })
    expect(await designs.take('finance', await file('suppliers', 2), ADA)).toMatchObject({ kind: 'refused', reason: 'older_number' })
    // the same number with something else in it
    expect(await designs.take('finance', await file('suppliers', 3, RED), ADA)).toMatchObject({ kind: 'refused', reason: 'older_number' })
    expect(await designs.take('finance', await file('suppliers', 4, RED), ADA)).toMatchObject({ kind: 'taken', number: 4 })
    // of the whole Runtime: the other area sees it too
    expect((await designs.look('sales')).designs).toMatchObject([{ name: 'suppliers', number: 4, title: 'Title of suppliers', by: 'ada', design: RED, notUsed: null }])
    expect(await events()).toEqual([3, 4].map((number) => ['mail_design.taken', { design: 'suppliers', number, digest: expect.stringMatching(/^[0-9a-f]{64}$/) }, ADA]))
    expect(await events('sales')).toEqual([])
  })

  test('whom nobody trusts, of another organisation, damaged: nothing of it is kept', async () => {
    const { designs } = world()
    const other = await newRulesKey('Somebody')
    expect(await designs.take('finance', await designFile(other.signer, 'suppliers', 1), ADA)).toMatchObject({ kind: 'refused', reason: 'unknown_key' })
    expect(await designs.take('finance', new TextEncoder().encode('{"colours":{}}'), ADA)).toMatchObject({ kind: 'refused', reason: 'not_design' })
    await designs.take('finance', await file('suppliers', 1), ADA)
    expect(await designs.take('finance', await file('claims', 1, RED, { organization: { id: 'org-globex', name: 'Globex' } }), ADA)).toMatchObject({ kind: 'refused', reason: 'other_organization' })
    expect((await designs.look('finance')).designs.map(({ name }) => name)).toEqual(['suppliers'])
  })

  test('goes away with a reason; one of Studio goes there', async () => {
    const { designs } = world()
    await designs.take('finance', await file('suppliers', 1), ADA)
    const claims = await file('claims', 1, RED)
    expect(await designs.takeOfStudio(await designNews(claims), claims)).toBeNull()
    expect(await designs.remove('finance', { name: 'claims', ...why })).toBe('of_studio')
    expect(await designs.remove('finance', { name: 'nothing', ...why })).toBe('gone')
    expect(await designs.remove('finance', { name: 'suppliers', ...why })).toBe('done')
    expect(await designs.remove('finance', { name: 'suppliers', ...why })).toBe('gone')
    expect((await designs.look('finance')).designs.map(({ name }) => name)).toEqual(['claims'])
    expect((await events()).at(-1)).toEqual(['mail_design.removed', { design: 'suppliers', number: 1, reason: why.reason }, ADA])
  })

  test('two people bring one each at the same moment: the newer one stays', async () => {
    const [one, two] = [world(), world()]
    const files = await Promise.all([5, 6].map((number) => file('suppliers', number)))
    await Promise.all([one.designs.take('finance', files[0]!, ADA), two.designs.take('sales', files[1]!, ADA)])
    expect((await one.designs.look('finance')).designs.map(({ number }) => number)).toEqual([6])
  })
})

describe('the designs of Studio', () => {
  test('come in with the version that is in use there, also an older one, and go when they are deleted there', async () => {
    const { designs } = world()
    const files = { suppliers: await file('suppliers', 3), claims: await file('claims', 1, RED) }
    const told = await Promise.all(Object.values(files).map(designNews))
    expect(await designs.lacking(told)).toEqual(told)
    for (const [at, one] of Object.values(files).entries()) expect(await designs.takeOfStudio(told[at]!, one)).toBeNull()
    expect(await designs.lacking(told)).toEqual([])
    // somebody took the version before into use again
    const before = await file('suppliers', 2, RED)
    const now2 = await designNews(before)
    expect(await designs.lacking([now2, told[1]!])).toEqual([now2])
    expect(await designs.takeOfStudio(now2, before)).toBeNull()
    expect((await designs.look('finance')).designs.map(({ name, number, by }) => [name, number, by])).toEqual([['claims', 1, 'studio'], ['suppliers', 2, 'studio']])
    // by hand stays, whatever Studio names
    await designs.take('finance', await file('by-hand', 1), ADA)
    await designs.keepOnly([now2])
    expect((await designs.look('finance')).designs.map(({ name }) => name)).toEqual(['by-hand', 'suppliers'])
  })

  test('another file than the one that Studio has named is not taken', async () => {
    const { designs } = world()
    const [one, two] = [await file('suppliers', 3), await file('suppliers', 4)]
    expect(await designs.takeOfStudio(await designNews(one), two)).toBe('other')
    expect(await designs.takeOfStudio(await designNews(one), one.slice(0, -20))).toBe('not_design')
    expect((await designs.look('finance')).designs).toEqual([])
  })
})

describe('what an email gets', () => {
  test('nothing at the beginning; then what the area has chosen; the package names another one', async () => {
    const { designs } = world()
    expect(await designs.of('finance', null)).toBeNull()
    await designs.take('finance', await file('suppliers', 3), ADA)
    await designs.take('finance', await file('claims', 1, RED), ADA)
    // a design that is here is not used before somebody has chosen it
    expect(await designs.of('finance', null)).toBeNull()
    expect(await designs.choose('finance', { design: 'suppliers', seen: null, ...why })).toBe('done')
    expect(await designs.of('finance', null)).toEqual({ name: 'suppliers', number: 3, design: GREEN, front: null })
    expect(await designs.of('finance', 'claims')).toMatchObject({ name: 'claims', number: 1 })
    // the named one is not here: the one of the area, and without a choice none
    expect(await designs.of('finance', 'nobody-has-it')).toMatchObject({ name: 'suppliers' })
    expect(await designs.of('sales', 'nobody-has-it')).toBeNull()
    expect(await designs.of('sales', 'claims')).toMatchObject({ name: 'claims' })
  })

  test('the page in front only where the area allows it, and from the next email on not any more', async () => {
    const { designs } = world()
    await designs.take('finance', await file('suppliers', 3), ADA)
    await designs.choose('finance', { design: 'suppliers', seen: null, ...why })
    expect(await designs.allowFront('finance', { address: 'http://www.northwind.test/', ...why })).toBe('no_page')
    expect(await designs.allowFront('finance', { address: FRONT, ...why })).toBe('done')
    expect(await designs.allowFront('finance', { address: FRONT, ...why })).toBe('same')
    expect((await designs.of('finance', null))!.front).toBe(FRONT)
    expect((await designs.of('sales', 'suppliers'))!.front).toBeNull()
    expect((await designs.look('finance')).fronts).toMatchObject([{ address: FRONT, reason: why.reason, addedByName: 'Ada' }])
    expect(await designs.forbidFront('finance', { address: FRONT, ...why })).toBe('done')
    expect(await designs.forbidFront('finance', { address: FRONT, ...why })).toBe('same')
    expect((await designs.of('finance', null))!.front).toBeNull()
    expect((await events()).slice(-2)).toEqual([['mail_front.allowed', { address: FRONT, reason: why.reason }, ADA], ['mail_front.forbidden', { address: FRONT, reason: why.reason }, ADA]])
  })

  test('two people choose at the same time: the second one is told', async () => {
    const { designs } = world()
    for (const [id, design] of [['suppliers', GREEN], ['claims', RED]] as const) await designs.take('finance', await file(id, 1, design), ADA)
    expect(await designs.choose('finance', { design: 'nobody-has-it', seen: null, ...why })).toBe('gone')
    const said = await Promise.all(['suppliers', 'claims'].map((design) => designs.choose('finance', { design, seen: null, ...why })))
    expect(said.toSorted()).toEqual(['changed', 'done'])
    const { choice } = await designs.look('finance')
    now = new Date('2027-01-05T09:01:00Z')
    expect(await designs.choose('finance', { design: choice!.design, seen: choice!.setAt, ...why })).toBe('same')
    expect(await designs.choose('finance', { design: null, seen: choice!.setAt, ...why })).toBe('done')
    expect(await designs.of('finance', null)).toBeNull()
    // the record says what it was before, and why
    const { design } = choice!
    expect((await events()).filter(([type]) => type === 'mail_design.chosen')).toEqual([
      ['mail_design.chosen', { design, before: null, reason: why.reason }, ADA], ['mail_design.chosen', { design: null, before: design, reason: why.reason }, ADA],
    ])
  })

  test('a file that somebody changed in the database draws no email, and the program says so once', async () => {
    const { designs, warned } = world()
    await designs.take('finance', await file('suppliers', 3), ADA)
    await designs.take('finance', await file('claims', 1, RED), ADA)
    await designs.choose('finance', { design: 'suppliers', seen: null, ...why })
    // the file of another design, which is signed too, under this name
    await sql`update mail_designs set file = (select file from mail_designs where name = 'claims') where name = 'suppliers'`
    const { designs: after, warned: said } = world()
    expect(await after.of('finance', null)).toBeNull()
    expect(await after.of('finance', null)).toBeNull()
    expect(said).toEqual([{ event: 'mail_design_not_used', design: 'suppliers', number: 3, why: 'other' }])
    expect((await after.look('finance')).designs.map(({ name, notUsed }) => [name, notUsed])).toEqual([['claims', null], ['suppliers', 'other']])
    expect(warned).toEqual([])
    await sql`update mail_designs set file = decode('00', 'hex') where name = 'suppliers'`
    expect((await world().designs.look('finance')).designs.map(({ notUsed }) => notUsed)).toEqual([null, 'not_design'])
  })

  test('a key that was taken back draws no email after a minute, and at once where the settings say so', async () => {
    const keys = { trusted: [trusted] }
    const { designs, warned } = world({ trusted: [], pageKeys: keys })
    await designs.take('finance', await file('suppliers', 3), ADA)
    expect(await designs.of('finance', 'suppliers')).toMatchObject({ number: 3 })
    keys.trusted = [{ ...trusted, state: 'revoked' }]
    expect(await designs.of('finance', 'suppliers')).toBeNull()
    expect(warned).toEqual([{ event: 'mail_design_not_used', design: 'suppliers', number: 3, why: 'key_revoked' }])
  })
})
