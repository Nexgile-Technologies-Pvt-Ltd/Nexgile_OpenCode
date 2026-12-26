import { expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../index.ts'
import { DEPTH_MAX, isTooDeep } from '../depth.ts'

const lists = (levels: number, inside: Json = 'x'): Json => {
  let value = inside
  for (let level = 0; level < levels; level++) value = level % 2 === 0 ? [value] : { a: value }
  return value
}

test('a value may go as deep as the content checks look into it, and no level deeper', async () => {
  const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY })
  for (const levels of [0, 1, DEPTH_MAX - 1, DEPTH_MAX, DEPTH_MAX + 1, DEPTH_MAX + 2]) {
    const value = lists(levels)
    const { verdict } = await checks.check({ areaId: 'finance', caseId: 'c', place: 'input', value })
    expect([levels, isTooDeep(value), verdict]).toEqual([levels, levels > DEPTH_MAX, levels > DEPTH_MAX ? 'refuse' : 'pass'])
  }
})

test('the deepest place counts, wherever it is, and what is empty has a level too', () => {
  expect(isTooDeep([1, { a: 'x', b: [lists(DEPTH_MAX - 3), lists(DEPTH_MAX - 2)] }])).toBe(true)
  expect(isTooDeep([1, { a: 'x', b: [lists(DEPTH_MAX - 3), lists(DEPTH_MAX - 3)] }])).toBe(false)
  expect([isTooDeep(lists(DEPTH_MAX, [])), isTooDeep(lists(DEPTH_MAX - 1, {}))]).toEqual([true, false])
  for (const plain of [null, undefined, '', '['.repeat(1_000), 0, true, [], {}]) expect(isTooDeep(plain)).toBe(false)
})

test('a value that is deeper than a function can call itself, and one with many small parts', () => {
  expect(isTooDeep(lists(1_000_000))).toBe(true)
  expect(isTooDeep(Array.from({ length: 200_000 }, () => ({ a: [1] })))).toBe(false)
})
