import { expect, test } from 'bun:test'
import { rowOf } from '../last-read'
import type { WalkAround } from '../walk-store'

const refs = (...numbers: number[]) => numbers.map((n) => ({ id: `${n}`, key: `FB-${n}`, title: '' }))
const place = (isIn: boolean, previous: number[], next: number[]): WalkAround => ({ total: 9, ahead: 3, isIn, previous: refs(...previous), next: refs(...next) })
const rows = (...numbers: number[]) => numbers.map((n) => `FB-${n}`)

test('the row of the one that was read last; more rows are read until it is there', () => {
  expect(rowOf({ key: 'FB-5', place: place(true, [6], [4]) }, rows(9, 5, 4), false)).toBe('FB-5')
  expect(rowOf({ key: 'FB-5', place: place(true, [6], [4]) }, rows(9, 8, 6), false)).toBeNull()
  expect(rowOf({ key: 'FB-5', place: null }, rows(9, 8, 6), false)).toBeNull()
})
test('it was closed and left the list: the next one took its place, or the one before when there is no next', () => {
  expect(rowOf({ key: 'FB-5', place: place(false, [6, 8], [4, 3]) }, rows(9, 8, 6, 4), false)).toBe('FB-4')
  expect(rowOf({ key: 'FB-5', place: place(false, [6, 8], [4, 3]) }, rows(9, 8, 6, 3), false)).toBe('FB-3')
  expect(rowOf({ key: 'FB-5', place: place(false, [6, 8], []) }, rows(9, 8, 6), true)).toBe('FB-6')
  // its neighbours stand further down
  expect(rowOf({ key: 'FB-5', place: place(false, [6], [4]) }, rows(9, 8), false)).toBeNull()
})
test('somebody else closed it after it was read: at the end of the list there is still a place', () => {
  expect(rowOf({ key: 'FB-5', place: place(true, [6], [4]) }, rows(9, 6, 4), true)).toBe('FB-4')
  expect(rowOf({ key: 'FB-5', place: place(true, [7], [2]) }, rows(9, 6), true)).toBe('FB-6')
  expect(rowOf({ key: 'FB-5', place: null }, [], true)).toBeNull()
})
