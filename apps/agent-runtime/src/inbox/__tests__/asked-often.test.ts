import { expect, test } from 'bun:test'
import { stepsToRead } from '../asked-often.ts'

const steps = (...rows: Array<[upTo: string, decided: number, no?: number]>) => rows.map(([upTo, decided, no = 0]) => ({ upTo, decided, no }))

test('only the steps that take away a good part are read, and the last one, which has all', () => {
  expect(stepsToRead([])).toEqual([])
  expect(stepsToRead(steps(['50', 3]))).toEqual(steps(['50', 3]))
  // 5 is not worth a limit, 20 and 50 are, and 100 takes away hardly more than 50
  expect(stepsToRead(steps(['5', 12], ['20', 210], ['50', 380], ['100', 401, 1], ['1000', 409, 3], ['20000', 412, 5]))).toEqual(steps(['20', 210], ['50', 380], ['20000', 412, 5]))
})

test('with many that do, those stand there that take away most', () => {
  const all = steps(['1', 10], ['2', 20], ['5', 30], ['10', 40], ['20', 50], ['50', 60], ['100', 100])
  expect(stepsToRead(all)).toEqual(steps(['5', 30], ['10', 40], ['20', 50], ['50', 60], ['100', 100]))
  expect(stepsToRead(steps(['1', 1], ['2', 2], ['5', 3]))).toEqual(steps(['1', 1], ['2', 2], ['5', 3]))
})
