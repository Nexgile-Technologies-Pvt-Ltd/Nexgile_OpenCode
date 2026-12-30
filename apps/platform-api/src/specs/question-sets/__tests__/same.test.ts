import { expect, test } from 'bun:test'
import { plainNumber } from '../same.ts'

test.each([
  [30, '30'], [100, '100'], [0, '0'], [24.0, '24'], [0.5, '0.5'], [10.1, '10.1'], [100.05, '100.05'], [-30, '-30'],
  [0.000001, '0.000001'], [0.0000001, '0'], [-0.0000001, '0'], [0.1 + 0.2, '0.3'], [1e12, '1000000000000'],
])('the number %p is written %p', (n, text) => expect(plainNumber(n)).toBe(text))
