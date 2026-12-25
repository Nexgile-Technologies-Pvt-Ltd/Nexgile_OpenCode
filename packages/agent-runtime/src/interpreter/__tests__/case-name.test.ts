/** How a case is called, and what a run is about that another one starts (CNS-3, #1529). */
import { expect, test } from 'bun:test'
import { nameOfCase, shortened, subjectOf } from '../case-name.ts'
import { packageWith, workflowFile } from './made-up.ts'

const withKey = (key: string) => {
  const [path, text] = workflowFile('inner', '- { id: over, title: O, kind: end, result: done }')
  return packageWith([path, text.replace('case: { key: "${run.id}" }', () => `case: { key: ${JSON.stringify(key)} }`)])
}

test('the same work in another spelling is the same case', () => {
  expect(nameOfCase('INV-1')).toBe('INV-1')
  expect(nameOfCase('  INV-1\t ')).toBe('INV-1')
  expect(nameOfCase(7)).toBe('7')
  expect(nameOfCase(true)).toBe('true')
  expect(nameOfCase(' \n')).toBe('')
})

test('a key of 500 letters stays; a longer one is cut between two letters, and two of them stay two', () => {
  const letters = '😀'.repeat(500)
  expect(shortened(letters)).toBe(letters)
  const [one, two] = [shortened(`${letters}1`), shortened(`${letters}2`)]
  expect(one).toMatch(/^(😀){400}… [0-9a-f]{64}$/u)
  expect(two).not.toBe(one)
  expect(shortened(`${letters}1`)).toBe(one)
})

test('what no text of the database can be is written in another way', () => {
  expect(shortened('a\u0000b')).toMatch(/^a\ufffdb… [0-9a-f]{64}$/)
  expect(shortened('a\ud800')).toMatch(/^a\ufffd… [0-9a-f]{64}$/)
  expect(shortened('a\u0000b')).not.toBe(shortened('a\ufffd\u0000'))
})

test.each([
  ['${input.invoiceId}', { invoiceId: ' INV-7 ' }, 'INV-7'],
  ['lower(${input.invoiceId})', { invoiceId: 'INV-7' }, 'inv-7'],
  ['len(${input.invoiceId})', { invoiceId: 'INV-7' }, '5'],
  // says nothing of its own
  ['${run.id}', { invoiceId: 'INV-7' }, null],
  ['lower(${run.id})', { invoiceId: 'INV-7' }, null],
  ['${input.invoiceId}', { invoiceId: '  ' }, null],
  // cannot be calculated, or is no expression at all: `check` says so, and a run begins all the same
  ['${input.invoiceId}', {}, null],
  ['number(${input.invoiceId})', { invoiceId: 'seven' }, null],
  ['Invoice ${input.invoiceId}', { invoiceId: 'INV-7' }, null],
])('%s with %j is about %j', (key, input, subject) => {
  expect(subjectOf(withKey(key), 'inner', input)).toBe(subject)
})
