/** The names of the counters stand in the database of every installation: with another name, each limit would begin at zero after an update. */
import { expect, test } from 'bun:test'
import { limitNames } from '../index.ts'

test('a counter is called by its package, its action, what it counts and how long, and the second one of a kind by its number', () => {
  const limits: Parameters<typeof limitNames>[2] = [
    { sum_of: 'amount', currency: 'EUR', max: '100.00', per: 'day', for: 'workflow' }, { count_of: 'actions', max: 5, per: 'day', for: 'workflow' }, { sum_of: 'amount', currency: 'EUR', max: '10.00', per: 'day', for: 'workflow' },
    { sum_of: 'amount', currency: 'USD', max: '10.00', per: 'day', for: 'workflow' }, { count_of: 'actions', max: 1, per: 'hour', for: 'workflow' }, { count_of: 'actions', max: 50, per: 'day', for: 'area' }, { count_of: 'actions', max: 9, per: 'day', for: 'workflow' },
    { sum_of: 'fee', currency: 'EUR', max: '1.00', per: 'day', for: 'workflow' },
  ]
  expect(limitNames('refund', 'book-refund', limits)).toEqual([
    'refund/book-refund/sum-EUR/day', 'refund/book-refund/count/day', 'refund/book-refund/sum-EUR/day/2', 'refund/book-refund/sum-USD/day', 'refund/book-refund/count/hour',
    // for whom it counts stands behind the name, so this is no second one
    'refund/book-refund/count/day', 'refund/book-refund/count/day/2', 'refund/book-refund/sum-EUR/day/3',
  ])
  expect(limitNames('refund', 'book-refund', [])).toEqual([])
})
