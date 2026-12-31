import { expect, test } from 'bun:test'
import { filterOf, queryOf, searchOf } from '../filter.ts'

const NOW = Date.parse('2026-12-25T10:00:00.000Z')
const read = (text: string) => filterOf(new URLSearchParams(text))

test('the address holds the choice, and the same address is the same choice', () => {
  for (const text of ['', '?who=me', '?who=role%3Afinance-lead&kind=question&within=7', '?search=INV-7+%C3%84&kind=approval', '?later=yes', '?later=yes&who=me&within=7']) expect(searchOf(read(text))).toBe(text)
  expect(searchOf(read('who=me'), '2027-01-01T00:00:00.000Z~id')).toBe('?who=me&after=2027-01-01T00%3A00%3A00.000Z%7Eid')
})

test('what nobody knows counts as nothing', () => {
  expect(read('who=you&kind=x&within=3')).toEqual({ search: '', who: '', kind: '', within: '', isLater: false })
  expect(read('who=role:A%20B&later=maybe')).toEqual({ search: '', who: '', kind: '', within: '', isLater: false })
})

test('the question for the Runtime', () => {
  expect(queryOf(read(''), null, NOW)).toEqual({})
  expect(queryOf(read('who=me&kind=approval'), null, NOW)).toEqual({ for: 'me', kind: 'approval' })
  expect(queryOf(read('search=%20INV-7%20'), null, NOW)).toEqual({ search: 'INV-7' })
  expect(queryOf(read('search=%20%20'), null, NOW)).toEqual({})
  expect(queryOf(read('later=yes&search=INV-7'), null, NOW)).toEqual({ later: 'yes', search: 'INV-7' })
  expect(queryOf(read('who=role:finance-lead&within=1'), 'x', NOW)).toEqual({ role: 'finance-lead', until: '2026-12-26T10:00:00.000Z', after: 'x' })
})
