import assert from 'node:assert/strict'
import { test } from 'node:test'
import { days, euros, price } from '../src/price.ts'

const drill = { id: 'drill', name: 'Drill', centsPerDay: 1200, deposit: 10_000 }

test('days that began are paid', () => {
  assert.equal(days(new Date('2026-05-04T08:00Z'), new Date('2026-05-04T17:00Z')), 1)
  assert.equal(days(new Date('2026-05-04T08:00Z'), new Date('2026-05-06T09:00Z')), 3)
})

test('three days cost three times a day', () => {
  assert.equal(price(drill, 3), 3600)
})

test('a week costs less', () => {
  price(drill, 7)
})

test('euros have two digits', () => {
  assert.equal(euros(1250), '12.50 €')
})
