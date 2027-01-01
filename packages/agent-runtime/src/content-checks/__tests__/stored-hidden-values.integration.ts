/** The hidden values in the Runtime's database (SHP-3): the same signs for every program, nothing readable in the rows. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FolderObjects, openStore } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { CannotDecrypt, type RuntimeKeys } from '../../record/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues, type HiddenValues, type OutsideCheckRequest, type ValueToHide } from '../index.ts'
import { dayToHide, keyOfDay } from '../days/kept.ts'
import { createSealer } from '../seal.ts'
import { openHiddenValue } from '../stored-hidden-values.ts'

const CARD = '4111 1111 1111 1111'
const OTHER_CARD = '5555 5555 5555 4444'
const keys = (...bytes: number[]): RuntimeKeys => ({ current: `key-${bytes[0]}`, keys: new Map(bytes.map((byte) => [`key-${byte}`, new Uint8Array(32).fill(byte)])) })
const card = (value: string): ValueToHide => ({ kind: 'card', key: value.replaceAll(' ', ''), value })
const email = (value: string): ValueToHide => ({ kind: 'email', key: value.toLowerCase(), value })
const name = (value: string): ValueToHide => ({ kind: 'name', key: value.toLowerCase(), value })
/** `[person 1.2 kfzqt]` as `person 1.2`. */
const plain = (signs: readonly string[]) => signs.map((sign) => sign.slice(1, -7))

let t: TestStore
let owner: SQL
let values: HiddenValues
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 2 })
  values = storedHiddenValues({ store: t.store, keys: keys(1) })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

let cases = 0
const newCase = (areaId = 'finance') => ({ areaId, caseId: `case-${++cases}` })

