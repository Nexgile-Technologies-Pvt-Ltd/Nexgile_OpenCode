/** How much newer documents count more, as the page says it (KNW-9). That its numbers are those of the package format is tested in scripts/__tests__/knowledge-base-page.test.ts. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type Age, ageOf, agesToMeasure, type AgesOfGroup, ageText, atPlace, daysTogether, halfText, isOwnAge, isSameAge, PLACES, placeOf, sumTexts, weightText, withoutDay, writtenAge, type WrittenAge, wrongAge } from '../age.ts'
import { scoreText } from '../score.ts'

const AGE: Age = { days: 400, floor: 0.3, day: 'field', field: 'valid from' }
const written = (more: Partial<WrittenAge> = {}): WrittenAge => ({ ...writtenAge(AGE), ...more })

describe('the slider', () => {
  test('each of its places is what it says, and goes back to the same place', () => {
    for (let place = 0; place <= PLACES.length; place++) expect(placeOf(atPlace(written(), place))).toBe(place)
    expect(PLACES.every(({ days, floor }, at) => at === 0 || days < PLACES[at - 1]!.days || floor < PLACES[at - 1]!.floor)).toBe(true)
  })

  test('at "not at all" the age counts no more, and whoever moves it again has the day of before', () => {
    const none = atPlace(written(), 0)
    expect([ageOf(none), ageOf(atPlace(none, 4))]).toEqual([null, AGE])
  })

  test('own numbers stand where one counts about as much, and are not changed by it', () => {
    const own = written({ days: '365', floor: '0,35' })
    expect([placeOf(own), isOwnAge(own), ageOf(own)]).toEqual([4, true, { ...AGE, days: 365, floor: 0.35 }])
    expect(ageOf(written({ days: '36,500' }))).toEqual({ ...AGE, days: 36_500 })
    expect([placeOf(written({ days: '36500', floor: '0.95' })), placeOf(written({ days: '1', floor: '0.05' }))]).toEqual([1, PLACES.length])
    expect(isOwnAge(written())).toBe(false)
    // while somebody writes, there is no number yet
    expect([placeOf(written({ days: '' })), placeOf(written({ days: '0' }))]).toEqual([1, 1])
  })
})

test('says which field is wrong, and nothing of one that does not count', () => {
  expect(wrongAge(written())).toBeUndefined()
  expect(wrongAge(written({ days: '0', field: '' }))?.at).toBe('days')
  expect(wrongAge(written({ floor: '1' }))?.at).toBe('floor')
  expect(wrongAge(written({ field: ' ' }))?.at).toBe('field')
  expect(wrongAge(written({ day: 'made', field: '' }))).toBeUndefined()
  expect(wrongAge(written({ counts: false, days: 'x' }))).toBeUndefined()
})

test('counts the documents without the day that counts, whichever way somebody writes the name of the field', () => {
  const days = { documents: 50, changed: 50, made: 9, fields: [{ name: 'valid from', documents: 9 }] }
  expect([withoutDay({ day: 'changed', field: '' }, days), withoutDay({ day: 'made', field: '' }, days), withoutDay({ day: 'field', field: ' Valid From' }, days), withoutDay({ day: 'field', field: 'Valid to' }, days), withoutDay({ day: 'made', field: '' }, null)]).toEqual([0, 41, 41, 50, null])
})

test('of several bases the numbers are together, without those that nobody has counted', () => {
  const base = (id: string, days: AgesOfGroup[number]['days'], age: Age | null = null): AgesOfGroup[number] => ({ id, age, days, seen: null })
  const all = [base('a', { documents: 3, changed: 3, made: 0, fields: [{ name: 'valid from', documents: 1 }] }), base('b', { documents: 5, changed: 4, made: 1, fields: [{ name: 'until', documents: 2 }, { name: 'valid from', documents: 5 }] }), base('c', null)]
  expect(daysTogether(all)).toEqual({ documents: 8, changed: 7, made: 1, fields: [{ name: 'valid from', documents: 6 }, { name: 'until', documents: 2 }] })
  expect([daysTogether([base('c', null)]), daysTogether([])]).toEqual([null, null])
})

test('compares "not at all" with what somebody tries, and asks nothing twice', () => {
  const none = [{ id: 'a', age: null, days: null, seen: null }]
  const some = [...none, { id: 'b', age: AGE, days: null, seen: null }]
  expect([agesToMeasure(AGE, none), agesToMeasure(null, some), agesToMeasure(undefined, some), agesToMeasure(undefined, none)]).toEqual([[null, AGE], [null], [null], []])
  expect([isSameAge(AGE, { ...AGE, field: 'Valid From' }), isSameAge(AGE, { ...AGE, days: 401 }), isSameAge(null, null), isSameAge(AGE, null)]).toEqual([true, false, true, false])
})

test('in words, in both languages', () => {
  const [en, de] = [textsOf('en'), textsOf('de')]
  expect(halfText(en, AGE).join(' ')).toBe('After 400 days half as much, never below 0.3.')
  expect(halfText(de, { days: 1, floor: 0.05 }).join(' ')).toBe('Nach 1 Tag halb so viel, nie unter 0,05.')
  expect([ageText(en, null), ageText(en, AGE), ageText(de, { ...AGE, days: 36_500, day: 'made', field: null })]).toEqual([
    'not at all', 'after 400 days half as much, never below 0.3, by the field “valid from”', 'nach 36.500 Tagen halb so viel, nie unter 0,3, nach dem Tag, an dem es entstand',
  ])
  expect([weightText(en, 0.954), weightText(de, 1), weightText(en, 0.628), scoreText(en, 0.628)]).toEqual(['× 0.95', '× 1,00', '× 0.62', '0.62'])
  // beside the part these are 0.99, × 0.79 and 0.79
  expect(sumTexts(en, { fits: 0.9999, weight: 0.7972, score: 0.7971 })).toEqual({ fits: '1.000', weight: '× 0.797', score: '0.797' })
  expect(sumTexts(de, { fits: 0.5, weight: 1, score: 0.5 })).toEqual({ fits: '0,500', weight: '× 1,000', score: '0,500' })
})
