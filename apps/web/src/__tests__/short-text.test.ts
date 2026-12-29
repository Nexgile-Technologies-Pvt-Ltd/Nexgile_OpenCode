import { expect, test } from 'bun:test'
import { shortText } from '../short-text'

test('a text is cut to its room with "…", and never through an emoji', () => {
  expect(shortText('Night', 5)).toBe('Night')
  expect(shortText('Nights', 5)).toBe('Nigh…')
  expect(shortText('', 5)).toBe('')
  expect(shortText('Nig🏨 and day', 5)).toBe('Nig…')
  expect(shortText('Ni🏨 and day', 5)).toBe('Ni🏨…')
  expect(shortText('Nig🏨', 5)).toBe('Nig🏨')
  for (let max = 1; max < 12; max++) expect(shortText('🏨🏨a🏨🏨🏨', max).isWellFormed()).toBe(true)
})