describe('hidden values in the database', () => {
  test('one value has one sign in its case, whatever its spelling, also for another program and after a restart', async () => {
    const ref = newCase()
    const signs = await values.signsFor(ref, [card(CARD), email('kim@example.com'), card('4111111111111111'), card(OTHER_CARD)])
    const tag = signs[0]!.slice(-6, -1)
    expect(signs).toEqual([`[card 1 ${tag}]`, `[email 1 ${tag}]`, `[card 1 ${tag}]`, `[card 2 ${tag}]`])

    const store = await openStore({ url: t.ownerUrl, objects: new FolderObjects(t.folder), allowOwner: true, connections: 2 })
    const restarted = storedHiddenValues({ store, keys: keys(1) })
    expect(await restarted.signsFor(ref, [card(OTHER_CARD), email('new@example.com'), card(CARD)])).toEqual([signs[3]!, `[email 2 ${tag}]`, signs[0]!])
    // as it was first written, for the action that needs it
    expect(await restarted.valuesOf(ref, signs)).toEqual(new Map([[signs[0]!, CARD], [signs[1]!, 'kim@example.com'], [signs[3]!, OTHER_CARD]]))
    await store.close()
  })

  test('twenty programs at the same moment give one value one sign, and no two values the same', async () => {
    const ref = newCase()
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => values.signsFor(ref, [card(CARD), email(`person-${i % 5}@example.com`), email('one@example.com')])))
    expect(new Set(all.map((signs) => signs[0])).size).toBe(1)
    expect(new Set(all.map((signs) => signs[2])).size).toBe(1)
    const emails = new Map(all.map((signs, i) => [`person-${i % 5}@example.com`, signs[1]!]))
    expect(all.every((signs, i) => signs[1] === emails.get(`person-${i % 5}@example.com`))).toBe(true)
    expect(new Set([...emails.values(), all[0]![2]!]).size).toBe(6)
    const back = await values.valuesOf(ref, [...emails.values()])
    for (const [address, sign] of emails) expect(back.get(sign)).toBe(address)
  })

  test('a sign means nothing in another case, in another area, with other letters or after its case was deleted', async () => {
    const [ref, other, sameNameInSales] = [newCase(), newCase(), { areaId: 'sales', caseId: `case-${cases - 1}` }]
    const [sign] = await values.signsFor(ref, [card(CARD)])
    const [otherSign] = await values.signsFor(other, [card(CARD)])
    const [salesSign] = await values.signsFor(sameNameInSales, [card(OTHER_CARD)])
    expect(new Set([sign, otherSign, salesSign]).size).toBe(3)
    for (const [where, what] of [[ref, otherSign], [ref, salesSign], [other, sign], [sameNameInSales, sign], [ref, sign!.replace(/.{5}\]$/, 'bbbbb]')], [ref, '[card 9 bbbbb]'], [ref, 'no sign']] as const) {
      expect((await values.valuesOf(where, [what!])).size).toBe(0)
    }
    await values.forget(ref)
    expect((await values.valuesOf(ref, [sign!])).size).toBe(0)
    expect((await values.valuesOf(sameNameInSales, [salesSign!])).get(salesSign!)).toBe(OTHER_CARD)
    // the old sign stands in the record: it is never given to another value
    const [next] = await values.signsFor(ref, [card(OTHER_CARD)])
    expect(next).toBe(sign!.replace('card 1', 'card 2'))
    await values.forget(newCase())
  })

  test('the rows hold no value that somebody could read, and no digest that somebody could try out', async () => {
    const ref = newCase()
    await values.signsFor(ref, [card(CARD), email('readable@example.com')])
    const rows = await owner`select to_jsonb(v)::text as row, encode(ciphertext, 'escape') as bytes from hidden_values v`
    const text = JSON.stringify(rows)
    expect(rows.length).toBeGreaterThan(1)
    for (const word of ['41111111', '4111 1111', 'readable', 'example.com', Buffer.from('41111111').toString('hex'), Buffer.from('4111 1111').toString('hex'), Bun.SHA256.hash('4111111111111111', 'hex') as string]) expect(text).not.toContain(word)
    // a digest and an id are signs by chance, and once in a hundred runs four of them are "4111"
    expect(text.replace(/[0-9a-f-]{32,}/g, '')).not.toContain('4111')
    // the same card in two cases: the rows do not show that it is the same
    const digests = (await owner`select digest from hidden_values where kind = 'card'`).map((row: { digest: string }) => row.digest)
    expect(new Set(digests).size).toBe(digests.length)
  })

  test('a row that was copied into another case does not open there', async () => {
    const [ref, thief] = [newCase(), newCase()]
    await values.signsFor(ref, [card(CARD)])
    const [sign] = await values.signsFor(thief, [card(OTHER_CARD)])
    await owner`update hidden_values set ciphertext = (select ciphertext from hidden_values where case_id = ${ref.caseId} and area_id = 'finance') where case_id = ${thief.caseId}`
    await expect(values.valuesOf(thief, [sign!])).rejects.toBeInstanceOf(CannotDecrypt)
  })

  test('after a change of the key a value keeps its sign, and new values take the new key', async () => {
    const ref = newCase()
    const [sign] = await values.signsFor(ref, [card(CARD)])
    const changed = storedHiddenValues({ store: t.store, keys: keys(2, 1) })
    const [again, next] = await changed.signsFor(ref, [card(CARD), card(OTHER_CARD)])
    expect([again, next]).toEqual([sign!, sign!.replace('card 1', 'card 2')])
    expect((await changed.valuesOf(ref, [again!, next!])).get(again!)).toBe(CARD)
    expect((await owner`select distinct key_id from hidden_values where case_id = ${ref.caseId}`).length).toBe(2)
  })

  test('an area that is not there, a store that is closed: an error, and never the value itself', async () => {
    const problem = await values.signsFor({ areaId: 'nowhere', caseId: 'x' }, [card(CARD)]).catch((error: unknown) => error)
    expect(problem).toMatchObject({ name: 'StoreError', code: 'refused' })
    expect(String(problem)).not.toContain('4111')
    expect(await values.signsFor(newCase(), [])).toEqual([])
  })

  test('5,000 addresses in one answer', async () => {
    const ref = newCase()
    const list = Array.from({ length: 5000 }, (_, i) => email(`person.${i}@example.com`))
    const started = performance.now()
    const signs = await values.signsFor(ref, list)
    const first = performance.now() - started
    expect(new Set(signs).size).toBe(5000)
    expect(await values.signsFor(ref, list)).toEqual(signs)
    expect((await values.valuesOf(ref, signs)).get(signs[4999]!)).toBe('person.4999@example.com')
    expect(first).toBeLessThan(5000)
    // the three together may take longer than the 5 seconds that a test has by itself
  }, 30_000)
})

