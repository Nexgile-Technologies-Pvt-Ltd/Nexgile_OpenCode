import { describe, expect, test } from 'bun:test'
import { asRead, canBeOne, readDigests } from '../reads-alike.ts'

const isOne = (a: string[], b: string[]): boolean => {
  const digests = readDigests()
  return digests('finance', 'pay', a)[0] === digests('finance', 'pay', b)[0] && canBeOne(a, b) && canBeOne(b, a)
}

describe('two numbers that a person reads as one', () => {
  const spellings = ['RE-2027-0815', 'RE 2027 0815', 're-2027-0815', 'RE-2027/0815', 'RE_2027.0815', 'RE-2O27-O8I5', 'Re-2027-08l5', ' RE – 2027 – 0815 ', 'RE-20270815', 'RE20270815']
  for (const other of spellings) test(`RE-2027-0815 and ${other}`, () => expect(isOne(['C-7', 'RE-2027-0815'], ['c 7', other])).toBe(true))
  test.each([['4711', '0004711'], ['4711', '#4711'], ['INV.58', 'INV-S8'], ['Rechnung4711', 'RECHNUNG 4711'], ['Ä-12', 'ä 12']])('%s and %s', (a, b) => expect(isOne([a], [b])).toBe(true))
})

describe('two numbers that are two', () => {
  test.each([
    ['another number', 'RE-2027-0815', 'RE-2027-0816'],
    ['another year', 'RE-2027-0815', 'RE-2026-0815'],
    ['another letter in front', 'A-17', 'C-17'],
    ['digits that changed places', 'RE-2027-0815', 'RE-2027-0851'],
    ['line 1, position 12, and line 11, position 2', '4711-1-12', '4711-11-2'],
    ['one sign between two digits that says another number', '12-345', '123-45'],
    ['two amounts', '12.5', '125'],
    ['two records of a program', '0015g00000abcDE', '0015g00000abcDe'],
    ['two payments of a program', 'pi_3MtwBwLkdIwHu7ix28a3tqPa', 'pi_3MtwBwLkdIwHu7ix28a3tqpa'],
    ['only signs', '+', '-'],
  ])('%s', (_, a, b) => expect(isOne([a], [b])).toBe(false))
  test('the same number of another supplier', () => expect(isOne(['C-7', 'RE-1'], ['C-9', 'RE-1'])).toBe(false))
  test('the parts do not run into each other', () => expect(isOne(['A1', '2'], ['A', '12'])).toBe(false))
  test('another action and another area', () => {
    const digests = readDigests()
    expect(new Set([digests('finance', 'pay', ['1'])[0], digests('finance', 'refund', ['1'])[0], digests('sales', 'pay', ['1'])[0]]).size).toBe(3)
  })
})

test('a key of which only a sign is left, or nothing, can be the same: nobody knows it', () => {
  expect(canBeOne(['DE02 1203 0000', 'RE-1'], ['[iban 1 kfzqt]', 're 1'])).toBe(true)
  expect(canBeOne(['C-7', 'RE-2027-0815'], [])).toBe(true)
  expect(canBeOne(['C-7', 'RE-2027-0815'], ['C-7'])).toBe(false)
})

test('a list in a key, a long one and one that is empty but for its brackets', () => {
  expect(asRead('["A-1","B-2"]')).toBe('A182')
  expect(asRead(`sha256:${'a1'.repeat(32)}`)).toBe(asRead(`SHA256:${'A1'.repeat(32)}`))
  expect(asRead('[]')).toBe('=[]')
})

test('with the keys of the Runtime the digest says nothing to whoever has a copy, and is found after a change of the key', () => {
  const key = (byte: number) => new Uint8Array(32).fill(byte)
  const before = readDigests({ current: 'k1', keys: new Map([['k1', key(1)]]) })('finance', 'pay', ['RE-1'])
  const after = readDigests({ current: 'k2', keys: new Map([['k1', key(1)], ['k2', key(2)]]) })('finance', 'pay', ['re 1'])
  expect(before).toHaveLength(1)
  expect(after.map((digest) => digest.split(':')[0])).toEqual(['k2', 'k1'])
  expect(after).toContain(before[0])
  expect(readDigests()('finance', 'pay', ['RE-1'])[0]).not.toBe(before[0].split(':')[1]!)
})
