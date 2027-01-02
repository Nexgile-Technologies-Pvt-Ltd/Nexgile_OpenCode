import { expect, test } from 'bun:test'
import { withFilesOnTheWay } from '../files-on-the-way'

test('counts the files of each chat, and forgets a chat that has none', () => {
  const two = withFilesOnTheWay(withFilesOnTheWay(withFilesOnTheWay({}, 'a', 1), 'a', 1), 'b', 1)
  expect(two).toEqual({ a: 2, b: 1 })
  expect(withFilesOnTheWay(withFilesOnTheWay(two, 'a', -1), 'b', -1)).toEqual({ a: 1 })
  expect(withFilesOnTheWay({}, 'a', -1)).toEqual({})
})