describe('a value that nobody keeps (GRD-1)', () => {
  const gone = (value: ValueToHide): ValueToHide => ({ ...value, isKept: false })

  test('has one sign in its case, also after a restart and with a new key, and comes back for nobody', async () => {
    const ref = newCase()
    const signs = await values.signsFor(ref, [gone(card(CARD)), email('kim@example.com'), gone(card('4111111111111111')), gone(card(OTHER_CARD))])
    expect(plain(signs)).toEqual(['card 1', 'email 1', 'card 1', 'card 2'])
    const later = storedHiddenValues({ store: t.store, keys: keys(2, 1) })
    expect(await later.signsFor(ref, [gone(card(CARD))])).toEqual([signs[0]!])
    // the value beside it is there as before
    expect(await later.valuesOf(ref, signs)).toEqual(new Map([[signs[1]!, 'kim@example.com']]))
    expect(await later.allOf!(ref)).toEqual(new Map([[signs[1]!, 'kim@example.com']]))
    // whoever has the database and every key finds nothing in the row, not even how long the value was
    const rows = (await owner`select ciphertext, kind, number, key_id as "keyId" from hidden_values where case_id = ${ref.caseId} and kind = 'card' order by number`) as Array<{ ciphertext: Uint8Array; kind: 'card'; number: number; keyId: string }>
    expect(rows.map((row) => openHiddenValue(createSealer(keys(1)), ref, row))).toEqual(['', ''])
    expect(new Set(rows.map(({ ciphertext }) => ciphertext.length)).size).toBe(1)
  })

  test('twenty programs at once give it one sign, and one that a case kept before stays until the case is deleted', async () => {
    const ref = newCase()
    const all = await Promise.all(Array.from({ length: 20 }, () => values.signsFor(ref, [gone(card(CARD))])))
    expect(new Set(all.flat()).size).toBe(1)
    const before = newCase()
    const [sign] = await values.signsFor(before, [card(CARD)])
    expect(await values.signsFor(before, [gone(card(CARD))])).toEqual([sign!])
    expect((await values.valuesOf(before, [sign!])).get(sign!)).toBe(CARD)
    // the other way round: once it was thrown away, nobody writes it in later
    const after = newCase()
    const [thrown] = await values.signsFor(after, [gone(card(CARD))])
    expect(await values.signsFor(after, [card(CARD)])).toEqual([thrown!])
    expect((await values.valuesOf(after, [thrown!])).size).toBe(0)
  })

  test('a name that nobody keeps still has its own number, and the next one of the same person another', async () => {
    const ref = newCase()
    expect(plain(await values.signsFor(ref, [gone(name('Petra Klein')), name('Omar Haddad')]))).toEqual(['person 1', 'person 2'])
    expect(plain(await values.signsFor(ref, [name('Klein')]))).toEqual(['person 3'])
  })
})

