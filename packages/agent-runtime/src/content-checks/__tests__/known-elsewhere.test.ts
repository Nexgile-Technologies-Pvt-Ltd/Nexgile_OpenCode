/** A name that one place of a value gives away is hidden in every other place of it, where nothing says that it is one (#2410). */
import { afterAll, describe, expect, test } from 'bun:test'
import type { ContentRule, ContentShape, Json, PersonalFields } from '../../contracts/index.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../index.ts'
import type { MeaningFinder } from '../meaning/finder.ts'
import { saysEnough } from '../words-there.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())
const HIDES: Partial<Record<ContentShape, ContentRule>> = { name: 'hide', address: 'hide', user_name: 'hide' }
const checksWith = (rules = HIDES, finder: MeaningFinder = meanings, values = new MemoryHiddenValues(() => 'kfzqt')) => createContentChecks({ values, policyOf: () => parseContentPolicy({ places: { to_model: rules, from_outside: rules } }), meanings: finder })
const look = async (value: Json, { rules, personal, place = 'to_model' }: { rules?: typeof HIDES; personal?: PersonalFields; place?: 'to_model' | 'from_outside' } = {}) =>
  await checksWith(rules).check({ areaId: 'finance', caseId: 'c1', place, value, ...(personal && { personal }) })
const became = async (...asked: Parameters<typeof look>) => (await look(...asked)).value as Json

describe('a name that another place gives away', () => {
  test('has the same sign in both fields, whichever comes first, and is counted in both', async () => {
    const answer = await look({ a: 'Summer Rain, 4 pieces', b: 'My name is Summer Rain.' })
    expect(answer.value as Json).toEqual({ a: '[person 1 kfzqt], 4 pieces', b: 'My name is [person 1 kfzqt].' })
    expect(answer.found).toMatchObject([{ kind: 'name', count: 2, paths: ['/a', '/b'] }])
    expect(await became(['My name is Summer Rain.', { lines: [{ text: 'Summer Rain/ok' }, { text: 'the Summer Rainfall of May' }] }])).toEqual(['My name is [person 1 kfzqt].', { lines: [{ text: '[person 1 kfzqt]/ok' }, { text: 'the Summer Rainfall of May' }] }])
  })

  test('is hidden in every sentence of one text too, also when the small model has seen it in one of them only', async () => {
    const once: MeaningFinder = { ...meanings, find: async (texts, signal) => (await meanings.find(texts, signal)).map((hits) => hits.slice(0, 1)), harms: (texts, signal) => meanings.harms(texts, signal) }
    const checks = checksWith({ name: 'hide', organisation: 'hide' }, once)
    const hidden = async (value: string) => (await checks.check({ areaId: 'finance', caseId: 'c1', place: 'to_model', value })).value as string
    expect(await hidden('My name is Summer Rain, and I have a question. Summer Rain, 4 pieces')).toBe('My name is [person 1 kfzqt], and I have a question. [person 1 kfzqt], 4 pieces')
    expect(await hidden('I work at Contoso Logistics GmbH. The parcel of Contoso Logistics GmbH is late.')).toBe('I work at [organisation 1 kfzqt]. The parcel of [organisation 1 kfzqt] is late.')
  })

  test('also where a system says in which field the name stands', async () => {
    const value = { customer: { name: 'Summer Rain', state: 'Not Known' }, note: 'Summer Rain called at noon.' }
    expect(await became(value, { personal: { customer: { name: 'name' } }, place: 'from_outside' })).toEqual({ customer: { name: '[person 1 kfzqt]', state: 'Not Known' }, note: '[person 1 kfzqt] called at noon.' })
  })

  test('changes nothing where nobody gives it away', async () => {
    const value = { a: 'Summer Rain, 4 pieces', b: 'The order is on its way.' }
    expect(await became(value)).toEqual(value)
  })

  test('and one word of the language stays, because it is mostly no name there', async () => {
    const value = { a: 'Rain is likely on Monday.', b: 'My name is Rain.', c: 'Ask the admin.', d: 'created_by: admin' }
    const after = (await became(value)) as Record<string, string>
    expect([after.a, after.c]).toEqual([value.a, value.c])
  })

  test('is not looked for in the names of fields', async () => {
    const after = (await became({ 'Street Address': 'x', b: 'My name is Summer Rain.', 'Summer Rain': 'x' })) as object
    expect(Object.keys(after)).toEqual(['Street Address', 'b', '[person 1 kfzqt]'])
    // a program reads its fields by their names, also where somebody is called so
    expect(await became({ order_id: 7, text: 'user name: order_id', other: 'order_id is on holiday' })).toEqual({ order_id: 7, text: 'user name: [user 1 kfzqt]', other: '[user 1 kfzqt] is on holiday' })
  })

  test('is no other thing where it is a part of a longer one', async () => {
    const [name, address] = (await became(['My name is Summer Rain.', 'I live at 12 Summer Rain Street, Springfield, IL 62704.'])) as string[]
    expect([name, address]).toEqual(['My name is [person 1 kfzqt].', 'I live at [address 1 kfzqt].'])
  })

  test('is refused by the same rule', async () => {
    expect(await look({ a: 'Summer Rain, 4 pieces', b: 'My name is Summer Rain.' }, { rules: { name: 'refuse' } })).toMatchObject({ verdict: 'refuse', found: [{ kind: 'name', rule: 'refuse', count: 2 }] })
  })

  test('is found without a second question to the small model', async () => {
    let asked = 0
    const counts: MeaningFinder = { ...meanings, find: (texts, signal) => (asked++, meanings.find(texts, signal)), harms: (texts, signal) => meanings.harms(texts, signal) }
    await checksWith(HIDES, counts).check({ areaId: 'finance', caseId: 'c1', place: 'to_model', value: ['Summer Rain, 4 pieces', 'My name is Summer Rain.'] })
    expect(asked).toBe(1)
  })
})

test('which words say enough by themselves', () => {
  for (const name of ['Summer Rain', 'Max von der Heide', 'RAIN, SUMMER', 'ليلى حداد', 'Ann-Sophie O\'Neill', '"Kim" Example']) expect([name, saysEnough('name', name)]).toEqual([name, true])
  for (const name of ['Rain', 'not known', 'Rain, 4', 'the Rain', '名前', '']) expect([name, saysEnough('name', name)]).toEqual([name, false])
  for (const address of ['Hafenstraße 12', '12 Main Street', '24103 Kiel']) expect([address, saysEnough('address', address)]).toEqual([address, true])
  for (const address of ['Kiel', '12', 'A 7']) expect([address, saysEnough('address', address)]).toEqual([address, false])
  for (const [name, enough] of [['admin', false], ['pklein', false], ['p.klein', true], ['klein_7', true]] as const) expect([name, saysEnough('user_name', name)]).toEqual([name, enough])
  expect(saysEnough('iban', 'DE89 3704 0044 0532 0130 00')).toBe(false)
})
