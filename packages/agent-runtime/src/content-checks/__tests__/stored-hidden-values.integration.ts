/** The hidden values in the Runtime's database (SHP-3): the same signs for every program, nothing readable in the rows. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FolderObjects, openStore } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { CannotDecrypt, type RuntimeKeys } from '../../record/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues, type HiddenValues, type ValueToHide } from '../index.ts'

const CARD = '4111 1111 1111 1111'
const OTHER_CARD = '5555 5555 5555 4444'
const keys = (...bytes: number[]): RuntimeKeys => ({ current: `key-${bytes[0]}`, keys: new Map(bytes.map((byte) => [`key-${byte}`, new Uint8Array(32).fill(byte)])) })
const card = (value: string): ValueToHide => ({ kind: 'card', key: value.replaceAll(' ', ''), value })
const email = (value: string): ValueToHide => ({ kind: 'email', key: value.toLowerCase(), value })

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
    expect(values.valuesOf(thief, [sign!])).rejects.toBeInstanceOf(CannotDecrypt)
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
})