describe('people in the database', () => {
  test('one person has one number in a case, for every program, after a restart and after a change of the key', async () => {
    const ref = newCase()
    const signs = await values.signsFor(ref, ['Petra Klein', 'Klein', 'Omar Haddad', 'PETRA KLEIN'].map(name))
    // the last one is another spelling only for the eye: it is the same key
    expect(plain(signs)).toEqual(['person 1', 'person 1.2', 'person 2', 'person 1'])
    const store = await openStore({ url: t.ownerUrl, objects: new FolderObjects(t.folder), allowOwner: true, connections: 2 })
    const restarted = storedHiddenValues({ store, keys: keys(2, 1) })
    const later = await restarted.signsFor(ref, ['P. Klein', 'Haddad', 'Klein', 'Nora Weiß'].map(name))
    expect(plain(later)).toEqual(['person 1.3', 'person 2.2', 'person 1.2', 'person 3'])
    // each sign stands for the exact words that were there
    expect([...(await restarted.valuesOf(ref, [...signs, ...later])).values()].toSorted()).toEqual(['Haddad', 'Klein', 'Nora Weiß', 'Omar Haddad', 'P. Klein', 'Petra Klein'])
    await store.close()
    // another case knows nothing of them
    expect(plain(await values.signsFor(newCase(), ['Klein', 'Petra Klein'].map(name)))).toEqual(['person 1', 'person 1.2'])
  })

  test('a name whose key is lost belongs to nobody that comes later, and nothing else stops', async () => {
    const ref = newCase()
    await values.signsFor(ref, [name('Petra Klein')])
    const without = storedHiddenValues({ store: t.store, keys: keys(3) })
    expect(plain(await without.signsFor(ref, ['Klein', 'Omar Haddad'].map(name)))).toEqual(['person 2', 'person 3'])
  })

  test('twenty programs at the same moment: a person keeps one number, and no two people share one', async () => {
    const ref = newCase()
    const people = ['Petra Klein', 'Omar Haddad', 'Nora Weiß', 'Ines Moreau', 'Tomás Rivas']
    const all = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
      const [first, last] = people[i % 5]!.split(' ')
      const [whole, short] = plain(await values.signsFor(ref, [people[i % 5]!, i < 10 ? last! : `${first![0]}. ${last}`].map(name)))
      return { who: i % 5, whole: whole!, short: short! }
    }))
    const numbers = new Map(all.map(({ who, whole }) => [who, whole]))
    expect(new Set(numbers.values()).size).toBe(5)
    for (const { who, whole, short } of all) {
      expect(whole).toBe(numbers.get(who)!)
      expect(short).toStartWith(`${whole}.`)
    }
    expect(new Set(all.map(({ short }) => short)).size).toBe(10)
  })

  test('after its personal data was deleted, a case gives no number a second time', async () => {
    const ref = newCase()
    const [klein, haddad] = await values.signsFor(ref, ['Petra Klein', 'Omar Haddad'].map(name))
    await values.forget(ref)
    const [next] = await values.signsFor(ref, [name('Klein')])
    expect(plain([next!])).toEqual(['person 3'])
    expect(await values.valuesOf(ref, [klein!, haddad!])).toEqual(new Map())
  })

  test('3,000 people in one answer, and one more in a case that knows them', async () => {
    const ref = newCase()
    const letters = (n: number) => String.fromCharCode(97 + (n % 26), 97 + (Math.floor(n / 26) % 26), 97 + (Math.floor(n / 676) % 26))
    const list = Array.from({ length: 3000 }, (_, i) => name(`Anna Be${letters(i)}mann`))
    let started = performance.now()
    const signs = await values.signsFor(ref, list)
    expect(new Set(signs).size).toBe(3000)
    expect(performance.now() - started).toBeLessThan(5000)
    started = performance.now()
    expect(plain(await values.signsFor(ref, [name('Beaaamann')]))).toEqual(['person 1.2'])
    expect(performance.now() - started).toBeLessThan(1000)
  }, 30_000)
})

describe('the content checks on the database', () => {
  test('hide a card on its way to a model and give it back to the action, also in another program', async () => {
    const ref = newCase()
    const checks = () => createContentChecks({ values: storedHiddenValues({ store: t.store, keys: keys(1) }), policyOf: () => DEFAULT_CONTENT_POLICY })
    const hidden = await checks().check({ ...ref, place: 'to_model', value: { note: `Refund ${CARD} please` } })
    expect(JSON.stringify(hidden.value)).not.toContain('4111')
    const back = await checks().reveal({ ...ref, value: hidden.value })
    // a card in the one spelling that every system takes
    expect(back.value).toEqual({ note: 'Refund 4111111111111111 please' })
    expect(back.unknown).toEqual([])
  })

  test('a kind that is not kept: the model reads its sign, the action does not get it back, and an outside check finds it as well', async () => {
    const ref = newCase()
    const policy = { ...DEFAULT_CONTENT_POLICY, notKept: ['card', 'phone'] as const, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, phone: 'hide' as const } } }
    const outside = [{ name: 'finds phones', timeoutMs: 1_000, places: new Set(['to_model'] as const), check: async ({ texts }: OutsideCheckRequest) => ({ values: texts.flatMap((text, at) => (text.includes('extension 77') ? [{ kind: 'phone' as const, text: at, start: text.indexOf('77'), end: text.indexOf('77') + 2 }] : [])), }) }]
    const checks = createContentChecks({ values, policyOf: () => policy, outside })
    const hidden = await checks.check({ ...ref, place: 'to_model', value: { note: `Refund ${CARD} please, or call extension 77` } })
    const words = JSON.stringify(hidden.value)
    expect(words).toMatch(/Refund \[card 1 \w+\] please, or call extension \[phone 1 \w+\]/)
    const back = await checks.reveal({ ...ref, value: hidden.value })
    expect(back.value).toEqual(hidden.value)
    expect(back.unknown.length).toBe(2)
  })
})

