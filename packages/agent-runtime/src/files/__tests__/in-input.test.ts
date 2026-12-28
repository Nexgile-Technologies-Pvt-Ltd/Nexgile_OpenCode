import { expect, test } from 'bun:test'
import { fileIdsIn, filesStandingIn } from '../in-input.ts'

const id = (n: number) => `file-00000000-0000-4000-8000-00000000000${n}`

test('the files in a value whose shape nobody knows are found in their order, with the first place of each', () => {
  const value = { note: `see ${id(9)}`, letter: id(2), papers: [id(1), { scan: id(3) }, id(2)], none: null, count: 3 }
  expect([...filesStandingIn(value)]).toEqual([[id(2), 'letter'], [id(1), 'papers/0'], [id(3), 'papers/1/scan']])
  expect(fileIdsIn(value)).toEqual([id(2), id(1), id(3)])
  expect([...filesStandingIn(id(1))]).toEqual([[id(1), '']])
  expect(filesStandingIn({ letter: 'file-1', other: undefined }).size).toBe(0)
})

test('a value that is nested as deep as nobody can write it stops nothing', () => {
  let value: unknown = id(1)
  for (let at = 0; at < 100_000; at++) value = [value]
  expect(fileIdsIn(value)).toEqual([id(1)])
})
