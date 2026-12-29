/** The keys of releases that people trust on a page, in a Runtime with several copies of its program (FIN-6, #2101). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { generateKeys, readPublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import { renewOnce } from '../../keys/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { listAreaEvents, PROGRAM_ROLE, putPerson } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ASK_DAYS, StudioTrust, type StudioTrustOptions } from '../index.ts'

let t: TestStore
let sql: SQL
let [house, other, third] = [{ publicKey: '', id: '' }, { publicKey: '', id: '' }, { publicKey: '', id: '' }]
async function newKey() {
  const { public_key: publicKey } = await generateKeys()
  return { publicKey, id: (await readPublicKey(publicKey))!.id }
}
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  for (const id of ['ada', 'ben', 'cleo']) await t.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: null, name: id, at: new Date() }))
  ;[house, other, third] = [await newKey(), await newKey(), await newKey()]
})
beforeEach(async () => {
  now = Date.parse('2027-03-01T08:00:00Z')
  await sql`delete from studio_trust where answers is not null`
  await sql`delete from studio_trust`
  await sql`update areas set studio_trust = 0`
  await sql`delete from area_events where type like 'studio.%'`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

let now = 0
const DAY = 86_400_000
const keysOf = (...names: string[]): RuntimeKeys => ({ current: names[0]!, keys: new Map(names.map((name) => [name, new Uint8Array(32).fill(name.charCodeAt(0))])) })
const inFile = (publicKey: string, name: string, state: TrustedKey['state'] = 'active'): TrustedKey => ({ name, public_key: publicKey, state })

async function copy(more: Partial<StudioTrustOptions> = {}) {
  const warned: Array<Record<string, unknown>> = []
  const trust = new StudioTrust({ store: t.store, clock: { now: () => new Date(now) }, keys: keysOf('one'), inFile: [], isOn: true, log: { info: () => {}, warn: (event, details) => void warned.push({ event, ...details }) }, ...more })
  await trust.look()
  return { trust, warned }
}
const counting = ({ trusted }: StudioTrust) => trusted.map(({ name, state }) => `${name} ${state}`)
const events = async (area: string) => (await t.store.inArea(area, (tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type }) => type.startsWith('studio.')).map(({ type, details, actor }) => ({ type, details, actor })).toReversed()
const askFor = async (trust: StudioTrust, name = '2027', publicKey = house.publicKey, by = 'ada'): Promise<number> => {
  const asked = await trust.ask({ name, publicKey }, by, 'New releases')
  if (asked.kind !== 'asked') throw new Error(asked.kind)
  return asked.request
}

describe('two people', () => {
  test('one asks and nothing counts, another one agrees and it counts here at once, in another copy with its next look, and after a new start', async () => {
    const [one, two] = [(await copy()).trust, (await copy()).trust]
    let heard = 0
    two.onChange(() => heard++)
    const request = await askFor(one)
    expect([counting(one), one.now.requests.map(({ name, by, signingKey }) => [name, by, signingKey])]).toEqual([[], [['2027', 'ada', house.id]]])
    expect(await one.answer(request, true, 'ben', 'It is ours')).toEqual({ kind: 'done' })
    expect(counting(one)).toEqual(['2027 active'])
    expect(counting(two)).toEqual([])
    await two.look()
    expect([counting(two), heard, two.now.requests]).toEqual([['2027 active'], 1, []])
    await two.look()
    expect(heard).toBe(1)
    expect((await copy()).trust.now.keys).toMatchObject([{ signingKey: house.id, asked: { by: 'ada', reason: 'New releases' }, agreed: { by: 'ben', reason: 'It is ours' }, ended: null }])
  })

  test('whoever asked cannot agree, also not through another copy, and can take the request back', async () => {
    const [one, two] = [(await copy()).trust, (await copy()).trust]
    const request = await askFor(one)
    expect(await one.answer(request, true, 'ada', 'Yes')).toEqual({ kind: 'own' })
    expect(await two.answer(request, true, 'ada', 'Yes')).toEqual({ kind: 'own' })
    expect(counting(one)).toEqual([])
    expect(await one.answer(request, false, 'ada', 'The wrong one')).toEqual({ kind: 'done' })
    expect([one.now.requests, await one.answer(request, true, 'ben', 'Yes')]).toEqual([[], { kind: 'gone' }])
  })

  test('two agree at the same moment: it counts once, and the record says it once', async () => {
    const copies = await Promise.all([copy(), copy(), copy()])
    const request = await askFor(copies[0]!.trust)
    const answers = await Promise.all([copies[1]!.trust.answer(request, true, 'ben', 'Yes'), copies[2]!.trust.answer(request, false, 'cleo', 'No'), copies[0]!.trust.answer(request, true, 'cleo', 'Yes')])
    expect(answers.filter(({ kind }) => kind === 'done')).toHaveLength(1)
    expect(answers.filter(({ kind }) => kind === 'gone')).toHaveLength(2)
    await Promise.all(copies.map(({ trust }) => trust.look()))
    expect(new Set(copies.map(({ trust }) => counting(trust).join())).size).toBe(1)
    expect((await events('finance')).map(({ type }) => type)).toHaveLength(2)
  })

  test('a request that is too old says so, and a new one can be made', async () => {
    const { trust } = await copy()
    const request = await askFor(trust)
    now += ASK_DAYS * DAY
    expect(trust.now.requests).toHaveLength(1)
    now += 1000
    expect(trust.now.requests).toHaveLength(0)
    expect(await trust.answer(request, true, 'ben', 'Yes')).toEqual({ kind: 'too_old' })
    const next = await askFor(trust, '2027', house.publicKey, 'ben')
    expect(await trust.answer(next, true, 'ada', 'Yes')).toEqual({ kind: 'done' })
    // the old one is over with it
    expect([counting(trust), trust.now.requests, await trust.answer(request, true, 'cleo', 'Yes')]).toEqual([['2027 active'], [], { kind: 'gone' }])
  })

  test('one alone takes it back: it is revoked everywhere, stays known, and counts again after two people have said so', async () => {
    const [one, two] = [(await copy()).trust, (await copy()).trust]
    await one.answer(await askFor(one), true, 'ben', 'Yes')
    expect(await two.end(house.id, 'ada', 'It leaked')).toBe(true)
    await one.look()
    for (const trust of [one, two]) expect([counting(trust), trust.known.map(({ name, state }) => `${name} ${state}`)]).toEqual([['2027 revoked'], ['2027 active']])
    expect(await one.end(house.id, 'ada', 'Once more')).toBe(false)
    expect(await one.end(other.id, 'ada', 'Never seen')).toBe(false)
    await one.answer(await askFor(one), true, 'cleo', 'It was another one')
    expect(counting(one)).toEqual(['2027 active'])
  })
})

describe('what cannot be asked for', () => {
  test('no key, a private one, one that counts, one that waits, and a name that another key has', async () => {
    const { trust } = await copy({ inFile: [inFile(third.publicKey, 'Finance')] })
    const ask = async (name: string, publicKey: string) => (await trust.ask({ name, publicKey }, 'ada', 'why')).kind
    expect(await ask('x', 'nothing')).toBe('not_a_key')
    expect(await ask('x', (await generateKeys()).private_key)).toBe('private_key')
    expect(await ask('x', third.publicKey)).toBe('in_file')
    // with a space, with wide letters or with "fi" as one letter it would look the same to whoever agrees
    for (const name of [' finance', 'ＦＩＮance', 'ﬁnance']) expect(await ask(name, house.publicKey)).toBe('name_taken')
    await askFor(trust)
    // the text alone, without the two lines around it, is the same key
    expect(await ask('y', house.publicKey.replace(/-----.*-----/g, '').trim())).toBe('asked_before')
    const waits = await askFor(trust, '2027', other.publicKey)
    await trust.answer(trust.now.requests[0]!.request, true, 'ben', 'Yes')
    expect(await ask('y', house.publicKey)).toBe('trusted')
    // it had no other name beside it when it was asked for, and has one now
    expect((await trust.answer(waits, true, 'ben', 'Yes')).kind).toBe('name_taken')
    expect((await trust.answer(99, true, 'ben', 'Yes')).kind).toBe('gone')
  })
})

describe('the settings file stands above the page', () => {
  test('what it says about a key holds, whatever the page says about the same one', async () => {
    const { trust } = await copy()
    const [first, second] = [await askFor(trust), await askFor(trust, '2028', other.publicKey)]
    await trust.answer(first, true, 'ben', 'Yes')
    const later = (await copy({ inFile: [inFile(house.publicKey, 'House', 'revoked'), inFile(other.publicKey, 'Other')] })).trust
    expect([counting(later), later.known, later.now.requests, [...later.now.inFile.keys()].sort()]).toEqual([[], [], [], [house.id, other.id].sort()])
    expect((await later.answer(second, true, 'ben', 'Yes')).kind).toBe('in_file')
  })

  test('without "studio.onPages" nothing of the page counts, and nothing can be asked, but what is here stays readable', async () => {
    const { trust } = await copy()
    const request = await askFor(trust, '2028', other.publicKey)
    await trust.answer(await askFor(trust), true, 'ben', 'Yes')
    const off = (await copy({ isOn: false })).trust
    expect([counting(off), off.known.map(({ name }) => name)]).toEqual([[], ['2027']])
    expect(await off.ask({ name: 'x', publicKey: third.publicKey }, 'ada', 'why')).toEqual({ kind: 'off' })
    expect(await off.answer(request, true, 'ben', 'Yes')).toEqual({ kind: 'off' })
    expect(await off.end(house.id, 'ben', 'why')).toBe(false)
  })
})

describe('whoever writes into the database', () => {
  test('a line without the right seal makes no key trusted, also one that was right for another key', async () => {
    const { trust } = await copy()
    const request = await askFor(trust)
    await sql`insert into studio_trust (change, kind, name, signing_key, answers, by_id, reason, at, key_id, seal) values (2, 'key_trusted', '2027', ${house.id}, ${request}, 'ben', '', now(), 'one', ${new Uint8Array(32)})`
    const forged = await copy()
    expect([counting(forged.trust), forged.warned]).toEqual([[], [expect.objectContaining({ event: 'studio_trust_not_ours', change: 2, why: expect.stringContaining('somebody has written into the database') })]])
    // it is said once
    await forged.trust.look()
    expect(forged.warned).toHaveLength(1)
    // and it is in nobody's way
    expect((await trust.answer(request, true, 'ben', 'Yes')).kind).toBe('done')
    // another key in the place of the one that two people have looked at
    await sql`update studio_trust set public_key = ${other.publicKey}, signing_key = ${other.id} where change = 1`
    expect(counting((await copy()).trust)).toEqual([])
  })

  test('taking away counts without a seal too, so that a lost key of the settings makes nothing trusted again', async () => {
    const { trust } = await copy()
    await trust.answer(await askFor(trust), true, 'ben', 'Yes')
    await trust.end(house.id, 'ada', 'It leaked')
    await sql`update studio_trust set key_id = 'gone' where kind = 'key_ended'`
    const later = await copy()
    expect([counting(later.trust), later.warned.map(({ why }) => why)]).toEqual([['2027 revoked'], ['it was sealed with the key "gone", which the settings do not have']])
  })

  test('"keys renew" seals every line anew, so the old key can go, and what is forged stays forged', async () => {
    const { trust } = await copy()
    await trust.answer(await askFor(trust), true, 'ben', 'Yes')
    await askFor(trust, '2028', other.publicKey)
    await sql`update studio_trust set name = 'changed' where change = 3`
    await trust.answer(await askFor(trust, '2029', third.publicKey), true, 'ben', 'Yes')
    const both = keysOf('two', 'one')
    const notOpened: string[] = []
    expect(await renewOnce({ store: t.store, keys: both, renewSession: () => null }, { notOpened: ({ use, id }) => void notOpened.push(`${use} ${id}`) })).toBe(4)
    expect(notOpened).toEqual(['studio_trust change 3'])
    const later = await copy({ keys: keysOf('two') })
    // nobody knows what line 3 said about the key before it. The one after it counts
    expect([counting(later.trust), later.trust.now.requests]).toEqual([['2027 revoked', '2029 active'], []])
  })

  test('a key that was taken back does not count again when somebody deletes that line, or makes another one of it', async () => {
    const { trust } = await copy()
    await trust.answer(await askFor(trust), true, 'ben', 'Yes')
    await trust.end(house.id, 'ada', 'It leaked')
    const agreeAgain = async (one: StudioTrust) => one.answer(await askFor(one), true, 'ben', 'We looked at it again')
    // the last line: every area has it in its record, so it was there
    await sql`delete from studio_trust where kind = 'key_ended'`
    const later = await copy()
    expect([counting(later.trust), later.trust.now.keys.map(({ ended }) => ended), later.warned]).toEqual([['2027 revoked'], ['lines_missing'], [{ event: 'studio_trust_lines_missing', change: 3, missing: 1 }]])
    expect(await later.trust.end(house.id, 'ada', 'again')).toBe(false)
    // a program that has read it goes on as it was, also when the areas do not know of it any more
    await sql`update areas set studio_trust = 2`
    await trust.look()
    expect([counting(trust), trust.seen]).toEqual([['2027 revoked'], 3])
    await sql`update areas set studio_trust = 3`
    // two people trust it again, with a number that nobody had, and it counts after a new start too
    expect(await agreeAgain(later.trust)).toEqual({ kind: 'done' })
    expect([...(await sql`select change from studio_trust order by change`)].map(({ change }: { change: number }) => change)).toEqual([1, 2, 4, 5])
    expect([counting(later.trust), counting((await copy()).trust)]).toEqual([['2027 active'], ['2027 active']])

    await later.trust.end(house.id, 'ada', 'It leaked again')
    await askFor(later.trust, '2028', other.publicKey)
    await sql`update studio_trust set kind = 'connected', organization = 'Acme', signing_key = null where change = 6`
    const last = await copy()
    expect([counting(last.trust), last.trust.now.requests.map(({ name }) => name), last.warned.map(({ event, change }) => [event, change])]).toEqual([['2027 revoked'], ['2028'], [['studio_trust_not_ours', 6], ['studio_trust_lines_missing', 3]]])
  })

  test('what somebody writes by hand comes into the record of no area', async () => {
    const { trust } = await copy()
    const request = await askFor(trust)
    await sql`insert into studio_trust (change, kind, name, signing_key, answers, by_id, reason, at, key_id, seal) values (2, 'key_trusted', '2027', ${house.id}, ${request}, 'ben', 'I looked at it', now(), 'one', ${new Uint8Array(32)})`
    await copy()
    expect((await events('finance')).map(({ type }) => type)).toEqual(['studio.key_asked'])
  })

  test('the program itself changes and deletes no line, except its seal', async () => {
    const { trust } = await copy()
    await askFor(trust)
    const tried = (query: string) => sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${PROGRAM_ROLE}`)
      await tx.unsafe(query)
    }).then(() => 'done', (err: Error) => err.message)
    expect(await tried(`update studio_trust set by_id = 'ben'`)).toContain('permission denied')
    expect(await tried('delete from studio_trust')).toContain('permission denied')
    expect(await tried(`update studio_trust set key_id = key_id`)).toBe('done')
  })
})

describe('the record of every area', () => {
  test('it says who asked, agreed and took back, and with whom the Runtime was connected, whichever copy writes it', async () => {
    const copies = await Promise.all([copy(), copy()])
    const { trust } = copies[0]!
    await t.store.asAdministrator((tx) => trust.noteIn(tx, 'connected', { name: 'Office server', organization: 'Acme' }, { kind: 'server', name: 'root' }))
    const request = await askFor(trust)
    await trust.answer(request, true, 'ben', 'It is ours')
    await trust.end(house.id, 'cleo', 'It leaked')
    await t.store.asAdministrator((tx) => trust.noteIn(tx, 'left', { name: 'Office server', organization: 'Acme' }, { kind: 'person', id: 'ada' }, 'We move'))
    await Promise.all(copies.map(({ trust: one }) => one.look()))
    const key = { name: '2027', key: house.id }
    for (const area of ['finance', 'sales']) {
      expect(await events(area)).toEqual([
        { type: 'studio.connected', details: { name: 'Office server', organization: 'Acme', by: 'server:root', reason: '' }, actor: { kind: 'system' } },
        { type: 'studio.key_asked', details: { ...key, by: 'ada', reason: 'New releases', request }, actor: { kind: 'person', id: 'ada' } },
        { type: 'studio.key_trusted', details: { ...key, by: 'ben', reason: 'It is ours', request }, actor: { kind: 'person', id: 'ben' } },
        { type: 'studio.key_ended', details: { ...key, by: 'cleo', reason: 'It leaked' }, actor: { kind: 'person', id: 'cleo' } },
        { type: 'studio.left', details: { name: 'Office server', organization: 'Acme', by: 'ada', reason: 'We move' }, actor: { kind: 'person', id: 'ada' } },
      ] as never)
    }
  })

  test('a copy that was killed before it wrote the record: the next one writes it once', async () => {
    const { trust } = await copy()
    await askFor(trust)
    await sql`update areas set studio_trust = 0 where id = 'sales'`
    await sql`delete from area_events where area_id = 'sales' and type like 'studio.%'`
    await Promise.all([copy(), copy()])
    expect([(await events('sales')).length, (await events('finance')).length]).toEqual([1, 1])
  })
})