describe('days of a case (GRD-7)', () => {
  const EU = { monthFirst: false, year: 2026 }
  const day = (words: string): ValueToHide => {
    const { kept } = dayToHide(words, EU)
    return { kind: 'date', key: keyOfDay(kept), value: kept }
  }

  test('one day has one number, and each way to write it is a spelling, also after a restart', async () => {
    const ref = newCase()
    expect(plain(await values.signsFor(ref, [day('3 May 2026'), day('10.05.2026'), day('03.05.2026'), day('3 May 2026')]))).toEqual(['date 1', 'date 2', 'date 1.2', 'date 1'])
    const restarted = storedHiddenValues({ store: t.store, keys: keys(1) })
    const signs = await restarted.signsFor(ref, [day('2026-05-03'), day('10.05.2026'), day('4 May')])
    expect(plain(signs)).toEqual(['date 1.3', 'date 2', 'date 3'])
    expect([...(await restarted.valuesOf(ref, signs)).values()]).toEqual(['2026-05-03', '10.05.2026', '4 May'])
    expect([...(await restarted.daysOf(ref, 2)).keys()].map((sign) => sign.slice(1, -7))).toEqual(['date 3', 'date 2'])
  })

  test('twenty programs at the same moment move a case by the same, no row tells by how much, and it goes with the case', async () => {
    const ref = newCase()
    expect(await values.movedBy(ref, { make: false })).toBeNull()
    await values.signsFor(ref, [day('3 May 2026')])
    expect(await values.movedBy(ref, { make: false })).toBeNull()
    const moves = await Promise.all(Array.from({ length: 20 }, () => storedHiddenValues({ store: t.store, keys: keys(1) }).movedBy(ref, { make: true })))
    expect(new Set(moves.map((move) => JSON.stringify(move))).size).toBe(1)
    const { days, tag } = moves[0]!
    expect(Math.abs(days % 7)).toBe(0)
    expect(await values.movedBy(ref, { make: false })).toEqual({ days, tag })
    const rows = (await owner`select kind, number, encode(ciphertext, 'escape') as text from hidden_values where case_id = ${ref.caseId} order by kind`) as Array<{ kind: string; number: number; text: string }>
    expect(rows.map(({ kind }) => kind)).toEqual(['date', 'moved_by'])
    for (const { text } of rows) expect([text.includes(String(days)), text.includes('May')]).toEqual([false, false])
    // nobody reads it as a value of the case
    expect([...(await values.allOf!(ref)).values()]).toEqual(['3 May 2026'])
    await values.forget(ref)
    expect(await values.movedBy(ref, { make: false })).toBeNull()
  })

  test('a day that a model has worked out goes back by what its case is moved, and in another case it means nothing', async () => {
    const [ref, other] = [newCase(), newCase()]
    const [sign] = await values.signsFor(ref, [day('3 May 2026')])
    await values.signsFor(other, [day('3 May 2026')])
    const { days, tag } = (await values.movedBy(ref, { make: true }))!
    const shown = new Date(Date.UTC(2026, 4, 17 + days)).toISOString().slice(0, 10)
    const workedOut = `[date 0 ${tag} ${shown}]`
    expect(await values.valuesOf(ref, [sign!, workedOut])).toEqual(new Map([[sign!, '3 May 2026'], [workedOut, '2026-05-17']]))
    expect((await values.valuesOf(other, [workedOut])).size).toBe(0)
    expect((await values.valuesOf(ref, [workedOut.replace(tag, 'bbbbb')])).size).toBe(0)
  })
})

describe('many values at once', () => {
  test('a file of many people hides its values at once, also in a database that has not counted them yet', async () => {
    const ref = newCase()
    // it counts a table only some time after somebody has written into it
    await owner`alter table hidden_values set (autovacuum_enabled = false)`
    const many = Array.from({ length: 20_000 }, (_, i) => email(`person-${i}@example.com`))
    const began = performance.now()
    const signs = await values.signsFor(ref, many)
    expect(await values.signsFor(ref, [...many, card(CARD)])).toEqual([...signs, expect.stringMatching(/^\[card 1 /)])
    const back = await values.valuesOf(ref, signs)
    expect([back.size, back.get(signs[0]!), back.get(signs[19_999]!)]).toEqual([20_000, 'person-0@example.com', 'person-19999@example.com'])
    // about 1.5 seconds. Each value compared with all the others takes minutes
    expect(performance.now() - began).toBeLessThan(15_000)
    await owner`alter table hidden_values reset (autovacuum_enabled)`
  }, 120_000)
})
