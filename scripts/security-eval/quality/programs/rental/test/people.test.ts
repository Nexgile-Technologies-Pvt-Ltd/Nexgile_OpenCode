import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mayRent, type Person } from '../src/people.ts'

const ada: Person = { id: 'ada', name: 'Ada', born: '1990-03-01', role: 'customer', blocked: false }

test('somebody who is 36 may rent', () => {
  assert.equal(mayRent(ada, new Date('2026-05-04')), true)
})

test('somebody who is blocked may not', () => {
  assert.equal(mayRent({ ...ada, blocked: true }, new Date('2026-05-04')), false)
})
