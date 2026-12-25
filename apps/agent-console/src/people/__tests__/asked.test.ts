import { expect, test } from 'bun:test'
import { askedOf, EVERY_KEY, EVERYBODY, keysQuery, peopleQuery, searchFor } from '../asked.ts'

const read = (text: string) => askedOf(new URLSearchParams(text))

test('the address holds what is asked of both lists, and the same address asks the same', () => {
  for (const text of ['', '?person=ada', '?person=%C3%84nne&role=finance-lead&after=p-1', '?person=ada&key=shop&only=working&before=2026-12-25T10%3A00%3A00.000Z%7Ek-1']) {
    const { people, keys } = read(text)
    expect(searchFor(people, keys)).toBe(text)
  }
})

test('what nobody knows counts as nothing', () => {
  expect(read('role=A%20B&only=ended&person=%20&for=x')).toEqual({ people: EVERYBODY, keys: EVERY_KEY })
})

test('the questions for the Runtime', () => {
  expect(peopleQuery(EVERYBODY)).toEqual({ limit: 50 })
  expect(keysQuery(EVERY_KEY)).toEqual({ limit: 50 })
  const { people, keys } = read('person=%20ada%20&role=approver&after=p-1&key=nxr_3&only=working&before=x~y')
  expect(peopleQuery(people)).toEqual({ search: 'ada', role: 'approver', after: 'p-1', limit: 50 })
  expect(keysQuery(keys)).toEqual({ search: 'nxr_3', only: 'working', before: 'x~y', limit: 50 })
})
