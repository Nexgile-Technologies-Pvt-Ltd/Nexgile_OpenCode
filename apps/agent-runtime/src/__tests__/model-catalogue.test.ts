/** Which results of tests stand beside a model when there are many of them (MDL-4). Through HTTP: model-catalogue.integration.ts. */
import { expect, test } from 'bun:test'
import { headlineOf, type ResultOfModel, shortened } from '../model-catalogue.ts'

const result = (name: string, right: number, as = 'role') => ({ package: name, as, numbers: { tests: 10, right } }) as unknown as ResultOfModel

test('the newest twenty, and beyond them the newest of every package, so nothing with which the headline counts is missing', () => {
  // the newest first: 30 of one package, then two that were tested long ago, one of them later with a model for the easy requests
  const results = [...Array.from({ length: 30 }, (_, i) => result('post-room', 10 - (i % 3))), result('letters', 7, 'easy'), result('letters', 9), result('letters', 1), result('old', 4)]
  const kept = shortened(results)
  expect(kept).toHaveLength(23)
  expect(kept.slice(20).map(({ package: name, as, numbers }) => [name, as, numbers.right])).toEqual([['letters', 'easy', 7], ['letters', 'role', 9], ['old', 'role', 4]])
  expect(headlineOf(results)).toEqual({ tests: 30, right: 10 + 9 + 4, packages: 3, isPart: false })
  expect(headlineOf(kept)).toEqual(headlineOf(results))
})
test('of 300 packages it says those of 200, the newest first', () => expect(shortened(Array.from({ length: 300 }, (_, i) => result(`package-${i}`, 10))).map((one) => one.package)).toEqual(Array.from({ length: 200 }, (_, i) => `package-${i}`)))
test('only parts: the headline says so, and none at all is no number', () => {
  expect(headlineOf([result('letters', 7, 'easy')])).toEqual({ tests: 10, right: 7, packages: 1, isPart: true })
  expect(headlineOf([])).toBeNull()
})
