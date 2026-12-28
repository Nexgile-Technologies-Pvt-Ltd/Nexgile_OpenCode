import { expect, test } from 'bun:test'
import { askedOf, EVERYBODY, linksQuery, searchFor } from '../asked.ts'

const read = (text: string) => askedOf(new URLSearchParams(text))

test('the address holds what is asked of the list, and the same address asks the same', () => {
  for (const text of ['', '?who=mia', '?who=%C3%84nne&state=not_linked&channel=teams&after=2026-12-25T10%3A00%3A00.000Z%7El-1']) expect(searchFor(read(text))).toBe(text)
})

test('what nobody knows counts as nothing', () => {
  expect(read('who=%20&state=perhaps&for=x')).toEqual(EVERYBODY)
})

test('the question for the Runtime', () => {
  expect(linksQuery(EVERYBODY)).toEqual({ limit: 50 })
  expect(linksQuery(read('who=%20mia%20&state=linked&channel=slack&after=x~y'))).toEqual({ search: 'mia', state: 'linked', channel: 'slack', after: 'x~y', limit: 50 })
})
