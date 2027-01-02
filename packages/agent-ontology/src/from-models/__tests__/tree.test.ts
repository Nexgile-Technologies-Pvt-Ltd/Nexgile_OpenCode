/** Whether two formulas say the same: it decides if a number of a model is the one that the map has already (DRF-4). */
import { expect, test } from 'bun:test'
import { sameFormula } from '../tree.ts'

test.each([
  ['sum(total)', 'sum(total)'], ['sum(total)', ' sum( total ) '], ['sum(total)/count(id)', 'sum(total) / count(id)'], ['sum((total))', 'sum(total)'], ['total > 10 and (paid)', 'total>10 and paid'],
  ['sum(total', 'sum(total'], [undefined, undefined],
])('the same: %p and %p', (one, other) => {
  expect([sameFormula(one, other), sameFormula(other, one)]).toEqual([true, true])
})

test.each([
  ['sum(total)', 'sum(net)'], ['sum(total)', 'average(total)'], ['sum(a) / sum(b)', 'sum(b) / sum(a)'], ['(a - b) - c', 'a - (b - c)'], ['total > 10', 'total >= 10'], ['city = "Berlin"', 'city = "berlin"'],
  ['total > 10', undefined], ['sum(total', 'sum(total)'], ['count(id)', 'count(id) + 0'],
])('not the same: %p and %p', (one, other) => {
  expect([sameFormula(one, other), sameFormula(other, one)]).toEqual([false, false])
})
