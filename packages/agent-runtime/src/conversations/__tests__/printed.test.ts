import { expect, test } from 'bun:test'
import { printed } from '../sheets.ts'

test('a list that a program has printed has the numbers that it printed, each with all of its digits', () => {
  expect(printed({ output: '[{"order":1234567890123456789,"total":1234567890123456.78,"lines":2}]\n' })).toEqual([{ order: '1234567890123456789', total: '1234567890123456.78', lines: 2 }])
  expect(printed({ output: 'No list, 1234567890123456789' })).toBe('No list, 1234567890123456789')
})
